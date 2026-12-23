import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getAircraftById, getLocationById } from '../sim/catalog';
import {
  buildTelemetrySnapshot,
  createInitialFlightState,
  stepFlightPhysics,
} from '../sim/physics';
import { FlightAudioEngine } from '../sim/audio';
import {
  buildAircraftModel,
  buildCockpitModel,
  type AircraftRig,
  type CockpitRig,
} from '../sim/aircraftModels';
import { createCloudField } from '../sim/cloudField';
import { CesiumGlobeEngine, type StreamingStatus } from '../sim/cesiumEngine';
import { detectSoftwareWebGL, scheduleAfterDraw } from '../sim/webglUtils';
import type {
  AircraftId,
  AutopilotState,
  CameraMode,
  ControlInputs,
  FlightState,
  FlightTelemetry,
  StreamSource,
  WindState,
} from '../sim/types';
import { FlightHUD } from './FlightHUD';

interface SimulatorViewProps {
  initialAircraft: AircraftId;
  initialLocation: string;
  onExitHome: () => void;
}

const DEFAULT_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const DEFAULT_ION_TOKEN = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined) || '';

export function SimulatorView({
  initialAircraft,
  initialLocation,
  onExitHome,
}: SimulatorViewProps) {
  const cesiumRef = useRef<HTMLDivElement | null>(null);
  const threeRef = useRef<HTMLDivElement | null>(null);

  const [aircraftId, setAircraftId] = useState<AircraftId>(initialAircraft);
  const [locationId, setLocationId] = useState<string>(initialLocation);
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [preferredSource, setPreferredSource] = useState<StreamSource>(
    DEFAULT_API_KEY ? 'google3d' : DEFAULT_ION_TOKEN ? 'cesiumion' : 'cesiumion'
  );
  const [cesiumIonToken, setCesiumIonToken] = useState<string>(DEFAULT_ION_TOKEN);
  const [muted, setMuted] = useState(false);

  const [autopilot, setAutopilot] = useState<AutopilotState>({
    enabled: false,
    holdAltitude: false,
    holdHeading: false,
    targetAltM: getLocationById(initialLocation).altM,
    targetHeadingDeg: getLocationById(initialLocation).headingDeg,
  });

  const [wind, setWind] = useState<WindState>({
    enabled: true,
    speedKnots: 8,
    directionDeg: 270,
    turbulence: 0.25,
  });

  const [streamStatus, setStreamStatus] = useState<StreamingStatus>({
    source: preferredSource,
    ready: false,
    tilesLoading: 0,
    message: 'Initializing global streaming...',
    error: null,
  });

  // Mutable refs for 60fps zero-re-render simulation loop
  const specRef = useRef(getAircraftById(initialAircraft));
  const locationRef = useRef(getLocationById(initialLocation));
  const stateRef = useRef<FlightState>(
    createInitialFlightState(specRef.current, locationRef.current)
  );
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  const autopilotRef = useRef<AutopilotState>(autopilot);
  const windRef = useRef<WindState>(wind);
  const aircraftIdRef = useRef<AircraftId>(aircraftId);
  const streamSourceRef = useRef<StreamSource>(preferredSource);

  const heldKeysRef = useRef<Set<string>>(new Set());
  const touchInputsRef = useRef<{ pitch: number; roll: number; yaw: number }>({
    pitch: 0,
    roll: 0,
    yaw: 0,
  });
  const freeOrbitRef = useRef({ yaw: 0.35, pitch: -0.2, dist: 16 });
  const dragRef = useRef({ active: false, lastX: 0, lastY: 0 });
  const cesiumEngineRef = useRef<CesiumGlobeEngine | null>(null);
  const audioRef = useRef<FlightAudioEngine | null>(null);

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(() =>
    buildTelemetrySnapshot(stateRef.current, windRef.current)
  );

  // Sync React controls to refs without tearing down WebGL contexts
  cameraModeRef.current = cameraMode;
  autopilotRef.current = autopilot;
  windRef.current = wind;
  aircraftIdRef.current = aircraftId;

  const resetFlight = useCallback((locId?: string, acId?: AircraftId) => {
    const loc = getLocationById(locId ?? locationRef.current.id);
    const ac = getAircraftById(acId ?? aircraftIdRef.current);
    locationRef.current = loc;
    specRef.current = ac;
    stateRef.current = createInitialFlightState(ac, loc);
    setAutopilot((prev) => ({
      ...prev,
      enabled: false,
      holdAltitude: false,
      holdHeading: false,
      targetAltM: loc.altM,
      targetHeadingDeg: loc.headingDeg,
    }));
    setTelemetry(buildTelemetrySnapshot(stateRef.current, windRef.current));
  }, []);

  const handleSelectAircraft = useCallback((id: AircraftId) => {
    setAircraftId(id);
    specRef.current = getAircraftById(id);
    aircraftIdRef.current = id;
    if (stateRef.current.crashed) {
      resetFlight(undefined, id);
    }
  }, [resetFlight]);

  const handleSelectLocation = useCallback(
    (id: string) => {
      setLocationId(id);
      resetFlight(id);
    },
    [resetFlight]
  );

  const handleToggleAutopilot = useCallback((patch: Partial<AutopilotState>) => {
    setAutopilot((prev) => {
      const next: AutopilotState = {
        ...prev,
        ...patch,
        targetAltM: stateRef.current.altM,
        targetHeadingDeg: Math.round(((stateRef.current.headingRad * 180) / Math.PI) % 360) || 360,
      };
      next.enabled = next.holdAltitude || next.holdHeading;
      return next;
    });
  }, []);

  const handleUpdateWind = useCallback((patch: Partial<WindState>) => {
    setWind((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSetThrottle = useCallback((val: number) => {
    stateRef.current.throttle = Math.max(0, Math.min(1, val));
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleTouchControl = useCallback((key: 'pitch' | 'roll' | 'yaw', val: number) => {
    touchInputsRef.current[key] = val;
    audioRef.current?.unlock();
  }, []);

  // Keyboard listener with blur clearing and quick shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Space'
      ) {
        e.preventDefault();
      }
      audioRef.current?.unlock();

      if (!e.repeat) {
        if (e.code === 'KeyC') {
          setCameraMode((m) => (m === 'chase' ? 'cockpit' : m === 'cockpit' ? 'free' : 'chase'));
        } else if (e.code === 'KeyP') {
          handleToggleAutopilot({
            enabled: !(autopilotRef.current.holdAltitude && autopilotRef.current.holdHeading),
            holdAltitude: !(autopilotRef.current.holdAltitude && autopilotRef.current.holdHeading),
            holdHeading: !(autopilotRef.current.holdAltitude && autopilotRef.current.holdHeading),
          });
        } else if (e.code === 'KeyR') {
          resetFlight();
        }
      }
      heldKeysRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      heldKeysRef.current.delete(e.code);
    };

    const onBlur = () => {
      heldKeysRef.current.clear();
      touchInputsRef.current = { pitch: 0, roll: 0, yaw: 0 };
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [handleToggleAutopilot, resetFlight]);

  // Free-camera mouse drag orbit & zoom
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (cameraModeRef.current !== 'free') return;
      if ((e.target as HTMLElement).closest('button, select, input')) return;
      dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current.active || cameraModeRef.current !== 'free') return;
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      freeOrbitRef.current.yaw += dx * 0.008;
      freeOrbitRef.current.pitch = Math.max(-1.2, Math.min(0.45, freeOrbitRef.current.pitch - dy * 0.007));
      cesiumEngineRef.current?.adjustFreeCamera(dx * 0.008, -dy * 0.007, 0);
    };
    const onPointerUp = () => {
      dragRef.current.active = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (cameraModeRef.current !== 'free') return;
      const dz = e.deltaY * 0.04;
      freeOrbitRef.current.dist = Math.max(8, Math.min(120, freeOrbitRef.current.dist + dz));
      cesiumEngineRef.current?.adjustFreeCamera(0, 0, dz);
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);

  // Initialize / switch CesiumJS global streaming engine
  useEffect(() => {
    const container = cesiumRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const engine = new CesiumGlobeEngine({
      container,
      googleMapsApiKey: DEFAULT_API_KEY,
      cesiumIonToken,
      preferredSource,
      isSoftwareGl,
      onStatusChange: (status) => {
        streamSourceRef.current = status.source;
        setStreamStatus(status);
      },
    });
    cesiumEngineRef.current = engine;
    void engine.init().then((resolved) => {
      streamSourceRef.current = resolved;
    });

    return () => {
      engine.dispose();
      cesiumEngineRef.current = null;
    };
  }, [preferredSource, cesiumIonToken]);

  // Mount Three.js aircraft/cockpit/clouds overlay + main physics & render loop
  useEffect(() => {
    const container = threeRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const audio = new FlightAudioEngine();
    audioRef.current = audio;

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Procedural RoomEnvironment for crisp metallic aircraft PBR highlights
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      58,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.15,
      1800
    );

    // Outdoor sky/sun lighting rig matching Cesium daylight
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.6);
    keyLight.position.set(28, 36, 18);
    scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0xbae6fd, 0x1e293b, 1.35);
    scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-18, 12, -32);
    scene.add(rimLight);

    // Procedural fallback sky + ocean backdrop (shown only when Cesium is in 'procedural' mode)
    const fallbackGroup = new THREE.Group();
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 4;
    skyCanvas.height = 256;
    const sctx = skyCanvas.getContext('2d')!;
    const sgrad = sctx.createLinearGradient(0, 0, 0, 256);
    sgrad.addColorStop(0.0, '#0b1e38');
    sgrad.addColorStop(0.45, '#2563a1');
    sgrad.addColorStop(0.55, '#b6d6f0');
    sgrad.addColorStop(0.58, '#164166');
    sgrad.addColorStop(1.0, '#071422');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 4, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(950, 20, 14),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide })
    );
    fallbackGroup.add(skyMesh);

    const gridTexCanvas = document.createElement('canvas');
    gridTexCanvas.width = 256;
    gridTexCanvas.height = 256;
    const gctx = gridTexCanvas.getContext('2d')!;
    gctx.fillStyle = '#0f304d';
    gctx.fillRect(0, 0, 256, 256);
    gctx.strokeStyle = 'rgba(148, 210, 255, 0.16)';
    gctx.lineWidth = 2;
    gctx.strokeRect(0, 0, 256, 256);
    const gridTex = new THREE.CanvasTexture(gridTexCanvas);
    gridTex.wrapS = THREE.RepeatWrapping;
    gridTex.wrapT = THREE.RepeatWrapping;
    gridTex.repeat.set(36, 36);
    const seaMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400),
      new THREE.MeshStandardMaterial({ map: gridTex, roughness: 0.5, metalness: 0.2 })
    );
    seaMesh.rotation.x = -Math.PI / 2;
    seaMesh.position.y = -120;
    fallbackGroup.add(seaMesh);
    scene.add(fallbackGroup);

    // Procedural drifting clouds
    const cloudField = createCloudField(24, 380);
    scene.add(cloudField.group);

    // Composite 3D aircraft rig & cockpit rig
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    let activeAcId: AircraftId = aircraftIdRef.current;
    let aircraftRig: AircraftRig = buildAircraftModel(activeAcId, maxAniso, isSoftwareGl);
    scene.add(aircraftRig.root);

    const cockpitRig: CockpitRig = buildCockpitModel();
    scene.add(cockpitRig.root);

    const inputs: ControlInputs = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0 };
    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let lastHudUpdate = 0;
    let visualRoll = 0;
    let visualPitch = 0;

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      // Aggregate continuous keyboard & touch inputs
      const keys = heldKeysRef.current;
      const touch = touchInputsRef.current;
      inputs.pitch =
        (keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('ArrowDown') ? 1 : 0) +
        touch.pitch;
      inputs.roll =
        (keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('ArrowLeft') ? 1 : 0) +
        touch.roll;
      inputs.yaw =
        (keys.has('KeyD') ? 1 : 0) -
        (keys.has('KeyA') ? 1 : 0) +
        touch.yaw;
      inputs.throttleDelta =
        (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);

      inputs.pitch = Math.max(-1, Math.min(1, inputs.pitch));
      inputs.roll = Math.max(-1, Math.min(1, inputs.roll));
      inputs.yaw = Math.max(-1, Math.min(1, inputs.yaw));

      const state = stateRef.current;
      const spec = specRef.current;

      // Step physics
      stepFlightPhysics(state, spec, inputs, autopilotRef.current, windRef.current, dt);

      // Sync Cesium global camera & sample ground elevation beneath aircraft
      const mode = cameraModeRef.current;
      cesiumEngineRef.current?.syncCameraAndSampleGround(state, spec, mode, now);

      // Update procedural audio engine
      audio.update(state, spec);

      // Swap Three.js aircraft mesh if user changed aircraft
      if (aircraftIdRef.current !== activeAcId) {
        scene.remove(aircraftRig.root);
        aircraftRig.dispose();
        activeAcId = aircraftIdRef.current;
        aircraftRig = buildAircraftModel(activeAcId, maxAniso, isSoftwareGl);
        scene.add(aircraftRig.root);
      }

      // Show procedural sky/ocean fallback only when Cesium is not streaming real earth
      const showFallback = streamSourceRef.current === 'procedural' || !cesiumEngineRef.current?.isReady();
      fallbackGroup.visible = showFallback;
      if (showFallback) {
        const agl = Math.max(8, state.altM - state.groundM);
        seaMesh.position.y = -Math.min(agl * 0.55, 220);
        gridTex.offset.x += (Math.sin(state.headingRad) * state.airspeedMs * dt) / 160;
        gridTex.offset.y += (Math.cos(state.headingRad) * state.airspeedMs * dt) / 160;
        skyMesh.rotation.z = -state.rollRad * 0.65;
        skyMesh.rotation.x = -state.pitchRad * 0.55;
      }

      // Animate cloud parallax
      cloudField.update(dt, state.airspeedMs, state.headingRad, state.altM);

      // Smooth visual roll/pitch damping for tactile aircraft inertia in Chase view
      const damp = 1 - Math.exp(-7.5 * dt);
      visualRoll += (state.rollRad - visualRoll) * damp;
      visualPitch += (state.pitchRad - visualPitch) * damp;

      // Update aircraft control surfaces, prop spin, afterburner & strobe
      if (aircraftRig.propeller) {
        aircraftRig.propeller.rotation.z += dt * (18 + state.throttle * 42);
      }
      if (aircraftRig.afterburner) {
        const abActive = state.throttle > 0.35;
        aircraftRig.afterburner.visible = abActive;
        if (abActive) {
          aircraftRig.afterburner.scale.set(
            0.75 + state.throttle * 0.45,
            0.75 + state.throttle * 0.45,
            0.25 + state.throttle * 1.15 + Math.sin(now * 0.04) * 0.08
          );
        }
      }
      if (aircraftRig.leftAileron && aircraftRig.rightAileron) {
        aircraftRig.leftAileron.rotation.x = -state.rollInputSmooth * 0.42;
        aircraftRig.rightAileron.rotation.x = state.rollInputSmooth * 0.42;
      }
      if (aircraftRig.elevator) {
        aircraftRig.elevator.rotation.x = state.pitchInputSmooth * 0.38;
      }
      if (aircraftRig.rudder) {
        aircraftRig.rudder.rotation.y = -state.yawInputSmooth * 0.38;
      }
      if (aircraftRig.strobe) {
        aircraftRig.strobe.visible = Math.floor(state.elapsedSimTime * 2.4) % 3 === 0;
      }

      // Position Three.js camera & aircraft/cockpit rigs for each view mode
      if (mode === 'cockpit') {
        aircraftRig.root.visible = false;
        cockpitRig.root.visible = true;
        camera.fov = 62;
        camera.position.set(0, 0, 0);
        camera.rotation.set(0, 0, 0);
        camera.updateProjectionMatrix();

        // Animate cockpit yoke and throttle lever directly from pilot inputs
        cockpitRig.yoke.rotation.z = -state.rollInputSmooth * 0.52;
        cockpitRig.yoke.position.z = -0.58 - state.pitchInputSmooth * 0.06;
        cockpitRig.throttleLever.rotation.x = -0.35 + state.throttle * 0.7;
      } else if (mode === 'chase') {
        aircraftRig.root.visible = true;
        cockpitRig.root.visible = false;
        camera.fov = 56 + state.throttle * 8;
        camera.position.set(0, spec.chaseHeight * 0.65, spec.chaseDistance + state.throttle * 1.6);
        camera.lookAt(0, 0.25, -4);
        camera.updateProjectionMatrix();

        // Subtle banking lag makes turns feel thrilling against the streaming globe
        aircraftRig.root.position.set(
          state.rollInputSmooth * 0.55,
          -state.pitchInputSmooth * 0.35,
          0
        );
        aircraftRig.root.rotation.set(
          visualPitch * 0.28,
          -state.yawInputSmooth * 0.14,
          -visualRoll * 0.38
        );
      } else {
        // Free orbit camera around the composite aircraft
        aircraftRig.root.visible = true;
        cockpitRig.root.visible = false;
        const orb = freeOrbitRef.current;
        camera.fov = 56;
        camera.position.set(
          Math.sin(orb.yaw) * Math.cos(orb.pitch) * orb.dist,
          -Math.sin(orb.pitch) * orb.dist,
          Math.cos(orb.yaw) * Math.cos(orb.pitch) * orb.dist
        );
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        aircraftRig.root.position.set(0, 0, 0);
        aircraftRig.root.rotation.set(visualPitch * 0.45, 0, -visualRoll * 0.55);
      }

      renderer.render(scene, camera);

      // Throttled HUD update (~15 Hz) so React never slows the WebGL loop
      if (now - lastHudUpdate > 66 || state.crashed) {
        lastHudUpdate = now;
        setTelemetry(buildTelemetrySnapshot(state, windRef.current));
      }

      if (isSoftwareGl) {
        scheduleAfterDraw(renderer.getContext(), tick, (id) => {
          frameId = id;
        });
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      scheduleAfterDraw(renderer.getContext(), tick, (id) => {
        frameId = id;
      });
    } else {
      frameId = requestAnimationFrame(tick);
    }

    const onResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      aircraftRig.dispose();
      cockpitRig.dispose();
      cloudField.dispose();
      skyTex.dispose();
      gridTex.dispose();
      envTex.dispose();
      audio.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#09111c]">
      {/* Layer 1: CesiumJS Global Streaming Globe (Google Photorealistic 3D Tiles / Cesium ion) */}
      <div
        ref={cesiumRef}
        className="absolute inset-0 w-full h-full"
        aria-label="Global 3D terrain and satellite streaming viewport"
      />

      {/* Layer 2: Synchronized Three.js PBR Aircraft, Cockpit & Clouds Overlay */}
      <div
        ref={threeRef}
        className={`absolute inset-0 w-full h-full ${
          cameraMode === 'free' ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'
        }`}
      />

      {/* Layer 3: Low-Occlusion Aviation HUD & Bottom Control Dock */}
      <FlightHUD
        telemetry={telemetry}
        aircraftId={aircraftId}
        locationId={locationId}
        cameraMode={cameraMode}
        autopilot={autopilot}
        wind={wind}
        streamStatus={streamStatus}
        preferredSource={preferredSource}
        cesiumIonToken={cesiumIonToken}
        muted={muted}
        onChangeCamera={setCameraMode}
        onSelectAircraft={handleSelectAircraft}
        onSelectLocation={handleSelectLocation}
        onToggleAutopilot={handleToggleAutopilot}
        onUpdateWind={handleUpdateWind}
        onChangeSource={setPreferredSource}
        onChangeIonToken={setCesiumIonToken}
        onSetThrottle={handleSetThrottle}
        onToggleMute={handleToggleMute}
        onReset={() => resetFlight()}
        onExitHome={onExitHome}
        onTouchControl={handleTouchControl}
      />
    </div>
  );
}
