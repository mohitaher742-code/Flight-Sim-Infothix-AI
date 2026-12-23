import type { AircraftSpec, CameraMode, FlightState, StreamSource } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    Cesium?: any;
  }
}

export interface StreamingStatus {
  source: StreamSource;
  ready: boolean;
  tilesLoading: number;
  message: string;
  error: string | null;
}

export interface CesiumEngineOptions {
  container: HTMLElement;
  googleMapsApiKey?: string;
  cesiumIonToken?: string;
  preferredSource: StreamSource;
  isSoftwareGl: boolean;
  onStatusChange?: (status: StreamingStatus) => void;
}

const SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

/** Waits for the deferred CesiumJS CDN script to finish attaching window.Cesium. */
async function waitForCesium(timeoutMs = 9000): Promise<any | null> {
  if (window.Cesium) return window.Cesium;
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 100));
    if (window.Cesium) return window.Cesium;
  }
  return null;
}

/**
 * Global streaming 3D globe controller wrapping CesiumJS.
 *
 * HOW GLOBAL STREAMING WORKS:
 * 1. Google Photorealistic 3D Tiles uses OGC 3D Tiles hierarchical Level of Detail (LOD).
 *    When we pass `https://tile.googleapis.com/v1/3dtiles/root.json`, Cesium fetches the
 *    root index and receives a `session` token valid for ~3 hours of tile requests.
 * 2. Every frame as the aircraft flies, Cesium computes the Screen Space Error (SSE) of
 *    each visible bounding volume relative to the camera. Tiles closer to the aircraft
 *    automatically refine into higher-resolution textured city meshes & terrain (.glb),
 *    while distant tiles stay lightweight and off-screen tiles are pruned from GPU memory.
 * 3. `RequestScheduler.requestsByServer['tile.googleapis.com:443'] = 18` lifts the default
 *    6-connection browser throttle so fast aircraft motion streams ahead smoothly.
 * 4. Alternatively, when a user switches to Cesium ion mode with an ion API token,
 *    Cesium streams quantized-mesh global terrain (`createWorldTerrain`) draped with
 *    satellite imagery (`createWorldImagery`).
 */
export class CesiumGlobeEngine {
  private Cesium: any = null;
  private viewer: any = null;
  private tileset: any = null;
  private freeCameraYawOffset = 0;
  private freeCameraPitchOffset = -0.22;
  private freeCameraDistance = 24;
  private lastSampleTime = 0;
  private lastStatusTime = 0;
  private currentSource: StreamSource = 'procedural';
  private disposed = false;
  private options: CesiumEngineOptions;

  // Reusable scratch objects (avoid GC in render loop)
  private scratchPos: any = null;
  private scratchCarto: any = null;
  private scratchHpr: any = null;

  constructor(options: CesiumEngineOptions) {
    this.options = options;
  }

  public getSource(): StreamSource {
    return this.currentSource;
  }

  public isReady(): boolean {
    return Boolean(this.viewer && !this.disposed);
  }

  public adjustFreeCamera(deltaYawRad: number, deltaPitchRad: number, deltaZoom = 0): void {
    this.freeCameraYawOffset += deltaYawRad;
    this.freeCameraPitchOffset = Math.max(-1.35, Math.min(0.45, this.freeCameraPitchOffset + deltaPitchRad));
    this.freeCameraDistance = Math.max(8, Math.min(220, this.freeCameraDistance + deltaZoom));
  }

  public resetFreeCamera(): void {
    this.freeCameraYawOffset = 0;
    this.freeCameraPitchOffset = -0.22;
    this.freeCameraDistance = 24;
  }

  public async init(): Promise<StreamSource> {
    const { container, googleMapsApiKey, cesiumIonToken, preferredSource, isSoftwareGl, onStatusChange } =
      this.options;

    if (preferredSource === 'procedural') {
      this.currentSource = 'procedural';
      onStatusChange?.({
        source: 'procedural',
        ready: true,
        tilesLoading: 0,
        message: 'Procedural terrain active',
        error: null,
      });
      return 'procedural';
    }

    onStatusChange?.({
      source: preferredSource,
      ready: false,
      tilesLoading: 0,
      message: 'Loading CesiumJS globe engine...',
      error: null,
    });

    const Cesium = await waitForCesium();
    if (this.disposed) return 'procedural';

    if (!Cesium) {
      this.currentSource = 'procedural';
      onStatusChange?.({
        source: 'procedural',
        ready: true,
        tilesLoading: 0,
        message: 'CesiumJS CDN unreachable — using procedural sky & terrain',
        error: 'CesiumJS could not be loaded.',
      });
      return 'procedural';
    }

    this.Cesium = Cesium;

    try {
      // Allow higher concurrent tile streaming for fast aircraft motion
      if (Cesium.RequestScheduler?.requestsByServer) {
        Cesium.RequestScheduler.requestsByServer['tile.googleapis.com:443'] = 18;
      }

      const useGoogle3d = preferredSource === 'google3d' && Boolean(googleMapsApiKey);
      const useCesiumIon = preferredSource === 'cesiumion' && Boolean(cesiumIonToken);

      if (useCesiumIon && cesiumIonToken) {
        Cesium.Ion.defaultAccessToken = cesiumIonToken;
      }

      // Initialize the Cesium Viewer without cluttered default chrome widgets
      const viewer = new Cesium.Viewer(container, {
        animation: false,
        baseLayerPicker: false,
        fullscreenButton: false,
        geocoder: false,
        homeButton: false,
        infoBox: false,
        sceneModePicker: false,
        selectionIndicator: false,
        timeline: false,
        navigationHelpButton: false,
        vrButton: false,
        projectionPicker: false,
        imageryProvider: false,
        terrainProvider: useCesiumIon ? Cesium.createWorldTerrain() : new Cesium.EllipsoidTerrainProvider(),
        useBrowserRecommendedResolution: isSoftwareGl,
        requestRenderMode: false, // Continuous flight camera loop
        msaaSamples: isSoftwareGl ? 1 : 4,
        contextOptions: {
          webgl: {
            alpha: false,
            antialias: !isSoftwareGl,
            powerPreference: 'high-performance',
            preserveDrawingBuffer: false,
          },
        },
      });

      this.viewer = viewer;

      // Scratch objects for zero-GC camera updates
      this.scratchPos = new Cesium.Cartesian3();
      this.scratchCarto = new Cesium.Cartographic();
      this.scratchHpr = new Cesium.HeadingPitchRange(0, 0, 0);

      // Disable Cesium's default mouse controls so keyboard flight controls take precedence
      const ctrl = viewer.scene.screenSpaceCameraController;
      ctrl.enableRotate = false;
      ctrl.enableTranslate = false;
      ctrl.enableZoom = false;
      ctrl.enableTilt = false;
      ctrl.enableLook = false;

      // Crisp sky atmosphere & horizon depth fog
      if (viewer.scene.skyAtmosphere) {
        viewer.scene.skyAtmosphere.show = true;
      }
      if (viewer.scene.fog) {
        viewer.scene.fog.enabled = true;
        viewer.scene.fog.density = 0.00018;
      }
      viewer.scene.globe.enableLighting = false;
      viewer.scene.highDynamicRange = false;
      viewer.resolutionScale = isSoftwareGl ? 0.75 : Math.min(window.devicePixelRatio || 1, 1.5);

      if (useGoogle3d && googleMapsApiKey) {
        // Hide the default ellipsoid globe since Google Photorealistic 3D Tiles provides the global mesh
        viewer.scene.globe.show = false;

        // Mandatory attribution header & query parameter (`gmp_mcp_codeassist_v1_aistudio`)
        const resource = new Cesium.Resource({
          url: `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(
            googleMapsApiKey
          )}&solution_id=${SOLUTION_ID}`,
          headers: {
            'X-Goog-Maps-Solution-ID': SOLUTION_ID,
          },
        });

        const tileset = new Cesium.Cesium3DTileset({
          url: resource,
          // Mandatory: Google Maps Platform requires visible on-screen copyright credits
          showCreditsOnScreen: true,
          maximumScreenSpaceError: isSoftwareGl ? 24 : 16,
          maximumMemoryUsage: isSoftwareGl ? 256 : 640,
          dynamicScreenSpaceError: true,
          dynamicScreenSpaceErrorDensity: 0.00278,
          dynamicScreenSpaceErrorFactor: 4.0,
          cullRequestsWhileMoving: false,
          skipLevelOfDetail: true,
        });

        this.tileset = viewer.scene.primitives.add(tileset);
        this.currentSource = 'google3d';

        // Listen for Google Map Tiles quota/auth failures
        tileset.tileFailed.addEventListener((evt: any) => {
          const msg = String(evt?.message || '');
          if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
        });

        tileset.readyPromise
          .then(() => {
            if (this.disposed) return;
            onStatusChange?.({
              source: 'google3d',
              ready: true,
              tilesLoading: 0,
              message: 'Google Photorealistic 3D Tiles streaming',
              error: null,
            });
          })
          .catch((err: unknown) => {
            if (this.disposed) return;
            const errStr = String(err || '');
            if (errStr.includes('429') || errStr.includes('403') || errStr.includes('RESOURCE_EXHAUSTED')) {
              window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            }
            // Gracefully show the Cesium ellipsoid globe with open imagery if 3D tiles fail
            this.enableFallbackImagery();
            this.currentSource = 'cesiumion';
            onStatusChange?.({
              source: 'cesiumion',
              ready: true,
              tilesLoading: 0,
              message: '3D Tiles unavailable — satellite imagery active',
              error: 'Photorealistic 3D Tiles could not load (check API key or quota).',
            });
          });
      } else if (useCesiumIon) {
        viewer.scene.globe.show = true;
        viewer.imageryLayers.removeAll();
        viewer.imageryLayers.addImageryProvider(
          Cesium.createWorldImagery({
            style: Cesium.IonWorldImageryStyle.AERIAL,
          })
        );
        this.currentSource = 'cesiumion';
        onStatusChange?.({
          source: 'cesiumion',
          ready: true,
          tilesLoading: 0,
          message: 'Cesium ion World Terrain & Aerial imagery active',
          error: null,
        });
      } else {
        // Fallback open satellite / OSM imagery layer if user requested Cesium without keys
        this.enableFallbackImagery();
        this.currentSource = 'cesiumion';
        onStatusChange?.({
          source: 'cesiumion',
          ready: true,
          tilesLoading: 0,
          message: 'Global satellite fallback active (add API key for 3D cities)',
          error: null,
        });
      }

      return this.currentSource;
    } catch (err) {
      this.currentSource = 'procedural';
      onStatusChange?.({
        source: 'procedural',
        ready: true,
        tilesLoading: 0,
        message: 'WebGL globe fallback active',
        error: err instanceof Error ? err.message : 'Unable to initialize CesiumJS',
      });
      return 'procedural';
    }
  }

  private enableFallbackImagery(): void {
    if (!this.viewer || !this.Cesium) return;
    try {
      this.viewer.scene.globe.show = true;
      this.viewer.imageryLayers.removeAll();
      this.viewer.imageryLayers.addImageryProvider(
        new this.Cesium.UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          credit: 'Imagery © Esri',
          maximumLevel: 18,
        })
      );
    } catch {
      // Ignore if offline
    }
  }

  /**
   * Synchronizes the CesiumJS camera with the current aircraft physics state.
   * Also periodically samples terrain/3D tile height directly beneath the aircraft
   * for accurate AGL altitude and terrain collision detection.
   */
  public syncCameraAndSampleGround(
    state: FlightState,
    spec: AircraftSpec,
    cameraMode: CameraMode,
    nowMs: number
  ): void {
    if (!this.viewer || !this.Cesium || this.disposed) return;

    const Cesium = this.Cesium;
    const camera = this.viewer.camera;

    // Update camera pose based on selected view mode
    if (cameraMode === 'cockpit') {
      const pos = Cesium.Cartesian3.fromDegrees(state.lon, state.lat, state.altM, Cesium.Ellipsoid.WGS84, this.scratchPos);
      camera.setView({
        destination: pos,
        orientation: {
          heading: state.headingRad,
          pitch: state.pitchRad - 0.03,
          roll: state.rollRad,
        },
      });
    } else if (cameraMode === 'chase') {
      const target = Cesium.Cartesian3.fromDegrees(
        state.lon,
        state.lat,
        state.altM + spec.chaseHeight * 0.45,
        Cesium.Ellipsoid.WGS84,
        this.scratchPos
      );
      this.scratchHpr.heading = state.headingRad;
      this.scratchHpr.pitch = state.pitchRad - 0.16;
      this.scratchHpr.range = spec.chaseDistance + state.throttle * 2.2;
      camera.lookAt(target, this.scratchHpr);
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    } else {
      // Free orbit camera centered on aircraft
      const target = Cesium.Cartesian3.fromDegrees(
        state.lon,
        state.lat,
        state.altM,
        Cesium.Ellipsoid.WGS84,
        this.scratchPos
      );
      this.scratchHpr.heading = state.headingRad + this.freeCameraYawOffset;
      this.scratchHpr.pitch = this.freeCameraPitchOffset;
      this.scratchHpr.range = this.freeCameraDistance;
      camera.lookAt(target, this.scratchHpr);
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }

    // Throttle terrain/3D tile elevation sampling (~6 Hz) to protect frame time
    if (nowMs - this.lastSampleTime > 170) {
      this.lastSampleTime = nowMs;
      this.scratchCarto.longitude = Cesium.Math.toRadians(state.lon);
      this.scratchCarto.latitude = Cesium.Math.toRadians(state.lat);
      this.scratchCarto.height = 0;

      let sampled: number | undefined;
      try {
        if (this.currentSource === 'google3d' && this.viewer.scene.sampleHeightSupported) {
          const h = this.viewer.scene.sampleHeight(this.scratchCarto);
          if (typeof h === 'number' && Number.isFinite(h) && h > -50 && h < 9000) {
            sampled = h;
          }
        }
        if (sampled === undefined && this.viewer.scene.globe?.show) {
          const gh = this.viewer.scene.globe.getHeight(this.scratchCarto);
          if (typeof gh === 'number' && Number.isFinite(gh)) {
            sampled = gh;
          }
        }
      } catch {
        // Ignore transient unready tiles during rapid streaming
      }

      if (sampled !== undefined) {
        // Smooth blend prevents instant step-jumps between LOD tiles
        state.groundM += (sampled - state.groundM) * 0.35;
      }
    }

    // Emit streaming queue progress at ~2 Hz
    if (nowMs - this.lastStatusTime > 500 && this.options.onStatusChange) {
      this.lastStatusTime = nowMs;
      const pending =
        this.tileset?.tilesLoaded === false
          ? Math.max(1, this.tileset?._selectedTiles?.length || 4)
          : 0;
      this.options.onStatusChange({
        source: this.currentSource,
        ready: true,
        tilesLoading: pending,
        message:
          this.currentSource === 'google3d'
            ? pending > 0
              ? 'Streaming 3D city tiles...'
              : 'Google Photorealistic 3D Tiles'
            : 'Global satellite terrain',
        error: null,
      });
    }
  }

  public dispose(): void {
    this.disposed = true;
    try {
      if (this.viewer && !this.viewer.isDestroyed()) {
        this.viewer.destroy();
      }
    } catch {
      // Ignore already-destroyed viewer
    }
    this.viewer = null;
    this.tileset = null;
  }
}
