import * as THREE from 'three';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import { smoothstep } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import type { SimulationState } from '../core/worldContract.ts';

// One continuous strip per side. Column 32 belongs to both the lip and roof.
// The first 24 m of roof and all 180 m of channel resolve the short swells.
const FACE = 32, NEAR = 24, FAR = 12, ROWS = 360;
function strip(side: number) {
  const stride = FACE + NEAR + FAR + 1;
  const pos = new Float32Array((ROWS + 1) * stride * 3);
  const index = new Uint16Array(ROWS * (stride - 1) * 6);
  let k = 0;
  for (let i = 0; i <= ROWS; i++) {
    for (let j = 0; j < stride; j++) {
      const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
      const u = Math.min(1, j / FACE), r = Math.max(0, j - FACE);
      pos[3 * a] = u + .105 * Math.sin(Math.PI * u); // finer around the rolled lip
      const near = Math.min(1, r / NEAR);
      const far = Math.max(0, r - NEAR) / FAR;
      pos[3 * a + 1] = 24 * near * (.65 + .35 * near) + 16 * far + 360 * far ** 3;
      pos[3 * a + 2] = i * 180 / ROWS;
      if (i === ROWS || j === stride - 1) continue;
      index.set(side > 0 ? [a,b,c,b,d,c] : [a,c,b,b,c,d], k);
      k += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

// Time tuple = chapter, parting, closing. Spray can rewind all three clocks to
// its launch frame. The latched/active flags are shared by every sea pass.
export const SEA_KINEMATICS_GLSL = /* glsl */ `
uniform float uTime, uPartingTime, uPartingLatched, uCloseTime, uCloseActive, uReducedMotion;
vec3 seaClock(float age) {
  return vec3(uTime-age,max(0.,uPartingTime-age),max(0.,uCloseTime-age));
}
struct Station { float bed; float height; float edge; float rise; float meet; float flood; };
Station stationAt(float s,vec3 clock) {
  float m=meetAt(s,clock.z,uCloseActive);
  float f=floodAt(s,clock.z,uCloseActive);
  return Station(min(0.,bedHeight(s)),wallHeightAt(s),
    edgeFactor(s),openAt(s,clock.y,uPartingLatched)*(1.-f),m,f);
}
float quiet(float s,float ct) {
  float h=hitTimeAt(s);
  return uCloseActive*smoothstep(h,h+6.,ct);
}
vec2 rings(vec2 xz,float ct) {
  float t=max(0.,ct-4.5);
  vec2 r=t*vec2(2.4,3.1);
  vec2 d=length(xz+vec2(0.,90.))-r;
  return exp(-d*d*vec2(.38,.25)-.012*r)*smoothstep(.6,2.8,t)*uCloseActive;
}
void swell(vec2 q,float t,vec2 dir,float lambda,float amp,float steep,float phase,
           float weight,inout vec3 p,inout vec3 dx,inout vec3 dz) {
  vec2 d=normalize(dir);
  float k=TAU/lambda, a=k*dot(d,q)-sqrt(9.81*k)*t+phase;
  float c=cos(a)*weight, v=sin(a)*weight;
  p+=vec3(d.x*steep*c/k,amp*v,d.y*steep*c/k);
  vec3 slope=vec3(-d.x*steep*v,amp*k*c,-d.y*steep*v);
  dx+=d.x*slope; dz+=d.y*slope;
}
vec3 openSeaJacobian(vec2 xz,float t,float run,out vec3 dx,out vec3 dz,out float compression) {
  vec3 p=vec3(0.); dx=vec3(1,0,0); dz=vec3(0,0,1);
  // All waves see the same signed, undisplaced domain. Sum steepness = .73.
  float wind=fbm2(.041*xz+vec2(7.39,-.019*t))-.47;
  vec2 q=xz+vec2(.48,.82)*wind;
  float shortW=1.-smoothstep(22.,29.,run), mid=1.-smoothstep(24.,50.,run);
  swell(q,t,vec2(.18,1),20.3,.30,.21,.7,1.-smoothstep(34.,118.,run),p,dx,dz);
  swell(q,t,vec2(-.52,1),11.7,.22,.18,2.9,mid,p,dx,dz);
  swell(q,t,vec2(.79,.6),6.8,.13,.14,4.4,shortW,p,dx,dz);
  swell(q,t,vec2(-1,.2),3.93,.07,.09,1.8,shortW,p,dx,dz);
  swell(q,t,vec2(.34,-.9),2.73,.035,.055,5.1,shortW,p,dx,dz);
  swell(q,t,vec2(-.23,.94),8.47,.075,.055,3.2,mid,p,dx,dz);
  compression=1.-(dx.x*dz.z-dx.z*dz.x);
  return p;
}
vec3 openSea(vec2 xz,float t,float run,out vec3 n,out float compression) {
  vec3 dx,dz;
  vec3 p=openSeaJacobian(xz,t,run,dx,dz,compression);
  n=normalize(cross(dz,dx));
  return p;
}
// The same surface is evaluated at u=1 for the shoulder, spray, veils and
// collision. Side-dependent terms vanish exactly at contact. The foot follows
// the bed while the upper current accelerates ahead of the lower face.
vec3 seaPoint(float s,float u,float run,float side,vec3 clock,Station p,
              out float compression,out vec3 waveNormal) {
  float t=clock.x, amp=1.-.42*uReducedMotion;
  float pwr=p.edge*p.rise, gap=1.-p.meet;
  float key=side*3.81, k=s+key;
  float furrow=.61*sin(.69*k+.84*sin(.32*k+u*6.)-t*.65+u*5.)
              +.27*sin(1.43*k+.52*t-9.*u)+.095*sin(3.12*k+u*13.-1.15*t);
  float flutes=.052*sin(5.63*k+.8*sin(k+u*11.)+.87*t-6.*u);
  float hook=smoothstep(.68,1.,u);
  float shoulder=.74*sin(.58*k-.89*t)+.4*sin(1.21*k+1.6*t)+.16*sin(2.39*k-t);
  float inset=(.84*sin(PI*u)+hook*(2.72+.68*sin(.83*k-t*.47))
              +amp*(furrow+flutes)*smoothstep(0.,.19,u));
  float x=side*((rimXAt(side,s)*p.rise-pwr*inset)*gap*(1.+p.meet*.86*(1.-u))+run);
  float arch=2.4*sin(PI*p.meet)*smoothstep(.28,1.,u);
  float top=(p.bed+p.height)*p.rise;
  float y=mix(p.bed,top,u)+pwr*(arch+gap*amp*shoulder*smoothstep(.76,1.,u));
  // Bury only the bottom edge to absorb interpolation across terrain triangles.
  if(u<.28) y+=(bedReliefAt(x,s)-.12)*(1.-smoothstep(0.,.28,u));
  y*=1.-smoothstep(9.,43.,run);
  float r=run/1.25;
  y+=pwr*gap*.92*r*exp(1.-r);
  compression=0.; waveNormal=vec3(0,1,0);
  if(u>=1.) {
    vec2 xz=vec2(x,-s);
    float shore=smoothstep(0.,8.,min(s,180.-s));
    float weight=shore*amp*(1.-.965*quiet(s,clock.z))*mix(1.,smoothstep(0.,7.,run),p.rise);
    vec3 d=openSea(xz,t,run,waveNormal,compression)*weight;
    compression*=weight;
    d.xz*=smoothstep(0.,4.,run);
    float dt=clock.y-(2.8+(180.-s)/20.);
    d.y+=shore*(dot(rings(xz,clock.z),vec2(.052,.041))*p.flood
       -.25*exp(-dt*dt/.22-x*x/8.5)*(1.-uPartingLatched));
    return vec3(x,y,-s)+d;
  }
  return vec3(x,y,-s);
}
vec3 wallAt(float s,float u,float side,vec3 clock) {
  float c; vec3 n;
  return seaPoint(s,u,0.,side,clock,stationAt(s,clock),c,n);
}
vec3 crest(float s,float side,vec3 clock) { return wallAt(s,1.,side,clock); }
vec3 crestVelocity(float s,float side,float age) {
  return (crest(s,side,seaClock(age))-crest(s,side,seaClock(age+.06)))/.06;
}
float crestPressure(float s,float side,vec3 clock,vec3 lip,out vec3 tangent) {
  vec3 a=crest(s-.52,side,clock), b=crest(s+.52,side,clock);
  tangent=normalize(b-a);
  vec3 bend=2.*lip-a-b;
  return smoothstep(-.06,.58,bend.y-side*bend.x*.64);
}
`;

const varyings = /* glsl */ `
varying vec3 vPos, vN;
varying vec4 vField; // u, distance beyond lip, station, compression
varying vec4 vLife;  // rise, meet, flood, shore
varying float vDepth;
uniform float uSigma;
`;
const vertexShader = /* glsl */ `
${GLSL_COMMON}
${SEA_KINEMATICS_GLSL}
${varyings}
vec3 adjacent(float s,float u,float r,vec3 clock) {
  vec3 n; float c;
  return seaPoint(s,u,r,uSigma,clock,stationAt(s,clock),c,n);
}
vec3 baseRoofPoint(float s,float run,vec3 clock,Station p) {
  float t=clock.x, amp=1.-.42*uReducedMotion;
  float pwr=p.edge*p.rise, gap=1.-p.meet;
  float key=uSigma*3.81, k=s+key;
  float furrow=.61*sin(.69*k+.84*sin(.32*k+6.)-t*.65+5.)
              +.27*sin(1.43*k+.52*t-9.)+.095*sin(3.12*k+13.-1.15*t);
  float flutes=.052*sin(5.63*k+.8*sin(k+11.)+.87*t-6.);
  float shoulder=.74*sin(.58*k-.89*t)+.4*sin(1.21*k+1.6*t)+.16*sin(2.39*k-t);
  float inset=2.72+.68*sin(.83*k-t*.47)+amp*(furrow+flutes);
  float x=uSigma*((rimXAt(uSigma,s)*p.rise-pwr*inset)*gap+run);
  float y=(p.bed+p.height)*p.rise+pwr*(2.4*sin(PI*p.meet)+gap*amp*shoulder);
  y*=1.-smoothstep(9.,43.,run);
  float r=run/1.25;
  y+=pwr*gap*.92*r*exp(1.-r);
  return vec3(x,y,-s);
}
void main() {
  float s=position.z,u=position.x,r=position.y;
  vec3 clock=seaClock(0.);
  Station p=stationAt(s,clock);
  float compression; vec3 normalWave;
  vec3 ds, du;
  if(u>=1. && r>0.) {
    vec3 bPos=baseRoofPoint(s,r,clock,p);
    vec2 xz=vec2(bPos.x,-s);
    float amp=1.-.42*uReducedMotion;
    float shore=smoothstep(0.,8.,min(s,180.-s));
    float baseW=shore*amp*(1.-.965*quiet(s,clock.z));
    float weight=baseW*mix(1.,smoothstep(0.,7.,r),p.rise);
    float hScale=smoothstep(0.,4.,r);
    vec3 wDx, wDz;
    vec3 wave=openSeaJacobian(xz,clock.x,r,wDx,wDz,compression);
    vec3 d=wave*weight;
    compression*=weight;
    d.xz*=hScale;
    float dt=clock.y-(2.8+(180.-s)/20.);
    d.y+=shore*(dot(rings(xz,clock.z),vec2(.052,.041))*p.flood
       -.25*exp(-dt*dt/.22-bPos.x*bPos.x/8.5)*(1.-uPartingLatched));
    vPos=bPos+d;
    // Exact analytic tangent combination on the open-sea roof: 1 openSea() instead of 5.
    Station pP=stationAt(s+.115,clock), pM=stationAt(s-.115,clock);
    vec3 bDs=baseRoofPoint(s+.115,r,clock,pP)-baseRoofPoint(s-.115,r,clock,pM);
    float rLo=max(0.,r-.115);
    vec3 bDr=baseRoofPoint(s,r+.115,clock,p)-baseRoofPoint(s,rLo,clock,p);
    float drSpan=r+.115-rLo;
    vec3 dWaveDx=(wDx-vec3(1.,0.,0.))*weight; dWaveDx.xz*=hScale;
    vec3 dWaveDz=(wDz-vec3(0.,0.,1.))*weight; dWaveDz.xz*=hScale;
    float wSPlus=smoothstep(0.,8.,min(s+.115,180.-(s+.115)))*amp*(1.-.965*quiet(s+.115,clock.z))*mix(1.,smoothstep(0.,7.,r),pP.rise);
    float wSMinus=smoothstep(0.,8.,min(s-.115,180.-(s-.115)))*amp*(1.-.965*quiet(s-.115,clock.z))*mix(1.,smoothstep(0.,7.,r),pM.rise);
    vec3 dwDs=wave*(wSPlus-wSMinus); dwDs.xz*=hScale;
    float wRPlus=baseW*mix(1.,smoothstep(0.,7.,r+.115),p.rise);
    float wRMinus=baseW*mix(1.,smoothstep(0.,7.,rLo),p.rise);
    float hRPlus=smoothstep(0.,4.,r+.115), hRMinus=smoothstep(0.,4.,rLo);
    vec3 dwDr=vec3(wave.x*(wRPlus*hRPlus-wRMinus*hRMinus),
                   wave.y*(wRPlus-wRMinus),
                   wave.z*(wRPlus*hRPlus-wRMinus*hRMinus));
    ds=bDs+dWaveDx*bDs.x+dWaveDz*bDs.z+dwDs;
    du=bDr+dWaveDx*bDr.x+dwDr;
    if(drSpan<.229) du*=.23/max(drSpan,1e-4);
  } else {
    vPos=seaPoint(s,u,r,uSigma,clock,p,compression,normalWave);
    ds=adjacent(s+.115,u,r,clock)-adjacent(s-.115,u,r,clock);
    if(u<1.) {
      float cTmp; vec3 nTmp;
      du=seaPoint(s,min(1.,u+.005),0.,uSigma,clock,p,cTmp,nTmp)
        -seaPoint(s,max(0.,u-.005),0.,uSigma,clock,p,cTmp,nTmp);
    } else {
      vec3 outwards=adjacent(s,1.,.115,clock)-vPos;
      float cTmp; vec3 nTmp;
      vec3 inward=vPos-seaPoint(s,.995,0.,uSigma,clock,p,cTmp,nTmp);
      du=mix(vec3(.23*uSigma,-.23*uSigma*normalWave.x/max(normalWave.y,.2),0.),
             outwards+inward,smoothstep(0.,.24,p.rise*(1.-p.meet)));
    }
  }
  vec3 n=cross(du,ds)*uSigma;
  vN=dot(n,n)>1.e-12 ? normalize(n) : vec3(0,1,0);
  vField=vec4(u,r,s,compression);
  vLife=vec4(p.rise,p.meet,p.flood,p.edge);
  vec4 mv=viewMatrix*vec4(vPos,1.);
  vDepth=-mv.z;
  gl_Position=projectionMatrix*mv;
}`;

const fragmentShader = /* glsl */ `
${GLSL_COMMON}
${SEA_KINEMATICS_GLSL}
${varyings}
uniform sampler2D uCurl, uBrush, uInterior, uInteriorDepth;
uniform float uDawn, uFogDensity, uFire, uHasInterior, uWind;
uniform vec2 uClip;
uniform vec3 uSkyTop,uSkyLow,uMoon,uSun,uKey,uPillar,uFog;
uniform vec3 prussian, teal, cobalt, viridian, mint;

float rippleHeight(vec2 x,float t) {
  vec2 q=(x+.44*sampleCurl(uCurl,.018*x-vec2(0.,.007*t)))*vec2(.047,.093);
  float h=0.,a=.021;
  for(int i=0;i<3;i++){
    h+=a*(texture2D(uCurl,q-vec2(.007,.037)*t).r-.5);
    q=2.07*mat2(.8,.6,-.6,.8)*q+vec2(.27,.61); a*=.44;
  }
  return h;
}
vec3 reliefNormal(vec3 n,float h) {
  vec3 dx=dFdx(vPos),dy=dFdy(vPos),a=cross(dy,n),b=cross(n,dx);
  float det=dot(dx,a);
  vec3 grad=(a*dFdx(h)+b*dFdy(h))*sign(det)/max(abs(det),1.e-10);
  return normalize(n-grad/max(1.,length(grad)/.28));
}
vec4 flowingFoam(vec2 q,vec2 velocity,float t,float seed,vec2 scale) {
  float a=fract(t/6.+seed),b=fract(a+.5);
  vec4 x=texture2D(uBrush,(q-6.*a*velocity)*scale);
  vec4 y=texture2D(uBrush,(q-6.*b*velocity)*scale);
  return mix(y,x,1.-abs(2.*a-1.));
}
vec3 skyReflection(vec3 r,float dab) {
  float h=max(0.,r.y);
  vec3 sky=mix(uSkyLow,uSkyTop,smoothstep(0.,.84,h));
  float bank=(1.-smoothstep(.015,.056+.019*sin(23.*r.x+dab),h))*uDawn;
  float east=smoothstep(-.35,.84,-r.z);
  sky+=mix(vec3(.38,.095,.076),vec3(.88,.40,.093),east)*exp(-h*6.)*uDawn*(.55+.55*dab);
  sky=mix(sky,vec3(.082,.068,.12),.72*bank);
  sky+=vec3(1.,.87,.52)*pow(sat(dot(uMoon,r)),95.)*(1.-smoothstep(.26,.72,uDawn))*1.9;
  sky+=vec3(1.,.71,.27)*pow(sat(dot(uSun,r)),142.)*smoothstep(.38,1.,uDawn)*3.;
  return sky*(.81+.37*dab);
}
vec3 wetLight(vec3 inside,vec3 scatter,vec3 reflected,float nv,float metres,float mask) {
  vec3 tr=exp(-vec3(.30,.085,.065)*clamp(metres,0.,18.));
  float fresnel=.0204+.9796*pow(1.-nv,5.);
  return mix(inside*tr+scatter*(1.-tr),reflected,fresnel*(1.-.79*mask));
}
// Turn neighbouring strokes together around staggered eddies in material space.
// Displacement and its derivative die at the boundary of each turning mass.
vec2 turnCurrent(vec2 q,float t) {
  vec2 cell=floor(q/10.);
  float seed=hash21(cell);
  vec2 d=mod(q,10.)-5.;
  float a=(1.-smoothstep(.1,5.,length(d)))*(2.85+.47*sin(t*.37+seed*TAU));
  return q+rot2(a*sign(seed-.5))*d-d;
}
void main() {
  float u=vField.x,run=vField.y,s=vField.z,t=uTime;
  float rise=vLife.x,meet=vLife.y,flood=vLife.z;
  vec3 v=normalize(cameraPosition-vPos);
  vec3 n=normalize(vN+vec3(0.,.00001,0.));
  vec3 water;
  vec3 ivory=mix(vec3(.76,.88,.77),vec3(1.1,.79,.39),uDawn);
  float calm=quiet(s,uCloseTime);
  if(run>0.) {
    vec2 xz=vec2(vPos.x,-s);
    vec2 q=xz+.7*sampleCurl(uCurl,.012*xz-vec2(0.,.005*t));
    vec4 dab=flowingFoam(q,vec2(.12,.74+uWind),t,.19,vec2(.081,.24));
    vec4 lace=flowingFoam(q,vec2(-.05,.51),t,.53,vec2(.17,.47));
    float chop=rippleHeight(xz,t)+.009*dab.r+.004*lace.g;
    n=reliefNormal(n,chop*(1.-.95*calm)*(1.-.51*uReducedMotion));
    float nv=sat(dot(n,v));
    float shoulder=rise*vLife.w*(1.-smoothstep(0.,5.,run));
    vec3 deep=mix(prussian,cobalt,.16+.48*dab.r);
    deep=mix(deep,viridian,.62*shoulder);
    vec3 reflectSky=skyReflection(reflect(-v,n),mix(dab.r,.52,calm));
    water=mix(deep,reflectSky,min(.97,.13+.24*calm+.71*pow(1.-nv,4.)));
    float pressure=smoothstep(.18,.49,vField.w)*(.44+.56*smoothstep(-.17,.18,n.z));
    float foam=max(pressure,.53*shoulder*(1.-smoothstep(.1,1.8,run)));
    foam=max(foam,(1.-smoothstep(.04,1.4,min(s,180.-s)))*.43);
    water=mix(water,ivory,sat(foam*(smoothstep(.38,.79,dab.r+.43*lace.b)+.13*lace.g))*(1.-calm));
    float dt=uPartingTime-(2.85+(180.-s)/20.);
    water+=mint*exp(-dt*dt/.24-xz.x*xz.x/6.)*(1.-uPartingLatched)*(.57+dab.g);
    water+=ivory*dot(rings(xz,uCloseTime),vec2(.17,.12))*flood;
    water+=vec3(.09,.18,.25)*shoulder*meet*(.38+dab.r);
  } else {
    float close=smoothstep(.05,.55,meet);
    // The backing is evaluated ONLY at fragments of this exact displaced face.
    // Its virtual depth contracts to zero; no back wall, cap or discard seam.
    float backAlpha=(1.-smoothstep(.015,.25,meet))*smoothstep(.56,.97,rise);
    vec2 materialPoint=vec2(s,vPos.y-bedHeight(s));
    vec2 q=materialPoint+vec2(23.41,6.79)*uSigma;
    q+=vec2(1.32*sin(.29*q.y+.18*q.x-.19*t),1.05*sin(.41*q.x+.22*t));
    q=turnCurrent(q-vec2(.057,.21)*t,t);
    q+=.85*sampleCurl(uCurl,q*.011-vec2(0.,.004*t));
    vec2 axis=rot2(1.18*uSigma)*q;
    vec2 flow=vec2(.48+.45*u+.95*(1.-rise),.097*uSigma);
    vec4 cut=flowingFoam(axis,flow,t,.14*uSigma,vec2(.051,.081));
    vec4 scoop=flowingFoam(rot2(.29)*axis,flow*.81,t,.33,vec2(.119,.155));
    vec4 dry=flowingFoam(axis,flow*.92,t,.67,vec2(.23,.32));
    float ridge=smoothstep(.38,.84,cut.r+.49*scoop.b);
    float bristle=smoothstep(.59,.93,dry.b+.3*dry.g)*cut.a;
    float pockets=texture2D(uCurl,q*.021+vec2(.15,-.003*t)).r;
    vec3 ray=refract(-v,n,.7502);
    vec2 bend=vec2(-ray.z,ray.y)*backAlpha/max(.35,-dot(ray,n));
    float nearMark=texture2D(uBrush,(q+2.5*bend)*vec2(.062,.059)-.009*t).r;
    float farMark=texture2D(uCurl,(q+7.*bend)*.012+.003*t).r;
    n=reliefNormal(n,.028*cut.r+.013*scoop.r+.005*dry.g);
    float grazing=smoothstep(.08,.48,sat(dot(n,v)));
    float nv=max(.35,sat(dot(n,v)));
    float lit=sat(.53+.34*dot(n,uKey)+.27*n.y);
    float body=smoothstep(.015,.51,u)*(1.-.32*smoothstep(.79,.94,u));
    float fill=smoothstep(.13,.85,pockets+.23*(cut.r-.5)+.22*(lit-.5));
    vec3 abyss=mix(prussian,teal,smoothstep(.28,.65,farMark));
    vec3 pigment=mix(cobalt,viridian,smoothstep(.29,.82,scoop.r*.62+fill*.6));
    vec3 scatter=mix(abyss,pigment,(.16+.81*body)*(.32+.68*fill));
    scatter*=.69+.61*ridge+.36*lit;
    vec3 inside=mix(abyss,pigment,body*(.52+.48*fill));
    inside*=.82+.45*nearMark+.16*farMark;
    inside+=vec3(.003,.088,.119)*body*smoothstep(.2,.89,fill+.24*nearMark);
    inside=mix(scatter,inside,backAlpha);

    // Private depth-tested interior, sampled at native pixel centres. Alpha is
    // premultiplied coverage. Never refract across a silhouette or the skyline.
    float metres=mix(7.8,2.6,smoothstep(.46,1.,u))/max(.42,nv);
    vec3 reflection=skyReflection(reflect(-v,n),cut.r)*vec3(.44,.61,.78);
    water=wetLight(inside,scatter,reflection,nv,metres,0.);
    float mask=0.;
    if(uHasInterior>.5 && backAlpha>.001) {
      ivec2 pixel=ivec2(gl_FragCoord.xy);
      vec4 life=texelFetch(uInterior,pixel,0);
      if(life.a>.05) {
        float z=texelFetch(uInteriorDepth,pixel,0).r;
        float eye=uClip.x*uClip.y/max(.00001,uClip.y*(1.-z)+uClip.x*z);
        float distanceInWater=(eye-vDepth)*length(cameraPosition-vPos)/max(.01,vDepth);
        mask=life.a*backAlpha*step(.01,distanceInWater)*(1.-smoothstep(.015,.15,meet));
        float hit=mix(3.7,clamp(distanceInWater,.1,16.),1.-step(.999999,z));
        vec3 animal=wetLight(life.rgb/life.a,scatter*.36,reflection,nv,hit,1.);
        water=mix(water,animal,mask);
      }
    }
    float lip=smoothstep(.846,1.,u)*vLife.w;
    float glint=bristle*(.14+.65*lit)*(.19+.81*lip);
    water+=mix(vec3(.08,.23,.33),ivory,.53*lip)*glint*(1.-.85*mask)*mix(.53,1.,max(lip,grazing));
    water+=mint*(lip*smoothstep(.39,.88,fill*.47+ridge*.68)*(.12+.54*lit));
    float froth=lip*smoothstep(.55,.92,cut.b+.44*dry.r+.24*ridge);
    vec3 breaker=mix(cobalt*.54,vec3(.065,.27,.40),fill)*(.77+.58*ridge);
    water=mix(water,breaker,close);
    froth=max(froth,close*smoothstep(.47,.9,scoop.b+.62*dry.r)*(.27+.71*u));
    water=mix(water,ivory,froth);
  }
  water+=pillarFireWash(vPos,n,uPillar,uFire*.44);
  gl_FragColor=vec4(applyWorldFog(water,uFog,uFogDensity,vDepth),1.);
}`;

export class SeaWallsSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  private readonly sheets: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  private readonly size = new THREE.Vector2();
  private readonly clear = new THREE.Color();
  private readonly frustum = new THREE.Frustum();
  private readonly vp = new THREE.Matrix4();
  private readonly bounds = new THREE.Box3();

  constructor(textures: PaintTextures) {
    this.group.name = 'SeaWallsSystem';
    for (const side of [-1, 1]) {
      const mat = new THREE.ShaderMaterial({
        name: 'SeaTransmission', vertexShader, fragmentShader, side: THREE.FrontSide,
        depthWrite: true, depthTest: true, blending: THREE.NoBlending,
        uniforms: {
          uCurl: { value: textures.curlData }, uBrush: { value: textures.brushRelief },
          uInterior: { value: null }, uInteriorDepth: { value: null }, uHasInterior: { value: 0 },
          uSigma: { value: side }, uClip: { value: new THREE.Vector2() },
          uTime: { value: 0 }, uPartingTime: { value: 0 }, uPartingLatched: { value: 0 },
          uCloseTime: { value: 0 }, uCloseActive: { value: 0 }, uReducedMotion: { value: 0 },
          uWind: { value: 0 }, uDawn: { value: 0 }, uFire: { value: 0 },
          uPillar: { value: new THREE.Vector3() }, uFogDensity: { value: 0 },
          uMoon: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3() },
          uKey: { value: new THREE.Vector3() }, uFog: { value: new THREE.Color() },
          uSkyTop: { value: new THREE.Color() }, uSkyLow: { value: new THREE.Color() },
          prussian: { value: new THREE.Color('#061E3A') }, teal: { value: new THREE.Color('#04383F') },
          cobalt: { value: new THREE.Color('#164C99') }, viridian: { value: new THREE.Color('#128875') },
          mint: { value: new THREE.Color('#6BE2CE') },
        },
      });
      const mesh = new THREE.Mesh(strip(side), mat);
      mesh.name = side < 0 ? 'SeaWallStripLeft' : 'SeaWallStripRight';
      mesh.renderOrder = 3;
      mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(side*210, 12, -90), 234);
      mesh.userData = { paintClass: 'broad', paintRelief: .88, bloomWeight: 0 };
      this.sheets.push(mesh);
      this.group.add(mesh);
    }
  }

  // One transparent-black capture for both sides. A separate scene keeps the
  // interior out of world depth, shadows and auxiliary draws at every viewing angle.
  capture(renderer: THREE.WebGLRenderer, camera: THREE.Camera, interior: THREE.Scene) {
    if (!this.group.visible || !this.sheets.some(sheet => sheet.visible)) return;
    const old = renderer.getRenderTarget();
    if (old) this.size.set(old.width, old.height);
    else renderer.getDrawingBufferSize(this.size);
    if (this.target.width !== this.size.x || this.target.height !== this.size.y) {
      this.target.setSize(this.size.x, this.size.y);
    }
    const alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
    renderer.getClearColor(this.clear);
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.render(interior, camera);
    } finally {
      renderer.setRenderTarget(old);
      renderer.setClearColor(this.clear, alpha);
      renderer.autoClear = auto;
    }
    for (const { material } of this.sheets) {
      material.uniforms.uInterior.value = this.target.texture;
      material.uniforms.uInteriorDepth.value = this.target.depthTexture;
      material.uniforms.uHasInterior.value = 1;
    }
  }

  update(state: SimulationState, camera: THREE.PerspectiveCamera) {
    this.group.visible = state.phase !== 'hub';
    this.frustum.setFromProjectionMatrix(this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const p = state.photometrics;
    for (const mesh of this.sheets) {
      const material = mesh.material;
      const side = material.uniforms.uSigma.value;
      this.bounds.min.set(side < 0 ? -418 : -2, -7, -182);
      this.bounds.max.set(side < 0 ? 2 : 418, 36, 2);
      mesh.visible = this.frustum.intersectsBox(this.bounds);
      const u = material.uniforms;
      u.uHasInterior.value = 0;
      u.uClip.value.set(camera.near, camera.far);
      u.uTime.value = state.t;
      u.uPartingTime.value = state.partingTime;
      u.uPartingLatched.value = Number(state.partingLatched);
      u.uCloseTime.value = state.closeTime;
      u.uCloseActive.value = Number(state.closeActive);
      u.uReducedMotion.value = Number(state.reducedMotion);
      u.uWind.value = state.wind;
      u.uDawn.value = state.dawn;
      u.uMoon.value.copy(state.moonDir);
      u.uSun.value.copy(state.sunDir);
      u.uKey.value.copy(p.keyDir);
      u.uFog.value.copy(p.fogColor);
      u.uFogDensity.value = p.fogDensity;
      u.uSkyTop.value.copy(p.skyZenith);
      u.uSkyLow.value.copy(p.skyHorizon);
      u.uPillar.value.copy(state.pillar.foot);
      u.uFire.value = (1 - .55 * state.pillar.baseLift) * (1 - state.pillar.dissolve)
        * (1 - smoothstep(.32, .88, state.dawn));
    }
  }

  dispose() {
    for (const mesh of this.sheets) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.target.dispose();
    this.group.clear();
  }
}
