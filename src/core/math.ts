import * as THREE from 'three';

export const TAU = Math.PI * 2;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function sat(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smoothstep S(a, b, v) with a < b per Art Direction Bible §1.1 */
export function smoothstep(a: number, b: number, v: number): number {
  const x = sat((v - a) / (b - a));
  return x * x * (3 - 2 * x);
}

export function smootherstep(a: number, b: number, v: number): number {
  const x = sat((v - a) / (b - a));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * World direction vector from heading (deg, 0 faces -Z, positive toward +X)
 * and elevation (deg, positive upward) per §1.1:
 * D(a, e) = (sin(a)*cos(e), sin(e), -cos(a)*cos(e))
 */
export function dirFromHeadingElev(
  headingDeg: number,
  elevDeg: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const a = headingDeg * DEG2RAD;
  const e = elevDeg * DEG2RAD;
  const ce = Math.cos(e);
  return out.set(Math.sin(a) * ce, Math.sin(e), -Math.cos(a) * ce);
}

export function evalCubicBezier3(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  t: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const u = 1 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;
  out.set(
    uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
    uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z
  );
  return out;
}

/** Monotone smooth interpolation between keyframes without overshoot */
export function evalKeyframes(
  keys: ReadonlyArray<readonly [number, number]>,
  t: number
): number {
  if (t <= keys[0][0]) return keys[0][1];
  const last = keys.length - 1;
  if (t >= keys[last][0]) return keys[last][1];
  for (let i = 0; i < last; i++) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (t <= t1) {
      const u = smoothstep(t0, t1, t);
      return lerp(v0, v1, u);
    }
  }
  return keys[last][1];
}

/** Deterministic Mulberry32 PRNG indexed by (seed, streamId) per §0 */
export function createRng(baseSeed: number, streamId = 0): () => number {
  let state = (baseSeed ^ Math.imul(streamId + 1, 0x9e3779b1)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = Math.imul(state ^ (state >>> 15), 1 | state);
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic signed value noise in [-1, 1] for flicker & wind modulation */
export function noiseSigned1D(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const h = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return (s - Math.floor(s)) * 2 - 1;
  };
  return lerp(h(i), h(i + 1), u);
}

/** Shortest signed angle difference in radians */
export function angleDiffRad(target: number, current: number): number {
  let d = (target - current) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** Linear color interpolation helper from sRGB hex swatches */
export function hexToLinearColor(hex: string): THREE.Color {
  const c = new THREE.Color();
  c.setStyle(hex, THREE.SRGBColorSpace);
  return c;
}
