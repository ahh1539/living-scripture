import * as THREE from 'three';
import { createRng, lerp, TAU } from '../core/math.ts';
import { buildOrganicLoft } from '../core/sculptUtils.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { ground, SEEDS, type SimulationState } from '../core/worldContract.ts';
import { applyOilMaterial } from './oilMaterials.ts';

const V = THREE.Vector3;
const ray = (a: number, r: number, h: number) => new V(r*Math.cos(a), h, r*Math.sin(a));
const ink = new THREE.Color('#102E2C'), olive = new THREE.Color('#2B5B3B');
const ochre = new THREE.Color('#E4B858'), bark = new THREE.Color('#573432');
const species = ['Acacia', 'ThornAcacia', 'DatePalm', 'Tamarisk', 'Sage', 'Broom', 'Scrub'];

// One indexed sculpture per species. Keep loft normals welded, but give each
// folded leaf its own paint coordinates and a separate spring weight.
class Plant {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private uv: number[] = [];
  private weights: number[] = [];
  private indices: number[] = [];

  point(p: THREE.Vector3, c: THREE.Color, u: number, v: number, tip = 0, ring = 0) {
    this.colors.push(c.r,c.g,c.b);
    this.uv.push(u,v);
    this.weights.push(tip,ring);
    return this.positions.push(p.x,p.y,p.z)/3-1;
  }
  face(...indices: number[]) { this.indices.push(...indices); }

  limb(path: THREE.Vector3[], radius: number, end: number, rows: number, sides = 3, palm = false) {
    const g = buildOrganicLoft(path, t => {
      const a = lerp(radius,end,t) + (palm ? 0.13*t**12 + 0.08*(1-t)**9 : 0);
      return {a,b:a*0.87,cheek:0.11,roll:t*0.68};
    }, {rows,sides,capStart:false,capEnd:false});
    const start = this.positions.length/3;
    const uv = g.getAttribute('uv');
    const c = new THREE.Color(), high = new THREE.Color(palm?'#C89152':'#987044');
    for (let i=0;i<uv.count;i++) {
      const t = uv.getY(i);
      const p = new V().fromBufferAttribute(g.getAttribute('position'),i);
      this.point(p,c.copy(bark).lerp(high,0.16+0.68*t),uv.getX(i),t,0,palm?1:0);
      this.normals[3*(start+i)] = g.getAttribute('normal').getX(i);
      this.normals[3*(start+i)+1] = g.getAttribute('normal').getY(i);
      this.normals[3*(start+i)+2] = g.getAttribute('normal').getZ(i);
    }
    for (let i=0;i<g.index!.count;i++) this.face(start+g.index!.getX(i));
    g.dispose();
  }

  // A raised, curling spine with staggered split ends. The flanks turn
  // through different planes so the tufts still read from below the bluff.
  spray(p: THREE.Vector3, a: number, span: number, rise: number, width: number,
        mid: THREE.Color, sun: THREE.Color, tilt: number) {
    const at = (t:number,w:number,h:number) => p.clone()
      .add(ray(a,span*t,rise*t+h)).add(ray(a+1.57+t*0.46,width*w,w*tilt));
    const b = this.point(p,ink,0.5,0);
    const l = this.point(at(0.46,-1,0.04),mid,0,0.46,0.25);
    const m = this.point(at(0.62,0,0.19*span),mid,0.52,0.62,0.46);
    const r = this.point(at(0.38,0.86,-0.03),olive,1,0.38,0.23);
    const t = this.point(at(1,0.15,0),sun,0.55,1,1);
    const f = this.point(at(0.91,-0.82,-0.06),mid,0.1,0.91,0.84);
    const g = this.point(at(0.83,0.94,0.07),sun,0.92,0.83,0.91);
    const notch = this.point(at(0.73,-0.46,0.12*span),mid,0.3,0.73,0.64);
    const split = this.point(at(0.69,0.49,0.09*span),mid,0.75,0.69,0.63);
    this.face(b,l,m,b,m,r,l,f,notch,l,notch,m,notch,t,m,m,t,split,m,split,r,split,g,r);
  }
  finish() {
    const g = new THREE.BufferGeometry();
    for (const [name,data,size] of [
      ['position',this.positions,3],['color',this.colors,3],['uv',this.uv,2],['botany',this.weights,2]
    ] as const) g.setAttribute(name,new THREE.Float32BufferAttribute(data,size));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    const n = g.getAttribute('normal');
    this.normals.forEach((v,i)=>{ n.array[i]=v; });
    g.computeBoundingSphere();
    return g;
  }
}

function acacia(variant:number) {
  const tree = new Plant(), rng = createRng(SEEDS.SCENERY,880+variant);
  const fork = new V(0.44,1.45+0.32*variant,0.35);
  tree.limb([new V(0,-0.29,0),new V(-0.14,0.42,0),new V(0.29,0.98,0.06),fork],0.31,0.15,5,5);
  for (let i=0;i<4;i++) {
    const a = i*1.57+0.2;
    tree.limb([new V(-0.1,0.44,0),ray(a,0.41,0.1),ray(a+0.24,0.93,-0.34)],0.15,0.03,2);
  }
  for (let i=0;i<5;i++) {
    const a = i*2.4+0.35*rng(), length = 1.28+0.84*rng();
    const elbow = fork.clone().add(ray(a-0.28,length*0.56,0.42+rng()*0.4));
    const end = fork.clone().add(ray(a,length,0.91+rng()*0.92));
    end.z += 0.54;
    tree.limb([fork,elbow,end],0.13,0.035,3);
    const spur = end.clone().add(ray(a+1.67,0.83,0.38-rng()*0.74));
    tree.limb([end.clone().lerp(elbow,0.14),spur],0.055,0.019,1);
    for (let k=0;k<5;k++) {
      tree.spray(k<3?end:spur,a+k*2.4,0.66+rng()*0.81,0.12+rng()*0.59,
        0.37+rng()*0.38,olive,k%3?new THREE.Color('#779243'):ochre,(rng()-0.5)*0.56);
    }
  }
  return tree.finish();
}

function palm() {
  const tree = new Plant(), top = new V(0.78,5.15,0.24);
  tree.limb([new V(0,-0.3,0),new V(0.1,1.4,0),new V(0.74,3.9,0.25),
    new V(0.8,4.83,0.26),top],0.23,0.14,8,5,true);
  const amber = new THREE.Color('#D88723');
  for (let i=0;i<3;i++) {
    const a = i*2.1;
    const apex = tree.point(top,olive,0.5,0);
    const fruit = top.clone().add(ray(a,0.4,-0.57));
    const base = tree.point(fruit.clone().add(ray(a,0.05,-0.35)),amber,0.5,1);
    for (let k=0;k<3;k++) tree.point(fruit.clone().add(ray(k*2.094,0.21,0)),k?amber:ochre,k/2,0.6);
    for (let k=0;k<3;k++) {
      const j = base+1+k, next = base+1+(k+1)%3;
      tree.face(apex,j,next,base,next,j);
    }
  }
  // Four shoots, seven arches, five spent fronds. Five triangles in the
  // rachis plus five separately pointed pinnae along either edge.
  for (let i=0;i<16;i++) {
    const tier = i<4?0:i<11?1:2, a = i*2.4;
    const span = [1.28,2.63,2.07][tier]+0.26*Math.sin(i*3.6);
    const rise = [3.2,2.75,1.68][tier], bend = [1.3,2.93,3.21][tier]+0.23*Math.sin(i);
    const at = (t:number,w:number,h=0) => top.clone()
      .add(ray(a,span*t,t*(rise-bend*t)+h)).add(ray(a+1.57,w,0));
    const mid = tier===2?new THREE.Color('#897338'):i%2?olive:new THREE.Color('#557938');
    const tip = tier===2?ochre:new THREE.Color('#ABB745');
    const b = tree.point(at(0,-0.07),ink,0,0);
    tree.point(at(0,0.07),ink,1,0);
    for (const t of [0.34,0.68]) for (const sign of [-1,1])
      tree.point(at(t,sign*0.066),mid,(sign+1)/2,t,t);
    tree.point(at(1,0),tip,0.5,1,1);
    tree.face(b,b+1,b+2,b+1,b+3,b+2,b+2,b+3,b+4,b+3,b+5,b+4,b+4,b+5,b+6);
    for (const sign of [-1,1]) for (let k=0;k<5;k++) {
      const t = 0.08+k*0.16;
      const w = 0.49*Math.sin(Math.PI*(t+0.08))**0.62;
      // Interpolate the actual polygonal rachis, including the drooping end.
      const spine = (u:number) => {
        const v = Math.floor(u/0.34)*0.34, next = Math.min(1,v+0.34);
        return at(v,0).lerp(at(next,0),(u-v)/(next-v));
      };
      const j = tree.point(spine(t),mid,0,t,t);
      tree.point(spine(t+0.19),mid,0,t+0.19,t+0.19);
      tree.point(at(t+0.24,sign*w,-0.23-0.07*sign),tip,1,t+0.24,t+0.24);
      tree.face(j,j+1,j+2);
    }
  }
  return tree.finish();
}

function thicket(kind:number) {
  const tree = new Plant(), rng = createRng(SEEDS.SCENERY,920+kind);
  const tall = kind===3, broom = kind===5;
  const mid = new THREE.Color(['#467961','#59877C','#79772D','#38594A'][kind-3]);
  const tip = new THREE.Color(['#F3A879','#B5C989','#FFCB43','#AE943E'][kind-3]);
  for (let i=0;i<(tall?7:4);i++) {
    const a = i*2.4;
    const p = ray(a,(tall?1:0.43)*(0.38+rng()),(tall?1.26:0.28)*(0.7+rng()));
    tree.limb([new V(0,-0.15,0),ray(a-0.54,p.x*0.14,p.y*0.61),p],tall?0.086:0.04,0.012,tall?3:1);
    for (let j=0;j<(tall?5:3);j++) {
      tree.spray(p,a+j*2.4,(0.42+rng())*(tall?0.8:0.35),(0.35+rng())*(tall?0.96:broom?0.67:0.32),
        tall?0.28:broom?0.065:0.15,mid,j%3?tip:mid,(rng()-0.5)*0.2);
    }
  }
  return tree.finish();
}

export class FoliageSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({
    name:'DawnGrove',side:THREE.DoubleSide,vertexColors:true,roughness:0.89
  });
  private readonly uniforms = {
    groveTime:{value:0}, groveWind:{value:0}, groveDawn:{value:0}, groveSun:{value:new V()}
  };
  private readonly shapes = [acacia(0),acacia(1),palm(),thicket(3),thicket(4),thicket(5),thicket(6)];
  private readonly frustum = new THREE.Frustum();
  private readonly vp = new THREE.Matrix4();
  private readonly batches: (()=>void)[] = [];

  constructor(textures:PaintTextures) {
    this.group.name = 'FoliageSystem';
    const material = this.material;
    applyOilMaterial(material,textures.brushRelief,{repeats:new THREE.Vector2(1.2,3.6),amount:0.94});
    const oil = material.onBeforeCompile;
    material.customProgramCacheKey = ()=>'living-grove-impasto';
    material.onBeforeCompile = (shader,renderer)=>{
      oil.call(material,shader,renderer);
      Object.assign(shader.uniforms,this.uniforms);
      shader.vertexShader = `
        attribute vec2 botany;
        varying vec2 vBotany;
        uniform float groveTime, groveWind;
      `+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vBotany = botany;
        float phase = dot(instanceMatrix[3].xz,vec2(.68,.31))+groveTime*1.93;
        float flex = smoothstep(.0,4.9,position.y);
        float gust = flex*(.115+.051*sin(phase))
          + botany.x*(.105+.07*sin(phase-1.57*botany.x+position.x));
        transformed += inverse(mat3(instanceMatrix))*vec3(.028*flex*sin(phase),0.,gust)*groveWind;
      `);
      shader.fragmentShader = `
        varying vec2 vBotany;
        uniform vec3 groveSun;
        uniform float groveDawn;
      `+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        float scars = sin(vOilUV.y*164.+2.1*sin(vOilUV.x*25.13)+oilDab.g*3.);
        diffuseColor.rgb *= 1.+vBotany.y*(.19*scars+.17*oilDab.b);
      `).replace('#include <opaque_fragment>',`
        vec3 dawnDir = mat3(viewMatrix)*groveSun;
        float sunward = dot(normal,dawnDir);
        float through = pow(max(0.,dot(-oilEye,dawnDir)),3.);
        float edge = .19+.41*oilEdge+.4*abs(sunward);
        vec3 glaze = mix(vec3(.78,.48,.096),diffuseColor.rgb,.28);
        outgoingLight += glaze*groveDawn*vBotany.x*edge*(.42*max(0.,sunward)+through)
          *(.62+.75*oilMark);
        #include <opaque_fragment>
      `);
    };
    const rng = createRng(SEEDS.SCENERY,896);
    const dummy = new THREE.Object3D();
    const placements = species.map(()=>[] as THREE.Matrix4[]);
    const plant = (kind:number,x:number,s:number,size:number)=>{
      dummy.position.set(x,ground(x,s)-0.045,-s);
      dummy.rotation.y = kind<2?(rng()-0.5)*1.86:rng()*TAU;
      dummy.scale.set(size,size*(0.87+0.32*rng()),size*(0.84+0.22*rng()));
      dummy.updateMatrix();
      placements[kind].push(dummy.matrix.clone());
    };
    for (const west of [true,false]) {
      for (const side of [-1,1]) {
        // Each row follows the foot of the sandstone rather than its centre.
        // Behind the singers reserve a widening cone from the eye at s=210.
        const stations = west?[-4.4,-6,-9,-12,-15,-18,-21,-24,-27,-30,-33,-36,-39,-42,-44,-47]:
          [185,186.8,188,190,191.5,194,196,198,201,204,207,211,215,218,221,224,226,228,230,232,235,238,241,244];
        stations.forEach((station,i)=>{
          const s = station+(rng()-0.5)*0.77;
          const kind = [2,3,0,2,1,3,2,0,3,1,2,3][(i+(side<0?2:0))%12];
          const depth = Math.max(0,s-210);
          const inner = west ? 15.1+Math.max(0,-s-29)*0.51 :
            s<218 ? 11.85 : Math.max(side<0?12:8.3,depth*(side<0?0.65:0.285)+3.25);
          const x = side*(inner+rng()*(west?3.9:2.35));
          const size = 0.69+rng()*0.36;
          plant(kind,x,s,size);
          for (let j=0;j<3;j++) {
            const bx = x+side*(rng()*3.6-1.2);
            const bs = s+(rng()-0.5)*3.4;
            if (west ? bs < -45 || bs > -6 || Math.abs(bx)<15 : bs<185 || bs>245) continue;
            plant(4+(i+j)%3,bx,bs,0.45+rng()*0.81);
          }
        });
        if (west) {
          plant(2,side*31,-45,1.18);
          plant(1,side*33,-34,1.25);
        } else {
          plant(2,side<0?-17.6:9.8,230,1.13);
          plant(3,side<0?-19.5:11.2,233,0.93);
        }
      }
    }
    // One InstancedMesh per species across both shores with per-tree frustum compaction (14 -> 7 draws).
    placements.forEach((matrices,i)=>{
      const shape = this.shapes[i];
      const mesh = new THREE.InstancedMesh(shape,material,matrices.length);
      mesh.name = species[i];
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      // No duplicate depth submissions; the crowns also move in the beauty shader.
      mesh.castShadow = false;
      const spheres = matrices.map((m,j)=>{
        mesh.setMatrixAt(j,m);
        const sphere = shape.boundingSphere!.clone().applyMatrix4(m);
        sphere.radius += 0.4;
        return sphere;
      });
      mesh.computeBoundingSphere();
      mesh.boundingSphere!.radius += 0.4;
      const active = new Uint8Array(matrices.length).fill(1);
      this.batches.push(()=>{
        let changed = false;
        for (let j=0;j<spheres.length;j++) {
          const show = this.frustum.intersectsSphere(spheres[j])?1:0;
          if (show!==active[j]) changed = true;
          active[j] = show;
        }
        if (!changed) return;
        let n = 0;
        for (let j=0;j<matrices.length;j++) if (active[j]) mesh.setMatrixAt(n++,matrices[j]);
        mesh.visible = n>0;
        mesh.count = n;
        mesh.instanceMatrix.needsUpdate = true;
      });
      this.group.add(mesh);
    });
  }

  update(state:SimulationState,camera:THREE.PerspectiveCamera) {
    this.uniforms.groveTime.value = state.t;
    this.uniforms.groveWind.value = state.reducedMotion?0:state.wind;
    this.uniforms.groveDawn.value = state.dawn;
    this.uniforms.groveSun.value.copy(state.sunDir);
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for (const update of this.batches) update();
  }

  dispose() {
    for (const mesh of this.group.children) if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    for (const shape of this.shapes) shape.dispose();
    this.material.dispose();
  }
}
