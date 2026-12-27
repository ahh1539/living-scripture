import * as THREE from 'three';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import { clamp, createRng, lerp, smoothstep, TAU } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { ground, SEEDS, type SimulationState } from '../core/worldContract.ts';

const V = THREE.Vector3;
const ray = (a:number,r:number,y:number) => new V(r*Math.cos(a),y,r*Math.sin(a));
const feet = Array.from({length:8},(_,i)=>[-8+1.55*i,224+1.6*Math.sin(Math.PI*i/7)]);
feet.push([-5.6,222]);

// Bake a whole mixed stand into one draw. All parts of the same plant share
// the phase and height; even a folded bract stays locked to its bent culm.
class ReedCell {
  private positions:number[] = [];
  private traits:number[] = [];
  private indices:number[] = [];
  private phase = 0;
  private height = 0;

  private point(p:THREE.Vector3,t:number,part:number) {
    this.traits.push(t,part,this.phase,this.height);
    return this.positions.push(p.x,p.y,p.z)/3-1;
  }

  // A six-face seed core, then seven arched, folded bracts (34 faces total).
  private umbel(p:THREE.Vector3,a:number) {
    const b = this.point(p,1,2);
    for (let k=0;k<3;k++) this.point(p.clone().add(ray(a+k*TAU/3,0.046,0.05)),1.04,2);
    const top = this.point(p.clone().add(ray(a,0.014,0.11)),1.09,2);
    for (let k=0;k<3;k++) {
      const j = b+1+k, next = b+1+(k+1)%3;
      this.indices.push(b,j,next,top,next,j);
    }
    for (let k=0;k<7;k++) {
      const dir = a+k*TAU/7, span = 0.176+0.04*Math.sin(4*k+a);
      const crest = p.clone().add(ray(dir,span*0.56,0.103+0.033*Math.cos(k)));
      const j = this.point(crest.clone().add(ray(dir+1.57,0.032,-0.028)),1.06,2);
      this.point(crest,1.1,2);
      this.point(crest.clone().add(ray(dir-1.57,0.032,-0.021)),1.06,2);
      this.point(p.clone().add(ray(dir+0.13,span,0.064+0.044*Math.sin(k))),1.13,2);
      this.indices.push(b,j,j+1,b,j+1,j+2,j,j+3,j+1,j+1,j+3,j+2);
    }
  }

  private sword(p:THREE.Vector3,a:number,span:number) {
    const b = this.point(p,0,1);
    for (const t of [0.34,0.7]) {
      const m = p.clone().add(ray(a+t*0.32,span*t**1.6,this.height*(t-0.46*t**3)));
      for (const sign of [-1,1]) {
        this.point(m.clone().add(ray(a+1.57+t*0.49,sign*0.061,sign*0.042*t)),t*0.78,1);
      }
    }
    this.point(p.clone().add(ray(a+0.32,span,this.height*0.54)),0.78,1);
    this.indices.push(b,b+1,b+2,b+1,b+3,b+2,b+2,b+3,b+4,b+3,b+5,b+4);
  }

  add(x:number,s:number,height:number,phase:number,a:number,i:number) {
    this.height = height;
    this.phase = phase;
    const p = new V(x,ground(x,s)-0.037,-s);
    const axis = (t:number)=>p.clone().add(ray(a,0.128*t*t,height*t));
    const tip = axis(1);
    if (i<2) {
      // Two fully modelled hero stems in every clump: 3 segments × 3 sides.
      const base = this.positions.length/3;
      for (let row=0;row<=3;row++) {
        const t = row/3;
        for (let k=0;k<3;k++) {
          this.point(axis(t).add(ray(a+k*TAU/3,0.023-0.014*t,0)),t,0);
          if (row===3) continue;
          const j = base+row*3+k, next = base+row*3+(k+1)%3;
          this.indices.push(j,j+3,next,next,j+3,next+3);
        }
      }
      this.umbel(tip,a);
    } else {
      // Fine rushes between the umbels: tapered strokes with a bent knee
      // and a sienna seed spike. Vary their plane around the stand.
      const edge = ray(a+1.57,0.029,0);
      const b = this.point(p.clone().sub(edge),0,0);
      this.point(p.clone().add(edge),0,0);
      this.point(axis(0.56).sub(edge.multiplyScalar(0.61)),0.56,0);
      this.point(axis(0.56).add(edge),0.56,0);
      this.point(tip,1,0);
      this.indices.push(b,b+1,b+2,b+1,b+3,b+2,b+2,b+3,b+4);
      if (i%3!==0) {
        const m = tip.clone().add(ray(a,0.028,0.074));
        const j = this.point(tip,1,3);
        this.point(m.clone().add(ray(a+1.57,0.055,0)),1.07,3);
        this.point(m.clone().add(ray(a-1.57,0.055,0)),1.07,3);
        this.point(tip.clone().add(ray(a,0.09,0.21)),1.16,3);
        this.indices.push(j,j+1,j+2,j+1,j+3,j+2);
      }
    }
    if (i<10) this.sword(p,a+1.21,0.33+0.115*Math.sin(phase));
    else {
      const b = this.point(p,0,1);
      this.point(p.clone().add(ray(a,0.13,height*0.31)),0.32,1);
      this.point(p.clone().add(ray(a+0.55,0.13,height*0.33)),0.32,1);
      this.point(p.clone().add(ray(a+0.38,0.39,height*0.47)),0.61,1);
      this.indices.push(b,b+1,b+2,b+1,b+3,b+2);
    }
  }

  finish() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    g.setAttribute('reed',new THREE.Float32BufferAttribute(this.traits,4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    // Maximum displacement at 2.45 m: 0.89 m downwind plus lateral sway and sag.
    g.boundingSphere!.radius += 1;
    return g;
  }
}

const vertexShader = /* glsl */`
  attribute vec4 reed;
  uniform float uTime, uWind, uMotion;
  varying vec3 vWorld, vNormalReed, vReed;
  varying float vDepth;
  void main() {
    float t = min(reed.x,1.);
    float phase = reed.z + 2.63*uTime - .49*t;
    float bend = reed.w*t*t;
    float gust = bend*(.058+.24*uWind+uMotion*(.044*sin(phase)+.017*sin(phase*2.74)));
    float sway = bend*.039*sin(phase*.71)*uMotion;
    vec3 p = position+vec3(sway,-.38*gust*gust/reed.w,gust);
    p.x += max(0.,reed.x-1.)*.089*uMotion*sin(phase*3.3);
    vWorld = (modelMatrix*vec4(p,1.)).xyz;
    vNormalReed = normal+vec3(sway,0.,gust)*.24;
    vReed = vec3(reed.xy,fract(reed.z*1.379));
    vec4 eye = viewMatrix*vec4(vWorld,1.);
    vDepth = -eye.z;
    gl_Position = projectionMatrix*eye;
  }
`;
const fragmentShader = /* glsl */`
  ${GLSL_COMMON}
  uniform sampler2D uBrush;
  uniform vec3 uKey, uLight, uSky, uGround, uSun, uPillar, uFog;
  uniform float uDawn, uFire, uDensity;
  varying vec3 vWorld, vNormalReed, vReed;
  varying float vDepth;
  void main() {
    vec3 n = normalize(vNormalReed)*(gl_FrontFacing?1.:-1.);
    vec3 eye = normalize(cameraPosition-vWorld);
    float h = vReed.x, seed = step(1.5,vReed.y);
    vec4 stroke = texture2D(uBrush,vec2(vReed.z+vWorld.x*.28,h*1.45));
    float rise = smoothstep(.08,.97,h);
    vec3 night = mix(vec3(.005,.026,.04),vec3(.058,.15,.17),rise*.78);
    night = mix(night,vec3(.32,.45,.42),seed);
    vec3 day = mix(vec3(.16,.037,.023),vec3(.46,.19,.047),rise);
    day = mix(day,mix(vec3(.86,.48,.105),vec3(.69,.25,.05),step(2.5,vReed.y)),seed);
    vec3 paint = mix(night,day,smoothstep(.12,.97,uDawn))
      *(.62+.27*vReed.z+.34*stroke.r+.15*stroke.b);
    vec3 hemi = mix(uGround,uSky,.5+.5*n.y);
    vec3 lit = paint*(hemi*.74+uLight*max(0.,.21+.79*dot(n,uKey)))
      *mix(.31,1.,smoothstep(.0,.32,h));
    float edge = pow(max(0.,1.-abs(dot(eye,n))),2.2);
    float back = pow(max(0.,dot(-eye,uSun)),2.8);
    lit += vec3(.16,.21,.23)*edge*seed*(1.-uDawn);
    lit += vec3(1.,.63,.21)*smoothstep(.2,.97,uDawn)*rise
      *(.19*edge+back*(.16+.32*edge+.31*seed))*(.74+.52*stroke.g);
    lit += pillarFireWash(vWorld,n,uPillar,uFire)*paint;
    gl_FragColor = vec4(applyWorldFog(lit,uFog,uDensity,vDepth),1.);
  }
`;

export class ReedsSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  private readonly material:THREE.ShaderMaterial;
  constructor(textures:PaintTextures) {
    this.group.name = 'ReedsSystem';
    this.material = new THREE.ShaderMaterial({
      name:'YamSuphReedsMaterial',vertexShader,fragmentShader,side:THREE.DoubleSide,
      uniforms:{
        uBrush:{value:textures.brushRelief},uTime:{value:0},uWind:{value:0},uMotion:{value:1},
        uKey:{value:new V()},uLight:{value:new THREE.Color()},uSky:{value:new THREE.Color()},
        uGround:{value:new THREE.Color()},uSun:{value:new V()},uPillar:{value:new V()},
        uFog:{value:new THREE.Color()},uDawn:{value:0},uFire:{value:0},uDensity:{value:0}
      }
    });
    const cells = new Map<string,ReedCell>();
    const rng = createRng(SEEDS.SCENERY,500);
    const clump = (x:number,s:number,r:number,short=false)=>{
      const hollow = s>218, east = s>100;
      const phase = rng()*TAU;
      for (let i=0;i<(hollow?23:19);i++) {
        const angle = rng()*TAU, d = r*Math.sqrt(rng());
        const px = x+d*Math.sin(angle);
        const ps = clamp(s+d*Math.cos(angle),hollow?223:east?179.3:-4.2,hollow?228:east?184.2:0.7);
        if (!east && Math.hypot(px+9,ps+2)<4) continue;
        if (hollow && feet.some(([fx,fs])=>Math.hypot(px-fx,ps-fs)<1.38)) continue;
        const slope = px/(ps-210);
        const window = hollow && slope>-.69 && slope<.32;
        const max = window?1.08:short?1.3:hollow?2.18:2.45;
        const height = max*lerp(i<2?0.76:0.34,1,rng());
        // 24 m station grid keeps West/East/Hollow frustum culling crisp while cutting draw calls 3x.
        const key = `${Math.floor(px/24)}_${Math.floor((ps+(east?6:5))/24)}`;
        let cell = cells.get(key);
        if (!cell) cells.set(key,cell=new ReedCell());
        cell.add(px,ps,height,phase+rng()*0.69,rng()*TAU,i);
      }
    };
    for (const east of [false,true]) for (const side of [-1,1]) {
      const inner = !east && side<0?13.6:9.6;
      for (let i=0;i<22;i++) {
        clump(side*lerp(inner,34,(i+rng())/22),east?179.3+4.9*rng():-4.2+4.9*rng(),0.52+rng()*0.56);
      }
      clump(side*(east?8.3:side<0?13.8:8),east?181.5:-3.9,0.42,true);
    }
    for (let i=0;i<32;i++) {
      const x = lerp(-11.6,6.7,(i+rng())/32);
      // A low golden band behind the dancers, with taller, closer wings.
      clump(x,x<-9.6||x>4.5?223.4+4*rng():226.99+0.94*rng(),0.49+0.28*rng());
    }
    for (const [key,cell] of cells) {
      const mesh = new THREE.Mesh(cell.finish(),this.material);
      mesh.name = `ReedCell_${key}`;
      mesh.frustumCulled = true;
      this.group.add(mesh);
    }
  }

  update(state:SimulationState,_camera:THREE.PerspectiveCamera) {
    const u = this.material.uniforms, p = state.photometrics;
    u.uTime.value = state.t;
    u.uMotion.value = state.reducedMotion?0:1;
    u.uWind.value = state.reducedMotion?0:state.wind;
    u.uDawn.value = state.dawn;
    u.uKey.value.copy(p.keyDir);
    u.uLight.value.copy(p.keyColor).multiplyScalar(p.keyIntensity);
    u.uSky.value.copy(p.hemiSky).multiplyScalar(p.hemiIntensity);
    u.uGround.value.copy(p.hemiGround).multiplyScalar(p.hemiIntensity);
    u.uSun.value.copy(state.sunDir);
    u.uPillar.value.copy(state.pillar.foot);
    u.uFire.value = (1-state.pillar.baseLift*0.85)*(1-state.pillar.dissolve)
      *(1-0.75*smoothstep(0.6,1,state.dawn));
    u.uFog.value.copy(p.fogColor);
    u.uDensity.value = p.fogDensity;
  }
  dispose() {
    for (const mesh of this.group.children) if (mesh instanceof THREE.Mesh) mesh.geometry.dispose();
    this.material.dispose();
  }
}
