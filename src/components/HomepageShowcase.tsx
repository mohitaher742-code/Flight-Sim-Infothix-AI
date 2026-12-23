import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AIRCRAFT_CATALOG, SPAWN_LOCATIONS, getAircraftById } from '../sim/catalog';
import { buildAircraftModel, type AircraftRig } from '../sim/aircraftModels';
import { createCloudField } from '../sim/cloudField';
import { detectSoftwareWebGL, scheduleAfterDraw } from '../sim/webglUtils';
import type { AircraftId } from '../sim/types';
import { Plane, MapPin, ArrowRight } from 'lucide-react';

interface HomepageShowcaseProps {
  selectedAircraft: AircraftId;
  selectedLocation: string;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectLocation: (id: string) => void;
  onLaunch: () => void;
}

/**
 * Full-viewport live 3D Title Screen / Homepage featuring the currently selected
 * composite Three.js aircraft gliding over an atmospheric horizon and cloud deck.
 */
export function HomepageShowcase({
  selectedAircraft,
  selectedLocation,
  onSelectAircraft,
  onSelectLocation,
  onLaunch,
}: HomepageShowcaseProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const aircraftRef = useRef<AircraftId>(selectedAircraft);
  aircraftRef.current = selectedAircraft;

  // Allow Enter / Space to launch directly from the title screen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onLaunch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onLaunch]);

  // Mount live 3D hero scene once (never rebuilt on UI state changes except aircraft swap)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c1e35);
    scene.fog = new THREE.FogExp2(0x1b3a5f, 0.0022);

    // Procedural studio environment map for realistic PBR aircraft reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.2,
      1200
    );
    camera.position.set(11.5, 4.2, 13.5);
    camera.lookAt(-2.0, 0.2, 0);

    // Warm golden-hour key light + cool sky/sea hemisphere fill + rim light
    const sun = new THREE.DirectionalLight(0xffe0b2, 2.8);
    sun.position.set(35, 22, 18);
    sun.castShadow = !isSoftwareGl;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 1.35);
    scene.add(hemi);

    const rim = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rim.position.set(-24, 12, -26);
    scene.add(rim);

    // Subtle atmospheric sky dome gradient
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 4;
    skyCanvas.height = 256;
    const sctx = skyCanvas.getContext('2d')!;
    const grad = sctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#071224');
    grad.addColorStop(0.32, '#13315c');
    grad.addColorStop(0.56, '#3b73a5');
    grad.addColorStop(0.72, '#d89b6a');
    grad.addColorStop(0.78, '#173759');
    grad.addColorStop(1.0, '#091729');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 4, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyGeo = new THREE.SphereGeometry(620, 24, 16);
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false });
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Distant sunlit ocean horizon plane
    const seaGeo = new THREE.PlaneGeometry(1600, 1600);
    seaGeo.rotateX(-Math.PI / 2);
    const seaMat = new THREE.MeshStandardMaterial({
      color: 0x0e2a47,
      roughness: 0.35,
      metalness: 0.35,
    });
    const sea = new THREE.Mesh(seaGeo, seaMat);
    sea.position.y = -48;
    scene.add(sea);

    // Procedural drifting clouds
    const clouds = createCloudField(26, 260);
    clouds.group.position.y = -18;
    scene.add(clouds.group);

    // Aircraft pivot shifted subtly to the right half so left side holds calm negative space for title lockup
    const heroPivot = new THREE.Group();
    heroPivot.position.set(1.8, 0.4, 0);
    scene.add(heroPivot);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    let activeId: AircraftId = aircraftRef.current;
    let rig: AircraftRig = buildAircraftModel(activeId, maxAniso, isSoftwareGl);
    heroPivot.add(rig.root);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      // Swap model smoothly when user picks another aircraft
      if (aircraftRef.current !== activeId) {
        heroPivot.remove(rig.root);
        rig.dispose();
        activeId = aircraftRef.current;
        rig = buildAircraftModel(activeId, maxAniso, isSoftwareGl);
        heroPivot.add(rig.root);
      }

      // Gentle live aerial banking choreography
      heroPivot.position.y = 0.4 + Math.sin(elapsed * 0.85) * 0.38;
      heroPivot.rotation.z = Math.sin(elapsed * 0.55) * 0.14 - 0.12;
      heroPivot.rotation.x = Math.cos(elapsed * 0.72) * 0.045 + 0.04;
      heroPivot.rotation.y = Math.sin(elapsed * 0.35) * 0.18 + 0.58;

      if (rig.propeller) {
        rig.propeller.rotation.z += dt * 36;
      }
      if (rig.afterburner) {
        rig.afterburner.scale.set(1, 1, 0.65 + Math.sin(elapsed * 28) * 0.12);
      }
      if (rig.strobe) {
        rig.strobe.visible = Math.floor(elapsed * 2.2) % 3 === 0;
      }

      clouds.update(dt, 46, 0, 420);
      renderer.render(scene, camera);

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
      rig.dispose();
      clouds.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      skyTex.dispose();
      seaGeo.dispose();
      seaMat.dispose();
      envTex.dispose();
      renderer.dispose();
    };
  }, []);

  const currentSpec = getAircraftById(selectedAircraft);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#09111c]">
      {/* Isolated live 3D WebGL backdrop */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Measured dark left scrim for high legibility over golden sky */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(95deg, rgba(7,15,28,0.88) 0%, rgba(7,15,28,0.58) 42%, rgba(7,15,28,0.12) 75%, rgba(7,15,28,0.32) 100%)',
        }}
      />

      {/* Semantic Foreground Overlay */}
      <div className="relative z-10 h-full w-full flex flex-col justify-between p-6 md:p-10 lg:p-14 max-w-[1440px] mx-auto">
        {/* Top Wordmark */}
        <header className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-3">
            <svg
              width="34"
              height="34"
              viewBox="0 0 36 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="shrink-0"
            >
              <circle cx="18" cy="18" r="16" stroke="#38bdf8" strokeWidth="1.5" strokeOpacity="0.8" />
              <path
                d="M7 22L18 9L29 22L18 18.5L7 22Z"
                fill="#38bdf8"
              />
              <path d="M12 26H24" stroke="#f8fafc" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.7" />
            </svg>
            <span
              className="text-xl font-bold tracking-tight text-white whitespace-nowrap"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              AeroGlobe
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-3 text-xs text-slate-300 tracking-wide">
            <span>CesiumJS</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>Photorealistic 3D Tiles</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>Real-time Aerodynamics</span>
          </div>
        </header>

        {/* Main Hero Lockup — Left negative space leaves the 3D aircraft centerpiece unobstructed */}
        <main className="max-w-lg flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h1
              className="text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight text-white leading-[0.98]"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              Global Flight Simulator
            </h1>
            <p className="text-sm md:text-base text-slate-300 leading-relaxed max-w-md">
              Stream photorealistic 3D cities and terrain worldwide. Bank, climb, and cruise from cockpit, chase, or free orbit views with live lift, drag, wind, and autopilot.
            </p>
          </div>

          {/* Primary Launch Button */}
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onLaunch}
              className="group inline-flex items-center gap-2.5 px-7 py-3.5 rounded-lg bg-[#0ea5e9] hover:bg-[#38bdf8] active:scale-[0.99] text-[#041320] font-semibold text-sm transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38bdf8] whitespace-nowrap"
            >
              <span>Launch Simulator</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
            </button>
            <div className="text-xs text-slate-300 tabular-nums">
              <div className="font-medium text-white">{currentSpec.name}</div>
              <div className="text-slate-400">
                {currentSpec.cruiseKnots} kts cruise · {currentSpec.serviceCeilingFt.toLocaleString()} ft ceiling
              </div>
            </div>
          </div>

          {/* Aircraft Selection Strip */}
          <div className="flex flex-col gap-2 pt-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
              <Plane className="w-3.5 h-3.5 text-sky-400" />
              <span>Aircraft</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {AIRCRAFT_CATALOG.map((ac) => {
                const active = ac.id === selectedAircraft;
                return (
                  <button
                    key={ac.id}
                    type="button"
                    onClick={() => onSelectAircraft(ac.id)}
                    className={`text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0f253d]/95 border-sky-400/80 text-white'
                        : 'bg-[#0a1524]/80 border-slate-700/70 text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold whitespace-nowrap">{ac.shortName}</span>
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: ac.liveryAccent }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">{ac.category}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Starting Location Selector */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
              <MapPin className="w-3.5 h-3.5 text-sky-400" />
              <span>Departure</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SPAWN_LOCATIONS.map((loc) => {
                const active = loc.id === selectedLocation;
                return (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => onSelectLocation(loc.id)}
                    className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0f253d]/95 border-sky-400/80 text-white'
                        : 'bg-[#0a1524]/80 border-slate-700/70 text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-medium truncate">{loc.name}</div>
                    <div className="text-[11px] text-slate-400 font-mono">{loc.code}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </main>

        {/* Bottom flat control hint line */}
        <footer className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-300/90">
          <div className="font-mono tracking-tight">
            Arrows Pitch / Roll · A / D Yaw · W / S Throttle · C Camera · P Autopilot · H Hide HUD
          </div>
          <div className="text-slate-400">
            Press Enter to fly
          </div>
        </footer>
      </div>
    </div>
  );
}
