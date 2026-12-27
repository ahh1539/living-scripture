/**
 * Shared GLSL functions matching Art Direction Bible §1.1, §1.2, §2.2, §3.1.
 * Every world shader imports these so analytic height, parting, fog, curl,
 * and Pillar east-facing fire wash match CPU math identically.
 */

export const GLSL_COMMON = /* glsl */ `
#define TAU 6.28318530718
#define PI  3.14159265359

float sat(float v) { return clamp(v, 0.0, 1.0); }

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise2(p);
    p = m * p * 2.02;
    a *= 0.5;
  }
  return v;
}

/** Sample baked curl data tile: R=noise, G/B=dNoise, A=bristles (§3.1) */
vec2 sampleCurl(sampler2D curlTex, vec2 q) {
  vec4 d = texture2D(curlTex, q);
  return vec2(2.0 * d.b - 1.0, 1.0 - 2.0 * d.g);
}

/** Analytic bed(s) matching TypeScript worldContract.ts (§1.1) */
float bedHeight(float s) {
  if (s < 0.0) {
    return -0.15 * s + 7.0 * smoothstep(60.0, 78.0, -s);
  }
  if (s < 36.0) {
    return -6.0 * smoothstep(0.0, 36.0, s);
  }
  if (s <= 144.0) {
    return -6.0;
  }
  if (s <= 180.0) {
    return -6.0 * (1.0 - smoothstep(144.0, 180.0, s));
  }
  return 0.25 * min(s - 180.0, 30.0);
}

float edgeFactor(float s) {
  float edge = max(0.0, min(s, 180.0 - s));
  return smoothstep(0.0, 27.0, edge);
}

float corridorHalfWidth(float s) {
  float edge = max(0.0, min(s, 180.0 - s));
  return 11.0 + 2.5 * (1.0 - smoothstep(4.0, 32.0, edge));
}

/** Smooth ±0.8m natural winding centerline path through seabed, matching worldContract.ts */
float routeXAt(float s) {
  if (s <= 0.0 || s >= 180.0) return 0.0;
  float mouthFade = smoothstep(0.0, 20.0, s) * smoothstep(0.0, 20.0, 180.0 - s);
  float bend = 0.56 * sin(s * 0.135 + 0.45) + 0.34 * sin(s * 0.088 - 1.15);
  return clamp(bend, -0.82, 0.82) * mouthFade;
}

/** Asymmetric ±0.8m natural scalloped bank distance (>0) per side, matching worldContract.ts */
float rimXAt(float side, float s) {
  float base = corridorHalfWidth(s);
  if (s <= 0.0 || s >= 180.0) return base;
  float mouthFade = smoothstep(0.0, 14.0, s) * smoothstep(0.0, 14.0, 180.0 - s);
  float ph = side < 0.0 ? 0.35 : 2.65;
  float freqA = side < 0.0 ? 0.175 : 0.158;
  float freqB = side < 0.0 ? 0.31 : 0.285;
  float scallop = 0.52 * sin(s * freqA + ph) + 0.34 * sin(s * freqB + ph * 1.9 + 0.8);
  return base + clamp(scallop, -0.82, 0.82) * mouthFade;
}

/** Organic 3D rolling seabed topography (±0.35m), matching worldContract.ts identically */
float bedReliefAt(float x, float s) {
  if (s <= 0.0 || s >= 180.0) return 0.0;
  float mouthFade = smoothstep(0.0, 8.0, s) * smoothstep(0.0, 8.0, 180.0 - s);
  if (mouthFade <= 0.0) return 0.0;
  float side = x < 0.0 ? -1.0 : 1.0;
  float rLim = rimXAt(side, s);
  float wallFade = 1.0 - smoothstep(rLim - 0.6, rLim + 2.2, abs(x));
  if (wallFade <= 0.0) return 0.0;
  float warp = 1.65 * sin(0.068 * s + 0.19 * x + 0.6) + 0.9 * cos(0.11 * x - 0.045 * s);
  float bars = 0.21 * sin(0.24 * (s + 0.62 * x) + warp);
  float crossW = 0.11 * sin(0.54 * (x - 0.42 * s) + 0.55 * warp + 1.3);
  float ripples = 0.03 * sin(1.95 * (s - 0.28 * x) + 0.8 * sin(0.41 * x));
  return clamp(bars + crossW + ripples, -0.35, 0.35) * mouthFade * wallFade;
}

float wallHeightAt(float s) {
  float E = edgeFactor(s);
  return E * (30.0 + 2.1 * sin(TAU * (s - 90.0) / 72.0) + 0.8 * sin(TAU * (s - 90.0) / 19.0));
}

float openAt(float s, float partingTime, float partingLatched) {
  if (partingLatched > 0.5) return 1.0;
  if (partingTime <= 0.0) return 0.0;
  float arr = 3.0 + (180.0 - s) / 20.0;
  return smoothstep(arr, arr + 4.0, partingTime);
}

float hitTimeAt(float s) {
  return 4.5 + abs(s - 90.0) / 24.0;
}

float meetAt(float s, float closeTime, float closeActive) {
  if (closeActive < 0.5 || closeTime <= 0.0) return 0.0;
  float h = hitTimeAt(s);
  return smoothstep(h - 2.6, h, closeTime);
}

float floodAt(float s, float closeTime, float closeActive) {
  if (closeActive < 0.5 || closeTime <= 0.0) return 0.0;
  float h = hitTimeAt(s);
  return smoothstep(h, h + 2.8, closeTime);
}

/** Exact FogExp2 equation per §2.2: fog = 1 - exp(-(rho * max(0, -viewZ))^2) */
vec3 applyWorldFog(vec3 color, vec3 fogColor, float fogDensity, float viewDist) {
  float f = fogDensity * max(0.0, viewDist);
  float fogFactor = 1.0 - exp(-f * f);
  return mix(color, fogColor, clamp(fogFactor, 0.0, 1.0));
}

/** Analytic warm wash from the eastern face of the Pillar of Fire (§2.2, §5.4) */
vec3 pillarFireWash(vec3 worldPos, vec3 worldNormal, vec3 pillarFoot, float strength) {
  vec2 toReceiver = worldPos.xz - pillarFoot.xz;
  float distXZ = length(toReceiver);
  vec2 dirXZ = distXZ > 0.001 ? toReceiver / distXZ : vec2(0.0, -1.0);
  // East is (0, -1) in XZ (world -Z). Exclude Egypt (+Z side) completely!
  float eastMask = smoothstep(-0.18, 0.24, dot(dirXZ, vec2(0.0, -1.0)));
  vec3 toFire = normalize((pillarFoot + vec3(0.0, 9.0, -3.0)) - worldPos);
  float ndl = max(dot(worldNormal, toFire), 0.0);
  float atten = exp(-distXZ / 36.0) * 0.44;
  return vec3(1.0, 0.54, 0.16) * (eastMask * (0.28 + 0.72 * ndl) * atten * strength);
}
`;
