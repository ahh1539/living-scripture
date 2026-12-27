import * as THREE from 'three';
import {
  clamp,
  createRng,
  dirFromHeadingElev,
  evalCubicBezier3,
  hexToLinearColor,
  lerp,
  smoothstep,
  TAU,
} from '../core/math.ts';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import {
  bed,
  edgeFactor,
  halfWidth,
  openAt,
  SEEDS,
  wallHeight,
  type SimulationState,
} from '../core/worldContract.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';

const RIBBON_SEGMENTS = 72;
const VERTS_PER_RIBBON = (RIBBON_SEGMENTS + 1) * 2;
const TOTAL_RIBBONS = 29;
const UP_VEC = new THREE.Vector3(0, 1, 0);
const ALT_UP_VEC = new THREE.Vector3(1, 0, 0);
const TURQUOISE = '#8FE6D8', STRAW = '#FFE49E', IVORY = '#FFF4D2';

const RIBBON_VERTEX_SHADER = /* glsl */ `
  attribute float aRibbonId;

  uniform vec4 uRibbonDyn[${TOTAL_RIBBONS}]; // opacity, revealStart, revealEnd, fleckStrength
  uniform vec4 uRibbonCfg[${TOTAL_RIBBONS}]; // scrollSpeed, streakFreq, skyBlendTop, phaseOffset
  uniform vec3 uRibbonColMain[${TOTAL_RIBBONS}];
  uniform vec3 uRibbonColTop[${TOTAL_RIBBONS}];

  varying vec2 vUv;
  varying float vViewDist;
  varying vec4 vDyn;
  varying vec4 vCfg;
  varying vec3 vColMain;
  varying vec3 vColTop;

  void main() {
    int id = int(aRibbonId + 0.5);
    vec4 dyn = uRibbonDyn[id];
    vUv = uv;
    vDyn = dyn;
    if (dyn.x <= 0.002) {
      vViewDist = 0.0;
      vCfg = vec4(0.0);
      vColMain = vec3(0.0);
      vColTop = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vCfg = uRibbonCfg[id];
    vColMain = uRibbonColMain[id];
    vColTop = uRibbonColTop[id];
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 mvPos = viewMatrix * wp;
    vViewDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const RIBBON_FRAGMENT_SHADER = /* glsl */ `
  ${GLSL_COMMON}

  uniform sampler2D uBrushTex;
  uniform sampler2D uCurlTex;
  uniform float uTime;
  uniform vec3 uColorFleck;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vUv;
  varying float vViewDist;
  varying vec4 vDyn;
  varying vec4 vCfg;
  varying vec3 vColMain;
  varying vec3 vColTop;

  void main() {
    float uOpacity = vDyn.x;
    if (uOpacity <= 0.002) discard;

    float uRevealStart = vDyn.y;
    float uRevealEnd = vDyn.z;
    float uFleckStrength = vDyn.w;
    float uScrollSpeed = vCfg.x;
    float uStreakFreq = vCfg.y;
    float uSkyBlendTop = vCfg.z;
    float uPhaseOffset = vCfg.w;

    float u = vUv.x;
    float v = vUv.y;

    // Reveal window along spline length (e.g. descending breath 0->1 over 3s)
    float revealMask =
      smoothstep(uRevealStart - 0.08, uRevealStart + 0.04, u) *
      (1.0 - smoothstep(uRevealEnd - 0.08, uRevealEnd + 0.02, u));
    float taper = smoothstep(0., .105, u) * (1. - smoothstep(.87, 1., u));
    float flow = u * 2.4 - uTime * uScrollSpeed + uPhaseOffset;
    // Long loads of colour with torn dry tips and a finer parallel knife edge.
    float breakUp = vnoise2(vec2(4.3*flow, uPhaseOffset + .37*v));
    float tooth = texture2D(uCurlTex,vec2(.36*flow, .24*v + uPhaseOffset)).a;
    vec4 dab = texture2D(uBrushTex, vec2(.51*flow, .22*v + uPhaseOffset));
    float chop = .5 + .5*sin(19.2*flow + 3.8*breakUp + .64*v + uPhaseOffset);
    float body = smoothstep(.22,.68, .49*breakUp + .51*chop + .17*(tooth-.5));
    float across = 2.*v - 1. + .11*sin(8.2*flow) + .09*(dab.r-.5);
    float aa = clamp(fwidth(v), .015, .42);
    float width = (.34 + .42*body) * (.22 + .78*taper);
    float mainLoad = 1. - smoothstep(.24*width, width + aa, abs(across+.11));
    float lip = 1. - smoothstep(.018, .11 + aa, abs(across-.6+.1*body));
    float bristles = .5 + .5*cos(TAU*(v*uStreakFreq + .13*sin(5.*flow)));
    bristles = mix(bristles, .5, smoothstep(.28,.85,aa*uStreakFreq));
    float streak = (.72 + .28*bristles) * (.78 + .22*dab.g);
    float ink = mainLoad * body + .52*lip*(.11 + .89*tooth)*smoothstep(.14,.61,breakUp);
    float alpha = uOpacity * revealMask * taper * ink * streak;
    alpha *= smoothstep(.38,1.8,vViewDist) * (1.-smoothstep(.81,1.,abs(2.*v-1.)));
    if (alpha < .002) discard;
    vec3 col = mix(vColMain, vColTop, uSkyBlendTop*(1.-smoothstep(.02,.38,u)));
    float head = (u-uRevealEnd+.048)*19.;
    float pulse = uSkyBlendTop * exp(-head*head) * (1.-smoothstep(.93,1.,uRevealEnd));
    float flick = smoothstep(.53,.86,.46*dab.r+.31*tooth+.23*breakUp);
    col *= 1. + uFleckStrength*(.12 + .18*body);
    col += uColorFleck * (pulse + uFleckStrength*(.18*lip + .21*flick));
    // The wind emits along its length; retain a legible distant contribution.
    col = applyWorldFog(col, uFogColor, uFogDensity*.39, vViewDist);
    gl_FragColor = vec4(col, clamp(alpha, 0., .9));
  }
`;

interface RibbonSlot {
  id: number;
  floatOffset: number;
  dyn: THREE.Vector4;
}

const tan = new THREE.Vector3(), prevTan = new THREE.Vector3();
const side = new THREE.Vector3(), rotAxis = new THREE.Vector3();
const rotQuat = new THREE.Quaternion(), view = new THREE.Vector3();
const finalSide = new THREE.Vector3();

/** Camera-facing width with a transported fallback at end-on tangents. */
function buildParallelTransportRibbon(
  points: readonly THREE.Vector3[],
  widths: readonly number[],
  outPositions: Float32Array,
  baseFloatOffset: number,
  eye: THREE.Vector3,
  minWidthRatio = 0,
  maxWidthRatio = 1
): void {
  const n = points.length;

  // Initial tangent and orthogonal width vector
  prevTan.subVectors(points[1], points[0]);
  if (prevTan.lengthSq() > 1e-10) prevTan.normalize();
  else prevTan.set(0, 0, 1);
  const refUp = Math.abs(prevTan.dot(UP_VEC)) > 0.92 ? ALT_UP_VEC : UP_VEC;
  side.crossVectors(prevTan, refUp).normalize();

  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (i === 0) {
      tan.copy(prevTan);
    } else if (i === n - 1) {
      tan.subVectors(points[i], points[i - 1]);
      if (tan.lengthSq() > 1e-10) tan.normalize();
      else tan.copy(prevTan);
    } else {
      tan.subVectors(points[i + 1], points[i - 1]);
      if (tan.lengthSq() > 1e-10) tan.normalize();
      else tan.copy(prevTan);
    }

    if (i > 0) {
      const dot = clamp(prevTan.dot(tan), -1, 1);
      if (dot < 0.99999) {
        rotAxis.crossVectors(prevTan, tan);
        const axisLen = rotAxis.length();
        if (axisLen > 1e-6) {
          rotAxis.divideScalar(axisLen);
          rotQuat.setFromAxisAngle(rotAxis, Math.acos(dot));
          side.applyQuaternion(rotQuat).normalize();
        }
      }
      // Keep orthogonal to tangent
      side.addScaledVector(tan, -side.dot(tan)).normalize();
      prevTan.copy(tan);
    }

    view.subVectors(eye, p);
    const distance = Math.max(.01, view.length());
    view.multiplyScalar(1 / distance);
    finalSide.crossVectors(tan, view);
    const facing = finalSide.length();
    if (finalSide.dot(side) < 0) finalSide.negate();
    side.lerp(finalSide.normalize(), smoothstep(.015, .13, facing)).normalize();
    finalSide.copy(side);
    const halfW = .5 * clamp(widths[i], distance*minWidthRatio, distance*maxWidthRatio);

    const idx = baseFloatOffset + i * 6;
    outPositions[idx] = p.x - finalSide.x * halfW;
    outPositions[idx + 1] = p.y - finalSide.y * halfW;
    outPositions[idx + 2] = p.z - finalSide.z * halfW;
    outPositions[idx + 3] = p.x + finalSide.x * halfW;
    outPositions[idx + 4] = p.y + finalSide.y * halfW;
    outPositions[idx + 5] = p.z + finalSide.z * halfW;
  }
}

/** Deterministic analytic curl approximation matching §3.4.2 flow field */
const windCurl = { fx: 0, fy: 0 };
function evalWindCurl(x: number, sShifted: number): { fx: number; fy: number } {
  const qx = x * 0.041;
  const qy = sShifted * 0.041;
  windCurl.fx =
    0.58 * Math.sin(qy * 2.1 + Math.cos(qx * 1.7)) +
    0.42 * Math.cos(qx * 3.1 - qy * 1.3);
  windCurl.fy =
    0.55 * Math.cos(qx * 2.3 + Math.sin(qy * 1.9)) +
    0.45 * Math.sin(qy * 2.9 + qx * 1.4);
  return windCurl;
}

interface SweepRibbonConfig {
  slot: RibbonSlot;
  isWallBranch: boolean;
  sideSign: number;
  baseX: number;
  sOffset: number;
  lengthMeters: number;
  baseWidth: number;
  isGold: boolean;
  wallClimbTarget: number;
  phase: number;
}

interface HighRibbonConfig {
  slot: RibbonSlot;
  sideSign: number;
  baseX: number;
  baseHeight: number;
  lengthMeters: number;
  sPhase: number;
  isGold: boolean;
}

/**
 * Choreographs the east wind (*ruach*) from the sky spirals down into the sea mouth,
 * sweeping dry ground and climbing the rising water walls (§3.4).
 * All 29 ribbons render in a single batched draw call with one shared ShaderMaterial.
 */
export class RuachWindSystem implements WorldSubsystem {
  public readonly group: THREE.Group;

  private readonly preCoils: RibbonSlot[] = [];
  private readonly descentRibbons: RibbonSlot[] = [];
  private readonly sweepRibbons: SweepRibbonConfig[] = [];
  private readonly campEddies: {
    slot: RibbonSlot;
    radius: number;
    yOffset: number;
    angleOffset: number;
  }[] = [];
  private readonly highRibbons: HighRibbonConfig[] = [];

  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly mergedMesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly ribbonDyn: THREE.Vector4[];

  // Reusable scratch arrays (zero per-frame allocations)
  private readonly ptsScratch: THREE.Vector3[];
  private readonly widthsScratch: number[];

  constructor(textures: PaintTextures) {
    this.group = new THREE.Group();
    this.group.name = 'RuachWindSystem';

    this.ptsScratch = Array.from({ length: RIBBON_SEGMENTS + 1 }, () => new THREE.Vector3());
    this.widthsScratch = new Array<number>(RIBBON_SEGMENTS + 1).fill(0.2);

    const totalVerts = TOTAL_RIBBONS * VERTS_PER_RIBBON;
    this.positions = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const ribbonIds = new Float32Array(totalVerts);
    const indices = new Uint16Array(TOTAL_RIBBONS * RIBBON_SEGMENTS * 6);

    let idxPtr = 0;
    for (let r = 0; r < TOTAL_RIBBONS; r++) {
      const vBase = r * VERTS_PER_RIBBON;
      for (let i = 0; i <= RIBBON_SEGMENTS; i++) {
        const u = i / RIBBON_SEGMENTS;
        const v0 = vBase + i * 2;
        uvs[v0 * 2] = u;
        uvs[v0 * 2 + 1] = 0;
        uvs[(v0 + 1) * 2] = u;
        uvs[(v0 + 1) * 2 + 1] = 1;
        ribbonIds[v0] = r;
        ribbonIds[v0 + 1] = r;
        if (i < RIBBON_SEGMENTS) {
          const a = v0;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices[idxPtr++] = a;
          indices[idxPtr++] = b;
          indices[idxPtr++] = c;
          indices[idxPtr++] = b;
          indices[idxPtr++] = d;
          indices[idxPtr++] = c;
        }
      }
    }

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setAttribute('aRibbonId', new THREE.BufferAttribute(ribbonIds, 1));
    this.geo.setIndex(new THREE.BufferAttribute(indices, 1));

    this.ribbonDyn = Array.from({ length: TOTAL_RIBBONS }, () => new THREE.Vector4(0, 0, 1, 1));
    const ribbonCfg = Array.from({ length: TOTAL_RIBBONS }, () => new THREE.Vector4(0.5, 4, 0, 0));
    const ribbonColMain = Array.from({ length: TOTAL_RIBBONS }, () => new THREE.Color());
    const ribbonColTop = Array.from({ length: TOTAL_RIBBONS }, () => new THREE.Color());

    let nextId = 0;
    const allocSlot = (
      colorMainHex: string,
      colorTopHex: string,
      streakFreq: number,
      phaseOffset: number,
      scrollSpeed: number,
      skyBlendTop: boolean,
      fleckStrength = 1.0
    ): RibbonSlot => {
      const id = nextId++;
      const dyn = this.ribbonDyn[id];
      dyn.set(0, 0, 1, fleckStrength);
      ribbonCfg[id].set(scrollSpeed, streakFreq, skyBlendTop ? 1 : 0, phaseOffset);
      ribbonColMain[id].copy(hexToLinearColor(colorMainHex));
      ribbonColTop[id].copy(hexToLinearColor(colorTopHex));
      return { id, floatOffset: id * VERTS_PER_RIBBON * 3, dyn };
    };

    const rng = createRng(SEEDS.SCENERY, 310);

    // 1. Pre-parting subtle midnight blue-black coils bending near the midnight surface (§3.4)
    for (let i = 0; i < 2; i++) {
      this.preCoils.push(
        allocSlot('#143B64', '#0B2951', 3.5, i * 1.7, 0.18, false, 0.08)
      );
    }

    // 2. Two descending luminous brushstroke ribbon groups from sky spirals A & B (§3.4.1)
    // Frozen witness eye O = (0, 2.97, 9), A -> (-2, 0.6, -180), B -> (+2, 0.6, -180)
    const witnessEye = new THREE.Vector3(0, 2.97, 9);
    const spiralDefs = [
      { heading: -24, elev: 29, turnsSign: 1, side: -1, colMain: TURQUOISE, colTop: '#589DE1' },
      { heading: 16, elev: 58, turnsSign: -1, side: 1, colMain: STRAW, colTop: '#87CBE0' },
    ];

    const bezP0 = new THREE.Vector3();
    const bezP1 = new THREE.Vector3();
    const bezP2 = new THREE.Vector3();
    const bezP3 = new THREE.Vector3();

    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const sd = spiralDefs[sIdx];
      const c = dirFromHeadingElev(sd.heading, sd.elev).normalize();
      const rVec = new THREE.Vector3().crossVectors(c, UP_VEC).normalize();
      const uVec = new THREE.Vector3().crossVectors(rVec, c).normalize();

      bezP0.copy(witnessEye).addScaledVector(c, 225);
      bezP1
        .copy(bezP0)
        .addScaledVector(rVec, (sIdx === 0 ? 35 : 61) * sd.turnsSign)
        .addScaledVector(uVec, 32);
      bezP2.set(sd.side * (sIdx === 0 ? 40 : 48), 25, -201);
      bezP3.set(sd.side * 2, 0.6, -180);

      // 3 companion strands per spiral group for rich layered brushstroke weight
      for (let strand = 0; strand < 3; strand++) {
        const slot = allocSlot(
          strand === 2 ? IVORY : strand === 0 ? sd.colMain : spiralDefs[1 - sIdx].colMain,
          sd.colTop,
          lerp(3.5, 5.5, rng()),
          rng() * 5.0,
          0.55 + strand * 0.08,
          true
        );

        const spread = strand === 0 ? 0 : strand === 1 ? -2.1 : 2.8;
        const strandOffset = new THREE.Vector3(spread, -sd.side * spread * .48, spread * .5);
        const wTop = strand === 0 ? 3.25 : 1.18;
        const wSea = strand === 0 ? 1.94 : .88;

        // Pre-bake static world Bézier geometry (world-space reprojected automatically as camera looks!)
        for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
          const u = k / RIBBON_SEGMENTS;
          evalCubicBezier3(bezP0, bezP1, bezP2, bezP3, u, this.ptsScratch[k]);
          const spreadWeight = .58 + .42 * (1 - u);
          this.ptsScratch[k].addScaledVector(strandOffset, spreadWeight);
          const twist = u * Math.PI * 3.6 + .21 * strand;
          const turn = Math.sin(u * Math.PI);
          this.ptsScratch[k].addScaledVector(rVec, sd.turnsSign * (9 + strand) * turn * Math.sin(twist));
          this.ptsScratch[k].addScaledVector(uVec, (6 + strand) * turn * Math.cos(twist));
          this.widthsScratch[k] = lerp(wTop, wSea, smoothstep(0.1, 0.95, u));
        }

        buildParallelTransportRibbon(
          this.ptsScratch,
          this.widthsScratch,
          this.positions,
          slot.floatOffset,
          witnessEye
        );

        this.descentRibbons.push(slot);
      }
    }

    // 3. 14 tapered flowing impasto sweep ribbons (§3.4.2, §3.4.3)
    for (let i = 0; i < 14; i++) {
      const isGold = i % 2 === 1;
      const isWallBranch = i < 5;
      const sideSign = i % 2 === 0 ? -1 : 1;
      const slot = allocSlot(
        i % 4 === 3 ? IVORY : isGold ? STRAW : TURQUOISE,
        '#71A5CB',
        lerp(3.2, 5.8, rng()),
        rng() * 10.0,
        lerp(0.65, 1.15, rng()),
        false
      );

      const baseX = isWallBranch
        ? sideSign * lerp(8.4, 10.4, rng())
        : lerp(-7.8, 7.8, (i - 5 + 0.5) / 9) + (rng() - 0.5) * 1.1;

      this.sweepRibbons.push({
        slot,
        isWallBranch,
        sideSign,
        baseX,
        sOffset: lerp(-6, 8, rng()),
        lengthMeters: isWallBranch ? lerp(53, 73, rng()) : lerp(35, 56, rng()),
        baseWidth: isWallBranch ? lerp(.41, .76, rng()) : lerp(.18, .37, rng()),
        isGold,
        wallClimbTarget: lerp(0.35, 0.86, rng()),
        phase: rng() * TAU,
      });
    }

    // 4. Passing eddies around the extended right forearm.
    for (let i = 0; i < 3; i++) {
      const isGold = i === 1;
      const slot = allocSlot(
        i === 2 ? IVORY : isGold ? STRAW : TURQUOISE,
        TURQUOISE,
        3.4,
        i * 2.7,
        0.95,
        false,
        isGold ? 0.85 : 0.35
      );
      this.campEddies.push({
        slot,
        radius: [.183, .244, .297][i],
        yOffset: [.015, -.034, .024][i],
        angleOffset: [0, 2.58, .63][i],
      });
    }

    // 5. High sustained overhead ribbons gliding through Act III crossing (§3.4.4)
    for (let i = 0; i < 4; i++) {
      const sideSign = i < 2 ? -1 : 1;
      const isGold = i % 2 === 1;
      const slot = allocSlot(
        i === 3 ? IVORY : isGold ? STRAW : TURQUOISE,
        '#71A5CB',
        4.2,
        rng() * 8.0,
        0.34,
        false,
        isGold ? 0.65 : 0.25
      );
      this.highRibbons.push({
        slot,
        sideSign,
        baseX: sideSign * lerp(4.8, 8.6, i % 2),
        baseHeight: lerp(11.5, 19.5, (i % 2) * 0.7 + 0.15),
        lengthMeters: lerp(96, 113, rng()),
        sPhase: [98, 183, 181, 104][i],
        isGold,
      });
    }

    this.posAttr.needsUpdate = true;

    this.mat = new THREE.ShaderMaterial({
      name: 'RuachWindBatched',
      vertexShader: RIBBON_VERTEX_SHADER,
      fragmentShader: RIBBON_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      fog: false,
      uniforms: {
        uBrushTex: { value: textures.brushRelief },
        uCurlTex: { value: textures.curlData },
        uTime: { value: 0 },
        uColorFleck: { value: hexToLinearColor(IVORY) },
        uFogColor: { value: hexToLinearColor('#243B59') },
        uFogDensity: { value: 0.0082 },
        uRibbonDyn: { value: this.ribbonDyn },
        uRibbonCfg: { value: ribbonCfg },
        uRibbonColMain: { value: ribbonColMain },
        uRibbonColTop: { value: ribbonColTop },
      },
    });

    this.mergedMesh = new THREE.Mesh(this.geo, this.mat);
    this.mergedMesh.name = 'RuachWindRibbons';
    this.mergedMesh.renderOrder = 25;
    this.mergedMesh.frustumCulled = false;
    this.group.add(this.mergedMesh);
  }

  public update(state: SimulationState, camera: THREE.PerspectiveCamera): void {
    const t = state.t;
    const pt = state.partingLatched ? Math.max(state.partingTime, 18) : state.partingTime;
    const partingOn = state.partingActive || state.partingLatched;
    const wind = state.wind;
    const closeQuiet = state.closeActive ? 1 - smoothstep(.2, 3.8, state.closeTime) : 1;
    const motionScale = state.reducedMotion ? 0.45 : 1.0;

    // Sync shared fog & clock uniforms
    const mu = this.mat.uniforms;
    mu['uTime'].value = t * motionScale;
    (mu['uFogColor'].value as THREE.Color).copy(state.photometrics.fogColor);
    mu['uFogDensity'].value = state.photometrics.fogDensity;

    let anyVisible = false;
    let posDirty = false;

    // ── 1. Pre-parting subtle midnight surface coils ─────────────────────────
    const preFade = partingOn ? 1 - smoothstep(0, 3.5, pt) : 1;
    const preVis = preFade > 0.01 && state.phase !== 'hub';
    for (let i = 0; i < this.preCoils.length; i++) {
      const slot = this.preCoils[i];
      if (!preVis) {
        slot.dyn.x = 0;
        continue;
      }
      anyVisible = true;
      posDirty = true;
      slot.dyn.x = 0.16 * preFade;
      const side = i === 0 ? -1 : 1;
      for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
        const u = k / RIBBON_SEGMENTS;
        const s = lerp(145, 6, u);
        const coilAngle = u * TAU * 1.4 + t * 0.18 * side + i * 2.1;
        const x = side * (6.5 + 4.5 * Math.sin(coilAngle));
        const y = 0.45 + 0.32 * Math.sin(u * Math.PI * 3 - t * 0.4);
        this.ptsScratch[k].set(x, y, -s);
        this.widthsScratch[k] = lerp(1.1, 0.35, u);
      }
      buildParallelTransportRibbon(this.ptsScratch, this.widthsScratch, this.positions, slot.floatOffset, camera.position);
    }

    // ── 2. Descending sky-to-sea ribbons ──
    const descentReveal = partingOn ? smoothstep(0.0, 3.0, pt) : 0;
    const descentFadeOut = partingOn ? 1 - smoothstep(6.4, 13.5, pt) : 0;
    const descentOp = descentReveal * descentFadeOut;
    const descentVis = descentOp > 0.005;

    for (let i = 0; i < this.descentRibbons.length; i++) {
      const slot = this.descentRibbons[i];
      if (!descentVis) {
        slot.dyn.x = 0;
        continue;
      }
      anyVisible = true;
      const isMain = i % 3 === 0;
      slot.dyn.x = (isMain ? .82 : .51) * descentFadeOut;
      slot.dyn.y = 0.0;
      slot.dyn.z = descentReveal;
    }

    // ── 3. 14 Flowing Impasto Sweep Ribbons (partingTime >= 2.6s onward) ─────
    const sweepOn = partingOn && pt > 2.5;
    const sweepFadeIn = sweepOn ? smoothstep(2.6, 3.6, pt) : 0;
    const fastElapsed = Math.max(0, Math.min(pt, 12) - 3);
    const frontS = 180 - 20 * fastElapsed;
    const sustainedShift = 20 * fastElapsed + 5 * Math.max(0, pt - 12);
    const sweepIntensity = sweepFadeIn * (1 - smoothstep(12, 16.6, pt)) * closeQuiet;
    const sweepVis = sweepIntensity > 0.01 && state.phase !== 'hub';

    for (let i = 0; i < this.sweepRibbons.length; i++) {
      const cfg = this.sweepRibbons[i];
      const slot = cfg.slot;
      if (!sweepVis) {
        slot.dyn.x = 0;
        continue;
      }
      anyVisible = true;
      posDirty = true;

      const baseOp = cfg.isGold ? .63 : .74;
      const nearShore = 1 - smoothstep(0, 78, frontS);
      slot.dyn.x = baseOp * sweepIntensity * (0.45 + 0.55 * wind) *
        (1 - nearShore * (cfg.isWallBranch ? .64 : .78));
      slot.dyn.y = 0.0;
      slot.dyn.z = 1.0;

      const anchor = frontS + cfg.sOffset - 5 * Math.max(0, pt - 12);

      for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
        const u = k / RIBBON_SEGMENTS;
        const s = anchor + (.72 - u) * cfg.lengthMeters;
        const { fx, fy } = evalWindCurl(cfg.baseX, s + sustainedShift);

        const bY = bed(s);
        const E = edgeFactor(s);
        const W = halfWidth(s);
        const op = openAt(s, state.partingTime, state.partingLatched);

        const waterY = lerp(Math.max(bY, 0), bY, op);
        const roll = u * TAU * .88 + cfg.phase + .54 * t * motionScale;
        const reach = Math.sin(u * Math.PI);
        const lift = smoothstep(1, 25, s) * (1 - smoothstep(165, 184, s));
        const arch = reach * lift * (1.73 + 1.4 * Math.sin(roll)) * (1 - .87 * nearShore);
        let x = cfg.baseX + 1.95 * fx + 1.68 * reach * Math.cos(roll);
        let y = waterY + .83 + .34 * fy + arch;
        let width = cfg.baseWidth * (0.65 + 0.55 * Math.sin(u * Math.PI));

        if (cfg.isWallBranch) {
          const climbU = smoothstep(.0, .36, u) * op * E;
          const wallH = wallHeight(s);
          const curl = Math.sin(roll + 1.3 * u) * reach;
          const span = lerp(.22, .83, 1 - smoothstep(.23, .84, u));
          x = cfg.sideSign * Math.min(W - 1.15, span * W + 1.94 * curl + .65 * fx);
          y += cfg.wallClimbTarget * wallH * climbU +
            lift * reach * (4.1 + 1.85 * Math.cos(roll)) * (1 - .94 * nearShore);
          width *= 1. + .46 * climbU;
        } else {
          const maxFloorX = Math.max(1.5, W - 2.2);
          x = clamp(x, -maxFloorX, maxFloorX);
          if (s < 0) {
            y += smoothstep(0, 16, -s) * 1.4;
          }
        }

        const landfallTaper = smoothstep(-6, 1, s) * (1 - smoothstep(178, 183, s));
        this.ptsScratch[k].set(x, y, -s);
        const distance = this.ptsScratch[k].distanceTo(camera.position);
        const floorWidth = cfg.isWallBranch ? .012 : i % 3 === 0 ? .006 : .0085;
        this.widthsScratch[k] = landfallTaper * Math.max(width, distance * floorWidth);
      }

      buildParallelTransportRibbon(
        this.ptsScratch,
        this.widthsScratch,
        this.positions,
        slot.floatOffset,
        camera.position, 0, .011
      );
    }

    // ── 4. Air arrives from the sea and wraps the forearm before passing west. ──
    const eddyWindow =
      state.partingActive
        ? smoothstep(1.6, 2.38, pt) * (1 - smoothstep(6.13, 6.8, pt))
        : 0;
    const eddyVis = eddyWindow > 0.005;

    if (eddyVis) {
      const pose = state.mosesPose;
      const yaw = pose.headingDeg * Math.PI / 180;
      const pitch = lerp(-1.305, .109, pose.rightHandExtend);
      const out = .34 + .113 * pose.rightHandExtend;
      const forward = .55 * Math.cos(pitch);
      const armOriginX = pose.x + Math.cos(yaw) * out + Math.sin(yaw) * forward;
      const armOriginY = pose.y + 1.467 + .56 * Math.sin(pitch);
      const armOriginZ = pose.z + Math.sin(yaw) * out - Math.cos(yaw) * forward;

      for (let i = 0; i < this.campEddies.length; i++) {
        const ed = this.campEddies[i];
        anyVisible = true;
        posDirty = true;

        ed.slot.dyn.x = (i === 0 ? .8 : i === 1 ? .71 : .54) * eddyWindow;
        ed.slot.dyn.y = smoothstep(6.14, 6.8, pt) * .74;
        ed.slot.dyn.z = smoothstep(1.6, 2.94, pt);

        for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
          const u = k / RIBBON_SEGMENTS;
          const approach = 1 - smoothstep(0., .38, u);
          const tail = smoothstep(.68, 1., u);
          const theta = ed.angleOffset + smoothstep(.16, .89, u) * TAU * 1.04 - pt * 1.85 * motionScale;
          const rad = ed.radius * (1 + .61 * tail + .48 * approach);
          const localX = Math.cos(theta) * rad + approach * (.64 + .13 * i) + tail * (i === 1 ? .06 : .32);
          const localY = ed.yOffset + Math.sin(theta) * rad * .76 + tail * .16 + approach * (.19 + .065 * i);
          const localZ = -.35 + .62 * u - approach * 1.78 + tail * .57;

          this.ptsScratch[k].set(armOriginX + localX, armOriginY + localY, armOriginZ + localZ);
          this.widthsScratch[k] = (i === 2 ? .026 : .053) * (.68 + .42 * Math.sin(u * Math.PI));
        }

        buildParallelTransportRibbon(
          this.ptsScratch,
          this.widthsScratch,
          this.positions,
          ed.slot.floatOffset,
          camera.position, 0, .014
        );
      }
    } else {
      for (let i = 0; i < this.campEddies.length; i++) this.campEddies[i].slot.dyn.x = 0;
    }

    // ── 5. Sustained overhead currents throughout Act III ──
    const highFadeIn = partingOn ? smoothstep(9., 15., pt) : 0;
    const highVis = highFadeIn * closeQuiet * smoothstep(0.06, 0.28, wind);
    const highShow = highVis > 0.008 && state.phase !== 'hub';

    for (let i = 0; i < this.highRibbons.length; i++) {
      const hr = this.highRibbons[i];
      const slot = hr.slot;
      if (!highShow) {
        slot.dyn.x = 0;
        continue;
      }
      anyVisible = true;
      posDirty = true;

      slot.dyn.x = (hr.isGold ? .37 : .5) * highVis;
      slot.dyn.y = 0.0;
      slot.dyn.z = 1.0;

      const travel = t * 5.0 * motionScale;

      for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
        const u = k / RIBBON_SEGMENTS;
        const s = hr.sPhase - u * hr.lengthMeters;
        const { fx, fy } = evalWindCurl(hr.baseX, s + travel);
        const roll = (s + travel) * .143 + i * 2.13;
        const x = hr.baseX * .81 + 1.76 * fx + 1.48 * Math.cos(roll);
        const y = bed(clamp(s, 0, 180)) + hr.baseHeight + 2.27 * fy + 1.93 * Math.sin(roll);
        this.ptsScratch[k].set(x, y, -s);
        this.widthsScratch[k] = lerp(.23, .58, Math.sin(u * Math.PI)) *
          smoothstep(-1, 9, s) * (1 - smoothstep(171, 181, s)) * openAt(s, pt, state.partingLatched);
      }

      buildParallelTransportRibbon(
        this.ptsScratch,
        this.widthsScratch,
        this.positions,
        slot.floatOffset,
        camera.position, 0, .018
      );
    }

    this.mergedMesh.visible = anyVisible;
    if (posDirty) this.posAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
