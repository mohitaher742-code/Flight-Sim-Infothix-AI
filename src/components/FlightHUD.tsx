import { useEffect, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Home,
  Plane,
  RotateCcw,
  Settings,
  Smartphone,
  Volume2,
  VolumeX,
  Wind,
  AlertTriangle,
} from 'lucide-react';
import { AIRCRAFT_CATALOG, SPAWN_LOCATIONS } from '../sim/catalog';
import type {
  AircraftId,
  AutopilotState,
  CameraMode,
  FlightTelemetry,
  StreamSource,
  WindState,
} from '../sim/types';
import type { StreamingStatus } from '../sim/cesiumEngine';

interface FlightHUDProps {
  telemetry: FlightTelemetry;
  aircraftId: AircraftId;
  locationId: string;
  cameraMode: CameraMode;
  autopilot: AutopilotState;
  wind: WindState;
  streamStatus: StreamingStatus;
  preferredSource: StreamSource;
  cesiumIonToken: string;
  muted: boolean;
  onChangeCamera: (mode: CameraMode) => void;
  onSelectAircraft: (id: AircraftId) => void;
  onSelectLocation: (id: string) => void;
  onToggleAutopilot: (patch: Partial<AutopilotState>) => void;
  onUpdateWind: (patch: Partial<WindState>) => void;
  onChangeSource: (src: StreamSource) => void;
  onChangeIonToken: (token: string) => void;
  onSetThrottle: (value: number) => void;
  onToggleMute: () => void;
  onReset: () => void;
  onExitHome: () => void;
  onTouchControl: (key: 'pitch' | 'roll' | 'yaw', val: number) => void;
}

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function headingToCardinal(deg: number): string {
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return CARDINALS[idx];
}

/**
 * Low-occlusion aviation flight HUD & collapsible bottom control dock.
 * Uses solid/translucent rgba surfaces (never backdrop-filter over active WebGL).
 */
export function FlightHUD({
  telemetry,
  aircraftId,
  locationId,
  cameraMode,
  autopilot,
  wind,
  streamStatus,
  preferredSource,
  cesiumIonToken,
  muted,
  onChangeCamera,
  onSelectAircraft,
  onSelectLocation,
  onToggleAutopilot,
  onUpdateWind,
  onChangeSource,
  onChangeIonToken,
  onSetThrottle,
  onToggleMute,
  onReset,
  onExitHome,
  onTouchControl,
}: FlightHUDProps) {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [touchOpen, setTouchOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (!e.repeat && e.code === 'KeyH') {
        setDockCollapsed((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const pitchOffsetPx = Math.max(-56, Math.min(56, telemetry.pitchDeg * 1.9));
  const rollAngle = -telemetry.rollDeg;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between">
      {/* Top Row: Minimal perimeter telemetry & heading compass */}
      <div className="flex items-start justify-between px-4 pt-3.5 gap-3">
        {/* Top-Left: Compact streaming & location readout */}
        <div
          className="pointer-events-auto flex items-center gap-3 px-3 py-1.5 rounded-lg border border-white/10 text-xs text-slate-200"
          style={{ backgroundColor: 'rgba(8, 16, 28, 0.78)' }}
        >
          <button
            type="button"
            onClick={onExitHome}
            className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="Return to Homepage"
          >
            <Home className="w-3.5 h-3.5" />
            <span className="font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
              AeroGlobe
            </span>
          </button>
          <span aria-hidden="true" className="text-slate-600">|</span>
          <span className="text-slate-300 truncate max-w-[180px]">{streamStatus.message}</span>
          {streamStatus.tilesLoading > 0 && (
            <span className="text-sky-300 font-mono tabular-nums">
              {streamStatus.tilesLoading} tiles
            </span>
          )}
        </div>

        {/* Top-Center: Aviation Heading Compass */}
        <div
          className="hidden sm:flex flex-col items-center px-4 py-1.5 rounded-lg border border-white/10"
          style={{ backgroundColor: 'rgba(8, 16, 28, 0.78)' }}
        >
          <div className="flex items-baseline gap-1.5 font-mono tabular-nums leading-none">
            <span className="text-[11px] text-sky-400 font-semibold">
              {headingToCardinal(telemetry.headingDeg)}
            </span>
            <span className="text-lg font-semibold text-white">
              {String(telemetry.headingDeg).padStart(3, '0')}°
            </span>
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5">
            {telemetry.lat.toFixed(3)}°, {telemetry.lon.toFixed(3)}°
          </div>
        </div>

        {/* Top-Right: Wind & Quick Controls */}
        <div
          className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/10 text-xs"
          style={{ backgroundColor: 'rgba(8, 16, 28, 0.78)' }}
        >
          <Wind className="w-3.5 h-3.5 text-sky-400" />
          <span className="font-mono tabular-nums text-slate-200">
            {wind.enabled ? `${wind.directionDeg}° / ${wind.speedKnots} kt` : 'Calm'}
          </span>
          <span aria-hidden="true" className="text-slate-600">|</span>
          <button
            type="button"
            onClick={onToggleMute}
            className="text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={muted ? 'Unmute Audio' : 'Mute Audio'}
            aria-label={muted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setTouchOpen((v) => !v)}
            className={`transition-colors cursor-pointer ${
              touchOpen ? 'text-sky-400' : 'text-slate-300 hover:text-white'
            }`}
            title="Toggle On-Screen Controls"
            aria-label="Toggle On-Screen Controls"
          >
            <Smartphone className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Center Flight Instrument Overlay: Airspeed | Artificial Horizon | Altitude + Throttle */}
      <div className="relative flex items-center justify-between px-4 md:px-8 flex-1">
        {/* Left Telemetry Cluster: Airspeed & Throttle */}
        <div className="flex items-center gap-3">
          <div
            className="flex flex-col gap-3 px-3.5 py-3 rounded-lg border border-white/10 min-w-[92px]"
            style={{ backgroundColor: 'rgba(8, 16, 28, 0.74)' }}
          >
            <div>
              <div className="text-[10px] font-medium text-sky-400 tracking-wider">AIRSPEED</div>
              <div className="text-2xl font-mono font-semibold text-white tabular-nums leading-tight">
                {telemetry.airspeedKnots}
              </div>
              <div className="text-[10px] text-slate-400 font-mono">KTS</div>
            </div>
            <div className="h-px bg-white/10" />
            <div>
              <div className="text-[10px] font-medium text-slate-400 tracking-wider">THROTTLE</div>
              <div className="text-lg font-mono font-semibold text-amber-300 tabular-nums leading-tight">
                {telemetry.throttlePct}%
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-700/80 overflow-hidden mt-1">
                <div
                  className="h-full bg-amber-400 transition-all duration-100"
                  style={{ width: `${telemetry.throttlePct}%` }}
                />
              </div>
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-400">
              {telemetry.gForce.toFixed(1)} G · AoA {telemetry.aoaDeg.toFixed(1)}°
            </div>
          </div>
        </div>

        {/* Center Subtle SVG Artificial Horizon / Flight Path Reticle */}
        <div className="relative flex flex-col items-center justify-center">
          {(telemetry.isStalling || telemetry.terrainWarning) && !telemetry.crashed && (
            <div
              className="mb-3 px-3 py-1 rounded border text-xs font-mono font-semibold tracking-wider flex items-center gap-1.5"
              style={{
                backgroundColor: telemetry.isStalling
                  ? 'rgba(185, 28, 28, 0.92)'
                  : 'rgba(180, 83, 9, 0.92)',
                borderColor: 'rgba(255,255,255,0.35)',
                color: '#fff',
              }}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{telemetry.isStalling ? 'STALL — NOSE DOWN' : 'TERRAIN — PULL UP'}</span>
            </div>
          )}

          <svg
            width="180"
            height="120"
            viewBox="-90 -60 180 120"
            className="opacity-70"
            aria-hidden="true"
          >
            <g transform={`rotate(${rollAngle}) translate(0, ${pitchOffsetPx})`}>
              <line x1="-58" y1="0" x2="-18" y2="0" stroke="#e2e8f0" strokeWidth="1.2" />
              <line x1="18" y1="0" x2="58" y2="0" stroke="#e2e8f0" strokeWidth="1.2" />
              {/* +10 / -10 pitch ladder ticks */}
              <path d="M-26,-19 H-14 V-15" fill="none" stroke="#cbd5e1" strokeWidth="1" strokeOpacity="0.65" />
              <path d="M26,-19 H14 V-15" fill="none" stroke="#cbd5e1" strokeWidth="1" strokeOpacity="0.65" />
              <path d="M-26,19 H-14 V15" fill="none" stroke="#cbd5e1" strokeWidth="1" strokeOpacity="0.65" />
              <path d="M26,19 H14 V15" fill="none" stroke="#cbd5e1" strokeWidth="1" strokeOpacity="0.65" />
            </g>
            {/* Fixed aircraft boresight reticle */}
            <path d="M-16,0 H-5 L0,4 L5,0 H16" fill="none" stroke="#38bdf8" strokeWidth="1.8" />
            <circle cx="0" cy="0" r="1.6" fill="#38bdf8" />
          </svg>
        </div>

        {/* Right Telemetry Cluster: Altitude MSL, AGL & Vertical Speed */}
        <div
          className="flex flex-col gap-3 px-3.5 py-3 rounded-lg border border-white/10 min-w-[96px] text-right"
          style={{ backgroundColor: 'rgba(8, 16, 28, 0.74)' }}
        >
          <div>
            <div className="text-[10px] font-medium text-sky-400 tracking-wider">ALTITUDE</div>
            <div className="text-2xl font-mono font-semibold text-white tabular-nums leading-tight">
              {telemetry.altitudeFt.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">FT MSL</div>
          </div>
          <div className="h-px bg-white/10" />
          <div>
            <div className="text-[10px] font-medium text-slate-400 tracking-wider">AGL</div>
            <div className="text-lg font-mono font-semibold text-emerald-300 tabular-nums leading-tight">
              {telemetry.aglFt.toLocaleString()}
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5">
              {telemetry.verticalSpeedFpm >= 0 ? '+' : ''}
              {telemetry.verticalSpeedFpm} FPM
            </div>
          </div>
        </div>
      </div>

      {/* Optional On-Screen Mobile / Touch Controls */}
      {touchOpen && !telemetry.crashed && (
        <div className="pointer-events-auto flex items-end justify-between px-4 pb-3 gap-4">
          {/* Pitch / Roll D-Pad */}
          <div
            className="grid grid-cols-3 gap-1.5 p-2 rounded-xl border border-white/10"
            style={{ backgroundColor: 'rgba(8, 16, 28, 0.85)' }}
          >
            <div />
            <button
              type="button"
              className="w-11 h-11 rounded-lg bg-slate-800 active:bg-sky-500 text-white text-xs font-semibold"
              onPointerDown={() => onTouchControl('pitch', 1)}
              onPointerUp={() => onTouchControl('pitch', 0)}
              onPointerLeave={() => onTouchControl('pitch', 0)}
            >
              UP
            </button>
            <div />
            <button
              type="button"
              className="w-11 h-11 rounded-lg bg-slate-800 active:bg-sky-500 text-white text-xs font-semibold"
              onPointerDown={() => onTouchControl('roll', -1)}
              onPointerUp={() => onTouchControl('roll', 0)}
              onPointerLeave={() => onTouchControl('roll', 0)}
            >
              L
            </button>
            <button
              type="button"
              className="w-11 h-11 rounded-lg bg-slate-800 active:bg-sky-500 text-white text-xs font-semibold"
              onPointerDown={() => onTouchControl('pitch', -1)}
              onPointerUp={() => onTouchControl('pitch', 0)}
              onPointerLeave={() => onTouchControl('pitch', 0)}
            >
              DN
            </button>
            <button
              type="button"
              className="w-11 h-11 rounded-lg bg-slate-800 active:bg-sky-500 text-white text-xs font-semibold"
              onPointerDown={() => onTouchControl('roll', 1)}
              onPointerUp={() => onTouchControl('roll', 0)}
              onPointerLeave={() => onTouchControl('roll', 0)}
            >
              R
            </button>
          </div>

          {/* Throttle slider & Rudder buttons */}
          <div
            className="flex flex-col gap-2 p-3 rounded-xl border border-white/10 min-w-[160px]"
            style={{ backgroundColor: 'rgba(8, 16, 28, 0.85)' }}
          >
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
              <span>THROTTLE</span>
              <span>{telemetry.throttlePct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={telemetry.throttlePct}
              onChange={(e) => onSetThrottle(Number(e.target.value) / 100)}
              className="hud-slider w-full"
            />
            <div className="flex gap-1.5 mt-1">
              <button
                type="button"
                className="flex-1 h-9 rounded-lg bg-slate-800 active:bg-sky-500 text-white text-xs font-semibold"
                onPointerDown={() => onTouchControl('yaw', -1)}
                onPointerUp={() => onTouchControl('yaw', 0)}
                onPointerLeave={() => onTouchControl('yaw', 0)}
              >
                Yaw L
              </button>
              <button
                type="button"
                className="flex-1 h-9 rounded-lg bg-slate-800 active:bg-sky-500 text-white text-xs font-semibold"
                onPointerDown={() => onTouchControl('yaw', 1)}
                onPointerUp={() => onTouchControl('yaw', 0)}
                onPointerLeave={() => onTouchControl('yaw', 0)}
              >
                Yaw R
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Settings Drawer */}
      {settingsOpen && (
        <div
          className="pointer-events-auto mx-auto mb-2 w-[min(640px,94vw)] rounded-xl border border-white/15 p-4 text-xs text-slate-200 shadow-2xl"
          style={{ backgroundColor: 'rgba(9, 17, 28, 0.96)' }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Streaming Source & Optional Cesium ion Token */}
            <div className="flex flex-col gap-2">
              <div className="font-semibold text-white">World Streaming Engine</div>
              <div className="flex gap-1">
                {(
                  [
                    ['google3d', '3D Cities'],
                    ['cesiumion', 'Cesium ion'],
                    ['procedural', 'Sky Only'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onChangeSource(val)}
                    className={`flex-1 py-1.5 px-2 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                      preferredSource === val
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {preferredSource === 'cesiumion' && (
                <input
                  type="password"
                  value={cesiumIonToken}
                  onChange={(e) => onChangeIonToken(e.target.value)}
                  placeholder="Optional Cesium ion access token"
                  className="w-full px-2.5 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-[11px] font-mono outline-none focus:border-sky-400"
                />
              )}
              <div className="text-[11px] text-slate-400">
                Active: {streamStatus.message}
              </div>
            </div>

            {/* Wind & Turbulence Simulation */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">Wind & Turbulence</span>
                <button
                  type="button"
                  onClick={() => onUpdateWind({ enabled: !wind.enabled })}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                    wind.enabled ? 'bg-sky-500 text-slate-950' : 'bg-slate-700 text-slate-300'
                  }`}
                >
                  {wind.enabled ? 'Enabled' : 'Off'}
                </button>
              </div>
              <label className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400 w-16">Speed</span>
                <input
                  type="range"
                  min={0}
                  max={45}
                  value={wind.speedKnots}
                  onChange={(e) => onUpdateWind({ speedKnots: Number(e.target.value) })}
                  className="hud-slider flex-1"
                />
                <span className="font-mono tabular-nums w-10 text-right">{wind.speedKnots}kt</span>
              </label>
              <label className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400 w-16">Heading</span>
                <input
                  type="range"
                  min={0}
                  max={359}
                  value={wind.directionDeg}
                  onChange={(e) => onUpdateWind({ directionDeg: Number(e.target.value) })}
                  className="hud-slider flex-1"
                />
                <span className="font-mono tabular-nums w-10 text-right">{wind.directionDeg}°</span>
              </label>
              <label className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400 w-16">Gusts</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(wind.turbulence * 100)}
                  onChange={(e) => onUpdateWind({ turbulence: Number(e.target.value) / 100 })}
                  className="hud-slider flex-1"
                />
                <span className="font-mono tabular-nums w-10 text-right">
                  {Math.round(wind.turbulence * 100)}%
                </span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <div className="pointer-events-auto flex flex-col items-center pb-5 px-3">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="mb-1 inline-flex items-center gap-1 px-3 py-0.5 rounded-t-md border border-b-0 border-white/10 text-[11px] text-slate-300 hover:text-white cursor-pointer"
          style={{ backgroundColor: 'rgba(8, 16, 28, 0.84)' }}
        >
          {dockCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>{dockCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
        </button>

        {!dockCollapsed && (
          <div
            className="flex flex-wrap items-center justify-center gap-2 px-3 py-2 rounded-xl border border-white/15 shadow-2xl max-w-[min(940px,95vw)]"
            style={{ backgroundColor: 'rgba(8, 16, 28, 0.9)' }}
          >
            {/* Camera View Selector */}
            <div className="flex items-center gap-1 bg-slate-900/80 p-0.5 rounded-lg border border-white/5">
              <Camera className="w-3.5 h-3.5 text-slate-400 mx-1.5" />
              {(['cockpit', 'chase', 'free'] as CameraMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeCamera(mode)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                    cameraMode === mode
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <div className="h-5 w-px bg-white/10 hidden sm:block" />

            {/* Autopilot Toggles */}
            <div className="flex items-center gap-1 bg-slate-900/80 p-0.5 rounded-lg border border-white/5">
              <Compass className="w-3.5 h-3.5 text-slate-400 mx-1.5" />
              <button
                type="button"
                onClick={() =>
                  onToggleAutopilot({
                    enabled: !(autopilot.enabled && autopilot.holdAltitude),
                    holdAltitude: !(autopilot.enabled && autopilot.holdAltitude),
                  })
                }
                className={`px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  autopilot.enabled && autopilot.holdAltitude
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                AP ALT
              </button>
              <button
                type="button"
                onClick={() =>
                  onToggleAutopilot({
                    enabled: !(autopilot.enabled && autopilot.holdHeading),
                    holdHeading: !(autopilot.enabled && autopilot.holdHeading),
                  })
                }
                className={`px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  autopilot.enabled && autopilot.holdHeading
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                AP HDG
              </button>
            </div>

            <div className="h-5 w-px bg-white/10 hidden sm:block" />

            {/* Aircraft Switcher */}
            <div className="flex items-center gap-1.5">
              <Plane className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={aircraftId}
                onChange={(e) => onSelectAircraft(e.target.value as AircraftId)}
                className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-xs text-slate-100 outline-none cursor-pointer focus:border-sky-400"
                aria-label="Select Aircraft"
              >
                {AIRCRAFT_CATALOG.map((ac) => (
                  <option key={ac.id} value={ac.id}>
                    {ac.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Departure City Teleport */}
            <select
              value={locationId}
              onChange={(e) => onSelectLocation(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-xs text-slate-100 outline-none cursor-pointer focus:border-sky-400"
              aria-label="Select Location"
            >
              {SPAWN_LOCATIONS.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>

            <div className="h-5 w-px bg-white/10 hidden sm:block" />

            {/* Settings & Reset */}
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                settingsOpen ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white bg-slate-800/80'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800/80 text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              title="Reset Flight (R)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        )}
      </div>

      {/* Terrain Collision / Crash Recovery Modal */}
      {telemetry.crashed && (
        <div
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(6, 11, 20, 0.78)' }}
        >
          <div className="w-full max-w-sm rounded-xl bg-[#0d1726] border border-red-500/40 p-6 text-center shadow-2xl">
            <AlertTriangle className="w-9 h-9 text-red-400 mx-auto mb-3" />
            <h2 className="text-xl font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
              Terrain Impact
            </h2>
            <p className="text-xs text-slate-300 mt-1.5 mb-5">{telemetry.crashReason}</p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={onReset}
                className="px-5 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Relaunch Flight
              </button>
              <button
                type="button"
                onClick={onExitHome}
                className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs cursor-pointer"
              >
                Homepage
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
