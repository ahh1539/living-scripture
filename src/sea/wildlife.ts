import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import { createRng, smoothstep, TAU } from '../core/math.ts';
import { buildOrganicLoft, mergeSculptedParts, type LoftSection } from '../core/sculptUtils.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { SEEDS, meetAt, openAt, bed, rimX, wallHeight, type SimulationState } from '../core/worldContract.ts';

type Point = [number, number, number];
type Section = (t: number) => LoftSection;
const { sin, cos, PI, abs, sqrt } = Math;
const sides = [-1, 1];
const bell = (t: number) => Math.max(0, sin(PI * t));
const arc = (t: number) => sqrt(bell(t));
const V = (p: Point) => new THREE.Vector3(...p);

// Preserve a per-part pigment / articulation ID across the shared loft merger.
// Re-index heavily instanced templates so the GPU runs the swim only once per
// shared vertex. All sculptures face local +Z.
class Sculpture {
  private parts: THREE.BufferGeometry[] = [];
  private tags: number[] = [];
  add(g: THREE.BufferGeometry, tag = 0) {
    this.parts.push(g);
    this.tags.push(tag);
    return g;
  }
  loft(path: Point[], section: Section, rows: number, sides: number, tag = 0, caps = true) {
    return this.add(buildOrganicLoft(path.map(V), section, { rows, sides, capStart:caps, capEnd:caps }), tag);
  }
  ribbon(rows:number, tag:number, point:(t:number,edge:number)=>Point) {
    const g=this.add(new THREE.PlaneGeometry(1,1,1,rows),tag);
    const p=g.getAttribute('position'), uv=g.getAttribute('uv');
    for(let i=0;i<p.count;i++) p.setXYZ(i,...point(uv.getY(i),2*uv.getX(i)-1));
    g.computeVertexNormals();
  }
  bead(center: Point, size: Point, tag: number) {
    const [x,y,z] = center;
    this.loft([[x,y,z-size[2]], [x,y,z+size[2]]], t => {
      const r = Math.max(.025, sqrt(4*t*(1-t)));
      return { a: size[0]*r, b: size[1]*r };
    }, 2, 4, tag);
  }
  // Spanwise rings with one closed perimeter. Warp the chord after lofting,
  // keeping the leading edge round and the trailing edge thin even in a turn.
  foil(start: number, end: number, profile: (t: number) => [number,number,number,number],
       tag: number, vertical = false, rows = 6, around = 6) {
    const g = this.loft([[start,0,0],[end,0,0]], () => ({a:1,b:1}), rows, around, tag);
    const p = g.getAttribute('position');
    for (let i=0; i<p.count; i++) {
      const t = g.getAttribute('uv').getY(i);
      const [z, radius, y, depth] = profile(t);
      const chord = p.getZ(i), span = start+(end-start)*t;
      const h = y + depth*p.getY(i)*(1+.43*chord);
      const longitudinal = z+chord*radius;
      if (vertical) p.setXYZ(i,-h,span,longitudinal);
      else p.setXYZ(i,span,h,longitudinal);
    }
    g.computeVertexNormals();
  }
  finish(indexed = false) {
    const g = mergeSculptedParts(this.parts);
    const tags = new Float32Array(g.getAttribute('position').count);
    let offset = 0;
    this.parts.forEach((part,i) => {
      const end = offset + (part.index?.count ?? part.getAttribute('position').count);
      tags.fill(this.tags[i], offset, end);
      offset = end;
      part.dispose();
    });
    g.setAttribute('aPart', new THREE.BufferAttribute(tags, 1));
    if (!indexed) return g;
    const compact = mergeVertices(g, .00001);
    g.dispose();
    return compact;
  }
}

// Shape-preserving cubic interpolation. Zero tangents at changes of direction
// keep the taper monotone, including the last few centimetres of the peduncle.
function sectionAt(stations: Point[], t: number, axis: 1 | 2) {
  let i=0;
  while (i<stations.length-2 && stations[i+1][0]<t) i++;
  const slope = (j: number) => (stations[j+1][axis]-stations[j][axis]) /
    (stations[j+1][0]-stations[j][0]);
  const tangent = (j: number) => {
    if (j===0 || j===stations.length-1) return slope(j===0 ? 0 : j-1);
    const a=slope(j-1), b=slope(j);
    return a*b<=0 ? 0 : 2*a*b/(a+b);
  };
  const a=stations[i], b=stations[i+1], d=b[0]-a[0], f=(t-a[0])/d;
  return a[axis]+(b[axis]-a[axis])*f*f*(3-2*f) +
    d*f*(1-f)*((1-f)*tangent(i)-f*tangent(i+1));
}

const mother: Point[] = [
  [0,.30,.18],[.09,1.24,.68],[.26,1.48,1.55],[.41,1.43,1.70],
  [.65,.90,1.08],[.86,.28,.48],[.96,.19,.29],[.988,.05,.055],
];
const young: Point[] = [
  [0,.36,.23],[.065,1.25,.94],[.19,1.61,1.64],[.35,1.58,1.81],
  [.61,1.13,1.26],[.84,.39,.56],[.95,.21,.30],[.988,.06,.055],
];

function humpback(calf: boolean) {
  const a = new Sculpture(), curve = calf ? young : mother;
  const y = (f: number) => .13*sin(PI*f)+.31*(1-smoothstep(0,.24,f))-.11*f;
  const radius = (f: number) => sectionAt(curve,f,1);
  const depth = (f: number) => sectionAt(curve,f,2);
  const skin = a.loft([[0,0,7],[0,0,7-14*.988]], t => {
    const f=.988*t;
    return { a:radius(f), b:depth(f), square:.052*(1-smoothstep(.075,.25,f)) };
  }, calf ? 24 : 32, calf ? 16 : 22);
  const p=skin.getAttribute('position');
  for(let i=0;i<p.count;i++) {
    const f=.988*skin.getAttribute('uv').getY(i);
    const angle=skin.getAttribute('uv').getX(i)*TAU;
    const pleat=.024*sin(44*angle)*smoothstep(.025,.14,f)*(1-smoothstep(.29,.46,f))
      *smoothstep(.12,.82,-sin(angle));
    const hump=.19*Math.exp(-(((f-.64)/.073)**2))*Math.max(0,sin(angle))**4;
    p.setY(i,p.getY(i)+y(f)+pleat+hump);
  }
  skin.computeVertexNormals();
  for (const side of sides) {
    // Jaw crease, eyes and irregular paired rows of rostral tubercles.
    const jaw: Point[]=[];
    for(let i=0;i<=14;i++) {
      const f=.012+.245*i/14, h=.13*cos(i*PI/14);
      jaw.push([side*radius(f)*(1.045-.043*smoothstep(.075,.25,f))*sqrt(1-h*h),
        y(f)+h*depth(f),7-14*f]);
    }
    a.loft(jaw,t=>({a:.018+.016*arc(t), b:.014+.012*arc(t)}),12,4,1);
    a.bead([side*1.465,.10,3.47],[.064,.09,.118],2);
    a.bead([side*1.516,.122,3.49],[.017,.028,.036],3);
    for(let i=0;i<7;i++) {
      const f=.018+i*.022, h=.5+.08*sin(3*i);
      a.bead([side*radius(f)*h,y(f)+depth(f)*sqrt(1-h*h)*.97,7-14*f],
        [.062,.064,.087],4);
    }
    // Pectoral roots are buried in the ventrolateral chest. The sweep and
    // scallops are a single continuous foil, bent by the same spine as the skin.
    a.foil(side*.91,side*(calf ? 2.66 : 3.23),t=>{
      const r=(.47+.22*bell(t))*(1-t**2.5)+.008;
      const scallop=.05*bell(t)*sin(16*PI*t);
      return [2.28-(calf ? 2.02 : 3.03)*t**1.31+scallop,r+scallop,
        -.61-1.26*t-.37*bell(t),.205*(1-t)**.62+.008];
    },5,false,16,8);
  }
  a.foil(.78,1.46,t=>[-2.24-.63*t,.64*(1-t)**1.65+.024,0,.17*(1-t)+.009],4,true);
  // One continuous horizontal fluke across the fork. A positive chord over
  // the full span avoids reversed triangles where the swept tips close.
  const span=calf ? 2.09 : 2.48;
  a.foil(-span,span,t=>{
    const x=abs(2*t-1);
    const leading=-5.93-1.75*x**1.27;
    const chord=.014+(1-x**1.8)*(1.056+.57*(1-Math.exp(-x*12))+.12*bell(x));
    return [leading-chord*.5,chord*.5,-.10+.18*x*x,.217*(1-x**1.4)+.006];
  },6,false,22,8);
  return a.finish(true);
}

function ray(eagle: boolean) {
  const a=new Sculpture(), span=eagle ? 2.08 : 2.47;
  a.foil(-span,span,t=>{
    const x=abs(t*2-1);
    const front=1.19-(eagle ? 1.62*x**.78 : 1.49*x**1.48);
    const chord=.018+(1-x)*(2.39-(eagle ? .46 : .21)*bell(x));
    return [front-chord/2,chord/2,.045*(1-x),.009+.092*(1-x)+.22*Math.exp(-17*x*x)];
  },0,false,20,12);
  for (const side of sides) {
    if (!eagle) {
      a.loft([[side*.36,.01,.80],[side*.41,-.02,1.18],[side*.37,-.105,1.45],
        [side*.25,-.055,1.59]],t=>({a:.15-.108*t,b:.14-.08*t,roll:side*t*1.6,keel:.13}),6,6,4);
    }
    a.bead([side*.37,.069,.90],[.081,.072,.092],2);
    a.bead([side*.42,.101,.94],[.017,.018,.023],3);
    for(let g=0;g<5;g++) {
      const z=.65-g*.127;
      a.loft([[side*.12,-.23,z],[side*.25,-.206,z-.049],[side*.46,-.133,z-.108]],
        t=>({a:.008+.011*bell(t),b:.014}),2,3,1,false);
    }
  }
  if (eagle) a.loft([[0,0,.69],[0,.05,1.07],[0,-.038,1.61]],
    t=>({a:.31-.19*t,b:.18-.13*t,square:.08}),7,8,4);
  a.loft([[0,0,-.84],[0,-.03,-1.28],[0,-.12,-2.35],[.05,-.06,eagle?-4.26:-3.32]],
    t=>({a:.088*(1-t)**3+.009,b:.076*(1-t)**3+.009}),12,4,6);
  return a.finish(true);
}

function turtle() {
  const a=new Sculpture();
  const dome=(x:number,z:number)=>.39*sqrt(Math.max(.001,1-(x/.68)**2-(z/.87)**2));
  a.loft([[0,0,.87],[0,0,-.87]],t=>{
    const f=sqrt(Math.max(.001,4*t*(1-t)));
    return {a:.68*f,b:.266*f,offsetB:.123*f};
  },14,14);
  a.bead([0,-.077,.01],[.576,.13,.723],7);
  // Small raised six-sided shields with bevels and narrow ochre boundaries.
  for(let j=-2;j<=2;j++) for(let i=-2;i<=2;i++) {
    const x=i*.235,z=j*.295+(abs(i)%2)*.147;
    if((x/.59)**2+(z/.765)**2>1) continue;
    const shield=a.loft([[x,-.033,z],[x,.028,z]], t=>({
      a:.174*(1-.17*t**4), b:.13*(1-.17*t**4),
    }), 2,6,8);
    const p=shield.getAttribute('position');
    for(let k=0;k<p.count;k++) p.setY(k,p.getY(k)+dome(p.getX(k),p.getZ(k)));
    shield.computeVertexNormals();
  }
  const rim: Point[]=[];
  for(let i=0;i<=52;i++) rim.push([.681*cos(TAU*i/52),.061,.865*sin(TAU*i/52)]);
  a.loft(rim,t=>({a:.035+.006*sin(24*TAU*t),b:.036}),32,4,9);
  a.loft([[0,.015,.55],[0,.033,.89],[0,.105,1.11],[0,.078,1.34]],
    t=>({a:.132+.064*bell(t)**2+.01*sin(38*t)-.075*t**6,
      b:.128+.069*bell(t)**2-.07*t**6,cheek:.044}),8,8,4);
  a.loft([[0,.091,1.18],[0,.09,1.316],[0,.021,1.397]],
    t=>({a:.133-.105*t,b:.082-.056*t}),4,6,9);
  for(const side of sides) {
    a.bead([side*.145,.16,1.137],[.047,.046,.058],2);
    a.bead([side*.181,.175,1.156],[.012,.012,.016],3);
    a.foil(side*.39,side*1.54,t=>[.49-.64*t**1.64+.14*bell(t),
      .012+(.18+.064*bell(t))*(1-t**3),-.03-.163*t,.008+.068*(1-t**2)],5);
    a.foil(side*.21,side*.73,t=>[-.52-.41*t,.013+.173*(1-t**3),
      -.029-.088*t,.008+.052*(1-t)],6,false,4,4);
  }
  return a.finish(true);
}

function swimmer(kind: 'shoal' | 'tuna' | 'dolphin', distant=false) {
  const a=new Sculpture(), small=kind==='shoal', mammal=kind==='dolphin';
  if(distant) {
    a.ribbon(2,0,(t,e)=>[0,.01+e*(.012+.124*bell(t)),.445-.81*t]);
  } else a.loft([[0,0,.445],[0,0,-.365]],t=>{
    const shape=bell(t**(mammal ? .62 : .73))**.79;
    return {a:.012+(small?.072:.099)*shape,b:.014+(mammal?.089:.129)*shape,
      offsetB:.011*shape+.012*t*t,keel:.038};
  },small?5:12,small?4:8,0,!small);
  if(small) {
    for(const side of sides) {
      a.ribbon(1,6,(t,e)=>[0,.012+side*(.014+.15*t),-.345-.177*t+e*(.052-.046*t)]);
    }
    if(!distant) a.ribbon(1,4,(t,e)=>[0,.105+.103*t,.038-.124*t+e*(.093-.09*t)]);
    return a.finish(true);
  }
  if(mammal) {
    a.bead([0,.024,.313],[.091,.088,.112],0);
    a.loft([[0,-.011,.35],[0,-.031,.494],[0,-.029,.56]],
      t=>({a:.061-.042*t,b:.041-.029*t}),5,5,4);
  }
  const span=.202;
  a.foil(-span,span,t=>{
    const x=abs(2*t-1), c=.006+(.072+.07*bell(x))*(1-x*x);
    return [-.318-.205*x**1.25-c*.5,c*.5,mammal?.011:0,.002+.014*(1-x)];
  },6,!mammal,8,6);
  a.foil(.062,mammal?.206:.223,t=>[.048-.124*t,.006+.116*(1-t)**1.8,0,
    .003+.026*(1-t)],4,true,4,4);
  for(const side of sides) {
    a.foil(side*.058,side*.211,t=>[.154-.208*t,.005+.061*(1-t*t),
      -.018-.081*t,.002+.018*(1-t)],5,false,4,4);
    a.bead([side*.081,.018,.302],[.013,.016,.016],2);
    if(!mammal) for(let i=0;i<5;i++) {
      const y=.079-i*.012;
      a.foil(side*y*.77,side*(y+.027),t=>[-.153-i*.041-.023*t,
        .016*(1-t)+.002,0,.006],9,true,1,3);
    }
  }
  return a.finish(true);
}

function jellyfish(distant=false) {
  const a=new Sculpture();
  // The rib pattern follows the bell's UVs, including during contraction.
  const shell=a.loft([[0,0,0],[0,1,0]],t=>({
    a:.49*sqrt(Math.max(.0005,1-t*t)),b:.49*sqrt(Math.max(.0005,1-t*t)),
  }),distant?4:8,distant?8:24,0,false);
  const p=shell.getAttribute('position'), uv=shell.getAttribute('uv');
  for(let i=0;i<p.count;i++) {
    const t=uv.getY(i), angle=uv.getX(i)*TAU;
    const scallop=cos(angle*12)*(1-t)**3;
    const scale=(.93+.11*sin(PI*t)+.065*scallop)*(t===1?0:1);
    const y=.483*t+.049*scallop;
    p.setXYZ(i,p.getX(i)*scale,y,p.getZ(i)*scale);
  }
  shell.computeVertexNormals();
  const arms=distant?3:6;
  for(let i=0;i<arms;i++) {
    a.ribbon(distant?3:8,5,(f,e)=>{
      const angle=i*TAU/arms+.53*f,r=.315-.109*f+.039*sin(13*f+i);
      const w=e*(i%3===0?.058:.032)*(1-.92*f);
      return [r*cos(angle)+w*sin(angle),.11-f*(1.14+.83*(.5+.5*sin(i*7.1))),
        r*sin(angle)+w*cos(angle)];
    });
  }
  return a.finish(true);
}

function kelp(distant=false) {
  const a=new Sculpture();
  if(!distant) {
    a.bead([0,.017,0],[.087,.052,.082],1);
    const t=1/3;
    a.bead([.18*t+.041*sin(7*t)*t,t,.059*sin(11*t)*t],[.024,.043,.024],9);
  }
  const blades=distant?3:5;
  for(let i=0;i<blades;i++) {
    const angle=TAU*i/blades, h=.63+.37*abs(cos(i*3.86));
    a.ribbon(distant?3:6,4,(t,e)=>{
      const r=.18*t+.041*sin(7*t+i)*t, twist=angle+1.26*sin(t*5+i);
      const w=e*(.003+(distant?.067:.047)*bell(t)**.56);
      return [cos(angle)*r+w*cos(twist),t*h,r*sin(angle)+.059*sin(11*t+i)*t+w*sin(twist)];
    });
  }
  return a.finish(true);
}

function gorgonian(distant=false) {
  const a=new Sculpture(), rng=createRng(SEEDS.SCENERY,663);
  function branch(root: Point, angle: number, length: number, depth: number) {
    const end: Point=[root[0]+(rng()-.5)*length*.29,
      root[1]+length*cos(angle),root[2]+length*sin(angle)];
    const mid: Point=[root[0],(end[1]+root[1])*.5,(end[2]+root[2])*.5+.035*(rng()-.5)];
    const r=.0042+.0036*depth;
    if(distant) a.ribbon(1,depth<2?9:4,(t,e)=>[
      root[0]+t*(end[0]-root[0]),root[1]+t*length*cos(angle)-e*r*sin(angle),
      root[2]+t*length*sin(angle)+e*r*cos(angle)]);
    else a.loft([root,mid,end],t=>({a:r*(1-.41*t),b:r*(1-.41*t)}),2,3,depth<2?9:4,false);
    if(depth>0) for(const side of sides) {
      branch(end,.74*angle+side*(.32+.52*rng()),length*(.67+.22*rng()),depth-1);
    }
  }
  branch([0,-.015,0],.04,.302,3);
  return a.finish(true);
}

const species = ['Shoal','Manta','Eagle','Turtle','Humpback','Calf','Jelly','Tuna',
  'Dolphin','Kelp','Gorgonian','Shaft'] as const;
type Species = typeof species[number];
const shaderIDs = species.map((name,i)=>`#define ${name.toUpperCase()} ${i}`).join('\n');
const shared = /* glsl */ `
${GLSL_COMMON}
${shaderIDs}
uniform int kind;
uniform float time, dawn;
varying vec3 vWorld,vNormal,vRest;
varying vec2 vUV;
varying float vPart,vVisible,vFlash,vSeed;
`;
const vertexShader = /* glsl */ `
${shared}
attribute float aPart;
attribute vec4 home; // side, anchor station, depth, fraction
attribute vec4 swim; // size, phase, speed, swept half-length
attribute vec4 form; // school lag / hero index, radial coordinates and variant
uniform float parting, latched, closing, closingActive;
uniform vec3 elapsed;

// Closed four-knot cardinal spline. The derivative supplies the school frame,
// including at the turn where station velocity alone would be zero.
vec2 ribbon(float phase,out vec2 tangent) {
  float f=phase*4./TAU, t=fract(f);
  float a=floor(f)*PI*.5;
  vec2 p=vec2(cos(a),sin(a)), q=vec2(-p.y,p.x);
  tangent=p*(3.*t*t-4.*t)+q*(1.+2.*t-3.*t*t);
  return p*(1.+t*t*(t-2.))+q*t*(1.+t-t*t);
}
mat3 frame(vec3 forward,float bank) {
  vec3 z=normalize(forward);
  vec3 x=normalize(cross(vec3(0.,1.,0.),z)),y=cross(z,x);
  return mat3(x*cos(bank)+y*sin(bank),y*cos(bank)-x*sin(bank),z);
}
void main(){
  float side=home.x, s=home.y, off=home.z, h=home.w;
  float size=swim.x, phase=swim.y, beat=time*swim.z+phase, span=swim.w;
  vec3 p=position;
  float lift=0.,bank=0.,alpha=1.;
  vec3 nose=vec3(0.,0.,1.);
  vPart=aPart; vRest=p; vUV=uv; vSeed=phase; vFlash=0.;
  if(kind==SHOAL) {
    vec2 tangent;
    float lag=form.x, angle=beat-lag*sign(swim.z);
    vec2 path=ribbon(angle,tangent);
    float tail=smoothstep(.06,.99,.46-p.z);
    p.x+=.121*tail*sin(TAU*2.1*time+form.w*12.-tail*4.4);
    p.y*=.81+.39*fract(form.w*8.);
    if(form.w<0.) {
      float travel=phase+.225*time*sign(swim.z);
      float spin=angle+form.w*TAU;
      float radius=1.84+.47*sin(travel*2.)+.43*form.y;
      float expand=1.+.62*smoothstep(.5,1.,cos(travel));
      s+=7.4*sin(travel)+radius*cos(spin)*expand;
      lift=radius*sin(spin)*expand;
      off+=1.34*form.z+.38*sin(spin*2.);
      nose=vec3(.76*side*cos(spin*2.),radius*cos(spin)*expand,
        radius*sin(spin)*expand-1.665*cos(travel)/abs(swim.z))*sign(swim.z);
    } else {
      s+=6.25*path.x;
      off+=.88*path.y+form.y;
      lift=1.47*path.y+.69*sin(2.*angle+phase)+form.z;
      nose=vec3(.88*side*tangent.y,1.47*tangent.y+2.16*cos(2.*angle+phase),
                -6.25*tangent.x)*sign(swim.z);
    }
    bank=.48*sin(angle*2.+form.y)+.11*form.z;
    vFlash=pow(sat(.5+.5*cos(3.14*time+phase-3.81*lag+form.z)),7.);
  } else if(kind==TUNA || kind==DOLPHIN) {
    s+=form.x*sin(beat);
    off+=1.22*cos(beat);
    h+=.043*sin(2.*beat+.2);
    nose=vec3(-side*1.22*sin(beat),2.51*cos(2.*beat+.2),-form.x*cos(beat))*sign(swim.z);
    bank=.35*cos(beat);
    float tail=smoothstep(.04,.96,.39-p.z);
    if(kind==TUNA) p.x+=.107*tail*sin(time*11.4+phase*14.-3.6*tail);
    else p.y+=.136*tail*sin(time*4.31+phase*8.-3.6*tail);
    vFlash=.5+.5*sin(beat*6.);
  } else if(kind==JELLY) {
    float contraction=.5+.5*sin(beat);
    float drag=max(0.,-p.y);
    p.xz*=1.-.26*contraction*(1.-smoothstep(.0,.46,p.y));
    p.y+=.105*sin(beat-.59)*smoothstep(-.05,.48,p.y);
    p.xz+=drag*vec2(.132*cos(beat-2.1*drag),.184*sin(beat-1.63*drag)+.19);
    lift=.44*sin(.47*beat)-.134*cos(beat);
    s+=.65*cos(.37*beat);
    bank=.086*sin(.48*beat);
    vFlash=form.w;
  } else if(kind==KELP || kind==GORGONIAN) {
    float y=max(0.,p.y);
    float sway=sin(.76*time-s*.45-1.97*y)+.36*sin(beat-4.*y);
    p.z+=y*y*(.092*sway+.037)*(kind==KELP ? 1. : .32);
    p.x+=.047*y*y*cos(beat-2.17*y);
    nose=vec3(sin(form.x),0.,cos(form.x));
    vFlash=form.w;
  } else if(kind==SHAFT) {
    float down=uv.y;
    s+=down*form.x+(uv.x-.5)*(2.32+down*12.)+.28*sin(beat+down*5.);
    h=.889-.66*down;
    off+=1.94*down;
    alpha=1.-smoothstep(.18,.68,dawn);
    p=vec3(0.);
  } else {
    float turn=0.;
    if(form.x>=0.) {
      float age=elapsed[int(form.x)];
      float k=smoothstep(0.,24.,age);
      turn=sin(PI*k);
      s+=6.-12.*k+1.15*sin(.16*time+phase)*(1.-smoothstep(0.,3.,age)+smoothstep(24.,28.,age));
      lift=.55*turn+.16*cos(.22*time+phase);
    } else {
      s+=4.8*sin(beat);
      off+=.38*cos(beat);
      lift=.71*cos(beat+.5);
      turn=.5+.5*sin(beat);
    }
    if(kind==MANTA || kind==EAGLE) {
      float w=abs(p.x)/(kind==MANTA ? 2.47 : 2.08);
      float wave=sin(time*.24*TAU+phase-w*1.06+p.z*.21);
      p.y+=.84*w*w*wave;
      p.x*=1.-.079*w*wave*wave;
      float tail=smoothstep(1.,3.5,-p.z);
      p.xy+=vec2(.19,.26)*tail*sin(time*1.45+phase+p.z*1.59);
      bank=side*(.32+.48*turn+.18*sin(beat));
      nose.x=side*(.19+.13*sin(beat));
    } else if(kind==TURTLE) {
      float stroke=time*.31*TAU+phase+sign(p.x)*.31;
      if(aPart==5.) {
        float w=smoothstep(.48,1.59,abs(p.x));
        p.y+=.49*w*sin(stroke-.84*w);
        p.z+=.24*w*cos(stroke-.48*w);
        p.x*=1.-.083*w*abs(sin(stroke));
      } else if(aPart==6.) {
        p.y+=.125*uv.y*sin(stroke+1.47-uv.y);
        p.x+=sign(p.x)*.072*uv.y*cos(stroke);
      }
      bank=side*(.22+.34*turn);
      nose.x=side*(.11+.34*turn);
      nose.y=.064*cos(beat);
    } else {
      bool calf=kind==CALF;
      float f=(7.-p.z)/14., w=smoothstep(.38,1.,f);
      float pulse=TAU*(calf ? .215 : .13)*time+phase;
      // All parts, including the fork, share this analytic spine. Continue the
      // phase past the peduncle so the fluke pitches on the travelling wave.
      p.y+=(calf ? .52 : .65)*w*w*sin(pulse-4.2*f);
      if(aPart==5.) p.y+=.21*smoothstep(1.49,3.23,abs(p.x))*sin(pulse-.65);
      if(calf) {
        s+=2.95+1.65*sin(.24*time+.63);
        lift+=3.56+.34*sin(beat);
        off+=.53*cos(beat);
      }
      bank=.083+.087*turn+.042*sin(beat);
      nose.x=.074+.139*turn;
      nose.y=.021*cos(beat);
    }
  }
  // Opening travels west; the earliest collision lies at the occupied point
  // nearest station 90. Use the full swept length, including tails and canopies.
  float open=openAt(s-span,parting,latched);
  float meet=meetAt(clamp(90.,s-span,s+span),closing,closingActive);
  vVisible=alpha*smoothstep(.963,.998,open)*(1.-smoothstep(0.,.145,meet));
  mat3 orientation=frame(nose,bank);
  vec3 local=orientation*(p*size);
  vec3 center=vec3(side*(rimXAt(side,s)+off),bedHeight(s)+h*wallHeightAt(s)+lift,-s);
  if(kind==KELP || kind==GORGONIAN) center.y+=bedReliefAt(center.x,s);
  vWorld=center+local;
  vNormal=orientation*normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
  if(kind!=SHAFT && vVisible<.001) gl_Position=vec4(2.,2.,2.,1.);
}`;

const fragmentShader = /* glsl */ `
${shared}
uniform sampler2D brush, curl;
uniform vec3 lightDir, opal, honey;
void main(){
  vec3 v=normalize(cameraPosition-vWorld);
  vec3 face=cross(dFdx(vWorld),dFdy(vWorld));
  face*=inversesqrt(max(1.e-18,dot(face,face)));
  vec3 n=normalize(mix(vNormal*(gl_FrontFacing?1.:-1.),face,.41)+vec3(.00001));
  float rim=pow(1.-sat(dot(n,v)),3.);
  float lit=sat(.42+.46*n.y+.19*dot(n,lightDir));
  vec4 stroke=texture2D(brush,vRest.zy*vec2(.37,.64)+vUV.yx*vec2(.32,.64)+vSeed);
  float ridge=smoothstep(.35,.81,stroke.r+.28*stroke.g);
  float tag=vPart;
  float alpha=vVisible;
  vec3 c=mix(vec3(.001,.004,.017),vec3(.012,.054,.102),lit*lit);
  vec3 jade=vec3(.124,.46,.41);
  if(kind==SHAFT) {
    vec2 q=vec2(vUV.x,vUV.y*.15-.007*time);
    float soft=texture2D(curl,q*.63+vSeed).r;
    float cut=texture2D(brush,q.yx*vec2(.43,.69)+vSeed).g;
    float feather=smoothstep(.0,.19,vUV.y)*(1.-smoothstep(.25,1.,vUV.y))
      *pow(sat(sin(PI*vUV.x)),2.);
    alpha*=.275*feather*smoothstep(.19,.78,soft+.27*cut)*smoothstep(.08,.38,abs(v.x));
    c=vec3(.31,.75,.92);
  } else if(kind==JELLY) {
    vec3 tint=mix(opal,honey,vFlash);
    float edge=1.-smoothstep(.018,.107,abs(vRest.y));
    float rib=pow(sat(.5+.5*cos(vUV.x*TAU*12.)),7.);
    c=tint*(.65+.31*ridge+.29*edge+.28*rim+.17*rib);
    alpha*=tag==5. ? .74 : .28+.32*rim+.26*edge+.18*rib;
  } else {
    if(kind==SHOAL || kind==TUNA || kind==DOLPHIN) {
      float flash=vFlash*(kind==DOLPHIN ? .15 : 1.);
      float stripe=1.-smoothstep(.008,.042,abs(vRest.y-.016-.015*cos(vRest.z*7.)));
      float silver=smoothstep(.65,.97,1.-lit)*.21+stripe*(.22+.69*flash);
      if(kind==SHOAL) silver+=.28*ridge+.19*flash;
      c+=vec3(.63,.83,.84)*silver*(tag==0. ? 1. : .22);
      if(tag==0. && abs(vRest.z-.267-.3*vRest.y)<.011) c*=.34;
      if(tag==0. && length(vRest.zy-vec2(.322,.031))<.023) c*=.045;
      if(tag==9.) c=honey*.64;
    } else if(kind==HUMPBACK || kind==CALF) {
      float ventral=smoothstep(.28,.76,-n.y)*(1.-smoothstep(.36,.57,(7.-vRest.z)/14.));
      float pleats=sin(44.*TAU*vUV.x);
      if(tag==0.) {
        float flank=smoothstep(.21,.84,abs(n.x))*(.51+.49*ridge);
        c+=mix(vec3(.028,.086,.26),jade,smoothstep(-.45,.74,n.y))*.57*flank;
        c+=vec3(.044,.067,.084)*ventral*(.69+.24*pleats);
        c+=jade*.32*ventral*(1.-smoothstep(.012,.041,abs(vRest.x)));
        c+=vec3(.012,.004,.019)*ridge;
      }
      if(tag==5.) c+=vec3(.038,.057,.067)*smoothstep(.32,.81,vUV.y);
      if(tag==6.) c+=jade*.069*ridge;
    } else if(kind==TURTLE) {
      if(tag==0. || tag==9.) c=vec3(.26,.116,.023)*(.41+.62*lit);
      if(tag==8.) c=mix(vec3(.039,.032,.013),vec3(.051,.169,.084),ridge);
      if(tag==8. || tag==9.) c+=honey*(.13+.46*rim+.18*lit)*(.6+.4*ridge);
      if(tag==7.) c=vec3(.153,.093,.03)*(.47+.47*ridge);
      if(tag==4. || tag==5. || tag==6.) c+=vec3(.093,.116,.043)*ridge;
    } else if(kind==EAGLE || kind==MANTA) {
      if(tag==0.) {
        c+=vec3(.056,.085,.099)*smoothstep(.56,.96,-n.y);
        float span=abs(vRest.x)/(kind==MANTA?2.47:2.08);
        float lead=1.19-(kind==MANTA?1.49*pow(span,1.48):1.62*pow(span,.78));
        c+=opal*.43*(1.-smoothstep(.018,.114,abs(lead-vRest.z)))*(.56+.44*ridge);
        vec2 q=vRest.xz*7.7;
        vec2 dotPos=.3+.4*vec2(hash21(floor(q)),hash21(floor(q)+8.));
        float spots=1.-smoothstep(.082,.197,length(fract(q)-dotPos));
        if(kind==EAGLE) c+=vec3(.45,.58,.49)*spots*smoothstep(.16,.68,n.y);
        else c+=jade*.24*smoothstep(.5,1.,n.y)*smoothstep(.39,.83,vRest.z)*ridge;
      }
    } else if(kind==KELP || kind==GORGONIAN) {
      vec3 green=mix(vec3(.004,.047,.036),vec3(.093,.207,.038),vFlash);
      vec3 copper=mix(vec3(.142,.021,.049),vec3(.56,.146,.034),vFlash);
      c=mix(vec3(.009,.005,.034),kind==KELP?green:copper,
        (.38+.33*lit+.29*ridge)*smoothstep(-.09,.47,vRest.y));
      if(tag==9.) c+=honey*.19;
    }
    c*=.82+.38*ridge;
    c+=jade*rim*(.052+.45*lit*lit)*(.45+.55*ridge);
    if(tag==1. || tag==2.) c=vec3(.001,.002,.006);
    if(tag==3.) c=vec3(.72,.61,.31);
  }
  if(alpha<.002) discard;
  gl_FragColor=vec4(c*alpha,alpha);
}`;

type Four = [number,number,number,number];
interface Resident { home: Four; swim: Four; form: Four }
type Batch = THREE.InstancedMesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
interface Cell {
  residents: Resident[];
  bounds: THREE.Box3;
  distance: number;
  lastBatch?: Batch;
  lastOffset?: number;
}
interface School {
  kind: Species;
  cells: Cell[];
  near: Batch;
  far?: Batch;
  limit: number;
}

// Swept station range, including swimming, flukes and shader-driven sway.
const reach: Record<Species,number> = {
  Shoal:13, Manta:12, Eagle:12, Turtle:10, Humpback:17, Calf:16,
  Jelly:3, Tuna:23, Dolphin:33, Kelp:4, Gorgonian:4, Shaft:20,
};
const nearestFirst=(a:Cell,b:Cell)=>a.distance-b.distance;

function habitatCells(kind:Species,list:Resident[]) {
  const cells=new Map<number,Cell>();
  for(const resident of list) {
    const [side,s,off,h]=resident.home;
    const key=side*(1+Math.floor(s/15));
    let cell=cells.get(key);
    if(!cell) {
      cell={residents:[],bounds:new THREE.Box3(),distance:0};
      cells.set(key,cell);
    }
    cell.residents.push(resident);
    const r=reach[kind], x=side*(rimX(side,s)+off), y=bed(s)+h*wallHeight(s);
    const plant=kind==='Kelp'||kind==='Gorgonian';
    const low=plant?y-1:kind==='Jelly'?y-4:-7;
    const high=plant?y+8:kind==='Jelly'?y+3:34;
    cell.bounds.expandByPoint(new THREE.Vector3(x-7,low,-s-r));
    cell.bounds.expandByPoint(new THREE.Vector3(x+7,high,-s+r));
  }
  return [...cells.values()];
}

function appendCell(mesh:Batch, cell:Cell) {
  if(cell.lastBatch===mesh && cell.lastOffset===mesh.count) {
    mesh.count+=cell.residents.length;
    return;
  }
  cell.lastBatch=mesh;
  cell.lastOffset=mesh.count;
  const {home,swim,form}=mesh.geometry.attributes;
  for(const r of cell.residents) {
    const i=mesh.count++;
    home.setXYZW(i,...r.home);
    swim.setXYZW(i,...r.swim);
    form.setXYZW(i,...r.form);
  }
  home.needsUpdate=swim.needsUpdate=form.needsUpdate=true;
}

// The world receives only the wrapper. The water pass renders the enclosed
// population once with the world camera and its own depth attachment.
class Habitat extends THREE.Group {
  readonly interior = new THREE.Scene();
}

export class WildlifeSystem implements WorldSubsystem {
  readonly group = new Habitat();
  private readonly batches: Batch[] = [];
  private readonly schools: School[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly vp = new THREE.Matrix4();
  private readonly center = new THREE.Vector3();
  private readonly triggers = [44,76,119].map(s=>({s,start:-1}));
  private readonly elapsed = new THREE.Vector3(-1,-1,-1);
  private last = 0;

  constructor(textures: PaintTextures) {
    this.group.name='WildlifeSystem';
    this.group.interior.name='SeaDepthInterior';
    const rng=createRng(SEEDS.ACTORS,701);
    const population = new Map<Species,Resident[]>(species.map(k=>[k,[]]));
    const put=(kind:Species,home:Four,swim:Four,form:Four=[-1,0,0,0])=>{
      population.get(kind)!.push({home,swim,form});
    };
    for(const side of sides) {
      for(let j=0;j<12;j++) {
        const bait=j>=10;
        const anchor=bait ? (j===10 ? 47+side*3 : 136-side*7) : 22.5+15*j+side*.61;
        const depth=bait ? 4.21 : 2.69+2.16*rng();
        const heights=side<0 ? [.26,.43,.31,.24,.59,.32,.47,.35,.53,.29]
          : [.43,.25,.33,.52,.29,.48,.25,.26,.36,.47];
        const fraction=bait ? (j===10?.45:.51) : heights[j];
        const phase=rng()*TAU, speed=side*(j%2?1:-1)*(bait ? .93 : .27+.106*rng());
        for(let i=0;i<30;i++) {
          const lag=(i/29-.5)*2.34, angle=i*2.39996;
          const r=(.34+.57*rng())*sqrt(1-(lag/1.24)**2);
          put('Shoal',[side,anchor,depth,fraction],[.38+.41*rng(),phase,speed,.61],
            [lag,r*cos(angle),r*sin(angle),bait ? -(.01+rng()) : rng()]);
        }
      }
      const ecology=createRng(SEEDS.SCENERY,side<0?774:775);
      for(let j=0;j<10;j++) {
        for(let cluster=0;cluster<3;cluster++) {
          const center=16.7+15*j+cluster*5+1.51*ecology();
          const count=cluster===1?3:6;
          for(let k=0;k<count;k++) {
            const s=center+2.84*(ecology()-.5);
            const height=(2.08+4.61*ecology())*(.7+.3*smoothstep(15,30,Math.min(s,180-s)));
            put('Kelp',[side,s,2.23+4.36*ecology(),0],[height,TAU*ecology(),.88,3.2],
              [TAU*ecology(),0,0,ecology()]);
          }
          put('Gorgonian',[side,center+.71,1.85+2.14*ecology(),0],
            [1.48+1.98*ecology(),ecology()*TAU,.57,3.5],[(ecology()-.5)*1.3,0,0,ecology()]);
        }
      }
      const groups=side<0 ? [18.4,52,91,123,158] : [26,60,82,99,151];
      groups.forEach((s,j)=>{
        const count=[3,2,5,3,2][j];
        for(let i=0;i<count;i++) {
          const station=s+(i-(count-1)/2)*2.28;
          put('Jelly',[side,station,1.7+3.8*rng(),.24+.136*rng()+.065*(i%2)],
            [.58+.76*rng(),TAU*rng(),1.37+.56*rng(),1.91],[-1,0,0,(i+j*2)%5===0?1:0]);
        }
      });
      for(let j=0;j<2;j++) for(let i=0;i<3;i++) {
        put('Tuna',[side,55+j*68,3.21+.61*i,.72+.023*i],
          [1.23+.37*rng(),j*2.67+side+.068*i,.157*side*(1-2*j),1.24],[21.3,0,0,0]);
      }
      for(let i=0;i<2;i++) put('Dolphin',[side,90+side*11,3.59+.87*i,.784+.032*i],
        [2.43-.33*i,side*2.77+.118*i,-.132*side,1.71],[31,0,0,0]);
      [36,72,106,143].forEach((s,i)=>put('Shaft',[side,s+side*(i%2?4:-4),2.38,0],
        [1,TAU*rng(),.26,1.4],[-8.4-rng()*3,0,0,0]));
    }
    put('Manta',[1,44,3.67,.46],[1,.8,.24,3.79],[0,0,0,0]);
    put('Manta',[-1,35,4.81,.54],[.86,3.74,.18,3.42]);
    put('Manta',[-1,127,4.26,.41],[.95,2.82,.21,3.64]);
    put('Eagle',[-1,96,4.34,.62],[.96,4.76,.19,4.42]);
    put('Eagle',[1,87,3.65,.52],[.93,1.59,.21,4.37]);
    put('Eagle',[1,148,4.43,.45],[.82,3.9,.17,3.81]);
    put('Turtle',[-1,76,2.59,.42],[1,2.4,.22,2.1],[1,0,0,0]);
    put('Turtle',[-1,46,3.23,.37],[.74,1.3,.18,1.81]);
    put('Turtle',[-1,147,3.85,.52],[.9,3.9,.19,2.04]);
    put('Turtle',[1,32,3.05,.37],[.83,1.4,.21,1.91]);
    put('Turtle',[1,67,3.15,.58],[.94,3.76,.18,2.16]);
    put('Humpback',[1,119,4.78,.514],[1,4.2,.17,8.61],[2,0,0,0]);
    put('Calf',[1,119,3.33,.514],[5.5/14,4.2,.31,3.55],[2,0,0,0]);

    const geometries: Record<Species,THREE.BufferGeometry>={
      Shoal:swimmer('shoal'), Manta:ray(false), Eagle:ray(true), Turtle:turtle(),
      Humpback:humpback(false), Calf:humpback(true), Jelly:jellyfish(),
      Tuna:swimmer('tuna'), Dolphin:swimmer('dolphin'), Kelp:kelp(), Gorgonian:gorgonian(),
      Shaft:new THREE.PlaneGeometry(1,1,2,8),
    };
    // Bound total cost even for a wide view down the entire corridor.
    const distant:Partial<Record<Species,[THREE.BufferGeometry,number]>>={
      Shoal:[swimmer('shoal',true),300], Kelp:[kelp(true),120],
      Gorgonian:[gorgonian(true),24], Jelly:[jellyfish(true),16],
    };
    const uniforms={
      brush:{value:textures.brushRelief},curl:{value:textures.curlData},
      opal:{value:new THREE.Color('#74F2E8')},honey:{value:new THREE.Color('#FFC976')},
      lightDir:{value:new THREE.Vector3()},elapsed:{value:this.elapsed},
      time:{value:0},parting:{value:0},latched:{value:0},closing:{value:0},
      closingActive:{value:0},dawn:{value:0},
    };
    const batch=(kind:Species,list:Resident[],g:THREE.BufferGeometry,bounds:THREE.Box3)=>{
      if(kind==='Shaft') g.setAttribute('aPart',new THREE.Float32BufferAttribute(
        new Float32Array(g.getAttribute('position').count),1));
      for(const attr of ['home','swim','form'] as const) {
        g.setAttribute(attr,new THREE.InstancedBufferAttribute(new Float32Array(list.length*4),4)
          .setUsage(THREE.DynamicDrawUsage));
      }
      const translucent=kind==='Jelly'||kind==='Shaft';
      const m=new THREE.ShaderMaterial({
        name:`Marine${kind}`, uniforms:{...uniforms,kind:{value:species.indexOf(kind)}},
        vertexShader,fragmentShader,transparent:translucent,depthWrite:!translucent,
        premultipliedAlpha:true,forceSinglePass:true,
        side:translucent||distant[kind]?THREE.DoubleSide:THREE.FrontSide,
        blending:translucent?THREE.NormalBlending:THREE.NoBlending,
      });
      const mesh=new THREE.InstancedMesh(g,m,list.length);
      mesh.name=kind==='Shoal'?'SilverFishShoals':`Marine${kind}`;
      mesh.userData={paintClass:kind==='Shaft'?'broad':'figure',paintRelief:.46,bloomWeight:0};
      mesh.boundingSphere=bounds.getBoundingSphere(new THREE.Sphere());
      mesh.renderOrder=kind==='Jelly'?2:kind==='Shaft'?1:0;
      this.group.interior.add(mesh);
      this.batches.push(mesh);
      return mesh;
    };
    for(const [kind,list] of population) {
      const cells=habitatCells(kind,list), bounds=new THREE.Box3();
      for(const cell of cells) bounds.union(cell.bounds);
      const near=batch(kind,list,geometries[kind],bounds);
      const lod=distant[kind];
      const far=lod && batch(kind,list,lod[0],bounds);
      if(far) far.name+='Distant';
      this.schools.push({kind,cells,near,far,limit:lod?.[1]??list.length});
    }
  }
  reset() {
    this.last=0;
    this.elapsed.set(-1,-1,-1);
    for(const hero of this.triggers) hero.start=-1;
  }
  update(state: SimulationState, camera: THREE.PerspectiveCamera) {
    if(state.t<this.last-.5) this.reset();
    this.last=state.t;
    this.group.visible=state.phase!=='hub' && (state.partingLatched||state.partingActive)
      && openAt(180,state.partingTime,state.partingLatched)>.963
      && meetAt(180,state.closeTime,state.closeActive)<.145;
    if(!this.group.visible) return;
    this.triggers.forEach((hero,i)=>{
      if(hero.start<0 && -state.playerPos.z>=hero.s-18
        && openAt(hero.s,state.partingTime,state.partingLatched)>.985
        && meetAt(hero.s,state.closeTime,state.closeActive)<.01) hero.start=state.t;
      this.elapsed.setComponent(i,hero.start<0?-1:Math.max(0,state.t-hero.start));
    });
    this.frustum.setFromProjectionMatrix(this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const {kind,cells,near,far,limit} of this.schools) {
      near.count=0;
      if(far) {
        far.count=0;
        for(const cell of cells) {
          cell.distance=cell.bounds.getCenter(this.center).distanceToSquared(camera.position);
        }
        cells.sort(nearestFirst);
      }
      for(const cell of cells) {
        const box=cell.bounds;
        const outer=Math.max(abs(box.max.z+90),abs(box.min.z+90));
        if(!this.frustum.intersectsBox(box) ||
          openAt(-box.min.z,state.partingTime,state.partingLatched)<=.963 ||
          meetAt(90+outer,state.closeTime,state.closeActive)>=.145 ||
          (kind==='Shaft' && state.dawn>=.68)) {
          cell.lastBatch=undefined;
          continue;
        }
        const useFar=far && (cell.distance>35*35 || near.count+cell.residents.length>limit);
        appendCell(useFar?far:near,cell);
      }
    }
    this.group.visible=false;
    for(const mesh of this.batches) {
      mesh.visible=mesh.count>0;
      if(!mesh.visible) continue;
      this.group.visible=true;
    }
    // All species share these uniform objects.
    const u=this.batches[0].material.uniforms;
    u.time.value=state.t*(state.reducedMotion?.58:1);
    u.parting.value=state.partingTime;
    u.latched.value=Number(state.partingLatched);
    u.closing.value=state.closeTime;
    u.closingActive.value=Number(state.closeActive);
    u.dawn.value=state.dawn;
    u.lightDir.value.copy(state.photometrics.keyDir);
  }
  dispose() {
    for(const mesh of this.batches) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    this.group.interior.clear();
    this.group.clear();
  }
}
