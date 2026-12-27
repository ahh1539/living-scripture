import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

const vertexShader = /* glsl */ `
  out vec2 vP;
  void main() {
    vP = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const common = /* glsl */ `
  in vec2 vP;
  layout(location = 0) out vec4 frag;
  uniform highp sampler2D sceneTex, depthTex, guideTex, workTex;
  uniform bool hasGuide;
  uniform vec2 clipNF, workSize;
  uniform vec3 keyView;
  uniform float radiusPx, strength, ridge, weave;
  const vec3 Y = vec3(.2126, .7152, .0722);

  // Clamp each fetch to its own level. Odd sizes put neighbours outside both
  // the working grid and the full-size image on the last row/column.
  vec4 readAt(highp sampler2D tex, ivec2 i) {
    ivec2 last = max(textureSize(tex, 0) - 1, ivec2(0));
    return texelFetch(tex, clamp(i, ivec2(0), last), 0);
  }
  ivec2 pixelAt(vec2 p) {
    ivec2 n = max(textureSize(sceneTex, 0), ivec2(1));
    return clamp(ivec2(floor(p * vec2(n))), ivec2(0), n - 1);
  }
  // At .55 scale every eleventh work centre lands exactly on a texel
  // boundary. Use identical integer rounding in the kernel and the resolve.
  ivec2 anchorAt(ivec2 j) {
    return ((2*j + 1) * textureSize(sceneTex, 0)) / max(2*ivec2(workSize), ivec2(1));
  }
  vec4 sceneAt(ivec2 i) {
    vec4 c = readAt(sceneTex, i);
    return clamp(mix(c, vec4(0.), isnan(c)), 0., 256.);
  }
  float peak(vec3 c) { return max(c.r, max(c.g, c.b)); }
  float logY(vec3 c) { return log2(1. + max(0., dot(Y, c))); }
  vec3 feature(vec3 c) { return c / (1. + max(0., peak(c))); }
  float eyeZ(ivec2 i) {
    float z = clamp(readAt(depthTex, i).r, 0., 1.);
    return clipNF.x * clipNF.y / max(clipNF.x, mix(clipNF.y, clipNF.x, z));
  }
  vec3 tag(ivec2 i, float z) {
    if (hasGuide) return readAt(guideTex, i).rgb;
    float broad = smoothstep(1.8, 15., z);
    // Separate cleared depth from distant opaque geometry.
    return vec3(mix(.23, .91, broad), step(.999, z / max(clipNF.y, .001)),
                mix(.34, 1., broad));
  }
  float compatible(vec3 a, vec3 b) {
    return a.g == b.g && b.r > 0. && b.b > 0. ? 1. : 0.;
  }
  // Reciprocal depth is affine across projected planes. Only accept a slope
  // supported on BOTH sides, so a cliff edge can't predict across empty sky.
  vec2 planeSlope(ivec2 i, float z) {
    const ivec2 dx = ivec2(1, 0), dy = ivec2(0, 1);
    vec2 a = 1. - z / max(vec2(eyeZ(i-dx), eyeZ(i-dy)), vec2(.0001));
    vec2 b = z / max(vec2(eyeZ(i+dx), eyeZ(i+dy)), vec2(.0001)) - 1.;
    return clamp(.5 * (a + b), -.035, .035) *
           (1. - smoothstep(vec2(.002), vec2(.009), abs(a - b)));
  }
  float depthWeight(float z0, float z, vec2 slope, ivec2 offset) {
    float expected = 1. + dot(slope, vec2(offset));
    return 1. - smoothstep(.004, .012, abs(z0 / max(z, .0001) - expected));
  }
`;

const sobel = /* glsl */ `
  vec3 sampleFeature(float x, float y) {
    return feature(sceneAt(pixelAt(vP + vec2(x, y) / max(workSize, vec2(1.)))).rgb);
  }
  void main() {
    vec3 a = sampleFeature(-1., 1.), b = sampleFeature(0., 1.), c = sampleFeature(1., 1.);
    vec3 d = sampleFeature(-1., 0.), e = sampleFeature(1., 0.);
    vec3 f = sampleFeature(-1.,-1.), g = sampleFeature(0.,-1.), h = sampleFeature(1.,-1.);
    vec3 gx = (c + 2.*e + h - a - 2.*d - f) * .125;
    vec3 gy = (a + 2.*b + c - f - 2.*g - h) * .125;
    frag = vec4(dot(gx,gx), dot(gy,gy), dot(gx,gy), eyeZ(anchorAt(ivec2(gl_FragCoord.xy))));
  }
`;

function gaussian(vertical: boolean): string {
  return /* glsl */ `
    void main() {
      ivec2 i = ivec2(gl_FragCoord.xy);
      ivec2 axis = ${vertical ? 'ivec2(0,1)' : 'ivec2(1,0)'};
      vec4 center = readAt(workTex, i);
      vec3 j = center.rgb * 6.;
      float sum = 6.;
      for (int k = -2; k <= 2; ++k) {
        if (k == 0) continue;
        vec4 tap = readAt(workTex, i + k * axis);
        float dz = abs(tap.a - center.a) / max(center.a, .0001);
        float w = (abs(k) == 1 ? 4. : 1.) * (1. - smoothstep(.008, .035, dz));
        j += w * tap.rgb;
        sum += w;
      }
      j /= max(sum, 6.);
      ${vertical ? /* glsl */ `
        vec2 gradient = vec2(j.x - j.y, 2. * j.z);
        float delta = length(gradient);
        float energy = max(0., j.x + j.y);
        float phi = 0.;
        if (delta > 1e-7) {
          if (abs(gradient.x) < 1e-8) phi = sign(gradient.y) * .7853981634;
          else phi = .5 * atan(gradient.y, gradient.x);
        }
        frag = vec4(-sin(phi), cos(phi), clamp(delta / (energy + 1e-6), 0., 1.), energy);
      ` : 'frag = vec4(j, center.a);'}
    }
  `;
}

// Precompute the shared disk quadrature. Each lookup contributes to all
// overlapping sectors with nonzero polynomial weight, using literal indices.
function kernel(rings: 2 | 3): string {
  const num = (x: number) => x.toFixed(8);
  const sectors = Array.from({ length: 8 }, (_, i) => i);
  const zeta = .33, g = 3 * Math.PI / 16;
  const eta = (zeta + Math.cos(g)) / Math.sin(g) ** 2;
  let taps = '';
  for (let ring = 0; ring < rings; ++ring) {
    const r = [.42, .69, .92][ring];
    for (const k of sectors) {
      const theta = (k + (ring === 1 ? .5 : 0)) * Math.PI / 4;
      const weights = sectors.map(i => {
        const a = theta - i * Math.PI / 4;
        return Math.max(0, r * Math.cos(a) + zeta - eta * (r * Math.sin(a)) ** 2) ** 2;
      });
      const scale = Math.exp(-3.125 * r * r) / Math.max(1e-10, weights.reduce((a, b) => a + b));
      const q = `vec2(${num(r * Math.cos(theta))}, ${num(r * Math.sin(theta))})`;
      taps += /* glsl */ `{
        ivec2 j = clamp(ivec2(floor(basePx + pxFrame * ${q})), ivec2(0), fullMax);
        float z = eyeZ(j);
        vec3 c = sceneAt(j).rgb;
        float ok = compatible(id, tag(j, z)) * depthWeight(z0, z, slope, j - i)
                 * (1. - smoothstep(.15, .34, peak(abs(feature(c) - f0))));
        float y = logY(c);
        vec4 cy = vec4(c, y);
        vec2 moments = vec2(y*y, 1.);
      `;
      if (ring === 0 && (k === 2 || k === 6)) {
        taps += `${k === 2 ? 'yp' : 'ym'} = mix(y0, y, ok);\n`;
      }
      weights.forEach((w, i) => {
        if (w > 1e-7) {
          taps += `m[${i}] += cy * (ok * ${num(w * scale)});
                   s[${i}] += moments * (ok * ${num(w * scale)});\n`;
        }
      });
      taps += '}\n';
    }
  }
  return /* glsl */ `
    float specular(float x) {
      float t = clamp(x, 0., 1.);
      t *= t; t *= t; t *= t;
      return t * t;
    }
    void main() {
      ivec2 i = anchorAt(ivec2(gl_FragCoord.xy));
      float z0 = eyeZ(i);
      vec3 id = tag(i, z0), src = sceneAt(i).rgb;
      if (id.r <= 0. || id.b <= 0. || peak(src) >= 1.8) {
        frag = vec4(0., 0., 0., z0);
        return;
      }
      vec2 slope = planeSlope(i, z0);
      ivec2 fullN = max(textureSize(sceneTex, 0), ivec2(1));
      ivec2 fullMax = fullN - 1;
      vec2 fullSize = vec2(fullN);
      vec4 flow = readAt(workTex, ivec2(gl_FragCoord.xy));
      vec2 tangent = flow.xy, across = vec2(tangent.y, -tangent.x);
      float A = flow.z * smoothstep(.000002, .00028, flow.w);
      float stretch = 1. + 1.5 * A;
      mat2 frame = mat2(tangent * stretch, across / max(1., stretch));
      float radius = clamp(radiusPx * fullSize.y / 900. * id.b, .65, 15.);
      vec2 basePx = vP * fullSize;
      mat2 pxFrame = frame * radius;
      vec3 f0 = feature(src);
      float y0 = logY(src), yp = y0, ym = y0;
      vec4 m[8]; vec2 s[8];
      ${sectors.map(i => `m[${i}] = vec4(src, y0) * .125;
                          s[${i}] = vec2(y0*y0, 1.) * .125;`).join('\n')}
      ${taps}
      vec3 result = vec3(0.);
      float weight = 0.;
      ${sectors.map(i => `{
        float inv = 1. / max(s[${i}].y, .125);
        vec4 avg = m[${i}] * inv;
        float variance = max(0., s[${i}].x * inv - avg.w * avg.w);
        float v = variance / .00085;
        float vote = 1. / (1. + v*v);
        result += vote * avg.rgb;
        weight += vote;
      }`).join('\n')}
      vec3 filtered = weight > 1e-8 ? result / max(weight, 1e-8) : src;

      // Paired slopes and the across axis reverse together at the angle seam.
      float height = clamp(3.8 * (yp - ym), -.48, .48);
      vec3 n = normalize(vec3(-across * height, 1.));
      vec3 h = keyView + vec3(0., 0., 1.);
      h *= inversesqrt(max(dot(h,h), 1e-8));
      float spec = specular(dot(n,h)) - specular(h.z);
      float rake = dot(n.xy, keyView.xy);
      float relief = ridge * A * min(y0, .85);
      vec3 shine = relief * (vec3(1.,.84,.56) * (spec + .85 * max(rake, 0.))
                            + vec3(.79,.69,.43) * min(rake, 0.));
      float edge = 1. - smoothstep(.007, .042, flow.w);
      frag = vec4(edge * (filtered - src + shine), z0);
    }
  `;
}

const resolveOil = /* glsl */ `
  void main() {
    ivec2 fullN = max(textureSize(sceneTex, 0), ivec2(1));
    ivec2 i = clamp(ivec2(gl_FragCoord.xy), ivec2(0), fullN - 1);
    vec4 raw = sceneAt(i);
    float rawPeak = peak(raw.rgb);
    if (rawPeak >= 1.8) { frag = raw; return; }
    float z0 = eyeZ(i);
    vec3 id = tag(i, z0);
    if (id.r <= 0. || id.b <= 0.) { frag = raw; return; }

    // Fetch cardinal depths once and share them across planeSlope and silhouette support.
    float zL = eyeZ(i + ivec2(-1, 0));
    float zR = eyeZ(i + ivec2( 1, 0));
    float zD = eyeZ(i + ivec2( 0,-1));
    float zU = eyeZ(i + ivec2( 0, 1));
    vec2 aSlope = 1. - z0 / max(vec2(zL, zD), vec2(.0001));
    vec2 bSlope = z0 / max(vec2(zR, zU), vec2(.0001)) - 1.;
    vec2 slope = clamp(.5 * (aSlope + bSlope), -.035, .035) *
                 (1. - smoothstep(vec2(.002), vec2(.009), abs(aSlope - bSlope)));
    float support = min(
      min(depthWeight(z0, zL, slope, ivec2(-1, 0)), depthWeight(z0, zR, slope, ivec2(1, 0))),
      min(depthWeight(z0, zD, slope, ivec2(0, -1)), depthWeight(z0, zU, slope, ivec2(0, 1)))
    );
    if (hasGuide) {
      support *= compatible(id, tag(i + ivec2(-1, 0), zL))
               * compatible(id, tag(i + ivec2( 1, 0), zR))
               * compatible(id, tag(i + ivec2( 0,-1), zD))
               * compatible(id, tag(i + ivec2( 0, 1), zU));
    }
    if (support <= 0.) { frag = raw; return; }

    // Protect single-pixel strokes on either side of a quad boundary (parallel texture fetches).
    vec3 f0 = feature(raw.rgb);
    float contrast = max(
      max(peak(abs(feature(sceneAt(i + ivec2(-1, 0)).rgb) - f0)),
          peak(abs(feature(sceneAt(i + ivec2( 1, 0)).rgb) - f0))),
      max(peak(abs(feature(sceneAt(i + ivec2( 0,-1)).rgb) - f0)),
          peak(abs(feature(sceneAt(i + ivec2( 0, 1)).rgb) - f0)))
    );
    float allow = id.r * support * (1. - smoothstep(.055, .185, contrast))
                  * (1. - smoothstep(1.08, 1.8, rawPeak));
    if (allow <= 0.) { frag = raw; return; }

    vec2 x = vP * workSize - .5, f = fract(x);
    ivec2 origin = ivec2(floor(x));
    ivec2 workI = ivec2(workSize);
    ivec2 maxWork = max(workI - 1, ivec2(0));
    ivec2 denom = max(2 * workI, ivec2(1));
    vec3 delta = vec3(0.);
    float sum = 0.;
    for (int y = 0; y <= 1; ++y) for (int k = 0; k <= 1; ++k) {
      ivec2 b = ivec2(k, y);
      ivec2 j = clamp(origin + b, ivec2(0), maxWork);
      vec4 low = texelFetch(workTex, j, 0);
      ivec2 anchor = ((2 * j + 1) * fullN) / denom;
      vec3 base = sceneAt(anchor).rgb;
      vec2 a = mix(1. - f, f, vec2(b));
      float w = a.x * a.y * depthWeight(z0, low.a, slope, anchor - i)
              * (1. - smoothstep(.06, .16, peak(abs(feature(base) - f0))));
      if (hasGuide) w *= compatible(id, tag(anchor, low.a));
      // Recenter part of the low-res delta to group small changes in value,
      // retaining the native pigment and bristle detail at full resolution.
      delta += w * (low.rgb + .82 * (base - raw.rgb));
      sum += w;
    }
    vec2 p = gl_FragCoord.xy;
    float canvas = .5 * (sin(1.68*p.x + .31*sin(.37*p.y)) + sin(1.39*p.y + .27*sin(.44*p.x)));
    vec3 dab = max(delta / max(sum, .05), -.65 * raw.rgb);
    vec3 c = raw.rgb + strength * allow * (dab + raw.rgb * weave * canvas);
    frag = vec4(max(c, vec3(0.)), raw.a);
  }
`;

/** Signed half-float tensor → Gaussian X → Gaussian Y + tangent → oil delta → native resolve. */
export class LivingOilPass extends Pass {
  private readonly targets = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, samples: 0,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  }));
  private lastWorkW = 0;
  private lastWorkH = 0;
  private readonly quad = new FullScreenQuad();
  private readonly stages: THREE.ShaderMaterial[];
  readonly u = {
    sceneTex: { value: null as THREE.Texture | null },
    depthTex: { value: null as THREE.Texture | null },
    guideTex: { value: null as THREE.Texture | null },
    workTex: { value: null as THREE.Texture | null },
    hasGuide: { value: false },
    workSize: { value: new THREE.Vector2(1, 1) },
    clipNF: { value: new THREE.Vector2() },
    keyView: { value: new THREE.Vector3() },
    radiusPx: { value: 6.0 },
    strength: { value: .92 },
    ridge: { value: .14 },
    weave: { value: .011 },
  };
  readonly keyWorld = new THREE.Vector3(-.5, .7, .5).normalize();
  camera: THREE.PerspectiveCamera;
  /** Optional native linear RGBA8: strength, class ID / 255, radius, unused. */
  guide: THREE.Texture | null = null;
  /** Override only when the matching world depth is held in a separate target. */
  depth: THREE.Texture | null = null;
  scale = .55;

  constructor(camera: THREE.PerspectiveCamera, rings: 2 | 3 = 2) {
    super();
    this.camera = camera;
    this.stages = [sobel, gaussian(false), gaussian(true), kernel(rings), resolveOil]
      .map((source, i) => new THREE.ShaderMaterial({
        name: `LivingOil${i}`, glslVersion: THREE.GLSL3, uniforms: this.u,
        vertexShader, fragmentShader: common + source,
        depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
      }));
  }

  setScale(scale: number): void {
    this.scale = THREE.MathUtils.clamp(scale, 0.35, 0.65);
  }

  override setSize(w: number, h: number): void {
    const x = Math.max(1, Math.round(w * this.scale));
    const y = Math.max(1, Math.round(h * this.scale));
    if (this.lastWorkW === x && this.lastWorkH === y) return;
    this.lastWorkW = x;
    this.lastWorkH = y;
    this.u.workSize.value.set(x, y);
    for (const target of this.targets) target.setSize(x, y);
  }

  override render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    const depth = this.depth ?? read.depthTexture;
    if (!depth) throw new Error('LivingOilPass requires resolved world depth');
    if (!this.renderToScreen && (read === write || depth === write.depthTexture ||
        this.guide === write.texture || (this.guide && this.guide === write.depthTexture))) {
      throw new Error('LivingOilPass inputs must be separate from the output framebuffer');
    }
    this.setSize(read.width, read.height);
    const u = this.u;
    u.sceneTex.value = read.texture;
    u.depthTex.value = depth;
    u.guideTex.value = this.guide;
    u.hasGuide.value = this.guide !== null;
    u.clipNF.value.set(Math.max(.0001, this.camera.near), THREE.MathUtils.clamp(this.camera.far, .001, 65504));
    u.keyView.value.copy(this.keyWorld).transformDirection(this.camera.matrixWorldInverse);
    const [a, b] = this.targets;
    const draw = (index: number, input: THREE.Texture | null, target: THREE.WebGLRenderTarget | null) => {
      u.workTex.value = input;
      this.quad.material = this.stages[index];
      renderer.setRenderTarget(target);
      this.quad.render(renderer);
    };
    draw(0, null, a);
    draw(1, a.texture, b);
    draw(2, b.texture, a);
    draw(3, a.texture, b);
    draw(4, b.texture, this.renderToScreen ? null : write);
  }

  override dispose(): void {
    this.quad.dispose();
    for (const target of this.targets) target.dispose();
    for (const material of this.stages) material.dispose();
  }
}
