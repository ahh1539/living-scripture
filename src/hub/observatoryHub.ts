import * as THREE from 'three';
import { DEG2RAD, lerp, sat, smoothstep, TAU } from '../core/math.ts';
import { buildOrganicLoft, buildPleatedLathe, mergeSculptedParts } from '../core/sculptUtils.ts';
import type { PaintTextures } from '../core/types.ts';
import { applyOilMaterial } from '../world/oilMaterials.ts';

export type HubChapterIndex = 0 | 1 | 2;
export interface DissolveProgress {
  active: boolean;
  progress: number;
  irisOpacity: number;
  switchReady: boolean;
  done: boolean;
}

type Point = [number, number, number];
type Node = [number, number];
const vec = ([x, y, z]: Point) => new THREE.Vector3(x, y, z);
const bell = (t: number) => Math.max(0, Math.sin(Math.PI * t));
const gold = 0xffcf68, ivory = 0xfff4cc, foam = 0xbefff0;

// A filbert stroke is a solid with separate width and depth. The section's
// broad axis stays in the picture plane as the spine changes direction.
function stroke(points: Point[], width: number, depth = width * .65, taper = .95) {
  return buildOrganicLoft(points.map(vec), t => {
    const load = 1 - taper + taper * Math.pow(bell(t), .55);
    return { a: width * load, b: depth * load, cheek: .065, square: -.045 };
  }, { upHint: new THREE.Vector3(0, 0, 1), rows: points.length * 4, sides: 9 });
}

// Merge each load of pigment once per moving part; leave the shared atlas
// owned by the world. The warm emission is confined to the actual gold leaf.
class Miniature {
  private readonly batches = new Map<number, THREE.BufferGeometry[]>();
  add(color: number, part: THREE.BufferGeometry) {
    const parts = this.batches.get(color) ?? [];
    parts.push(part);
    this.batches.set(color, parts);
  }
  paint(color: number, points: Point[], width: number, depth?: number, taper?: number) {
    this.add(color, stroke(points, width, depth, taper));
  }
  dab(color: number, [x, y, z]: Point, rx: number, ry: number, rz: number, angle = 0) {
    this.add(color, new THREE.SphereGeometry(1, 12, 8).scale(rx, ry, rz).rotateZ(angle).translate(x, y, z));
  }
  mount(parent: THREE.Group, atlas: THREE.Texture, materials: THREE.MeshStandardMaterial[]) {
    for (const [color, parts] of this.batches) {
      const leaf = color === gold || color === ivory;
      const m = new THREE.MeshStandardMaterial({
        color, roughness: .88, emissive: color, emissiveIntensity: leaf ? .9 : .16,
        side: THREE.DoubleSide,
      });
      applyOilMaterial(m, atlas, {
        repeats: new THREE.Vector2(.52, .95), amount: .94, heightM: .0011, outlineStrength: .23,
      });
      Object.assign(m.userData, { paintClass: 'fine', paintRelief: .7, bloomWeight: leaf ? .16 : 0 });
      parent.add(new THREE.Mesh(mergeSculptedParts(parts), m));
      materials.push(m);
      for (const part of parts) part.dispose();
    }
  }
}

// Build the wave face between two independently carved edges. The long
// outer slope folds over a much shorter concave lip. Broken relief follows
// the changing section all the way round the undercut.
function breaker(p: Miniature, side: number) {
  const right = side > 0;
  const edge = (pts: Node[]) => new THREE.CatmullRomCurve3(pts.map(([x, y]) =>
    new THREE.Vector3(x * side, y, 0)));
  const back = edge(right
    ? [[1.04,-.49],[.93,-.04],[.77,.37],[.56,.56],[.32,.56],[.18,.41],[.26,.23]]
    : [[1.03,-.52],[.93,.05],[.79,.41],[.59,.63],[.36,.68],[.19,.54],[.26,.38]]);
  const hollow = edge(right
    ? [[.19,-.5],[.32,-.31],[.53,-.09],[.56,.15],[.43,.3],[.31,.29],[.26,.23]]
    : [[.14,-.49],[.34,-.29],[.52,.01],[.5,.3],[.4,.41],[.32,.42],[.26,.38]]);
  const at = (t: number, v: number, relief = 0): Point => {
    const a = back.getPoint(t).lerp(hollow.getPoint(t), v);
    const crest = smoothstep(.38, .74, t);
    const ripple = Math.sin(t * 28 + v * 7 + side);
    return [a.x + .009 * ripple, a.y + .012 * Math.sin(17 * t + v * 5),
      -.065 + .14 * crest + .072 * bell(v) + .012 * ripple + relief];
  };
  const face = new THREE.PlaneGeometry(1, 1, 56, 18);
  const pos = face.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...at((i % 57) / 56, Math.floor(i / 57) / 18));
  face.computeVertexNormals();
  p.add(0x103d80, face);
  const palette = [0x2058a2, 0x147d94, 0x0d4168, 0x31bca9, 0x277eb1, 0x0b325f];
  for (let j = 0; j < 16; j++) {
    const v = (j + .5) / 16;
    for (let k = 0; k < 3; k++) {
      const start = k * .303 + .048 * Math.sin(j * 9 + k * 11 + side);
      const path = Array.from({ length: 7 }, (_, i) =>
        at(sat(start + i * .063), v + .024 * Math.sin(i + j), .012));
      p.paint(k === 2 && j % 2 ? 0x58dbc2 : palette[(j + k * 2) % 6], path, .018 + .01 * bell(v), .015);
    }
  }
  for (let j = 0; j < 22; j++) {
    const t = .45 + j * .024;
    const [x,y,z] = at(t, .04, .044);
    const w = .024 + .021 * Math.sin(j * 4.3) ** 2;
    p.paint(j % 3 ? foam : 0x60d8c9, [[x + side*w,y-.04,z],[x,y+w,z+.015],
      [x-side*w,y+w*.8,z+.03],[x-side*w*1.3,y-w*.68,z+.05]], w*.58);
    const r = .005 + .009 * Math.cos(j * 3.6) ** 2;
    p.dab(foam, [x - side * .092 * Math.sin(j * 7), y + .06 + .09 * Math.sin(j * 2) ** 2,z], r,r*1.5,r,side*.54);
  }
  // A second, shorter breaker spills across the foot of the tall one.
  for (let j = 0; j < 8; j++) {
    const y = -.404 + j*.028, x = side*(.64 + .105*Math.sin(j*.35+side));
    p.paint([0x0b325f,0x2058a2,0x147d94,0x31bca9,0x277eb1,0x1c999c,0x58dbc2,foam][j],
      [[side*1.039,y-.025,.082],[x,y+.083,.095],[x-side*.12,y+.046,.119],
        [side*.39,y-.073,.134],[side*.16,y-.052,.086]], .042-j*.004);
    const q = x-side*.15;
    p.dab(foam,[q,y+.105,.142],.009,.014,.009,-.55*side);
  }
  for (let j = 0; j < 5; j++) {
    const y = -.5 + j*.034;
    p.paint([0x1b6399,0x1c999c,foam,0x2583ac,0x58dbc2][j],
      [[side*1.08,y+.04,.03],[side*.77,y-.06,.07],[side*.51,y,.09],[side*.18,y-.02,.075]], .035);
  }
}

function parting(p: Miniature) {
  // A continuous plane with converging furrows and interrupted raking light.
  const ground = (t: number, v: number, lift = 0): Point => [
    .033*Math.sin(7*t) + v*(.045+.38*t**1.6), -.075-.57*t+.009*Math.sin(v*3+9*t),
    -.19+.235*t+lift,
  ];
  const sand = new THREE.PlaneGeometry(1,1,16,32);
  const vertices = sand.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) vertices.setXYZ(i,...ground(Math.floor(i/17)/32,(i%17)/8-1));
  sand.computeVertexNormals();
  p.add(0xcd873b,sand);
  for (let j = 0; j < 17; j++) {
    const v = (j-8)/8;
    p.paint([0xc77d32,0xf4ba51,0xda963f,0xffdc88][j%4],
      Array.from({length: 10},(_,i)=>ground(i/9,v,.005)),.007+.007*bell(j/16),.006);
  }
  for (let j = 0; j < 38; j++) {
    const t = .08 + .92*j/38, v = Math.sin(j*11)*.76;
    p.paint(j%3 ? 0xffdc88 : 0x9e552b,[ground(t,v-.21,.019),ground(t+.005,v+.24,.019)],.003+t*.005);
  }
  breaker(p, -1);
  breaker(p, 1);
  for (let i = 0; i < 5; i++) {
    const y = -.62 + i*.032;
    p.paint([0x35274a,0x884636,0xbd6b3b,0x814330,0xf8bb62][i],
      [[-.63,y-.035,.13],[-.36,y,.16],[-.12,y+.008,.16],[-.047,y-.01,.13]], .029, .068);
  }
  p.add(0x9c3830, buildPleatedLathe(t => ({
    r: .044 + .047*t*t, y: -.216 - .26*t, foldAmp: .012, leanZ: .014*t,
  }), { foldCount: 7 }).translate(-.225,0,.193));
  p.paint(0xffbd65,[[-.27,-.45,.22],[-.246,-.277,.25],[-.21,-.21,.22],[-.117,-.235,.21],[-.036,-.174,.2]],.032);
  p.paint(0xf6e0ae,[[-.2,-.216,.21],[-.278,-.235,.21],[-.32,-.256,.212],[-.356,-.202,.21]],.029);
  p.dab(0xb26038,[-.21,-.171,.21],.041,.054,.039);
  p.paint(0xf6e0ae,[[-.245,-.218,.23],[-.242,-.153,.233],[-.21,-.127,.22],[-.174,-.151,.22]],.027);
  p.paint(ivory,[[-.21,-.18,.25],[-.179,-.203,.25],[-.177,-.248,.237]],.021);
  p.paint(0xc38445,[[-.351,-.48,.246],[-.354,-.295,.244],[-.371,-.108,.24],[-.354,-.048,.24],[-.321,-.063,.24]],.011,.011,.18);
}

function ark(p: Miniature) {
  p.paint(0x264d92,[[-.86,-.15,-.17],[-.57,-.09,-.19],[.21,-.21,-.17],[.84,-.07,-.18]],.127);
  // Cambered cabin and two roof planes sit behind the raised gunwale.
  for (let i = 0; i < 5; i++) {
    const y = -.052 + .042*i;
    p.paint(i%2 ? 0xb36834 : 0x80472d,[[-.45,y,0],[0,y+.018,.05],[.42,y,.015]],.027,.087,.12);
  }
  for (const s of [-1,1]) {
    p.paint(0x48283a,[[s*.53,.105,.078],[-.048,.243,.04]],.055,.133,.23);
    p.paint(0xd49751,[[s*.54,.119,.186],[-.05,.245,.177]],.019,.022,.2);
  }
  p.dab(0x402338,[.045,.052,.142],.164,.074,.02);
  for (let i = 0; i < 3; i++) {
    const x = -.04+i*.085;
    p.paint(gold,[[x,.01,.16],[x,.096,.16]],.035,.009,.16);
  }
  const hull = (u: number, t: number): Point => [
    u * (.723 - .27*t), -.073 - .285*t + (.16-.09*t)*u*u,
    .168*(1-u*u) + .024*bell(t),
  ];
  for (let j = 0; j <= 6; j++) {
    const row = Array.from({length: 9}, (_, i) => hull(i/4-1,j/6));
    p.paint([0xe5a559,0x733926,0xa24f2b,0x633136,0x944727,0x673133,0x39223a][j],row,.034,.096,.18);
  }
  for (let j = -3; j <= 3; j++) {
    const rib = [0,.45,1].map((t): Point => {
      const [x,y,z] = hull(j*.247,t);
      return [x,y,z+.101];
    });
    p.paint(0xc47b42,rib,.014,.016,.26);
  }
  for (let i = 0; i < 6; i++) {
    const y = -.46 + .035*i;
    p.paint([0x234983,0x1959a6,0x1d88af,0x2667bb,0x5edbcc,foam][i],
      [[-.88,y+.033,.26],[-.63,y+.103,.292],[-.32,y-.03,.32],[.31,y+.024,.306],[.67,y+.12,.235],[.84,y+.085,.22]],.043-i*.004);
  }
  for (let j = 0; j < 3; j++) {
    const x = (j-1)*.37, y = j===1 ? -.61 : -.533;
    p.paint(j===1 ? gold : 0xe5a559,[[x-.168,y,.18],[x,y+.028,.19],[x+.166,y+.01,.2]],.026);
  }
}

function shelter(p: Miniature) {
  p.paint(0x263963,[[-.68,-.551,.04],[-.08,-.536,.095],[.63,-.55,.065]],.088,.14);
  p.dab(0xaf512b,[0,-.345,-.134],.368,.22,.05);
  p.dab(0xf59b42,[-.013,-.393,-.07],.225,.16,.046);
  p.dab(gold,[.016,-.451,-.018],.124,.095,.037);
  for (const s of [-1,1]) {
    for (let i = 0; i < 5; i++) {
      const y = -.492 + .072*i;
      for (let k = 0; k < 2; k++) {
        const x = s*(.306+.13*k+.021*Math.sin(i*4+s));
        p.paint([0x425986,0x243460,0x66749a][(i+k)%3],[[x-.072,y,.011],[x+.066,y+.01,.015]],.042,.082,.24);
      }
    }
    p.paint(0x573838,[[s*.252,-.531,.115],[s*.246,-.34,.117],[s*.27,-.114,.122]],.046,.052,.13);
    p.paint(0xf0aa59,[[s*.219,-.514,.151],[s*.209,-.329,.143],[s*.24,-.132,.156]],.011,.015,.36);
    for (let i = 0; i < 4; i++) {
      const z = -.12+i*.082, y = .069-i*.029;
      p.paint([0x527db2,0x253f73,0x172752,0x92533a][i],
        [[-.064,y,z],[s*.305,y-.114,z+.014],[s*.595,y-.235,z]],.042,.072,.21);
    }
    p.paint(0xe7aa63,[[-.065,-.008,.2],[s*.306,-.129,.21],[s*.603,-.251,.196]],.014);
  }
  // A cradle silhouetted against the lit recess.
  p.paint(0x67342c,[[-.139,-.399,.084],[0,-.459,.118],[.143,-.397,.092]],.037);
  for (const s of [-1,1]) p.paint(0x80472d,[[s*.089,-.532,.106],[-s*.071,-.436,.113]],.014);
  for (let i = 0; i < 8; i++) {
    const a = i*TAU/8, length = [.334,.191,.31,.17,.432,.204,.29,.173][i];
    const ray = (t: number, d: number): Point =>
      [Math.sin(a)*length*t+d, .48+Math.cos(a)*length*t, .19+.016*t];
    p.add(i%2 ? gold : ivory, buildOrganicLoft([ray(0,0),ray(.45,.008),ray(1,0)].map(vec),
      t => ({ a: (i%2 ? .018 : .03)*(1-t)**1.45, b: .015*(1-t) }),
      { upHint: new THREE.Vector3(0,0,1), sides: 8, rows: 12 }));
  }
  for (let i = 0; i < 53; i++) {
    const t = (i+.5)/53, x = .19*t*Math.sin(i*71)*Math.cos(i*3);
    p.dab(i%4 ? gold : ivory,[x,.39-.777*t,.225],.0045,.009,.004,.09);
  }
  for (const [x,y,w] of [[-.282,-.542,.12],[.01,-.582,.176],[.31,-.533,.084]]) {
    p.dab(0xd48437,[x,y,.225],w,.032,.025);
    p.dab(gold,[x,y+.006,.252],w*.69,.013,.009);
  }
}

const vertex = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;

const vault = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D brush;
  uniform sampler2D curl;
  uniform vec3 night, cobalt;
  uniform float time, aspect, dim;
  float hash(vec2 p) {
    vec3 a = fract(p.xyx * vec3(.1031,.103,.0973));
    a += dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  // Offset short knife marks in bent rows. Each row carries its own
  // dragged tail, loaded leading edge and fine split in the bristles.
  float dabs(vec2 p) {
    vec2 q = p*vec2(16.,116.);
    q.x += hash(vec2(floor(q.y),3.)) + time*.021;
    float n = hash(floor(q));
    vec2 a = fract(q)-.5;
    a.y += (.6+n)*a.x*a.x-.07;
    float d = length(a*vec2(2.1,3.+n));
    return (1.-smoothstep(.58,1.,d))*n*(.72+.28*sin(a.y*31.));
  }
  void main() {
    vec2 p = (vUv-.5)*vec2(aspect,1.);
    float y = vUv.y;
    vec2 flow = p + vec2(.007*time, .053*sin(7.*p.x+3.*p.y)+.027*cos(12.*p.x-5.*p.y+.08*time));
    flow.y += .022*texture2D(curl,flow*.74).r;
    vec4 oil = texture2D(brush,flow*vec2(1.1,2.8));
    float load = dabs(flow) + .58*dabs(flow*1.47+.311);
    float bank = .5+.5*sin(flow.y*18.+2.*sin(5.*p.x)+oil.r*.8);
    float interval = smoothstep(.28,.46,y)*(1.-smoothstep(.68,.84,y));
    float quiet = max(interval,smoothstep(.23,.56,abs(p.x))*.75);
    vec3 c = mix(night,cobalt,quiet*(.31+.42*bank+.19*oil.r));
    c += vec3(.024,.068,.145)*load*quiet*(.19+.81*bank)*(.55+.6*oil.b);
    vec2 cells = p*vec2(27.,23.);
    float star = hash(floor(cells));
    vec2 st = fract(cells)-.5;
    st += .74*(vec2(hash(floor(cells)+8.),hash(floor(cells)+17.))-.5);
    float spark = exp(-dot(st,st)*1000.)*smoothstep(.79,.99,star);
    c += mix(vec3(.38,.61,1.),vec3(1.,.71,.35),star)*spark*(.055+.55*quiet);
    vec2 water = vec2(p.x, y+.003*sin(39.*p.x+time*.4));
    float shard = dabs(water*vec2(1.9,2.1));
    float reflection = smoothstep(.77,.96,shard)*smoothstep(.04,.26,abs(p.x))*(1.-smoothstep(.0,.16,y));
    c += vec3(.51,.31,.112)*reflection + vec3(.015,.033,.08)*shard*(1.-smoothstep(.0,.12,y));
    gl_FragColor = vec4(c*dim,1.);
  }`;

const pin = /* glsl */`
  varying vec2 vUv;
  uniform float gain, flare;
  void main() {
    vec2 p = abs(vUv*2.-1.);
    float r = length(p);
    float star = exp(-72.*r*r)*2.7 + .82*exp(-min(p.x,p.y)*43.-r*3.);
    float haze = exp(-r*5.)*.22;
    gl_FragColor = vec4((vec3(1.,.83,.52)*star*flare+vec3(1.,.52,.15)*haze)*gain,1.-smoothstep(.75,1.,r));
  }`;

const leaf = /* glsl */`
  varying vec2 vUv;
  uniform float gain, seed, arc, draw;
  void main() {
    float t = vUv.x;
    float q = t*mix(17.,174.,arc)+seed;
    float cut = sin(q)+.51*cos(q*2.71);
    float bristle = smoothstep(-1.02,-.71,cut);
    float taper = mix(1.,.54+.41*sin(t*3.14159)+.14*cos(q*.33),arc);
    float edge = abs(vUv.y*2.-1.)/taper;
    float alpha = (1.-smoothstep(.14,.98,edge))*bristle*gain;
    alpha *= 1.-smoothstep(draw-.045,draw+.005,t);
    gl_FragColor = vec4(mix(vec3(.64,.28,.041),vec3(1.,.77,.31),.61+.31*sin(q*.71)),alpha);
  }`;

const nodes: Node[][] = [
  [[0,-.68],[-.82,-.46],[-.94,.04],[-.68,.56],[-.31,.79],[-.1,.56],[-.31,.36],
    [.2,-.74],[.82,-.47],[.94,.014],[.68,.49],[.31,.72],[.1,.49],[.31,.29]],
  [[-.78,-.12],[-.64,.3],[-.28,.62],[.24,.68],[.64,.34],[.78,-.18],[.44,-.58],[-.42,-.58],[.08,.1]],
  [[0,.48],[-.36,.58],[.36,.58],[-.68,.32],[.68,.32],[-.76,-.14],[.76,-.14],[-.46,-.54],[.46,-.54],[-.2,.16],[.2,.16]],
];
const links: Node[][] = [
  [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[7,8],[8,9],[9,10],[10,11],[11,12],[12,13],[5,12]],
  [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[7,0],[2,8],[8,4]],
  [[0,1],[0,2],[1,3],[2,4],[3,5],[4,6],[5,7],[6,8],[0,9],[0,10],[9,7],[10,8]],
];

function gilt(fragmentShader: string, seed = 0, arc = 0) {
  const material = new THREE.ShaderMaterial({
    vertexShader: vertex, fragmentShader, transparent: true, depthWrite: false,
    depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { gain: {value:1}, seed: {value:seed}, flare: {value:1}, arc: {value:arc}, draw: {value:1} },
  });
  Object.assign(material.userData, { paintClass: 'fine', bloomWeight: fragmentShader === pin ? .15 : 0 });
  return material;
}

function constellation(index: number) {
  const root = new THREE.Group();
  const materials: THREE.MeshStandardMaterial[] = [];
  const stars = nodes[index].map(([x,y], i) => {
    const size = !i && index !== 1 ? .32 : index ? .215 : .181;
    const star = new THREE.Mesh(new THREE.PlaneGeometry(size,size),gilt(pin));
    star.position.set(x,y,.035);
    star.renderOrder = 6;
    root.add(star);
    return star;
  });
  const lines = links[index].map(([i,j], n) => {
    const a = stars[i].position, b = stars[j].position;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(a.distanceTo(b)-.111,1),gilt(leaf,n*3.78));
    line.position.copy(a).lerp(b,.5);
    line.rotation.z = Math.atan2(b.y-a.y,b.x-a.x);
    line.renderOrder = 5;
    root.add(line);
    return line;
  });
  return { root, stars, lines, materials, center: new THREE.Vector3(), radius: 1, focus: index ? 0 : 1 };
}

export class ObservatoryHubSystem {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42,1.6,.1,650);
  private readonly rigs = [0,1,2].map(constellation);
  private readonly sky: THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  private external?: THREE.Object3D;
  private readonly arc = new THREE.Mesh(new THREE.BufferGeometry(),gilt(leaf,3.7,1));
  private readonly bird = new THREE.Group();
  private readonly wings = [new THREE.Group(),new THREE.Group()];
  private readonly target = new THREE.Vector2();
  private readonly pointer = new THREE.Vector2();
  private focus: HubChapterIndex = 0;
  private elapsed = 0;
  private entering = false;

  constructor(textures: PaintTextures, skyDomeMesh?: THREE.Object3D) {
    this.camera.position.z = 12;
    this.scene.background = new THREE.Color(0x060d25);
    this.sky = new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShaderMaterial({
      vertexShader: vertex, fragmentShader: vault, depthWrite: false,
      uniforms: {
        brush:{value:textures.brushRelief}, curl:{value:textures.curlData},
        night:{value:new THREE.Color(0x060d25)}, cobalt:{value:new THREE.Color(0x173262)},
        time:{value:0}, aspect:{value:1.6}, dim:{value:1},
      },
    }));
    this.sky.position.z = -18;
    this.sky.renderOrder = -10;
    this.arc.renderOrder = -1;
    this.arc.material.depthTest = true;
    const key = new THREE.DirectionalLight(0xffedce,2.34);
    key.position.set(-4,7,6);
    this.scene.add(this.sky,this.arc,key,new THREE.HemisphereLight(0xc6dfff,0x715686,1.35));
    if (skyDomeMesh) this.attachSkyDome(skyDomeMesh);
    this.rigs.forEach((rig,i) => {
      const art = new Miniature();
      [parting,ark,shelter][i](art);
      art.mount(rig.root,textures.brushRelief,rig.materials);
      this.scene.add(rig.root);
    });
    const dove = new Miniature();
    dove.paint(ivory,[[-.128,-.014,0],[-.015,-.025,.026],[.067,-.004,.034],[.103,.031,.04]],.044);
    dove.dab(ivory,[.093,.026,.038],.035,.032,.031);
    dove.dab(0x1c2c48,[.104,.032,.066],.007,.007,.005);
    dove.paint(gold,[[.117,.024,.05],[.16,.017,.048]],.012);
    dove.mount(this.bird,textures.brushRelief,this.rigs[1].materials);
    this.wings.forEach((wing,i) => {
      const feathers = new Miniature();
      const s = i ? -1 : 1;
      for (let j = 0; j < 6; j++) {
        feathers.paint(j%2 ? 0xd1e9ff : ivory,[[0,0,0],[s*.078,.09-.009*j,0],
          [s*(.152+j*.018),.179-.025*j,.014]],.025,.014);
      }
      feathers.mount(wing,textures.brushRelief,this.rigs[1].materials);
      wing.position.z = i ? .052 : -.012;
      this.bird.add(wing);
    });
    this.bird.position.set(.132,.348,.17);
    this.rigs[1].root.add(this.bird);
    this.resize(1440,900);
    this.update(0,0,false);
  }

  attachSkyDome(sky: THREE.Object3D) {
    this.external?.removeFromParent();
    this.external = sky;
    sky.rotation.y = -16*DEG2RAD;
    this.scene.add(sky);
    this.sky.visible = false;
  }

  resize(width: number,height: number) {
    const h = Math.max(1,height);
    const aspect = this.camera.aspect = Math.max(1,width)/h;
    this.camera.updateProjectionMatrix();
    const field = 2*Math.tan(21*DEG2RAD);
    this.sky.scale.set(30*field*aspect*1.04,30*field*1.04,1);
    this.sky.material.uniforms.aspect.value = aspect;
    const layout = aspect < 1.25
      ? [[.5,.36,1,.145,.22],[.22,.55,-1.15,.083,.14],[.78,.55,-1.15,.083,.14]]
      : [[.5,.443,1,.184,.24],[.195,.485,-1.15,.124,.17],[.805,.485,-1.15,.124,.17]];
    this.rigs.forEach((rig,i) => {
      const [u,v,z,f,cap] = layout[i], span = field*(12-z);
      rig.center.set((u-.5)*span*aspect,(.5-v)*span,z);
      rig.radius = span*Math.min(f,cap*aspect);
      rig.root.position.copy(rig.center);
      rig.root.scale.setScalar(rig.radius);
      for (const line of rig.lines) line.scale.y = 1.84*span/(rig.radius*h);
    });
    // A single raised arch behind the miniatures, drawn in CSS pixels.
    const span = field*15;
    const pt = (i:number, dx:number, dy:number) => {
      const [u,v,z] = layout[i], r = this.rigs[i].radius/(field*(12-z));
      return new THREE.Vector3(((u-.5)*aspect+dx*r)*span,(.5-v+dy*r)*span,-3);
    };
    const curve = new THREE.CatmullRomCurve3(aspect < 1.25 ? [
      pt(1,.13,.53),pt(1,.18,1.12),pt(0,-.78,.18),pt(0,0,.36),pt(0,.78,.18),pt(2,-.18,1.12),pt(2,-.13,.53),
    ] : [
      pt(1,.57,.12),pt(1,1.19,.35),pt(0,-.86,.21),pt(0,0,.36),pt(0,.85,.22),pt(2,-1.22,.3),pt(2,-.56,.18),
    ]);
    const geo = new THREE.PlaneGeometry(1,1,160,1);
    const pos = geo.getAttribute('position');
    for (let i = 0; i <= 160; i++) {
      const t = i/160, center = curve.getPointAt(t), tangent = curve.getTangentAt(t);
      const w = span/h * 1.24 * bell(t)**.3;
      for (const s of [-1,1]) pos.setXYZ(i+(s<0 ? 161 : 0),center.x-s*tangent.y*w,center.y+s*tangent.x*w,-3);
    }
    this.arc.geometry.dispose();
    this.arc.geometry = geo;
  }

  setFocusedChapter(index: HubChapterIndex) { this.focus = index; }
  setPointerNormalized(x:number,y:number) { this.target.set(x,y).clampScalar(-1,1); }
  startEntryDissolve() { this.elapsed = 0; this.entering = true; }
  resetDissolve() { this.elapsed = 0; this.entering = false; }
  getDissolveProgress(): DissolveProgress {
    const e = this.elapsed;
    return {
      active: this.entering, progress: sat(e/2.6), switchReady: e >= 1.8 - 1e-9, done: e >= 2.6,
      irisOpacity: .72*smoothstep(.8,1.75,e)*(1-smoothstep(1.8,2.6,e)),
    };
  }

  update(time:number,dt:number,reducedMotion:boolean) {
    const t = reducedMotion ? 0 : time;
    const step = Math.min(.1,Math.max(0,dt));
    if (this.entering) {
      this.elapsed += step;
      if (this.elapsed >= 2.6 - 1e-9) this.elapsed = 2.6;
      this.entering = this.elapsed < 2.6;
    }
    const expand = smoothstep(.8,1.8,this.elapsed);
    const preview = 1-smoothstep(0,.8,this.elapsed);
    this.sky.material.uniforms.time.value = t;
    this.sky.material.uniforms.dim.value = 1-.48*smoothstep(.3,1.8,this.elapsed);
    this.arc.material.uniforms.gain.value = .56*preview;
    if (reducedMotion) this.pointer.set(0,0);
    else this.pointer.lerp(this.target,1-Math.exp(-step/.4));
    const yaw = this.pointer.x*.6*DEG2RAD, pitch = this.pointer.y*.3*DEG2RAD;
    this.camera.position.set(12*Math.sin(yaw),12*Math.sin(pitch),12*Math.cos(yaw)*Math.cos(pitch));
    this.camera.lookAt(0,0,0);
    this.wings[0].rotation.z = .21*Math.sin(t*2.4);
    this.wings[1].rotation.z = -this.wings[0].rotation.z;
    this.bird.position.y = .348+.027*Math.sin(t*.9);
    this.rigs.forEach((rig,i) => {
      rig.focus = lerp(rig.focus,i===this.focus ? 1 : 0,Math.min(1,step*4.3));
      const breath = reducedMotion ? 1 : 1+(i ? .013 : .022)*Math.sin(TAU*t/(7+2*i)+1.4*i);
      const fade = i ? preview : 1-smoothstep(1.5,2.1,this.elapsed);
      rig.root.visible = fade > 0;
      rig.root.scale.setScalar(rig.radius*breath*(i ? 1 : 1+3.8*expand));
      rig.root.position.copy(rig.center);
      rig.root.position.z += i ? -1.8*(1-preview) : 3.6*expand;
      if (i) rig.root.position.y -= .65*(1-preview);
      for (const m of rig.materials) {
        const fading = fade < 1;
        if (m.transparent !== fading) {
          m.transparent = fading;
          m.needsUpdate = true;
        }
        m.opacity = fade;
        m.color.setScalar(.87+.23*rig.focus).multiply(m.emissive);
      }
      rig.stars.forEach(({material},j) => {
        const wick = !i && !j;
        material.uniforms.gain.value = fade*(.67+.48*rig.focus+.035*Math.sin(t*.83+j));
        material.uniforms.flare.value = wick ? 1.65+expand*8 : 1;
      });
      for (const {material} of rig.lines) {
        material.uniforms.gain.value = fade*(.57+.36*rig.focus);
        material.uniforms.draw.value = .72+.28*rig.focus;
      }
    });
  }

  dispose() {
    this.external?.removeFromParent();
    this.scene.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
    });
  }
}
