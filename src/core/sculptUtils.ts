import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, TAU } from './math.ts';

export interface LoftSection {
  /** Radius along local normal axis */
  a: number;
  /** Radius along local binormal axis */
  b: number;
  /** Roll around tangent in radians */
  roll?: number;
  /** 3-lobe organic asymmetry (cheeks, muscles, ribcage) */
  cheek?: number;
  /** Vertical keel / ridge bias (chin, sternum, dorsal ridge) */
  keel?: number;
  /** 2-lobe flattening / squareness (shoulders, hooves, chest) */
  square?: number;
  /** Local offset along normal */
  offsetN?: number;
  /** Local offset along binormal */
  offsetB?: number;
}

export interface LoftOptions {
  rows?: number;
  sides?: number;
  capStart?: boolean;
  capEnd?: boolean;
  /** Optional custom initial reference up vector to keep Frenet frames twist-free */
  upHint?: THREE.Vector3;
  /** Optional custom UV scale [uScale, vScale] */
  uvScale?: [number, number];
}

/**
 * Variable-section parallel-transported organic loft engine (docs/tech-art-research-v2.md §4).
 * Produces smooth welded normals (zero seam crease!) with clean cylindrical UVs
 * for anatomical limbs, draped sleeves, horses, whales, shells, coral branches, and trunks.
 */
export function buildOrganicLoft(
  controlPoints: THREE.Vector3[],
  sectionFn: (t: number) => LoftSection,
  options: LoftOptions = {}
): THREE.BufferGeometry {
  const {
    rows = 32,
    sides = 20,
    capStart = true,
    capEnd = true,
    upHint,
    uvScale = [1, 1],
  } = options;

  const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'centripetal');
  curve.arcLengthDivisions = Math.max(160, rows * 5);
  curve.updateArcLengths();

  // Compute twist-free parallel-transport frames (Bishop frames) so limbs & whales never twist abruptly
  const tangents: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  for (let i = 0; i <= rows; i++) {
    tangents.push(curve.getTangentAt(i / rows).normalize());
  }

  const ref = upHint ? upHint.clone().normalize() : new THREE.Vector3(0, 1, 0);
  if (Math.abs(tangents[0].dot(ref)) > 0.94) {
    ref.set(1, 0, 0);
    if (Math.abs(tangents[0].dot(ref)) > 0.94) {
      ref.set(0, 0, 1);
    }
  }
  const n0 = new THREE.Vector3().crossVectors(ref, tangents[0]).normalize();
  const b0 = new THREE.Vector3().crossVectors(tangents[0], n0).normalize();
  normals.push(n0);
  binormals.push(b0);

  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 1; i <= rows; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    const prevN = normals[i - 1].clone();
    axis.crossVectors(prevT, currT);
    const sinA = axis.length();
    if (sinA > 1e-6) {
      axis.divideScalar(sinA);
      const angle = Math.acos(clamp(prevT.dot(currT), -1, 1));
      q.setFromAxisAngle(axis, angle);
      prevN.applyQuaternion(q);
    }
    prevN.addScaledVector(currT, -prevN.dot(currT)).normalize();
    const currB = new THREE.Vector3().crossVectors(currT, prevN).normalize();
    normals.push(prevN);
    binormals.push(currB);
  }

  const stride = sides + 1; // duplicate UV seam column, welded normals copied from j=0 to j=sides
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();

  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const center = curve.getPointAt(t);
    const sec = sectionFn(t);
    const a = Math.max(1e-4, sec.a);
    const b = Math.max(1e-4, sec.b);
    const roll = sec.roll ?? 0;
    const cheek = sec.cheek ?? 0;
    const keel = sec.keel ?? 0;
    const square = sec.square ?? 0;
    const offN = sec.offsetN ?? 0;
    const offB = sec.offsetB ?? 0;
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);

    for (let j = 0; j <= sides; j++) {
      const uFrac = j / sides;
      const theta = uFrac * TAU;
      const rMod = 1 + cheek * Math.cos(3 * theta) + keel * Math.sin(theta) + square * Math.cos(4 * theta);
      const lx = a * rMod * Math.cos(theta) + offN;
      const ly = b * rMod * Math.sin(theta) + offB;
      const rx = lx * cr - ly * sr;
      const ry = lx * sr + ly * cr;

      p.copy(center)
        .addScaledVector(normals[i], rx)
        .addScaledVector(binormals[i], ry);

      positions.push(p.x, p.y, p.z);
      uvs.push(uFrac * uvScale[0], t * uvScale[1]);
    }
  }

  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < sides; j++) {
      const k = i * stride + j;
      const kn = (i + 1) * stride + j;
      indices.push(k, k + 1, kn);
      indices.push(k + 1, kn + 1, kn);
    }
  }

  // Smooth rounded end caps
  if (capStart) {
    const cStart = curve.getPointAt(0);
    const sec0 = sectionFn(0);
    const tipOffset = Math.min(sec0.a, sec0.b) * 0.35;
    const centerIdx = positions.length / 3;
    positions.push(
      cStart.x - tangents[0].x * tipOffset,
      cStart.y - tangents[0].y * tipOffset,
      cStart.z - tangents[0].z * tipOffset
    );
    uvs.push(0.5 * uvScale[0], 0);
    for (let j = 0; j < sides; j++) {
      indices.push(centerIdx, j + 1, j);
    }
  }

  if (capEnd) {
    const cEnd = curve.getPointAt(1);
    const sec1 = sectionFn(1);
    const tipOffset = Math.min(sec1.a, sec1.b) * 0.35;
    const centerIdx = positions.length / 3;
    positions.push(
      cEnd.x + tangents[rows].x * tipOffset,
      cEnd.y + tangents[rows].y * tipOffset,
      cEnd.z + tangents[rows].z * tipOffset
    );
    uvs.push(0.5 * uvScale[0], uvScale[1]);
    const baseRow = rows * stride;
    for (let j = 0; j < sides; j++) {
      indices.push(centerIdx, baseRow + j, baseRow + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Weld normals seamlessly along the j = 0 / j = sides seam
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const i0 = i * stride;
    const i1 = i0 + sides;
    nA.fromBufferAttribute(normAttr, i0);
    nB.fromBufferAttribute(normAttr, i1);
    nA.add(nB).normalize();
    normAttr.setXYZ(i0, nA.x, nA.y, nA.z);
    normAttr.setXYZ(i1, nA.x, nA.y, nA.z);
  }
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a revolved organic garment / vessel with natural radial cloth pleats
 * or hand-thrown pottery asymmetry and seamless welded normals.
 */
export function buildPleatedLathe(
  profileFn: (v: number) => { r: number; y: number; foldAmp?: number; ovalX?: number; ovalZ?: number; leanZ?: number },
  options: {
    rows?: number;
    sides?: number;
    foldCount?: number;
    foldPhase?: number;
    openBottom?: boolean;
    uvScale?: [number, number];
  } = {}
): THREE.BufferGeometry {
  const {
    rows = 24,
    sides = 36,
    foldCount = 11,
    foldPhase = 0,
    openBottom = false,
    uvScale = [2, 2],
  } = options;

  const stride = sides + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= rows; i++) {
    const v = i / rows; // 0 = top/shoulder, 1 = bottom/hem
    const p = profileFn(v);
    const amp = p.foldAmp ?? 0;
    const ovalX = p.ovalX ?? 1;
    const ovalZ = p.ovalZ ?? 1;
    const leanZ = p.leanZ ?? 0;

    for (let j = 0; j <= sides; j++) {
      const u = j / sides;
      const theta = u * TAU;
      const phi = foldCount * theta + foldPhase + 0.17 * Math.sin(5 * theta + 3 * v) + 0.65 * v * v;
      const pleat = amp * (Math.sin(phi) + 0.26 * Math.sin(2 * phi + 0.6));
      const r = Math.max(0.002, p.r + pleat);
      const x = r * ovalX * Math.cos(theta);
      const z = r * ovalZ * Math.sin(theta) + leanZ;

      positions.push(x, p.y, z);
      uvs.push(u * uvScale[0], v * uvScale[1]);
    }
  }

  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < sides; j++) {
      const k = i * stride + j;
      const kn = (i + 1) * stride + j;
      indices.push(k, kn, k + 1);
      indices.push(k + 1, kn, kn + 1);
    }
  }

  if (!openBottom) {
    const bottomProfile = profileFn(1);
    const centerIdx = positions.length / 3;
    positions.push(0, bottomProfile.y, bottomProfile.leanZ ?? 0);
    uvs.push(0.5 * uvScale[0], uvScale[1]);
    const baseRow = rows * stride;
    for (let j = 0; j < sides; j++) {
      indices.push(centerIdx, baseRow + j + 1, baseRow + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Seamless normals across j = 0 and j = sides
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const i0 = i * stride;
    const i1 = i0 + sides;
    nA.fromBufferAttribute(normAttr, i0);
    nB.fromBufferAttribute(normAttr, i1);
    nA.add(nB).normalize();
    normAttr.setXYZ(i0, nA.x, nA.y, nA.z);
    normAttr.setXYZ(i1, nA.x, nA.y, nA.z);
  }
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Safely merges heterogeneous BufferGeometries into a single non-indexed geometry
 * with guaranteed consistent position, normal, and uv attributes.
 */
export function mergeSculptedParts(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const keepColor = geometries.some((raw) => Boolean(raw.getAttribute('color')));
  const normalized: THREE.BufferGeometry[] = [];
  for (const raw of geometries) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const count = g.getAttribute('position').count;
    if (!g.getAttribute('uv')) {
      const pos = g.getAttribute('position');
      const uvs = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) {
        uvs[i * 2] = pos.getX(i) * 1.5 + 0.5;
        uvs[i * 2 + 1] = pos.getY(i) * 1.5 + 0.5;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    if (keepColor && !g.getAttribute('color')) {
      const colors = new Float32Array(count * 3);
      colors.fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    // Strip extra incompatible attributes so mergeGeometries never fails
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(keepColor && key === 'color')) {
        g.deleteAttribute(key);
      }
    }
    normalized.push(g);
  }

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('mergeSculptedParts failed to merge geometries');
  }
  merged.computeBoundingSphere();
  return merged;
}
