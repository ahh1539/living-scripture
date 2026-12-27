import * as THREE from 'three';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import { createRng, TAU } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { SEEDS, hitTime, openAt, type SimulationState } from '../core/worldContract.ts';
import { SEA_KINEMATICS_GLSL } from './seaWalls.ts';

const fields = /* glsl */ `
${GLSL_COMMON}
varying vec2 vUV;
varying vec4 vPaint; // coverage, seed, ridge light, vapour
varying float vDepth;
uniform float uWind,uDawn;
`;
const vertex = /* glsl */ `
${fields}
${SEA_KINEMATICS_GLSL}
attribute vec4 a, b;

// Align a tapered dab to the projected flight, including when looking up.
vec3 billboard(vec3 center,vec2 size,vec3 velocity) {
  vec2 dir=(mat3(viewMatrix)*velocity).xy;
  dir=length(dir)>.001 ? normalize(dir) : vec2(1.,0.);
  vec2 delta=mat2(dir,vec2(-dir.y,dir.x))*(position.xy*size);
  return center+vec3(dot(viewMatrix[0].xy,delta),dot(viewMatrix[1].xy,delta),dot(viewMatrix[2].xy,delta));
}
void main(){
  vec3 clock=seaClock(0.),pos=vec3(0.);
  float t=clock.x, s=a.x, side=a.y, seed=a.z;
  float alpha=0.,light=0.,mist=0.;
  vUV=uv;
  #if defined(CREST)
    // Four independent bands per side follow the same analytic rolled lip.
    s=180.*uv.x;
    Station st=stationAt(s,clock);
    vec3 lip=crest(s,side,clock), tangent;
    float pressure=crestPressure(s,side,clock,lip,tangent);
    float peak=vnoise2(vec2(s*.47+seed,t*.36));
    float load=sat(.81*pressure+.65*peak+.46*st.meet-.18);
    float fall=1.-uv.y;
    float len=b.x*(.21+.88*load)*(.47+.72*peak);
    pos=wallAt(s,a.w,side,clock);
    pos.x-=side*(.04+b.y*sqrt(fall)*(.4+.6*load));
    pos.y+=len*(mix(.33,.01,b.z)-fall*fall);
    pos.z+=fall*fall*(.14+.62*b.z)*(.64+tangent.y);
    alpha=smoothstep(.06,.31,st.edge)*smoothstep(.12,.41,st.rise)
      *(1.-smoothstep(0.,.36,st.flood))*smoothstep(.19,.81,load);
    mist=b.z; light=load;
    vUV.x=s;
  #elif defined(FRINGE)
    float across=2.*uv.y-1.;
    float lap=.24*sin(16.*uv.x-t+seed)+.19*sin(57.*uv.x+t*.57);
    if(a.w<.5) {
      s=180.*uv.x;
      Station st=stationAt(s,clock);
      pos=wallAt(s,0.,side,clock);
      pos.x+=side*(across*.71-.39+lap);
      pos.y=bedHeight(s)+bedReliefAt(pos.x,s)+.066;
      alpha=smoothstep(.12,.56,st.rise)*(1.-smoothstep(.27,.94,st.meet));
    } else {
      float x=230.*(uv.x-.5);
      s=a.x+side*(.49+across*.61+lap);
      Station st=stationAt(s,clock);
      pos=vec3(x,max(0.,bedHeight(s)+bedReliefAt(x,s))+.047,-s);
      alpha=smoothstep(-.7,1.,abs(x)-rimXAt(sign(x),s)*st.rise)
            *(1.-smoothstep(81.,115.,abs(x)));
      s=x;
    }
    vUV.x=s;
    light=.49;
  #elif defined(SPRAY)
    float phase=t/a.w+seed, f=fract(phase), age=f*a.w;
    s+=1.26*(hash21(vec2(floor(phase),s))-.5);
    vec3 start=seaClock(age);
    Station st=stationAt(s,start);
    vec3 lip=crest(s,side,start),tangent;
    float pressure=crestPressure(s,side,start,lip,tangent);
    vec3 vel=vec3(-side*b.x,b.y,b.z+uWind*2.45)+.36*crestVelocity(s,side,age);
    vel.y+=1.82*pressure;
    vec3 center=lip+age*vel-vec3(0.,4.905*age*age,0.);
    vel.y-=9.81*age;
    float size=b.w*(.77+.54*sin(PI*f));
    pos=billboard(center,size*vec2(min(3.5,1.+length(vel)*.21),1.),vel);
    alpha=smoothstep(.09,.41,st.edge)*smoothstep(.24,.68,st.rise)
      *(1.-smoothstep(0.,.36,st.flood))*smoothstep(0.,.09,f)*(1.-smoothstep(.56,1.,f))
      *(.36+.62*pressure)*smoothstep(.18,1.7,center.y-st.bed);
    light=seed;
  #elif defined(MIST)
    float f=fract(seed+t*.083*(1.-uReducedMotion*.47));
    s-=f*(2.2+uWind*3.);
    Station st=stationAt(s,clock);
    float h=(b.z+7.2*f)/max(1.,st.height);
    vec3 center=wallAt(s,min(h,.65),side,clock);
    center.x-=side*(a.w+.51*sin(t*.42+seed*TAU));
    pos=billboard(center,b.xy,vec3(0.,.14,1.));
    alpha=.071*smoothstep(.23,.72,st.rise)*smoothstep(.21,.78,st.edge)
      *(1.-smoothstep(.07,.65,st.meet))*smoothstep(0.,.27,f)*(1.-smoothstep(.54,1.,f));
    mist=1.;
  #elif defined(FAN)
    // Each cross-section opens into a crown. The leading wave is made of
    // real curved sheets, visible edge-on from either end of the crossing.
    float dt=uCloseTime-hitTimeAt(s)-.25*fract(seed*2.17);
    float edge=edgeFactor(s), v=uv.y, x=2.*uv.x-1.;
    vec3 lip=crest(s,sign(side),clock);
    float arc=smoothstep(-.12,.51,dt)*(1.-smoothstep(.55,2.8,dt));
    float curl=sin(4.*x+seed+v*3.+dt*2.);
    float lobe=.5+.5*cos(10.*x+seed+1.4*dt);
    float crown=1.-.19*x*x-.21*lobe*lobe;
    float spread=(.85+v*(5.6+7.7*arc)+.73*curl*v)*edge;
    pos=lip+vec3(x*spread+v*side*(.28+.72*arc),
      edge*(-.29+v*(.29+15.9*arc*crown)),v*v*(1.68*curl+side*.72));
    alpha=smoothstep(.05,.44,edge)*smoothstep(-.12,.17,dt)*(1.-smoothstep(.82,2.8,dt))*.73;
    light=1.-smoothstep(.01,.18,abs(dt));
  #elif defined(PLUME)
    float dt=uCloseTime-hitTimeAt(s),age=max(0.,dt-b.z);
    float edge=edgeFactor(s);
    vec3 lip=crest(s,sign(side),clock);
    float rise=smoothstep(0.,.52,age)*(1.-smoothstep(.58,2.8,age));
    mist=smoothstep(1.56,3.37,age);
    float spread=side*(.64+12.9*smoothstep(0.,1.29,age)+mist*2.2);
    float y=lip.y+15.*edge*a.w*rise;
    vec3 center=vec3(lip.x+spread*edge,mix(y,1.6+2.2*a.w,mist),-s+age*.59);
    float roll=seed*TAU+age*b.w;
    float grow=(.53+.69*smoothstep(.04,1.17,age)+mist*.63)*edge;
    vec2 offset=rot2(roll)*position.xy*b.xy*grow;
    pos=center+vec3(dot(viewMatrix[0].xy,offset),dot(viewMatrix[1].xy,offset),dot(viewMatrix[2].xy,offset));
    light=(1.-smoothstep(.01,.18,abs(dt)))+.41*a.w;
    alpha=smoothstep(-.18,.12,dt-b.z)*smoothstep(.06,.47,edge)
         *mix(.71,.125,mist)*(1.-smoothstep(2.8,6.,dt));
  #elif defined(BURST)
    float age=uCloseTime-hitTimeAt(s)-a.w;
    float f=sat(age/b.z), edge=edgeFactor(s);
    vec3 vel=vec3(b.x,b.y*sqrt(edge),side*2.56);
    vec3 center=crest(s,side,seaClock(max(0.,age)))+age*vel-vec3(0.,4.905*age*age,0.);
    vel.y-=9.81*age;
    pos=billboard(center,b.w*vec2(1.+.157*length(vel),1.),vel);
    alpha=.92*smoothstep(0.,.09,f)*(1.-smoothstep(.51,1.,f))*smoothstep(.09,.41,edge);
    light=seed;
  #endif
  vec4 mv=viewMatrix*vec4(pos,1.);
  vDepth=-mv.z;
  vPaint=vec4(alpha*smoothstep(1.,5.,vDepth),seed,light,mist);
  gl_Position=projectionMatrix*mv;
  #if defined(SPRAY) || defined(BURST) || defined(PLUME) || defined(FAN)
    if(alpha<.0001) gl_Position=vec4(2.,2.,2.,1.);
  #endif
}`;

const fragment = /* glsl */ `
${fields}
uniform sampler2D uCurl,uBrush,uDrop,uSoft;
uniform float uTime,uDensity;
uniform vec3 uFog;
void main(){
  float alpha=vPaint.x, seed=vPaint.y, light=vPaint.z, vapour=vPaint.w;
  vec3 gold=vec3(1.24,.824,.339), ivory=vec3(.903,.957,.78);
  vec3 pigment=mix(vec3(.49,.87,.94),gold,uDawn*(.37+.57*light));
  #if defined(CREST) || defined(FRINGE)
    vec2 q=vec2(vUV.x*.094+seed,vUV.y*.35+uTime*.119);
    vec2 g=sampleCurl(uCurl,q*.26+vec2(.012*uTime,0.));
    float field=texture2D(uCurl,q+.075*g).r;
    vec4 dab=texture2D(uBrush,mix(q,q.yx,vapour)+g*.049);
    float torn=smoothstep(.36,.77,field*.68+dab.r*.57);
    float ridge=smoothstep(.38,.89,dab.g*.49+dab.b*.53+light*.29);
    alpha*=torn*(1.-smoothstep(.21,1.,abs(vUV.y*2.-1.)))*(.86-.39*vapour);
    pigment=mix(vec3(.094,.392,.39),ivory,ridge);
    pigment=mix(pigment,vec3(.014,.185,.31),vapour*(1.-.71*ridge));
    pigment=mix(pigment,gold,uDawn*ridge*.76);
  #elif defined(MIST)
    vec2 q=vUV*vec2(.52,.26)+vec2(seed*7.,-uTime*.038);
    float wisp=texture2D(uCurl,q+.12*sampleCurl(uCurl,q*.45)).r;
    alpha*=texture2D(uSoft,vUV).a*(.24+.76*wisp);
    pigment=mix(vec3(.16,.49,.59),vec3(.86,.49,.33),uDawn);
  #elif defined(SPRAY) || defined(BURST)
    vec4 paint=texture2D(uDrop,vUV);
    alpha*=paint.a;
    #ifdef BURST
      pigment=mix(ivory,gold,.28+.47*light);
    #endif
    pigment*=.71+.42*paint.r+.29*light;
  #else
    vec2 q=vUV+vec2(seed,-.21*uTime);
    vec2 curl=sampleCurl(uCurl,q*.27);
    vec4 paint=texture2D(uBrush,q.yx*.54+.092*curl);
    float load=texture2D(uCurl,.72*q+.087*curl).r;
    float ridge=smoothstep(.29,.88,paint.r+.48*paint.b);
    #if defined(FAN)
      float margin=smoothstep(0.,.15,vUV.x)*(1.-smoothstep(.85,1.,vUV.x));
      alpha*=margin*(1.-smoothstep(.71,1.,vUV.y+.29*(load-.47)))
             *smoothstep(.23,.82,load+.35*paint.g);
    #else
      float soft=texture2D(uSoft,vUV).a;
      float dab=texture2D(uDrop,vUV).a;
      alpha*=mix(soft*.64+dab*.48,soft,vapour)*(.36+.91*load);
    #endif
    pigment=mix(vec3(.034,.124,.23),mix(ivory,gold,.29+.45*load),
      sat(.13+.69*vUV.y+.47*ridge));
    pigment=mix(pigment+gold*.51*light,vec3(.31,.33,.59),vapour);
  #endif
  if(alpha<.002) discard;
  gl_FragColor=vec4(applyWorldFog(pigment,uFog,uDensity,vDepth),sat(alpha));
}`;

type Effect = 'CREST'|'FRINGE'|'SPRAY'|'MIST'|'FAN'|'PLUME'|'BURST';
type Params = [number,number,number,number,number,number,number,number];

export class SeaEffectsSystem implements WorldSubsystem {
  readonly group=new THREE.Group();
  private readonly batches=new Map<Effect,THREE.InstancedMesh<THREE.BufferGeometry,THREE.ShaderMaterial>>();
  private readonly sources=new Map<Effect,Params[]>();
  private densityScale = 1.0;

  setDensityScale(scale: number) {
    this.densityScale = Math.max(0.4, Math.min(1.0, scale));
  }

  constructor(textures: PaintTextures) {
    this.group.name='SeaEffectsSystem';
    const uniforms={
      uTime:{value:0}, uPartingTime:{value:0}, uPartingLatched:{value:0},
      uCloseTime:{value:0}, uCloseActive:{value:0}, uReducedMotion:{value:0},
      uWind:{value:0},uDawn:{value:0},uDensity:{value:0},uFog:{value:new THREE.Color()},
      uCurl:{value:textures.curlData},uBrush:{value:textures.brushRelief},
      uDrop:{value:textures.brushParticle},uSoft:{value:textures.softParticle},
    };
    const add=(kind:Effect,name:string,count:number,order:number,
      generate:(i:number,side:number)=>Params,cols=1,rows=1)=>{
      const g=new THREE.PlaneGeometry(1,1,cols,rows);
      const first=new Float32Array(count*4),second=new Float32Array(count*4);
      const source:Params[]=[];
      this.sources.set(kind,source);
      for(let i=0;i<count;i++) {
        const params=generate(i,i%2===0?-1:1);
        source.push(params);
        first.set(params.slice(0,4),4*i);
        second.set(params.slice(4),4*i);
      }
      g.setAttribute('a',new THREE.InstancedBufferAttribute(first,4));
      g.setAttribute('b',new THREE.InstancedBufferAttribute(second,4));
      const m=new THREE.ShaderMaterial({
        name,defines:{[kind]:1},uniforms,vertexShader:vertex,fragmentShader:fragment,
        transparent:true,depthTest:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
      });
      const mesh=new THREE.InstancedMesh(g,m,count);
      mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,15,-90),kind==='FRINGE'?151:116);
      mesh.renderOrder=order;
      mesh.name=name;
      mesh.userData={paintClass:'fine',paintRelief:.51,bloomWeight:0};
      this.batches.set(kind,mesh);
      this.group.add(mesh);
    };
    const rng=createRng(SEEDS.SCENERY,903);
    const bands=[
      [.948,.53,.32,0],[.997,4.83,1.19,1],[.986,2.38,.69,1],[1,1.06,.91,0],
    ];
    add('CREST','SeaCrestFoamRibbons',8,5,(i,side)=>{
      const [u,len,width,veil]=bands[i>>1];
      return [0,side,1.31+i*4.735,u,len,width,veil,0];
    },300,3);
    add('FRINGE','SeaShorelineFoamFringe',4,4,(i,side)=>
      [i===2?180:0,side,3.4*i,i>>1,0,0,0,0],216,2);
    add('SPRAY','SeaWallSprayDroplets',2400,6,(_,side)=>[
      3+174*rng(),side,rng(),1.14+1.13*rng(),.43+1.59*rng(),
      1.59+3.62*rng(),2.6*rng()-1.14,.054+.153*rng()**1.46,
    ]);
    add('MIST','SeaCorridorMistCards',112,7,(i,side)=>[
      10+160*(i+rng())/112,side,rng(),1.21+2.47*rng(),3.48+4.61*rng(),
      2.14+2.96*rng(),.21+3.72*rng(),0,
    ]);
    add('FAN','SeaImpactCurtain',108,8,(i,side)=>
      [4+172*(i+.5)/108,side,TAU*rng(),0,0,0,0,0],8,5);
    add('PLUME','SeaClosingImpactPlume',384,9,(i,side)=>[
      4+172*(i+rng())/384,side*rng(),rng(),i%6===0?1:.15+.84*rng(),
      3.6+4.4*rng(),3.3+4.7*rng(),i%6===0?0:.32*rng(),side*(.17+.28*rng()),
    ]);
    add('BURST','SeaClosingImpactBurst',1750,10,(_,side)=>[
      5+170*rng(),side,rng(),.79*rng(),-11.4+22.8*rng(),9.1+9.5*rng(),
      2.14+1.18*rng(),.109+.32*rng()**1.25,
    ]);
  }

  update(state: SimulationState, _camera: THREE.PerspectiveCamera) {
    this.group.visible=state.phase!=='hub';
    const u=this.batches.get('FRINGE')!.material.uniforms;
    u.uTime.value=state.t;
    u.uPartingTime.value=state.partingTime;
    u.uPartingLatched.value=Number(state.partingLatched);
    u.uCloseTime.value=state.closeTime;
    u.uCloseActive.value=Number(state.closeActive);
    u.uReducedMotion.value=Number(state.reducedMotion);
    u.uWind.value=state.wind;
    u.uDawn.value=state.dawn;
    u.uDensity.value=state.photometrics.fogDensity;
    u.uFog.value.copy(state.photometrics.fogColor);
    const raised=openAt(180,state.partingTime,state.partingLatched)>.001
      && (!state.closeActive || state.closeTime<12.5);
    const collision=state.closeActive && state.closeTime>4.25 && state.closeTime<14.25;
    for(const [kind,mesh] of this.batches) {
      mesh.visible=kind==='FRINGE' || (kind==='PLUME'||kind==='BURST'||kind==='FAN'?collision:raised);
      if(!mesh.visible || kind==='CREST') continue;
      const source=this.sources.get(kind)!;
      const a=mesh.geometry.getAttribute('a') as THREE.InstancedBufferAttribute;
      const b=mesh.geometry.getAttribute('b') as THREE.InstancedBufferAttribute;
      let count=0,dirty=false;
      const isDensityScaled = kind==='SPRAY'||kind==='BURST';
      const baseLimit = (state.reducedMotion && isDensityScaled) ? source.length/2 : source.length;
      const limit = isDensityScaled ? Math.max(1, Math.round(baseLimit * this.densityScale)) : baseLimit;
      for(let i=0;i<limit;i++) {
        const p=source[i], s=p[0], age=state.closeTime-hitTime(s);
        if(kind==='FRINGE' && !raised && i<2) continue;
        if(kind==='FAN' && (age<-.12 || age>3.05)) continue;
        if(kind==='PLUME' && (age<p[6]-.18 || age>6)) continue;
        if(kind==='BURST' && (age<p[3] || age>p[3]+p[6])) continue;
        if(kind==='SPRAY'||kind==='MIST') {
          if(openAt(s+1,state.partingTime,state.partingLatched)<.12) continue;
          if(state.closeActive && age>(kind==='SPRAY'?p[3]+1.3:0)) continue;
        }
        if(a.getX(count)!==Math.fround(s) || a.getZ(count)!==Math.fround(p[2])) {
          a.setXYZW(count,p[0],p[1],p[2],p[3]);
          b.setXYZW(count,p[4],p[5],p[6],p[7]);
          dirty=true;
        }
        count++;
      }
      if(dirty) a.needsUpdate=b.needsUpdate=true;
      mesh.count=count;
      mesh.visible=count>0;
    }
  }
  dispose() {
    for(const mesh of this.batches.values()) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    this.group.clear();
    this.batches.clear();
  }
}
