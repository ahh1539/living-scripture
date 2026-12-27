import * as THREE from 'three';
import {
  clamp,
  dirFromHeadingElev,
  evalCubicBezier3,
  evalKeyframes,
  hexToLinearColor,
  lerp,
  sat,
  smoothstep,
  TAU,
} from './math.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic Seeds (§0)
// ─────────────────────────────────────────────────────────────────────────────
export const SEEDS = {
  SCENERY: 141414,
  ACTORS: 1422,
  SKY: 1401,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Tight Unified Morning Watch Pursuit Clock (Round 2 §A)
// ─────────────────────────────────────────────────────────────────────────────
export const PURSUIT = {
  LIFT_END: 2.7,
  CROWN_MOUTH: 5.0,
  CROWN_CHANNEL: 9.4,
  GAZE_OPEN_START: 9.4,
  GAZE_OPEN_END: 10.0,
  CHIME: 9.8,
  LANCE: 10.0,
  FIRST_BIND: 10.0,
  HALT: 12.4,
  CLOSING: 12.5,
  STAGE_START_S: -22.0,
  CHARGE_SPEED: 10.35,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Analytic Terrain, Organic Seabed Topography & Winding Route (§1.1, Round 2 §A)
// Station s = -z, increasing east. Water at rest y = 0.
// ─────────────────────────────────────────────────────────────────────────────
export function bed(s: number): number {
  if (s < 0) {
    return -0.15 * s + 7 * smoothstep(60, 78, -s);
  }
  if (s < 36) {
    return -6 * smoothstep(0, 36, s);
  }
  if (s <= 144) {
    return -6;
  }
  if (s <= 180) {
    return -6 * (1 - smoothstep(144, 180, s));
  }
  return 0.25 * Math.min(s - 180, 30);
}

/** Smooth ±0.8m natural winding centerline path through the seabed, 0 at both mouths */
export function routeX(s: number): number {
  if (s <= 0 || s >= 180) return 0;
  const mouthFade = smoothstep(0, 20, s) * smoothstep(0, 20, 180 - s);
  const bend =
    0.56 * Math.sin(s * 0.135 + 0.45) +
    0.34 * Math.sin(s * 0.088 - 1.15);
  return clamp(bend, -0.82, 0.82) * mouthFade;
}

/** Asymmetric ±0.8m natural scalloped bank distance (>0) per side (-1 left, +1 right) */
export function rimX(side: number, s: number): number {
  const base = halfWidth(s);
  if (s <= 0 || s >= 180) return base;
  const mouthFade = smoothstep(0, 14, s) * smoothstep(0, 14, 180 - s);
  const ph = side < 0 ? 0.35 : 2.65;
  const freqA = side < 0 ? 0.175 : 0.158;
  const freqB = side < 0 ? 0.31 : 0.285;
  const scallop =
    0.52 * Math.sin(s * freqA + ph) +
    0.34 * Math.sin(s * freqB + ph * 1.9 + 0.8);
  return base + clamp(scallop, -0.82, 0.82) * mouthFade;
}

/**
 * Organic 3D seabed topography (rolling oblique sandbars, cross-swells, eroded ripples)
 * bounded to ±0.35m, tapering cleanly to 0 over 8m at both mouths & outside walls.
 * Mirrored identically in GLSL_COMMON!
 */
export function bedRelief(x: number, s: number): number {
  if (s <= 0 || s >= 180) return 0;
  const mouthFade = smoothstep(0, 8, s) * smoothstep(0, 8, 180 - s);
  if (mouthFade <= 0) return 0;
  const side = x < 0 ? -1 : 1;
  const rLim = rimX(side, s);
  const wallFade = 1 - smoothstep(rLim - 0.6, rLim + 2.2, Math.abs(x));
  if (wallFade <= 0) return 0;

  // Phase warp for natural organic non-repeating sandbars
  const warp = 1.65 * Math.sin(0.068 * s + 0.19 * x + 0.6) + 0.9 * Math.cos(0.11 * x - 0.045 * s);
  // Oblique rolling bars (18-32m wavelength, 0.21m amp)
  const bars = 0.21 * Math.sin(0.24 * (s + 0.62 * x) + warp);
  // Cross-swell (9-15m wavelength, 0.11m amp)
  const cross = 0.11 * Math.sin(0.54 * (x - 0.42 * s) + 0.55 * warp + 1.3);
  // Eroded tidal ripples (2.5-4m wavelength, 0.03m amp)
  const ripples = 0.03 * Math.sin(1.95 * (s - 0.28 * x) + 0.8 * Math.sin(0.41 * x));

  return clamp(bars + cross + ripples, -0.35, 0.35) * mouthFade * wallFade;
}

/** Full continuous ground height ground(x, s) including Moses' shelf, bedRelief & outer banks */
export function ground(x: number, s: number): number {
  const base = bed(s) + bedRelief(x, s);
  // Moses' rocky shelf at (-3.25, 2.25, +5) => s = -5
  const dx = x + 3.25;
  const ds = s + 5;
  const r = Math.hypot(dx, ds);
  const shelf = 1.5 * (1 - smoothstep(0.68, 1.62, r));

  // Outer broken desert banks west of sea (tapers to zero in last 5m before tide line)
  let outerBank = 0;
  const absX = Math.abs(x);
  if (absX > 14 && s < 0) {
    const tideTaper = smoothstep(0, 5, -s);
    outerBank =
      smoothstep(14, 31, absX) *
      (1.6 + 1.1 * Math.sin(0.13 * s + 0.4 * x)) *
      tideTaper;
  } else if (absX > 18 && s > 180) {
    // Gentle eastern dunes outside travel lanes
    const eastTaper = smoothstep(180, 194, s);
    outerBank =
      smoothstep(18, 46, absX) *
      (1.4 + 0.9 * Math.sin(0.09 * s - 0.3 * x)) *
      eastTaper;
  }

  return base + shelf + outerBank;
}

/** Analytic ground normal with 0.6m bevel smoothing across grade changes */
export function groundNormal(x: number, s: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.3;
  const hL = ground(x - eps, s);
  const hR = ground(x + eps, s);
  const hB = ground(x, s - eps); // z = -(s - eps) = z + eps
  const hF = ground(x, s + eps); // z = -(s + eps) = z - eps
  const dhdx = (hR - hL) / (2 * eps);
  const dhdz = (hB - hF) / (2 * eps); // since s = -z, d/dz = -d/ds
  return out.set(-dhdx, 1, -dhdz).normalize();
}

export const EYE_HEIGHT = 1.62;
export const PLAYER_RADIUS = 0.32;

// ─────────────────────────────────────────────────────────────────────────────
// Analytic Sea Corridor & Parting/Closing Wave Equations (§1.2)
// ─────────────────────────────────────────────────────────────────────────────
export function edgeFactor(s: number): number {
  if (s <= 0 || s >= 180) return 0;
  const edge = Math.min(s, 180 - s);
  return smoothstep(0, 27, edge);
}

export function halfWidth(s: number): number {
  const edge = Math.max(0, Math.min(s, 180 - s));
  return 11 + 2.5 * (1 - smoothstep(4, 32, edge));
}

export function wallHeight(s: number): number {
  const E = edgeFactor(s);
  if (E <= 0) return 0;
  return (
    E *
    (30 +
      2.1 * Math.sin((TAU * (s - 90)) / 72) +
      0.8 * Math.sin((TAU * (s - 90)) / 19))
  );
}

export function arrivalTime(s: number): number {
  return 3.0 + (180 - s) / 20;
}

export function openAt(s: number, partingTime: number, partingLatched: boolean): number {
  if (partingLatched) return 1;
  if (partingTime <= 0) return 0;
  const arr = arrivalTime(s);
  return smoothstep(arr, arr + 4.0, partingTime);
}

export function hitTime(s: number): number {
  return 4.5 + Math.abs(s - 90) / 24;
}

export function meetAt(s: number, closeTime: number, closeActive: boolean): number {
  if (!closeActive || closeTime <= 0) return 0;
  const h = hitTime(s);
  return smoothstep(h - 2.6, h, closeTime);
}

export function floodAt(s: number, closeTime: number, closeActive: boolean): number {
  if (!closeActive || closeTime <= 0) return 0;
  const h = hitTime(s);
  return smoothstep(h, h + 2.8, closeTime);
}

export function rimDistance(x: number, s: number): number {
  const side = x < 0 ? -1 : 1;
  return rimX(side, s) - Math.abs(x);
}

export function wetRim(x: number, s: number): number {
  return 1 - smoothstep(0.55, 2.45, rimDistance(x, s));
}

export function dryAt(
  x: number,
  s: number,
  partingTime: number,
  partingLatched: boolean,
  closeTime: number,
  closeActive: boolean
): number {
  if (s < 0 || s > 180) return 1;
  const op = openAt(s, partingTime, partingLatched);
  const fl = floodAt(s, closeTime, closeActive);
  return op * (1 - wetRim(x, s)) * (1 - fl);
}

// ─────────────────────────────────────────────────────────────────────────────
// Dawn & Wind Scalar Curves (§2.3, §3.4, Round 2 §A)
// ─────────────────────────────────────────────────────────────────────────────
export function computeDawn(
  furthestS: number,
  pursuitTime: number,
  closeTime: number
): number {
  const d =
    0.12 * smoothstep(110, 150, furthestS) +
    0.24 * smoothstep(150, 193, furthestS) +
    0.12 * smoothstep(0, PURSUIT.LANCE, pursuitTime) +
    0.52 * smoothstep(0, 14, closeTime);
  return sat(d);
}

export function computeWind(
  partingTime: number,
  partingActive: boolean,
  partingLatched: boolean,
  closeTime: number,
  closeActive: boolean
): number {
  let w = 0.18;
  if (partingActive || partingLatched) {
    const pt = partingLatched ? Math.max(partingTime, 18) : partingTime;
    const rise = smoothstep(0, 3, pt);
    const settle = smoothstep(12, 18, pt);
    w = lerp(0.18, 1.0, rise);
    w = lerp(w, 0.42, settle);
  }
  if (closeActive && closeTime > 0) {
    w = lerp(w, 0.06, smoothstep(4, 14, closeTime));
  }
  return w;
}

// ─────────────────────────────────────────────────────────────────────────────
// Principal Blocking Queries (§1.3)
// ─────────────────────────────────────────────────────────────────────────────
export interface MosesBlockingPose {
  x: number;
  y: number;
  z: number;
  s: number;
  headingDeg: number; // 0 = -Z, +90 = +X, 180 = +Z
  staffLift: number; // 0..0.48 m
  rightHandExtend: number; // 0..1
  returnGesture: number; // 0..1
  isWalking: boolean;
  walkPhase: number;
}

const MOSES_WALK_X: ReadonlyArray<readonly [number, number]> = [
  [0, -3.25],
  [2, -2.0],
  [5, -0.55],
  [105, -0.55],
  [117, 2.9],
  [122, 3.25],
];

const MOSES_WALK_S: ReadonlyArray<readonly [number, number]> = [
  [0, -5],
  [2, -2.7],
  [5, 2],
  [105, 178],
  [117, 198],
  [122, 204],
];

export function getMosesBlocking(
  partingTime: number,
  partingActive: boolean,
  walkTime: number,
  walkActive: boolean,
  closeTime: number,
  closeActive: boolean
): MosesBlockingPose {
  let x = -3.25;
  let s = -5;
  let headingDeg = 18;
  let staffLift = 0;
  let rightHandExtend = 0;
  let returnGesture = 0;
  let isWalking = false;
  let walkPhase = 0;

  if (walkActive && walkTime > 0) {
    x = evalKeyframes(MOSES_WALK_X, walkTime);
    s = evalKeyframes(MOSES_WALK_S, walkTime);
    if (walkTime < 122) {
      isWalking = true;
      walkPhase = walkTime * 1.12 * TAU;
      const dt = 0.25;
      const nx = evalKeyframes(MOSES_WALK_X, Math.min(122, walkTime + dt));
      const ns = evalKeyframes(MOSES_WALK_S, Math.min(122, walkTime + dt));
      const dx = nx - x;
      const ds = ns - s;
      if (Math.hypot(dx, ds) > 0.001) {
        headingDeg = Math.atan2(dx, ds) * (180 / Math.PI);
      }
      if (walkTime > 118) {
        const turnU = smoothstep(118, 122, walkTime);
        headingDeg = lerp(headingDeg, 180, turnU);
      }
    } else {
      x = 3.25;
      s = 204;
      headingDeg = 180;
    }
  } else if (partingActive) {
    // Act II on the rocky shelf
    staffLift = 0.48 * smoothstep(0, 2.0, partingTime) * (1 - smoothstep(14.8, 16.2, partingTime));
    rightHandExtend =
      smoothstep(1.6, 3.0, partingTime) * (1 - smoothstep(14.8, 16.0, partingTime));
    const turnDown = smoothstep(15.6, 18.0, partingTime);
    headingDeg = lerp(18, 5, turnDown);
  }

  if (closeActive && closeTime > 0) {
    x = 3.25;
    s = 204;
    headingDeg = 180;
    returnGesture =
      smoothstep(0, 2.2, closeTime) * (1 - smoothstep(9.0, 12.0, closeTime));
  }

  const y = ground(x, s);
  return {
    x,
    y,
    z: -s,
    s,
    headingDeg,
    staffLift,
    rightHandExtend,
    returnGesture,
    isWalking,
    walkPhase,
  };
}

export interface PillarBlockingState {
  foot: THREE.Vector3;
  crown: THREE.Vector3;
  baseLift: number; // 0 = grounded column, 1 = base drawn up into crown during pursuit
  lowCloudPeel: THREE.Vector3;
  gazeOpen: number; // 0..1 crown opening at pursuit 17.4..18
  gazeShaftStrength: number; // 0..1 downward solar shaft
  dissolve: number; // 0..1 rose cloud dissolve during closing 4.5..12
}

const P_START = new THREE.Vector3(-9, 0.3, 2);
const P_CTRL1 = new THREE.Vector3(-4, 22, 12);
const P_CTRL2 = new THREE.Vector3(-3, 29, 39);
const P_CAMP = new THREE.Vector3(-8, 8.1, 54);
const P_HOLD = new THREE.Vector3(-5, 8.7, 58);
const P_PEEL_END = new THREE.Vector3(-16, 11, 61);
const P_C0 = new THREE.Vector3(-5, 72.7, 58);
const P_C1 = new THREE.Vector3(-3, 66, 0);
const P_C2 = new THREE.Vector3(0, 48, -90);

export function getPillarBlocking(
  shoreTime: number,
  partingTime: number,
  partingActive: boolean,
  partingLatched: boolean,
  pursuitTime: number,
  pursuitActive: boolean,
  closeTime: number,
  closeActive: boolean,
  out?: PillarBlockingState
): PillarBlockingState {
  const foot = out ? out.foot : new THREE.Vector3();
  if (shoreTime < 6) {
    foot.copy(P_START);
  } else if (shoreTime <= 14) {
    const u = smoothstep(6, 14, shoreTime);
    evalCubicBezier3(P_START, P_CTRL1, P_CTRL2, P_CAMP, u, foot);
  } else {
    const shiftU = partingActive || partingLatched
      ? smoothstep(0, 12, partingLatched ? 12 : partingTime)
      : 0;
    foot.lerpVectors(P_CAMP, P_HOLD, shiftU);
  }

  const crown = out ? out.crown.set(foot.x, foot.y + 64, foot.z) : new THREE.Vector3(foot.x, foot.y + 64, foot.z);
  const lowCloudPeel = out ? out.lowCloudPeel.copy(foot) : foot.clone();
  let baseLift = 0;
  let gazeOpen = 0;
  let gazeShaftStrength = 0;
  let dissolve = 0;

  if (pursuitActive || closeActive) {
    const pt = closeActive ? Math.max(pursuitTime, PURSUIT.CLOSING) : pursuitTime;
    baseLift = smoothstep(0, PURSUIT.LIFT_END, pt);
    lowCloudPeel.lerpVectors(P_HOLD, P_PEEL_END, baseLift);

    // Crown trajectory: (-5,72.7,58) -> (-3,66,0) [0..5.0] -> (0,48,-90) [5.0..9.4]
    if (pt <= PURSUIT.CROWN_MOUTH) {
      crown.lerpVectors(P_C0, P_C1, smoothstep(0, PURSUIT.CROWN_MOUTH, pt));
    } else {
      crown.lerpVectors(P_C1, P_C2, smoothstep(PURSUIT.CROWN_MOUTH, PURSUIT.CROWN_CHANNEL, pt));
    }

    gazeOpen = smoothstep(PURSUIT.GAZE_OPEN_START, PURSUIT.GAZE_OPEN_END, pt);
    if (pt >= PURSUIT.LANCE) {
      const since = pt - PURSUIT.LANCE;
      const peak = smoothstep(0, 0.16, since);
      const settle = lerp(1.0, 0.46, smoothstep(0.38, 1.35, since));
      gazeShaftStrength = peak * settle;
    }
  }

  if (closeActive && closeTime > 0) {
    gazeShaftStrength *= 1 - smoothstep(0, 2.0, closeTime);
    dissolve = smoothstep(4.5, 12.0, closeTime);
    gazeOpen *= 1 - dissolve;
  }

  if (out) {
    out.baseLift = baseLift;
    out.gazeOpen = gazeOpen;
    out.gazeShaftStrength = gazeShaftStrength;
    out.dissolve = dissolve;
    return out;
  }

  return {
    foot,
    crown,
    baseLift,
    lowCloudPeel,
    gazeOpen,
    gazeShaftStrength,
    dissolve,
  };
}

/**
 * Lead chariot axle station s during staging & tight pursuit (Round 2 §A).
 * Stages smoothly from ridge (-76) toward -22 under cloud cover once Israel clears west mouth;
 * eases up to ~10.35 m/s over 0.6s, hits s~78 at t=10.0s, brakes to s~90.4 by t=12.4s.
 */
export function getEgyptLeadAxleS(
  shoreTime: number,
  pursuitTime: number,
  pursuitActive: boolean,
  closeActive: boolean,
  stageProgress = 0
): number {
  const stagedS = lerp(-78 + 2 * smoothstep(3, 20, shoreTime), PURSUIT.STAGE_START_S, sat(stageProgress));
  if (!pursuitActive && !closeActive) {
    return stagedS;
  }
  const pt = closeActive ? Math.max(pursuitTime, PURSUIT.CLOSING) : pursuitTime;
  const startS = PURSUIT.STAGE_START_S;
  // Ease speed from 0 -> 10.35 m/s over first 0.6s (integral = 0.5*v*0.6 = 3.105m; then 9.4*10.35 = 97.29m => ~78.4 at t=10)
  const ramp = 0.6;
  const vMax = PURSUIT.CHARGE_SPEED;
  if (pt <= ramp) {
    return startS + 0.5 * (vMax / ramp) * pt * pt;
  }
  if (pt <= PURSUIT.LANCE) {
    return startS + 0.5 * vMax * ramp + vMax * (pt - ramp);
  }
  const sAtLance = startS + 0.5 * vMax * ramp + vMax * (PURSUIT.LANCE - ramp);
  const brakeDur = PURSUIT.HALT - PURSUIT.LANCE; // 2.4s
  const u = clamp(pt - PURSUIT.LANCE, 0, brakeDur);
  // Constant decel to 0 over brakeDur: s += vMax*u - 0.5*(vMax/brakeDur)*u^2 => +12.42m => 90.8
  return sAtLance + vMax * u - 0.5 * (vMax / brakeDur) * u * u;
}

export interface ChariotPose {
  index: number;
  file: number;
  rank: number;
  x: number;
  y: number;
  s: number;
  z: number;
  heading: number; // radians, 0 = east (-Z)
  pitch: number; // ground slope pitch
  roll: number; // failure / terrain roll
  travel: number; // metres rolled from staging start (for wheels & hooves)
  failureAge: number; // seconds since local axle failure began (0 if not failing)
  leftWheel: [number, number, number]; // world [x, y, z]
  rightWheel: [number, number, number]; // world [x, y, z]
}

// Deterministic organic echelon seeds for 12 vanguard chariots (4 files × 3 ranks)
// ±1.4m lateral, ±3.5m longitudinal, ±5° weave — constrained so adjacent teams never collide
const CHARIOT_BASE_FILES = [-5.75, -1.9, 1.9, 5.75] as const;
const CHARIOT_SEEDS: ReadonlyArray<{
  dx: number;
  ds: number;
  weaveFreq: number;
  weavePhase: number;
  weaveAmp: number;
  speedMul: number;
  failDelay: number;
}> = [
  { dx: -0.75, ds: 1.6, weaveFreq: 0.42, weavePhase: 0.4, weaveAmp: 0.068, speedMul: 1.015, failDelay: 0.0 },
  { dx: 0.55, ds: 2.9, weaveFreq: 0.37, weavePhase: 1.9, weaveAmp: 0.075, speedMul: 1.022, failDelay: 0.08 },
  { dx: -0.45, ds: 0.8, weaveFreq: 0.48, weavePhase: 3.1, weaveAmp: 0.062, speedMul: 1.008, failDelay: 0.14 },
  { dx: 0.82, ds: -1.1, weaveFreq: 0.39, weavePhase: 4.5, weaveAmp: 0.078, speedMul: 0.995, failDelay: 0.21 },
  { dx: 0.68, ds: -0.6, weaveFreq: 0.45, weavePhase: 2.2, weaveAmp: 0.072, speedMul: 1.004, failDelay: 0.26 },
  { dx: -0.88, ds: 1.9, weaveFreq: 0.34, weavePhase: 5.1, weaveAmp: 0.082, speedMul: 0.992, failDelay: 0.33 },
  { dx: 0.72, ds: -1.8, weaveFreq: 0.51, weavePhase: 0.9, weaveAmp: 0.065, speedMul: 0.985, failDelay: 0.39 },
  { dx: -0.62, ds: 0.7, weaveFreq: 0.41, weavePhase: 3.8, weaveAmp: 0.074, speedMul: 0.988, failDelay: 0.45 },
  { dx: -0.52, ds: -2.4, weaveFreq: 0.36, weavePhase: 1.4, weaveAmp: 0.079, speedMul: 0.976, failDelay: 0.52 },
  { dx: 0.94, ds: 1.2, weaveFreq: 0.46, weavePhase: 4.2, weaveAmp: 0.068, speedMul: 0.982, failDelay: 0.58 },
  { dx: -0.78, ds: -1.3, weaveFreq: 0.40, weavePhase: 2.7, weaveAmp: 0.072, speedMul: 0.972, failDelay: 0.65 },
  { dx: 0.48, ds: -3.1, weaveFreq: 0.44, weavePhase: 5.6, weaveAmp: 0.084, speedMul: 0.968, failDelay: 0.72 },
];

/** Allocate a reusable ChariotPose scratch buffer for zero-GC hot loops. */
export function createChariotPoseScratch(): ChariotPose {
  return {
    index: 0,
    file: 0,
    rank: 0,
    x: 0,
    y: 0,
    s: 0,
    z: 0,
    heading: 0,
    pitch: 0,
    roll: 0,
    travel: 0,
    failureAge: 0,
    leftWheel: [0, 0, 0],
    rightWheel: [0, 0, 0],
  };
}

/** Authoritative world pose & ±0.88m wheel contacts for chariot i (0..11), shared by D, F, and Pillar */
export function chariotPose(state: SimulationState, index: number, out?: ChariotPose): ChariotPose {
  const i = clamp(Math.floor(index), 0, 11);
  const rank = Math.floor(i / 4);
  const file = i % 4;
  const spec = CHARIOT_SEEDS[i];

  const baseS = state.leadAxleS;
  const activeCharge = state.pursuitActive || state.closeActive;
  const pt = state.closeActive ? Math.max(state.pursuitTime, PURSUIT.CLOSING) : state.pursuitTime;
  const echelonScale = activeCharge ? smoothstep(0, 1.5, pt) : 0.45;

  // Uneven longitudinal echelon spacing (rank spacing ~8.2m + organic ±3.1m stagger)
  const sRaw = baseS - rank * 8.2 + spec.ds * echelonScale;
  const travel = Math.max(0, sRaw - (PURSUIT.STAGE_START_S - rank * 8.2 + spec.ds * 0.45));

  // Local failure clock starting at PURSUIT.FIRST_BIND (10.0s) + staggered offset
  const bindTime = PURSUIT.FIRST_BIND + spec.failDelay;
  const failureAge = activeCharge && pt >= bindTime ? pt - bindTime : 0;
  const failProgress = sat(failureAge / 1.4);

  // Natural weaving lateral path following routeX(s) gently inside safe dry rim
  const weaveVal = Math.sin(pt * spec.weaveFreq * TAU * 0.25 + spec.weavePhase) * (1 - failProgress);
  const routeCenter = routeX(sRaw) * 0.55;
  const maxSafeX = sRaw > 0 && sRaw < 180 ? Math.min(7.2, halfWidth(sRaw) - 3.0) : 7.5;
  const rawX = routeCenter + CHARIOT_BASE_FILES[file] + spec.dx * echelonScale + weaveVal * 0.48;
  const veerSign = file < 2 ? -1 : 1;
  const veerX = veerSign * 0.45 * smoothstep(0, 1.6, failureAge);
  const x = clamp(rawX + veerX, -maxSafeX, maxSafeX);

  const y = ground(x, sRaw) - 0.16 * smoothstep(0, 1.4, failureAge);
  const yAhead = ground(x, sRaw + 1.2);
  const slopePitch = Math.atan2(yAhead - y, 1.2);

  // Heading weave ±5° (0.087 rad) plus chaotic yaw during failure
  const heading =
    weaveVal * spec.weaveAmp * echelonScale +
    veerSign * 0.16 * smoothstep(0, 1.2, failureAge);

  // Axle wobble ±11° (0.19 rad) decaying smoothly after halt
  const wobbleDecay = 1 - smoothstep(1.8, 3.0, failureAge);
  const roll =
    failureAge > 0
      ? Math.sin(failureAge * 2.8 * TAU) * 0.19 * wobbleDecay + veerSign * 0.12 * failProgress
      : 0;

  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const halfAxle = 0.88;
  const lx = x - cosH * halfAxle;
  const lz = -sRaw - sinH * halfAxle;
  const rx = x + cosH * halfAxle;
  const rz = -sRaw + sinH * halfAxle;
  const ly = ground(lx, -lz);
  const ry = ground(rx, -rz);
  const pitch = slopePitch + 0.105 * failProgress;

  if (out) {
    out.index = i;
    out.file = file;
    out.rank = rank;
    out.x = x;
    out.y = y;
    out.s = sRaw;
    out.z = -sRaw;
    out.heading = heading;
    out.pitch = pitch;
    out.roll = roll;
    out.travel = travel;
    out.failureAge = failureAge;
    out.leftWheel[0] = lx;
    out.leftWheel[1] = ly;
    out.leftWheel[2] = lz;
    out.rightWheel[0] = rx;
    out.rightWheel[1] = ry;
    out.rightWheel[2] = rz;
    return out;
  }

  return {
    index: i,
    file,
    rank,
    x,
    y,
    s: sRaw,
    z: -sRaw,
    heading,
    pitch,
    roll,
    travel,
    failureAge,
    leftWheel: [lx, ly, lz],
    rightWheel: [rx, ry, rz],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Simulation Snapshot & Engine Phases (§0, §7.3)
// ─────────────────────────────────────────────────────────────────────────────
export type EnginePhase =
  | 'hub'
  | 'shore'
  | 'parting'
  | 'walk'
  | 'bluff'
  | 'pursuit'
  | 'closing'
  | 'song';

export interface LanternSlot {
  active: boolean;
  position: THREE.Vector3;
  intensity: number;
}

export interface PhotometricState {
  keyColor: THREE.Color;
  keyIntensity: number;
  keyDir: THREE.Vector3;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fogColor: THREE.Color;
  fogDensity: number;
  exposure: number;
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
  skyZenith: THREE.Color;
  skyHorizon: THREE.Color;
}

export interface SimulationState {
  t: number; // unpaused seconds in chapter (or hub)
  dt: number;
  phase: EnginePhase;
  act: 0 | 1 | 2 | 3 | 4; // 0 = hub, 1..4 = editorial acts
  actTime: number;
  shoreTime: number;
  partingTime: number;
  partingActive: boolean;
  partingLatched: boolean;
  walkTime: number;
  walkActive: boolean;
  pursuitTime: number;
  pursuitActive: boolean;
  closeTime: number;
  closeActive: boolean;
  furthestS: number;
  dawn: number;
  wind: number;
  lampOn: boolean;
  lampRaise: number; // 0 = lowered/extinguished, 1 = raised/lit
  lastRowS: number;
  leadAxleS: number;

  // Player & camera state
  playerPos: THREE.Vector3; // foot position (x, ground(x, s), -s)
  eyePos: THREE.Vector3;
  playerHeading: number; // radians, 0 = -Z, + = toward +X
  playerPitch: number; // radians
  playerSpeed: number;
  stepPhase: number;

  // User preferences
  autoPace: boolean;
  guidedFraming: boolean;
  reducedMotion: boolean;
  captionsEnabled: boolean;
  muted: boolean;
  paused: boolean;

  // Shared lighting / sky outputs
  moonDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  photometrics: PhotometricState;
  mosesPose: MosesBlockingPose;
  pillar: PillarBlockingState;
  lanternSlots: [LanternSlot, LanternSlot, LanternSlot];

  // Dynamic hint flags
  standFirmPrompt: boolean;
  lookBackPrompt: boolean;
  controlsHintVisible: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Photometric Presets & Color Keys (§2.1, §2.2)
// ─────────────────────────────────────────────────────────────────────────────
export interface PhotometricPreset {
  zenith: string;
  horizon: string;
  keyHex: string;
  keyIntensity: number;
  keyHeading: number;
  keyElev: number;
  hemiSkyHex: string;
  hemiGroundHex: string;
  hemiIntensity: number;
  fogHex: string;
  fogDensity: number;
  exposure: number;
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
}

export const PHOTOMETRIC_PRESETS: Record<'hub' | 'act1' | 'act2' | 'act3' | 'act4', PhotometricPreset> = {
  hub: {
    zenith: '#060D25',
    horizon: '#203B68',
    keyHex: '#A4C8FF',
    keyIntensity: 1.05,
    keyHeading: -32,
    keyElev: 42,
    hemiSkyHex: '#8CA8F5',
    hemiGroundHex: '#392956',
    hemiIntensity: 0.58,
    fogHex: '#101D40',
    fogDensity: 0.021,
    exposure: 0.97,
    bloomThreshold: 1.05,
    bloomStrength: 0.65,
    bloomRadius: 0.38,
  },
  act1: {
    zenith: '#081538',
    horizon: '#315785',
    keyHex: '#ABCFFF',
    keyIntensity: 1.36,
    keyHeading: 24,
    keyElev: 22,
    hemiSkyHex: '#8BAAF1',
    hemiGroundHex: '#A86848',
    hemiIntensity: 0.74,
    fogHex: '#243B59',
    fogDensity: 0.0082,
    exposure: 1.04,
    bloomThreshold: 1.16,
    bloomStrength: 0.52,
    bloomRadius: 0.32,
  },
  act2: {
    zenith: '#0B2251',
    horizon: '#588EA3',
    keyHex: '#C0EAFF',
    keyIntensity: 1.85,
    keyHeading: 24,
    keyElev: 22,
    hemiSkyHex: '#92CBF0',
    hemiGroundHex: '#AC785B',
    hemiIntensity: 0.88,
    fogHex: '#375D71',
    fogDensity: 0.0065,
    exposure: 1.02,
    bloomThreshold: 1.22,
    bloomStrength: 0.66,
    bloomRadius: 0.4,
  },
  act3: {
    zenith: '#081A45',
    horizon: '#386883',
    keyHex: '#A3D6FF',
    keyIntensity: 1.53,
    keyHeading: 24,
    keyElev: 22,
    hemiSkyHex: '#77B9CF',
    hemiGroundHex: '#BD865E',
    hemiIntensity: 0.92,
    fogHex: '#245063',
    fogDensity: 0.006,
    exposure: 1.06,
    bloomThreshold: 1.2,
    bloomStrength: 0.44,
    bloomRadius: 0.28,
  },
  act4: {
    zenith: '#526FAA',
    horizon: '#FFCB83',
    keyHex: '#FFD399',
    keyIntensity: 3.35,
    keyHeading: -12,
    keyElev: 11,
    hemiSkyHex: '#B1CAEE',
    hemiGroundHex: '#E49B71',
    hemiIntensity: 1.18,
    fogHex: '#D5A28A',
    fogDensity: 0.0062,
    exposure: 0.91,
    bloomThreshold: 1.45,
    bloomStrength: 0.49,
    bloomRadius: 0.36,
  },
};

export const SHARED_PIGMENTS = {
  prussianBlue: '#0B2951',
  cobalt: '#2854A5',
  ultramarine: '#263E89',
  viridian: '#177A70',
  cadmiumYellow: '#FFCF43',
  ochre: '#C98C36',
  bone: '#E8D5AC',
  burntUmber: '#633929',
  carbon: '#111727',
  egyptCrimson: '#B43826',
  deepBlueSea: '#082849',
  viridianSea: '#168D84',
  mintSea: '#70DCC9',
  rimSea: '#B7F5DF',
  goldText: '#F7DEAA',
} as const;

interface LinearPreset {
  zenith: THREE.Color;
  horizon: THREE.Color;
  key: THREE.Color;
  keyIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fog: THREE.Color;
  fogDensity: number;
  exposure: number;
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
}

function compilePreset(p: PhotometricPreset): LinearPreset {
  return {
    zenith: hexToLinearColor(p.zenith),
    horizon: hexToLinearColor(p.horizon),
    key: hexToLinearColor(p.keyHex),
    keyIntensity: p.keyIntensity,
    hemiSky: hexToLinearColor(p.hemiSkyHex),
    hemiGround: hexToLinearColor(p.hemiGroundHex),
    hemiIntensity: p.hemiIntensity,
    fog: hexToLinearColor(p.fogHex),
    fogDensity: p.fogDensity,
    exposure: p.exposure,
    bloomThreshold: p.bloomThreshold,
    bloomStrength: p.bloomStrength,
    bloomRadius: p.bloomRadius,
  };
}

const LIN_PRESETS = {
  hub: compilePreset(PHOTOMETRIC_PRESETS.hub),
  act1: compilePreset(PHOTOMETRIC_PRESETS.act1),
  act2: compilePreset(PHOTOMETRIC_PRESETS.act2),
  act3: compilePreset(PHOTOMETRIC_PRESETS.act3),
  act4: compilePreset(PHOTOMETRIC_PRESETS.act4),
};

function blendLinearPreset(
  a: LinearPreset,
  b: LinearPreset,
  u: number,
  out: PhotometricState
): void {
  out.skyZenith.copy(a.zenith).lerp(b.zenith, u);
  out.skyHorizon.copy(a.horizon).lerp(b.horizon, u);
  out.keyColor.copy(a.key).lerp(b.key, u);
  out.keyIntensity = lerp(a.keyIntensity, b.keyIntensity, u);
  out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, u);
  out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, u);
  out.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, u);
  out.fogColor.copy(a.fog).lerp(b.fog, u);
  out.fogDensity = lerp(a.fogDensity, b.fogDensity, u);
  out.exposure = lerp(a.exposure, b.exposure, u);
  out.bloomThreshold = lerp(a.bloomThreshold, b.bloomThreshold, u);
  out.bloomStrength = lerp(a.bloomStrength, b.bloomStrength, u);
  out.bloomRadius = lerp(a.bloomRadius, b.bloomRadius, u);
}

/** Update photometric lighting state smoothly across Acts I -> II -> III -> IV (§2.3) */
export function updatePhotometrics(state: SimulationState): void {
  const out = state.photometrics;
  if (state.phase === 'hub') {
    blendLinearPreset(LIN_PRESETS.hub, LIN_PRESETS.hub, 0, out);
    dirFromHeadingElev(-32, 42, out.keyDir);
    return;
  }

  // Moon vector fixed at (+24°, 22°); Sun rises at -12°, elev -5° -> 11°
  dirFromHeadingElev(24, 22, state.moonDir);
  const sunElev = lerp(-5, 11, smoothstep(0.42, 1.0, state.dawn));
  dirFromHeadingElev(-12, sunElev, state.sunDir);

  const pt = state.partingLatched ? Math.max(state.partingTime, 18) : state.partingTime;
  const u12 = state.partingActive || state.partingLatched ? smoothstep(0, 4, pt) : 0;
  const u23 = state.partingActive || state.partingLatched ? smoothstep(13, 18, pt) : 0;

  // Base act I -> II -> III
  blendLinearPreset(LIN_PRESETS.act1, LIN_PRESETS.act2, u12, out);
  if (u23 > 0) {
    out.skyZenith.lerp(LIN_PRESETS.act3.zenith, u23);
    out.skyHorizon.lerp(LIN_PRESETS.act3.horizon, u23);
    out.keyColor.lerp(LIN_PRESETS.act3.key, u23);
    out.keyIntensity = lerp(out.keyIntensity, LIN_PRESETS.act3.keyIntensity, u23);
    out.hemiSky.lerp(LIN_PRESETS.act3.hemiSky, u23);
    out.hemiGround.lerp(LIN_PRESETS.act3.hemiGround, u23);
    out.hemiIntensity = lerp(out.hemiIntensity, LIN_PRESETS.act3.hemiIntensity, u23);
    out.fogColor.lerp(LIN_PRESETS.act3.fog, u23);
    out.fogDensity = lerp(out.fogDensity, LIN_PRESETS.act3.fogDensity, u23);
    out.exposure = lerp(out.exposure, LIN_PRESETS.act3.exposure, u23);
    out.bloomThreshold = lerp(out.bloomThreshold, LIN_PRESETS.act3.bloomThreshold, u23);
    out.bloomStrength = lerp(out.bloomStrength, LIN_PRESETS.act3.bloomStrength, u23);
    out.bloomRadius = lerp(out.bloomRadius, LIN_PRESETS.act3.bloomRadius, u23);
  }

  // Blend III -> IV using dawn progress d (§2.3)
  const d = state.dawn;
  if (d > 0) {
    out.skyZenith.lerp(LIN_PRESETS.act4.zenith, d);
    out.skyHorizon.lerp(LIN_PRESETS.act4.horizon, d);
    out.hemiSky.lerp(LIN_PRESETS.act4.hemiSky, d);
    out.hemiGround.lerp(LIN_PRESETS.act4.hemiGround, d);
    out.hemiIntensity = lerp(out.hemiIntensity, LIN_PRESETS.act4.hemiIntensity, d);
    out.fogColor.lerp(LIN_PRESETS.act4.fog, d);
    out.fogDensity = lerp(out.fogDensity, LIN_PRESETS.act4.fogDensity, d);
    out.exposure = lerp(out.exposure, LIN_PRESETS.act4.exposure, d);
    out.bloomThreshold = lerp(out.bloomThreshold, LIN_PRESETS.act4.bloomThreshold, d);
    out.bloomStrength = lerp(out.bloomStrength, LIN_PRESETS.act4.bloomStrength, d);
    out.bloomRadius = lerp(out.bloomRadius, LIN_PRESETS.act4.bloomRadius, d);
  }

  // Separate moon fade-out & sun fade-in so shadow never sweeps across the set (§2.3)
  const moonFade = 1 - smoothstep(0.22, 0.74, d);
  const sunRise = smoothstep(0.38, 1.0, d);
  if (d < 0.49) {
    out.keyDir.copy(state.moonDir);
    out.keyIntensity *= moonFade;
  } else {
    out.keyDir.copy(state.sunDir);
    out.keyColor.copy(LIN_PRESETS.act4.key);
    out.keyIntensity = LIN_PRESETS.act4.keyIntensity * sunRise;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Locked Hub & Story Copy (Exact match with Scholarship §4 & Art Bible §6.2, §7.2)
// ─────────────────────────────────────────────────────────────────────────────
export const HUB_COPY = {
  header: 'Living Scripture',
  subtitle: 'Through the Waters of Chaos into New Creation',
  chapters: [
    {
      id: 'moses' as const,
      roman: 'I',
      chapterLabel: 'Chapter I — Moses & the Sea of Reeds',
      citationStatus: 'Exodus 14–15 · Playable Now',
      title: 'THE PARTING OF THE DEEP',
      teaser:
        'A wind sweeps the dark sea all night. Dry ground rises. Slaves walk through death into dawn.',
      playable: true,
    },
    {
      id: 'noah' as const,
      roman: 'II',
      chapterLabel: 'Chapter II — Noah & the Ark',
      citationStatus: 'Genesis 6–8 · Constellation Preview',
      title: 'THE VESSEL ABOVE THE FLOOD',
      teaser:
        'When the fountains of the great deep break open, a wooden ark carries a remnant toward a new earth.',
      playable: false,
    },
    {
      id: 'birth' as const,
      roman: 'III',
      chapterLabel: 'Chapter III — The Birth of Jesus',
      citationStatus: 'Matthew 1–2; Luke 2; John 1 · Constellation Preview',
      title: 'THE GLORY MADE FLESH',
      teaser:
        'Under a star in Bethlehem, the fiery Presence enters the world—to lead all creation on its final Exodus home.',
      playable: false,
    },
  ],
} as const;

export interface CaptionCue {
  id: string;
  type: 'title' | 'poetry';
  text: string;
  reference: string;
  fadeIn: number;
  fadeOut: number;
}

export const BEAT_CAPTIONS: Record<string, CaptionCue> = {
  act1_title: {
    id: 'act1_title',
    type: 'title',
    text: 'THE SEA OF REEDS',
    reference: 'Exod. 14:9–14',
    fadeIn: 0.5,
    fadeOut: 0.65,
  },
  beat1: {
    id: 'beat1',
    type: 'poetry',
    text: "Behind them, Pharaoh's chariots. Before them, the deep.",
    reference: 'Exod. 14:9–10',
    fadeIn: 0.65,
    fadeOut: 0.85,
  },
  beat2: {
    id: 'beat2',
    type: 'poetry',
    text: '"Do not fear. Stand firm, and see the deliverance of the LORD."',
    reference: 'Exod. 14:13–14',
    fadeIn: 0.65,
    fadeOut: 0.85,
  },
  act2_title: {
    id: 'act2_title',
    type: 'title',
    text: 'WIND OVER THE DEEP',
    reference: 'Exod. 14:19–22',
    fadeIn: 0.5,
    fadeOut: 0.65,
  },
  beat3: {
    id: 'beat3',
    type: 'poetry',
    text: 'Darkness to the empire. Fire to the free.',
    reference: 'Exod. 14:19–20',
    fadeIn: 0.65,
    fadeOut: 0.85,
  },
  beat4: {
    id: 'beat4',
    type: 'poetry',
    text: 'All night His east wind swept the waters—and dry land rose from the abyss.',
    reference: 'Exod. 14:21–22',
    fadeIn: 0.65,
    fadeOut: 0.85,
  },
  act3_title: {
    id: 'act3_title',
    type: 'title',
    text: 'THE MORNING WATCH',
    reference: 'Exod. 14:23–28',
    fadeIn: 0.5,
    fadeOut: 0.65,
  },
  beat5: {
    id: 'beat5',
    type: 'poetry',
    text: "At first light, the Pillar looked down—and the deep reclaimed the dragon's pride.",
    reference: 'Exod. 14:24–28',
    fadeIn: 0.65,
    fadeOut: 0.85,
  },
  act4_title: {
    id: 'act4_title',
    type: 'title',
    text: 'THE FAR SHORE',
    reference: 'Exod. 15:1–21',
    fadeIn: 0.5,
    fadeOut: 0.65,
  },
  beat6: {
    id: 'beat6',
    type: 'poetry',
    text: '"The LORD has become my salvation—He will plant us on His holy mountain, and reign forever."',
    reference: 'Exod. 15:2, 17–18',
    fadeIn: 0.65,
    fadeOut: 0.85,
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Sightline Plates for Guided Framing & Visual QA (§1.4)
// ─────────────────────────────────────────────────────────────────────────────
export interface SightlinePlate {
  id: string;
  eye: [number, number, number];
  lookAt?: [number, number, number];
  lookDir?: [number, number]; // [headingDeg, elevDeg]
}

export const SIGHTLINE_PLATES: Record<string, SightlinePlate> = {
  first_breath: { id: 'first_breath', eye: [0, 4.02, 16], lookAt: [-0.9, 3.86, 5] },
  turn_egypt: { id: 'turn_egypt', eye: [0, 4.02, 16], lookAt: [-2, 17, 64] },
  staff_wind: { id: 'staff_wind', eye: [0, 2.97, 9], lookAt: [-1.25, 3.6, 4] },
  gates_open: { id: 'gates_open', eye: [0, 2.97, 9], lookAt: [0, 7, -38] },
  first_descent: { id: 'first_descent', eye: [0, -1.38, -18], lookAt: [1, 1.3, -53] },
  smallness: { id: 'smallness', eye: [0, -4.38, -64], lookAt: [-12, 6.5, -76] },
  cathedral: { id: 'cathedral', eye: [0, -4.38, -90], lookDir: [0, 72] },
  whale: { id: 'whale', eye: [0, -4.38, -102], lookAt: [15, 10, -119] },
  first_rose: { id: 'first_rose', eye: [0, -1.38, -162], lookAt: [0, 3, -211] },
  deliverance: { id: 'deliverance', eye: [0, 9.12, -210], lookAt: [0.7, -2.8, -92] },
  silence: { id: 'silence', eye: [0, 9.12, -210], lookAt: [0, 0, -132] },
  song: { id: 'song', eye: [0, 9.12, -210], lookAt: [-2.6, 9.25, -222] },
};

export function createInitialSimulationState(): SimulationState {
  const spawnX = 0;
  const spawnS = -16;
  const spawnY = ground(spawnX, spawnS);
  const state: SimulationState = {
    t: 0,
    dt: 1 / 60,
    phase: 'hub',
    act: 0,
    actTime: 0,
    shoreTime: 0,
    partingTime: 0,
    partingActive: false,
    partingLatched: false,
    walkTime: 0,
    walkActive: false,
    pursuitTime: 0,
    pursuitActive: false,
    closeTime: 0,
    closeActive: false,
    furthestS: spawnS,
    dawn: 0,
    wind: 0.18,
    lampOn: true,
    lampRaise: 1,
    lastRowS: -45,
    leadAxleS: -78,
    playerPos: new THREE.Vector3(spawnX, spawnY, -spawnS),
    eyePos: new THREE.Vector3(spawnX, spawnY + EYE_HEIGHT, -spawnS),
    playerHeading: -0.08, // slightly toward Moses left of center
    playerPitch: -0.02,
    playerSpeed: 0,
    stepPhase: 0,
    autoPace: false,
    guidedFraming: false,
    reducedMotion:
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    captionsEnabled: true,
    muted: false,
    paused: false,
    moonDir: dirFromHeadingElev(24, 22),
    sunDir: dirFromHeadingElev(-12, -5),
    photometrics: {
      keyColor: hexToLinearColor(PHOTOMETRIC_PRESETS.hub.keyHex),
      keyIntensity: PHOTOMETRIC_PRESETS.hub.keyIntensity,
      keyDir: dirFromHeadingElev(-32, 42),
      hemiSky: hexToLinearColor(PHOTOMETRIC_PRESETS.hub.hemiSkyHex),
      hemiGround: hexToLinearColor(PHOTOMETRIC_PRESETS.hub.hemiGroundHex),
      hemiIntensity: PHOTOMETRIC_PRESETS.hub.hemiIntensity,
      fogColor: hexToLinearColor(PHOTOMETRIC_PRESETS.hub.fogHex),
      fogDensity: PHOTOMETRIC_PRESETS.hub.fogDensity,
      exposure: PHOTOMETRIC_PRESETS.hub.exposure,
      bloomThreshold: PHOTOMETRIC_PRESETS.hub.bloomThreshold,
      bloomStrength: PHOTOMETRIC_PRESETS.hub.bloomStrength,
      bloomRadius: PHOTOMETRIC_PRESETS.hub.bloomRadius,
      skyZenith: hexToLinearColor(PHOTOMETRIC_PRESETS.hub.zenith),
      skyHorizon: hexToLinearColor(PHOTOMETRIC_PRESETS.hub.horizon),
    },
    mosesPose: getMosesBlocking(0, false, 0, false, 0, false),
    pillar: getPillarBlocking(0, 0, false, false, 0, false, 0, false),
    lanternSlots: [
      { active: false, position: new THREE.Vector3(), intensity: 0 },
      { active: false, position: new THREE.Vector3(), intensity: 0 },
      { active: false, position: new THREE.Vector3(), intensity: 0 },
    ],
    standFirmPrompt: false,
    lookBackPrompt: false,
    controlsHintVisible: false,
  };
  return state;
}
