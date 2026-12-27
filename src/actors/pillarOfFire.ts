import * as THREE from 'three';
import { createRng, lerp, sat, smoothstep, TAU } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { chariotPose, createChariotPoseScratch, ground, PURSUIT, SEEDS, type SimulationState } from '../core/worldContract.ts';

const N = 64;
const voxel = (x: number, y: number, z: number) => (x & 63) + ((y & 63) << 6) + ((z & 63) << 12);

// Periodic lattice, sampled at voxel centres. Precompute each octave's corners
// so the inner loop does no hashing and never allocates.
function octave(cells: number, random: () => number) {
  const values = Float32Array.from({ length: cells ** 3 }, random);
  const mask = cells - 1;
  return (x: number, y: number, z: number) => {
    x *= cells; y *= cells; z *= cells;
    const i = x | 0, j = y | 0, k = z | 0;
    const a = (i + 1) & mask, b = ((j + 1) & mask) * cells;
    const c = ((k + 1) & mask) * cells * cells;
    const v = j * cells, w = k * cells * cells;
    const u = smoothstep(0, 1, x - i), t = smoothstep(0, 1, y - j);
    return lerp(
      lerp(lerp(values[w+v+i], values[w+v+a], u), lerp(values[w+b+i], values[w+b+a], u), t),
      lerp(lerp(values[c+v+i], values[c+v+a], u), lerp(values[c+b+i], values[c+b+a], u), t),
      smoothstep(0, 1, z - k)
    );
  };
}

function bakeStorm() {
  const random = createRng(SEEDS.ACTORS, 41);
  const [a, b, c, d, psi] = [4, 8, 16, 32, 8].map(n => octave(n, random));
  const features = Float32Array.from({ length: 8 ** 3 * 3 }, random);
  const potential = new Float32Array(N ** 3);
  const data = new Uint8Array(N ** 3 * 4);
  let sum = 0, squares = 0;
  for (let i = 0; i < potential.length; i++) {
    const x = ((i & 63) + .5) / N, y = (((i >> 6) & 63) + .5) / N, z = ((i >> 12) + .5) / N;
    potential[i] = psi(x, y, z);
    const f = (8*a(x,y,z) + 4*b(x,y,z) + 2*c(x,y,z) + d(x,y,z)) / 15;
    sum += f;
    squares += f*f;
    data[i*4] = Math.round(255*f);
    let nearest = 1;
    const px = x*8, py = y*8, pz = z*8;
    for (let k = (pz|0)-1; k <= (pz|0)+1; k++)
      for (let j = (py|0)-1; j <= (py|0)+1; j++)
        for (let h = (px|0)-1; h <= (px|0)+1; h++) {
          const id = ((h&7) + 8*(j&7) + 64*(k&7))*3;
          const dx = h + features[id] - px, dy = j + features[id+1] - py, dz = k + features[id+2] - pz;
          nearest = Math.min(nearest, dx*dx + dy*dy + dz*dz);
        }
    data[i*4+1] = Math.round(255*(1 - Math.sqrt(nearest)));
  }
  const mean = sum / potential.length;
  const gain = .19 / Math.sqrt(squares / potential.length - mean*mean);
  const curl = new Float32Array(2 * potential.length);
  const hist = new Uint32Array(1025);
  for (let i = 0; i < potential.length; i++) {
    const x = i & 63, y = (i >> 6) & 63, z = i >> 12;
    curl[2*i] = potential[voxel(x,y,z+1)] - potential[voxel(x,y,z-1)];
    curl[2*i+1] = potential[voxel(x-1,y,z)] - potential[voxel(x+1,y,z)];
    hist[Math.round(1024 * Math.abs(curl[2*i]))]++;
    hist[Math.round(1024 * Math.abs(curl[2*i+1]))]++;
  }
  let p95 = 0, count = 0;
  while (count < .95 * curl.length) count += hist[p95++];
  for (let i = 0; i < potential.length; i++) {
    data[4*i] = Math.round(255 * sat(.5 + (data[4*i]/255 - mean)*gain));
    data[4*i+2] = Math.round(255 * sat(.5 + 512*curl[2*i]/p95));
    data[4*i+3] = Math.round(255 * sat(.5 + 512*curl[2*i+1]/p95));
  }
  return data;
}

// Progressive best-candidate blue noise on the flat torus. Maintain nearest
// squared distances only for unranked pixels, swapping the winner off the list.
function bakeJitter() {
  const random = createRng(SEEDS.ACTORS, 42);
  const tile = new Uint8Array(N*N);
  const remaining = Uint16Array.from(tile, (_, i) => i);
  const distance = new Uint16Array(N*N).fill(N*N);
  const sq = Uint16Array.from({ length: N }, (_, i) => Math.min(i, N-i) ** 2);
  for (let n = tile.length; n; n--) {
    let best = -1, winner = 0;
    for (let c = 0; c < 32; c++) {
      const candidate = (random()*n) | 0;
      const d = distance[remaining[candidate]];
      if (d > best) { best = d; winner = candidate; }
    }
    const id = remaining[winner];
    tile[id] = (tile.length - n) >> 4;
    remaining[winner] = remaining[n-1];
    for (let j = 0; j < n-1; j++) {
      const other = remaining[j];
      const d = sq[(id-other)&63] + sq[((id>>6)-(other>>6))&63];
      if (d < distance[other]) distance[other] = d;
    }
  }
  return tile;
}

let stormBytes: ReturnType<typeof bakeStorm> | undefined;
let jitterBytes: ReturnType<typeof bakeJitter> | undefined;

const vertex = /* glsl */ `
  out vec3 world;
  void main(){
    world = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
  }
`;

// The ray is sheared into a straight cylinder, or scaled into a unit sphere.
// Keep d unnormalised after that transform: every t and ds is still in metres.
const fragment = /* glsl */ `
  in vec3 world;
  out vec4 frag;
  uniform highp sampler3D field;
  uniform highp sampler2D blue, sceneDepth, brush;
  uniform vec3 origin, extent, fogTint, lightDir;
  uniform vec2 shear, clipNF;
  uniform float clockT, lift, opening, dissolve, shaft, weight, fog;
  uniform bool hasDepth;
  uniform mat4 projectionMatrix;
  mat2 spin(float a){ float c=cos(a), s=sin(a); return mat2(c,s,-s,c); }
  bool span(vec3 o,vec3 d,float radius,inout float lo,inout float hi){
    #ifdef CLOUD
      o/=extent; d/=extent;
      float a=dot(d,d), b=dot(d,o), c=dot(o,o)-1.;
    #else
      float a=dot(d.xz,d.xz), b=dot(d.xz,o.xz), c=dot(o.xz,o.xz)-radius*radius;
      if(abs(d.y)<1e-6){
        if(o.y<0. || o.y>extent.y) return false;
      }else{
        vec2 ends=(vec2(0.,extent.y)-o.y)/d.y;
        lo=max(lo,min(ends.x,ends.y)); hi=min(hi,max(ends.x,ends.y));
      }
    #endif
    if(a<1e-10) return c<=0. && hi>lo;
    float h=b*b-a*c;
    if(h<=0.) return false;
    lo=max(lo,(-b-sqrt(h))/a); hi=min(hi,(-b+sqrt(h))/a);
    return hi>lo;
  }

  // RGB is the local source function; A is extinction per metre.
  vec4 medium(vec3 p){
    #ifdef LANCE
      float v=p.y/extent.y;
      float radius=mix(extent.x,extent.x*.18,v);
      vec2 q=p.xz/radius;
      float r=length(q);
      if(r>=1.) return vec4(0.);
      vec4 dust=textureLod(field,p*vec3(.073,.032,.073)+vec3(0.,clockT*.035,0.),0.);
      vec4 rays=textureLod(field,vec3(q*.82,v*.08+clockT*.014),0.);
      float shadow=smoothstep(.12,.77,dust.r*.42+rays.r*.58);
      float streak=smoothstep(.36,.78,rays.g+.16*dust.g);
      float core=exp(-r*r*19.);
      float veil=(1.-smoothstep(.15,1.,r))*(.24+.76*shadow);
      float density=veil*(.045+.09*streak)+core*.19;
      density*=smoothstep(0.,.018,v)*(1.-smoothstep(.97,1.,v));
      return vec4(mix(vec3(1.35,.52,.085),vec3(2.35,1.55,.49),core+.12*streak),
                  density*shaft*weight*sqrt(extent.x/radius));
    #else
      float r=length(p.xz);
      #ifdef CLOUD
        vec3 local=p/extent;
        float bound=length(local);
        if(bound>=1.) return vec4(0.);
        vec3 q=p*vec3(.036,.048,.036);
        q.xz=spin(.098*r-.13*clockT)*q.xz;
        q.y-=.017*clockT;
      #else
        float h=p.y/extent.y;
        if(p.y<=0. || h>=1.) return vec4(0.);
        // Unwarped, world-space support. Even the most displaced eddy dies
        // before 3.10 m at the shelf. No eye- or heading-dependent cutout.
        float radius=mix(3.10,7.8,smoothstep(10.,24.,p.y+origin.y));
        radius+=1.6*smoothstep(.71,1.,h);
        if(r>=radius) return vec4(0.);
        float bound=r/radius;
        vec3 q=p*vec3(.059,.025,.059);
        q.xz=spin(.117*p.y-.24*clockT)*q.xz;
        q.y-=.056*clockT;
      #endif
      vec4 big=textureLod(field,q,0.);
      vec2 curl=2.*big.ba-1.;
      #ifdef CLOUD
        vec3 bank=local;
        bank.y+=.14*sin(.32*p.x+.19*p.z)+.12*curl.x;
        bank.x-=opening*.16*tanh(.65*p.x);
        float maxBillow=.52*big.r+.34*big.g+.14;
        float bankCheck=maxBillow+.32-.79*length(bank);
        #ifdef PEEL
          if(bankCheck<=.06) return vec4(0.);
        #else
          float well=length(vec3(p.x/1.75,p.y/4.8,p.z/3.4));
          if(bankCheck<=.06 && (opening<=0. || well>=1.15)) return vec4(0.);
        #endif
      #else
        float warped=length(p.xz/radius+curl*.21+vec2(.08*sin(.51*p.y-.55*clockT),.04*cos(.69*p.y)));
        if(bound>=.55 && warped>=.57 && (.52*big.r+.34*big.g+.35-.68*warped)<=.075) return vec4(0.);
      #endif
      q.xz+=.059*curl;
      vec4 fine=textureLod(field,q.zxy*vec3(2.37,2.37,1.67)+vec3(.12,.33,-clockT*.031),0.);
      float billow=.52*big.r+.34*big.g+.14*fine.r-.19*(1.-fine.g);
      float light=textureLod(field,q+lightDir*.074,0.).r;
      float edgeLight=smoothstep(.05,.69,big.g+.54*(big.r-light)-.18*fine.g);
      float stroke=textureLod(brush,vec2(q.y+q.z*.32,q.x*2.5+q.z)+.035*curl,1.).r;
      vec3 smoke=mix(vec3(.004,.0065,.0176),vec3(.0212,.0168,.0545),smoothstep(.1,.6,billow));
      smoke+=vec3(.093,.117,.174)*edgeLight*edgeLight*(.58+.72*stroke);
      #ifdef CLOUD
        float shell=1.-smoothstep(.77,1.,bound);
        // Pull cloud banks sideways around the well. The lopsided outline
        // comes from the density field, well inside the proxy's horizon.
        float cloud=shell*smoothstep(.06,.42,billow+.32-.79*length(bank));
        #ifdef PEEL
          return vec4(smoke,cloud*weight);
        #else
          // A feathered north/south cleft cuts all the way through the cloud.
          float cleft=abs(p.x+1.12*curl.x+.41*sin(p.y*.94));
          float gap=opening*(1.-smoothstep(.86,2.54,cleft))*(1.-smoothstep(.36,.88,local.y));
          float aperture=opening*(1.-smoothstep(.32,1.15,well));
          float rim=opening*exp(-.27*cleft)*(.45+.55*edgeLight);
          float sun=smoothstep(.27,.97,.55*edgeLight+.34*big.r+.36*local.y+.16*stroke);
          vec3 rose=mix(vec3(.048,.039,.14),vec3(.86,.234,.167),sun);
          rose=mix(rose,vec3(1.59,.83,.23),smoothstep(.62,1.,sun));
          vec3 color=mix(smoke,rose,.17+.83*lift);
          color+=rim*vec3(1.8,.76,.11);
          color=mix(color,mix(vec3(.54,.15,.19),vec3(1.21,.59,.36),sun),dissolve);
          float density=cloud*(1.-gap)*.81;
          color=mix(color,vec3(3.4,1.96,.48),aperture/max(.001,density+aperture));
          return vec4(color,(density+aperture)*(1.-dissolve)*(1.-dissolve));
        #endif
      #else
        float cap=smoothstep(0.,1.4,p.y)*(1.-smoothstep(.91,1.,h));
        float shell=(1.-smoothstep(.68,1.,bound))*cap;
        float cloud=smoothstep(.075,.39,billow+.21-.68*warped);
        float core=1.-smoothstep(.19,.57,warped);
        // World azimuth stays fixed while noise and streak coordinates turn.
        float east=smoothstep(-.18,.24,-p.z/max(.08,r)+.12*(big.r-.5));
        float path=sin(24.*q.x+8.*q.z+4.*big.r+1.7*fine.r);
        float streak=.41*big.r+.29*fine.g+.17*fine.r+.13*stroke+.17*path;
        float heat=smoothstep(.38,.82,streak+.095*core);
        float flame=smoothstep(.31,.56,streak)*(.19+.81*(1.-smoothstep(.38,.86,warped)));
        // sRGB D45218 / F28D24 / FFBF34 converted to linear, scaled by heat.
        vec3 pigment=mix(vec3(.658,.084,.009),vec3(.888,.266,.018),smoothstep(.06,.62,heat));
        pigment=mix(pigment,vec3(1.,.521,.034),smoothstep(.53,.97,heat));
        vec3 fire=pigment*(.96+.95*heat);
        float thread=core*smoothstep(.80,.94,streak)*(1.-smoothstep(.035,.17,abs(path-.87)));
        fire=mix(fire,vec3(2.76,2.12,.97),thread);
        smoke+=vec3(.075,.022,.004)*smoothstep(.7,.9,streak)*(1.-smoothstep(.06,.19,abs(path-.62)));
        float blackout=1.-smoothstep(.31,.55,bound);
        float sigma=mix(1.86*cloud+4.3*blackout,.51*cloud+core*(.61+.71*flame),east);
        return vec4(mix(smoke,fire,east*flame),sigma*shell*weight);
      #endif
    #endif
  }

  vec4 marchPillar(vec3 o,vec3 d,float sceneT){
    float lo=0., hi=sceneT;
    if(!span(o,d,extent.x,lo,hi)) return vec4(0.);
    #if !defined(CLOUD) && !defined(LANCE)
      // Tighten the marching interval on grazing, low-altitude views.
      float top=origin.y+max(o.y+lo*d.y,o.y+hi*d.y);
      float bound=mix(3.10,extent.x,smoothstep(10.,24.,top));
      if(top<24. && !span(o,d,bound,lo,hi)) return vec4(0.);
    #endif
    float ds=(hi-lo)/28.;
    float jitter=(255.*texelFetch(blue,ivec2(gl_FragCoord.xy)&63,0).r+.5)/256.;
    vec3 C=vec3(0.); float T=1.;
    for(int i=0;i<28;i++){
      if(T<.008) break;
      float t=lo+(float(i)+jitter)*ds;
      vec4 sampleV=medium(o+t*d);
      float alpha=1.-exp(-sampleV.a*ds*smoothstep(0.,.21,sceneT-t));
      C+=T*alpha*sampleV.rgb;
      T*=1.-alpha;
    }
    float haze=fog*lo;
    return vec4(mix(fogTint*(1.-T),C,exp(-haze*haze*.20)),1.-T);
  }
  void main(){
    vec3 ray=normalize(world-cameraPosition);
    float axial=max(.0001,-(mat3(viewMatrix)*ray).z);
    float sceneT=clipNF.y/axial;
    if(hasDepth){
      float z=texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r;
      sceneT=clipNF.x*clipNF.y/(mix(clipNF.y,clipNF.x,z)*axial);
    }
    vec3 o=cameraPosition-origin, d=ray;
    o.xz-=o.y*shear; d.xz-=d.y*shear;
    frag=marchPillar(o,d,sceneT);
    if(frag.a<.0005) discard;
  }
`;

interface VolumeEntry {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  sphere: THREE.Sphere;
  active: boolean;
}

export class PillarOfFireSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  /** Dedicated volumetric scene rendered post-world against resolved sceneDepth (zero mid-pass blit). */
  readonly volumeScene = new THREE.Scene();
  private readonly field = new THREE.Data3DTexture(stormBytes ??= bakeStorm(), N,N,N);
  private readonly blue = new THREE.DataTexture(jitterBytes ??= bakeJitter(), N,N, THREE.RedFormat);
  private readonly shared = {
    field: { value: this.field }, blue: { value: this.blue },
    sceneDepth: { value: null as THREE.DepthTexture | null }, hasDepth: { value: false },
    clipNF: { value: new THREE.Vector2(.055,650) },
    fogTint: { value: new THREE.Color() }, fog: { value: 0 }, lightDir: { value: new THREE.Vector3() },
    clockT: { value: 0 }, lift: { value: 0 }, opening: { value: 0 }, dissolve: { value: 0 },
    shaft: { value: 0 }, crown: { value: new THREE.Vector3() }, target: { value: new THREE.Vector3() },
  };
  private readonly volumes: VolumeEntry[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly vp = new THREE.Matrix4();
  private readonly column;
  private readonly crown;
  private readonly peel;
  private readonly primary;
  private readonly secondary;
  private readonly pool: THREE.Mesh;
  private readonly sparks: THREE.Points;
  private readonly base = new THREE.Vector3();
  private readonly axleScratch = createChariotPoseScratch();
  private lastPoolX = NaN;
  private lastPoolZ = NaN;

  constructor(textures: PaintTextures) {
    this.group.name = 'PillarOfFireSystem';
    this.volumeScene.name = 'PillarVolumetricScene';
    const { field, blue } = this;
    field.format = THREE.RGBAFormat;
    field.type = THREE.UnsignedByteType;
    field.wrapS = field.wrapT = field.wrapR = THREE.RepeatWrapping;
    field.minFilter = field.magFilter = THREE.LinearFilter;
    blue.minFilter = blue.magFilter = THREE.NearestFilter;
    blue.wrapS = blue.wrapT = THREE.RepeatWrapping;
    blue.generateMipmaps = field.generateMipmaps = false;
    blue.needsUpdate = field.needsUpdate = true;

    const volume = (name: string, defines: Record<string, number>, order: number) => {
      const origin = new THREE.Vector3(), extent = new THREE.Vector3(), shear = new THREE.Vector2();
      const weight = { value: 1 };
      const isCloud = !!defines.CLOUD;
      const mat = new THREE.ShaderMaterial({
        name, defines, glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader: fragment,
        uniforms: { ...this.shared, origin: {value: origin}, extent: {value: extent},
          shear: {value: shear}, weight, brush: {value: textures.brushRelief} },
        side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
        premultipliedAlpha: true, blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      const geo = isCloud ? new THREE.SphereGeometry(1.015,32,20)
        : new THREE.CylinderGeometry(1.01,1.01,1,32).translate(0,.5,0);
      const mesh = new THREE.Mesh(geo,mat);
      mesh.name = name;
      mesh.userData.paintClass = 'broad';
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.volumeScene.add(mesh);
      const entry: VolumeEntry = { mesh, sphere: new THREE.Sphere(), active: false };
      this.volumes.push(entry);
      function place(start: THREE.Vector3, rx: number, height: number, rz: number, amount: number, end?: THREE.Vector3) {
        entry.active = amount > .0001;
        mesh.visible = entry.active;
        if (!entry.active) return;
        origin.copy(start);
        extent.set(rx,height,rz);
        weight.value = amount;
        shear.set(end ? (end.x-start.x)/height : 0, end ? (end.z-start.z)/height : 0);
        mesh.matrix.set(rx,shear.x*height,0,start.x, 0,height,0,start.y,
          0,shear.y*height,rz,start.z, 0,0,0,1);
        mesh.matrixWorldNeedsUpdate = true;
        if (isCloud) {
          entry.sphere.center.copy(start);
          entry.sphere.radius = 1.02 * Math.max(rx, height, rz);
        } else {
          const dx = end ? end.x - start.x : 0;
          const dz = end ? end.z - start.z : 0;
          entry.sphere.center.set(start.x + dx * .5, start.y + height * .5, start.z + dz * .5);
          entry.sphere.radius = Math.hypot(dx * .5, height * .5, dz * .5) + 1.02 * Math.max(rx, rz);
        }
      }
      return place;
    };
    this.column = volume('PillarColumn',{},5);
    this.crown = volume('MorningWatchCrown',{ CLOUD: 1 },6);
    this.peel = volume('PillarCloudPeel',{ CLOUD: 1, PEEL: 1 },5);
    this.primary = volume('MorningWatchPrimaryShaft',{ LANCE: 1 },7);
    this.secondary = volume('MorningWatchSecondaryShaft',{ LANCE: 1 },7);

    const pool = new THREE.ShaderMaterial({
      uniforms: { ...this.shared, brush: { value: textures.brushRelief } },
      vertexShader: `varying vec2 q; void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
        varying vec2 q; uniform float shaft, clockT; uniform sampler2D brush;
        void main(){
          float dab=texture2D(brush,q*.54+clockT*.014).r;
          float strength=(1.-smoothstep(.04,1.,length(q)))*shaft*(.36+.29*dab);
          gl_FragColor=vec4(1.54,.76,.13,strength);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(20,20,24,24).rotateX(-Math.PI/2),pool);
    this.pool.name = 'MorningWatchGroundPool';
    this.pool.renderOrder = 4;
    const random = createRng(SEEDS.ACTORS,47);
    const particles = new THREE.BufferGeometry();
    particles.setAttribute('position',new THREE.BufferAttribute(Float32Array.from({length: 240*3}, random),3));
    this.sparks = new THREE.Points(particles,new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: this.shared,
      vertexShader: `
        uniform float clockT, shaft; uniform vec3 crown,target; out float glow; out float vViewZ;
        void main(){
          float h=fract(position.x+clockT*(.052+.087*position.z));
          float a=position.y*${TAU}+clockT*.54+h*2.;
          float r=(1.25+7.*h)*position.z;
          vec3 p=mix(crown,target,h)+vec3(cos(a)*r,.42*sin(a*3.),sin(a)*r);
          vec4 mv=viewMatrix*vec4(p,1.);
          vViewZ=-mv.z;
          gl_Position=projectionMatrix*mv;
          gl_PointSize=clamp((170.+240.*position.y)/max(1.,-mv.z),1.4,9.);
          glow=shaft*smoothstep(0.,.16,h)*(1.-smoothstep(.91,1.,h))*(.45+.55*position.y);
        }`,
      fragmentShader: `
        in float glow; in float vViewZ; out vec4 frag;
        uniform highp sampler2D sceneDepth; uniform vec2 clipNF; uniform bool hasDepth;
        void main(){
          if(hasDepth){
            float z=texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r;
            float sceneZ=clipNF.x*clipNF.y/max(clipNF.x,mix(clipNF.y,clipNF.x,z));
            if(vViewZ>sceneZ) discard;
          }
          float d=length((gl_PointCoord-.5)*vec2(2.7,1.95));
          frag=vec4(2.6,1.26,.21,glow*(1.-smoothstep(.0,1.,d)));
        }`,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.sparks.name = 'MorningWatchSparks';
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 8;
    this.group.add(this.pool);
    this.volumeScene.add(this.sparks);
  }

  /** Bind the composer's resolved scene depth texture directly for the post-world volumetric pass. */
  bindSceneDepth(depthTexture: THREE.DepthTexture | null, camera: THREE.PerspectiveCamera) {
    const u = this.shared;
    u.clipNF.value.set(camera.near, camera.far);
    u.sceneDepth.value = depthTexture;
    u.hasDepth.value = depthTexture !== null;
  }

  /** Frustum-culls individual volume meshes and reports whether any volume or sparks need drawing. */
  hasVisibleVolumes(camera: THREE.PerspectiveCamera): boolean {
    if (!this.group.visible) {
      this.volumeScene.visible = false;
      return false;
    }
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    );
    let any = this.sparks.visible;
    for (const v of this.volumes) {
      const show = v.active && this.frustum.intersectsSphere(v.sphere);
      v.mesh.visible = show;
      if (show) any = true;
    }
    this.volumeScene.visible = any;
    return any;
  }

  update(state: SimulationState, _camera: THREE.PerspectiveCamera) {
    const { pillar: p, photometrics: light } = state;
    this.group.visible = state.phase !== 'hub' && p.dissolve < 1;
    if (!this.group.visible) {
      this.volumeScene.visible = false;
      return;
    }
    const u = this.shared;
    u.clockT.value = state.t*(state.reducedMotion ? .35 : 1);
    u.fogTint.value.copy(light.fogColor);
    u.fog.value = light.fogDensity;
    u.lightDir.value.copy(light.keyDir);
    u.lift.value = p.baseLift;
    u.dissolve.value = p.dissolve;
    u.opening.value = p.gazeOpen;
    u.shaft.value = p.gazeShaftStrength;
    u.crown.value.copy(p.crown);
    const base = this.base.lerpVectors(p.foot,p.crown,p.baseLift);
    this.column(base,9.5,p.crown.y-base.y,9.5,1-smoothstep(.63,1,p.baseLift),p.crown);
    const spread = 14+9*p.baseLift+14*p.dissolve;
    this.crown(p.crown,spread,9+2*p.baseLift,spread*.79,1);
    this.peel(p.lowCloudPeel,8,4.4,7,p.baseLift*(1-smoothstep(PURSUIT.LIFT_END,PURSUIT.CROWN_CHANNEL,state.pursuitTime))*(state.closeActive ? 0 : 1));
    const axle = chariotPose(state,1,this.axleScratch);
    const target = u.target.value.set(axle.x,ground(axle.x,axle.s),axle.z);
    this.primary(target,9.5,p.crown.y-target.y,9.5,u.shaft.value > 0 ? 1 : 0,p.crown);
    base.copy(target).z += 15;
    this.secondary(base,4.8,p.crown.y-base.y,4.8,u.shaft.value > 0 ? .36 : 0,p.crown);
    this.pool.visible = this.sparks.visible = u.shaft.value > 0;
    if(this.pool.visible) {
      this.pool.position.copy(target);
      if (Math.abs(axle.x - this.lastPoolX) > 1e-4 || Math.abs(axle.z - this.lastPoolZ) > 1e-4) {
        this.lastPoolX = axle.x;
        this.lastPoolZ = axle.z;
        const vertices=this.pool.geometry.attributes.position;
        for(let i=0;i<vertices.count;i++)
          vertices.setY(i,ground(axle.x+vertices.getX(i),axle.s-vertices.getZ(i))-target.y+.045);
        vertices.needsUpdate=true;
      }
    }
  }

  dispose() {
    for (const child of [...this.group.children, ...this.volumeScene.children]) {
      const mesh = child as THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.field.dispose();
    this.blue.dispose();
  }
}
