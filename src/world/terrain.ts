import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, createRng, DEG2RAD, hexToLinearColor, lerp, smoothstep, TAU } from '../core/math.ts';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import {
  ground,
  groundNormal,
  rimX,
  routeX,
  chariotPose,
  createChariotPoseScratch,
  PURSUIT,
  floodAt,
  SEEDS,
  type SimulationState,
} from '../core/worldContract.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { buildOrganicLoft, buildPleatedLathe, mergeSculptedParts } from '../core/sculptUtils.ts';
import { applyOilMaterial, OIL_PRESETS } from './oilMaterials.ts';

// Strip #define PI from GLSL_COMMON when injecting into MeshStandardMaterial (Three.js <common> defines PI)
const GLSL_COMMON_STANDARD_SAFE = GLSL_COMMON.replace(/#define\s+PI\b[^\n]*\n?/, '');

function pushRange(out: number[], start: number, end: number, step: number): void {
  const count = Math.max(1, Math.round((end - start) / step));
  for (let i = 0; i < count; i++) {
    out.push(start + ((end - start) * i) / count);
  }
}

// Join adjacent scanlines by advancing whichever edge ends first. Neighbours
// share every boundary sample, even where a shelf row is five times denser.
function buildTerrainGeometry(): THREE.BufferGeometry[] {
  const tiles: THREE.BufferGeometry[] = [];
  const stations: number[] = [];
  for (const [a,b,step] of [
    [-180,-90,5],[-90,-78,2],[-78,-60,1],[-60,-18,4],[-18,-7,1],
    // The shelf lip exceeds 2 cm interpolation error on a 10 cm diagonal grid.
    [-7,-3,1/12],[-3,180,0.5],[180,210,2],[210,232,2],[232,360,8],
  ]) pushRange(stations,a,b,step);
  stations.push(360);

  function height(x:number,s:number) {
    const y = ground(x,s);
    if (s >= -90) return y;
    return y + smoothstep(90,145,-s) * (-7 + 6*Math.sin(x*0.052+s*0.053)
      + 3.6*Math.cos(x*0.11-s*0.08) + 1.7*Math.sin(x*0.23+s*0.17));
  }

  function tile(lines:number[], samples:(v:number)=>number[], wing=false) {
    const pos:number[]=[], normals:number[]=[], uv:number[]=[], indices:number[]=[];
    const n = new THREE.Vector3();
    let prev:number[]=[];
    for (const v of lines) {
      const row = samples(v);
      const start = pos.length/3;
      for (const t of row) {
        const [x,s] = wing ? [v,t] : [t,v];
        pos.push(x,height(x,s),-s);
        uv.push(x/3.2,-s/3.2);
        if (s >= -90) groundNormal(x,s,n);
        else n.set(height(x-0.3,s)-height(x+0.3,s),0.6,height(x,s+0.3)-height(x,s-0.3)).normalize();
        normals.push(n.x,n.y,n.z);
      }
      if (prev.length) {
        let i=0, j=0;
        while (i+1<prev.length || j+1<row.length) {
          const a=start-prev.length+i, b=start+j;
          const advance = prev[i]+(prev[i+1] ?? Infinity) <= row[j]+(row[j+1] ?? Infinity);
          const c=advance ? start-prev.length+(++i) : start+(++j);
          if (wing) indices.push(a,b,c);
          else indices.push(a,c,b);
        }
      }
      prev=row;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.setIndex(indices);
    g.computeBoundingSphere();
    tiles.push(g);
  }
  function crossSection(s:number) {
    const xs:number[]=[];
    if (s>=0 && s<=180) {
      const w = Math.ceil(Math.max(rimX(-1,s),rimX(1,s)));
      pushRange(xs,-16,-w,1);
      pushRange(xs,-w,w,0.5);
      pushRange(xs,w,16,1);
    } else if (s>=-7 && s<=-3) {
      pushRange(xs,-16,-5,2);
      pushRange(xs,-5,-1.5,1/12);
      pushRange(xs,-1.5,16,2);
    } else pushRange(xs,-16,16,s < -90 || s>232 ? 4 : 2);
    xs.push(16);
    return xs;
  }
  const cuts=[-180,0,60,120,180,360];
  for(let i=1;i<cuts.length;i++) tile(stations.filter(s=>s>=cuts[i-1] && s<=cuts[i]),crossSection);
  for (const side of [-1,1]) {
    const xs=[16,18,20,22,24,26,28,30,32,36,40,44,50,58,68,80,96,120,150,190,240,310,430];
    tile(xs.map(x=>side*x).sort((a,b)=>a-b),x=>{
      if(Math.abs(x)===16) return stations;
      const ss:number[]=[];
      const step=Math.abs(x)>80?16:Math.abs(x)>46?8:4;
      for(const [a,b,d] of [[-180,-78,step],[-78,-60,step/2],[-60,0,step],[0,36,step/2],[36,144,36],
        [144,180,step/2],[180,210,step],[210,360,step*2]]) pushRange(ss,a,b,d);
      ss.push(360);
      return ss;
    },true);
  }
  return tiles;
}

/**
 * Builds a sculpted faceted rock mass from a subdivided icosahedron, flattening
 * the bottom 18% and cutting 2-3 angular strata facets (§4.2).
 */
function createFacetedRockGeometry(
  seed: number,
  radiusX: number,
  radiusY: number,
  radiusZ: number,
  strataDipRad: number,
  detail = 2
): THREE.BufferGeometry {
  const rng = createRng(SEEDS.SCENERY, seed);
  const baseGeo = new THREE.IcosahedronGeometry(1, detail);
  const geo = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  if (baseGeo.index) baseGeo.dispose();

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  // Seeded angular facet cut planes (2-3 strata cuts)
  const cutCount = 2 + (seed % 2);
  const cutNormals: THREE.Vector3[] = [];
  const cutDists: number[] = [];
  for (let c = 0; c < cutCount; c++) {
    const az = rng() * TAU;
    const tilt = strataDipRad + (rng() - 0.5) * 0.45;
    const cn = new THREE.Vector3(
      Math.cos(az) * Math.sin(tilt + 0.55),
      Math.cos(tilt + 0.55),
      Math.sin(az) * Math.sin(tilt + 0.55)
    ).normalize();
    cutNormals.push(cn);
    cutDists.push(lerp(0.68, 0.88, rng()));
  }

  const p1 = rng() * TAU;
  const p2 = rng() * TAU;
  const p3 = rng() * TAU;
  const cosDip = Math.cos(strataDipRad);
  const sinDip = Math.sin(strataDipRad);

  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);

    // Organic irregular convex deformation
    const n1 = 0.14 * Math.sin(v.x * 2.7 + p1) * Math.cos(v.z * 2.4 + p2);
    const n2 = 0.09 * Math.cos(v.y * 3.8 + v.x * 2.1 + p3);
    // Sedimentary strata ledges dipping at strataDipRad
    const strataCoord = v.y * cosDip + v.x * sinDip;
    const strataStep = 0.055 * Math.sin(strataCoord * 11.0 + p1);
    v.multiplyScalar(1.0 + n1 + n2 + strataStep);

    // Cut angular facets against strata with soft bevel
    for (let c = 0; c < cutCount; c++) {
      const d = v.dot(cutNormals[c]);
      const lim = cutDists[c];
      if (d > lim) {
        const excess = d - lim;
        v.addScaledVector(cutNormals[c], -excess * 0.78);
      }
    }

    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  // Flatten bottom 18% and shift so root sits cleanly at y = 0 (§4.2)
  const spanY = Math.max(0.01, maxY - minY);
  const flatThreshold = minY + spanY * 0.18;

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y < flatThreshold) {
      v.y = lerp(v.y, flatThreshold, 0.88);
    }
    const yNorm = (v.y - flatThreshold) / Math.max(0.01, maxY - flatThreshold);
    const sx = v.x * radiusX;
    const sy = yNorm * radiusY * 1.65;
    const sz = v.z * radiusZ;
    pos.setXYZ(i, sx, sy, sz);

    // Box-blended UV coordinates for painterly sandstone/basalt relief
    uvs[i * 2] = (sx + sz) / 3.2;
    uvs[i * 2 + 1] = sy / 3.2;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Broken scallop shell for seabed scatter.
 */
function createShellGeometry(): THREE.BufferGeometry {
  const ribs = 4;
  const rings = 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const rad = 0.015 + v * 0.075;
    for (let k = 0; k <= ribs; k++) {
      const u = k / ribs;
      const ang = lerp(-1.08, 1.08, u);
      const flute = 0.006 * Math.cos(u * Math.PI * ribs) * v;
      const dome = Math.sin(v * Math.PI * 0.85) * 0.02 + flute;
      const x = Math.sin(ang) * rad;
      const z = Math.cos(ang) * rad - 0.04;
      positions.push(x, dome, z);
      uvs.push(u, v);
    }
  }

  const stride = ribs + 1;
  for (let r = 0; r < rings; r++) {
    for (let k = 0; k < ribs; k++) {
      const a = r * stride + k;
      const b = a + 1;
      const c = (r + 1) * stride + k;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a flattened undulating kelp ribbon geometry (0.06m wide, 0.7m long) (§4.2).
 */
function createKelpRibbonGeometry(): THREE.BufferGeometry {
  const segs = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const z = (u - 0.5) * 0.72;
    const halfW = 0.036 * Math.sin(u * Math.PI * 0.92 + 0.12);
    const waveX = 0.065 * Math.sin(u * TAU * 1.25);
    const curlY = 0.014 + 0.016 * Math.sin(u * TAU * 2.1);

    positions.push(waveX - halfW, curlY, z);
    positions.push(waveX + halfW, curlY * 0.7 + 0.008, z);
    uvs.push(0, u, 1, u);

    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds one hero coral cluster (thick rooted antler branches + cup coral bowls)
 * with terracotta-coral base and bleached bone tips (§4.2).
 */
function buildHeroCoralCluster(seed: number, targetHeight: number): THREE.BufferGeometry {
  const rng = createRng(SEEDS.SCENERY, seed);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const colBase = hexToLinearColor('#8B4E3F');
  const colMid = hexToLinearColor('#A76551');
  const colTip = hexToLinearColor('#D7C8AB');
  const tmpCol = new THREE.Color();

  const addTaperedLimb = (
    pts: readonly THREE.Vector3[],
    rStart: number,
    rEnd: number,
    sides: number,
    colorBias: number
  ) => {
    const baseVert = positions.length / 3;
    const tan = new THREE.Vector3();
    const sideA = new THREE.Vector3();
    const sideB = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const alt = new THREE.Vector3(1, 0, 0);

    for (let i = 0; i < pts.length; i++) {
      const u = i / (pts.length - 1);
      if (i === 0) tan.subVectors(pts[1], pts[0]).normalize();
      else if (i === pts.length - 1) tan.subVectors(pts[i], pts[i - 1]).normalize();
      else tan.subVectors(pts[i + 1], pts[i - 1]).normalize();

      const ref = Math.abs(tan.dot(up)) > 0.9 ? alt : up;
      sideA.crossVectors(tan, ref).normalize();
      sideB.crossVectors(tan, sideA).normalize();

      const rad = lerp(rStart, rEnd, Math.pow(u, 0.85));
      tmpCol.copy(colBase).lerp(colMid, smoothstep(0.0, 0.55, u));
      tmpCol.lerp(colTip, smoothstep(0.45, 1.0, u) * colorBias);

      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * TAU;
        const ca = Math.cos(ang) * rad;
        const sa = Math.sin(ang) * rad;
        positions.push(
          pts[i].x + sideA.x * ca + sideB.x * sa,
          pts[i].y + sideA.y * ca + sideB.y * sa,
          pts[i].z + sideA.z * ca + sideB.z * sa
        );
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }

      if (i < pts.length - 1) {
        const row0 = baseVert + i * sides;
        const row1 = baseVert + (i + 1) * sides;
        for (let s = 0; s < sides; s++) {
          const sn = (s + 1) % sides;
          indices.push(row0 + s, row0 + sn, row1 + s);
          indices.push(row0 + sn, row1 + sn, row1 + s);
        }
      }
    }

    // Cap tip
    const tipIdx = positions.length / 3;
    const tipP = pts[pts.length - 1];
    positions.push(tipP.x, tipP.y, tipP.z);
    colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    const lastRow = baseVert + (pts.length - 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      indices.push(lastRow + s, lastRow + sn, tipIdx);
    }
  };

  // Thick grounded limestone/coral root mound
  const rootPts = [
    new THREE.Vector3(0, -0.04, 0),
    new THREE.Vector3(0, targetHeight * 0.14, 0),
    new THREE.Vector3(0, targetHeight * 0.24, 0),
  ];
  addTaperedLimb(rootPts, targetHeight * 0.34, targetHeight * 0.18, 5, 0.35);

  const branchCount = 5;
  for (let b = 0; b < branchCount; b++) {
    const az = (b / branchCount) * TAU + (rng() - 0.5) * 0.45;
    const lean = lerp(0.28, 0.72, rng());
    const h = targetHeight * lerp(0.68, 1.05, rng());
    const dx = Math.cos(az);
    const dz = Math.sin(az);

    const p0 = new THREE.Vector3(dx * targetHeight * 0.08, targetHeight * 0.08, dz * targetHeight * 0.08);
    const p1 = new THREE.Vector3(dx * h * lean * 0.45, h * 0.44, dz * h * lean * 0.45);
    const p3 = new THREE.Vector3(dx * h * lean * 1.0, h, dz * h * lean * 1.0);
    addTaperedLimb([p0, p1, p3], targetHeight * 0.095, targetHeight * 0.022, 4, 0.92);

    // Secondary antler fork springing from p1
    const forkAz = az + (rng() > 0.5 ? 0.58 : -0.58);
    const fDx = Math.cos(forkAz);
    const fDz = Math.sin(forkAz);
    const fp1 = p1.clone().add(new THREE.Vector3(fDx * h * 0.22, h * 0.24, fDz * h * 0.22));
    const fp2 = fp1.clone().add(new THREE.Vector3(fDx * h * 0.16, h * 0.2, fDz * h * 0.16));
    addTaperedLimb([p1, fp2], targetHeight * 0.06, targetHeight * 0.018, 3, 1.0);
  }

  // Two low ribbed cup-coral bowls nestled beside the root
  for (let c = 0; c < 2; c++) {
    const az = rng() * TAU;
    const ox = Math.cos(az) * targetHeight * 0.34;
    const oz = Math.sin(az) * targetHeight * 0.34;
    const cupPts = [
      new THREE.Vector3(ox, -0.02, oz),
      new THREE.Vector3(ox, targetHeight * 0.11, oz),
      new THREE.Vector3(ox * 1.08, targetHeight * 0.2, oz * 1.08),
    ];
    addTaperedLimb(cupPts, targetHeight * 0.08, targetHeight * 0.19, 4, 0.8);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const uv = new Float32Array(positions.length / 3 * 2);
  for (let i = 0; i < positions.length / 3; i++) {
    uv[2*i] = positions[3*i] + positions[3*i+2];
    uv[2*i+1] = positions[3*i+1];
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

type Geo = THREE.BufferGeometry;
const V = THREE.Vector3;
const radial = (a: number, r: number, y: number) => new V(r*Math.cos(a), y, r*Math.sin(a));

function limb(points: THREE.Vector3[], root: number, tip: number, rows = 5, flat = 1): Geo {
  return buildOrganicLoft(points, t => {
    const a = lerp(root,tip,t);
    return { a, b: a*flat, cheek: 0.09, roll: t*0.43 };
  }, { rows, sides: flat === 1 ? 3 : 4, capStart:false });
}

// Top-to-bottom profiles wind inward in the shared lathe; turn the skin out here.
function fluted(profile: Parameters<typeof buildPleatedLathe>[0], folds:number, rows:number, sides=12): Geo {
  const g = buildPleatedLathe(profile, { rows, sides, foldCount: folds, openBottom:true });
  const index = g.index!;
  for (let i=0; i<index.count; i+=3) {
    const a = index.getX(i);
    index.setX(i,index.getX(i+1));
    index.setX(i+1,a);
  }
  const n = g.getAttribute('normal');
  for (let i=0; i<n.count; i++) n.setXYZ(i,-n.getX(i),-n.getY(i),-n.getZ(i));
  return g;
}

// Preserve individual pigment loads across the shared non-indexed merge.
class Sculpture {
  private parts: Geo[] = [];
  private colors: number[] = [];
  add(g: Geo, pigment: string, highlight = pigment) {
    const c = new THREE.Color(pigment), h = new THREE.Color(highlight), out = new THREE.Color();
    const uv = g.getAttribute('uv');
    for (let i=0; i<(g.index?.count ?? uv.count); i++) {
      const j = g.index?.getX(i) ?? i;
      out.copy(c).lerp(h, smoothstep(0.46,1,uv.getY(j)));
      this.colors.push(out.r,out.g,out.b);
    }
    this.parts.push(g);
  }
  finish() {
    const g = mergeSculptedParts(this.parts);
    g.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3));
    this.parts.forEach(p=>p.dispose());
    return g;
  }
}

function reefForm(kind: string): Geo {
  const reef = new Sculpture();
  if (kind==='Table') {
    reef.add(limb([new V(0,-0.07,0),new V(0.07,0.29,0),new V(0,0.72,0)],0.16,0.065),'#914338');
    for(let i=0;i<3;i++) {
      const r=0.46-i*0.048;
      reef.add(fluted(t=>({r:r*Math.sin(t*Math.PI)**0.36,y:0.79-i*0.168-0.106*t,
        foldAmp:0.042*Math.sin(t*Math.PI),ovalZ:0.76}),4,3,10).translate(i%2?0.15:-0.13,0,0),
        '#ffa96e','#963b46');
    }
  } else if(kind==='Brain') {
    const dome=fluted(t=>({r:0.48*Math.sin(1.8*t),y:0.47*Math.cos(1.8*t)}),5,6);
    // Reserve a separate UV tile for the painted labyrinth in the shared reef shader.
    const uv=dome.getAttribute('uv');
    for(let i=0;i<uv.count;i++) uv.setX(i,uv.getX(i)+16);
    reef.add(dome,'#fbce87','#c59953');
  } else if(kind==='Fan') {
    const ray=(i:number,t:number)=>new V((i-5)*0.133*t+0.032*Math.sin(10*t+i)*t,
      t*(1.15-0.018*(i-5)**2),0.095*Math.sin(i*0.85)*t);
    for(let i=0;i<=10;i+=2) {
      reef.add(limb([ray(i,0),ray(i,0.35),ray(i,0.68),ray(i,1)],0.052,0.014,3),'#81364a','#ff9f6a');
      for(let k=2;k<6 && i<10;k+=2) {
        const t=k/6;
        reef.add(limb([ray(i,t),ray(i+1,t+0.06),ray(i+2,t+0.08)],0.019,0.012,1),'#d46152');
      }
    }
  } else if(kind==='Clam') {
    for(const side of [-1,1]) {
      const valve=fluted(t=>({r:0.39*Math.sin(t*Math.PI)**0.6,y:0.15-0.29*t,
        ovalZ:0.68,foldAmp:0.061*Math.sin(t*Math.PI)}),5,4);
      reef.add(valve.rotateX(side*0.72).translate(0,0.19,side*0.13),'#ffe0ac','#9a5864');
    }
    reef.add(fluted(t=>({r:0.33*Math.sin(t*Math.PI),y:0.39-0.25*t,
      ovalZ:0.58,foldAmp:0.054*Math.sin(t*Math.PI)}),5,4),'#56dfcb','#333e8c');
  } else if(kind==='Conch') {
    const whorl=Array.from({length:36},(_,i)=>radial(i*0.48,0.012+i*0.004,0.32-i*0.0056));
    reef.add(limb(whorl,0.018,0.136,18),'#aa5335','#f4d9a1');
    const lip=new THREE.TorusGeometry(0.124,0.022,3,9);
    const end=whorl[35];
    reef.add(lip.rotateY(-16.8).translate(end.x,end.y,end.z),'#ffbb7a');
  } else {
    for(let i=0;i<5;i++) {
      const a=i*TAU/5;
      reef.add(limb([new V(0,0.045,0),radial(a,0.135,0.041),radial(a+0.15,0.32,0.012)],
        0.09,0.013,2,0.48),'#d34927','#fcac53');
    }
  }
  return reef.finish();
}

interface TerrainShaderUniforms {
  uStoneAlbedo: { value: THREE.Texture };
  uStoneNormal: { value: THREE.Texture };
  uStoneRoughness: { value: THREE.Texture };
  uCurlTex: { value: THREE.Texture };
  uCausticsTex: { value: THREE.Texture };
  uTime: { value: number };
  uPartingTime: { value: number };
  uPartingLatched: { value: number };
  uCloseTime: { value: number };
  uCloseActive: { value: number };
  uDawn: { value: number };
  uPillarFoot: { value: THREE.Vector3 };
  uPillarFireStrength: { value: number };
  uWheels: { value: THREE.Vector4[] };
  uMudRange: { value: THREE.Vector2 };
  uSkyHorizon: { value: THREE.Color };
  uLantern0: { value: THREE.Vector4 };
  uLantern1: { value: THREE.Vector4 };
  uLantern2: { value: THREE.Vector4 };
  uColWetBasaltA: { value: THREE.Color };
  uColWetBasaltB: { value: THREE.Color };
  uColSubmerged: { value: THREE.Color };
  uColWheelMud: { value: THREE.Color };
  uColCausticAqua: { value: THREE.Color };
  uColCausticGold: { value: THREE.Color };
}

// Distances resolve the near core; prefiltered energy carries the thread through minification.
const PROJECTED_LIGHT = /* glsl */ `
  uniform sampler2D uCurlTex, uCausticsTex;
  uniform float uTime, uPartingTime, uPartingLatched, uCloseTime, uCloseActive, uDawn;
  uniform vec4 uLantern0, uLantern1, uLantern2;
  uniform vec3 uColCausticAqua, uColCausticGold;
  float filament(vec2 q) {
    vec3 d = texture2D(uCausticsTex, q).rgb;
    float aa = clamp(fwidth(d.r), 0.002, 0.06);
    float line = 1.0 - smoothstep(0.007-aa, 0.017+aa, d.r);
    return mix(line, d.g, smoothstep(0.012, 0.045, aa)) + 0.21*d.b;
  }
  float lampPatch(vec2 p, vec4 lamp) {
    return lamp.w * exp(-length(p-lamp.xz)*0.24);
  }
  vec3 projectedLight(vec3 p, vec3 n) {
    float s = -p.z;
    float op = openAt(s,uPartingTime,uPartingLatched);
    float fl = floodAt(s,uCloseTime,uCloseActive);
    float rim = rimXAt(sign(p.x),s);
    float exposureMask = edgeFactor(s)*op*(1.0-fl)*
      smoothstep(-0.3,0.25,rim*op-abs(p.x));
    vec2 q = p.xz + (p.y+6.0)*vec2(0.47,-0.36);
    vec2 a = texture2D(uCurlTex,q*0.056+uTime*0.009).rg-0.5;
    vec2 b = texture2D(uCurlTex,q.yx*0.082-uTime*0.012).rb-0.5;
    float first = filament((q+0.44*a+uTime*vec2(0.09,0.065))/13.2);
    float second = filament((rot2(0.72)*q+0.29*b-uTime*vec2(0.065,0.11))/8.4);
    float lamp = max(lampPatch(p.xz,uLantern0),max(lampPatch(p.xz,uLantern1),lampPatch(p.xz,uLantern2)));
    float gold = clamp(lamp*0.84+uDawn*0.46+0.35*b.x,0.0,0.92);
    float light = first*(0.85+b.x) + second*(0.59+0.65*a.x);
    return mix(uColCausticAqua,uColCausticGold,gold)*light*exposureMask*
      (0.10+0.91*smoothstep(3.0,rim-1.0,abs(p.x-routeXAt(s))))*smoothstep(-0.7,0.15,n.y);
  }
`;

/**
 * Injects the analytic eastern-face Pillar fire wash into rock/headland MeshStandardMaterials
 * so western sandstone cliffs catch warm amber light on camp-facing sides while excluding Egypt.
 */
function attachPillarFireWash(mat: THREE.MeshStandardMaterial, uniforms: TerrainShaderUniforms, wet = false): void {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRockWorldPos;
        varying vec3 vRockWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 rockWp = modelMatrix * vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          rockWp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
          vRockWorldNormal = normalize( mat3( modelMatrix ) * transpose(inverse(mat3(instanceMatrix))) * objectNormal );
        #else
          vRockWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
        #endif
        vRockWorldPos = rockWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uPillarFoot;
        uniform float uPillarFireStrength;
        varying vec3 vRockWorldPos;
        varying vec3 vRockWorldNormal;
        ${GLSL_COMMON_STANDARD_SAFE}
        ${wet ? PROJECTED_LIGHT : ''}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += pillarFireWash( vRockWorldPos, normalize( vRockWorldNormal ), uPillarFoot, uPillarFireStrength ) * diffuseColor.rgb;
        ${wet ? 'totalEmissiveRadiance += projectedLight(vRockWorldPos, normalize(vRockWorldNormal));' : ''}`
      );
  };
  mat.customProgramCacheKey = () => `living-scripture-rock-v2-${wet}`;
}

export class TerrainSystem implements WorldSubsystem {
  public readonly group: THREE.Group;
  private readonly seabedGroup = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly cullBatches: (()=>void)[] = [];
  private readonly chariotScratch = createChariotPoseScratch();

  private readonly terrainUniforms: TerrainShaderUniforms;

  constructor(textures: PaintTextures) {
    this.group = new THREE.Group();
    this.group.name = 'TerrainSystem';

    this.terrainUniforms = {
      uStoneAlbedo: { value: textures.stoneAlbedo },
      uStoneNormal: { value: textures.stoneNormal },
      uStoneRoughness: { value: textures.stoneRoughness },
      uCurlTex: { value: textures.curlData },
      uCausticsTex: { value: textures.causticsEdges },
      uTime: { value: 0 },
      uPartingTime: { value: 0 },
      uPartingLatched: { value: 0 },
      uCloseTime: { value: 0 },
      uCloseActive: { value: 0 },
      uDawn: { value: 0 },
      uPillarFoot: { value: new THREE.Vector3(-9, 0.3, 2) },
      uPillarFireStrength: { value: 1.0 },
      uWheels: { value: Array.from({length:24},()=>new THREE.Vector4()) },
      uMudRange: { value: new THREE.Vector2(1,0) },
      uSkyHorizon: { value: new THREE.Color() },
      uLantern0: { value: new THREE.Vector4(0, -100, 0, 0) },
      uLantern1: { value: new THREE.Vector4(0, -100, 0, 0) },
      uLantern2: { value: new THREE.Vector4(0, -100, 0, 0) },
      uColWetBasaltA: { value: hexToLinearColor('#1E3141') },
      uColWetBasaltB: { value: hexToLinearColor('#394755') },
      uColSubmerged: { value: hexToLinearColor('#132433') },
      uColWheelMud: { value: hexToLinearColor('#50382C') },
      uColCausticAqua: { value: hexToLinearColor('#7AF0E8') },
      uColCausticGold: { value: hexToLinearColor('#FFD07A') },
    };

    // ── 1. Continuous High-Res Ground & Seabed Mesh (§1.1, §4.1, §4.2, §5.3) ──
    const terrainMat = new THREE.MeshStandardMaterial({
      name: 'TerrainPainterlyMaterial',
      map: textures.sandAlbedo,
      normalMap: textures.sandNormal,
      roughnessMap: textures.sandRoughness,
      roughness: 1.0,
      metalness: 0.0,
    });

    const u = this.terrainUniforms;
    applyOilMaterial(terrainMat, textures.brushRelief, { repeats: new THREE.Vector2(1, 1), heightM: 0.002 });
    const groundOil = terrainMat.onBeforeCompile;
    terrainMat.onBeforeCompile = (shader, renderer) => {
      groundOil.call(terrainMat, shader, renderer);
      Object.assign(shader.uniforms, u);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 terrainWp = modelMatrix * vec4( transformed, 1.0 );
          vTerrainWorldPos = terrainWp.xyz;
          vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uStoneAlbedo;
          uniform sampler2D uStoneNormal;
          uniform sampler2D uStoneRoughness;
          uniform vec3 uPillarFoot;
          uniform float uPillarFireStrength;
          uniform vec4 uWheels[24]; // world xyz, failure age
          uniform vec2 uMudRange;
          uniform vec3 uSkyHorizon;
          uniform vec3 uColWetBasaltA;
          uniform vec3 uColWetBasaltB;
          uniform vec3 uColSubmerged;
          uniform vec3 uColWheelMud;
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;
          ${GLSL_COMMON_STANDARD_SAFE}
          ${PROJECTED_LIGHT}`
        )
        .replace(
          '#include <map_fragment>',
          `
          vec2 tWorldXZ = vTerrainWorldPos.xz;
          float tX = vTerrainWorldPos.x;
          float tS = -vTerrainWorldPos.z;
          float tAbsX = abs( tX );

          // Dual-scale anti-repeat sampling: primary 3.2m tile + 0.37 scale rotated 29° (weight 0.22) + 15m wash (§4.1)
          vec2 drift = texture2D(uCurlTex,tWorldXZ/19.0).rg-0.5;
          vec2 uv0 = tWorldXZ / 3.2 + drift*0.14;
          vec2 uv1 = rot2( 0.50614548 ) * ( uv0 * 0.37 );
          float pigmentWash = 0.91 + 0.18 * texture2D( uCurlTex, tWorldXZ / 15.0 ).r;

          vec3 sandCol = mix( texture2D( map, uv0 ).rgb, texture2D( map, uv1 ).rgb, 0.22 ) * pigmentWash;
          vec3 stoneCol = mix( texture2D( uStoneAlbedo, uv0 ).rgb, texture2D( uStoneAlbedo, uv1 ).rgb, 0.22 ) * pigmentWash;

          float sandRough = mix( texture2D( roughnessMap, uv0 ).g, texture2D( roughnessMap, uv1 ).g, 0.22 );
          float stoneRough = mix( texture2D( uStoneRoughness, uv0 ).g, texture2D( uStoneRoughness, uv1 ).g, 0.22 );

          // Corridor & seabed state masks (§1.2, §4.2)
          float inSea = smoothstep( -0.8, 0.8, tS ) * ( 1.0 - smoothstep( 179.2, 180.8, tS ) );
          float W = rimXAt(sign(tX),tS);
          float rimDist = W - tAbsX;
          float wetRimMask = 1.0 - smoothstep(0.55,2.45,rimDist+drift.x*1.35);
          float op = openAt( tS, uPartingTime, uPartingLatched );
          float fl = floodAt( tS, uCloseTime, uCloseActive );

          // Western sandstone transition, Moses' rocky shelf (-3.25, s=-5), outer broken banks, eastern bluff
          float shelfR = length( vec2( tX + 3.25, tS + 5.0 ) );
          float shelfMask = 1.0 - smoothstep( 0.72, 1.92, shelfR );
          float westDesert = (1.0 - smoothstep( -34.0, -4.0, tS )) * 0.72;
          float outerBankRock = smoothstep( 13.0, 24.0, tAbsX ) * ( 1.0 - inSea );
          float eastBluffRock = smoothstep( 194.0, 224.0, tS ) * ( 0.32 + 0.52 * smoothstep( 5.0, 18.0, tAbsX ) );
          float slopeRock = smoothstep( 0.18, 0.42, 1.0 - vTerrainWorldNormal.y );

          float tStoneMask = clamp( max( max( shelfMask, outerBankRock ), max( max( westDesert, eastBluffRock ), slopeRock * 0.85 ) ) * ( 1.0 - inSea * 0.82 ), 0.0, 1.0 );

          // Land base blends dry limestone sand with western/bluff desert sandstone
          // Broken scallops: two hillsides of a warped noise contour, with a steep lee cut.
          vec4 bank = texture2D(uCurlTex, rot2(0.59)*uv0*0.61 + drift*0.11);
          float scallop = smoothstep(0.32,0.56,bank.r)-smoothstep(0.56,0.64,bank.r);
          float lee = smoothstep(0.56,0.64,bank.r)-smoothstep(0.64,0.71,bank.r);
          sandCol = mix(sandCol,vec3(0.73,0.49,0.216),scallop*0.34);
          sandCol = mix(sandCol,vec3(0.03,0.038,0.15),lee*0.24);
          // Scoured lee faces and shell hash following the oblique tidal bars.
          float bar = (vTerrainWorldPos.y-bedHeight(tS))*inSea;
          float hashPatch = smoothstep(0.54,0.74,bank.r+bar*0.45+drift.y*0.31);
          vec4 chips = texture2D(uCurlTex,rot2(0.68)*tWorldXZ*vec2(1.8,3.6));
          float gravel = hashPatch*smoothstep(0.47,0.72,chips.a)*inSea;
          sandCol *= 1.0 + bar*0.48 + inSea*(0.16*scallop-0.12*lee);
          sandCol = mix(sandCol,vec3(0.93,0.79,0.54),gravel*0.72);
          vec3 landAlbedo = mix( sandCol, stoneCol, tStoneMask );
          landAlbedo *= mix(vec3(1.0),vec3(1.34,1.02,0.89),smoothstep(180.0,198.0,tS));
          float landRough = mix( sandRough, stoneRough, tStoneMask );

          // Outside water, a 1.1m tideline darkens the flanks ONLY; keep dry ochre continuous through both mouths (§4.2)
          float nearWestTide = ( 1.0 - smoothstep( 0.0, 1.15, -tS ) ) * step( tS, 0.0 );
          float nearEastTide = ( 1.0 - smoothstep( 0.0, 1.15, tS - 180.0 ) ) * step( 180.0, tS );
          float flankOnly = smoothstep( 9.8, 12.2, tAbsX );
          float shoreTideline = max( nearWestTide, nearEastTide ) * flankOnly;

          // Inside sea: dry firm yabbashah centre vs wet basalt rim vs dark submerged bed (§4.2)
          float basaltNoise = texture2D( uCurlTex, tWorldXZ * 0.42 ).r;
          vec3 wetBasaltCol = mix( uColWetBasaltA, uColWetBasaltB, smoothstep( 0.25, 0.82, basaltNoise ) );
          // Intermittent 0.04m reflected wet streaks on wet basalt shoulders
          float wetStreak = smoothstep( 0.65, 0.92, texture2D( uCurlTex, vec2( tX * 0.8, tS * 1.6 ) ).a );
          float wetBasaltRough = mix( 0.28, 0.18, wetStreak );

          vec3 openFloorCol = mix( sandCol, wetBasaltCol, wetRimMask );
          float openFloorRough = mix( sandRough, wetBasaltRough, wetRimMask );

          // Pre-opening and post-flood seabed stays dark wet submerged substrate
          float exposedSea = op * ( 1.0 - fl );
          // Surface-conforming tide pools: dark damp border, raised meniscus and moving glints.
          vec2 poolUV = vec2(rimDist*0.37,tS*0.12+sign(tX)*0.31);
          float basin = texture2D(uCurlTex,poolUV).r + 0.09*basaltNoise;
          float pocket = smoothstep(0.22,0.54,rimDist)*(1.0-smoothstep(1.76,2.19,rimDist));
          float pool = smoothstep(0.59,0.63,basin)*pocket*smoothstep(0.95,1.0,op)*(1.0-fl)*inSea;
          float lip = pool*(1.0-smoothstep(0.63,0.66,basin));
          float glint = smoothstep(0.58,0.78,texture2D(uCurlTex,tWorldXZ*vec2(0.72,2.1)+uTime*0.07).r);
          openFloorCol *= 1.0-0.4*pocket*smoothstep(0.51,0.59,basin);
          openFloorCol = mix(openFloorCol,vec3(0.018,0.14,0.17),pool);
          openFloorRough = mix(openFloorRough,0.17,pool);
          vec3 seaAlbedo = mix( uColSubmerged, openFloorCol, exposedSea );
          float seaRough = mix( 0.26, openFloorRough, exposedSea );

          vec3 finalAlbedo = mix( landAlbedo, seaAlbedo, inSea );
          float terrainRoughness = mix( landRough, seaRough, inSea );

          // Apply flank tideline darkening outside mouths
          finalAlbedo = mix( finalAlbedo, wetBasaltCol * 0.85, shoreTideline * 0.65 );
          terrainRoughness = mix( terrainRoughness, 0.30, shoreTideline * 0.65 );

          float tMudMask = 0.0;
          if (tS >= uMudRange.x && tS <= uMudRange.y && fl < 1.0) {
            for (int i=0; i<24; i+=2) {
              vec4 l = uWheels[i], r = uWheels[i+1];
              vec2 axle = normalize(r.xz-l.xz);
              vec2 delta = tWorldXZ - (l.xz+r.xz)*0.5;
              vec2 wheelUV = vec2(abs(dot(delta,axle))-length(r.xz-l.xz)*0.5,
                                  dot(delta,vec2(-axle.y,axle.x)));
              float d = length(wheelUV / vec2(0.44,1.20));
              tMudMask = max(tMudMask,(1.0-smoothstep(0.70,1.30,d))*smoothstep(0.0,1.1,l.w));
            }
            tMudMask *= 1.0-fl;
            finalAlbedo = mix(finalAlbedo,uColWheelMud,tMudMask*0.88);
            terrainRoughness = mix(terrainRoughness,0.19,tMudMask);
          }

          diffuseColor.rgb *= finalAlbedo;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = clamp( terrainRoughness, 0.16, 0.96 );`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          #ifdef USE_NORMALMAP_TANGENTSPACE
            vec3 sN0 = texture2D( normalMap, uv0 ).xyz * 2.0 - 1.0;
            vec3 sN1 = texture2D( normalMap, uv1 ).xyz * 2.0 - 1.0;
            sN1.xy = rot2( -0.50614548 ) * sN1.xy;
            vec3 sandN = normalize( mix( sN0, sN1, 0.22 ) );

            vec3 rN0 = texture2D( uStoneNormal, uv0 ).xyz * 2.0 - 1.0;
            vec3 rN1 = texture2D( uStoneNormal, uv1 ).xyz * 2.0 - 1.0;
            rN1.xy = rot2( -0.50614548 ) * rN1.xy;
            vec3 stoneN = normalize( mix( rN0, rN1, 0.22 ) );

            vec3 mapN = normalize( mix( sandN, stoneN, tStoneMask ) );
            mapN.xy += rot2(-0.59)*(bank.gb-0.5)*(0.24*scallop-0.36*lee)*(1.0-tStoneMask);
            mapN.xy += (chips.gb-0.5)*gravel*0.56;
            mapN.xy *= 1.0-0.84*pool;
            mapN.xy *= mix( 0.95, 1.35, tStoneMask ) * ( 1.0 - 0.45 * tMudMask );
            normal = normalize( tbn * normalize( mapN ) );
          #endif
          `
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 worldN = normalize( vTerrainWorldNormal );

          totalEmissiveRadiance += projectedLight(vTerrainWorldPos,worldN)*(1.0-0.87*tMudMask);
          totalEmissiveRadiance += uColCausticAqua*(lip*0.25+pool*glint*0.61);
          totalEmissiveRadiance += landAlbedo*smoothstep(180.0,196.0,tS)*vec3(0.24,0.105,0.04);

          // 2. Analytic Pillar eastern-face fire wash excluding Egypt (+Z) completely (§2.2, §5.4)
          totalEmissiveRadiance += pillarFireWash( vTerrainWorldPos, worldN, uPillarFoot, uPillarFireStrength ) * diffuseColor.rgb;
          `
        )
        .replace(
          '#include <fog_fragment>',
          `#include <fog_fragment>
          vec3 sight = vTerrainWorldPos-cameraPosition;
          float lowSky = 1.0-smoothstep(0.055,0.21,abs(normalize(sight).y));
          float farWest = smoothstep(90.0,160.0,-tS);
          float haze = smoothstep(105.0,245.0,length(sight))*lowSky;
          vec3 rose = mix(vec3(0.15,0.078,0.34),vec3(0.64,0.225,0.38),0.48+drift.x*0.25);
          vec3 horizon = mix(uSkyHorizon,rose,smoothstep(0.1,0.72,uDawn)*0.82);
          float west = smoothstep(0.0,55.0,-tS);
          gl_FragColor.rgb = mix(gl_FragColor.rgb,horizon,haze*west*mix(0.63,0.96,farWest));`
        );
    };
    terrainMat.customProgramCacheKey = () => 'living-scripture-terrain-painterly-v1';
    this.materials.push(terrainMat);

    for (const geometry of buildTerrainGeometry()) {
      this.geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, terrainMat);
      mesh.name = 'GroundAndSeabed';
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // ── Shared Rock Materials ────────────────────────────────────────────────
    const sandstoneMat = new THREE.MeshStandardMaterial({
      name: 'WesternSandstoneMaterial',
      map: textures.stoneAlbedo,
      normalMap: textures.stoneNormal,
      roughnessMap: textures.stoneRoughness,
      roughness: 0.96,
      metalness: 0.0,
    });
    attachPillarFireWash(sandstoneMat, u);
    applyOilMaterial(sandstoneMat, textures.brushRelief, OIL_PRESETS.stone);
    this.materials.push(sandstoneMat);

    const coralMat = new THREE.MeshStandardMaterial({
      name: 'WetReefMaterial',
      side: THREE.DoubleSide,
      vertexColors: true,
      normalMap: textures.stoneNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.44,
      metalness: 0.0,
    });
    this.materials.push(coralMat);
    attachPillarFireWash(coralMat, u, true);
    applyOilMaterial(coralMat, textures.brushRelief, OIL_PRESETS.coral);
    const reefOil = coralMat.onBeforeCompile;
    coralMat.onBeforeCompile = (shader,renderer) => {
      reefOil.call(coralMat,shader,renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        if (vOilUV.x > 15.0) {
          float az = PI*vOilUV.x;
          float phase = 31.416*vOilUV.y + 1.9*sin(az*7.0 + vOilUV.y*4.0)*min(vOilUV.y*4.0,1.0);
          float ridge = smoothstep(-0.76,0.12,cos(phase));
          ridge = mix(ridge,0.62,smoothstep(1.0,3.0,fwidth(phase)));
          diffuseColor.rgb = mix(vec3(0.036,0.095,0.10),diffuseColor.rgb,ridge);
        }
      `).replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        roughnessFactor *= mix(0.62,1.0,smoothstep(0.035,0.15,diffuseColor.r));
      `);
    };

    // ── 2. Western Sandstone Headlands at (±31, bed(-14), 14), rising 16-23m (§4.2) ──
    const headlandGroup = new THREE.Group();
    headlandGroup.name = 'WesternHeadlands';
    const dip12 = 12 * DEG2RAD;

    const headlandSpecs: ReadonlyArray<{
      x: number;
      s: number;
      rx: number;
      ry: number;
      rz: number;
      yaw: number;
      seed: number;
    }> = [
      // Left headland cluster around (-31, bed(-14), 14) -> height ~21.5m
      { x: -31.0, s: -14.0, rx: 11.4, ry: 13.0, rz: 10.6, yaw: 0.35, seed: 201 },
      { x: -37.5, s: -19.5, rx: 8.6, ry: 9.8, rz: 9.2, yaw: -0.5, seed: 202 },
      { x: -25.8, s: -10.5, rx: 5.4, ry: 5.2, rz: 5.8, yaw: 1.1, seed: 203 },
      // Right headland cluster around (+31, bed(-14), 14) -> height ~19.5m
      { x: 31.0, s: -14.0, rx: 10.8, ry: 11.8, rz: 10.2, yaw: -0.42, seed: 204 },
      { x: 37.8, s: -18.8, rx: 8.2, ry: 9.2, rz: 8.8, yaw: 0.65, seed: 205 },
      { x: 25.5, s: -10.2, rx: 5.0, ry: 4.8, rz: 5.4, yaw: -1.05, seed: 206 },
      // Distant outer valley crags well outside Egypt's |x|<=29 bronze wings (z=78 unobstructed!)
      { x: -46.0, s: -38.0, rx: 12.0, ry: 8.5, rz: 11.0, yaw: 0.8, seed: 207 },
      { x: 47.0, s: -40.0, rx: 11.5, ry: 8.0, rz: 10.5, yaw: -0.9, seed: 208 },
    ];

    for (const side of [-1,1]) {
      const parts = headlandSpecs.filter(h=>side*h.x>0).map(h=>
        createFacetedRockGeometry(h.seed,h.rx,h.ry,h.rz,dip12,3)
          .rotateY(h.yaw).translate(h.x,ground(h.x,h.s)-0.8,-h.s));
      const geometry=mergeSculptedParts(parts);
      parts.forEach(g=>g.dispose());
      this.geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, sandstoneMat);
      mesh.name = `Headland_${side}`;
      mesh.receiveShadow = true;
      headlandGroup.add(mesh);
    }
    this.group.add(headlandGroup);

    // ── 3. Moses's Rocky Shelf Bevel Apron Stones & Eastern Bluff Stone Arc (s=193..206) ──
    const rng = createRng(SEEDS.SCENERY, 240);
    const dummy = new THREE.Object3D();
    // Each prototype is submitted once. Bounds include the full spread, not just the anchor.
    const batch = (name: string, g: Geo, mat: THREE.Material, parent: THREE.Group = this.group) => {
      this.geometries.push(g);
      const placements: THREE.Matrix4[] = [];
      const shades: THREE.Color[] = [];
      return {
        put(x:number, s:number, y:number, yaw:number, w:number, h:number, d:number, tint='#ffffff', slope=false) {
          dummy.position.set(x,y,-s);
          dummy.rotation.set(0,yaw,0);
          if (slope) dummy.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(new V(0,1,0),groundNormal(x,s)));
          dummy.scale.set(w,h,d);
          dummy.updateMatrix();
          placements.push(dummy.matrix.clone());
          shades.push(new THREE.Color(tint));
        },
        flush: () => {
          if(!placements.length) return;
          const mesh=new THREE.InstancedMesh(g,mat,placements.length);
          mesh.name=name;
          mesh.receiveShadow=true;
          placements.forEach((m,i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,shades[i]);});
          // The two shores can be hundreds of metres apart. Compact only when an
          // instance enters/leaves the view; keep a single draw per prototype.
          mesh.computeBoundingSphere();
          g.computeBoundingSphere();
          const bounds=placements.map(m=>{
            const sphere=g.boundingSphere!.clone().applyMatrix4(m);
            sphere.radius+=0.75;
            return sphere;
          });
          const visible=new Uint8Array(placements.length).fill(1);
          this.cullBatches.push(()=>{
            let dirty=false;
            for(let i=0;i<bounds.length;i++){
              const show=this.frustum.intersectsSphere(bounds[i])?1:0;
              if(visible[i]!==show) dirty=true;
              visible[i]=show;
            }
            if(!dirty) return;
            let n=0;
            for(let i=0;i<placements.length;i++) if(visible[i]){
              mesh.setMatrixAt(n,placements[i]);
              mesh.setColorAt(n++,shades[i]);
            }
            mesh.count=n;
            mesh.visible=n>0;
            mesh.instanceMatrix.needsUpdate=true;
            mesh.instanceColor!.needsUpdate=true;
          });
          parent.add(mesh);
        },
      };
    };

    // Offset bedding across faults. Short recesses beneath the cap catch violet shade.
    const ledges=Array.from({length:3},(_,i)=>{
      const radii=[0.001,1,0.84,0.98];
      const g=fluted(t=>({r:radii[Math.round(t*3)],y:[1,0.91,0.32,0][Math.round(t*3)],leanZ:t*0.14,
        foldAmp:t===0?0:0.104}),4+i,3,7);
      const pos=g.getAttribute('position');
      for(let k=0;k<pos.count;k++) {
        const x=pos.getX(k), z=pos.getZ(k), y=pos.getY(k);
        const fissure=Math.max(0,Math.cos(5*Math.atan2(z,x)+i+y*0.32))**12;
        pos.setXYZ(k,x*(1-0.19*fissure),y+0.07*x+0.055*Math.sin(z*5+i)*x,z*(1-0.19*fissure));
      }
      g.computeVertexNormals();
      return batch(`FaultedSandstone_${i}`,g,sandstoneMat);
    });
    const mesa=(x:number,s:number,r:number,h:number,tiers:number,tint:string)=>{
      const base=ground(x,s)-Math.min(1.9,h*0.24);
      const angle=rng()*TAU;
      for(let j=0;j<tiers;j++) {
        const w=r*(1-0.46*j/tiers)*(0.9+rng()*0.16);
        ledges[j%3].put(x+0.13*w*Math.sin(j),s,base+j*h/tiers,angle+j*0.12,
          w,h/tiers*1.36,w*0.86,j%3===1?'#c6ace0':tint);
      }
    };
    for(const side of [-1,1]) {
      for(let j=0;j<11;j++) {
        const s=-4-j*2.65+rng();
        const h=8+13*Math.exp(-(((s+14)/8)**2))+rng()*5;
        mesa(side*(25+rng()*9),s,3+rng()*4,h,5,'#ffdcad');
      }
      for(let layer=0;layer<2;layer++) for(let j=0;j<12;j++) {
        mesa(side*(49+layer*23+rng()*8),-6-j*9-layer*5,10+rng()*5,
          10+layer*10+rng()*16,2,layer?'#948eda':'#d0a5ac');
      }
      for(let j=0;j<13;j++) {
        const x=side*(15+rng()*7),s=188+j*3.8;
        mesa(x,s,1.6+rng()*2.1,1.4+4*rng(),3,'#ffdc95');
      }
    }
    for(let layer=0;layer<3;layer++) for(let j=-12;j<=12;j++) {
      const s=234+layer*15+rng()*4;
      const x=j*5+layer*1.5+rng()*2;
      const offset=x+0.21256*(s-210);
      // Keep the projected drum arc and the -12° sun saddle open through all three ranges.
      const flank=smoothstep(0.41,0.92,Math.abs(offset)/(s-210));
      const h=0.72+rng()*0.62+0.26*layer+flank*(5+layer*3+rng()*6);
      mesa(x,s,4.2+rng()*2.8,h,2,['#ffe3a2','#d4a4ae','#9997e7'][layer]);
    }
    ledges.forEach(l=>l.flush());
    // Sandstone shelf apron & eastern bluff arc stones (shared sandstone material)
    const talus: THREE.Matrix4[] = [], shelf: THREE.Matrix4[] = [], bluff: THREE.Matrix4[] = [];
    for(const side of [-1,1]) for(let i=0;i<78;i++) {
      const x=side*(19.1+rng()*6),s=-2-rng()*28;
      const size=0.18+1.67*rng()**2;
      dummy.position.set(x,ground(x,s)-0.18*size,-s);
      dummy.rotation.set(0.14,rng()*TAU,0.18);
      dummy.scale.set(size,0.72*size,size*1.2);
      dummy.updateMatrix();
      talus.push(dummy.matrix.clone());
    }

    // Stepped apron below the plateau, below both sight rays even at the near lip.
    for (let i = 0; i < 32; i++) {
      const ang = TAU*(i%16)/16 + (rng() - 0.5) * 0.21;
      const dist = (i<16?1.09:1.52)+rng()*0.11;
      const sx = -3.25 + Math.cos(ang) * dist;
      const ss = -5.0 + Math.sin(ang) * dist;
      const sy = ground(sx, ss);
      const downhill=ground(sx+0.24*Math.cos(ang),ss+0.24*Math.sin(ang));
      dummy.position.set(sx, Math.min(sy-0.16,downhill-0.06), -ss);
      dummy.rotation.set((rng() - 0.5) * 0.2, rng() * TAU, (rng() - 0.5) * 0.2);
      dummy.scale.set(lerp(0.31, 0.58, rng()), lerp(0.32, 0.45, rng())+Math.max(0,sy-downhill)*0.6, lerp(0.33, 0.52, rng()));
      dummy.updateMatrix();
      shelf.push(dummy.matrix.clone());
    }

    // Eastern bluff framing stone arc s = 193..206 curving inward toward |x| = 4.5..9.5 (§1.1)
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 11; i++) {
        const u = i / 10;
        const s = lerp(192.5, 206.5, u);
        const arcX = lerp(9.6, 4.75, smoothstep(193, 206, s)) + lerp(0.0, 1.8, rng());
        const x = side * arcX;
        const y = ground(x, s);
        const sc = lerp(0.55, 1.35, Math.pow(rng(), 0.85));
        dummy.position.set(x, y - sc * 0.18, -s);
        dummy.rotation.set((rng() - 0.5) * 0.22, rng() * TAU, (rng() - 0.5) * 0.22);
        dummy.scale.set(sc * lerp(0.9, 1.35, rng()), sc * lerp(0.55, 0.92, rng()), sc * lerp(0.85, 1.3, rng()));
        dummy.updateMatrix();
        bluff.push(dummy.matrix.clone());
      }
    }

    for (const [name,matrices,detail] of [['Talus',talus,0],['Shelf',shelf,1],['Bluff',bluff,1]] as const) {
      const g=createFacetedRockGeometry(220,0.85,0.55,0.8,dip12,detail);
      this.geometries.push(g);
      const mesh=new THREE.InstancedMesh(g,sandstoneMat,matrices.length);
      mesh.name=name;
      mesh.castShadow=matrices===shelf;
      mesh.receiveShadow=true;
      matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }

    // Bake the static clutter into a single draw per 45 m reach (12 -> 4 draws). Keep authored
    // pigmentation and slope-aligned normals, including on the smallest chips.
    this.seabedGroup.name='SeabedClutter';
    this.seabedGroup.visible=false;
    this.group.add(this.seabedGroup);
    const cells:Geo[][]=Array.from({length:4},()=>[]);
    const colonies=['Table','Brain','Fan','Clam','Conch','Starfish'].map(reefForm);
    const antlers=Array.from({length:4},(_,i)=>buildHeroCoralCluster(280+i,0.78));
    const boulder=createFacetedRockGeometry(221,1,0.68,0.86,0.35,1);
    const slab=createFacetedRockGeometry(224,1,0.32,0.67,dip12,1);
    const pebbles=[225,226].map(seed=>createFacetedRockGeometry(seed,1,0.52,0.81,0.35,0));
    const shell=createShellGeometry(), kelp=createKelpRibbonGeometry();
    const up=new V(0,1,0), align=new THREE.Quaternion();
    const scatter=(g:Geo,side:number,s:number,inset:number,size:number,sink:number,
                   tint:string,yaw=rng()*TAU,flat=1)=>{
      const x=side*(rimX(side,s)-inset);
      if (s<=0 || s>=180 || inset<0.12) return;
      dummy.position.set(x,ground(x,s)-sink,-s);
      dummy.rotation.set(0,yaw,0);
      dummy.quaternion.premultiply(align.setFromUnitVectors(up,groundNormal(x,s)));
      dummy.scale.set(size,size*flat,size);
      dummy.updateMatrix();
      const part=g.index?g.toNonIndexed():g.clone();
      part.applyMatrix4(dummy.matrix);
      const pos=part.getAttribute('position');
      const color=part.getAttribute('color');
      const pigment=new THREE.Color(tint);
      const rgb=new Float32Array(pos.count*3);
      for(let i=0;i<pos.count;i++) {
        // Reserve the entire footprint, allowing for route curvature between vertices.
        if(side*(pos.getX(i)-routeX(-pos.getZ(i)))<2.45) {
          part.dispose();
          return;
        }
        rgb[3*i]=pigment.r*(color?.getX(i) ?? 1);
        rgb[3*i+1]=pigment.g*(color?.getY(i) ?? 1);
        rgb[3*i+2]=pigment.b*(color?.getZ(i) ?? 1);
      }
      part.setAttribute('color',new THREE.BufferAttribute(rgb,3));
      cells[Math.min(3, Math.floor(s/45))].push(part);
    };

    // Different tidal cuts on opposing banks leave long, unpaired sandy coves.
    const banks=[ [7,21,39,47,73,91,116,145,168], [14,31,56,78,101,109,133,158,174] ];
    banks.forEach((centres,bank)=>{
      const side=bank===0?-1:1;
      centres.forEach((center,i)=>{
        const spur=(i+bank)%3===1;
        const reach=spur?4.8+rng()*1.7:1.2+rng()*1.6;
        const span=1.9+rng()*2.1;
        const slant=(rng()-0.5)*1.3;
        for(let j=0;j<4;j++) {
          const t=j/3;
          const s=center+span*(t-0.5)+slant*t;
          const size=(0.37+rng()*0.54)*(1.12-0.38*t);
          const depth=0.6+reach*t;
          const plate=j===1 || j===3;
          scatter(plate?slab:boulder,side,s,depth,size,size*(plate?0.25:0.31),
            plate?(i%2?'#bc8055':'#d4a271'):(i%2?'#283849':'#465457'));
          for(let k=0;k<3;k++) {
            const st=s+(rng()-0.5)*1.9, d=depth+(rng()-0.5)*1.65;
            const r=0.045+0.105*rng()**2;
            scatter(pebbles[k%2],side,st,d,r,r*0.23,k===2?'#997658':'#354556');
            if(k<2) scatter(shell,side,st+0.15,d+0.12,0.55+rng(),0.003,k?'#ffe7bc':'#d1ad91');
          }
          scatter(kelp,side,s+0.32,0.45+rng()*0.85,0.75+rng()*0.57,0.003,'#52603e');
        }
        const accent=[39,56,91,133].indexOf(center);
        if(accent>=0 || spur) scatter(antlers[accent>=0?accent:i%4],side,center,reach*0.82,
          0.74+0.32*rng(),0.045,'#ffffff');
        for(let j=0;j<5;j++) {
          const kind=(j+i+bank)%colonies.length;
          const s=center+(j-2)*span*0.56+(rng()-0.5)*0.6;
          const inset=0.65+rng()*reach*(kind===2?0.35:0.78);
          const yaw=kind===2?Math.PI/2+(rng()-0.5)*0.52:rng()*TAU;
          scatter(colonies[kind],side,s,inset,0.56+rng()*0.52,kind===5?0.005:0.024,
            rng()>0.5?'#f7d4bc':'#d9ecff',yaw,kind===5?0.52:1);
        }
      });
    });
    cells.forEach((parts,i)=>{
      if(!parts.length) return;
      const geometry=mergeGeometries(parts);
      parts.forEach(g=>g.dispose());
      geometry.computeBoundingSphere();
      this.geometries.push(geometry);
      const mesh=new THREE.Mesh(geometry,coralMat);
      mesh.name=`Reef_${15*i}`;
      mesh.frustumCulled=true;
      mesh.castShadow=false;
      mesh.receiveShadow=true;
      this.seabedGroup.add(mesh);
    });
    [...colonies,...antlers,boulder,slab,...pebbles,shell,kelp].forEach(g=>g.dispose());
  }

  public update(state: SimulationState, camera: THREE.PerspectiveCamera): void {
    this.seabedGroup.visible=(state.partingActive || state.partingLatched)
      && floodAt(0,state.closeTime,state.closeActive)<1;
    camera.updateWorldMatrix(true,false);
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const cull of this.cullBatches) cull();
    const u = this.terrainUniforms;
    u.uTime.value = state.t;
    u.uPartingTime.value = state.partingTime;
    u.uPartingLatched.value = state.partingLatched ? 1 : 0;
    u.uCloseTime.value = state.closeTime;
    u.uCloseActive.value = state.closeActive ? 1 : 0;
    u.uDawn.value = state.dawn;

    u.uPillarFoot.value.copy(state.pillar.foot);
    // Fire wash fades gently as the Pillar's low flame lifts into its crown & dissolves at dawn
    const fireStrength =
      (1 - state.pillar.baseLift * 0.85) * (1 - state.pillar.dissolve) * (1 - smoothstep(0.6, 1.0, state.dawn) * 0.75);
    u.uPillarFireStrength.value = clamp(fireStrength, 0, 1.15);

    u.uSkyHorizon.value.copy(state.photometrics.skyHorizon);
    const range = u.uMudRange.value.set(1,0);
    if (state.closeActive || (state.pursuitActive && state.pursuitTime >= PURSUIT.FIRST_BIND)) {
      range.set(Infinity,-Infinity);
      for (let i=0;i<12;i++) {
        const pose=chariotPose(state,i,this.chariotScratch);
        u.uWheels.value[2*i].set(pose.leftWheel[0],pose.leftWheel[1],pose.leftWheel[2],pose.failureAge);
        u.uWheels.value[2*i+1].set(pose.rightWheel[0],pose.rightWheel[1],pose.rightWheel[2],pose.failureAge);
        range.x=Math.min(range.x,-pose.leftWheel[2]-1.7,-pose.rightWheel[2]-1.7);
        range.y=Math.max(range.y,-pose.leftWheel[2]+1.7,-pose.rightWheel[2]+1.7);
      }
    }

    const ls = state.lanternSlots;
    u.uLantern0.value.set(ls[0].position.x, ls[0].position.y, ls[0].position.z, ls[0].active ? ls[0].intensity / 3.8 : 0);
    u.uLantern1.value.set(ls[1].position.x, ls[1].position.y, ls[1].position.z, ls[1].active ? ls[1].intensity / 3.8 : 0);
    u.uLantern2.value.set(ls[2].position.x, ls[2].position.y, ls[2].position.z, ls[2].active ? ls[2].intensity / 3.8 : 0);
  }

  public dispose(): void {
    this.group.traverse(o => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
