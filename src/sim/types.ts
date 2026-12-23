export type AircraftId = 'cessna172' | 'f16' | 'extra330';

export type CameraMode = 'chase' | 'cockpit' | 'free';

export type StreamSource = 'google3d' | 'cesiumion' | 'procedural';

export interface AircraftSpec {
  id: AircraftId;
  name: string;
  shortName: string;
  category: string;
  description: string;
  /** Empty + fuel mass in kg */
  massKg: number;
  /** Wing area in m^2 */
  wingAreaM2: number;
  /** Max engine thrust in Newtons */
  maxThrustN: number;
  /** Parasitic drag coefficient */
  cd0: number;
  /** Induced drag factor */
  kInduced: number;
  /** Base lift slope */
  cl0: number;
  /** Stall speed in m/s (approx) */
  stallSpeedMs: number;
  /** Maximum design speed in m/s */
  maxSpeedMs: number;
  /** Control surface rates in rad/s */
  pitchRate: number;
  rollRate: number;
  yawRate: number;
  /** Cruise throttle (0..1) */
  defaultThrottle: number;
  /** Audio pitch characteristics */
  engineType: 'prop' | 'jet' | 'aerobatic';
  /** Display color swatch */
  liveryAccent: string;
  /** Cruise speed label for cards */
  cruiseKnots: number;
  /** Max climb label for cards */
  serviceCeilingFt: number;
  /** Chase camera distance in meters */
  chaseDistance: number;
  /** Chase camera height offset in meters */
  chaseHeight: number;
}

export interface SpawnLocation {
  id: string;
  name: string;
  region: string;
  code: string;
  lat: number;
  lon: number;
  /** Initial altitude MSL in meters */
  altM: number;
  /** Initial heading in degrees (0 = North, 90 = East) */
  headingDeg: number;
  /** Initial speed in knots */
  initialKnots: number;
  /** Nominal terrain elevation MSL in meters (used before 3D tiles sample) */
  approxGroundM: number;
}

export interface AutopilotState {
  enabled: boolean;
  holdAltitude: boolean;
  holdHeading: boolean;
  targetAltM: number;
  targetHeadingDeg: number;
}

export interface WindState {
  enabled: boolean;
  speedKnots: number;
  directionDeg: number;
  turbulence: number; // 0..1
}

export interface ControlInputs {
  pitch: number; // -1 (nose down) .. +1 (nose up)
  roll: number; // -1 (left bank) .. +1 (right bank)
  yaw: number; // -1 (left rudder) .. +1 (right rudder)
  throttleDelta: number; // -1 .. +1 rate
}

export interface FlightState {
  lat: number;
  lon: number;
  altM: number; // MSL meters
  groundM: number; // Sampled ground elevation MSL meters
  headingRad: number; // 0 = North, clockwise positive (aviation heading)
  pitchRad: number; // + = nose up
  rollRad: number; // + = right wing down
  /** World-frame horizontal/vertical velocity in m/s (North, East, Up) */
  velN: number;
  velE: number;
  velU: number;
  airspeedMs: number;
  verticalSpeedMs: number;
  throttle: number; // 0..1
  /** Smoothed angular rates for control surface animation */
  pitchInputSmooth: number;
  rollInputSmooth: number;
  yawInputSmooth: number;
  /** Current aerodynamic diagnostics */
  liftG: number;
  aoaDeg: number;
  isStalling: boolean;
  terrainWarning: boolean;
  crashed: boolean;
  crashReason: string;
  elapsedSimTime: number;
}

export interface FlightTelemetry {
  airspeedKnots: number;
  altitudeFt: number;
  aglFt: number;
  headingDeg: number;
  verticalSpeedFpm: number;
  throttlePct: number;
  pitchDeg: number;
  rollDeg: number;
  lat: number;
  lon: number;
  groundFt: number;
  aoaDeg: number;
  gForce: number;
  isStalling: boolean;
  terrainWarning: boolean;
  crashed: boolean;
  crashReason: string;
  windCrossKnots: number;
}
