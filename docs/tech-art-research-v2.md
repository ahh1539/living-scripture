# Living Scripture V2 · Painting the passage of light

Technical art research for Three.js **0.188.0**, WebGL2, Chrome / Brave on Apple silicon. Read alongside the [art direction bible](./art-direction-bible.md), especially §§1, 3, 5 and 8. The examples below are original adaptations. The linked papers, shipped games and browser demonstrations establish the techniques; the constants and sample counts here are starting points for this scene.

**Start with §1 for the scene-wide treatment.** Its material hook, five-draw composer pass and standalone wiring are three separate TypeScript modules with embedded GLSL. The other sections provide supporting functions and asset recipes. The standalone pipeline ran in Chrome WebGL2 on an Apple M5. At 2560×1600 the isolated oil pass took a median **2.92 ms** in the 17-tap test; see [verification](#verification-and-performance-gates) for the workload and limits.

**Priorities for the first review:** freeze the witness, whale and sunrise shots. Give Moses a convincing shoulder-to-hand silhouette, put actual depth behind the sea face, and replace the pillar's visible mesh lobes with density. Then judge how much surface paint survives at walking distance. Add the masked filter last. A filter cannot invent missing anatomy, parallax or light transport.

| Plate | Main change | Pass criterion with bloom disabled |
|---|---|---|
| Witness, `s=-9` | `actors/moses.ts`, `heldLamp.ts`, `pillarOfFire.ts` | Air under the elbow, thumb opposing fingers, a pottery lip with an interior, a continuous plume even looking straight up |
| Between crests, `s=90` | `sea/seaWalls.ts`, `seaEffects.ts` | Moving highlights follow steep water; the two faces have different eddies; no grid, central seam or bright rectangular backdrop |
| Whale, `s≈119`, `+X` | `sea/wildlife.ts`, water composite | Foreground strokes cross a slower flank, tail bends vertically, near 2.2:1 luminance contrast at the lit band |
| Looking west, `s=210` | `world/skyDome.ts`, sea reflection, pillar crown | Warm shaft and broken reflection share a source; returning crown reads separately from the horizon |

## Integration contract

- Project paths below are relative to `src/`. Keep `core/worldContract.ts`, `core/glslCommon.ts`, and the director authoritative. Metres, seconds, **+Y up, station `s=-z`, east −Z, wind toward +Z**. Drive everything with the same pausable clock, seeds and `state.sunDir`. Use world-space unit vectors `V` from surface to eye, `L` to light, `rd` from eye into scene. Shader triples are **linear RGB** unless marked hex (sRGB).
- `world/textures.ts:createPaintTextures()` already generates periodic `curlData` (R scalar, GB encoded derivatives, A bristle breaks), `brushRelief` (R height, G bristles, B ridge, A coverage) and colour/normal/roughness atlases. Reuse them. Albedo authored in sRGB gets `SRGBColorSpace`; masks, depth, slopes and density get `NoColorSpace`. Keep HDR intermediates linear. Use the existing grade and exactly one final [OutputPass](https://threejs.org/docs/pages/OutputPass.html) for ACES + display encoding. Avoid a second film curve in custom shaders.
- GLSL blocks are **functions**, in document order. Use [ShaderMaterial](https://threejs.org/docs/pages/ShaderMaterial.html) with `glslVersion: THREE.GLSL3`, `in`/`out`, explicit fragment output, high precision floats and `highp sampler3D`. Three supplies the version directive and standard matrices. When upgrading an existing shader, adapt both stages and its shared `varying`/`texture2D`/`gl_FragColor` uses together. A raw WebGL2 harness needs `#version 300 es`. Evaluate derivative operations outside divergent control flow. Use explicit LOD in marching loops.

### Render graph that permits depth sampling

`world/postProcess.ts` currently runs world → lamp (clears depth) → grade → bloom → output. `depthBuffer: true` alone does not expose a depth sampler. Introduce a custom world pass with private targets; keep the lamp **after** all world-depth consumers.

1. **A:** opaque world + sky, HDR colour and [DepthTexture](https://threejs.org/docs/pages/DepthTexture.html). **I:** when open, wildlife against transparent black, same projection, own depth. A visibility mask for protected objects can be a separate draw with matching deformation/alpha tests and a depth comparison against A. Avoid forcing every stock material to write multiple outputs.
2. **B:** fill from A with a fullscreen copy writing `gl_FragDepth` from A depth (`depthTest:true`, `depthFunc:THREE.AlwaysDepth`, `depthWrite:true`, no blending). Rasterize nearest water into B, regular depth test/write, sampling A/I only. B now includes water depth. Never sample an attachment of the framebuffer being drawn, including a read-only depth attachment. Keep the same near/far, viewport and projection for A/B/I.
3. **V:** integrate the pillar against B depth, then upsample/composite into a separate colour target. For a plume behind a refracting wall, integrate its behind-water contribution into the interior capture or omit it there and use the existing analytic fire glint. Draw depth-tested spray and mist in the appropriate front/back order; add shafts once. Use depth-aware upsampling. Carry protected masks (including fauna, foam and flame) through the water/volume composites.
4. Scene-wide, feature-protected oil pass → foreground overlay with painted materials → linear grade → isolated bloom → output. For selective bloom, isolate visible emitters with black occluders; if the bloom pass includes the source, add `max(processed-original,0)` to avoid doubling cores. The existing whole-image threshold also admits bright non-emitters.

```ts
import * as THREE from 'three';
function capture(w: number, h: number, hdr: boolean) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthBuffer: true, samples: 0, stencilBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter
  });
  rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
  rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter;
  return rt;
}
```

Start single-sampled for readable captures; check framebuffer completeness for the actual formats and test MSAA resolve separately. Use drawing-buffer pixels, resize all dependent targets, reuse scratch buffers and dispose on chapter exit. For ordinary perspective depth (project camera near `0.055`, far `650`, no reversed/log depth), unproject once per pixel. `length(p)` is distance **along the ray**; `-p.z` is axial depth. They differ at frame edges.

```glsl
vec3 viewPoint(vec2 uv, float depth01, mat4 invProjection) {
    vec4 p = invProjection * vec4(uv*2.0-1.0, depth01*2.0-1.0, 1.0);
    return p.xyz / p.w;
}
// p = viewPoint(uv, depth, camera.projectionMatrixInverse);
// rd = normalize(mat3(cameraWorld) * p); tScene = length(p);
```

## 1 · Oil paint that follows the subject

**V2 art-direction change:** the painting now extends across the entire frame. Replace §8.1's static-only relief with the following world pass; preserve its readability protections. Every visible surface needs at least one family of strokes **before** filtering. Let a dark blue underpainting show through broken warm marks. Keep neighbouring marks in related hues, vary stroke length by a factor of 2–4 within a patch, and leave some broad planes quiet. Make the moon's hook recur in the foam, the turn of the cloak and streaks of light on the ground. Sky-only spirals plus a uniform blur will still look like a rendered world with a filter.

| Subject | Direction to paint into the material | Guide R / G byte ID / B |
|---|---|---|
| Sand, ridge, rock | Long tracks along the passage; change direction abruptly at strata | 0.62 / 1 / 0.85 |
| Swell, roof, water wall | From orbital wave tangent to ascending curl; keep the crest thin | 0.54 / 2 / 0.88 |
| Sky, storm | Broad nested hooks; shear rising through the column | 0.72 / 3 / 1.00 |
| Robes, horse, whale flank | Sweep around volume and along folds or muscle | 0.32 / 4 / 0.48 |
| Face and hand planes | Short dabs around cheek, brow, knuckle; preserve warm midtones | 0.12 / 5 / 0.24 |
| Eyelids, mouth, finger gaps, staff, fauna contour, wick, stars, hot sparks | Paint into the asset, keep exact final samples | 0 / 6 / 0 |

G is **encoded as ID/255** in a linear RGBA8 guide. R and B are normalized strength and radius controls. Use more IDs for adjacent silhouettes. Overlay lamp, captions and UI bypass the world pass. The lamp still gets physical paint and ridge highlights below.

### Put the visible strokes on the surface

Use three scales: a large colour family describing the plane, irregular overlapping cuts that turn with it, then sparse bristles catching the key. Reserve smooth shadow shapes. Anchor stone to world metres, clothing and skin to **rest UVs**, water to moving material coordinates, sky to directions. Projecting moving fingers through world noise makes paint slide. A slight offset in stroke direction between colour and ridge helps; independent random noise on every channel looks like grit.

For rock, use triplanar **height** and reconstruct a surface gradient. This avoids mixing three incompatible tangent normals. Weight with the unperturbed normal. For a tunic replace the three samples with `texture(brush, clothUV)` and use the same relief function on the deformed world position. For precomputed tangent normals, orthogonalize `T` against `N`, use `B=tangent.w*cross(N,T)` with the correct mirrored-transform sign, then transform the decoded tangent normal through `mat3(T,B,N)`.

```glsl
vec4 rockDab(sampler2D brush, vec3 p, vec3 n) {
    vec3 w = pow(abs(n), vec3(4.0));
    w /= max(dot(w,vec3(1.0)),1e-6);
    vec2 f = vec2(0.64,2.2); // repeat cycles/metre; broad along strata
    return w.x*texture(brush,p.zy*f) + w.y*texture(brush,p.xz*f+0.31)
         + w.z*texture(brush,p.xy*f+0.68);
}
vec3 reliefNormal(vec3 p, vec3 n, float hMetres) {
    vec3 dx=dFdx(p), dy=dFdy(p);
    vec3 r1=cross(dy,n), r2=cross(n,dx);
    float det=dot(dx,r1);
    vec3 grad=(r1*dFdx(hMetres)+r2*dFdy(hMetres))*sign(det)/max(abs(det),1e-10);
    return normalize(n-grad/max(1.0,length(grad)/0.28));
}
vec3 paintLight(vec3 albedo, vec4 dab, vec3 n, vec3 v, vec3 l, float visibility) {
    float wrap=clamp(0.5+0.5*dot(n,l),0.0,1.0);
    float key=wrap*wrap*visibility;
    vec3 pigment=albedo*(1.0+dab.a*(0.13*(dab.r-0.5)+0.05*(dab.g-0.5)));
    vec3 fill=vec3(0.18,0.23,0.38), gold=vec3(1.32,1.03,0.66);
    float rim=pow(1.0-clamp(dot(n,v),0.0,1.0),4.0);
    return pigment*mix(fill,gold,key) + gold*(0.14*rim*wrap*visibility*dab.b);
}
```

Start with `hMetres=0.0022*dab.r` on sand, `0.004` scale on close rock and `<0.0005` on linen. Use mipmaps, taper relief with footprint, leave eyelids and lips nearly smooth. `paintLight` is an illustrative diffuse response: feed the actual shadow visibility and colour/intensity from the rig; add the existing pillar wash once. Keep the rim broken on the lit side. Reduce wrap and pigment shift on faces so the nose casts a shadow.

### Complete material hook · `world/oilMaterials.ts`

For opaque `MeshStandardMaterial` with UVs, inject the following **before first render**, once per material. Use a dedicated material instance for each tuning preset. The vertex varying carries undeformed authored UVs even during skinning. Align U with the stroke flow when unwrapping. For UV-less stone use `rockDab` above with local rest-position coordinates in a custom shader. Existing `ShaderMaterial` water, sky and fire should use the same broken-colour logic in their own light calculations. The following hook targets the r188 physical shader chunks, keeps shadow maps, fog and emissives intact, and gives the compiler a distinct cache key.

```ts
import * as THREE from 'three';

export function oilMaterial(m: THREE.MeshStandardMaterial, brush: THREE.Texture,
                            repeats = new THREE.Vector2(3, 6), amount = 0.8,
                            heightM = 0.0015) {
  const u = {
    oilMap: { value: brush },
    oilScale: { value: repeats },
    oilAmount: { value: amount },
    oilHeight: { value: heightM }
  };
  const old = m.onBeforeCompile, key = m.customProgramCacheKey();
  function patch(s: string, marker: string, part: string) {
    if (!s.includes(marker)) throw new Error('Missing r188 oil anchor: '+marker);
    return s.replace(marker,part);
  }
  m.customProgramCacheKey = () => key + '|living-oil-uv-1';
  m.onBeforeCompile = function (s, renderer) {
    old.call(this,s,renderer);
    Object.assign(s.uniforms,u);
    s.vertexShader = 'varying vec2 oilUV;\n' + patch(s.vertexShader,
      '#include <uv_vertex>', '#include <uv_vertex>\n oilUV=uv;');
    s.fragmentShader = `
      varying vec2 oilUV;
      uniform sampler2D oilMap;
      uniform vec2 oilScale;
      uniform float oilAmount, oilHeight;
    ` + s.fragmentShader;
    s.fragmentShader = patch(s.fragmentShader,'#include <map_fragment>',`
      #include <map_fragment>
      vec2 oilQ=oilUV*oilScale;
      vec4 oilBig=texture2D(oilMap,oilQ);
      vec4 oilSmall=texture2D(oilMap,mat2(0.96,0.28,-0.28,0.96)*oilQ*2.31+0.37);
      vec4 oilDab=mix(oilBig,oilSmall,0.33);
      float oilAmt=clamp(oilAmount,0.0,1.0);
      float oilH=oilHeight*oilAmt*oilDab.r;
      vec3 oilDx=dFdx(-vViewPosition), oilDy=dFdy(-vViewPosition);
      vec2 oilDh=vec2(dFdx(oilH),dFdy(oilH));
    `);
    s.fragmentShader = patch(s.fragmentShader,'#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      vec3 oilR1=cross(oilDy,normal), oilR2=cross(normal,oilDx);
      float oilDet=dot(oilDx,oilR1);
      vec3 oilGrad=(oilR1*oilDh.x+oilR2*oilDh.y)*sign(oilDet)/max(abs(oilDet),1e-10);
      normal=normalize(normal-oilGrad/max(1.0,length(oilGrad)/0.25));
      roughnessFactor=clamp(roughnessFactor-0.16*oilAmt*oilDab.b,0.24,1.0);
    `);
    s.fragmentShader = patch(s.fragmentShader,'#include <opaque_fragment>',`
      const vec3 oilY=vec3(0.2126,0.7152,0.0722);
      float oilL=max(dot(totalDiffuse,oilY),0.0);
      float oilV=oilL/(0.35+oilL);
      float oilMark=clamp(0.72*oilDab.r+0.28*oilDab.g,0.0,1.0);
      float oilX=clamp(oilV+0.09*(oilMark-0.45),0.0,1.0)*6.0;
      float oilBand=(floor(oilX)+smoothstep(0.31,0.69,fract(oilX)))/6.0;
      float oilLit=smoothstep(0.13,0.68,oilBand);
      vec3 oilTint=mix(vec3(0.34,0.65,1.36),vec3(1.47,1.09,0.46),oilLit);
      float oilCoverage=oilAmt*oilDab.a;
      float oilGain=clamp(1.0+0.76*(oilBand-oilV)+0.28*(oilMark-0.45),0.76,1.24);
      vec3 oilPaint=totalDiffuse*oilGain*mix(vec3(1.0),oilTint,0.23+0.42*oilMark);
      vec3 oilEye=vViewPosition*inversesqrt(max(dot(vViewPosition,vViewPosition),1e-10));
      float oilEdge=pow(1.0-clamp(dot(normal,oilEye),0.0,1.0),3.5);
      vec3 oilRim=oilTint*min(oilL,0.8)*oilEdge*oilDab.b*0.32;
      outgoingLight+=oilCoverage*(oilPaint-totalDiffuse+oilRim);
      #include <opaque_fragment>
    `);
  };
  m.needsUpdate=true;
  return u;
}
```

Use `oilMaterial(robe, textures.brushRelief, new THREE.Vector2(2.4,4.2), .85, .0014)`; start faces at `.30, .00028`, clay at `.72, .00075`. Inspect the actual **dab count** in one atlas tile; reduce repeats if the texture reads as dust. Give extremely small facial regions their own material or multiply `oilAmt` by a painted vertex mask. Keep brush data linear, repeat-wrapped, with trilinear mipmaps. The hook uses the built-in material's r188 compatibility syntax; the composer below uses explicit GLSL3. Reapply hooks on cloned materials. Pin the Three version and test anchors during upgrades.

### Complete screen pass · `world/LivingOilPass.ts`

[Maxime Heckel's browser study](https://blog.maximeheckel.com/posts/on-crafting-painterly-shaders/) shows the tradeoff between boxy minimum-variance quadrants and oriented sectors. [Kyprianidis et al.](https://www.kyprianidis.com/p/tpcg2010/) give the rotationally symmetric polynomial weights. [Mikkelsen's surface-gradient paper](https://jcgt.org/published/0009/03/04/paper.pdf) covers the material-side mathematics. Use both scales deliberately: the filter groups small value changes while surface ridges provide direction where the image is flat.

1. At half width/height build a **signed** `RGBA16F` tensor. For feature colour `c=rgb/(1+max(rgb.r,rgb.g,rgb.b))`, compute 3×3 Sobel `gx,gy` divided by 8; store `(dot(gx,gx),dot(gy,gy),dot(gx,gy))`. Smooth these products with separable `[1,4,6,4,1]/16` before extracting orientation. Blurring angles creates seams at ±π. For byte targets explicitly encode signed `Jxy` or skip the pass.
2. With `J=(E,G,F)`, `Δ=length(vec2(E-G,2F))`, eigenvalues `(E+G±Δ)/2`, anisotropy `A=Δ/(E+G+ε)`. The major eigenvector describes the **gradient**. Stretch the footprint at right angles to it. On near-flat patches reduce anisotropy and keep stable orientation.
3. Eight sectors share a fixed disk: one centre, eight inner, eight offset middle and eight outer samples. The two-ring option omits the outer eight. Precompute the polynomial weights in TypeScript once per shader variant. With local sector coordinates `(x,y)`, use `max(0, x+ζ−ηy²)²`, normalize across sectors, then apply `exp(−3.125 r²)`. Compare the [original eight-sector reference](https://raw.githubusercontent.com/jkyprian/polyakf/master/akf_v3n8.glsl) and [multiscale work](https://www.kyprianidis.com/p/npar2011/). This bounded quadrature trades dense ellipse traversal for predictable cost. It uses HDR colour means and log-luminance variance. A constant sample count lets the brush grow without quadratic cost.
4. Reconstruct a filtered **delta** at full resolution with matched depth and class, attenuate at high contrast and add canvas at physical pixel scale. The material hook provides actual lit relief. The extra specular term estimates a broad ridge across the stroke from the two inner samples and a view-space half vector. Flat images have zero ridge response. Do not rotate the signed gradient by 180° between frames: the paired difference flips with its axis, so their product stays continuous.

Copy this block as one module. It owns two signed working targets; `A→B→A→B` means tensor → horizontal Gaussian → vertical Gaussian plus flow → oil delta. The last draw resolves to the composer write buffer. The two intermediate textures are never read and written in the same draw.

```ts
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const vertexShader = `
  out vec2 vP;
  void main(){ vP=uv; gl_Position=vec4(position.xy,0.0,1.0); }
`;
const common = `
  in vec2 vP;
  out vec4 frag;
  uniform highp sampler2D sceneTex, depthTex, guideTex, workTex;
  uniform bool hasGuide;
  uniform vec2 clipNF, workSize;
  uniform vec3 keyView;
  uniform float radiusPx, weave, strength, ridge;
  const vec3 Y=vec3(0.2126,0.7152,0.0722);
  ivec2 pixelAt(vec2 uv0) {
    ivec2 n=textureSize(sceneTex,0);
    return clamp(ivec2(floor(uv0*vec2(n))),ivec2(0),n-1);
  }
  float eyeZ(ivec2 i) {
    float z=texelFetch(depthTex,i,0).r;
    return clipNF.x*clipNF.y/max(clipNF.x,clipNF.y*(1.0-z)+clipNF.x*z);
  }
  vec3 tag(ivec2 i,float z) {
    if(hasGuide) return texelFetch(guideTex,i,0).rgb;
    float a=smoothstep(1.8,14.0,z);
    return vec3(mix(0.10,0.55,a),0.0,mix(0.25,0.9,a));
  }
  vec3 colour(ivec2 i) { return clamp(texelFetch(sceneTex,i,0).rgb,0.0,256.0); }
  float logY(vec3 c) { return log2(1.0+max(dot(Y,c),0.0)); }
`;
const sobel = `
  vec3 sampleFeature(float x,float y) {
    vec3 c=colour(pixelAt(vP+vec2(x,y)/workSize));
    return c/(1.0+max(c.r,max(c.g,c.b)));
  }
  void main(){
    vec3 a=sampleFeature(-1.,1.), b=sampleFeature(0.,1.), c=sampleFeature(1.,1.);
    vec3 d=sampleFeature(-1.,0.), e=sampleFeature(1.,0.);
    vec3 f=sampleFeature(-1.,-1.), g=sampleFeature(0.,-1.), h=sampleFeature(1.,-1.);
    vec3 ix=(c+2.*e+h-a-2.*d-f)*0.125;
    vec3 iy=(a+2.*b+c-f-2.*g-h)*0.125;
    frag=vec4(dot(ix,ix),dot(iy,iy),dot(ix,iy),1.);
  }
`;
function gaussian(vertical: boolean) {
  return `
  void main(){
    vec2 stepUV=${vertical ? 'vec2(0.,1.)' : 'vec2(1.,0.)'}/workSize;
    vec3 j=6.*texture(workTex,vP).rgb;
    j+=4.*(texture(workTex,vP+stepUV).rgb+texture(workTex,vP-stepUV).rgb);
    j+=texture(workTex,vP+2.*stepUV).rgb+texture(workTex,vP-2.*stepUV).rgb;
    j*=0.0625;
    ${vertical ? `
      vec2 axis=vec2(j.x-j.y,2.*j.z);
      float delta=length(axis);
      float phi=0.;
      if(delta>1e-7) {
        if(abs(axis.x)<1e-8) phi=sign(axis.y)*0.7853981634;
        else phi=0.5*atan(axis.y,axis.x);
      }
      float A=clamp(delta/(j.x+j.y+1e-5),0.,1.);
      frag=vec4(-sin(phi),cos(phi),A,j.x+j.y);
    ` : 'frag=vec4(j,1.);'}
  }`;
}

// Generate constant-index updates. No dynamic indexing or trigonometry per tap.
function kernel(rings: 2|3) {
  const num=(x:number)=>x.toFixed(8);
  const zeta=.33, g=3*Math.PI/16, eta=(zeta+Math.cos(g))/Math.sin(g)**2;
  const sectors=Array.from({length:8},(_,i)=>i);
  let body='';
  for(let ring=0;ring<rings;ring++) for(const k of sectors) {
    const r=[.42,.69,.92][ring], theta=(k+(ring===1 ? .5 : 0))*Math.PI/4;
    const w=sectors.map(i=>{
      const a=theta-i*Math.PI/4;
      return Math.max(0,r*Math.cos(a)+zeta-eta*(r*Math.sin(a))**2)**2;
    });
    const scale=Math.exp(-3.125*r*r)/w.reduce((a,b)=>a+b,0);
    const q=`vec2(${num(r*Math.cos(theta))},${num(r*Math.sin(theta))})`;
    body+=`{
      ivec2 j=pixelAt(vP+frame*${q}*radius/fullSize);
      float z=eyeZ(j);
      vec3 other=tag(j,z);
      float ok=(other.r>0. && other.g==id.g) ?
        1.-smoothstep(.004,.010,abs(z-z0)/max(z0,.055)) : 0.;
      vec3 c=colour(j);
      float y=logY(c);
      vec4 cy=vec4(c,y);
      vec2 moments=vec2(y*y,1.);
    `;
    if(ring===0 && (k===2 || k===6))
      body+=`${k===2?'yp':'ym'}=mix(y0,y,ok);`;
    w.forEach((v,i)=>{
      if(v>1e-7) body+=`m[${i}]+=cy*(ok*${num(v*scale)});
                         s[${i}]+=moments*(ok*${num(v*scale)});`;
    });
    body+='}\n';
  }
  return `
  void main(){
    ivec2 i=pixelAt(vP);
    float z0=eyeZ(i);
    vec3 id=tag(i,z0), src=colour(i);
    if(id.r<=0. || max(src.r,max(src.g,src.b))>12.){
      frag=vec4(0.,0.,0.,z0); return;
    }
    vec2 fullSize=vec2(textureSize(sceneTex,0));
    vec4 flow=textureLod(workTex,vP,0.);
    vec2 tangent=flow.xy, across=vec2(tangent.y,-tangent.x);
    float A=flow.z*smoothstep(.00001,.0009,flow.w);
    float stretch=1.+.94*A;
    mat2 frame=mat2(tangent*stretch,across/stretch);
    float radius=clamp(radiusPx*(fullSize.y/1080.)*mix(.50,1.,smoothstep(1.,18.,z0))
                       *id.b,0.65,9.);
    float y0=logY(src), yp=y0, ym=y0;
    vec4 m[8]; vec2 s[8];
    ${sectors.map(i=>`m[${i}]=vec4(src,y0)*.125;
                      s[${i}]=vec2(y0*y0,1.)*.125;`).join('\n')}
    ${body}
    vec3 result=vec3(0.); float weight=0.;
    ${sectors.map(i=>`{
      vec4 avg=m[${i}]/s[${i}].y;
      float variance=max(0.,s[${i}].x/s[${i}].y-avg.w*avg.w);
      float v=variance/.0012;
      float vote=1./(1.+v*v);
      result+=vote*avg.rgb; weight+=vote;
    }`).join('\n')}
    vec3 filtered=result/max(weight,1e-12);
    float slope=clamp(2.4*(yp-ym),-.38,.38);
    vec3 n=normalize(vec3(-across*slope,1.));
    vec3 h=keyView+vec3(0.,0.,1.);
    h*=inversesqrt(max(dot(h,h),1e-8));
    float spec=pow(clamp(dot(n,h),0.,1.),16.)-pow(clamp(h.z,0.,1.),16.);
    float edge=1.-smoothstep(.006,.045,flow.w);
    vec3 shine=vec3(1.,.84,.56)*spec*ridge*A*min(y0,.85);
    frag=vec4(edge*(filtered-src+shine),z0);
  }`;
}
const resolveOil = `
  void main(){
    ivec2 i=pixelAt(vP);
    vec4 raw=texelFetch(sceneTex,i,0);
    float z0=eyeZ(i);
    vec3 id=tag(i,z0);
    float contrast=fwidth(logY(raw.rgb));
    float edge=fwidth(z0)/max(z0,.055);
    float allow=id.r*(1.-smoothstep(.006,.025,edge))
                    *(1.-smoothstep(.09,.32,contrast));
    vec2 x=vP*workSize-.5, f=fract(x);
    ivec2 origin=ivec2(floor(x));
    vec3 delta=vec3(0.); float sum=0.;
    for(int y=0;y<=1;y++) for(int k=0;k<=1;k++){
      ivec2 b=ivec2(k,y);
      ivec2 j=clamp(origin+b,ivec2(0),ivec2(workSize)-1);
      vec4 low=texelFetch(workTex,j,0);
      vec2 a=mix(1.-f,f,vec2(b));
      float w=a.x*a.y*(1.-smoothstep(.003,.010,abs(low.a-z0)/max(z0,.055)));
      if(hasGuide){
        vec3 other=tag(pixelAt((vec2(j)+.5)/workSize),low.a);
        if(other.g!=id.g || other.r<=0.) w=0.;
      }
      delta+=w*low.rgb; sum+=w;
    }
    vec2 p=gl_FragCoord.xy;
    float canvas=.5*(sin(1.68*p.x+.31*sin(.37*p.y))+sin(1.39*p.y+.27*sin(.44*p.x)));
    vec3 c=raw.rgb+strength*allow*(delta/max(sum,.001)+raw.rgb*weave*canvas);
    frag=vec4(max(c,vec3(0.)),raw.a);
  }`;

export class LivingOilPass extends Pass {
  private targets=[0,1].map(()=>new THREE.WebGLRenderTarget(1,1,{
    type:THREE.HalfFloatType, depthBuffer:false, stencilBuffer:false,
    minFilter:THREE.NearestFilter, magFilter:THREE.NearestFilter
  }));
  private quad=new FullScreenQuad();
  private stages:THREE.ShaderMaterial[];
  readonly u={
    sceneTex:{value:null as THREE.Texture|null}, workTex:{value:null as THREE.Texture|null},
    depthTex:{value:null as THREE.Texture|null}, guideTex:{value:null as THREE.Texture|null},
    hasGuide:{value:false}, clipNF:{value:new THREE.Vector2()},
    workSize:{value:new THREE.Vector2()}, keyView:{value:new THREE.Vector3()},
    radiusPx:{value:5.2}, strength:{value:1}, ridge:{value:.085}, weave:{value:.007}
  };
  readonly keyWorld=new THREE.Vector3(-.5,.7,.5).normalize();
  camera: THREE.PerspectiveCamera;
  guide: THREE.Texture|null=null;
  depth: THREE.Texture|null=null;
  scale=.5;
  constructor(camera: THREE.PerspectiveCamera, rings:2|3=2) {
    super();
    this.camera=camera;
    this.stages=[sobel,gaussian(false),gaussian(true),kernel(rings),resolveOil]
      .map((source,i)=>new THREE.ShaderMaterial({
        name:'LivingOil'+i, glslVersion:THREE.GLSL3, uniforms:this.u,
        vertexShader, fragmentShader:common+source, depthTest:false, depthWrite:false,
        toneMapped:false, blending:THREE.NoBlending
      }));
  }
  override setSize(w:number,h:number) {
    const x=Math.max(1,Math.round(w*this.scale)), y=Math.max(1,Math.round(h*this.scale));
    this.u.workSize.value.set(x,y);
    for(const t of this.targets) if(t.width!==x || t.height!==y) t.setSize(x,y);
  }
  override render(r:THREE.WebGLRenderer,write:THREE.WebGLRenderTarget,read:THREE.WebGLRenderTarget) {
    const depth=this.depth ?? read.depthTexture;
    if(!depth) throw new Error('LivingOilPass requires resolved perspective depth');
    this.setSize(read.width,read.height);
    const u=this.u;
    u.sceneTex.value=read.texture; u.depthTex.value=depth;
    u.guideTex.value=this.guide; u.hasGuide.value=this.guide!==null;
    u.clipNF.value.set(this.camera.near,this.camera.far);
    u.keyView.value.copy(this.keyWorld).transformDirection(this.camera.matrixWorldInverse);
    const [a,b]=this.targets;
    const draw=(i:number,input:THREE.Texture|null,target:THREE.WebGLRenderTarget|null)=>{
      u.workTex.value=input;
      this.quad.material=this.stages[i];
      r.setRenderTarget(target);
      this.quad.render(r);
    };
    draw(0,null,a); draw(1,a.texture,b); draw(2,b.texture,a);
    draw(3,a.texture,b); draw(4,b.texture,this.renderToScreen?null:write);
  }
  override dispose() {
    this.quad.dispose();
    for(const t of this.targets) t.dispose();
    for(const m of this.stages) m.dispose();
  }
}
```

### Wire it into the project

For an immediate standalone baseline, the following module uses the world render's own depth. Both composer buffers need depth because their roles swap. The existing lamp pipeline instead inserts `oil` directly after the world composite and **before** `ForegroundOverlayPass`; set `oil.depth=B.depthTexture` if an intermediate colour pass has already swapped away from B. Always pass the current perspective camera and its matching physical resolution. The overlay then clears the new buffer's depth safely. See [EffectComposer](https://threejs.org/docs/pages/EffectComposer.html).

```ts
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LivingOilPass } from './LivingOilPass.js';

export function oilPipeline(renderer: THREE.WebGLRenderer, scene: THREE.Scene,
                            camera: THREE.PerspectiveCamera) {
  const hdr=renderer.extensions.has('EXT_color_buffer_float') ||
            renderer.extensions.has('EXT_color_buffer_half_float');
  const base=new THREE.WebGLRenderTarget(1,1,{
    type:hdr?THREE.HalfFloatType:THREE.UnsignedByteType, samples:0,
    depthTexture:new THREE.DepthTexture(1,1,THREE.UnsignedIntType)
  });
  const composer=new EffectComposer(renderer,base);
  const oil=new LivingOilPass(camera,2);
  const world=new RenderPass(scene,camera), output=new OutputPass();
  composer.addPass(world);
  if(hdr) composer.addPass(oil);
  composer.addPass(output);
  const resize=()=>{
    const size=renderer.getSize(new THREE.Vector2());
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(size.x,size.y);
  };
  resize();
  return {composer,oil,resize,dispose(){
    oil.dispose(); world.dispose(); output.dispose(); composer.dispose();
  }};
}
```

- **First run:** `const p=oilPipeline(renderer,scene,camera)` once; set the renderer's existing ACES/sRGB policy, then `p.oil.keyWorld.copy(state.photometrics.keyDir); p.composer.render(dt)` per frame. Call `p.resize()` after renderer resize and `p.dispose()` on exit. No second composer in the integrated project. `oil.camera` must follow world/hub switches. If half-float rendering fails, disable this pass; the material paint remains.
- **Final masks:** supply `oil.guide` as a full-resolution, nearest RGBA8 target without blending or MSAA. Clear to the sky tuple. Draw only tagged geometry into a separate target with the same pose and visibility as beauty, compare against resolved scene depth, and output `vec4(strength, float(classID)/255., radiusFactor, 1.)`. Use the water composite's visible fauna mask for protected outlines, not occluded geometry behind the wall. Dilate zero-strength pixels 1–2 physical pixels, especially smaller than a half-resolution texel. A dedicated tag attachment is viable when **all** participating shader variants write it. Without this guide the pass still runs with automatic depth falloff and contrast protection; it cannot recognize distant faces by semantics.
- **Tuning:** select `rings=2` (17 colour taps) first; try 3 (25) only after timing. Begin at `scale=.5`, `radiusPx=5.2` at 1080p; tune `oil.u.radiusPx.value`, `oil.u.strength.value`, `oil.u.ridge.value` and `oil.u.weave.value` live. A tensor pass, two blurs, one sector pass and one full-size resolve are five draws. At 4.2 MP the 17-tap kernel alone visits ~17.9 million positions, each with colour, depth and optionally guide. Measure rather than relying on instruction counts. If needed try `.4` scale, cap base pixels, or bake the three lookup values into two working attachments. Keep material strokes active on reduced quality. For shimmer at slow pans reduce radius, prefilter features at the working footprint and inspect the full-size edge gate. Do not animate grain or the quadrature.
- **Validation plates:** constant HDR field with `weave=0` must remain constant; vertical step should produce vertical tangent; X/Y-swapped step should rotate it 90°. Inspect signed `Jxy` on both diagonals. Toggle guide R to zero on eyelids and compare linear samples. Check a thin staff crossing a bright sky at odd viewport dimensions, DPR 1 and 2. Confirm that no intermediate framebuffer is also an active sampler. Use finite, unit-length incoming normals, positive near/far and valid depth; the guards handle flat tensors, zero vote denominators, near-cancelling half vectors and small negative variance from rounding.

## 2 · Moving ocean and towering water

### Directional Gerstner displacement

[Finch, GPU Gems / Cyan's *Uru*](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models) separates broad mesh displacement and fine normal waves. [Ubisoft's *Far Cry 5* presentation](https://media.gdcvault.com/gdc2018/presentations/Grujic_Branislav_WaterRenderingFarCry5.pdf) demonstrates phased flow, foam masks and layered normal detail. Use the principles with WebGL2 raster passes.

Evaluate every component at the **same undisplaced signed world XZ**. `k=2π/λ`, `ω=√(9.81k)` in deep water, or `√(9.81k tanh(kh))` for a constant finite depth `h`. Define `sᵢ=QᵢkᵢAᵢ`; keep `Σ|sᵢ|<1` to prevent horizontal overturning on the unconstrained plane. A separate lip profile handles intentional overhangs.

```glsl
void swell(vec2 xz, float t, vec2 dir, float lambda, float amp, float steep,
           float phase, inout vec3 p, inout vec3 dx, inout vec3 dz) {
    vec2 d=normalize(dir);
    float k=6.28318530718/lambda;
    float a=k*dot(d,xz)-sqrt(9.81*k)*t+phase;
    float c=cos(a), s=sin(a);
    p+=vec3(d.x*steep*c/k,amp*s,d.y*steep*c/k);
    vec3 slope=vec3(-d.x*steep*s,amp*k*c,-d.y*steep*s);
    dx+=d.x*slope; dz+=d.y*slope;
}
vec3 openSea(vec2 xz, float t, out vec3 n, out float compression) {
    vec3 p=vec3(xz.x,0.0,xz.y), dx=vec3(1,0,0), dz=vec3(0,0,1);
    swell(xz,t,vec2( 0.18, 1.0),20.3,0.36,0.23,0.7,p,dx,dz);
    swell(xz,t,vec2(-0.52, 1.0),11.7,0.22,0.19,2.9,p,dx,dz);
    swell(xz,t,vec2( 0.79, 0.6), 6.8,0.13,0.15,4.4,p,dx,dz);
    swell(xz,t,vec2(-1.00, 0.2), 3.9,0.07,0.10,1.8,p,dx,dz);
    swell(xz,t,vec2( 0.34,-0.9), 2.3,0.03,0.06,5.1,p,dx,dz);
    n=normalize(cross(dz,dx));
    compression=1.0-(dx.x*dz.z-dx.z*dz.x);
    return p;
}
```

`Σs=0.73`. Require roughly 8–12 vertices per shortest displaced wavelength; on coarser patches migrate short components to the normal map. In `seaWalls.ts`, `oceanChopY()` returns a scalar: change the consuming **position** evaluation to take `openSea(xz,t,…)-vec3(x,0,z)` in all three axes. Convert `s` to `-z` consistently, including at `x=0`. Preserve shore taper, reduced motion and post-impact damping. Multiply displacement by a smooth envelope that reaches zero where the controlled lip takes over. Evaluate the same boundary position on both faces; keep the existing finite differences of the **complete blended profile** there, since the plane derivatives omit the envelope derivative. Keep spray emitters on that same surface.

### Warp small waves and break foam

```glsl
float rippleHeight(sampler2D field, vec2 x, float t) {
    vec2 g=texture(field,x*0.067-vec2(0.0,t*0.013)).gb*2.0-1.0;
    vec2 q=(x+0.44*vec2(g.y,-g.x))*vec2(0.34,0.72);
    mat2 turn=mat2(0.8,0.6,-0.6,0.8);
    float h=0.0, a=0.014;
    for(int i=0;i<3;i++) {
        h+=a*(texture(field,q-vec2(0.017,0.072)*t).r-0.5);
        q=2.07*turn*q+vec2(0.27,0.61); a*=0.44;
    }
    return h;
}
float flowingFoam(sampler2D brush, vec2 q, vec2 velocity, float t, float seed) {
    float a=fract(t/6.0+seed), b=fract(a+0.5);
    vec2 scale=vec2(0.45,3.8);
    float x=texture(brush,(q-6.0*a*velocity)*scale).r;
    float y=texture(brush,(q-6.0*b*velocity)*scale).r;
    return mix(y,x,1.0-abs(2.0*a-1.0));
}
```

Feed `rippleHeight(curlData,restXZ,t)` into `reliefNormal(worldPos,N,h)`; curb subpixel detail with mipmaps. For high-frequency curl tiles scale `q` by the inverse number of base cells per tile to hit the intended physical feature size. Foam coverage = `smoothstep(.18,.49,compression)` × broken flow mask, combined by `max` with shoreline contacts and `smoothstep(.92,1.,wallU)` at the lip. Bias toward lee-side lace, keep broad troughs clear; retain a slower second foam layer at low contrast. Use independent seeds on opposite walls, continuous coordinates on the intact sea. Align `q` along the local flow before stretching. Make phase reset invisible by giving that sample zero weight at wrap.

### One transmission calculation, three depths

The prototype's `insideRGB` is a height ramp, followed by an independent `finalAlpha` over a backdrop. This hides the depth cues even with a correct exponential. Replace the ramp with actual interior radiance; output **opaque composed colour** and write water depth. Use [Beer–Lambert transmittance](https://pbr-book.org/4ed/Volume_Scattering/Transmittance) `T=exp(−σₜd)` with coefficients in m⁻¹. At 6 m the example transmits approximately `(0.165,0.600,0.677)`. Indigo at depth also needs low incident light; absorption alone cannot create the desired palette.

```glsl
vec3 wetLight(vec3 inside, vec3 reflection, vec3 n, vec3 v, vec3 l,
              float metres, float wallU, float lightVisibility, float foam) {
    float nv=clamp(dot(n,v),0.0,1.0);
    float F=0.0204+0.9796*pow(1.0-nv,5.0);
    vec3 tr=exp(-vec3(0.30,0.085,0.065)*clamp(metres,0.0,18.0));
    float lip=smoothstep(0.80,1.0,wallU);
    float forwardLobe=pow(clamp(dot(v,normalize(-l+0.24*n)),0.0,1.0),5.0);
    vec3 deep=vec3(0.0024,0.0212,0.0666), green=vec3(0.008,0.266,0.231);
    vec3 crest=vec3(0.162,0.716,0.584);
    vec3 scatter=mix(deep,green,smoothstep(0.10,0.87,wallU));
    scatter+=crest*(0.16+1.35*forwardLobe*lightVisibility)*lip;
    vec3 body=inside*tr+scatter*(1.0-tr);
    vec3 colour=mix(body,reflection,F);
    return mix(colour,vec3(0.68,0.89,0.84)*(0.4+0.6*lightVisibility),
               clamp(foam,0.0,1.0));
}
vec3 behindWall(vec3 p, vec3 geometricN, vec3 v, float inwardMetres) {
    vec3 r=refract(-v,geometricN,1.0/1.333);
    return p+r*(inwardMetres/max(0.25,dot(r,-geometricN)));
}
```

- Face the geometric normal toward the air/camera. `behindWall` is a **local parallel-slab approximation**. Sample slow painted density at `2.5` and `7` m inward using the refracted positions `(-p.z, p.y-bedHeight(-p.z))`. Sample with respective contrasts 0.45 and 0.16, independent curls and slower velocities at depth. Bound by the analytic bed, roof, side and opening. At a curling tip shorten the slab or intersect the actual back surface. Use the smooth geometric normal for displacement and the perturbed normal for glints.
- If depths are normal offsets, convert to path length by dividing by `dot(r,-N)` once. For opaque bathymetry or wildlife captured along the viewing ray, use `max(0,tHit-tFace)` directly as an approximation; never apply a second grazing correction. Reject foreground, opposite-wall or out-of-bounds samples. Limit refraction offsets to 2 physical pixels, 0.5 on animals; fall back to the undisplaced UV at depth discontinuities.
- For richer parallax integrate segments **front to back**. Start `C=0,T=1`; at each ordered depth `dᵢ`, `a=exp(-σₜ*(dᵢ-dprev))`, `C+=T*(1-a)*scatterᵢ`, `T*=a`. Stop at the first animal/bottom, add `T*inside`, apply Fresnel and foam once. This replaces the single `body` expression. Suppress surface marks by 70% across a feathered fauna mask. Relax opacity through a *shorter* optical path at the tip; backlight thin water and foam selectively. Reflect the same sky function used in §5.

## 3 · Fire and storm from one 3D density field

[Guerrilla's production cloud system](https://www.guerrilla-games.com/read/the-real-time-volumetric-cloudscapes-of-horizon-zero-dawn) separates broad billows, erosion, lighting and reconstruction. [Heckel's WebGL cloud study](https://blog.maximeheckel.com/posts/real-time-cloudscapes-with-volumetric-raymarching/) shows blue-noise jitter and reduced resolution. The following is a small, art-directed emissive medium with analytic bounds and approximate lighting, not a fluid simulation.

**Bake once.** Fill a periodic 64³ RGBA8 [Data3DTexture](https://threejs.org/docs/pages/Data3DTexture.html) (1 MiB). At voxel centres sample toroidal value noise: wrap integer lattice coordinates modulo `N`, hash by seed, smooth each fractional coordinate `f²(3−2f)` and trilinearly mix eight corners. Combine octaves with `N=4,8,16,32`, weights `8:4:2:1` normalized by 15. Put broad fBm in R; G = `1−clamp(F1,0,1)` using nearest jittered feature in 27 periodic neighbouring cells (distance in cell units). For B/A compute centred differences of an independent periodic scalar ψ in X/Z and encode `(∂ψ/∂z,−∂ψ/∂x)` as `0.5+0.5*clamp(curl/p95,-1,1)`. This is horizontal divergence-free stirring before clamping, varying in 3D. Normalize density contrast against the generated histogram. Set all three wraps to `RepeatWrapping`, both filters to `LinearFilter`, `needsUpdate=true`; nearest defaults show voxels. Bake before entry, preferably off the main thread.

**Jitter.** Ship a local 64² single-channel [Christoph Peters CC0 tile](https://github.com/Calinou/free-blue-noise-textures) or generate a toroidal best-candidate rank mask: start with a seeded point, choose the farthest of 32 unused random candidates from existing points per rank, store rank/4096. The latter is an approximate progressive distribution. Use nearest, no mipmaps, no colour conversion. Keep the pattern fixed without temporal reconstruction. Sample `(i+jitter)*ds` once per step, with the same offset for the ray. Use the volume target's pixel coordinates.

**Bound the work.** Replace `actors/pillarOfFire.ts` visible icosahedra and additive core sheets. Rasterize the back faces of a closed, slightly oversized cylinder with depth test/write disabled into a cleared transparent target, or use a scissored full-screen triangle. Compute intersections analytically. The proxy supplies coverage only; depth-testing the exit face would incorrectly erase smoke in front of a wall. Centre the origin at the moving foot, axes parallel to world axes, no scaling of ray distances. Use radius 9.5 m, height 64 m, luminous radius ≈3.6 m. Split the moving crown into a second, shorter bounded volume when it detaches in pursuit; preserve the director's trajectory.

```glsl
bool pillarSpan(vec3 o, vec3 d, float radius, float height, float sceneT,
                out float lo, out float hi) {
    lo=0.0; hi=sceneT;
    float a=dot(d.xz,d.xz), b=dot(o.xz,d.xz), c=dot(o.xz,o.xz)-radius*radius;
    if(a<1e-10) { if(c>0.0) return false; }
    else {
        float h=b*b-a*c;
        if(h<0.0) return false;
        float root=sqrt(h);
        lo=max(lo,(-b-root)/a); hi=min(hi,(-b+root)/a);
    }
    if(abs(d.y)<1e-6) { if(o.y<0.0 || o.y>height) return false; }
    else {
        float t0=-o.y/d.y, t1=(height-o.y)/d.y;
        lo=max(lo,min(t0,t1)); hi=min(hi,max(t0,t1));
    }
    return hi>lo;
}
vec4 marchPillar(highp sampler3D field, sampler2D blue, vec3 o, vec3 d,
                 float sceneT, float time, int count) {
    float lo,hi;
    if(!pillarSpan(o,d,9.5,64.0,sceneT,lo,hi)) return vec4(0.0);
    int steps=clamp(count,16,28);
    float ds=(hi-lo)/float(steps);
    ivec2 ij=ivec2(gl_FragCoord.xy)%textureSize(blue,0);
    float jitter=(255.0*texelFetch(blue,ij,0).r+0.5)/256.0;
    vec3 C=vec3(0.0); float T=1.0;
    for(int i=0;i<28;i++) {
        if(i>=steps || T<0.008) break;
        float t=lo+(float(i)+jitter)*ds;
        vec3 p=o+t*d;
        float h=p.y/64.0;
        vec3 q=p*vec3(0.052,0.032,0.052)-vec3(0.0,0.052*time,0.0);
        vec4 big=textureLod(field,q,0.0);
        vec2 curl=big.ba*2.0-1.0;
        q.xz+=0.058*curl;
        vec4 fine=textureLod(field,2.17*q.zxy+vec3(0.1,0.3,-0.04*time),0.0);
        float r=length(p.xz+1.1*curl);
        float cap=smoothstep(0.0,0.035,h)*(1.0-smoothstep(0.83,1.0,h));
        float radial=1.0-smoothstep(6.9,9.35,length(p.xz));
        float billow=0.70*big.r+0.30*big.g-0.24*(1.0-fine.g);
        float cloud=smoothstep(0.10,0.44,billow+0.31-r*0.069);
        float core=1.0-smoothstep(1.3,4.7,r+1.8*(fine.r-0.5));
        float east=smoothstep(-0.24,0.24,-p.z/max(length(p.xz),0.08)
                                           +0.07*(2.0*big.r-1.0));
        float heat=clamp(core*(0.45+0.85*fine.r)+0.17*big.g,0.0,1.0);
        vec3 storm=mix(vec3(0.005,0.008,0.021),vec3(0.063,0.059,0.095),
                       clamp(0.15+0.65*big.g+0.2*h,0.0,1.0));
        vec3 fire=mix(vec3(1.46,0.30,0.027),vec3(3.6,1.87,0.124),heat);
        fire=mix(fire,vec3(6.5,5.67,2.74),smoothstep(0.77,1.0,heat));
        float edge=smoothstep(0.0,0.38,sceneT-t);
        float sigma=cap*radial*edge*(cloud*mix(1.55,0.33,east)+0.70*core);
        vec3 source=mix(storm,fire,east*smoothstep(0.10,0.62,heat));
        float alpha=1.0-exp(-sigma*ds);
        C+=T*alpha*source;
        T*=1.0-alpha;
    }
    return vec4(C,1.0-T);
}
```

`o=cameraPosition−pillarFoot`, `d=rd`, `sceneT` from B. `source` is radiance per unit extinction: for emission per metre `j` the integrated term is `T*j*(1−exp(−σds))/σ`, with limit `T*j*ds`. Premultiplied output: `C + (1−alpha)*scene`. Do not multiply RGB by alpha again. If blending directly, use `ONE, ONE_MINUS_SRC_ALPHA`. No opaque proxy depth. Reconstruct with four neighbouring low-resolution samples weighted by depth agreement; use conservative nearest depth when reducing B. Tune `ds` against visible feature size: a 64 m near-axial path at 16 steps cannot represent centimetre flame tongues.

**Light separation:** the sign is evaluated at each world sample, never from camera yaw. Dense western smoke must extinguish distant gold; aim for integrated western optical depth >5 through the core (`T<0.007`). If a cutaway leaks light, increase the central western density or cap fire emission behind that core. For sculpted relief, take a third coarse sample 1–2 m toward `L` and attenuate the slate highlight by `exp(-σlight*distance)`. For a hotter spiral, rotate the **noise coordinates** around Y as a function of height, leaving the east mask fixed. Gate all receivers with `pillarFireWash` and the same −Z convention. The departing crown needs independent heat/dissolve envelopes; no permanent additive orange at its base.

## 4 · Sculpted silhouettes and fabric

### What ships with r188

The installed `node_modules/three/package.json` reports `0.188.0`, MIT. `three/addons/*` maps to `examples/jsm/*`. The table reflects the installed files, including the [r188 utility source](https://raw.githubusercontent.com/mrdoob/three.js/r188/examples/jsm/utils/BufferGeometryUtils.js).

| Import from | Use and limits |
|---|---|
| `three` | `BufferGeometry`, `Float32BufferAttribute`, `CatmullRomCurve3`, [Curve frames and arc-length samples](https://threejs.org/docs/pages/Curve.html), `TubeGeometry` for constant-radius piping, [LatheGeometry](https://threejs.org/docs/pages/LatheGeometry.html) for revolved profiles, `SkinnedMesh`, `InstancedMesh` |
| `three/addons/geometries/ParametricGeometry.js` | [ParametricGeometry](https://threejs.org/docs/pages/ParametricGeometry.html) takes `(u,v,target) => target.set(...)`, slices, stacks. Use for open cloth, flukes and ears. Handle seams and thickness explicitly. |
| `three/addons/utils/BufferGeometryUtils.js` | [Named exports](https://threejs.org/docs/pages/module-BufferGeometryUtils.html) `mergeGeometries`, `mergeVertices`, `toCreasedNormals`, `computeMikkTSpaceTangents`. No boolean union or automatic joint blending. |
| `three/addons/objects/MarchingCubes.js` | `MarchingCubes` for an offline/pre-entry implicit sculpt, e.g. the fixed lamp hand. Budget the grid and triangle count. Rebuild UVs/topology if needed. |
| `three/addons/modifiers/` | Contains `CurveModifier`, `CurveModifierGPU`, `EdgeSplitModifier`, `SimplifyModifier`, `TessellateModifier`; **no Loop subdivision modifier**. Tessellation splits long edges without sculpting a smooth limit surface. |

No `three-stdlib` dependency needed. Optional: [three-subdivide](https://github.com/stevinz/three-subdivide) `1.1.5` ([MIT, zero direct runtime dependencies, peer three ≥0.125.0](https://raw.githubusercontent.com/stevinz/three-subdivide/master/package.json)). Pin with `npm install --save-exact three-subdivide@1.1.5` only if a control-cage test warrants it. `LoopSubdivision.modify(cage,1,{split:false})` roughly quadruples faces for one uniform iteration and returns non-indexed geometry. Test UV seams, boundary shrinkage, custom attributes and morphs on r188 before adopting. Prefer direct sampling for analytic shapes. Retain license notices with redistributed code. No external package or model is required by these examples.

### Reusable variable-section loft

Build one continuous indexed skin, with a local ellipse and asymmetric radial harmonics. Use an artist-supplied roll to align the first broad axis with the intended landmark; frame axes are transported along the path. `t` below means normalized **arc length**. For a posed rest mesh, skin it after building; regenerating the initial frame every frame can flip it at an axis tie.

```ts
// Uses the THREE namespace imported above. Open ends, no duplicate seam or UVs.
type Section = (t: number) => {
  a: number; b: number; roll?: number; cheek?: number; keel?: number;
};
function loft(points: THREE.Vector3[], section: Section, rows=48, sides=24) {
  const path = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  path.arcLengthDivisions = Math.max(200, rows * 5);
  path.updateArcLengths();
  const f = path.computeFrenetFrames(rows, false);
  const pos: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3();
  for (let i=0; i<=rows; i++) {
    const t=i/rows, c=path.getPointAt(t);
    const {a,b,roll=0,cheek=0,keel=0}=section(t);
    for (let j=0; j<sides; j++) {
      const u=j*2*Math.PI/sides;
      const r=1+cheek*Math.cos(3*u)+keel*Math.sin(u);
      const x=a*r*Math.cos(u), y=b*r*Math.sin(u);
      p.copy(c).addScaledVector(f.normals[i],x*Math.cos(roll)-y*Math.sin(roll))
               .addScaledVector(f.binormals[i],x*Math.sin(roll)+y*Math.cos(roll));
      pos.push(p.x,p.y,p.z);
      if (i===rows) continue;
      const k=i*sides+j, l=i*sides+(j+1)%sides;
      idx.push(k,l,k+sides, l,l+sides,k+sides);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setIndex(idx);
  g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}
```

Use positive radii, `|cheek|+|keel|<0.2`, and no coincident spine controls. Add rings where curvature changes; never collapse a whole ring to zero. Close visible ends with rounded taper rings and one pole fan, or bridge to an adjoining patch. For UVs, compute smooth normals on the wrapped rings first, then split the seam and copy normals to both sides. `mergeVertices` compares **all** attributes; different UVs or normals block welding. A position-only proxy can be welded for normal computation, then mapped back within each smoothing group. Preserve intentional lip, nail and cloth folds. `mergeGeometries` needs matching attribute layouts and index presence; transform pieces to one local space first, check for `null`. Groups still cost draws. Share cached templates across distance bands.

### Asset recipes

- **Moses and procession:** block 1.86 m crown, 0.52 m shoulders for Moses. Shape the rib cage and pelvis with separate tilts; move the neck forward. Sculpt a head from jaw to crown with narrow chin, widening jaw hinge, cheekbone peak, temples and narrower dome. On the front patch add localized `A exp(−((u−u₀)/w)²−((v−v₀)/h)²)` displacements for brow, paired sockets (negative), nose bridge/tip and upper lip. Shape eyelid arcs over inset eyes; avoid bright white beads. Sweep 11 uneven tapered beard locks from a shared jaw mass. At crowd distance keep the head angle, shoulder asymmetry and stride; bake small folds into the atlas.
- **Arms and hands:** loft shoulder → deltoid → biceps → elbow → forearm → wrist with example radius pairs in cm `(8,7),(9,8),(6,5),(5,4.5),(5.8,4.7),(3.3,2.5)`. Offset the elbow tip and rotate the forearm ellipse into the palm. Use two or three transition rings on each side, smooth neighbouring bone weights `w=smoothstep(t₀,t₁,t)`, `1−w` and corrective bulges at deep bends. Join shoulder loops to an opening in the torso, or hide the junction under a real sleeve. For a fixed grip, union palm, thenar mound and tapered phalanges via `h=clamp(.5+.5*(b-a)/k,0,1); sdf=mix(b,a,h)-k*h*(1-h)` with `k≈3–7 mm` at webs. Keep fingertips separate. Arch the knuckle row, oppose the thumb across the handle, flatten pads, add thin nail patches and contact shadows. Verify clear space between staff and index finger at release.
- **Drapery:** build a fitted linen underlayer, a separate open indigo robe, a madder shoulder-to-calf panel, and a crown wrap with two hanging tails. Define `u` across the panel, `v` shoulder→hem. Use fold phase `φ=2π*(N*u+0.17*sin(5u+3v)+0.09*v²)`, displace along the smooth base normal by `A(v)*(sin φ+0.24*sin(2φ+0.6))`. Vary amplitude by pin tension: `A=.034*smoothstep(0,.25,v)*(1−.82*exp(−((v−.42)/.07)²))` metres. Add two diagonal folds converging on the clasp; reverse the sign under an overlap. For 19 ribs sample ≥114 columns on a hero panel or move fine ribs to relief. Roll a 2–4 mm hem with a narrow return strip, stitch the side boundary, and deepen trough shadows. Pin shoulders, forehead and belt; delay free-corner motion with distance from pins. Recompute displaced normals in the same pose as the depth/shadow passes.
- **Horse:** broad barrel through a narrower flank into a double-lobed croup. Continue into sloping withers and a tapering arched neck; loft the head along a second inclined spine with flat forehead, cheek bulge, dipped nasal bridge, soft muzzle, recessed nostrils, ears and eyelids. Bridge visible junctions. Foreleg: scapula, elbow, carpus, fetlock, short sloping pastern, bevelled hoof. Hind leg: stifle forward, hock back, fetlock. Vary cross-section through tendons. Use swept mane clumps and separated tail ribbons. Plant hooves from gait phase and terrain; the harness must follow the moving chest.
- **Humpback:** 14 m nose-to-fork, depth 3.4 m. Interpolate `(fraction,halfWidth,halfDepth)` in metres through `(0,.30,.18),(.09,1.24,.68),(.26,1.48,1.55),(.41,1.43,1.70),(.65,.90,1.08),(.86,.28,.48),(.96,.19,.29)`; use a flattened broad rostrum and taper into a horizontal, notched fluke spanning the final stations. Add a low dorsal hump behind mid-body, long scalloped pectorals with thick leading edges, rostral tubercles and fine ventral pleats, one pale throat line. Start at 72×36 for the trunk. Deform the centreline vertically by `0.65*smoothstep(.38,1,t)²*sin(2π*.13*time−4.2*t)` metres, pitch flukes by the derivative and preserve attachment frames. Recompute shading normals. Keep the flank bubble-free.
- **Terracotta lamp:** revolve a closed wall profile bottom → foot → rounded belly → rolled rim → internal bowl → floor, e.g. radii/heights in mm `(0,0),(27,0),(30,3),(45,9),(50,22),(46,32),(43,34),(40,32),(42,28),(45,21),(40,12),(24,6),(0,6)`. Smooth the outline between controls, preserve tight lip supports, sample 64–96 radial segments. Shape a pinched spout by angular falloff `exp(8*(cos(θ−θspout)−1))` strongest near the rim, displacing both walls together. Cut a real wick opening or bridge to a hollow nozzle. Add a lofted handle with flattened attachment pads. Use restrained firing gradients, soot local to the wick, pores in roughness and one warm specular bead on oil. Inspect the underside and UV seam in the foreground camera.

Keep the bible's existing LOD budgets: Moses 26k / 8k / 1.8k triangles, nearest 14 crowd figures ≤6k each, next 54 ≤1.4k, far ≤360. A 48×24 loft costs 2,304 triangles **before** end caps; reserve it for a hero or large trunk. Lower counts on fingers, hidden arms and distant folds. Allocate detail by projected curvature, inspect the silhouette in grayscale at 240 px, then spend remaining budget on materials.

## 5 · A golden dawn with a cobalt zenith

Use one `skyRadiance(direction,sunDir,dawn)` for the dome and sea. [Three's WebGL Sky](https://threejs.org/docs/pages/Sky.html) is a daylight reference; [r188 source](https://raw.githubusercontent.com/mrdoob/three.js/r188/examples/jsm/objects/Sky.js) includes baked cloud noise, `showSunDisc` and `cloudCoverage`, and deprecates `turbidity` in favour of scaling `mieCoefficient` by `turbidity/2`. Disable duplicate clouds/disc if supplying your own. [Hillaire, EGSR 2020](https://sebh.github.io/publications/egsr2020.pdf) explains the production alternative: cache low-frequency sky radiance with extra samples near the horizon, add the small solar disc at full resolution.

The following is an **art-directed approximation** using Rayleigh and Henyey–Greenstein phase functions and wavelength-dependent extinction. It omits multiple scattering, planetary shadow geometry and ozone. `d` points out into the sky. Keep the moon, stars and disc as separate high-frequency layers.

```glsl
float phaseHG(float mu, float g) {
    return (1.0-g*g)/(12.5663706*pow(max(1e-4,1.0+g*g-2.0*g*mu),1.5));
}
vec3 dawnBase(vec3 d, vec3 sun, float dawn) {
    float y=max(d.y,0.0), mu=clamp(dot(d,sun),-1.0,1.0);
    float phaseR=0.0596831*(1.0+mu*mu);
    vec3 beta=vec3(0.0058,0.0135,0.0331); // km^-1
    vec3 ray=1.0-exp(-beta*(8.0/(0.09+y)));
    vec3 sunT=exp(-beta*(8.0/(0.06+max(sun.y,0.0))));
    float horizon=exp(-7.0*y);
    vec3 night=mix(vec3(0.008,0.016,0.065),vec3(0.053,0.042,0.115),horizon);
    vec3 day=vec3(0.035,0.061,0.14)+ray*phaseR*5.5;
    day=mix(day,vec3(1.18,0.44,0.12),horizon*(0.36+0.55*max(mu,0.0)));
    day+=sunT*phaseHG(mu,0.79)*1.4;
    return mix(night,day,smoothstep(0.0,1.0,dawn));
}
vec2 hookWarp(vec2 p, vec2 centre, float radius, float spin) {
    vec2 v=p-centre;
    float a=spin*exp(-dot(v,v)/max(radius*radius,1e-8));
    return centre+mat2(cos(a),sin(a),-sin(a),cos(a))*v;
}
```

**Paint a few deliberate hooks.** Around each hero star/cloud centre `C` build an orthonormal tangent pair `T,B`. On its front hemisphere use `p=vec2(dot(d,T),dot(d,B))`, envelope `smoothstep(.80,.96,dot(d,C))`, `q=hookWarp(p,vec2(0),.22,2.4)`. Add a smaller counter-turn offset from the first; bend elongated `brushRelief` stamps through `q*vec2(2.5,15)` and add broad curl distortion before the fine layer. Tangent patches avoid a longitude seam. Leave a dark interval between ribbons. Mix opaque cobalt undersides into pale ochre **only on the sun-facing edges**. Fade stars by dawn and cloud opacity. Add the disc with an antialiased angular mask based on `length(d−sun)` and `fwidth`, attenuate below the horizon and through cloud density. Preserve a clean gap in the cloud cover along the light path. Cache only the broad sky if performance warrants it (e.g. 256×128, latitude proportional to signed squared texture coordinate).

**True depth-limited shafts.** Render at quarter width/height, 8–12 jittered steps from the eye to `min(sceneT,120 m)`. At each point project toward the directional light into a dedicated orthographic visibility map (normalized depth in R, clear 1, same animated occluders; use the matching decode for a packed shadow map). Multiplying by cloud transmittance or a projected broken aperture makes shafts. A uniform unoccluded medium only produces haze. Use a separate mask for the authored axial beam if its direction differs from dawn. This function returns additional in-scattering for a scene already attenuated by world fog.

```glsl
vec3 sunShaft(sampler2D lightDepth, mat4 worldToLightClip, vec3 ro, vec3 rd,
              vec3 sun, float sceneT, float jitter, float dawn) {
    float ds=min(sceneT,120.0)/12.0;
    float T=1.0, lit=0.0;
    for(int i=0;i<12;i++) {
        vec3 p=ro+rd*((float(i)+jitter)*ds);
        vec4 h=worldToLightClip*vec4(p,1.0);
        vec3 q=0.5+0.5*h.xyz/h.w;
        float vis=0.0;
        if(all(greaterThanEqual(q,vec3(0.0))) && all(lessThanEqual(q,vec3(1.0)))) {
            float z=textureLod(lightDepth,q.xy,0.0).r;
            vis=smoothstep(-0.001,0.001,z+0.00035-q.z);
        }
        float sigma=0.009*exp(-max(p.y,0.0)/14.0);
        float a=1.0-exp(-sigma*ds);
        lit+=T*a*vis; T*=1.0-a;
    }
    return dawn*vec3(1.0,0.57,0.19)*lit*phaseHG(dot(rd,sun),0.63);
}
```

Reuse the single shadow budget if available; otherwise project into an analytic aperture plane, testing against cloud coverage and the known wall profile. Fade shaft contribution near visibility-map edges and depth-aware upsample. Keep open shadows blue-violet, key amber, bounce muted terracotta; light the sky, wet highlights and faces from the same `state.sunDir`. Disable direct shafts below the horizon. Avoid applying a second global fog extinction to a scene already using `applyWorldFog`.

## Verification and performance gates

### Local measurements · isolated oil pass

The TypeScript blocks were extracted to temporary modules and passed strict TypeScript checking against the installed Three.js and declarations. A temporary headless Chrome test reported `ANGLE Metal Renderer: Apple M5`, WebGL2, Three revision 188. It drew the patched standard material, both kernel variants, a resize, and the remaining GLSL helpers in a combined probe. The 32×32 half-float probe used a synthetic 64³ volume with east, west and axial rays at 24/28/16 steps. No nonfinite probe pixels or WebGL errors were observed. A straight test loft had 2,304 triangles and outward normals.

At 211×143, vertical and horizontal step edges produced tangents `(0,1)` and `(−1,0)`; diagonal tests produced `(−.707,.707)` and `(.707,.707)`. With weave off, a uniform field stayed uniform. The 25-tap filter changed a synthetic textured field by up to 0.0579 linear units; zeroing guide strength gave bit-identical half-float samples. These are functional checks, not a visual review of the finished chapter.

| Physical output | 17 taps, ms/pass | 25 taps, ms/pass |
|---|---:|---:|
| 1920×1080 | 2.38 (1.63–3.77) | 1.95 (1.67–2.13) |
| 2560×1600 | 2.92 (2.52–3.10) | 3.63 (3.57–3.93) |

Median (range) of seven warmed batches, six consecutive passes per batch after ten warmups. Timed wall time divided by six, with a one-pixel synchronization read at each batch boundary. Inputs: fixed sinusoidal colour pattern, uniform nonzero guide, single depth plane, half-size working dimensions, RGBA16F intermediates. These figures include submission and synchronization. They exclude base rendering, guide generation, volume, bloom, output and display. The 1080p samples overlap; the result does not establish a speed advantage for 25 taps. Headless Brave returned no test page on two attempts and logged macOS permission errors. Brave, sustained thermal performance, full-scene 60+ fps, and visual quality in motion remain unverified.

### Frame budget

- Reserve roughly 3 ms for the oil pass at the higher resolution **as a profiling hypothesis**. Within the bible's 13.5 ms GPU goal that leaves ~10.5 ms for everything else. The previous budget already allocated the full 13.5 ms. Reduce pixel count, avoid duplicate full-size intermediates, and measure each trade before committing. Prefer 17 taps at 1080p for the first full-scene run.
- **120 Hz is an 8.33 ms total frame target.** The project baseline is 60 Hz / 16.67 ms with ≤13.5 ms GPU and a 4.2 MP cap. No published desktop/console timing establishes either result on this Mac. Confirm display refresh and browser scheduling. At the cap, half width/height × 20 steps × 25% pillar coverage is **5.25 million** volume samples/frame before early exits, or 10.5 million 3D fetches for two reads per sample. A full-size RGBA16F attachment costs ~32 MiB before MSAA, depth or ping-pong. Do not allocate every effect at Retina resolution.
- Measure warm steady state and first entry separately. Use asynchronous [timer queries](https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query) via `EXT_disjoint_timer_query_webgl2` where exposed; read later when available and discard disjoint samples. Otherwise compare isolated passes with fixed-camera A/B runs and frame-time percentiles. Record actual dimensions, device pixel ratio, browser, power mode, median/p90/p99, draw calls and triangles across all passes. Check thermal stability over repeated traversal.
- Degrade in order: 25→17 taps → shafts 12→8 → reduce peripheral spray → tighten pillar scissor and use 16 steps on short paths → downscale bloom and oil working targets → reduce world pixel count. Reserve the material-only fallback for unsupported targets or severe pressure. Preserve silhouette meshes, actual depth, plume orientation, sea continuity and actor timing.
- Debug views: tensor tangent and strength; protected mask and rejected taps; `1−det(Jxz)`; RGB transmission and animal depth; `T`, east mask and `tScene−t`; sun visibility and final linear image. Inspect water at both seams during opening/closing; circle the pillar from ±Z and test axial rays, near-plane crossings and occlusion by a moving arm. Stop the clock to catch swimming paint. Compare night/dawn, reduced motion and both browser paths.
