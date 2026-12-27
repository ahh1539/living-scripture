import * as THREE from 'three';
import { clamp, createRng, hexToLinearColor, lerp, smoothstep, TAU } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { dryAt, ground, groundNormal, rimX, routeX, SEEDS, type SimulationState } from '../core/worldContract.ts';
import { buildOrganicLoft, buildPleatedLathe, mergeSculptedParts } from '../core/sculptUtils.ts';
import { applyOilMaterial, OIL_PRESETS } from '../world/oilMaterials.ts';

// Shared actor workshop. Model in metres; each movable part has its own local socket.
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
type Point = [number, number, number];
export function sample(values: number[], t: number) {
  const x = clamp(t, 0, 1) * (values.length - 1),
    i = Math.floor(x);
  return lerp(values[i], values[i + 1] ?? values[i], x - i);
}
export function sweep(path: Point[], widths: number[], depths = widths, sides = 5, rows = 3) {
  return buildOrganicLoft(
    path.map((p) => V(...p)),
    (t) => ({
      a: sample(widths, t),
      b: sample(depths, t),
      cheek: 0.025,
      square: 0.022,
    }),
    {
      sides,
      rows,
      upHint: Math.abs(path[0][1] - path[1][1]) > Math.abs(path[0][2] - path[1][2]) ? V(0, 0, 1) : V(0, 1, 0),
    }
  );
}
export function oval(x: number, y: number, z: number, a: number, b: number, c: number) {
  return new THREE.SphereGeometry(1, 6, 4).scale(a, b, c).translate(x, y, z);
}
export function painted(parts: [THREE.BufferGeometry, number][]) {
  const geo = mergeSculptedParts(parts.map((p) => p[0]));
  const colors = new Float32Array(geo.attributes.position.count * 3);
  let n = 0;
  for (const [part, hex] of parts) {
    const color = new THREE.Color(hex);
    const end = n + 3 * (part.index?.count ?? part.attributes.position.count);
    while (n < end) {
      color.toArray(colors, n);
      n += 3;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// Both surfaces share every shoulder/waist sample. Crop the mantle by whole
// rings, then bias only its outer hem, keeping a radial gap even at fold troughs.
export function drape(outer: boolean, hero = false, rows = hero ? 14 : 12, sides = hero ? 28 : 20) {
  const g = buildPleatedLathe(
    (v) => ({
      y: 1.45 - 1.36 * v,
      r:
        sample(
          [0.082, 0.208, 0.195, 0.18, 0.157, 0.184, 0.197, 0.196, 0.209, 0.229, hero ? 0.294 : 0.252],
          v
        ) + (outer ? 0.029 : 0),
      ovalX: 1.09,
      ovalZ: 0.79,
      leanZ: 0.018 * Math.sin(v * 5),
      foldAmp: 0.004 + 0.014 * v + 0.004 * Math.sin(v * TAU * 2),
    }),
    { rows, sides, foldCount: hero ? 12 : 7, openBottom: true }
  );
  const idx = g.index!;
  // Top-to-bottom profile: reverse the lathe's inward winding.
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, a);
  }
  const end = outer ? Math.round(rows * .42) : rows;
  const p = g.attributes.position;
  if (outer) {
    g.setIndex(Array.from(idx.array.slice(0, 6 * sides * end)));
    const rings = p.array.slice();
    for (let i = 0; i < p.count; i++) {
      const v = Math.floor(i / (sides + 1)) / end;
      if (v > 1) continue;
      const a = ((i % (sides + 1)) * TAU) / sides;
      const dy = v ** 4 * (0.082 * Math.cos(a + 0.6) + 0.025 * Math.sin(3 * a));
      // Follow the under-robe at the *new* height as the hem runs diagonally.
      const row = Math.max(0, v * end - (dy * rows) / 1.36),
        col = i % (sides + 1);
      const lo = (Math.floor(row) * (sides + 1) + col) * 3,
        hi = lo + 3 * (sides + 1);
      for (let k = 0; k < 3; k++) p.array[3 * i + k] = lerp(rings[lo + k], rings[hi + k], row % 1);
    }
  }
  g.computeVertexNormals();
  const tint = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
  for (let i = 0; i < p.count; i++) {
    const j = Math.floor(i / (sides + 1)),
      u = i % (sides + 1);
    const hem = end - j;
    const value = hem === 0 ? 0.54 : hem === 1 ? 1.24 : j === 0 ? 0.71 : 1;
    const pleat = 1 + 0.087 * Math.sin(((TAU * u) / sides) * (hero ? 12 : 7) + (0.46 * j) / end);
    tint.setXYZ(
      i,
      value * pleat,
      pleat * value * (hem === 1 ? 0.89 : 1),
      pleat * value * (hem === 1 ? 0.69 : 1)
    );
  }
  g.setAttribute('color', tint);
  return g;
}

// Concentrate the front rings at the lip, zygoma and orbital fold.
export function portrait() {
  const ys = [-.19,-.104,-.077,-.056,-.038,-.014,.009,.026,.047,.086,.115];
  const widths = [.056,.058,.067,.078,.084,.09,.092,.093,.091,.073,.028];
  const depths = [.06,.082,.097,.101,.099,.102,.102,.106,.103,.082,.034];
  const g = buildPleatedLathe(t => ({
    y: sample(ys,t), r: sample(widths,t), ovalZ: sample(depths,t)/sample(widths,t),
    leanZ: sample([0,.016,.003,0,-.009],t), foldAmp:0,
  }), {rows:10,sides:12,openBottom:true});
  const p = g.attributes.position;
  const color = new THREE.BufferAttribute(new Float32Array(p.count*3),3);
  const falloff = (v:number) => Math.exp(-v*v);
  for (let i=0;i<p.count;i++) {
    const row=Math.floor(i/13),col=i%13;
    // Move the two front meridians inward so the nose has a narrow bridge.
    const theta=col*TAU/12+(col===2?.12:col===4?-.12:0);
    const x=Math.abs(widths[row]*Math.cos(theta)), y=p.getY(i);
    const z=depths[row]*Math.sin(theta)+sample([0,.016,.003,0,-.009],row/10);
    p.setX(i,widths[row]*Math.cos(theta));
    const front=smoothstep(.018,.085,z);
    const orbit=front*falloff((x-.042)/.03)*falloff((y-.009)/.016);
    const cheek=front*falloff((x-.052)/.032)*falloff((y+.019)/.021);
    const bridge=front*falloff(x/.021)*falloff((y+.007)/.035);
    const lip=front*falloff(x/.033)*falloff((y+.056)/.011);
    p.setZ(i,z+.027*bridge+.011*cheek-.012*orbit+.004*lip);
    const glaze=.87+.13*front-.52*orbit+.21*cheek+.14*bridge-.3*lip;
    color.setXYZ(i,glaze+.06*cheek,glaze*(.93-.14*lip),glaze*.83);
  }
  g.setAttribute('color',color);
  g.computeVertexNormals();
  return g;
}
export function veil(long: boolean) {
  const parts = [
    sweep(
      [
        [0, 0.035, -0.019],
        [0, 0.099, -0.018],
        [0, 0.137, -0.02],
      ],
      [0.099, 0.109, 0.093, 0.062, 0.016],
      [0.102, 0.125, 0.117, 0.087, 0.024],
      9
    ),
  ];
  for (const d of [-1, 1])
    parts.push(
      sweep(
        [
          [0.082 * d, 0.075, -0.025],
          [0.096 * d, -0.016, -0.049],
          [0.103 * d, long ? -0.155 : -0.085, -0.078],
          [0.134 * d, long ? -0.31 : -0.122, long ? -0.164 : -0.068],
        ],
        [0.026, 0.033, 0.044, 0.022],
        [0.072, 0.085, 0.075, 0.042]
      )
    );
  parts.push(oval(0, -0.039, -0.088, 0.108, 0.119, 0.046));
  return mergeSculptedParts(parts);
}

// Scratch lifetime is one rig. setMatrixAt copies its input immediately.
// Largest rig: two four-legged horses, crew and up to 36 airborne mud flecks.
const vectors = Array.from({length:160},()=>V());
const matrices = Array.from({length:128},()=>new THREE.Matrix4());
let vi=0, mi=0;
export function beginRig() { vi=mi=0; }
export function point(x=0,y=0,z=0) { return vectors[vi++].set(x,y,z); }
export function matrix() { return matrices[mi++].identity(); }
const rotation=new THREE.Euler(), scale=V(), dir=V(), up=V(0,1), q=new THREE.Quaternion();
const tint=new THREE.Color();
export function pose(
  parent: THREE.Matrix4 | null,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx
) {
  const m = matrices[mi++].makeRotationFromEuler(rotation.set(rx, ry, rz, 'YXZ'));
  m.scale(scale.set(sx, sy, sz)).setPosition(x, y, z);
  return parent ? m.premultiply(parent) : m;
}
// Unit-length link along +Y, mapped between two sockets in the same frame.
export function link(parent: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3) {
  const length = dir.subVectors(b,a).length();
  return matrices[mi++]
    .compose(a, q.setFromUnitVectors(up, dir.normalize()), scale.set(1, length, 1))
    .premultiply(parent);
}
export class ActorBatches {
  readonly meshes: THREE.InstancedMesh[] = [];
  readonly group: THREE.Group;
  readonly textures: PaintTextures;
  readonly egypt: boolean;
  constructor(group: THREE.Group, textures: PaintTextures, egypt = false) {
    this.group = group;
    this.textures = textures;
    this.egypt = egypt;
  }
  batch(
    name: string,
    g: THREE.BufferGeometry,
    count: number,
    finish: keyof typeof OIL_PRESETS | THREE.Material,
    shadow = false
  ) {
    let mat: THREE.Material;
    if (typeof finish === 'string') {
      const m = new THREE.MeshStandardMaterial({
        vertexColors: !!g.attributes.color,
        roughness: finish === 'bronze' ? 0.43 : 0.82,
        metalness: finish === 'bronze' ? 0.54 : 0,
        side: THREE.DoubleSide,
      });
      if (this.egypt) {
        // Slot B is the only long-range point source. Exclude it even when
        // camera-dependent light sorting changes the point array order.
        m.customProgramCacheKey = () => 'egypt-no-fire';
        m.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_fragment_begin>',
            THREE.ShaderChunk.lights_fragment_begin.replace(
              'pointLight = pointLights[ i ];',
              'pointLight = pointLights[ i ]; if (pointLight.distance > 30.0) pointLight.color = vec3(0.0);'
            )
          );
        };
      }
      applyOilMaterial(m, this.textures.brushRelief, OIL_PRESETS[finish]);
      mat = m;
    } else mat = finish;
    const mesh = new THREE.InstancedMesh(g, mat, count);
    mesh.name = name;
    mesh.count = 0;
    mesh.castShadow = shadow;
    mesh.receiveShadow = typeof finish === 'string';
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.meshes.push(mesh);
    this.group.add(mesh);
    return (m: THREE.Matrix4, color?: number) => {
      if (color !== undefined) mesh.setColorAt(mesh.count, tint.setHex(color));
      mesh.setMatrixAt(mesh.count++, m);
    };
  }
  reset() {
    for (const m of this.meshes) m.count = 0;
  }
  flush() {
    for (const m of this.meshes) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      if (m.count) m.computeBoundingSphere();
    }
  }
  dispose() {
    for (const m of this.meshes) {
      m.dispose();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}

function amphora() {
  const profile = [
    [0, 0],
    [0.064, 0.009],
    [0.092, 0.052],
    [0.137, 0.146],
    [0.149, 0.225],
    [0.141, 0.274],
    [0.117, 0.312],
    [0.057, 0.351],
    [0.054, 0.397],
    [0.071, 0.403],
    [0.072, 0.423],
    [0.052, 0.426],
    [0.047, 0.38],
  ];
  const parts: THREE.BufferGeometry[] = [
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      8
    ),
  ];
  for (const d of [-1, 1])
    parts.push(
      sweep(
        [
          [d * 0.048, 0.385, 0],
          [d * 0.139, 0.378, 0],
          [d * 0.168, 0.316, 0],
          [d * 0.132, 0.258, 0],
        ],
        [0.014, 0.018, 0.014],
        undefined,
        4,
        3
      )
    );
  return mergeSculptedParts(parts);
}
function rolledMat(straps = true) {
  const parts: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.107, 0.107, 0.676, 9).rotateZ(Math.PI / 2),
  ];
  for (const d of [-1, 1]) {
    parts.push(new THREE.CylinderGeometry(.114,.114,.034,9,1,true).rotateZ(Math.PI/2).translate(.22*d,0,0));
    if (straps)
      parts.push(
        sweep(
          [
            [d * 0.22, 0.024, -0.1],
            [d * 0.169, -0.036, -0.265],
            [d * 0.15, -0.162, -0.37],
            [d * 0.15, -0.276, -0.29],
          ],
          [0.017, 0.021, 0.016]
        )
      );
  }
  return mergeSculptedParts(parts);
}
function seated(b: ActorBatches) {
  const cloth = b.batch(
    'Bluff families',
    mergeSculptedParts([
      drape(false).scale(1, 0.58, 1),
      oval(0, 0.155, -0.207, 0.324, 0.157, 0.298),
      veil(true).rotateY(Math.PI).translate(0, 0.964, 0),
      ...[-1, 1].map((d) =>
        sweep(
          [
            [d * 0.183, 0.769, 0],
            [d * 0.255, 0.542, -0.066],
            [d * 0.133, 0.329, -0.252],
          ],
          [0.08, 0.071, 0.045]
        )
      ),
    ]),
    6,
    'robe'
  );
  const faces = b.batch('Listening faces', portrait().rotateY(Math.PI), 6, 'skin');
  const jug = b.batch('Bluff water jars', amphora(), 2, 'clay');
  for (const side of [-1, 1]) {
    beginRig();
    const root = pose(null, 11 * side, ground(11 * side, 215), -215, 0, side * 0.6);
    for (let i = 0; i < 3; i++) {
      const person = pose(
        root,
        (i - 1) * 0.72,
        0,
        i === 1 ? -0.35 : 0.15,
        0,
        (i - 1) * 0.33,
        0,
        i === 2 ? 0.72 : 1
      );
      cloth(person, [0x995642, 0x34546d, 0xd0b68a][i]);
      faces(pose(person, 0, 0.964, 0), 0x99573c);
    }
    jug(pose(root, -side * 1.02, 0, -0.34), 0xb36645);
  }
}
function crate() {
  const parts: [THREE.BufferGeometry, number][] = [];
  const slat = (x: number, y: number, z: number, a: number, h: number, c: number, col: number) =>
    parts.push([new THREE.BoxGeometry(a, h, c).translate(x, y, z), col]);
  for (let j = 0; j < 4; j++) {
    const color = j % 2 ? 0x915933 : 0xb07848;
    for (const d of [-1, 1]) {
      slat(0, 0.064 + j * 0.122, d * 0.285, 0.81, 0.112, 0.036, color);
      slat(0.388 * d, 0.064 + j * 0.122, 0, 0.034, 0.112, 0.536, color);
    }
    slat(0, 0.5, (j - 1.5) * 0.144, 0.803, 0.031, 0.135, color);
  }
  for (const d of [-1, 1]) {
    slat(0.253 * d, 0.521, 0, 0.048, 0.021, 0.638, 0xe5bb7c);
    for (const side of [-1, 1]) slat(0.253 * d, 0.26, 0.309 * side, 0.046, 0.524, 0.018, 0xe5bb7c);
  }
  return painted(parts);
}
function brazier() {
  // Slots in the upper wall are actual voids, with a glowing bed behind.
  const parts: THREE.BufferGeometry[] = [
    new THREE.LatheGeometry(
      [
        [0.131, 0],
        [0.116, 0.052],
        [0.16, 0.098],
        [0.236, 0.195],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      12
    ),
    new THREE.TorusGeometry(0.265, 0.019, 3, 12).rotateX(Math.PI / 2).translate(0, 0.293, 0),
  ];
  for (let i = 0; i < 16; i++)
    parts.push(
      new THREE.CylinderGeometry(0.268, 0.233, 0.103, 3, 1, true, (i * TAU) / 16, 0.26).translate(0, 0.242, 0)
    );
  return mergeSculptedParts(parts);
}

function makeCamp(b: ActorBatches, live: ActorBatches) {
  const staticWood: THREE.BufferGeometry[] = [];
  const staticRobe: THREE.BufferGeometry[] = [];
  const tempBases: THREE.BufferGeometry[] = [];
  const tmpTint = new THREE.Color();
  const collector = (bucket: THREE.BufferGeometry[], proto: THREE.BufferGeometry) => {
    const base = proto.index ? proto.toNonIndexed() : proto;
    if (base !== proto) proto.dispose();
    tempBases.push(base);
    return (m: THREE.Matrix4, color?: number) => {
      const part = base.clone();
      part.applyMatrix4(m);
      const count = part.attributes.position.count;
      const existing = part.attributes.color;
      tmpTint.setHex(color ?? 0xffffff);
      const rgb = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        rgb[3 * i] = tmpTint.r * (existing ? existing.getX(i) : 1);
        rgb[3 * i + 1] = tmpTint.g * (existing ? existing.getY(i) : 1);
        rgb[3 * i + 2] = tmpTint.b * (existing ? existing.getZ(i) : 1);
      }
      part.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      bucket.push(part);
    };
  };
  const timberProto = new THREE.CylinderGeometry(0.039, 0.046, 1, 4, 1, true).translate(0, 0.5, 0);
  const ropeProto = new THREE.CylinderGeometry(0.009, 0.009, 1, 5).translate(0, 0.5, 0);
  const flapProto = new THREE.CylinderGeometry(0.072, 0.072, 1, 10).translate(0, 0.5, 0);
  const boxProto = crate();
  const stopperProto = new THREE.CylinderGeometry(0.063, 0.054, 0.081, 10);
  const matProto = rolledMat(false);

  const timber = collector(staticWood, timberProto);
  const rope = collector(staticRobe, ropeProto);
  const flap = collector(staticRobe, flapProto);
  const boxes = collector(staticWood, boxProto);
  const water = b.batch('Camp amphorae', amphora(), 18, 'clay');
  const stoppers = collector(staticWood, stopperProto);
  const mats = collector(staticRobe, matProto);
  const basketParts: [THREE.BufferGeometry, number][] = [];
  for (let j = 0; j < 9; j++)
    basketParts.push([
      new THREE.CylinderGeometry(.184+.009*j,.175+.009*j,.04,10,1,true)
        .translate(0, 0.017 + 0.038 * j, 0),
      j % 2 ? 0xba864d : 0xce9f61,
    ]);
  for (let j = 0; j < 6; j++)
    basketParts.push([
      sweep(
        [
          [0.178, 0.009, 0],
          [0.215, 0.15, 0],
          [0.249, 0.336, 0],
        ],
        [0.012, 0.014, 0.012],
        undefined,
        3,
        2
      ).rotateY((j * TAU) / 6),
      0x8a5730,
    ]);
  basketParts.push(
    [oval(0, 0.31, 0, 0.226, 0.119, 0.228), 0xd7b78b],
    [
      sweep(
        [
          [-0.246, 0.316, 0],
          [-0.21, 0.488, 0],
          [0, 0.59, 0],
          [0.21, 0.488, 0],
          [0.246, 0.316, 0],
        ],
        [0.018, 0.024, 0.018],
        undefined,
        4,
        6
      ),
      0xad7a44,
    ]
  );
  const basketProto = painted(basketParts);
  const basket = collector(staticRobe, basketProto);
  const bowl = b.batch('Pierced braziers', brazier(), 6, 'bronze');
  const coals = b.batch(
    'Live coals',
    mergeSculptedParts(
      Array.from({ length: 6 }, (_, k) =>
        oval(
          0.155 * Math.sin(k * 2.4),
          0.207 + 0.024 * Math.sin(k),
          0.133 * Math.cos(k * 2.4),
          0.074,
          0.059,
          0.068
        )
      )
    ),
    6,
    new THREE.MeshBasicMaterial({ color: 0xf24d16 }),
    false
  );
  const flame = live.batch(
    'Brazier flamelets',
    sweep(
      [
        [0, 0, 0],
        [0.018, 0.112, 0.022],
        [-0.043, 0.245, 0.038],
        [0.04, 0.373, 0.096],
      ],
      [0.046, 0.066, 0.049, 0.029, 0.003]
    ),
    30,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9827).multiplyScalar(2.6) }),
    false
  );
  const smoke = live.batch(
    'Rising brush wisps',
    new THREE.PlaneGeometry(),
    36,
    new THREE.MeshBasicMaterial({
      color: 0xad9382,
      map: b.textures.brushParticle,
      transparent: true,
      opacity: 0.23,
      depthWrite: false,
    }),
    false
  );
  const pool = live.batch(
    'Camp amber spill',
    new THREE.PlaneGeometry(4.7, 4.7).rotateX(-Math.PI / 2),
    6,
    new THREE.MeshBasicMaterial({
      color: 0xff8226,
      map: b.textures.softParticle,
      transparent: true,
      blending: THREE.AdditiveBlending,
      opacity: 0.51,
      depthWrite: false,
    }),
    false
  );
  const fires: THREE.Vector3[] = [],
    roofs: [THREE.BufferGeometry, number][] = [];
  const world = new THREE.Matrix4();
  // Local u runs from the open eave across the ridge to the low back.
  // Ground is sampled under each peg, including the broken outer bank.
  for (const d of [-1, 1])
    for (let j = 0; j < 3; j++) {
      beginRig();
      const z = 14.32 + 12.36 * j + 0.49 * d * (j === 1 ? -1 : 1);
      const plant = (x: number, dz: number, dy = 0) => V(x * d, ground(x * d, -z - dz) + dy, z + dz);
      const base = (x: number, dz: number, scale = 1, dy = 0) => {
        const p = plant(x, dz, dy);
        return pose(null, p.x, p.y, p.z, 0, d * 0.19, 0, scale);
      };
      fires.push(plant(12.04, 0));
      bowl(base(12.04, 0, 1, -0.025), j % 2 ? 0x9b5235 : 0xa5713f);
      coals(base(12.04, 0));
      boxes(base(12.35, -1.61, 1, -0.042));
      boxes(base(13.24, -1.72, 0.88, -0.045));
      basket(base(12.51, -0.907, 1.14, -0.019));
      if (j !== 1) boxes(base(12.35, -1.61, 0.75, 0.485));
      for (let k = 0; k < 3; k++) {
        const scale = 1.16 + 0.19 * k;
        const m = base(12.23 + 0.491 * k, 1.43 + 0.23 * (k % 2), scale, -0.032);
        water(m, [0xbf7548, 0x985937, 0xd08b58][k]);
        stoppers(pose(m, 0, 0.444, 0), 0x755031);
      }
      for (let k = 0; k < 2; k++) mats(base(12.74, 2.25 + 0.37 * k, 1.43, 0.136), k ? 0x9c5037 : 0x516773);
      for (let n = 0; n < (j === 1 ? 1 : 2); n++) {
        const id = roofs.length,
          cx = n ? 20.05 : 15.35,
          cz = n ? 1.02 * d : 0;
        const half = 1.71 + 0.12 * (id % 3),
          span = 1.71 + 0.16 * ((id + 1) % 3);
        const peak = 2.27 + 0.195 * Math.sin(id * 5),
          struck = id % 3 === 1;
        const point = (u: number, v: number) => {
          const x = cx + u * span,
            dz = cz + half * v;
          const h =
            peak +
            (u < 0 ? u * (peak - (struck ? 0.94 : 1.68)) : u * ((struck ? 1.14 : 0.083) - peak)) -
            0.165 * (1 - v * v) -
            0.156 * Math.sin(Math.PI * Math.abs(u)) +
            0.018 * Math.sin(23 * v + 2 * u);
          return plant(x, dz, h);
        };
        for (const v of [-1, 1]) {
          for (const u of [-1, 0, 1]) {
            const top = point(u, v),
              bottom = plant(cx + u * span, cz + half * v, -0.093);
            timber(link(world, bottom, top), 0x794425);
            if (!u) continue;
            const peg = plant(cx + u * (span + 0.76), cz + v * (half + 0.827), 0.117);
            timber(link(world, peg.clone().add(V(0.057 * d, -0.22, 0)), peg), 0x805232);
            rope(link(world, top, peg), 0xd3b57e);
          }
        }
        flap(link(world, point(-1, -1), point(-1, 1)), 0xae7949);
        const g = new THREE.PlaneGeometry(1, 1, 8, 10);
        for (let v = 0; v <= 10; v++)
          for (let u = 0; u <= 8; u++) {
            const p = point(u / 4 - 1, v / 5 - 1);
            g.attributes.position.setXYZ(v * 9 + u, p.x, p.y, p.z);
          }
        g.computeVertexNormals();
        roofs.push([g, [0xb89064, 0xe6ce9b, 0x986349, 0xc2a17b, 0xac794c][id % 5]]);
      }
    }
  // Bake static camp wood (poles, pegs, crates, stoppers) & robe (ropes, flaps, mats, baskets) into 2 draws.
  b.batch('Camp timber and crates', mergeSculptedParts(staticWood), 1, 'wood')(world);
  staticWood.forEach(g => g.dispose());
  b.batch('Camp ropes and mats', mergeSculptedParts(staticRobe), 1, 'robe')(world);
  staticRobe.forEach(g => g.dispose());
  tempBases.forEach(g => g.dispose());

  const canvas = painted(roofs),
    p = canvas.attributes.position,
    rest = p.array.slice();
  const pigment = canvas.attributes.color;
  const border: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const u = canvas.attributes.uv.getX(i),
      v = canvas.attributes.uv.getY(i);
    if (u < 0.15) border.push(i);
    const band = u < 0.025 || Math.min(v, 1 - v) < 0.012 ? 0.43 : Math.sin(v * TAU * 3) > 0.8 ? 0.76 : 1;
    pigment.setXYZ(i, pigment.getX(i) * band, pigment.getY(i) * band, pigment.getZ(i) * band);
  }
  b.batch('Pi-hahiroth linen', canvas, 1, 'robe')(world);
  let linenRestClean = true;
  const uvAttr = canvas.attributes.uv;
  return (state: SimulationState, camera: THREE.PerspectiveCamera) => {
    const t = state.t,
      wind = state.reducedMotion ? 0 : state.wind;
    if (camera.position.z > -40 && (wind > 1e-4 || !linenRestClean)) {
      for (let idx = 0; idx < border.length; idx++) {
        const i = border[idx];
        const amp = wind * (1 - uvAttr.getX(i) / 0.15) * Math.sin(Math.PI * uvAttr.getY(i));
        p.setY(i, rest[3 * i + 1] + amp * 0.114 * Math.sin(t * 5 + rest[3 * i + 2] * 4));
      }
      p.needsUpdate = true;
      linenRestClean = wind <= 1e-4;
    }
    for (let i=0;i<fires.length;i++) {
      beginRig();
      const f=fires[i], normal = groundNormal(f.x, -f.z,point());
      pool(
        matrix().compose(
          point(f.x,f.y+.033,f.z),
          q.setFromUnitVectors(up, normal),
          point(1, 1, 1)
        )
      );
      for (let k = 0; k < 5; k++) {
        const a = (TAU * k) / 5,
          lick = 0.84 + (state.reducedMotion ? 0 : 0.31 * Math.sin(11 * t + i + k * 2.4));
        flame(
          pose(
            null,
            f.x + 0.117 * Math.sin(a),
            f.y + 0.218,
            f.z + 0.111 * Math.cos(a),
            0.29 * wind,
            a * 0.28,
            0,
            0.87,
            lick,
            0.87
          ),
          k % 2 ? 0xffbc58 : 0xff7628
        );
      }
      for (let k = 0; k < 6; k++) {
        const u = (t * 0.42 + k / 6 + i * 0.733) % 1,
          sc = (0.31 + 0.59 * u) * Math.sin(Math.PI * u);
        smoke(
          matrix().compose(
            point(f.x + 0.14 * Math.sin(t * 2 + k), f.y + 0.39 + 2.38 * u, f.z + wind * u * 2.7),
            camera.quaternion,
            point(sc, sc * 1.56, 1)
          )
        );
      }
    }
  };
}

function flockBody(goat: boolean) {
  const parts: [THREE.BufferGeometry, number][] = [
    [
      sweep(
        [
          [0, 0.018, -0.417],
          [0, 0, -0.231],
          [0, -0.022, 0.021],
          [0, 0.012, 0.304],
          [0, 0.014, 0.438],
        ],
        goat ? [0.071, 0.144, 0.17, 0.142, 0.16, 0.075] : [0.113, 0.207, 0.231, 0.229, 0.211, 0.118],
        goat ? [0.098, 0.213, 0.216, 0.183, 0.217, 0.104] : [0.137, 0.248, 0.278, 0.253, 0.243, 0.152],
        8,
        7
      ),
      0xffffff,
    ],
    [
      sweep(
        [
          [0, 0.107, 0.381],
          [0, goat ? 0.193 : 0.056, 0.478],
          [0, goat ? 0.221 : -0.124, 0.51],
        ],
        [0.044, 0.051, 0.013]
      ),
      0xf0d5ad,
    ],
  ];
  if (!goat)
    for (let j = 0; j < 7; j++) {
      const angle = j * 2.4;
      parts.push([
        oval(
          0.179 * Math.cos(angle),
          0.211 * Math.sin(angle),
          -0.321 + (0.642 * j) / 6,
          0.074,
          0.081,
          0.103
        ),
        j % 3 ? 0xfff4d8 : 0xc9c6c8,
      ]);
    }
  return painted(parts);
}
function flockHead(goat: boolean) {
  const parts: [THREE.BufferGeometry, number][] = [
    [
      sweep(
        [
          [0, 0, 0],
          [0, 0.079, -0.126],
          [0, 0.167, -0.238],
        ],
        [0.144, 0.124, 0.089],
        [0.163, 0.118, 0.103]
      ),
      0xf0d7af,
    ],
    [
      sweep(
        [
          [0, 0.182, -0.19],
          [0, 0.166, -0.309],
          [0, 0.05, -0.46],
        ],
        [0.078, 0.109, 0.087, 0.061, 0.057],
        [0.083, 0.129, 0.09, 0.069, 0.051],
        12
      ),
      goat ? 0xd4aa83 : 0x94725b,
    ],
    [oval(0, 0.038, -0.459, 0.058, 0.044, 0.044), 0x493533],
  ];
  if (goat)
    parts.push([
      sweep(
        [
          [0, 0.025, -0.383],
          [0, -0.05, -0.386],
          [0, -0.132, -0.348],
        ],
        [0.038, 0.035, 0.004]
      ),
      0x513a32,
    ]);
  for (const d of [-1, 1]) {
    parts.push([oval(d * 0.089, 0.177, -0.335, 0.017, 0.014, 0.019), 0x211a1c]);
    if (goat)
      parts.push([
        sweep(
          [
            [d * 0.051, 0.237, -0.246],
            [d * 0.077, 0.371, -0.194],
            [d * 0.109, 0.411, -0.093],
            [d * 0.124, 0.372, -0.023],
          ],
          [0.034, 0.028, 0.019, 0.004]
        ),
        0x644c38,
      ]);
  }
  return painted(parts);
}
function makeFlock(b: ActorBatches) {
  const species = [false, true].map((goat) => ({
    torso: b.batch(goat ? 'Goats' : 'Sheep', flockBody(goat), 5, 'horse'),
    head: b.batch(goat ? 'Swept horns' : 'Ewes', flockHead(goat), 5, 'horse'),
  }));
  const ear = b.batch(
    'Flicking ears',
    sweep(
      [
        [0, 0, 0],
        [0.061, 0, 0.02],
        [0.127, 0, 0.033],
      ],
      [0.017, 0.034, 0.006],
      [0.024, 0.05, 0.009]
    ),
    20,
    'horse'
  );
  const upper = b.batch(
    'Flock thighs',
    sweep(
      [
        [0, 0, 0],
        [0, 0.37, 0.015],
        [0, 1, 0],
      ],
      [0.071, 0.083, 0.064, 0.037]
    ),
    40,
    'horse'
  );
  const lower = b.batch(
    'Flock hocks',
    sweep(
      [
        [0, 0, 0],
        [0, 0.32, 0.022],
        [0, 1, 0],
      ],
      [0.037, 0.034, 0.021, 0.024]
    ),
    40,
    'horse'
  );
  const hoof = b.batch(
    'Cloven feet',
    new THREE.CylinderGeometry(.028,.04,.065,5).translate(0,.0325,-.016),
    40,
    'horse'
  );
  const world = new THREE.Matrix4();
  return (state: SimulationState, time: number, view: THREE.Frustum) => {
    let rear=Infinity;
    for (let i = 0; i < 10; i++) {
      const k = i % 5,
        goat = i >= 5,
        d = goat ? 1 : -1,
        row = 3 + k * 1.5;
      const { torso, head } = species[+goat];
      const walked = 1.62 * Math.max(0, time - 0.065 * row);
      const raw = -9 - 1.45 * row - 0.37 + walked;
      const stop = 207 - 1.89 * k + 0.315 * Math.sin(i * 5);
      const s = Math.min(stop, raw),
        fan = smoothstep(180, 199, s);
      rear=Math.min(rear,s);
      const shelf = d < 0 ? 1 - smoothstep(1.6, 5, Math.abs(s + 5)) : 0;
      let x = d * (7.68 + 1.95 * shelf + 8.64 * fan + 0.133 * Math.sin(i * 3.7 + s * 0.52));
      const near = 1 - smoothstep(0.6, 2.22, Math.hypot(state.playerPos.x - x, state.playerPos.z + s));
      // Pass on the outer side of the last file, staying inside the dry
      // boundary (8.55 m). A witness standing farther out gets the inside pass.
      const offset = (Math.abs(state.playerPos.x) > Math.abs(x) + 0.12 ? -0.49 : 0.57) * near;
      x += d * offset;
      if(s>0 && s<180) x=d*Math.min(Math.abs(x),rimX(d,s)-2.6);
      if(!inView(view,x,ground(x,s),-s)) continue;
      beginRig();
      const scale = 0.86 + 0.033 * ((i * 3) % 6);
      const gait = smoothstep(0, 0.35, walked) * (1 - smoothstep(stop - 0.54, stop, raw));
      const grazing = smoothstep(stop, stop + 1.9, raw);
      const phase = (walked * TAU) / 1.49 + i * 0.82;
      const bob = 0.034 * gait * Math.abs(Math.sin(phase));
      const y = ground(x, s),
        yaw = -d * (0.49 * Math.sin(Math.PI * fan) + grazing * 0.46 * Math.sin(i * 2));
      const base = pose(null, x, y, -s, 0, yaw, 0, scale);
      const body = pose(base, 0, 0.573 + bob, 0);
      const coat = goat ? goatCoats[k%3] : sheepCoats[k%3];
      torso(body, coat);
      const dip = grazing * (0.91 + 0.077 * Math.sin(state.t * 1.86 + i));
      const muzzle = pose(
        body,
        0,
        0.042 - 0.13 * grazing,
        -0.283,
        0.077 * Math.sin(phase - 0.42) * gait - 1.36 * dip,
        0.12 * Math.sin(i + state.t * 0.9)
      );
      head(muzzle, goat ? 0xd6b698 : 0xfff0d6);
      for (const side of sides)
        ear(
          pose(
            muzzle,
            side * 0.082,
            0.214,
            -0.229,
            0,
            side < 0 ? Math.PI : 0,
            (goat ? 0.28 : -0.87) + 0.24 * Math.sin(i + state.t * 4)
          ),
          goat ? 0x805035 : 0x9c7557
        );
      for (let l = 0; l < 4; l++) {
        const side = l % 2 ? 1 : -1,
          front = l < 2;
        const angle = phase + (l === 0 || l === 3 ? 0 : Math.PI) + (front ? 0 : 0.29);
        const hip = point(0.113 * side, -0.031, front ? -0.245 : 0.263).applyMatrix4(body);
        const foot = point(0.117 * side, 0, (front ? -0.26 : 0.27) + 0.198 * gait * Math.sin(angle)).applyMatrix4(
          base
        );
        foot.y = ground(foot.x, -foot.z) + 0.105 * gait * Math.max(0, -Math.cos(angle));
        const knee = point().lerpVectors(hip,foot, 0.51);
        knee.z += scale * (front ? -0.046 : 0.083) + 0.046 * gait * Math.cos(angle);
        upper(link(world, hip, knee), coat);
        lower(link(world, knee, point(0, 0.046, 0).add(foot)), goat ? 0x604336 : 0xc8ab86);
        hoof(pose(null, foot.x, foot.y, foot.z, 0, yaw), 0x312328);
      }
    }
    return rear;
  };
}

const bounds = new THREE.Sphere(V(),1.35);
function inView(view:THREE.Frustum,x:number,y:number,z:number) {
  bounds.center.set(x,y+.88,z);
  return view.intersectsSphere(bounds);
}
const FILE_COUNT = 8;
const ROW_COUNT = 26;
const TOTAL_WALKERS = FILE_COUNT * ROW_COUNT; // 208
const FILE_CENTERS = [-6.5, -4.9, -3.3, -1.7, 1.7, 3.3, 4.9, 6.5];
const sides = [-1,1];
const goatCoats=[0x976140,0xd5b286,0x714b39], sheepCoats=[0xf5dfb6,0xdfcba9,0xc5b6a5];

type Role = 'bread' | 'jar' | 'lantern' | 'elder' | 'child' | 'weaver';

interface WalkerSpec {
  ahead:WalkerSpec[];
  minX:number;
  maxX:number;
  homeX:number;
  homeS:number;
  start:number;
  pace:number;
  stride:number;
  lod:number;
  distance:number;
  rugColor:THREE.Color;
  id: number;
  file: number;
  row: number;
  role: Role;
  isGuardian: boolean;
  heightScale: number;
  widthScale: number;
  driftAmp: number;
  driftFreq: number;
  driftPhase: number;
  breathePhase: number;
  lookBias: number; // resting head turn bias
  hasScarf: boolean;
  garmentColor: THREE.Color;
  shawlColor: THREE.Color;
  skinColor: THREE.Color;
  scarfColor: THREE.Color;
  yieldOffsetX: number;
  yieldSlow: number;
  roleIndex: number; // index within role-specific instanced mesh
  worldX: number;
  worldY: number;
  worldZ: number;
  stationS: number;
  wickX: number;
  wickY: number;
  wickZ: number;
}

interface TrackedLanternSlot {
  walkerId: number;
  pendingWalkerId: number;
  fade: number; // 0..1 smooth crossfade
  pos: THREE.Vector3;
}

interface DustPuff {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
}

const DUST_POOL = 96;
const byDistance=(a:WalkerSpec,b:WalkerSpec)=>a.distance-b.distance;
function put(m:THREE.InstancedMesh, transform:THREE.Matrix4, color?:THREE.Color) {
  if(color) m.setColorAt(m.count,color);
  m.setMatrixAt(m.count++,transform);
}

function simplifiedWalkers(b:ActorBatches,mid:boolean) {
  const label=mid?'Middle ':'Far ';
  const robe=b.batch(label+'robes',drape(false,false,mid?6:4,mid?12:5),208,'robe',mid);
  const shawl=b.batch(label+'wraps',drape(true,false,mid?6:4,mid?12:5).scale(1.24,1,1),208,'robe');
  const head=b.batch(label+'heads',new THREE.SphereGeometry(1,mid?8:4,mid?6:3).scale(.096,.136,.11),208,'skin');
  const scarf=b.batch(label+'scarves',new THREE.CylinderGeometry(.082,.123,.17,mid?7:4,1,true).translate(0,.04,.04),208,'robe');
  const sleeve=mid?b.batch('Middle sleeves',new THREE.CylinderGeometry(.083,.052,1,5,1,true).translate(0,.5,0),416,'robe'):null;
  const mitten=mid?b.batch('Middle mittens',new THREE.SphereGeometry(1,4,3).scale(.05,.065,.048),416,'skin'):null;
  const load=b.batch(label+'loads',new THREE.SphereGeometry(1,mid?6:4,mid?4:3),208,'robe');
  const leg=mid?b.batch('Middle sandals',oval(0,0,0,.065,.071,.137),416,'wood'):null;
  const stick=b.batch(label+'staff',new THREE.CylinderGeometry(.02,.02,1.34,3,1,true),29,'wood');
  return (w:WalkerSpec,body:THREE.Matrix4,face:THREE.Matrix4,swing:number,side:number)=>{
    robe(body,w.garmentColor.getHex());
    shawl(body,w.shawlColor.getHex());
    head(face,w.skinColor.getHex());
    scarf(face,w.scarfColor.getHex());
    if(leg && sleeve && mitten) for(const d of sides) {
      const hand=point(.27*d,.84,-.12+d*.5*swing);
      if(w.role==='lantern'&&d<0) hand.set(-.298,1.076,-.343);
      if(w.role==='jar'&&d===side) hand.set(d*.377,1.535,-.117);
      if(w.role==='elder'&&d>0) hand.set(.29,1.13,-.32);
      if(w.role==='bread') hand.set(d*.13,1.01,-.23);
      sleeve(link(body,hand,point(.205*d,1.35,0)),w.shawlColor.getHex());
      mitten(pose(body,hand.x,hand.y,hand.z),w.skinColor.getHex());
      const m=pose(body,d*.095,0,d*swing-.035);
      const e=m.elements;
      e[13]=ground(e[12],-e[14])+.065*w.heightScale;
      leg(m,0x67432e);
    }
    if(w.role==='elder') stick(pose(body,.29,.67,-.32),0x6d4b32);
    if(w.role==='jar') load(pose(body,side*.27,1.53,0,0,0,0,.14,.21,.14),0xa86342);
    if(w.role==='bread') load(pose(body,0,1.03,.226,0,0,0,.23,.14,.105),0xc8ae82);
    if(w.role==='weaver') load(pose(body,0,1.29,.19,0,0,.19,.35,.115,.11),w.rugColor.getHex());
  };
}

/**
 * 208 Walking Hebrews in seeded households + two serene seated family vignettes
 * beyond the eastern bluff per Art Direction Bible §1.3 & §5.1.
 * Batched via InstancedMesh, updates state.lastRowS and
 * state.lanternSlots[0..2] (0.28s crossfade, 1.5m hysteresis) every frame.
 */
export class ProcessionSystem implements WorldSubsystem {
  readonly group = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly walkers: WalkerSpec[] = [];
  private readonly marchOrder: WalkerSpec[];
  private readonly marching: THREE.InstancedMesh[] = [];
  private readonly camp: ActorBatches;
  private readonly live: ActorBatches;
  private readonly animateCamp: (state: SimulationState, camera: THREE.PerspectiveCamera) => void;
  private readonly animateFlock: ReturnType<typeof makeFlock>;
  private readonly view=new THREE.Frustum();
  private readonly visibleWalkers:WalkerSpec[]=[];
  private readonly distant: ReturnType<typeof simplifiedWalkers>;
  private readonly medium: ReturnType<typeof simplifiedWalkers>;
  private readonly candidates = new Uint8Array(TOTAL_WALKERS);
  private readonly wickColor = hexToLinearColor('#FFCF6E');
  private readonly wrist: ReturnType<ActorBatches['batch']>;
  private readonly palm: ReturnType<ActorBatches['batch']>;
  private readonly lanternWalkerIds: number[] = [];

  // Core body InstancedMeshes (all 208 walkers)
  private readonly robeInst: THREE.InstancedMesh;
  private readonly shawlInst: THREE.InstancedMesh;
  private readonly headInst: THREE.InstancedMesh;
  private readonly scarfInst: THREE.InstancedMesh;
  private readonly hairInst: THREE.InstancedMesh;
  private readonly leftLegInst: THREE.InstancedMesh;
  private readonly rightLegInst: THREE.InstancedMesh;
  private readonly leftArmInst: THREE.InstancedMesh;
  private readonly rightArmInst: THREE.InstancedMesh;
  private readonly shadowInst: THREE.InstancedMesh;

  // Role-specific silhouette prop InstancedMeshes
  private readonly breadInst: THREE.InstancedMesh;
  private readonly jarInst: THREE.InstancedMesh;
  private readonly lanternBodyInst: THREE.InstancedMesh;
  private readonly lanternFlameInst: THREE.InstancedMesh;
  private readonly lanternPoolInst: THREE.InstancedMesh;
  private readonly stickInst: THREE.InstancedMesh;
  private readonly rugInst: THREE.InstancedMesh;
  private readonly dustInst: THREE.InstancedMesh;

  private readonly scarfIndices: number[] = [];
  private readonly hairIndices: number[] = [];

  private readonly fireUniforms = {
    uPillarFoot: { value: new THREE.Vector3(-9, 0.3, 2) },
    uFireWashStrength: { value: 1.0 },
  };

  private readonly lanternFlameMat: THREE.MeshBasicMaterial;
  private readonly lanternPoolMat: THREE.MeshBasicMaterial;
  private readonly dustMat: THREE.MeshBasicMaterial;

  private readonly slotTrackers: [TrackedLanternSlot, TrackedLanternSlot, TrackedLanternSlot] = [
    { walkerId: -1, pendingWalkerId: -1, fade: 0, pos: new THREE.Vector3() },
    { walkerId: -1, pendingWalkerId: -1, fade: 0, pos: new THREE.Vector3() },
    { walkerId: -1, pendingWalkerId: -1, fade: 0, pos: new THREE.Vector3() },
  ];

  private readonly dustPuffs: DustPuff[] = [];
  private dustCursor = 0;
  private dustSpawnAccum = 0;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpSubMat = new THREE.Matrix4();
  private readonly tmpSubPos = new THREE.Vector3();
  private readonly tmpSubQuat = new THREE.Quaternion();
  private readonly tmpSubScale = new THREE.Vector3();

  constructor(textures: PaintTextures) {
    this.group.name = 'ProcessionSystem';

    const rng = createRng(SEEDS.ACTORS, 108);

    // Painterly earthy palettes (§5.1)
    const clothPalette = [
      hexToLinearColor('#D0B68A'), // flax
      hexToLinearColor('#995642'), // clay
      hexToLinearColor('#6B4733'), // date
      hexToLinearColor('#737753'), // lichen
      hexToLinearColor('#34546D'), // woad
      hexToLinearColor('#654050'), // plum
    ];
    const skinPalette = [
      hexToLinearColor('#603B2D'),
      hexToLinearColor('#7C4C35'),
      hexToLinearColor('#955B3E'),
      hexToLinearColor('#AA6845'),
      hexToLinearColor('#B87B56'),
      hexToLinearColor('#C08C67'),
    ];
    const scarfPalette = [
      hexToLinearColor('#C7AE83'),
      hexToLinearColor('#82493A'),
      hexToLinearColor('#314A5E'),
      hexToLinearColor('#6D7051'),
      hexToLinearColor('#5A3B48'),
      hexToLinearColor('#D4C19D'),
    ];
    const hairDark = hexToLinearColor('#2C2420');
    const hairGrey = hexToLinearColor('#6F6B64');

    // Exact share assignments across 208 walkers (§5.1):
    // 26% bread (54), 21% jar (44), 17% lantern (35), 14% elder (29), 12% child (25), 10% weaver (21)
    const rolesPool: Role[] = [];
    const counts: Array<[Role, number]> = [
      ['bread', 54],
      ['jar', 44],
      ['lantern', 35],
      ['elder', 29],
      ['child', 25],
      ['weaver', 21],
    ];
    for (const [role, cnt] of counts) {
      for (let i = 0; i < cnt; i++) rolesPool.push(role);
    }
    // Deterministic shuffle
    for (let i = rolesPool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = rolesPool[i];
      rolesPool[i] = rolesPool[j];
      rolesPool[j] = tmp;
    }

    // Guarantee well-distributed foreground lanterns near witness & crossing entrance
    const forceLanterns = new Set<number>([
      0 * 8 + 3,
      0 * 8 + 4,
      2 * 8 + 2,
      3 * 8 + 5,
      5 * 8 + 1,
      6 * 8 + 6,
      8 * 8 + 4,
      11 * 8 + 3,
    ]);
    for (const idx of forceLanterns) {
      if (rolesPool[idx] !== 'lantern') {
        const swapIdx = rolesPool.findIndex((r, k) => r === 'lantern' && !forceLanterns.has(k));
        if (swapIdx >= 0) {
          rolesPool[swapIdx] = rolesPool[idx];
          rolesPool[idx] = 'lantern';
        }
      }
    }

    // A household pair always includes an adult, including after forced lantern swaps.
    for (let i = 0; i < rolesPool.length; i += 2) {
      if (rolesPool[i] === 'child' && rolesPool[i + 1] === 'child') {
        const j = rolesPool.findIndex(
          (role, k) => role !== 'child' && rolesPool[k ^ 1] !== 'child' && !forceLanterns.has(k)
        );
        [rolesPool[i], rolesPool[j]] = [rolesPool[j], rolesPool[i]];
      }
    }
    const roleCounts: Record<Role, number> = {
      bread: 0,
      jar: 0,
      lantern: 0,
      elder: 0,
      child: 0,
      weaver: 0,
    };

    // Build 208 WalkerSpecs paired into household palettes
    for (let row = 0; row < ROW_COUNT; row++) {
      for (let file = 0; file < FILE_COUNT; file++) {
        const id = row * FILE_COUNT + file;
        const householdIdx = Math.floor(file / 2) + row * 4;
        const hRng = createRng(SEEDS.ACTORS, 500 + householdIdx);
        const primaryClothIdx = Math.floor(hRng() * clothPalette.length);
        const secondaryClothIdx = (primaryClothIdx + 1 + Math.floor(hRng() * 2)) % clothPalette.length;

        const role = rolesPool[id];
        const roleIdx = roleCounts[role]++;
        if (role === 'lantern') this.lanternWalkerIds.push(id);

        const isChild = role === 'child';
        const heightScale = isChild ? 0.66 + rng() * 0.08 : (1.52 + rng() * 0.36) / 1.7;
        const widthScale = isChild ? 0.72 + rng() * 0.06 : 0.92 + rng() * 0.16;

        // 35% heads uncovered (§5.1)
        const hasScarf = !isChild && rng() > 0.35;
        const skinCol = skinPalette[Math.floor(rng() * skinPalette.length)];
        const garmentCol = clothPalette[rng() > 0.25 ? primaryClothIdx : secondaryClothIdx]
          .clone()
          .offsetHSL((rng() - 0.5) * 0.03, (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.05);
        const shawlCol = clothPalette[secondaryClothIdx].clone().offsetHSL(0, 0, (rng() - 0.5) * 0.06);
        const scarfCol = hasScarf
          ? scarfPalette[Math.floor(rng() * scarfPalette.length)]
          : role === 'elder'
            ? hairGrey
            : hairDark;

        // Resting gaze: 30% back at ridge, 45% toward Moses, 25% family (§5.1)
        const gazeRoll = rng();
        const lookBias =
          gazeRoll < 0.3 ? Math.PI * 0.65 : gazeRoll < 0.75 ? -0.35 : file % 2 === 0 ? 0.5 : -0.5;

        const spec: WalkerSpec = {
          ahead:[],minX:0,maxX:0,homeX:0,homeS:0,start:0,pace:0,stride:0,lod:2,distance:0,
          rugColor:clothPalette[(id*3+1)%clothPalette.length].clone().offsetHSL(.05,.1,.08),
          id,
          file,
          row,
          role,
          isGuardian: false,
          heightScale,
          widthScale,
          driftAmp: 0.05 + rng() * 0.1,
          driftFreq: TAU / (6.0 + rng() * 5.0),
          driftPhase: rng() * TAU,
          breathePhase: rng() * TAU,
          lookBias,
          hasScarf,
          garmentColor: garmentCol,
          shawlColor: shawlCol,
          skinColor: skinCol,
          scarfColor: scarfCol,
          yieldOffsetX: 0,
          yieldSlow: 0,
          roleIndex: roleIdx,
          worldX: FILE_CENTERS[file],
          worldY: 0,
          worldZ: 9 + 1.45 * row,
          stationS: -9 - 1.45 * row,
          wickX: 0,
          wickY: 0,
          wickZ: 0,
        };
        this.walkers.push(spec);
        if (hasScarf) this.scarfIndices.push(id);
        else this.hairIndices.push(id);
      }
    }

    // IDs still index the original role palette. Pack each bank independently,
    // leaving larger spaces between households than within them.
    const scatter=createRng(SEEDS.ACTORS,731);
    for(let lane=0;lane<4;lane++) {
      const side=lane<2?-1:1;
      const members=this.walkers.filter(w=>Math.floor(w.file/2)===lane);
      for(let n=0;n<members.length;) {
        const left=members.length-n;
        let count=Math.min(left,2+Math.floor(scatter()*4));
        if(left-count===1) count+=count===5?-1:1;
        const family=members.slice(n,n+count);
        const center=side*(lane===0||lane===3?5.56:2.93)+(scatter()-.5)*1.5;
        const station=-9-.725*n+(scatter()-.5)*3.2;
        const pace=.12*(scatter()-.5), delay=.032*n+.36*scatter();
        const guardian=family.find(w=>w.role!=='child') ?? members[n-1];
        for(let k=0;k<count;k++) {
          const w=family[k];
          w.homeX=center+(k%2?1:-1)*(.42+.18*scatter())+.18*Math.sin(k*4);
          w.homeS=station-Math.floor(k/2)*.97-.49*scatter();
          // Clear an oblique sightline from the witness to the last eastern awning.
          if(side>0 && Math.abs(w.homeS+16+1.92*w.homeX)<1.9)
            w.homeS+=w.homeS+16+1.92*w.homeX>0?2:-2;
          w.start=delay+.19*scatter();
          w.pace=pace;
          w.stride=(1.48+.19*scatter())*Math.sqrt(w.heightScale);
          if(w.role==='child' && guardian) {
            guardian.isGuardian=true;
            guardian.lookBias=Math.sign(w.homeX-center)*.41;
            w.lookBias=-guardian.lookBias;
          }
        }
        n+=count;
      }
    }

    // Keep a stable passing order. A follower shortens their stride if a
    // slower neighbour is ahead; never switch passing sides mid-step.
    this.marchOrder=this.walkers.slice().sort((a,b)=>b.homeS-a.homeS);
    for(let i=0;i<this.marchOrder.length;i++) {
      const w=this.marchOrder[i];
      for(let j=0;j<i;j++) {
        const leader=this.marchOrder[j];
        if(Math.sign(w.homeX)!==Math.sign(leader.homeX)) continue;
        if(Math.abs(leader.homeX-w.homeX)<.76) w.homeS=Math.min(w.homeS,leader.homeS-.83);
        if(leader.homeS-w.homeS<6) w.ahead.push(leader);
      }
    }

    // ─── Shared Pillar-wash-enabled painterly StandardMaterial ───
    const makeInstWashMat = (
      params: THREE.MeshStandardMaterialParameters,
      cacheKey: string
    ): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial(params);
      mat.customProgramCacheKey = () => cacheKey;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uPillarFoot = this.fireUniforms.uPillarFoot;
        shader.uniforms.uFireWashStrength = this.fireUniforms.uFireWashStrength;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            /* glsl */ `
              #include <common>
              varying vec3 vActorWorldPos;
              varying vec3 vActorWorldNormal;
            `
          )
          .replace(
            '#include <worldpos_vertex>',
            /* glsl */ `
              #include <worldpos_vertex>
              #ifdef USE_INSTANCING
                vActorWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
                vActorWorldNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * objectNormal));
              #else
                vActorWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                vActorWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
              #endif
            `
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            /* glsl */ `
              #include <common>
              varying vec3 vActorWorldPos;
              varying vec3 vActorWorldNormal;
              uniform vec3 uPillarFoot;
              uniform float uFireWashStrength;
              vec3 actorPillarFireWash(vec3 worldPos, vec3 worldNormal, vec3 pillarFoot, float strength) {
                vec2 toReceiver = worldPos.xz - pillarFoot.xz;
                float distXZ = length(toReceiver);
                vec2 dirXZ = distXZ > 0.001 ? toReceiver / distXZ : vec2(0.0, -1.0);
                float eastMask = smoothstep(-0.18, 0.24, dot(dirXZ, vec2(0.0, -1.0)));
                vec3 toFire = normalize((pillarFoot + vec3(0.0, 9.0, -3.0)) - worldPos);
                float ndl = max(dot(worldNormal, toFire), 0.0);
                float atten = exp(-distXZ / 36.0) * 0.44;
                float bounce = .18*(1.-smoothstep(7.,22.,distXZ))*(1.-smoothstep(4.,16.,pillarFoot.z));
                return vec3(1.0, 0.54, 0.16) * ((eastMask * (0.28 + 0.72 * ndl) * atten + bounce) * strength);
              }
            `
          )
          .replace(
            '#include <lights_fragment_end>',
            /* glsl */ `
              #include <lights_fragment_end>
              reflectedLight.indirectDiffuse += diffuseColor.rgb * actorPillarFireWash(
                vActorWorldPos,
                normalize(vActorWorldNormal),
                uPillarFoot,
                uFireWashStrength
              );
            `
          );
      };
      this.materials.push(mat);
      return mat;
    };

    const clothMat = makeInstWashMat(
      {
        color: 0xffffff,
        bumpMap: textures.brushRelief,
        bumpScale: 0.004,
        roughness: 0.87,
        metalness: 0.0,
      },
      'crowd-cloth-wash'
    );
    const skinMat = makeInstWashMat(
      {
        color: 0xffffff,
        bumpMap: textures.brushRelief,
        bumpScale: 0.002,
        roughness: 0.68,
      },
      'crowd-skin-wash'
    );
    const propWoodMat = makeInstWashMat(
      {
        color: hexToLinearColor('#6D4B32'),
        roughness: 0.78,
      },
      'crowd-wood-wash'
    );
    const jarMat = makeInstWashMat(
      {
        color: hexToLinearColor('#A86342'),
        bumpMap: textures.brushRelief,
        bumpScale: 0.003,
        roughness: 0.66,
      },
      'crowd-jar-wash'
    );
    const breadMat = makeInstWashMat(
      {
        color: hexToLinearColor('#C8AE82'),
        roughness: 0.9,
      },
      'crowd-bread-wash'
    );
    const bronzeMat = makeInstWashMat(
      {
        color: hexToLinearColor('#8B6138'),
        roughness: 0.42,
        metalness: 0.68,
      },
      'crowd-lantern-bronze'
    );

    for (const [mat, preset] of [
      [clothMat, 'robe'],
      [skinMat, 'skin'],
      [propWoodMat, 'wood'],
      [jarMat, 'clay'],
      [breadMat, 'robe'],
      [bronzeMat, 'bronze'],
    ] as const) {
      applyOilMaterial(mat, textures.brushRelief, OIL_PRESETS[preset]);
    }
    clothMat.side = THREE.DoubleSide;
    const robeMat = makeInstWashMat(
      { color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, roughness: 0.86 },
      'household-hems'
    );
    applyOilMaterial(robeMat, textures.brushRelief, OIL_PRESETS.robe);
    skinMat.vertexColors = true;
    const robeGeo = drape(false),
      shawlGeo = drape(true);
    const headGeo = portrait().rotateY(Math.PI);
    const scarfGeo = veil(true).rotateY(Math.PI);
    const hairGeo = veil(false).rotateY(Math.PI);
    const legGeo = painted([
      [
        sweep(
          [
            [0, 0, 0],
            [0, 0.4, -0.031],
            [0, 0.75, 0.01],
            [0, 1, 0],
          ],
          [0.076, 0.068, 0.057, 0.064, 0.044]
        ),
        0xffffff,
      ],
      [oval(0, 1, 0.039, 0.064, 0.058, 0.134), 0x735239],
    ]);
    const armGeo = sweep(
      [
        [0, -0.135, 0],
        [0, 0.46, 0.014],
        [0, 1, 0],
      ],
      [0.061, 0.093, 0.087, 0.078, 0.068, 0.079, 0.068]
    );
    const shadowGeo = new THREE.PlaneGeometry(0.84, 0.84);
    shadowGeo.rotateX(-Math.PI / 2);

    const breadGeo = mergeSculptedParts([
      sweep(
        [
          [-0.19, 0.975, 0.186],
          [0.004, 1.031, 0.228],
          [0.24, 1.069, 0.176],
        ],
        [0.066, 0.137, 0.153, 0.122, 0.056],
        [0.051, 0.084, 0.11, 0.088, 0.044]
      ),
      sweep(
        [
          [-0.183, 1.39, -0.067],
          [-0.189, 1.368, 0.127],
          [0.023, 1.1, 0.337],
          [0.167, 0.956, 0.254],
          [0.194, 0.943, -0.11],
        ],
        [0.025, 0.033, 0.022]
      ),
      oval(0.039, 1.091, 0.338, 0.047, 0.033, 0.032),
      sweep(
        [
          [0.029, 1.083, 0.342],
          [0.067, 1.033, 0.349],
          [0.032, 0.942, 0.34],
        ],
        [0.023, 0.016, 0.011]
      ),
    ]);
    const jarGeo = amphora();
    const lanternBodyGeo = mergeSculptedParts([
      sweep(
        [
          [0, -0.073, 0],
          [0, -0.012, 0],
        ],
        [0.049, 0.086, 0.089, 0.064],
        undefined,
        14
      ),
      sweep(
        [
          [-0.074, -0.022, 0],
          [-0.08, 0.086, 0],
          [0, 0.15, 0],
          [0.08, 0.086, 0],
          [0.074, -0.022, 0],
        ],
        [0.008, 0.011, 0.008],
        undefined,
        6,
        14
      ),
      oval(0, -0.016, -0.065, 0.042, 0.023, 0.057),
    ]);
    const lanternFlameGeo = sweep(
      [
        [0, 0, 0],
        [0, 0.031, 0],
        [0.013, 0.084, 0.01],
      ],
      [0.012, 0.026, 0.014, 0.002]
    );
    const poolGeo = new THREE.PlaneGeometry(3.8, 3.8);
    poolGeo.rotateX(-Math.PI / 2);
    const stickGeo = sweep(
      [
        [0, 0, 0],
        [0.012, 0.36, 0.013],
        [-0.019, 0.7, 0.011],
        [0, 1, 0],
        [0.024, 1.24, -0.015],
        [-0.015, 1.35, 0.025],
      ],
      [0.014, 0.021, 0.016, 0.019, 0.023, 0.02, 0.032],
      undefined,
      7,
      18
    );
    const rugGeo = rolledMat();
    const dustGeo = new THREE.PlaneGeometry(1, 1);

    this.geometries.push(
      robeGeo,
      shawlGeo,
      headGeo,
      scarfGeo,
      hairGeo,
      legGeo,
      armGeo,
      shadowGeo,
      breadGeo,
      jarGeo,
      lanternBodyGeo,
      lanternFlameGeo,
      poolGeo,
      stickGeo,
      rugGeo,
      dustGeo
    );

    const makeInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      count: number,
      name: string,
      castShadow = false
    ) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.name = name;
      this.marching.push(m);
      m.castShadow = castShadow;
      m.receiveShadow = castShadow;
      this.group.add(m);
      return m;
    };

    this.robeInst = makeInst(robeGeo, robeMat, TOTAL_WALKERS, 'CrowdRobes', true);
    this.shawlInst = makeInst(shawlGeo, robeMat, TOTAL_WALKERS, 'CrowdShawls', false);
    this.headInst = makeInst(headGeo, skinMat, TOTAL_WALKERS, 'CrowdHeads');
    this.scarfInst = makeInst(scarfGeo, clothMat, this.scarfIndices.length, 'CrowdScarves', false);
    this.hairInst = makeInst(hairGeo, clothMat, this.hairIndices.length, 'CrowdHair', false);
    this.leftLegInst = makeInst(legGeo, skinMat, TOTAL_WALKERS, 'CrowdLeftLegs', false);
    this.rightLegInst = makeInst(legGeo, skinMat, TOTAL_WALKERS, 'CrowdRightLegs', false);
    this.leftArmInst = makeInst(armGeo, clothMat, TOTAL_WALKERS, 'CrowdLeftArms');
    this.rightArmInst = makeInst(armGeo, clothMat, TOTAL_WALKERS, 'CrowdRightArms');

    // Contact shadow ellipses under feet (§2.2)
    const shadowMat = new THREE.MeshBasicMaterial({
      color: hexToLinearColor('#161E34'),
      map: textures.softParticle,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.materials.push(shadowMat);
    this.shadowInst = makeInst(shadowGeo, shadowMat, TOTAL_WALKERS, 'CrowdContactShadows', false);
    this.shadowInst.renderOrder = 1;

    // Role props
    this.breadInst = makeInst(breadGeo, breadMat, roleCounts.bread, 'CrowdBreadBundles', false);
    this.jarInst = makeInst(jarGeo, jarMat, roleCounts.jar, 'CrowdWaterJars', false);
    this.lanternBodyInst = makeInst(
      lanternBodyGeo,
      bronzeMat,
      roleCounts.lantern,
      'CrowdLanternBodies',
      false
    );

    this.lanternFlameMat = new THREE.MeshBasicMaterial({
      color: hexToLinearColor('#FFCF6E').multiplyScalar(4.0),
      toneMapped: false,
    });
    this.materials.push(this.lanternFlameMat);
    this.lanternFlameInst = makeInst(
      lanternFlameGeo,
      this.lanternFlameMat,
      roleCounts.lantern,
      'CrowdLanternFlames',
      false
    );
    this.lanternFlameInst.renderOrder = 4;

    this.lanternPoolMat = new THREE.MeshBasicMaterial({
      color: hexToLinearColor('#FFAE48').multiplyScalar(0.32),
      map: textures.softParticle,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      toneMapped: false,
    });
    this.materials.push(this.lanternPoolMat);
    this.lanternPoolInst = makeInst(
      poolGeo,
      this.lanternPoolMat,
      roleCounts.lantern,
      'CrowdLanternPools',
      false
    );
    this.lanternPoolInst.renderOrder = 2;

    this.stickInst = makeInst(stickGeo, propWoodMat, roleCounts.elder, 'CrowdElderSticks', false);
    this.rugInst = makeInst(rugGeo, clothMat, roleCounts.weaver, 'CrowdWeaverRugs', false);

    // Dry yabbashah footstep dust puffs (§5.1)
    this.dustMat = new THREE.MeshBasicMaterial({
      color: hexToLinearColor('#CEAD79'),
      map: textures.softParticle,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.materials.push(this.dustMat);
    this.dustInst = makeInst(dustGeo, this.dustMat, DUST_POOL, 'CrowdDryDustPuffs', false);
    this.dustInst.renderOrder = 5;

    for (let i = 0; i < DUST_POOL; i++) {
      this.dustPuffs.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 0.55,
        size: 0.25,
      });
    }

    // Two serene seated family vignettes beyond the eastern bluff at (±11, 7.5, -215) (§1.3)
    this.live = new ActorBatches(this.group, textures);
    this.medium=simplifiedWalkers(this.live,true);
    this.distant=simplifiedWalkers(this.live,false);
    this.camp = new ActorBatches(this.group, textures);
    this.wrist = this.live.batch(
      'Rolled cuffs',
      sweep(
        [
          [0, -0.115, 0],
          [0, 0.38, 0.007],
          [0, 1, 0],
        ],
        [0.051, 0.058, 0.047, 0.031]
      ),
      416,
      'skin'
    );
    this.palm = this.live.batch(
      'Carriers grips',
      new THREE.SphereGeometry(1,5,3).scale(.05,.061,.041).rotateX(-.32),
      416,
      'skin'
    );
    this.animateCamp = makeCamp(this.camp, this.live);
    this.animateFlock = makeFlock(this.live);
    seated(this.camp);
    this.camp.flush();
  }

  update(state: SimulationState, camera: THREE.PerspectiveCamera): void {
    const visible = state.phase !== 'hub';
    this.group.visible = visible;
    if (!visible) return;

    this.fireUniforms.uPillarFoot.value.copy(state.pillar.foot);
    this.fireUniforms.uFireWashStrength.value = (1.0 - state.dawn * 0.72) * (1.0 - state.pillar.dissolve);

    const t = state.t;
    const dt = state.dt;
    const isWalking = state.walkActive && state.walkTime > 0;
    const wTime = state.walkActive ? state.walkTime : 0;
    this.view.setFromProjectionMatrix(this.tmpMat.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    this.live.reset();
    for(const m of this.marching) m.count=0;
    const campVisible=camera.position.z>-70;
    for(const m of this.camp.meshes) m.visible=m.name.startsWith('Bluff')||m.name==='Listening faces'
      ? camera.position.z < -95 : campVisible;
    if(campVisible) this.animateCamp(state, camera);
    let minActiveRowS=this.animateFlock(state,wTime,this.view);
    const dawnDim = lerp(1.0, 0.25, state.dawn) * (1.0 - smoothstep(4.0, 14.0, state.closeTime));
    this.lanternPoolMat.opacity = 0.72 * dawnDim;
    const flamePulse = state.reducedMotion ? 1.0 : 0.94 + 0.06 * Math.sin(t * 9.3);
    this.lanternFlameMat.color
      .copy(this.wickColor)
      .multiplyScalar(lerp(4.0, 1.4, state.dawn) * flamePulse);

    const visibleWalkers=this.visibleWalkers;
    visibleWalkers.length=0;

    // 1. Update all 208 walking Hebrews
    for (const w of this.marchOrder) {
      const side=w.file<4?-1:1;
      const elapsed=Math.max(0,wTime-w.start);
      // Integrate a +/-6% pace oscillation. The family always regroups.
      let sRaw=w.homeS+1.62*(elapsed+4*w.pace*Math.sin(elapsed*.25));
      for(const leader of w.ahead)
        if(Math.abs(leader.homeX-w.homeX)<.76) sRaw=Math.min(sRaw,leader.stationS-.83);
      w.stationS=sRaw;
      minActiveRowS=Math.min(minActiveRowS,sRaw);
      const shelfWeight=side<0?1-smoothstep(2,6,Math.abs(sRaw+5)):0;
      let x=w.homeX+routeX(sRaw);

      // Subtle lateral drift suppressed near Moses' shelf
      if (shelfWeight < 0.99 && !state.reducedMotion) {
        x += Math.sin(t * w.driftFreq + w.driftPhase) * w.driftAmp * (1.0 - shelfWeight);
      }

      // Eastern shore fan-out (§1.3)
      if (sRaw > 180.0) {
        x += Math.sign(x) * 7.6 * smoothstep(180.0, 199.0, sRaw);
      }

      // Gently yield laterally <= 0.42m if player walks close (never pushes camera!)
      const z = -sRaw;
      const dxPlayer = x - state.playerPos.x;
      const dzPlayer = z - state.playerPos.z;
      const distPlayer = Math.hypot(dxPlayer, dzPlayer);
      let targetYield = 0;
      let targetSlow = 0;
      if (distPlayer < 2.25) {
        const pushSign = Math.abs(dxPlayer) > 0.08 ? Math.sign(dxPlayer) : Math.sign(x);
        const prox = 1.0 - smoothstep(0.6, 2.25, distPlayer);
        targetYield = pushSign * 0.42 * prox;
        targetSlow = 0.35 * prox;
      }
      const recoverRate = Math.min(1, dt * (targetYield !== 0 ? 5.0 : 0.85)); // recover over ~4s
      w.yieldOffsetX = lerp(w.yieldOffsetX, targetYield, recoverRate);
      w.yieldSlow = lerp(w.yieldSlow, targetSlow, recoverRate);
      x += w.yieldOffsetX;

      const inner=1.98+side*routeX(sRaw);
      const outer=6.84+7.6*smoothstep(180,199,sRaw);
      const low=lerp(inner,5.29,shelfWeight), high=outer+.12+1.8*shelfWeight;
      w.minX=side<0?-high:low;
      w.maxX=side<0?-low:high;
      w.worldX=side*lerp(clamp(side*x,inner,outer),5.38+3.18*clamp((side*x-2)/4.84,0,1),shelfWeight);
      w.worldZ = z;
      w.distance=Math.hypot(x-camera.position.x,z-camera.position.z);
    }
    // Resolve near neighbours in station order, sliding sideways around loads.
    for(let pass=0;pass<5;pass++) for(const w of this.marchOrder) {
      for(const other of w.ahead) {
        const dz=Math.abs(w.worldZ-other.worldZ);
        if(dz>=.88) continue;
        const left=w.homeX<other.homeX?w:other, right=left===w?other:w;
        const need=(.82*(1-smoothstep(.25,.88,dz))-(right.worldX-left.worldX))*(1-smoothstep(.65,.88,dz));
        if(need<=0) continue;
        const shift=Math.min(left.worldX-left.minX,Math.max(.5*need,need-right.maxX+right.worldX));
        left.worldX-=shift;
        right.worldX=Math.min(right.maxX,right.worldX+need-shift);
      }
    }
    for(const w of this.walkers) {
      const s=w.stationS;
      w.worldY=ground(w.worldX,s);
      if(s<249 && (w.role==='lantern'||inView(this.view,w.worldX,w.worldY,w.worldZ))) visibleWalkers.push(w);
    }
    visibleWalkers.sort(byDistance);
    let nearCount=0,midCount=0;
    for(const w of visibleWalkers) {
      beginRig();
      const {worldX:x,worldY:y,worldZ:z,stationS:sRaw}=w;
      const draw=inView(this.view,x,y,z);
      w.lod=draw && w.distance<(w.lod===0?6.9:6) && nearCount<18 ? 0 :
        draw && w.distance<(w.lod===1?20.7:18) && midCount<55 ? 1 : 2;
      const hideBeyond=1-smoothstep(243,249,sRaw);
      const activeMove = isWalking && wTime > w.start;
      const stridePhase = ((sRaw-w.homeS)/w.stride)*TAU+w.driftPhase;
      const bobY = activeMove ? Math.abs(Math.sin(stridePhase)) * 0.026 : 0;
      const breath = state.reducedMotion ? 0 : Math.sin(t * 1.45 + w.breathePhase) * 0.015;
      const leanX = (w.role === 'elder' ? 0.14 : activeMove ? 0.055 : 0.0) + breath * 0.5;
      const leanZ = w.role === 'jar' ? (w.file < 4 ? 0.1 : -0.1) : 0; // 6° counter-lean for jar
      const bodyYaw = activeMove ? -Math.sin(stridePhase) * 0.08 : w.lookBias * 0.28;

      const sY = w.heightScale * hideBeyond;
      const sXZ = w.widthScale * hideBeyond;

      this.tmpPos.set(x, y + bobY, z);
      this.tmpEuler.set(-leanX, bodyYaw, leanZ);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(sXZ, sY, sXZ);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

      // Head with subtle independent glance
      const family = w.isGuardian || w.role === 'child';
      const headYaw = family
        ? -w.lookBias * 1.65
        : activeMove
          ? Math.sin(t * 0.4 + w.driftPhase) * 0.22
          : w.lookBias * 0.55;
      this.tmpSubMat.copy(
        pose(this.tmpMat, 0, 1.57, 0, w.isGuardian ? -0.29 : w.role === 'child' ? 0.25 : 0, headYaw)
      );

      // Articulated legs swinging from hip pivot
      const legSwing = activeMove ? Math.sin(stridePhase) * (w.role === 'elder' ? 0.24 : 0.34) : 0;
      const side = w.file < 4 ? -1 : 1;
      const swing = state.reducedMotion ? 0 : Math.sin(t * 2.1 + w.driftPhase) * 0.12;
      const lamp = pose(this.tmpMat, -0.298, 1.076, -0.343, swing, 0, swing * 0.4).multiply(
        matrix().makeTranslation(0, -0.15, 0)
      );
      if(w.role==='lantern') {
        const wick=point(0,.001,-.088).applyMatrix4(lamp);
        w.wickX=wick.x; w.wickY=wick.y+.015; w.wickZ=wick.z;
        if(draw) {
          put(this.lanternFlameInst,pose(lamp,0,.001,-.088));
          if(w.distance<20) {
            put(this.lanternBodyInst,lamp);
            this.tmpSubQuat.setFromUnitVectors(up,groundNormal(wick.x,-wick.z,point()));
            put(this.lanternPoolInst,matrix().compose(point(wick.x,ground(wick.x,-wick.z)+.045,wick.z),
              this.tmpSubQuat,point(1,1,1)));
          }
        }
      }
      if(!draw) continue;
      this.tmpSubQuat.setFromUnitVectors(up,groundNormal(x,sRaw,point()));
      put(this.shadowInst,matrix().compose(this.tmpSubPos.set(x,y+.025,z),this.tmpSubQuat,this.tmpSubScale.set(sXZ,1,sXZ)));
      if(w.lod!==0) {
        if(w.lod===1) midCount++;
        (w.lod===1?this.medium:this.distant)(w,this.tmpMat,this.tmpSubMat,legSwing,side);
        continue;
      }
      nearCount++;
      put(this.robeInst,this.tmpMat,w.garmentColor);
      put(this.shawlInst,this.tmpMat,w.shawlColor);
      put(this.headInst,this.tmpSubMat,w.skinColor);
      put(w.hasScarf?this.scarfInst:this.hairInst,this.tmpSubMat,w.scarfColor);
      const world = matrix();
      for (const d of sides) {
        const fx = x + d * 0.095 * sXZ,
          fz = z + d * legSwing * 0.79 * sY;
        const fy =
          ground(fx, -fz) + sY * (0.052 + (activeMove ? 0.084 * Math.max(0, d * Math.cos(stridePhase)) : 0));
        const hip = point(0.095 * d, 0.78, 0).applyMatrix4(this.tmpMat);
        // Build a stable lateral axis through heel strike. Shortest-arc
        // quaternions flip around a vertical leg at the bottom of a stride.
        const axis = point(fx, fy, fz).sub(hip);
        const lateral = point(0, 0, 1).cross(axis).normalize().multiplyScalar(sXZ);
        const forward = point().copy(lateral).cross(axis).normalize().multiplyScalar(sXZ);
        const leg = matrix().makeBasis(lateral, axis, forward).setPosition(hip);
        put(d < 0 ? this.leftLegInst : this.rightLegInst,leg,w.skinColor);
        const shoulder = point(d * 0.209, 1.337, 0);
        const joint = point(d * 0.264, 1.059, -0.039 + d * legSwing * 0.26);
        const hand = point(d * 0.28, 0.817, -0.157 + d * legSwing * 0.48);
        if (w.role === 'jar' && d === side) {
          joint.set(d * 0.399, 1.25, -0.199);
          hand.set(d * 0.377, 1.535, -0.117);
        } else if (w.role === 'lantern' && d < 0) {
          joint.set(-0.298, 1.074, -0.105);
          hand.set(-0.298, 1.076, -0.343);
        } else if (w.role === 'bread') {
          joint.set(d * 0.267, 1.066, -0.046);
          hand.set(d * 0.122, 1.004, -0.23);
        } else if (w.role === 'elder' && d > 0) {
          joint.set(0.294, 1.122, -0.091);
          hand.set(0.294, 1.137, -0.336);
        } else if (w.role === 'weaver') {
          joint.set(d * 0.305, 1.078, -0.078);
          hand.set(d * 0.16, 1.207, -0.177);
        }
        put(d < 0 ? this.leftArmInst : this.rightArmInst, link(this.tmpMat, shoulder, joint),w.shawlColor);
        this.wrist(link(this.tmpMat, joint, hand), w.skinColor.getHex());
        this.palm(pose(this.tmpMat, hand.x, hand.y, hand.z), w.skinColor.getHex());
        if (w.role === 'elder' && d > 0) {
          const tipX = x + 0.31 * sXZ,
            tipZ = z + (-0.39 - 0.78 * legSwing) * sY;
          const tip = point(tipX, ground(tipX, -tipZ), tipZ);
          put(this.stickInst,
            link(world, tip, hand.applyMatrix4(this.tmpMat)).scale(point(sXZ, 1, sXZ))
          );
        }
      }

      // Role silhouette props
      if (w.role === 'bread') {
        put(this.breadInst, this.tmpMat);
      } else if (w.role === 'jar') {
        put(this.jarInst,
          pose(this.tmpMat, side * 0.246, 1.35, 0, 0.056, 0, -side * 0.156, 0.89)
        );
      } else if (w.role === 'weaver') {
        put(this.rugInst, pose(this.tmpMat, 0, 1.294, 0.186, 0, 0, 0.19),w.rugColor);
      }
    }

    // Publish actual minimum station of all active marching rows (§1.3)
    state.lastRowS = minActiveRowS === Infinity ? -45 : minActiveRowS;

    // 2. Update dry yabbashah footstep dust puffs (strictly when dry & walking!)
    this.updateDustPuffs(state, camera, isWalking);
    for (const m of this.marching) {
      m.visible = m.count>0;
      if (m.visible) {
        if(m.instanceColor) m.instanceColor.needsUpdate=true;
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
      }
    }

    // 3. Update state.lanternSlots[0..2] with 1.5m hysteresis & 0.28s crossfade (§2.2)
    this.updateLanternSlots(state);
    this.live.flush();
  }

  private updateDustPuffs(state: SimulationState, camera: THREE.PerspectiveCamera, isWalking: boolean): void {
    const dt = state.dt;
    if (isWalking && !state.reducedMotion) {
      this.dustSpawnAccum += dt * 26.0;
      while (this.dustSpawnAccum >= 1.0) {
        this.dustSpawnAccum -= 1.0;
        const w = this.walkers[(this.dustCursor * 17 + Math.floor(state.t * 31)) % TOTAL_WALKERS];
        if (
          w.stationS > 0 &&
          w.stationS < 180 &&
          dryAt(
            w.worldX,
            w.stationS,
            state.partingTime,
            state.partingLatched,
            state.closeTime,
            state.closeActive
          ) > 0.55
        ) {
          const p = this.dustPuffs[this.dustCursor];
          p.active = true;
          p.x = w.worldX + (Math.random() - 0.5) * 0.25;
          p.y = w.worldY + 0.08;
          p.z = w.worldZ + (Math.random() - 0.5) * 0.25;
          p.vx = (Math.random() - 0.5) * 0.16;
          p.vy = 0.24 + Math.random() * 0.16;
          p.vz = state.wind * 0.85; // gentle drift along east wind (+Z)
          p.age = 0;
          p.life = 0.55; // §5.1 exact lifetime
          p.size = 0.22 + Math.random() * 0.18;
          this.dustCursor = (this.dustCursor + 1) % DUST_POOL;
        }
      }
    }

    for (let i = 0; i < DUST_POOL; i++) {
      const p = this.dustPuffs[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const f = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt * (1.0 - f * 0.5);
      p.z += p.vz * dt;
      const sc = p.size * (0.6 + 1.1 * Math.sin(f * Math.PI));
      this.tmpMat.compose(
        this.tmpPos.set(p.x, p.y, p.z),
        camera.quaternion,
        this.tmpScale.set(sc, sc * 0.65, 1)
      );
      put(this.dustInst, this.tmpMat);
    }
    if (this.dustInst.count > 0) {
      this.dustInst.instanceMatrix.needsUpdate = true;
    }
  }

  private updateLanternSlots(state: SimulationState): void {
    const dt = state.dt;
    const fadeRate = dt / 0.28; // exact 0.28s crossfade (§2.2)

    // Compute distance from playerPos to every visible lantern bearer
    const usedIds = this.candidates.fill(0);
    for (const st of this.slotTrackers) {
      if (st.walkerId >= 0) usedIds[st.walkerId]=1;
      if (st.pendingWalkerId >= 0) usedIds[st.pendingWalkerId]=1;
    }

    // Target candela per act (§2.2)
    const closeFade = state.closeActive ? 1.0 - smoothstep(0.0, 14.0, state.closeTime) : 1.0;

    for (let s = 0; s < 3; s++) {
      const tracker = this.slotTrackers[s];
      const currentW = tracker.walkerId >= 0 ? this.walkers[tracker.walkerId] : null;
      const curDist =
        currentW && currentW.stationS <= 244
          ? Math.hypot(currentW.wickX - state.playerPos.x, currentW.wickZ - state.playerPos.z)
          : Infinity;

      // Pick closest unassigned lantern
      let best:WalkerSpec|undefined, bestDist=Infinity;
      for(const id of this.lanternWalkerIds) {
        const w=this.walkers[id];
        if(w.stationS>244||usedIds[id]) continue;
        const dist=Math.hypot(w.wickX-state.playerPos.x,w.wickZ-state.playerPos.z);
        if(dist<bestDist) { best=w; bestDist=dist; }
      }
      if (tracker.walkerId < 0 && best) {
        tracker.walkerId = best.id;
        usedIds[best.id]=1;
      } else if (
        tracker.pendingWalkerId < 0 &&
        best &&
        best.id !== tracker.walkerId &&
        bestDist + 1.5 < curDist // 1.5m hysteresis (§2.2)
      ) {
        tracker.pendingWalkerId = best.id;
        usedIds[best.id]=1;
      }

      if (tracker.pendingWalkerId >= 0) {
        // Crossfade old slot down over 0.28s before swapping to newcomer
        tracker.fade = Math.max(0, tracker.fade - fadeRate);
        if (tracker.fade <= 0.001) {
          usedIds[tracker.walkerId]=0;
          tracker.walkerId = tracker.pendingWalkerId;
          usedIds[tracker.walkerId]=1;
          tracker.pendingWalkerId = -1;
        }
      } else if (tracker.walkerId >= 0) {
        tracker.fade = Math.min(1, tracker.fade + fadeRate);
      }

      const activeW = tracker.walkerId >= 0 ? this.walkers[tracker.walkerId] : null;
      const outSlot = state.lanternSlots[s];
      if (activeW && activeW.stationS <= 244) {
        // Position lantern light 0.10m above wick (§2.2)
        outSlot.position.set(activeW.wickX, activeW.wickY + 0.1, activeW.wickZ);
        outSlot.intensity = lerp(s===2?3.1:3.8,.9,state.dawn) * tracker.fade * closeFade;
        outSlot.active = outSlot.intensity > 0.01;
      } else {
        outSlot.intensity = 0;
        outSlot.active = false;
      }
    }
  }

  dispose(): void {
    this.live.dispose();
    this.camp.dispose();
    for (const m of this.marching) m.dispose();
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
  }
}
