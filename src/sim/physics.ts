import type {
  AircraftSpec,
  AutopilotState,
  ControlInputs,
  FlightState,
  FlightTelemetry,
  SpawnLocation,
  WindState,
} from './types';

const GRAVITY = 9.80665; // m/s^2
const EARTH_RADIUS = 6378137; // WGS-84 equatorial radius in meters
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MS_TO_KNOTS = 1.94384449;
const M_TO_FT = 3.2808399;
const MS_TO_FPM = 196.850394;

/** Standard ISA air density decreasing exponentially with altitude */
function airDensityAtAltitude(altM: number): number {
  const h = Math.max(0, altM);
  return 1.225 * Math.exp(-h / 8500);
}

function normalizeHeadingRad(rad: number): number {
  const twoPi = Math.PI * 2;
  let r = rad % twoPi;
  if (r < 0) r += twoPi;
  return r;
}

function shortestAngleDiffRad(target: number, current: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createInitialFlightState(
  spec: AircraftSpec,
  location: SpawnLocation
): FlightState {
  const headingRad = location.headingDeg * DEG_TO_RAD;
  const speedMs = Math.max(
    spec.stallSpeedMs * 1.4,
    location.initialKnots / MS_TO_KNOTS
  );
  return {
    lat: location.lat,
    lon: location.lon,
    altM: Math.max(location.altM, location.approxGroundM + 120),
    groundM: location.approxGroundM,
    headingRad,
    pitchRad: 0.015,
    rollRad: 0,
    velN: Math.cos(headingRad) * speedMs,
    velE: Math.sin(headingRad) * speedMs,
    velU: 0,
    airspeedMs: speedMs,
    verticalSpeedMs: 0,
    throttle: spec.defaultThrottle,
    pitchInputSmooth: 0,
    rollInputSmooth: 0,
    yawInputSmooth: 0,
    liftG: 1,
    aoaDeg: 2.0,
    isStalling: false,
    terrainWarning: false,
    crashed: false,
    crashReason: '',
    elapsedSimTime: 0,
  };
}

/**
 * Advances aerodynamic flight physics in-place (zero allocations inside rAF).
 * Includes thrust, lift (with stall curve), parasitic & induced drag, gravity,
 * coordinated bank turning, wind drift/turbulence, autopilot PID, and terrain collision.
 */
export function stepFlightPhysics(
  state: FlightState,
  spec: AircraftSpec,
  inputs: ControlInputs,
  autopilot: AutopilotState,
  wind: WindState,
  rawDt: number
): void {
  if (state.crashed) return;

  // Clamp frame delta so tab-switching or slow software WebGL never explodes integration
  const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
  state.elapsedSimTime += dt;

  // Throttle adjustment (W/S keys or mobile slider)
  if (inputs.throttleDelta !== 0) {
    state.throttle = clamp(state.throttle + inputs.throttleDelta * 0.55 * dt, 0, 1);
  }

  // Determine effective control commands (blend autopilot when enabled)
  let targetPitchCmd = inputs.pitch;
  let targetRollCmd = inputs.roll;
  const targetYawCmd = inputs.yaw;

  if (autopilot.enabled) {
    if (autopilot.holdAltitude && Math.abs(inputs.pitch) < 0.05) {
      const altErr = autopilot.targetAltM - state.altM;
      const desiredClimbMs = clamp(altErr * 0.14, -18, 18);
      const climbErr = desiredClimbMs - state.verticalSpeedMs;
      const desiredPitch = clamp(desiredClimbMs / Math.max(state.airspeedMs, 40) + climbErr * 0.012, -0.26, 0.30);
      targetPitchCmd = clamp((desiredPitch - state.pitchRad) * 3.2, -0.75, 0.75);
    }

    if (autopilot.holdHeading && Math.abs(inputs.roll) < 0.05) {
      const targetHdgRad = autopilot.targetHeadingDeg * DEG_TO_RAD;
      const hdgErr = shortestAngleDiffRad(targetHdgRad, state.headingRad);
      const desiredBank = clamp(hdgErr * 1.15, -0.52, 0.52); // Max ~30 deg autopilot bank
      targetRollCmd = clamp((desiredBank - state.rollRad) * 2.8, -0.8, 0.8);
    }
  }

  // Smooth control surface deflections for visual and physical inertia
  const surfDamp = 1 - Math.exp(-9.0 * dt);
  state.pitchInputSmooth += (targetPitchCmd - state.pitchInputSmooth) * surfDamp;
  state.rollInputSmooth += (targetRollCmd - state.rollInputSmooth) * surfDamp;
  state.yawInputSmooth += (targetYawCmd - state.yawInputSmooth) * surfDamp;

  // Dynamic pressure factor (controls feel heavier/crisper with airspeed)
  const rho = airDensityAtAltitude(state.altM);
  const authority = clamp(state.airspeedMs / (spec.stallSpeedMs * 1.25), 0.32, 1.35);

  // Subtle turbulence gusts when wind enabled
  let gustPitch = 0;
  let gustRoll = 0;
  if (wind.enabled && wind.turbulence > 0.01) {
    const t = state.elapsedSimTime;
    const mag = wind.turbulence * (0.04 + wind.speedKnots * 0.002);
    gustPitch = Math.sin(t * 2.3) * Math.cos(t * 1.1) * mag;
    gustRoll = Math.sin(t * 3.1 + 1.4) * mag * 1.4;
  }

  // Update pitch, roll, and heading
  state.pitchRad += (state.pitchInputSmooth * spec.pitchRate * authority + gustPitch) * dt;
  state.pitchRad = clamp(state.pitchRad, -1.15, 1.15);

  state.rollRad += (state.rollInputSmooth * spec.rollRate * authority + gustRoll) * dt;
  state.rollRad = clamp(state.rollRad, -1.48, 1.48);

  // Natural gentle self-leveling stability on roll when hands-off
  if (Math.abs(targetRollCmd) < 0.02 && !autopilot.holdHeading) {
    const stabilityRate = spec.id === 'extra330' ? 0.35 : spec.id === 'f16' ? 0.75 : 1.05;
    state.rollRad *= Math.exp(-stabilityRate * dt);
  }
  // Gentle pitch trim back toward level flight when hands-off
  if (Math.abs(targetPitchCmd) < 0.02 && !autopilot.holdAltitude && state.airspeedMs > spec.stallSpeedMs) {
    const trimPitch = clamp(0.015 + (state.throttle - spec.defaultThrottle) * 0.09, -0.1, 0.12);
    state.pitchRad += (trimPitch - state.pitchRad) * (1 - Math.exp(-0.55 * dt));
  }

  // Coordinated bank-to-turn yaw rate + manual rudder input (A/D)
  const effectiveSpeed = Math.max(state.airspeedMs, 22);
  const bankTurnRate = (GRAVITY * Math.tan(clamp(state.rollRad, -1.25, 1.25))) / effectiveSpeed;
  const rudderYawRate = state.yawInputSmooth * spec.yawRate * authority;
  state.headingRad = normalizeHeadingRad(state.headingRad + (bankTurnRate + rudderYawRate) * dt);

  // Aerodynamic forces along flight path
  const q = 0.5 * rho * state.airspeedMs * state.airspeedMs; // Dynamic pressure (Pa)

  // Effective angle of attack derived from pitch vs flight path angle
  const flightPathAngle = Math.atan2(state.velU, Math.max(10, Math.hypot(state.velN, state.velE)));
  let aoaRad = state.pitchRad - flightPathAngle;
  aoaRad = clamp(aoaRad, -0.45, 0.55);
  const aoaDeg = aoaRad * RAD_TO_DEG;
  state.aoaDeg = aoaDeg;

  // Lift coefficient with smooth post-stall drop-off above ~16 degrees AoA
  let cl = spec.cl0 + 4.8 * aoaRad;
  const stallAoADeg = spec.id === 'f16' ? 22 : 15.5;
  const isStalling =
    (Math.abs(aoaDeg) > stallAoADeg && state.airspeedMs < spec.stallSpeedMs * 1.35) ||
    (state.airspeedMs < spec.stallSpeedMs * 0.92 && state.altM > state.groundM + 20);
  state.isStalling = isStalling;

  if (isStalling) {
    cl *= 0.45;
    // Nose naturally drops slightly during stall recovery
    state.pitchRad -= 0.35 * dt;
  }
  cl = clamp(cl, -0.8, 1.85);

  const liftN = q * spec.wingAreaM2 * cl;
  const thrustN = spec.maxThrustN * Math.pow(state.throttle, 1.15) * clamp(rho / 1.225, 0.22, 1.0);
  const cd = spec.cd0 + spec.kInduced * cl * cl + (isStalling ? 0.14 : 0);
  const dragN = q * spec.wingAreaM2 * cd;
  const weightN = spec.massKg * GRAVITY;

  // Forward acceleration (thrust - drag - gravity component along pitch)
  const forwardAccel = (thrustN - dragN - weightN * Math.sin(state.pitchRad)) / spec.massKg;
  let newAirspeed = state.airspeedMs + forwardAccel * dt;

  // Respect realistic aerodynamic speed envelope with smooth soft cap
  if (newAirspeed > spec.maxSpeedMs) {
    newAirspeed += (spec.maxSpeedMs - newAirspeed) * (1 - Math.exp(-3.5 * dt));
  }
  state.airspeedMs = clamp(newAirspeed, 8, spec.maxSpeedMs * 1.08);

  // Vertical acceleration from vertical lift component minus gravity
  const verticalLiftN = liftN * Math.cos(state.rollRad) * Math.cos(state.pitchRad);
  const verticalAccelFromLift = (verticalLiftN - weightN) / spec.massKg;
  const targetVelU =
    state.airspeedMs * Math.sin(state.pitchRad) + clamp(verticalAccelFromLift * 0.45, -18, 18);

  // Blend vertical velocity smoothly for stable flying feel
  state.velU += (targetVelU - state.velU) * (1 - Math.exp(-3.8 * dt));
  if (isStalling) {
    state.velU -= 4.5 * dt;
  }
  state.verticalSpeedMs = state.velU;

  // Reported load factor (G)
  state.liftG = clamp((liftN / weightN) * 0.55 + (1 / Math.max(Math.cos(state.rollRad), 0.35)) * 0.45, -2.5, 9.0);

  // Forward ground velocity from airspeed + wind vector
  const horizAirspeed = Math.max(0, state.airspeedMs * Math.cos(state.pitchRad));
  let windN = 0;
  let windE = 0;
  if (wind.enabled && wind.speedKnots > 0) {
    // Wind direction is meteorological "coming FROM", so push air toward opposite direction
    const windMs = wind.speedKnots / MS_TO_KNOTS;
    const toDirRad = (wind.directionDeg + 180) * DEG_TO_RAD;
    windN = Math.cos(toDirRad) * windMs;
    windE = Math.sin(toDirRad) * windMs;
  }

  state.velN = Math.cos(state.headingRad) * horizAirspeed + windN;
  state.velE = Math.sin(state.headingRad) * horizAirspeed + windE;

  // Integrate geodetic position (lat/lon on WGS-84 sphere approximation)
  const dNorth = state.velN * dt;
  const dEast = state.velE * dt;
  const cosLat = Math.max(0.05, Math.cos(state.lat * DEG_TO_RAD));

  state.lat = clamp(state.lat + (dNorth / EARTH_RADIUS) * RAD_TO_DEG, -85, 85);
  state.lon += (dEast / (EARTH_RADIUS * cosLat)) * RAD_TO_DEG;
  if (state.lon > 180) state.lon -= 360;
  if (state.lon < -180) state.lon += 360;

  state.altM += state.velU * dt;

  // Cap altitude smoothly at realistic upper stratosphere
  const maxAltM = spec.serviceCeilingFt / M_TO_FT + 2000;
  if (state.altM > maxAltM) {
    state.altM = maxAltM;
    state.velU = Math.min(state.velU, 0);
  }

  // Terrain collision & GPWS proximity check
  const aglM = state.altM - state.groundM;
  state.terrainWarning = aglM < 95 && state.velU < 4;

  // Trigger crash if descending into terrain/ocean below minimum clearance
  const minClearanceM = 3.5;
  if (aglM <= minClearanceM) {
    state.altM = state.groundM + minClearanceM;
    const impactSpeed = Math.abs(state.velU);
    if (impactSpeed > 11.5 || Math.abs(state.rollRad) > 0.72 || state.pitchRad < -0.35) {
      state.crashed = true;
      state.crashReason =
        state.groundM <= 2
          ? 'Impacted ocean surface at excessive descent rate'
          : 'Terrain impact detected — Pull up earlier to maintain clearance';
      state.throttle = 0;
      state.velU = 0;
    } else {
      // Gentle skim / bounce recovery if skimming near ground level
      state.velU = Math.max(0, state.velU);
      state.pitchRad = Math.max(0.03, state.pitchRad);
      state.rollRad *= 0.85;
    }
  }
}

export function buildTelemetrySnapshot(
  state: FlightState,
  wind: WindState
): FlightTelemetry {
  let windCrossKnots = 0;
  if (wind.enabled && wind.speedKnots > 0) {
    const relRad = (wind.directionDeg * DEG_TO_RAD) - state.headingRad;
    windCrossKnots = Math.round(wind.speedKnots * Math.sin(relRad));
  }

  return {
    airspeedKnots: Math.round(state.airspeedMs * MS_TO_KNOTS),
    altitudeFt: Math.round(state.altM * M_TO_FT),
    aglFt: Math.max(0, Math.round((state.altM - state.groundM) * M_TO_FT)),
    headingDeg: Math.round((state.headingRad * RAD_TO_DEG) % 360) || 360,
    verticalSpeedFpm: Math.round(state.verticalSpeedMs * MS_TO_FPM),
    throttlePct: Math.round(state.throttle * 100),
    pitchDeg: Math.round(state.pitchRad * RAD_TO_DEG),
    rollDeg: Math.round(state.rollRad * RAD_TO_DEG),
    lat: state.lat,
    lon: state.lon,
    groundFt: Math.round(state.groundM * M_TO_FT),
    aoaDeg: Math.round(state.aoaDeg * 10) / 10,
    gForce: Math.round(state.liftG * 10) / 10,
    isStalling: state.isStalling,
    terrainWarning: state.terrainWarning,
    crashed: state.crashed,
    crashReason: state.crashReason,
    windCrossKnots,
  };
}

export function metersToFeet(m: number): number {
  return Math.round(m * M_TO_FT);
}

export function feetToMeters(ft: number): number {
  return ft / M_TO_FT;
}
