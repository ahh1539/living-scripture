import * as THREE from 'three';
import { DEG2RAD, lerp, smoothstep, TAU } from '../core/math.ts';
import { buildOrganicLoft, buildPleatedLathe, mergeSculptedParts } from '../core/sculptUtils.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { ground, type SimulationState } from '../core/worldContract.ts';
import { applyOilMaterial, OIL_PRESETS } from '../world/oilMaterials.ts';

type Point = [number, number, number];
const V = THREE.Vector3;
const down = new V(0,-1,0);
const up = new V(0,1,0);
const gauss = (x: number) => Math.exp(-x*x);

function profile(values: number[], t: number) {
  const x = t*(values.length-1);
  const i = Math.min(values.length-2, Math.floor(x));
  return lerp(values[i],values[i+1],x-i);
}

function loft(path: Point[], width: number[], depth = width, rows = 9, sides = 9, hint = up) {
  return buildOrganicLoft(path.map(p => new V(...p)), t => ({
    a: profile(width,t), b: profile(depth,t), cheek: .024*Math.sin(t*5), square: -.033,
  }), { rows:Math.ceil(rows*.61), sides:Math.ceil(sides*.64), upHint: hint });
}

function tint(g: THREE.BufferGeometry, paint: (c: THREE.Color, i: number) => void) {
  const c = new THREE.Color();
  const array = new Float32Array(g.getAttribute('position').count*3);
  for (let i=0; i<array.length/3; i++) {
    paint(c,i);
    c.toArray(array,3*i);
  }
  g.setAttribute('color',new THREE.BufferAttribute(array,3));
  return g;
}

// Feed the shared lathe bottom-to-top so its profile × angular tangent faces
// outwards. The two open robe edges then flare apart around the forward knee.
function garment(outer: boolean) {
  const widths = [.278,.248,.219,.197,.176,.17,.19,.218,.235,.081];
  const depths = [.221,.198,.181,.16,.145,.124,.14,.155,.136,.092];
  const sides = 38, rows = 14;
  const g = buildPleatedLathe(t => {
    const waist = gauss((t-.625)/.074);
    const x = profile(widths,t) + (outer ? .031 : 0);
    const z = profile(depths,t) + (outer ? .026 : 0);
    return { r:x, ovalZ:z/x, y:lerp(outer ? .149 : .108,1.562,t),
      foldAmp:(.008+.009*(1-t))*(1-.87*waist), leanZ: .014-.033*t };
  }, { sides, rows, foldCount: 12, openBottom:true, uvScale:[1,1] });
  if (outer) {
    const p = g.getAttribute('position');
    for (let i=0; i<p.count; i++) {
      const u = (i%(sides+1))/sides, v = Math.floor(i/(sides+1))/rows;
      const split = .105+.39*(1-v)**2+.31*smoothstep(.7,1,v);
      const theta = -Math.PI/2+split+u*(TAU-2*split);
      const r = profile(widths,v)+.031;
      const f = .014*(1-.82*gauss((v-.62)/.06))*Math.sin(13*TAU*u+2*v+.45*Math.sin(8*u+4*v));
      p.setXYZ(i,(r+f)*Math.cos(theta),p.getY(i)+.035*(1-v)**5*Math.cos(6*u),
        (profile(depths,v)+.026+f)*Math.sin(theta)+.014-.033*v);
    }
    g.computeVertexNormals();
  }
  return g;
}

function face() {
  // For a vertical loft with +X hint, a spans Z and b spans X.
  const g = loft([[0,.041,-.026],[0,.254,-.026]],
    [.025,.071,.089,.097,.102,.101,.097,.083,.058,.016],
    [.023,.054,.069,.078,.083,.081,.08,.074,.053,.016],32,48);
  const p = g.getAttribute('position');
  const shadow = new THREE.Color('#65372E'), highlight = new THREE.Color('#D99561');
  tint(g,(c,i) => {
    const x = Math.abs(p.getX(i)), y = p.getY(i), z = p.getZ(i);
    const front = smoothstep(.026,.094,-z);
    const socket = gauss((x-.034)/.023)*gauss((y-.153)/.014);
    const brow = gauss((x-.036)/.034)*gauss((y-.172)/.012);
    const cheek = gauss((x-.048)/.025)*gauss((y-.127)/.018);
    const bridge = gauss(x/.014)*gauss((y-.138)/.045);
    const tip = gauss(x/.018)*gauss((y-.115)/.012);
    const lip = gauss(x/.026)*gauss((y-.091)/.009);
    p.setZ(i,z-front*(.012*brow-.012*socket+.012*cheek+.019*bridge+.016*tip+.012*lip));
    c.set('#AB6945').lerp(shadow,.68*front*socket+.18*(1-front)+.49*front*lip)
      .lerp(highlight,front*(.46*cheek+.38*brow+.32*tip));
  });
  g.computeVertexNormals();
  return g;
}

function hair(beard: boolean) {
  const locks: THREE.BufferGeometry[] = [];
  if (beard) {
    locks.push(loft([[0,.094,-.101],[0,.047,-.13],[0,-.024,-.161],[0,-.114,-.181]],
      [.043,.076,.052,.011],[.018,.043,.034,.009],12,14,new V(0,0,1)));
    for (let i=-5; i<=5; i++) {
      const u=i/5, s=Math.abs(u), x=.073*u, wave=.008*Math.cos(i*3.8);
      const end = -.209+.137*s**1.45+.009*Math.sin(3*i);
      locks.push(loft([
        [x,.079+.034*s,-.107+.047*s*s],
        [x*1.09,.033,-.153+.061*s*s],
        [x*.94+wave,lerp(.033,end,.45),-.195+.064*s*s],
        [x*.61-wave,end+.037,-.208+.054*s*s],
        [x*.48+wave,end,-.192+.034*s*s],
      ],[.012,.021,.018,.014,.009,.0013],[.01,.024,.019,.014,.006,.001],12,8));
    }
    for (const s of [-1,1]) locks.push(loft([[0,.105,-.133],[s*.023,.098,-.138],[s*.052,.077,-.122],[s*.06,.048,-.128]],
      [.007,.012,.01,.002]));
  } else {
    locks.push(loft([[0,.015,.053],[0,.171,.026],[0,.226,.005],[0,.279,-.009]],
      [.08,.099,.095,.085,.029],[.044,.08,.098,.085,.014],16,18,new V(0,0,1)));
    for (let i=-7; i<=7; i++) {
      const u=i/7, s=Math.abs(u), w=.012*Math.sin(9*i);
      locks.push(loft([
        [.054*u,.255-.04*s,-.071+.03*s],
        [.086*u,.257-.058*s,.003],
        [.108*u,.166,.123-.115*s*s],
        [.114*u+w,.069,.129-.076*s*s],
        [.117*u-w,-.029+w,.153-.059*s*s],
        [.147*u+w,-.105+.05*s+w,.159-.043*s*s],
      ],[.012,.027,.031,.024,.022,.002],[.009,.021,.024,.024,.018,.002],12,8));
    }
  }
  const g = mergeSculptedParts(locks);
  const uv = g.getAttribute('uv'), pos = g.getAttribute('position');
  const silver = new THREE.Color('#E1D5BA');
  return tint(g,(c,i) => {
    const strand = Math.cos(uv.getX(i)*TAU*3+.72*Math.sin(uv.getY(i)*10));
    c.set(beard ? '#77727A' : '#56546A').lerp(silver,
      .54+.21*strand+.16*Math.sin(pos.getX(i)*151+uv.getY(i)*2));
  });
}

const gripY = 1.16;
function staff() {
  // The straight run between the two central knots is the grip socket.
  const path: Point[] = [[0,.007,0],[.012,.32,.008],[-.013,.67,-.007],[0,.91,0],
    [0,gripY,0],[0,1.41,0],[.016,1.78,.009],[-.004,2.04,0],
    [-.026,2.156,-.009],[-.089,2.20,-.015],[-.144,2.164,-.024],[-.159,2.084,-.024]];
  const g = buildOrganicLoft(path.map(p=>new V(...p)), t => {
    const r=.018+.002*Math.sin(13*t)+.008*gauss((t-.735)/.018)+.002*gauss((t-.47)/.08);
    return { a:r, b:r*.97, cheek:.041, square:.028, roll:t*1.3 };
  },{rows:64,sides:8});
  g.computeBoundingBox();
  const {min,max} = g.boundingBox!;
  const height=max.y-min.y;
  g.translate(0,-min.y,0);
  g.scale(1,2.22/height,1);
  const uv=g.getAttribute('uv'), pos=g.getAttribute('position');
  const worn = new THREE.Color('#B47D49');
  return tint(g,(c,i)=>{
    const a=uv.getX(i)*TAU, t=uv.getY(i);
    const grain=Math.sin(5*a+.9*Math.sin(16*t+a)+1.7*gauss((t-.735)/.03));
    c.set('#583222').lerp(worn,.35+.22*grain+.27*gauss((pos.getY(i)-gripY)/.092));
  });
}

const wristOffset = new V(-.027,-.004,.076);
function hand(grip: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  if (grip) {
    parts.push(loft([[-.027,-.004,.086],[-.031,0,.045],[-.036,0,.009],[-.03,0,-.014]],
      [.024,.027,.02,.014],[.026,.046,.048,.04]));
    for (let i=0; i<4; i++) {
      const y=.032-i*.021;
      parts.push(loft([[-.039,y,.001],[-.029,y,-.022],[-.006,y,-.031],[.017,y,-.025],
        [.029,y,-.007],[.027,y+.002,.009]], [.012,.012,.0105,.0108,.009,.005]));
    }
    parts.push(loft([[-.038,.009,.051],[-.009,.025,.038],[.017,.033,.029],
      [.031,.028,.01],[.032,.019,-.009]], [.021,.019,.014,.012,.007]));
  } else {
    parts.push(loft([[0,0,.016],[0,0,-.035],[0,.003,-.069],[0,0,-.097]],
      [.028,.039,.044,.035],[.022,.021,.017,.011]));
    for (let i=0; i<4; i++) {
      const x=(i-1.5)*.021, z=[-.176,-.187,-.178,-.154][i];
      parts.push(loft([[x*.9,0,-.071],[x,.004,-.099],[x*1.34,.001,z+.035],
        [x*1.55,-.004,z+.012],[x*1.62,-.009,z]], [.012,.011,.009,.0095,.0075,.004]));
    }
    parts.push(loft([[-.015,-.004,-.022],[-.036,-.009,-.048],[-.058,-.013,-.063],
      [-.072,-.012,-.09],[-.074,-.016,-.106]],[.018,.018,.013,.011,.006]));
  }
  return mergeSculptedParts(parts);
}

function makeArm(side: number) {
  const upper = new THREE.Group(), lower = new THREE.Group();
  upper.name = side < 0 ? 'LeftShoulder' : 'RightShoulder';
  lower.name = side < 0 ? 'LeftElbow' : 'RightElbow';
  const axis = new V(), pole = new V(), elbow = new V(), segment = new V();
  const a=.325,b=.30;
  function solve(shoulder: THREE.Vector3, wrist: THREE.Vector3) {
    axis.subVectors(wrist,shoulder);
    const d = axis.length();
    axis.normalize();
    pole.set(side*.81,-.92,.24);
    pole.addScaledVector(axis,-pole.dot(axis)).normalize();
    const along = (a*a-b*b+d*d)/(2*d);
    elbow.copy(shoulder).addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
    upper.position.copy(shoulder);
    lower.position.copy(elbow);
    upper.quaternion.setFromUnitVectors(down,segment.subVectors(elbow,shoulder).normalize());
    lower.quaternion.setFromUnitVectors(down,segment.subVectors(wrist,elbow).normalize());
  }
  return { upper, lower, solve };
}

function tintSolid(g: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex);
  const count = g.getAttribute('position').count;
  const array = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(array, 3 * i);
  g.setAttribute('color', new THREE.BufferAttribute(array, 3));
  return g;
}

// One indexed panel with a return around the rolled lower edge. Duplicate
// neither the hem nor its wind calculation: the fold follows the hanging cloth.
// Wind billow + analytic normal perturbation run on the GPU vertex shader.
function cloak() {
  const cols=60, rows=19, roll=3, stride=cols+1;
  const xyz:number[]=[], uv:number[]=[], indices:number[]=[], colors:number[]=[];
  const paint = new THREE.Color(), ochre=new THREE.Color('#CA913F');
  for (let j=0;j<=rows+roll;j++) {
    const v=Math.min(j/rows,1), lip=Math.max(0,(j-rows)/roll)*Math.PI;
    for (let i=0;i<=cols;i++) {
      const u=i/cols;
      const angle=lerp(.42-.25*v,3.91-.73*smoothstep(.1,.56,v),u);
      const top=1.552-.135*(1-u)**2+.047*Math.sin(Math.PI*u);
      const y=lerp(top,.183+.28*u+.036*Math.sin(7*u),v)-.004*Math.sin(lip);
      const tension=gauss((v-.422)/.074);
      const phase=TAU*(19*u+.17*Math.sin(5*u+3*v)+.09*v*v);
      const fold=Math.sin(phase)+.24*Math.sin(2*phase+.6);
      const amplitude=(.009+.025*smoothstep(0,.26,v))*(1-.82*tension);
      const drape=.016*Math.sin(36*v-11*u)*gauss((v-.18*(1-u))/.17);
      const r=.262+.143*v*v-.055*tension+amplitude*fold+drape+.004*(Math.cos(lip)-1);
      const x=r*Math.cos(angle), z=.79*r*Math.sin(angle)+.018+.151*v*v;
      xyz.push(x,y,z);
      uv.push(u,j/rows);
      const band = i===2 || i===cols-2 || j===rows-2 || j===rows-4;
      paint.set('#843E30').lerp(ochre,band ? .93 : j>=rows ? .42 : .01)
        .multiplyScalar(.95+.23*fold+.073*Math.cos((i+j)*Math.PI));
      colors.push(paint.r,paint.g,paint.b);
      if (j>0 && i>0) {
        const k=j*stride+i;
        indices.push(k-stride-1,k-stride,k-1,k-stride,k,k-1);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.boundingSphere=new THREE.Sphere(new V(0,.89,.21),1.45);
  return g;
}

const CLOAK_BILLOW_PARS = /* glsl */ `
  uniform float uCloakTime, uCloakWind;
  uniform vec2 uCloakDir;
  vec3 cloakDisp(float u, float v) {
    float g = (v - .42) / .102;
    float free = v * v * (1. - .94 * exp(-g * g));
    float gust = uCloakWind * free * (.147 + .075 * sin(uCloakTime * 2.8 - 5. * v + 6. * u)
                                           + .024 * cos(uCloakTime * 4.7 + 11. * u - 7. * v));
    return vec3(uCloakDir.x * gust, gust * .19, max(-.088 * v * v, uCloakDir.y * gust));
  }
`;

export class MosesSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  private readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly staff = new THREE.Group();
  private readonly grip = new THREE.Group();
  private readonly rightHand = new THREE.Group();
  private readonly left = makeArm(-1);
  private readonly right = makeArm(1);
  private readonly sleevePair!: THREE.InstancedMesh;
  private readonly upperArmPair!: THREE.InstancedMesh;
  private readonly forearmPair!: THREE.InstancedMesh;
  private readonly calfPair!: THREE.InstancedMesh;
  private readonly footPair!: THREE.InstancedMesh;
  private readonly sandalPair!: THREE.InstancedMesh;
  private readonly shoulder = new V();
  private readonly wrist = new V();
  private readonly normal = new V();
  private readonly tmpPos = new V();
  private readonly tmpScale = new V(1, 1, 1);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly materials = new Set<THREE.Material>();
  private readonly wash = { value:new THREE.Vector3() };
  private readonly fire = { value:0 };
  private readonly cloakTime = { value: 0 };
  private readonly cloakWind = { value: 0 };
  private readonly cloakDir = { value: new THREE.Vector2(0, 1) };

  constructor(textures: PaintTextures) {
    this.group.name='MosesSystem';
    this.root.name='MosesRoot';
    this.group.add(this.root);
    this.root.add(this.body,this.staff,this.rightHand);
    this.body.add(this.head);
    this.head.position.set(0,1.576,-.028);
    this.grip.name='MosesGripSocket';
    this.staff.add(this.grip);
    this.grip.position.y=gripY;
    this.rightHand.name='MosesOpenPalm';

    const material = (color: string | null, preset: keyof typeof OIL_PRESETS, twoSided=false, isCloak=false) => {
      const m = new THREE.MeshStandardMaterial({color:color ?? '#FFFFFF',vertexColors:!color,
        roughness:preset==='skin' ? .72 : .86,side:twoSided ? THREE.DoubleSide : THREE.FrontSide});
      m.userData.paintClass=preset==='robe' ? 'figure' : 'fine';
      m.customProgramCacheKey=()=> isCloak ? 'moses-pillar-wash-cloak' : 'moses-pillar-wash';
      m.onBeforeCompile=shader=>{
        shader.uniforms.fireFoot=this.wash;
        shader.uniforms.washPower=this.fire;
        if (isCloak) {
          shader.uniforms.uCloakTime = this.cloakTime;
          shader.uniforms.uCloakWind = this.cloakWind;
          shader.uniforms.uCloakDir = this.cloakDir;
        }
        let vs = (isCloak ? CLOAK_BILLOW_PARS : '') + 'varying vec3 actorPos;\n' + shader.vertexShader;
        if (isCloak) {
          vs = vs.replace('#include <beginnormal_vertex>', `
            #include <beginnormal_vertex>
            if (uCloakWind > 1e-4) {
              float cU = uv.x, cV = min(1., uv.y);
              vec3 d0 = cloakDisp(cU, cV);
              vec3 dU = (cloakDisp(min(1., cU + .015), cV) - d0) / max(.015, min(1., cU + .015) - cU);
              vec3 dV = (cloakDisp(cU, min(1., cV + .02)) - d0) / max(.02, min(1., cV + .02) - cV);
              vec3 tU = cross(vec3(0., 1., 0.), objectNormal);
              float tLen = length(tU);
              tU = tLen > 1e-4 ? tU / tLen : vec3(1., 0., 0.);
              vec3 tV = cross(objectNormal, tU);
              objectNormal = normalize(objectNormal - dot(dU, objectNormal) * tU * .55 - dot(dV, objectNormal) * tV * .55);
            }
          `);
        }
        shader.vertexShader = vs.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          ${isCloak ? 'if (uCloakWind > 1e-4) transformed += cloakDisp(uv.x, min(1., uv.y));' : ''}
          vec4 mosesWorld = vec4(transformed, 1.);
          #ifdef USE_INSTANCING
            mosesWorld = instanceMatrix * mosesWorld;
          #endif
          actorPos=(modelMatrix*mosesWorld).xyz;`);
        shader.fragmentShader='varying vec3 actorPos; uniform vec3 fireFoot; uniform float washPower;\n'+
          shader.fragmentShader.replace('#include <lights_fragment_end>',`
          #include <lights_fragment_end>
          vec3 toFlame=fireFoot-actorPos;
          float distXZ=length(toFlame.xz);
          float east=smoothstep(-.18,.24,toFlame.z/max(distXZ,.001));
          vec3 L=normalize(mat3(viewMatrix)*(toFlame+vec3(0.,9.,-3.)));
          float wash=east*washPower*exp(-distXZ/36.)*(.28+.72*max(dot(normal,L),0.));
          reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.,.54,.16)*wash;`);
      };
      applyOilMaterial(m,textures.brushRelief,OIL_PRESETS[preset]);
      this.materials.add(m);
      return m;
    };
    const add = (parent: THREE.Group,name: string,g: THREE.BufferGeometry,m: THREE.MeshStandardMaterial, castShadow=false) => {
      const mesh=new THREE.Mesh(g,m);
      mesh.name=name;
      mesh.receiveShadow=true;
      mesh.castShadow=castShadow;
      parent.add(mesh);
      return mesh;
    };
    const addPair = (name: string, g: THREE.BufferGeometry, m: THREE.MeshStandardMaterial, castShadow=false) => {
      const inst = new THREE.InstancedMesh(g, m, 2);
      inst.name = name;
      inst.receiveShadow = true;
      inst.castShadow = castShadow;
      inst.frustumCulled = false;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(inst);
      return inst;
    };

    const skin=material('#AB6945','skin'), skinVC=material(null,'skin');
    const robeVC=material(null,'robe',true), leather=material('#67432E','wood');
    const hairPaint=material(null,'robe');
    const sash = (y:number,h:number,r:number) => buildPleatedLathe(t=>({
      y:y+h*t,r:r+.006*Math.sin(t*TAU*2),foldAmp:.002,ovalZ:.803,leanZ:-.006,
    }),{rows:4,sides:24,openBottom:true});

    // Merge all static 'robe' parts on body into 1 draw call (BoneLinen + Yoke + SplitIndigo + Mantle + SashBinding).
    const bodyRobeParts = [
      tintSolid(garment(false), '#D7BE91'),
      tintSolid(loft([[-.235,1.453,0],[-.14,1.474,-.006],
        [0,1.486,-.01],[.14,1.474,-.006],[.235,1.453,0]],
        [.055,.095,.116,.095,.055],[.042,.067,.079,.067,.042],16,14), '#D7BE91'),
      tintSolid(garment(true), '#273953'),
      tintSolid(loft([[-.164,1.343,-.134],[-.207,1.468,-.107],
        [-.169,1.542,-.037],[-.142,1.525,.086],[.01,1.49,.147],[.182,1.426,.119]],
        [.041,.066,.077,.079,.07,.054],[.025,.061,.049,.054,.046,.051],24,14), '#843E30'),
      tintSolid(mergeSculptedParts([sash(.97,.014,.226),sash(1.042,.013,.224),
        loft([[-.125,1.024,-.141],[-.073,.984,-.183],[-.044,.88,-.18],[-.106,.721,-.175]],
          [.024,.039,.027,.033],[.012,.022,.012,.007])]), '#C29350'),
    ];
    add(this.body, 'MosesGarments', mergeSculptedParts(bodyRobeParts), robeVC, true);
    bodyRobeParts.forEach(p => p.dispose());

    const cloakMesh = add(this.body,'MosesMadderCloak',cloak(),material(null,'robe',true,true),true);
    const cloakDepth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      side: THREE.DoubleSide,
    });
    cloakDepth.customProgramCacheKey = () => 'moses-cloak-depth';
    cloakDepth.onBeforeCompile = shader => {
      shader.uniforms.uCloakTime = this.cloakTime;
      shader.uniforms.uCloakWind = this.cloakWind;
      shader.uniforms.uCloakDir = this.cloakDir;
      shader.vertexShader = CLOAK_BILLOW_PARS + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        if (uCloakWind > 1e-4) transformed += cloakDisp(uv.x, min(1., uv.y));
      `);
    };
    cloakMesh.customDepthMaterial = cloakDepth;
    this.materials.add(cloakDepth);

    add(this.body,'WovenSash',sash(.954,.123,.219),leather);

    // Merge static head skin (Neck + Face + Ears) and hair (Hair + Beard) into 2 draws.
    const ears:THREE.BufferGeometry[]=[];
    for (const s of [-1,1]) {
      ears.push(loft([[s*.079,.098,-.012],[s*.087,.131,-.017],[s*.081,.166,-.013]],
        [.007,.019,.012],[.005,.012,.006]));
    }
    const headSkinParts = [
      tintSolid(loft([[0,-.128,.02],[0,.012,.007],[0,.098,-.004]],[.093,.065,.065]), '#AB6945'),
      face(),
      tintSolid(mergeSculptedParts(ears), '#AB6945'),
    ];
    ears.forEach(e => e.dispose());
    add(this.head, 'MosesHeadSkin', mergeSculptedParts(headSkinParts), skinVC, true);
    headSkinParts.forEach(p => p.dispose());

    const hairParts = [hair(false), hair(true)];
    add(this.head, 'MosesHairAndBeard', mergeSculptedParts(hairParts), hairPaint);
    hairParts.forEach(p => p.dispose());

    add(this.staff,'MosesShepherdsStaff',staff(),material(null,'wood'),true);
    add(this.grip,'CurledFingersAndThumb',hand(true),skin);
    add(this.rightHand,'OpenFingersAndThumb',hand(false),skin);

    // Instance the 6 symmetric left/right limb pairs (12 meshes + 4 shadow draws -> 6 InstancedMeshes + 2 shadow draws).
    const sleeveParts = [
      tintSolid(loft([[0,.058,0],[0,-.048,0],[0,-.15,0],[0,-.262,0]],
        [.043,.089,.096,.082,.086,.091],[.047,.082,.088,.077,.08,.082],15,16), '#D7BE91'),
      tintSolid(loft([[0,-.233,0],[0,-.256,0]],[.093,.094],[.084,.087],4,16), '#C29350'),
    ];
    this.sleevePair = addPair('SleeveAndCuff', mergeSculptedParts(sleeveParts), robeVC, true);
    sleeveParts.forEach(p => p.dispose());

    this.upperArmPair = addPair('UpperArm', loft([[0,-.166,0],[0,-.281,0],[0,-.347,0]],
      [.065,.067,.052,.043],[.061,.06,.051,.041]), skin);
    this.forearmPair = addPair('ElbowToWrist', loft([[0,.037,0],[0,-.051,0],[0,-.18,0],[0,-.31,0]],
      [.029,.054,.058,.053,.044,.035,.031,.026],[.03,.052,.05,.048,.04,.031,.026,.023],16,12), skin, true);

    this.calfPair = addPair('Calf', loft([[0,0,0],[0,-.38,-.032],[0,-.81,0]],
      [.077,.086,.06,.069,.043],[.069,.079,.061,.066,.046]), skin);
    this.footPair = addPair('Foot', loft([[0,.057,.079],[0,.071,.022],[0,.054,-.078],[0,.043,-.157]],
      [.027,.048,.053,.056,.042],[.028,.052,.035,.024,.015]), skin);
    const sandalParts = [
      loft([[0,.014,.094],[0,.014,-.173]],
        [.022,.051,.054,.054,.063,.058,.032],[.008,.014,.014,.014,.014,.014,.009],14,12),
      ...[-1,1].map(s=>loft([[s*.055,.02,-.117],[s*.048,.06,-.099],
        [s*.009,.098,-.065],[-s*.043,.103,.006],[-s*.046,.071,.042]],[.009,.012,.01,.008])),
    ];
    this.sandalPair = addPair('Sandal', mergeSculptedParts(sandalParts), leather);
    sandalParts.forEach(p => p.dispose());
  }

  update(state: SimulationState, _camera: THREE.PerspectiveCamera) {
    this.group.visible=state.phase!=='hub';
    if (!this.group.visible) return;
    const p=state.mosesPose, heading=p.headingDeg*DEG2RAD;
    const sin=Math.sin(heading), cos=Math.cos(heading);
    this.root.position.set(p.x,p.y,p.z);
    this.root.rotation.y=-heading;
    const floor=(x:number,z:number)=>ground(p.x+x*cos-z*sin,p.s-x*sin-z*cos)-p.y;
    const step=p.isWalking ? Math.sin(p.walkPhase) : 0;
    const gesture=Math.max(p.rightHandExtend,p.returnGesture);
    const time=state.t*(state.reducedMotion ? .27 : 1);
    const bob=-.022*Math.abs(step)+.003*Math.sin(time*1.8);
    this.body.position.y=bob;
    this.head.rotation.set(.061*gesture,-.08*gesture+.042*step,.013*Math.sin(time));
    this.cloakTime.value = time;
    this.cloakWind.value = state.wind;
    this.cloakDir.value.set(sin, cos);
    this.wash.value.copy(state.pillar.foot);
    this.fire.value=.49*(1-state.pillar.baseLift)*(1-state.pillar.dissolve)*(1-.7*state.dawn);
    for (let i=0;i<2;i++) {
      const side=i*2-1, x=.114*side, z=side*(.21*step-.033);
      const lift=p.isWalking ? .068*Math.max(0,-side*Math.cos(p.walkPhase)) : 0;
      const footY = floor(x,z)+lift;
      this.normal.set(floor(x-.05,z)-floor(x+.05,z),.1,floor(x,z-.05)-floor(x,z+.05)).normalize();
      this.tmpQuat.setFromUnitVectors(up,this.normal);
      this.tmpPos.set(x, footY, z);
      this.tmpScale.set(1, 1, 1);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.footPair.setMatrixAt(i, this.tmpMat);
      this.sandalPair.setMatrixAt(i, this.tmpMat);

      const legY = .88 + bob;
      const toAnkle=this.normal.set(0, footY - legY + .077, z);
      const scaleY = toAnkle.length() / .81;
      this.tmpQuat.setFromUnitVectors(down, toAnkle.normalize());
      this.tmpPos.set(x, legY, 0);
      this.tmpScale.set(1, scaleY, 1);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.calfPair.setMatrixAt(i, this.tmpMat);
    }
    this.footPair.instanceMatrix.needsUpdate = true;
    this.sandalPair.instanceMatrix.needsUpdate = true;
    this.calfPair.instanceMatrix.needsUpdate = true;

    // Author the timber first. The entire fist lives in its grip frame.
    // On steep shelf grades the shaft slides vertically through the grip.
    const lift=p.staffLift/.48, x=-.427;
    let z=-.29+.077*step;
    // When stepping off the shelf, plant beside the trailing foot instead
    // of dropping the staff nearly a metre down the ledge before the body.
    if (p.isWalking && floor(x,z)<-.17) {
      let lo=z, hi=.16;
      for (let i=0;i<10;i++) {
        const mid=(lo+hi)*.5;
        if (floor(x,mid)<-.17) lo=mid;
        else hi=mid;
      }
      z=hi;
    }
    const grade=floor(x,z);
    this.staff.position.set(x,grade+p.staffLift+.068*Math.max(0,step),z);
    this.staff.rotation.set(-.046-.028*lift,0,.026+.114*lift);
    this.grip.position.y=gripY-THREE.MathUtils.clamp(grade,-.23,.23);
    this.wrist.copy(wristOffset).add(this.grip.position).applyQuaternion(this.staff.quaternion).add(this.staff.position);
    this.left.solve(this.shoulder.set(-.202,1.467+bob,0),this.wrist);

    // -Z is forward for BOTH gestures. Only the parent applies world heading.
    const pitch=lerp(-1.305,.109,gesture);
    this.wrist.set(.34+.113*gesture,1.467+bob+.56*Math.sin(pitch),
      -.55*Math.cos(pitch)-.074*step);
    this.right.solve(this.shoulder.set(.202,1.467+bob,0),this.wrist);
    this.rightHand.position.copy(this.wrist);
    this.rightHand.rotation.set(pitch+.038+25*DEG2RAD*gesture,-.19,-.48+.31*gesture,'YXZ');

    this.tmpScale.set(1, 1, 1);
    for (let i = 0; i < 2; i++) {
      const arm = i === 0 ? this.left : this.right;
      this.tmpMat.compose(arm.upper.position, arm.upper.quaternion, this.tmpScale);
      this.sleevePair.setMatrixAt(i, this.tmpMat);
      this.upperArmPair.setMatrixAt(i, this.tmpMat);
      this.tmpMat.compose(arm.lower.position, arm.lower.quaternion, this.tmpScale);
      this.forearmPair.setMatrixAt(i, this.tmpMat);
    }
    this.sleevePair.instanceMatrix.needsUpdate = true;
    this.upperArmPair.instanceMatrix.needsUpdate = true;
    this.forearmPair.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.group.traverse(obj=>{
      if (obj instanceof THREE.InstancedMesh) { obj.dispose(); obj.geometry.dispose(); }
      else if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
  }
}
