import * as THREE from 'three';
import { DEG2RAD, lerp, noiseSigned1D, smoothstep, TAU } from '../core/math.ts';
import { buildOrganicLoft, mergeSculptedParts } from '../core/sculptUtils.ts';
import type { PaintTextures } from '../core/types.ts';
import type { SimulationState } from '../core/worldContract.ts';
import { applyOilMaterial, OIL_PRESETS } from '../world/oilMaterials.ts';

export function getFlickerIntensity(t: number): number {
  return 1 + .054*Math.sin(13*t) + .031*Math.sin(21.7*t+1.2) + .045*noiseSigned1D(t*3.7);
}

// Sculpt in millimetres about the resting foot; convert once at mesh creation.
type Point = [number, number, number];
const V = THREE.Vector3;
const SIDES = 56;
const tip = new V(-74,51,0);
const gauss = (x: number) => Math.exp(-x*x);
const profile: [number,number][] = [
  [0,0],[24,0],[27,0],[28.4,.4],[30,3],[35,5],[41,6.7],[45,9],
  [47.5,12],[49.3,17],[50,22],[49.6,25],[48.2,28.8],[46,32],
  [45,33.3],[44,33.83],[43,34],[42,33.84],[40.8,33.2],[40,32],
  // Ease the recipe's undercut back toward the axis to keep the whole
  // cavity upward-facing, even on the inside of the pinched shoulder.
  [39.4,30.5],[38.8,28],[38.1,25],[37.6,23],[37,21],[36,18],
  [34.5,15],[32,12],[29.8,9.9],[27,7.7],[24,6],[16,5.85],[0,5.8],
];

// Both sides of the wall use the same pinch. Depress its centre below the
// shoulders, forming a channel with a raised ridge on either side of the wick.
function vesselPoint(radius: number, height: number, a: number) {
  const c = Math.cos(a), s = Math.sin(a);
  const spout = Math.exp(-8*(1+c));
  const neck = spout*smoothstep(4,29,height);
  const fluting = .35*Math.sin(3*a+.16*height)+.23*Math.sin(7*a-.09*height);
  const dent = 1.65*Math.exp(17*(Math.cos(a-1.16)-1))*gauss((height-22)/6);
  const r = radius+(fluting-dent)*smoothstep(3,15,height);
  const x = r*c-27*neck;
  const z = .94*r*s*(1-.54*neck);
  const channel = Math.exp(-58*(1+c));
  const y = height*(52/34) + smoothstep(12,33,height)*
    (-.45+.29*Math.sin(5*a)+.16*Math.cos(3*a)-8.6*channel);
  return new V(x,y,z);
}

function geometry(pos:number[], uv:number[], indices:number[], colors?:number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  if (colors) g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function saucer() {
  const pos:number[]=[], uv:number[]=[], indices:number[]=[], colors:number[]=[];
  const belly = new THREE.Color('#BD5E36'), rim = new THREE.Color('#EBA761');
  const soot = new THREE.Color('#291E26'), plum = new THREE.Color('#653848');
  const c = new THREE.Color();
  const last = profile.length-1;
  for (let j=0;j<=last;j++) {
    const [r,h] = profile[j];
    const pole = j===0 || j===last;
    for (let i=0;i<(pole ? 1 : SIDES);i++) {
      const a=TAU*i/SIDES;
      const p=vesselPoint(r,h,a);
      pos.push(p.x,p.y,p.z);
      // Planar atlas projection with a profile offset keeps the seam welded.
      uv.push(.5+p.x*.007,.5+p.z*.008+j*.019);
      const smoke=Math.exp(-16*(1+Math.cos(a)))*smoothstep(18,31,h);
      const firing=.9+.083*Math.sin(3*a+h*.24)+.071*Math.sin(7*a-.16*h)+.042*Math.cos(23*a+j*.7);
      c.copy(plum).lerp(belly,smoothstep(1,17,h))
        .lerp(rim,.83*smoothstep(29,34,h)+.14*gauss((h-26)/.71))
        .lerp(soot,smoke*.97).multiplyScalar(firing*(j>20 ? .72 : 1));
      colors.push(c.r,c.g,c.b);
    }
  }
  // At theta=0, profile tangent (+Y) × angular tangent (+Z) = +X.
  // This same order turns upwards over the lip and inwards into the well.
  const end=pos.length/3-1;
  for(let i=0;i<SIDES;i++) {
    const next=(i+1)%SIDES;
    indices.push(0,1+i,1+next);
    for(let j=0;j<last-2;j++) {
      const a=1+j*SIDES+i, b=1+j*SIDES+next;
      indices.push(a,a+SIDES,b,b,a+SIDES,b+SIDES);
    }
    indices.push(end,end-SIDES+next,end-SIDES+i);
  }
  return geometry(pos,uv,indices,colors);
}

// Intersect the actual inside profile with the oil level, including the spout.
// Leave a raised wet edge; a thin interrupted gold caustic follows the meniscus.
function meniscus() {
  const pos=[0,36,0], uv=[.5,.5], colors=[1,1,1], indices:number[]=[];
  const rings=[.47,.59,.63,.66,.85,.921,.954,.978,1.004];
  const glints:number[]=[];
  for(let j=0;j<rings.length;j++) {
    const t=rings[j];
    for(let i=0;i<SIDES;i++) {
      const a=i*TAU/SIDES, y=36+1.16*smoothstep(.93,1,t)**2;
      let p=vesselPoint(...profile[19],a);
      for(let k=20;k<profile.length;k++) {
        const q=vesselPoint(...profile[k],a);
        if(q.y<=y) { p.lerp(q,(p.y-y)/(p.y-q.y)); break; }
        p=q;
      }
      pos.push(t*p.x,y,t*p.z);
      uv.push(.5+t*p.x*.007,.5+t*p.z*.01);
      const gold=.73*gauss((t-.921)/.025)*Math.exp(3*(Math.cos(a-3.64)-1))*
        smoothstep(-.42,.3,Math.sin(12*a)+.4*Math.cos(26*a))+
        .56*gauss((t-.63)/.019)*Math.exp(22*(Math.cos(a-3.39)-1));
      glints.push(gold);
      colors.push(1+gold*6,1+gold*3,1);
      const b=1+j*SIDES+i, d=1+j*SIDES+(i+1)%SIDES;
      if(j===0) indices.push(0,d,b);
      else indices.push(b-SIDES,d-SIDES,b,b,d-SIDES,d);
    }
  }
  const g=geometry(pos,uv,indices,colors);
  g.setAttribute('glint',new THREE.Float32BufferAttribute([0,...glints],1));
  return g;
}

function sample(values: number[], t: number) {
  const x=t*(values.length-1), i=Math.min(values.length-2,Math.floor(x));
  return lerp(values[i],values[i+1],x-i);
}

function sweep(path: Point[], widths: number[], depths=widths, rows=20, sides=12) {
  return buildOrganicLoft(path.map(p=>new V(...p)),t=>({
    a:sample(widths,t), b:sample(depths,t), square:-.024, cheek:.021*Math.sin(t*6),
  }),{rows,sides});
}

function flax() {
  const path = new THREE.CatmullRomCurve3([new V(-27,31,0),new V(-48,37.8,1),
    new V(-61,42.5,0),new V(-69,46.3,-.7),tip]);
  const braid = [];
  for (let i=0;i<3;i++) {
    const points:THREE.Vector3[]=[];
    for(let j=0;j<=60;j++) {
      const v=j/60, angle=i*TAU/3+v*TAU*4.8;
      const p=path.getPointAt(v);
      const amp=1.18*(1-.69*smoothstep(.9,1,v));
      p.z+=Math.cos(angle)*amp;
      p.y+=Math.sin(angle)*amp;
      points.push(p);
    }
    braid.push(buildOrganicLoft(points,t=>({a:1.32-.31*t,b:1.21-.22*t}),{rows:40,sides:6}));
  }
  const g=mergeSculptedParts(braid);
  const uv=g.getAttribute('uv'), colors:number[]=[];
  const char=new THREE.Color('#26191E'), c=new THREE.Color();
  for(let i=0;i<uv.count;i++) {
    c.set('#B59656').lerp(char,smoothstep(.53,.89,uv.getY(i)));
    colors.push(c.r,c.g,c.b);
  }
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return g;
}

// Convert the overlapping anatomical lofts to ONE skin. Each loft ring stamps
// an oriented elliptical section into a small distance grid. Smooth union is
// applied between digits and palm, never between successive rings of a digit.
function cradlingHand() {
  const cell=3.65, nx=49, ny=35, nz=32, plane=nx*ny;
  const start=new V(-74,-58,-50);
  const field=new Float32Array(plane*nz).fill(20);
  const stamp=new Float32Array(field.length);
  function join(path:Point[], widths:number[], depths=widths, web=3) {
    const rows=36, sides=12;
    const g=sweep(path,widths,depths,rows,sides);
    const p=g.getAttribute('position');
    stamp.fill(20);
    const a=new V(), b=new V(), c=new V(), n=new V(), opposite=new V();
    for(let j=0;j<=rows;j++) {
      const id=j*(sides+1);
      a.fromBufferAttribute(p,id);
      opposite.fromBufferAttribute(p,id+6);
      c.lerpVectors(a,opposite,.5);
      a.sub(c);
      b.fromBufferAttribute(p,id+3).sub(c);
      const ra=a.length(), rb=b.length(), rc=Math.min(ra,rb,7);
      a.normalize(); b.normalize();
      n.crossVectors(a,b).normalize();
      const ex=(axis:'x'|'y'|'z')=>Math.ceil((Math.abs(a[axis])*ra+Math.abs(b[axis])*rb+Math.abs(n[axis])*rc+web+3)/cell);
      const dx=ex('x'),dy=ex('y'),dz=ex('z');
      const ix=Math.round((c.x-start.x)/cell), iy=Math.round((c.y-start.y)/cell), iz=Math.round((c.z-start.z)/cell);
      for(let z=Math.max(0,iz-dz);z<=Math.min(nz-1,iz+dz);z++) {
        const rz=start.z+z*cell-c.z;
        for(let y=Math.max(0,iy-dy);y<=Math.min(ny-1,iy+dy);y++) {
          const ry=start.y+y*cell-c.y;
          for(let x=Math.max(0,ix-dx);x<=Math.min(nx-1,ix+dx);x++) {
            const rx=start.x+x*cell-c.x;
            const u=(rx*a.x+ry*a.y+rz*a.z)/ra;
            const v=(rx*b.x+ry*b.y+rz*b.z)/rb;
            const w=(rx*n.x+ry*n.y+rz*n.z)/rc;
            const id=x+y*nx+z*plane;
            stamp[id]=Math.min(stamp[id],(Math.sqrt(u*u+v*v+w*w)-1)*rc);
          }
        }
      }
    }
    for(let i=0;i<field.length;i++) {
      const h=Math.max(0,web-Math.abs(field[i]-stamp[i]))/web;
      field[i]=Math.min(field[i],stamp[i])-.25*web*h*h;
    }
    g.dispose();
  }

  join([[82,-30,16],[63,-21,10],[40,-16,5],[16,-14,1],[-9,-11,0]],
    [24,28,35,40,39,34],[19,19,18,16,14,11],5);
  // The thenar pad wraps the outside wall; the thumb settles beside the loop.
  join([[65,-20,18],[49,-6,26],[43,8,31],[43,21,34]],
    [15,18,14,11],[16,16,13,10],5);
  join([[48,0,28],[43,16,34],[42,30,36],[43,41,32],[44,48,23],[44,51,15]],
    [13,13,12,11,10,9,5],[13,12,11,11,10,8,5],4);
  const nails:Point[]=[];
  for(let f=0;f<4;f++) {
    const z=(1.5-f)*19, x=[-44,-55,-52,-40][f], y=[16,15,11,7][f];
    const r=[9.7,10,9.3,8.2][f];
    join([[13,-14,z*.84],[-6,-10,z*.98],[-25,-8,z],[x+8,-3,z*1.06],
      [x-1,3,z*1.09],[x-3,y-2,z*1.11],[x,y+3,z*1.12]],
      [r*1.14,r*1.09,r,r*.92,r,r*.84,r*.89,r*.75,r*.42],
      [r*1.24,r*1.04,r*.96,r*.93,r*.93,r*.84,r*.82,r*.74,r*.42],3.4);
    nails.push([x-3,y-2,z*1.11]);
  }

  // Surface nets: one vertex per sign-changing cell, one consistently
  // oriented quad per crossing grid edge. Planar rest UVs cross every web.
  const ids=new Int32Array(field.length);
  const offsets=[0,1,nx,nx+1,plane,plane+1,plane+nx,plane+nx+1];
  const stride=[1,nx,plane];
  // A diagonal-only contact across a voxel face would give a non-manifold
  // edge. Close that sub-voxel gap at the nearer of the two outside corners.
  let adjusted=true;
  while(adjusted) {
    adjusted=false;
    for(let z=0;z<nz-1;z++) for(let y=0;y<ny-1;y++) for(let x=0;x<nx-1;x++) {
      const a=x+y*nx+z*plane;
      for(let axis=0;axis<3;axis++) {
        const b=a+stride[axis], c=a+stride[(axis+1)%3], d=b+c-a;
        if ((field[a]<0)===(field[b]<0) || (field[a]<0)!==(field[d]<0) ||
            (field[b]<0)!==(field[c]<0)) continue;
        const i=field[a]<0 ? b : a, j=field[a]<0 ? c : d;
        field[field[i]<field[j] ? i : j]=-.18;
        adjusted=true;
      }
    }
  }
  const xyz:number[]=[], uv:number[]=[], indices:number[]=[], colors:number[]=[];
  const pigment=new THREE.Color(), honey=new THREE.Color('#D58E61');
  for(let z=0;z<nz-1;z++) for(let y=0;y<ny-1;y++) for(let x=0;x<nx-1;x++) {
    const id=x+y*nx+z*plane;
    let mask=0;
    for(let i=0;i<8;i++) if(field[id+offsets[i]]<0) mask|=1<<i;
    if(!mask || mask===255) continue;
    let sx=0,sy=0,sz=0,hits=0;
    for(let i=0;i<8;i++) for(let axis=0;axis<3;axis++) {
      const bit=1<<axis;
      if(i&bit) continue;
      const a=field[id+offsets[i]], b=field[id+offsets[i+bit]];
      if((a<0)===(b<0)) continue;
      const t=a/(a-b);
      sx+=axis===0?t:i&1;
      sy+=axis===1?t:(i>>1)&1;
      sz+=axis===2?t:(i>>2)&1;
      hits++;
    }
    const px=start.x+cell*(x+sx/hits), py=start.y+cell*(y+sy/hits), pz=start.z+cell*(z+sz/hits);
    ids[id]=xyz.length/3;
    xyz.push(px,py,pz);
    uv.push(.5+px*.005+py*.001,.5+pz*.006+py*.003);
    pigment.set('#9E5D42').lerp(honey,.21+.43*smoothstep(-25,44,py)+.065*Math.sin(.24*px+.16*pz));
    const contact=smoothstep(-10,1,py)*(1-smoothstep(19,42,Math.hypot(px,pz)));
    pigment.multiplyScalar(1-.32*contact);
    colors.push(pigment.r,pigment.g,pigment.b);
    for(let axis=0;axis<3;axis++) {
      if((field[id]<0)===(field[id+stride[axis]]<0)) continue;
      const u=stride[(axis+1)%3], v=stride[(axis+2)%3];
      const a=ids[id], b=ids[id-u], c=ids[id-u-v], d=ids[id-v];
      if(field[id]<0) indices.push(a,b,c,a,c,d);
      else indices.push(a,d,c,a,c,b);
    }
  }
  const g=geometry(xyz,uv,indices,colors);
  const pos=g.getAttribute('position'), normal=g.getAttribute('normal'), color=g.getAttribute('color');
  const blush=new THREE.Color('#DBA087');
  // Low rounded nail plates remain part of the distal skin, including at
  // oblique views where a separately modelled plate could lift off the bed.
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    let plate=0;
    for(const [cx,cy,cz] of nails) {
      if(x>=cx || normal.getX(i)>-.44) continue;
      const q=((y-cy)/5.7)**2+((z-cz)/4.8)**2;
      plate=Math.max(plate,1-smoothstep(.64,1.35,q));
    }
    if(y>51 && normal.getY(i)>.41) {
      const q=((x-44)/6.1)**2+((z-22)/7.4)**2;
      plate=1-smoothstep(.68,1.28,q);
    }
    if(plate<=0) continue;
    pigment.fromBufferAttribute(color,i).lerp(blush,.62*plate);
    color.setXYZ(i,pigment.r,pigment.g,pigment.b);
    pos.setXYZ(i,x+.37*plate*normal.getX(i),y+.37*plate*normal.getY(i),z+.37*plate*normal.getZ(i));
  }
  g.computeVertexNormals();
  return g;
}

function cuff() {
  const path=[new V(65,-22,11),new V(89,-34,19),new V(126,-62,41),new V(197,-132,90)];
  return buildOrganicLoft(path,t=>{
    const lap=.5+.5*Math.sin(45*t+.68*Math.cos(16*t));
    const roll=3.1*gauss((t-.039)/.029)+2.2*gauss((t-.224)/.026);
    const r=30+14*t+1.6*lap+roll;
    return {a:r,b:r*.84,square:.042,cheek:.031,roll:t*.37};
  },{rows:32,sides:16,capEnd:false});
}

const flameVertex = /* glsl */ `
  attribute vec4 aFlameTint; // rgb = pigment, a = opacity
  attribute float aFlameHeight;
  varying float h;
  varying vec3 n, eye;
  varying vec4 vTint;
  uniform float clockT, motion, size;
  uniform vec2 wind;
  void main(){
    vec3 p=position;
    h=clamp(position.y/aFlameHeight,0.,1.);
    float v=h*aFlameHeight/53.;
    p.xz+=v*v*(wind+motion*vec2(2.7*sin(13.*clockT-6.*v),1.9*cos(11.*clockT-5.*v)));
    p.y*=1.+.058*motion*v*sin(12.*clockT);
    p*=size;
    vec4 mv=modelViewMatrix*vec4(p,1.);
    eye=-mv.xyz;
    n=normalMatrix*normal;
    vTint=aFlameTint;
    gl_Position=projectionMatrix*mv;
  }
`;
const flameFragment = /* glsl */ `
  varying float h;
  varying vec3 n,eye;
  varying vec4 vTint;
  uniform float emission;
  void main(){
    float face=max(dot(normalize(n),normalize(eye)),0.);
    float a=vTint.a*pow(face,.72)*(1.-smoothstep(.67,1.,h))*smoothstep(0.,.11,h);
    gl_FragColor=vec4(vTint.rgb*emission*(1.16-.29*h),a);
  }
`;

function wrappedDelta(angle:number, previous:number) {
  const delta=angle-previous;
  return Math.atan2(Math.sin(delta),Math.cos(delta));
}

class TurnSpring {
  value=0;
  private velocity=0;

  reset() {
    this.value=this.velocity=0;
  }

  advance(delta:number, dt:number) {
    // Exact critically damped response to a bounded angular rate.
    // (1 + omega*t) exp(-omega*t) leaves <2% after a quarter second.
    const omega=24, decay=Math.exp(-omega*dt);
    const target=-Math.tanh(delta/(3*dt));
    const offset=this.value-target, slope=this.velocity+omega*offset;
    this.value=target+(offset+slope*dt)*decay;
    this.velocity=(this.velocity-omega*slope*dt)*decay;
  }
}

export class HeldLampSystem {
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(61,1.6,.055,5);
  readonly getFlickerIntensity=getFlickerIntensity;
  private readonly rig=new THREE.Group();
  private readonly sky=new THREE.HemisphereLight();
  private readonly key=new THREE.DirectionalLight();
  private readonly wickLight=new THREE.PointLight('#FFB058',.013,.31,2);
  private readonly flame={
    clockT:{value:0},motion:{value:1},emission:{value:1},size:{value:1},
    wind:{value:new THREE.Vector2()},
  };
  private readonly materials=new Set<THREE.Material>();
  private readonly bob=new THREE.Vector2();
  private readonly horizontal=new TurnSpring();
  private readonly vertical=new TurnSpring();
  private lastTime=NaN;
  private heading=0;
  private pitch=0;
  private strideWeight=0;
  private readonly pose=new THREE.Group();

  constructor(textures: PaintTextures) {
    this.scene.name='HeldLampOverlayScene';
    this.key.position.set(-.52,.84,.64);
    this.scene.add(this.rig,this.sky,this.key);
    this.rig.add(this.pose,this.wickLight);
    this.pose.rotation.set(.19,.32,.065,'YXZ');
    this.wickLight.position.set(7,24,12);
    const vessel=new THREE.Group();
    vessel.position.copy(tip).negate();
    this.pose.add(vessel);
    const material=(color:string|null,preset:keyof typeof OIL_PRESETS,roughness=.83)=>{
      const m=new THREE.MeshStandardMaterial({color:color ?? '#FFFFFF',vertexColors:!color,roughness});
      applyOilMaterial(m,textures.brushRelief,OIL_PRESETS[preset]);
      return m;
    };
    const mesh=(name:string,parent:THREE.Group,g:THREE.BufferGeometry,m:THREE.Material)=>{
      this.materials.add(m);
      const item=new THREE.Mesh(g,m);
      item.name=name;
      item.userData.paintClass='fine';
      parent.add(item);
      return item;
    };
    const bowl=saucer();
    const handle=sweep([[42,19,-8],[51,23,-8],[56,34,-6],[54,44,-4],[44,48,-2]],
      [7,4,3.4,4,6],[5,3,3,3,4],13,10);
    // Size the fired piece including its handle after applying the dents.
    bowl.computeBoundingBox();
    handle.computeBoundingBox();
    const size=bowl.boundingBox!.clone().union(handle.boundingBox!).getSize(new V());
    vessel.scale.set(135/size.x,52/size.y,94/size.z);
    vessel.position.multiply(vessel.scale);
    const fillColor = (g: THREE.BufferGeometry, hex: string) => {
      const c = new THREE.Color(hex), n = g.getAttribute('position').count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.toArray(arr, 3 * i);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return g;
    };
    const clayGeo = mergeSculptedParts([bowl, fillColor(handle, '#AB5638')]);
    bowl.dispose();
    handle.dispose();
    mesh('TerracottaSaucerAndHandle',vessel,clayGeo,material(null,'clay'));
    const oil=new THREE.MeshStandardMaterial({color:'#352A0F',vertexColors:true,roughness:.215,metalness:.06});
    oil.onBeforeCompile=shader=>{
      shader.uniforms.wickEmission=this.flame.emission;
      shader.vertexShader='attribute float glint; varying float oilGlint;\n'+
        shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n oilGlint=glint;');
      shader.fragmentShader='varying float oilGlint;uniform float wickEmission;\n'+
        shader.fragmentShader.replace('#include <opaque_fragment>',`
          outgoingLight+=vec3(1.18,.57,.09)*oilGlint*wickEmission;
          #include <opaque_fragment>`);
    };
    mesh('OliveOilMeniscus',vessel,meniscus(),oil);
    const flaxGeo = flax(), cuffGeo = fillColor(cuff(), '#CEB38B');
    const linenGeo = mergeSculptedParts([flaxGeo, cuffGeo]);
    flaxGeo.dispose();
    cuffGeo.dispose();
    mesh('BraidedFlaxAndCuff',vessel,linenGeo,material(null,'robe'));
    mesh('CradlingHand',vessel,cradlingHand(),material(null,'skin',.72));

    // Merge all 3 additive flame shells into 1 single draw call (order-independent additive).
    const flameSpecs: readonly [number, number, [number, number, number], number][] = [
      [12, 5.3, [.12, .38, 1.27], .68],
      [53, 11.1, [1.74, .46, .035], .68],
      [35, 5.25, [1.83, 1.46, .74], .89],
    ];
    const flameParts: THREE.BufferGeometry[] = [];
    const flameMeta: { count: number; h: number; rgb: [number, number, number]; op: number }[] = [];
    for (const [height, radius, rgb, op] of flameSpecs) {
      const g = buildOrganicLoft([new V(), new V(0, height, 0)], t => {
        const r = .12 + radius * Math.sin(Math.PI * t ** .58) * (1 - .32 * t);
        return { a: r, b: r * .9, cheek: .041, roll: t * 2 };
      }, { rows: 13, sides: 12 });
      const ni = g.index ? g.toNonIndexed() : g;
      if (ni !== g) g.dispose();
      flameMeta.push({ count: ni.getAttribute('position').count, h: height, rgb, op });
      flameParts.push(ni);
    }
    const mergedFlame = mergeSculptedParts(flameParts);
    flameParts.forEach(p => p.dispose());
    const totalFlameVerts = mergedFlame.getAttribute('position').count;
    const tintAttr = new Float32Array(totalFlameVerts * 4);
    const heightAttr = new Float32Array(totalFlameVerts);
    let vOff = 0;
    for (const m of flameMeta) {
      for (let i = 0; i < m.count; i++) {
        const j = vOff + i;
        tintAttr[4 * j] = m.rgb[0];
        tintAttr[4 * j + 1] = m.rgb[1];
        tintAttr[4 * j + 2] = m.rgb[2];
        tintAttr[4 * j + 3] = m.op;
        heightAttr[j] = m.h;
      }
      vOff += m.count;
    }
    mergedFlame.setAttribute('aFlameTint', new THREE.BufferAttribute(tintAttr, 4));
    mergedFlame.setAttribute('aFlameHeight', new THREE.BufferAttribute(heightAttr, 1));
    const flameMat = new THREE.ShaderMaterial({
      uniforms: this.flame,
      vertexShader: flameVertex,
      fragmentShader: flameFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const flameMesh = mesh('LampFlameMerged', this.rig, mergedFlame, flameMat);
    flameMesh.userData.paintClass = 'emitter';
    flameMesh.userData.bloomWeight = .38;
    flameMesh.renderOrder = 21;
  }

  private updateCarry(state:SimulationState) {
    // Simulation time can cover several fixed steps, or none on a QA repaint.
    const dt=state.t-this.lastTime;
    const yaw=wrappedDelta(state.playerHeading,this.heading);
    const pitch=wrappedDelta(state.playerPitch,this.pitch);
    this.lastTime=state.t;
    this.heading=state.playerHeading;
    this.pitch=state.playerPitch;
    if(!this.rig.visible || state.reducedMotion) {
      this.horizontal.reset();
      this.vertical.reset();
      this.bob.set(0,0);
      this.strideWeight=0;
      this.lastTime=NaN;
      return;
    }
    if(state.paused || dt===0) return;
    const walk=Math.min(1,state.playerSpeed/1.5);
    if(!Number.isFinite(dt) || dt<0 || dt>.25 || Math.abs(state.dt)>.25 ||
       Math.abs(yaw)>.6 || Math.abs(pitch)>.6) {
      this.horizontal.reset();
      this.vertical.reset();
      this.strideWeight=walk;
    } else {
      this.horizontal.advance(yaw,dt);
      this.vertical.advance(pitch,dt);
      this.strideWeight=lerp(this.strideWeight,walk,1-Math.exp(-10*dt));
    }
    const w=this.strideWeight;
    this.bob.set(.004*w*Math.sin(state.stepPhase),
      .006*w*Math.sin(2*state.stepPhase)+.0015*(1-w)*Math.sin(1.42*state.t));
  }

  update(state:SimulationState, mainCamera:THREE.PerspectiveCamera) {
    const raise=smoothstep(0,1,state.lampRaise);
    this.rig.visible=state.phase!=='hub' && raise>.001;
    this.updateCarry(state);
    if(!this.rig.visible) return;
    const {fov,aspect}=mainCamera;
    if(this.camera.fov!==fov || this.camera.aspect!==aspect) {
      this.camera.fov=fov;
      this.camera.aspect=aspect;
      this.camera.updateProjectionMatrix();
    }
    const k=.49, halfHeight=k*Math.tan(fov*.5*DEG2RAD), viewWidth=2*halfHeight*aspect;
    const scale=Math.min(1,.148*viewWidth/.135);
    const x=this.horizontal.value, y=this.vertical.value, sway=3.5*DEG2RAD;
    this.rig.position.set(.295*viewWidth+this.bob.x+.014*x,
      -.71*halfHeight+this.bob.y+.014*y-.14*(1-raise),-k);
    this.rig.scale.setScalar(.001*scale);
    this.rig.rotation.set(.24*(1-raise)+sway*y,-sway*x,-.108*(1-raise));
    const dawn=smoothstep(.18,1,state.dawn);
    const flicker=lerp(1,getFlickerIntensity(state.t),state.reducedMotion ? .2 : 1);
    const power=raise*flicker*lerp(1,.072,dawn);
    this.flame.emission.value=power;
    this.flame.clockT.value=state.t;
    this.flame.motion.value=state.reducedMotion ? .17 : 1;
    this.flame.size.value=lerp(.12,1,raise)*lerp(1,.55,dawn);
    this.flame.wind.value.set(Math.sin(state.playerHeading),Math.cos(state.playerHeading)).multiplyScalar(12*state.wind);
    this.wickLight.intensity=.016*power*scale*scale;
    this.sky.color.copy(state.photometrics.hemiSky);
    this.sky.groundColor.copy(state.photometrics.hemiGround);
    this.sky.intensity=lerp(1.34,1.39,dawn);
    this.key.color.set('#FFD49F').lerp(state.photometrics.keyColor,.32+.68*dawn);
    this.key.intensity=lerp(1.97,1.51,dawn);
  }

  dispose() {
    this.rig.traverse(obj=>{if(obj instanceof THREE.Mesh) obj.geometry.dispose();});
    for(const m of this.materials) m.dispose();
  }
}
