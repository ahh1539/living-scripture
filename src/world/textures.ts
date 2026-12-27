import * as THREE from 'three';
import { clamp, createRng, lerp, sat, smoothstep, TAU } from '../core/math.ts';
import { SEEDS } from '../core/worldContract.ts';
import type { PaintTextures } from '../core/types.ts';

type RGB = readonly [number, number, number];

function parseHexRGB(hex: string): RGB {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function createCanvas2D(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for painterly texture generation');
  }
  return { canvas, ctx };
}

/**
 * Generates periodic multi-octave smooth value noise on a size x size grid
 * plus its 95th-percentile normalized curl vector field and sparse bristle breaks (§3.1).
 */
function buildCurlDataTexture(): {
  texture: THREE.DataTexture;
  curlX: Float32Array;
  curlY: Float32Array;
  size: number;
} {
  const size = 512;
  const mask = size - 1;
  const rng = createRng(SEEDS.SCENERY, 10);

  const octaves: ReadonlyArray<readonly [number, number]> = [
    [4, 0.44],
    [8, 0.26],
    [16, 0.15],
    [32, 0.09],
    [64, 0.06],
  ];

  const scalar = new Float32Array(size * size);

  for (const [period, amp] of octaves) {
    const grid = new Float32Array(period * period);
    for (let i = 0; i < grid.length; i++) {
      grid[i] = rng();
    }
    const pMask = period - 1;
    const scale = period / size;

    for (let y = 0; y < size; y++) {
      const fy = y * scale;
      const y0 = Math.floor(fy) & pMask;
      const y1 = (y0 + 1) & pMask;
      const ty = fy - Math.floor(fy);
      const sy = ty * ty * (3 - 2 * ty);
      const row0 = y0 * period;
      const row1 = y1 * period;
      const outRow = y * size;

      for (let x = 0; x < size; x++) {
        const fx = x * scale;
        const x0 = Math.floor(fx) & pMask;
        const x1 = (x0 + 1) & pMask;
        const tx = fx - Math.floor(fx);
        const sx = tx * tx * (3 - 2 * tx);

        const a = grid[row0 + x0];
        const b = grid[row0 + x1];
        const c = grid[row1 + x0];
        const d = grid[row1 + x1];
        const v = lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
        scalar[outRow + x] += v * amp;
      }
    }
  }

  // Normalize scalar field to [0, 1]
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < scalar.length; i++) {
    const v = scalar[i];
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const invRange = maxV > minV ? 1 / (maxV - minV) : 1;
  for (let i = 0; i < scalar.length; i++) {
    scalar[i] = (scalar[i] - minV) * invRange;
  }

  // Central differences (dNoise/dx, dNoise/dy) on periodic torus
  const gxArr = new Float32Array(size * size);
  const gyArr = new Float32Array(size * size);
  const magArr = new Float32Array(size * size);
  let maxMag = 0;

  for (let y = 0; y < size; y++) {
    const yUp = ((y - 1) & mask) * size;
    const yMid = y * size;
    const yDn = ((y + 1) & mask) * size;

    for (let x = 0; x < size; x++) {
      const xL = (x - 1) & mask;
      const xR = (x + 1) & mask;
      const gx = (scalar[yMid + xR] - scalar[yMid + xL]) * 0.5;
      const gy = (scalar[yDn + x] - scalar[yUp + x]) * 0.5;
      const mag = Math.hypot(gx, gy);
      const idx = yMid + x;
      gxArr[idx] = gx;
      gyArr[idx] = gy;
      magArr[idx] = mag;
      if (mag > maxMag) maxMag = mag;
    }
  }

  // Find 95th percentile magnitude using a 512-bin histogram (§3.1)
  const bins = 512;
  const hist = new Uint32Array(bins);
  const invMaxMag = maxMag > 1e-8 ? (bins - 1) / maxMag : 0;
  for (let i = 0; i < magArr.length; i++) {
    hist[Math.min(bins - 1, Math.floor(magArr[i] * invMaxMag))]++;
  }
  const targetCount = Math.floor(magArr.length * 0.95);
  let accum = 0;
  let p95 = maxMag;
  for (let b = 0; b < bins; b++) {
    accum += hist[b];
    if (accum >= targetCount) {
      p95 = ((b + 0.5) / (bins - 1)) * maxMag;
      break;
    }
  }
  const invP95 = p95 > 1e-8 ? 1 / p95 : 1;

  // Periodic sparse bristle break channel (anisotropic streaks along X)
  const bristleRng = createRng(SEEDS.SCENERY, 11);
  const bPeriodX = 16;
  const bPeriodY = 128;
  const bGrid = new Float32Array(bPeriodX * bPeriodY);
  for (let i = 0; i < bGrid.length; i++) {
    bGrid[i] = bristleRng();
  }

  const rgba = new Uint8Array(size * size * 4);
  const curlX = new Float32Array(size * size);
  const curlY = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const by = (y * bPeriodY) / size;
    const by0 = Math.floor(by) & (bPeriodY - 1);
    const by1 = (by0 + 1) & (bPeriodY - 1);
    const ty = by - Math.floor(by);
    const sy = ty * ty * (3 - 2 * ty);
    const rowOffset = y * size;

    for (let x = 0; x < size; x++) {
      const idx = rowOffset + x;
      let gx = gxArr[idx] * invP95;
      let gy = gyArr[idx] * invP95;
      const len = Math.hypot(gx, gy);
      if (len > 1) {
        gx /= len;
        gy /= len;
      }

      // Store divergence-free curl for CPU atlas generation: (dN/dy, -dN/dx)
      curlX[idx] = gy;
      curlY[idx] = -gx;

      // Sample periodic bristle break value
      const bx = (x * bPeriodX) / size;
      const bx0 = Math.floor(bx) & (bPeriodX - 1);
      const bx1 = (bx0 + 1) & (bPeriodX - 1);
      const tx = bx - Math.floor(bx);
      const sx = tx * tx * (3 - 2 * tx);
      const b00 = bGrid[by0 * bPeriodX + bx0];
      const b10 = bGrid[by0 * bPeriodX + bx1];
      const b01 = bGrid[by1 * bPeriodX + bx0];
      const b11 = bGrid[by1 * bPeriodX + bx1];
      const bVal = lerp(lerp(b00, b10, sx), lerp(b01, b11, sx), sy);
      // Sparse breaks: high solid coverage with crisp dry-brush interruptions
      const bristleBreak = smoothstep(0.18, 0.48, bVal);

      const p = idx * 4;
      rgba[p] = Math.round(sat(scalar[idx]) * 255);
      rgba[p + 1] = Math.round(sat(gx * 0.5 + 0.5) * 255);
      rgba[p + 2] = Math.round(sat(gy * 0.5 + 0.5) * 255);
      rgba[p + 3] = Math.round(sat(bristleBreak) * 255);
    }
  }

  const texture = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  texture.name = 'paint.curlData';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  return { texture, curlX, curlY, size };
}

/**
 * Generates a 1024x1024 seamless impasto brush relief tile with 7-13 parallel
 * dry bristle streaks per tapered dab wrapped across torus boundaries (§3.1).
 * R = impasto height, G = parallel dry bristle streaks, B = flank ridge, A = coverage mask.
 */
function buildBrushReliefTexture(): THREE.CanvasTexture {
  const size = 1024;
  const mask = size - 1;
  const rng = createRng(SEEDS.SCENERY, 20);

  const heightBuf = new Float32Array(size * size);
  const streakBuf = new Float32Array(size * size);
  const ridgeBuf = new Float32Array(size * size);
  const maskBuf = new Float32Array(size * size);

  // Expose dark scumbled ground between separate loads.
  heightBuf.fill(0.075);
  streakBuf.fill(0.18);
  ridgeBuf.fill(0.02);
  maskBuf.fill(0.18);

  const dabCount = 790;
  for (let i = 0; i < dabCount; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const knife = i % 5 === 0;
    const comma = !knife && i > 365;
    const bend = (rng() < 0.5 ? -1 : 1) * (knife ? 0.14 : comma ? 1.32 : 0.86);
    const angle = 0.43 * Math.sin(TAU * (cx + cy * 2) / size) + (rng() - 0.5) * (comma ? 1.5 : 0.66);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Three scales: broad base, mid body, crisp top dabs
    const tier = i < 95 ? 0 : i < 365 ? 1 : 2;
    const hl =
      tier === 0
        ? lerp(85, 145, rng())
        : tier === 1
          ? lerp(44, 92, rng())
          : lerp(22, 54, rng());
    const hw =
      tier === 0
        ? lerp(16, 28, rng())
        : tier === 1
          ? lerp(9, 18, rng())
          : lerp(4, 10, rng());

    const bristles = 7 + Math.floor(rng() * 7); // 7..13 parallel dry bristle streaks
    const bristlePhase = rng() * TAU;
    const breakFreq = lerp(2.2, 5.2, rng());
    const breakPhase = rng() * TAU;
    const intensity = lerp(0.68, 1.0, rng());
    const flankSign = rng() > 0.5 ? 1 : -1;

    const boundX = Math.ceil(Math.abs(cosA) * hl + Math.abs(sinA) * hw * 2) + 2;
    const boundY = Math.ceil(Math.abs(sinA) * hl + Math.abs(cosA) * hw * 2) + 2;
    const minX = Math.floor(cx) - boundX;
    const maxX = Math.floor(cx) + boundX;
    const minY = Math.floor(cy) - boundY;
    const maxY = Math.floor(cy) + boundY;

    const invHl = 1 / hl;
    const invHw = 1 / hw;

    for (let py = minY; py <= maxY; py++) {
      const dy = py - cy;
      const wy = (py & mask) * size;
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const u = (dx * cosA + dy * sinA) * invHl;
        const absU = Math.abs(u);
        if (absU >= 1.0) continue;

        const v = (-dx * sinA + dy * cosA) * invHw + bend * (u * u - 0.4);
        const w = knife ? 0.92 - 0.08 * u : Math.sqrt(1 - u * u) * (comma ? 0.76 + 0.57 * u : 1);
        const absV = Math.abs(v);
        if (absV >= w) continue;

        const vNorm = v / w;
        const absVNorm = Math.abs(vNorm);

        const edgeSoft = (1 - smoothstep(0.86, 1, absVNorm)) * (1 - smoothstep(knife ? 0.97 : 0.86, 1, absU));
        if (edgeSoft <= 0.002) continue;

        // 7-13 parallel dry bristle streaks with dry end breaks
        const bristleWave = 0.5 + 0.5 * Math.cos(vNorm * Math.PI * bristles + bristlePhase);
        const dryMod = 0.5 + 0.5 * Math.sin(u * breakFreq * Math.PI + vNorm * 4.3 + breakPhase);
        const tipDry = 1.0 - 0.55 * smoothstep(0.55, 1.0, absU) * (1.0 - dryMod);
        const streak = sat((0.28 + 0.72 * bristleWave * bristleWave) * tipDry);

        // Convex impasto profile + raised flank ridge on one side (§3.1)
        const convex = Math.sqrt(Math.max(0, 1 - absVNorm * absVNorm));
        const oneFlank = Math.exp(-Math.pow((vNorm * flankSign - 0.72) / 0.22, 2));
        const bothRidges = Math.exp(-Math.pow((absVNorm - 0.8) / 0.18, 2));
        const lip = Math.exp(-Math.pow((u - 0.83 + 0.07 * vNorm) / 0.145, 2));
        const ridge = sat(0.83 * oneFlank + 0.37 * bothRidges + lip);
        const hVal = sat(((knife ? 0.57 : 0.46 * convex) + 0.28 * streak + 0.58 * ridge) * intensity);
        const blend = edgeSoft * (0.88 + 0.12 * streak) * smoothstep(0, 0.19, dryMod + streak - 0.24);

        const idx = wy + (px & mask);
        heightBuf[idx] = lerp(heightBuf[idx], hVal, blend);
        streakBuf[idx] = lerp(streakBuf[idx], streak * intensity, blend);
        ridgeBuf[idx] = Math.max(ridgeBuf[idx] * (1 - blend * 0.45), ridge * intensity);
        maskBuf[idx] = lerp(maskBuf[idx], sat(0.45 + 0.55 * edgeSoft * tipDry), blend * 0.75);
      }
    }
  }

  const { canvas, ctx } = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    data[p] = Math.round(sat(heightBuf[i]) * 255);
    data[p + 1] = Math.round(sat(streakBuf[i]) * 255);
    data[p + 2] = Math.round(sat(ridgeBuf[i]) * 255);
    data[p + 3] = Math.round(sat(maskBuf[i]) * 255);
  }
  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'paint.brushRelief';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  return texture;
}

/**
 * Generates a 512x512 seamless periodic Voronoi distance-to-cell-edge tile (§4.2).
 * R keeps bisector distance; GB carry prefiltered filament and halo energy.
 */
function buildCausticsEdgesTexture(): THREE.DataTexture {
  const size = 512;
  const gridN = 5; // 5x5 = 25 seamless irregular cells per tile
  const rng = createRng(SEEDS.SCENERY, 30);

  const ptsX = new Float32Array(gridN * gridN);
  const ptsY = new Float32Array(gridN * gridN);
  for (let cy = 0; cy < gridN; cy++) {
    for (let cx = 0; cx < gridN; cx++) {
      const idx = cy * gridN + cx;
      ptsX[idx] = cx + 0.14 + 0.72 * rng();
      ptsY[idx] = cy + 0.14 + 0.72 * rng();
    }
  }

  const rgba = new Uint8Array(size * size * 4);
  const scale = gridN / size;

  // Scratch arrays for the 9 neighboring seed deltas
  const rxArr = new Float32Array(9);
  const ryArr = new Float32Array(9);

  for (let py = 0; py < size; py++) {
    const y = py * TAU / size;
    const rowOffset = py * size;

    for (let px = 0; px < size; px++) {
      const x = px * TAU / size;
      const gy = py * scale + 0.18 * Math.sin(3*x + y) + 0.04 * Math.sin(8*x - 3*y);
      const baseCy = Math.floor(gy);
      const gx = px * scale + 0.14 * Math.cos(4*y - x) + 0.045 * Math.sin(7*y + 4*x);
      const baseCx = Math.floor(gx);

      let minD2 = Infinity;
      let bestK = 0;
      let k = 0;

      for (let oy = -1; oy <= 1; oy++) {
        const cyWrap = ((baseCy + oy) % gridN + gridN) % gridN;
        const shiftY = baseCy + oy - cyWrap;
        for (let ox = -1; ox <= 1; ox++) {
          const cxWrap = ((baseCx + ox) % gridN + gridN) % gridN;
          const shiftX = baseCx + ox - cxWrap;
          const cIdx = cyWrap * gridN + cxWrap;
          const rx = ptsX[cIdx] + shiftX - gx;
          const ry = ptsY[cIdx] + shiftY - gy;
          rxArr[k] = rx;
          ryArr[k] = ry;
          const d2 = rx * rx + ry * ry;
          if (d2 < minD2) {
            minD2 = d2;
            bestK = k;
          }
          k++;
        }
      }

      const r1x = rxArr[bestK];
      const r1y = ryArr[bestK];
      let minEdgeDist = 1.0;

      for (let j = 0; j < 9; j++) {
        if (j === bestK) continue;
        const r2x = rxArr[j];
        const r2y = ryArr[j];
        const dx = r2x - r1x;
        const dy = r2y - r1y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          const mx = 0.5 * (r1x + r2x);
          const my = 0.5 * (r1y + r2y);
          const dEdge = (mx * dx + my * dy) / len;
          if (dEdge < minEdgeDist) minEdgeDist = dEdge;
        }
      }

      const edgeByte = Math.round(sat(minEdgeDist) * 255);
      const cellByte = Math.round(sat(Math.sqrt(minD2)) * 255);
      const out = (rowOffset + px) * 4;
      rgba[out] = edgeByte;
      rgba[out + 1] = Math.round(255 * (1 - smoothstep(0.009, 0.041, minEdgeDist)));
      rgba[out + 2] = Math.round(255 * (1 - smoothstep(0, 0.095, minEdgeDist)));
      rgba[out + 3] = cellByte;
    }
  }

  const texture = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  texture.name = 'paint.causticsEdges';
  texture.anisotropy = 8;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  return texture;
}

interface AtlasSpec {
  name: string;
  streamId: number;
  baseA: RGB;
  baseB: RGB;
  warmTint: RGB;
  coolTint: RGB;
  paleTip: RGB;
  mineralColors: readonly RGB[];
  baseRoughness: number;
  maxReliefMeters: number;
  baseAngleRad: number;
  baseAngleSpread: number;
  isStone: boolean;
}

interface AtlasResult {
  albedo: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

/**
 * Generates a 1024x1024 seamless four-layer impasto atlas (Ground, Broken body,
 * Dry bristle, Mineral) with shared wrapped stroke relief normals and roughness (§4.1).
 */
function generatePainterlyAtlas(
  spec: AtlasSpec,
  curlX: Float32Array,
  curlY: Float32Array,
  curlSize: number
): AtlasResult {
  const size = 1024;
  const mask = size - 1;
  const curlMask = curlSize - 1;
  const rng = createRng(SEEDS.SCENERY, spec.streamId);

  const rBuf = new Float32Array(size * size);
  const gBuf = new Float32Array(size * size);
  const bBuf = new Float32Array(size * size);
  const hBuf = new Float32Array(size * size);
  const roughBuf = new Float32Array(size * size);

  // Initial seamless painterly ground undercoat
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * TAU;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * TAU;
      const lobe = Math.sin(2*nx + ny + 1.6*Math.sin(3*ny - nx));
      const t = sat(0.5 + 0.32*lobe + 0.23*Math.cos(3*nx - 4*ny + 2*lobe));
      const hInit = (0.12 + 0.26*t) * spec.maxReliefMeters;
      const idx = row + x;
      rBuf[idx] = lerp(spec.baseA[0], spec.baseB[0], t);
      gBuf[idx] = lerp(spec.baseA[1], spec.baseB[1], t);
      bBuf[idx] = lerp(spec.baseA[2], spec.baseB[2], t);
      hBuf[idx] = hInit;
      roughBuf[idx] = spec.baseRoughness;
    }
  }

  const sampleCurlAngle = (x: number, y: number): number => {
    const cx = Math.floor((x * curlSize) / size) & curlMask;
    const cy = Math.floor((y * curlSize) / size) & curlMask;
    const idx = cy * curlSize + cx;
    return Math.atan2(curlY[idx], curlX[idx]);
  };

  const stampDab = (
    cx: number,
    cy: number,
    lenPx: number,
    widPx: number,
    angle: number,
    colR: number,
    colG: number,
    colB: number,
    opacity: number,
    reliefDelta: number,
    roughDelta: number,
    dryGaps: boolean,
    paleTipBoost: number
  ) => {
    const hl = lenPx * 0.5;
    const hw = widPx * 0.5;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const invHl = 1 / Math.max(0.5, hl);
    const invHw = 1 / Math.max(0.5, hw);

    const bend = (rng() - 0.5) * (spec.isStone ? 1.15 : 2.8);
    const boundX = Math.ceil(Math.abs(cosA) * hl + Math.abs(sinA) * hw * 2) + 1;
    const boundY = Math.ceil(Math.abs(sinA) * hl + Math.abs(cosA) * hw * 2) + 1;
    const minX = Math.floor(cx) - boundX;
    const maxX = Math.floor(cx) + boundX;
    const minY = Math.floor(cy) - boundY;
    const maxY = Math.floor(cy) + boundY;

    const gapSeed = rng() * TAU;

    for (let py = minY; py <= maxY; py++) {
      const dy = py - cy;
      const wy = (py & mask) * size;
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const u = (dx * cosA + dy * sinA) * invHl;
        const absU = Math.abs(u);
        if (absU >= 1.0) continue;

        const v = (-dx * sinA + dy * cosA) * invHw + bend * (u*u - 0.35);
        const w = Math.sqrt(1 - u*u) * (0.87 + 0.25*u);
        const absV = Math.abs(v);
        if (absV >= w) continue;

        const vNorm = v / w;
        const absVNorm = Math.abs(vNorm);

        let m = (1 - smoothstep(0.7, 1.0, absVNorm)) * (1 - smoothstep(0.76, 1.0, absU));
        if (dryGaps) {
          const gapWave = Math.sin(u * 9.5 + vNorm * 6.0 + gapSeed);
          if (gapWave < -0.68) continue; // ~12% intermittent air gaps (§4.1)
          m *= 0.8 + 0.2 * gapWave;
        }
        if (m <= 0.01) continue;

        // Convex centre, raised outer ridge, and 3 shallow longitudinal furrows (§4.1)
        const convex = Math.sqrt(Math.max(0, 1 - absVNorm * absVNorm));
        const outerRidge = Math.exp(-Math.pow((absVNorm - 0.84) / 0.14, 2));
        const furrows = 0.5 + 0.5 * Math.cos(vNorm * Math.PI * 3.0);
        const profile = 0.68 * convex + 0.36 * outerRidge - 0.14 * (1 - furrows);

        const tipLift = smoothstep(0.45, 0.96, u) * paleTipBoost + 0.34 * outerRidge * Math.max(vNorm, 0);
        const dstR = colR + (spec.paleTip[0] - colR) * tipLift;
        const dstG = colG + (spec.paleTip[1] - colG) * tipLift;
        const dstB = colB + (spec.paleTip[2] - colB) * tipLift;

        const cut = 0.58 * smoothstep(0.45, 0.87, -vNorm);
        const alpha = sat(m * opacity);
        const idx = wy + (px & mask);
        rBuf[idx] = lerp(rBuf[idx], lerp(dstR, spec.coolTint[0], cut), alpha);
        gBuf[idx] = lerp(gBuf[idx], lerp(dstG, spec.coolTint[1], cut), alpha);
        bBuf[idx] = lerp(bBuf[idx], lerp(dstB, spec.coolTint[2], cut), alpha);

        // Accumulate height capped cleanly at maxReliefMeters
        const newH = lerp(hBuf[idx], (profile - cut * 0.52) * reliefDelta, alpha);
        hBuf[idx] = clamp(newH, 0, spec.maxReliefMeters);

        // Roughness varies ±0.045 per dab and drops 0.025 on polished ridges (§4.1)
        const targetRough = clamp(
          spec.baseRoughness + roughDelta - 0.025 * outerRidge,
          0.18,
          0.98
        );
        roughBuf[idx] = lerp(roughBuf[idx], targetRough, alpha * 0.72);
      }
    }
  };

  // Layer 1: Ground — 310 dabs, 88-230 x 28-72 texels (§4.1)
  for (let i = 0; i < 310; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const len = lerp(88, 230, rng());
    const wid = lerp(28, 72, rng());
    const angle = spec.baseAngleRad + (rng() - 0.5) * 2 * spec.baseAngleSpread;
    const mixAB = rng();
    const valShift = lerp(0.92, 1.08, rng()); // ±8% value
    const r = clamp(lerp(spec.baseA[0], spec.baseB[0], mixAB) * valShift, 0, 245);
    const g = clamp(lerp(spec.baseA[1], spec.baseB[1], mixAB) * valShift, 0, 245);
    const b = clamp(lerp(spec.baseA[2], spec.baseB[2], mixAB) * valShift, 0, 245);
    stampDab(
      cx,
      cy,
      len,
      wid,
      angle,
      r,
      g,
      b,
      lerp(0.45, 0.72, rng()),
      spec.maxReliefMeters * 0.78,
      (rng() - 0.5) * 0.09,
      false,
      0
    );
  }

  // Layer 2: Broken body — 1,600 dabs, 22-94 x 5-19 texels, follow curl ±17° (§4.1)
  const deg17 = (17 * Math.PI) / 180;
  for (let i = 0; i < 1600; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const len = lerp(22, 94, rng());
    const wid = lerp(5, 19, rng());
    const curlAng = sampleCurlAngle(cx, cy);
    // Blend curl with bedding/sand direction so geological grain reads clearly
    const blendedAng = spec.isStone
      ? lerp(spec.baseAngleRad, curlAng * 0.38, 0.45)
      : lerp(spec.baseAngleRad, curlAng, 0.62);
    const angle = blendedAng + (rng() - 0.5) * 2 * deg17;

    const mixAB = rng();
    let r = lerp(spec.baseA[0], spec.baseB[0], mixAB);
    let g = lerp(spec.baseA[1], spec.baseB[1], mixAB);
    let b = lerp(spec.baseA[2], spec.baseB[2], mixAB);
    // Warm or cool neighbour pigment per dab
    const neigh = rng() > 0.5 ? spec.warmTint : spec.coolTint;
    const nAmt = lerp(0.14, 0.34, rng());
    r = lerp(r, neigh[0], nAmt);
    g = lerp(g, neigh[1], nAmt);
    b = lerp(b, neigh[2], nAmt);

    stampDab(
      cx,
      cy,
      len,
      wid,
      angle,
      r,
      g,
      b,
      lerp(0.38, 0.68, rng()),
      spec.maxReliefMeters * 0.92,
      (rng() - 0.5) * 0.09,
      false,
      0.1
    );
  }

  // Layer 3: Dry bristle — 4,800 dabs, 6-31 x 1-4 texels, 12% air gaps, pale tips (§4.1)
  for (let i = 0; i < 4800; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const len = lerp(6, 31, rng());
    const wid = lerp(1.5, 4.0, rng());
    const curlAng = sampleCurlAngle(cx, cy);
    const blendedAng = spec.isStone
      ? lerp(spec.baseAngleRad, curlAng * 0.35, 0.4)
      : lerp(spec.baseAngleRad, curlAng, 0.58);
    const angle = blendedAng + (rng() - 0.5) * 0.25;

    const usePale = rng() > 0.62;
    const baseCol = usePale ? spec.paleTip : rng() > 0.5 ? spec.warmTint : spec.coolTint;
    const val = lerp(0.88, 1.06, rng());
    stampDab(
      cx,
      cy,
      len,
      wid,
      angle,
      clamp(baseCol[0] * val, 0, 238),
      clamp(baseCol[1] * val, 0, 238),
      clamp(baseCol[2] * val, 0, 238),
      lerp(0.32, 0.62, rng()),
      spec.maxReliefMeters * 1.0,
      (rng() - 0.5) * 0.09,
      true,
      0.32
    );
  }

  // Layer 4: Mineral inclusions — 2,100 dabs, 1-5 x 1-3 texels, avoid pure white (§4.1)
  for (let i = 0; i < 2100; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const len = lerp(1.4, 5.0, rng());
    const wid = lerp(1.2, 3.0, rng());
    const angle = rng() * TAU;
    const col = spec.mineralColors[Math.floor(rng() * spec.mineralColors.length)];
    stampDab(
      cx,
      cy,
      len,
      wid,
      angle,
      col[0],
      col[1],
      col[2],
      lerp(0.42, 0.78, rng()),
      spec.maxReliefMeters * 0.85,
      (rng() - 0.5) * 0.08,
      false,
      0
    );
  }

  // Build Albedo CanvasTexture (sRGB)
  const { canvas, ctx } = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const imgData = img.data;
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    imgData[p] = Math.round(clamp(rBuf[i], 0, 242));
    imgData[p + 1] = Math.round(clamp(gBuf[i], 0, 242));
    imgData[p + 2] = Math.round(clamp(bBuf[i], 0, 242));
    imgData[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const albedo = new THREE.CanvasTexture(canvas);
  albedo.name = `paint.${spec.name}Albedo`;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.generateMipmaps = true;
  albedo.minFilter = THREE.LinearMipmapLinearFilter;
  albedo.magFilter = THREE.LinearFilter;
  albedo.anisotropy = 8;
  albedo.needsUpdate = true;

  // Build wrapped Normal DataTexture using dx = 3.2 / 1024 (§4.1)
  const dx = 3.2 / size;
  const inv2dx = 1 / (2 * dx);
  const normBytes = new Uint8Array(size * size * 4);
  const roughBytes = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const yU = ((y - 1) & mask) * size;
    const yM = y * size;
    const yD = ((y + 1) & mask) * size;

    for (let x = 0; x < size; x++) {
      const xL = (x - 1) & mask;
      const xR = (x + 1) & mask;

      const hL = hBuf[yM + xL];
      const hR = hBuf[yM + xR];
      const hU = hBuf[yU + x];
      const hD = hBuf[yD + x];

      const nx = (hL - hR) * inv2dx;
      const ny = (hD - hU) * inv2dx;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = yM + x;
      const p = idx * 4;
      normBytes[p] = Math.round(sat(nx * invLen * 0.5 + 0.5) * 255);
      normBytes[p + 1] = Math.round(sat(ny * invLen * 0.5 + 0.5) * 255);
      normBytes[p + 2] = Math.round(sat(nz * invLen * 0.5 + 0.5) * 255);
      normBytes[p + 3] = 255;

      const rb = Math.round(sat(roughBuf[idx]) * 255);
      roughBytes[p] = rb;
      roughBytes[p + 1] = rb;
      roughBytes[p + 2] = rb;
      roughBytes[p + 3] = 255;
    }
  }

  const normal = new THREE.DataTexture(normBytes, size, size, THREE.RGBAFormat);
  normal.flipY = true;
  normal.name = `paint.${spec.name}Normal`;
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.RepeatWrapping;
  normal.colorSpace = THREE.NoColorSpace;
  normal.generateMipmaps = true;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.magFilter = THREE.LinearFilter;
  normal.anisotropy = 8;
  normal.needsUpdate = true;

  const roughness = new THREE.DataTexture(roughBytes, size, size, THREE.RGBAFormat);
  roughness.flipY = true;
  roughness.name = `paint.${spec.name}Roughness`;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.generateMipmaps = true;
  roughness.minFilter = THREE.LinearMipmapLinearFilter;
  roughness.magFilter = THREE.LinearFilter;
  roughness.anisotropy = 8;
  roughness.needsUpdate = true;

  return { albedo, normal, roughness };
}

/**
 * Generates a 256x256 soft painterly mist/glow particle sprite with zero hard edge.
 */
function buildSoftParticleTexture(): THREE.CanvasTexture {
  const size = 256;
  const rng = createRng(SEEDS.SCENERY, 60);
  const { canvas, ctx } = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const half = size * 0.5;
  // Subtle seeded angular wobble so mist cards read like hand-softened pastel puffs
  const p1 = rng() * TAU;
  const p2 = rng() * TAU;

  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5 - half) / half;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const ang = Math.atan2(dy, dx);
      const wobble = 1.0 + 0.055 * Math.sin(ang * 3 + p1) + 0.035 * Math.cos(ang * 5 + p2);
      const r = Math.hypot(dx, dy) * wobble;
      const falloff = r >= 1.0 ? 0.0 : Math.pow(1.0 - r * r, 2.35);
      const grain = 0.94 + 0.06 * Math.sin(dx * 19 + dy * 17);
      const alpha = sat(falloff * grain);

      const p = (y * size + x) * 4;
      data[p] = 255;
      data[p + 1] = 255;
      data[p + 2] = 255;
      data[p + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'paint.softParticle';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a 256x256 tapered painterly brush-dab particle sprite with 9 dry bristles.
 */
function buildBrushParticleTexture(): THREE.CanvasTexture {
  const size = 256;
  const rng = createRng(SEEDS.SCENERY, 70);
  const { canvas, ctx } = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const half = size * 0.5;
  const phaseA = rng() * TAU;
  const phaseB = rng() * TAU;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5 - half) / (half * 0.44);
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - half) / (half * 0.88);
      const absU = Math.abs(u);
      const w = Math.max(0.04, 1.0 - u * u);
      const absV = Math.abs(v);

      let alpha = 0;
      let lum = 1;

      if (absU < 1.0 && absV < w) {
        const vNorm = v / w;
        const absVNorm = Math.abs(vNorm);
        // Jagged bristle tip length variation along v
        const tipJitter = 0.09 * Math.sin(vNorm * 14.0 + phaseA) + 0.05 * Math.cos(vNorm * 25.0 + phaseB);
        const endFade = 1.0 - smoothstep(0.68 - tipJitter, 0.98 - tipJitter * 0.5, absU);
        const sideFade = 1.0 - smoothstep(0.68, 1.0, absVNorm);

        // 9 parallel dry bristle streaks
        const bristles = 0.5 + 0.5 * Math.cos(vNorm * Math.PI * 9.0 + phaseA);
        const dryBreak = 0.5 + 0.5 * Math.sin(u * 6.5 + vNorm * 5.0 + phaseB);
        const streakMask = 0.48 + 0.52 * bristles * (0.65 + 0.35 * dryBreak);

        alpha = sat(endFade * sideFade * streakMask);
        // Subtle convex paint ridge luminance modulation
        const convex = Math.sqrt(Math.max(0, 1 - absVNorm * absVNorm));
        lum = sat(0.84 + 0.16 * (0.6 * convex + 0.4 * bristles));
      }

      const byteLum = Math.round(lum * 255);
      const p = (y * size + x) * 4;
      data[p] = byteLum;
      data[p + 1] = byteLum;
      data[p + 2] = byteLum;
      data[p + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'paint.brushParticle';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Deterministically builds all shared painterly textures once at startup (zero per-frame canvas work).
 */
export function createPaintTextures(): PaintTextures {
  const { texture: curlData, curlX, curlY, size: curlSize } = buildCurlDataTexture();
  const brushRelief = buildBrushReliefTexture();
  const causticsEdges = buildCausticsEdgesTexture();

  // Firm limestone sand / dry yabbashah.
  const sandAtlas = generatePainterlyAtlas(
    {
      name: 'sand',
      streamId: 40,
      baseA: parseHexRGB('#DEBA80'),
      baseB: parseHexRGB('#C98C36'),
      warmTint: parseHexRGB('#A86F3E'),
      coolTint: parseHexRGB('#403975'),
      paleTip: parseHexRGB('#E8D5AC'),
      mineralColors: [
        parseHexRGB('#C98C36'),
        parseHexRGB('#E4D0A5'),
        parseHexRGB('#633929'),
        parseHexRGB('#8F7655'),
      ],
      baseRoughness: 0.87,
      maxReliefMeters: 0.0038,
      baseAngleRad: 0.48,
      baseAngleSpread: 1.25,
      isStone: false,
    },
    curlX,
    curlY,
    curlSize
  );

  // Western desert sandstone.
  const stoneAtlas = generatePainterlyAtlas(
    {
      name: 'stone',
      streamId: 50,
      baseA: parseHexRGB('#A86F3E'),
      baseB: parseHexRGB('#DEAB69'),
      warmTint: parseHexRGB('#C98C36'),
      coolTint: parseHexRGB('#333764'),
      paleTip: parseHexRGB('#D9B282'),
      mineralColors: [
        parseHexRGB('#633929'),
        parseHexRGB('#C98C36'),
        parseHexRGB('#DEC8A0'),
        parseHexRGB('#3D3442'),
      ],
      baseRoughness: 0.79,
      maxReliefMeters: 0.0046,
      baseAngleRad: 0.0,
      baseAngleSpread: 0.72,
      isStone: true,
    },
    curlX,
    curlY,
    curlSize
  );

  const softParticle = buildSoftParticleTexture();
  const brushParticle = buildBrushParticleTexture();

  const allTextures: THREE.Texture[] = [
    curlData,
    brushRelief,
    causticsEdges,
    sandAtlas.albedo,
    sandAtlas.normal,
    sandAtlas.roughness,
    stoneAtlas.albedo,
    stoneAtlas.normal,
    stoneAtlas.roughness,
    softParticle,
    brushParticle,
  ];

  return {
    curlData,
    brushRelief,
    causticsEdges,
    sandAlbedo: sandAtlas.albedo,
    sandNormal: sandAtlas.normal,
    sandRoughness: sandAtlas.roughness,
    stoneAlbedo: stoneAtlas.albedo,
    stoneNormal: stoneAtlas.normal,
    stoneRoughness: stoneAtlas.roughness,
    softParticle,
    brushParticle,
    dispose() {
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}
