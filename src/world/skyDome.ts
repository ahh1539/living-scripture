import * as THREE from 'three';
import { createRng, DEG2RAD, dirFromHeadingElev, hexToLinearColor, lerp, TAU } from '../core/math.ts';
import { GLSL_COMMON } from '../core/glslCommon.ts';
import { SEEDS, type SimulationState } from '../core/worldContract.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';

interface SpiralSpec {
  headingDeg: number;
  elevDeg: number;
  alphaDeg: number;
  turns: number;
  drift: number;
}

interface HeroStarSpec {
  headingDeg: number;
  elevDeg: number;
  coreRadiusDeg: number;
}

/** Exact five Van Gogh Starry Night spirals (§3.2) */
const SPIRAL_SPECS: readonly SpiralSpec[] = [
  { headingDeg: -24, elevDeg: 29, alphaDeg: 27, turns: 1.2, drift: 0.021 }, // A: Great left hook above the staff
  { headingDeg: 16, elevDeg: 58, alphaDeg: 21, turns: -0.86, drift: -0.016 }, // B: Countercurrent visible in the cut
  { headingDeg: -46, elevDeg: 79, alphaDeg: 18, turns: 0.72, drift: 0.013 }, // C: Nearly overhead, off-centre
  { headingDeg: 143, elevDeg: 35, alphaDeg: 32, turns: -1.08, drift: -0.018 }, // D: Behind smoke; becomes a rose cloud
  { headingDeg: -114, elevDeg: 21, alphaDeg: 24, turns: 0.68, drift: 0.012 }, // E: Side view above western hills
];

/** Exact seven deliberate hero stars (§3.2) */
const HERO_STAR_SPECS: readonly HeroStarSpec[] = [
  { headingDeg: -37, elevDeg: 16, coreRadiusDeg: 0.34 },
  { headingDeg: -12, elevDeg: 25, coreRadiusDeg: 0.48 },
  { headingDeg: 6, elevDeg: 13, coreRadiusDeg: 0.28 },
  { headingDeg: 37, elevDeg: 34, coreRadiusDeg: 0.42 },
  { headingDeg: -7, elevDeg: 67, coreRadiusDeg: 0.32 },
  { headingDeg: 157, elevDeg: 24, coreRadiusDeg: 0.44 },
  { headingDeg: -156, elevDeg: 42, coreRadiusDeg: 0.27 },
];

const UP = new THREE.Vector3(0, 1, 0);

function buildTangentBasis(center: THREE.Vector3): {
  c: THREE.Vector3;
  r: THREE.Vector3;
  u: THREE.Vector3;
} {
  const c = center.clone().normalize();
  const r = new THREE.Vector3().crossVectors(c, UP).normalize();
  const u = new THREE.Vector3().crossVectors(r, c).normalize();
  return { c, r, u };
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  ${GLSL_COMMON}

  uniform sampler2D uCurlTex;
  uniform sampler2D uBrushTex;
  uniform float uTime;
  uniform float uDawn;
  uniform float uIsHub;
  uniform float uReducedMotion;
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSunDir;

  // Five spirals A-E tangent bases & parameters (tanAlpha, cosSkip, turns, drift)
  uniform vec3 uSpiralC[5];
  uniform vec3 uSpiralR[5];
  uniform vec3 uSpiralU[5];
  uniform vec4 uSpiralParams[5];

  // Seven hero stars tangent bases & parameters (coreRad, pulsePeriod, pulsePhase, cosSkip)
  uniform vec3 uStarC[7];
  uniform vec3 uStarR[7];
  uniform vec3 uStarU[7];
  uniform vec4 uStarParams[7];

  // Crescent moon tangent basis at D(+24°, 22°)
  uniform vec3 uMoonC;
  uniform vec3 uMoonR;
  uniform vec3 uMoonU;
  uniform float uMoonTanRad;

  // Linear sRGB shared pigments (§2.1, §3.2)
  uniform vec3 uColPrussian;
  uniform vec3 uColCobalt;
  uniform vec3 uColRidgeBlue;
  uniform vec3 uColOchre;
  uniform vec3 uColPaleOchre;
  uniform vec3 uColCadmium;
  uniform vec3 uColBoneCore;
  uniform vec3 uColCrescentCore;
  uniform vec3 uColDawnRose;
  uniform vec3 uColDawnGold;
  uniform vec3 uColDawnApricot;
  uniform vec3 uColSunCore;

  varying vec3 vLocalDir;

  // Counterclockwise 2D rotation per §3.2 (rot2 in glslCommon is transposed)
  vec2 rotCCW(float angle, vec2 p) {
    float c = cos(angle);
    float s = sin(angle);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  }

  float square(float x) { return x*x; }
  vec3 unitRay(vec3 v) { return v * inversesqrt(max(1e-12, dot(v,v))); }
  vec2 hookWarp(vec2 p, vec2 centre, float radius, float spin) {
    vec2 v = p - centre;
    float a = spin * exp(-dot(v,v) / max(.00001, radius*radius));
    return centre + rotCCW(a,v);
  }
  float phaseHG(float mu, float g) {
    float a = max(.0001, 1. + g*g - 2.*g*mu);
    return (1. - g*g) / max(.00001, 12.5663706 * a * sqrt(a));
  }

  // Short paths through the upper atmosphere keep the vault blue. At grazing
  // angles the longer path reddens the key and the forward lobe gathers gold.
  vec3 dawnBase(vec3 d, vec3 sun, float dawn) {
    float y = max(d.y, 0.), mu = clamp(dot(d, sun), -1., 1.);
    float phaseR = .0596831 * (1. + mu*mu);
    vec3 beta = vec3(.0058, .0135, .0331);
    vec3 ray = 1. - exp(-beta * (8. / (.09 + y)));
    vec3 sunT = exp(-beta * (8. / (.06 + max(sun.y, 0.))));
    float horizon = exp(-7.*y);
    vec3 night = mix(vec3(.008,.016,.065), vec3(.053,.042,.115), horizon);
    vec3 day = vec3(.016,.032,.16) + ray * phaseR * vec3(3.7,4.4,6.2);
    float east = smoothstep(-.44,.96,mu);
    vec3 embers = mix(vec3(.66,.24,.36), vec3(1.52,.47,.048), east);
    day = mix(day, embers, (.43 + .55*east) * exp(-4.6*y));
    float scatter = phaseHG(mu, .79);
    day += sunT * vec3(1.14,.68,.093) * (scatter / (1. + .65*scatter));
    day = mix(day, vec3(.026,.058,.27) + .23*ray, .83*smoothstep(.25,.57,y));
    return mix(night, day, smoothstep(.0,1.,dawn));
  }

  // One loaded curved stroke, parameterised by a heading and a half-span.
  // Each stroke has its own lean and taper. No azimuth seam or repeating orbit.
  float moonArc(vec2 dir, float r, float heading, float span, float radius,
                float width, float lean, float tooth, float aa) {
    vec2 local = rotCCW(-heading, dir);
    float taper = smoothstep(cos(span), cos(.34*span), local.x);
    float bend = lean*local.y + .085*sin(5.*local.y + heading) + .046*tooth;
    float sd = r - (radius + bend);
    float w = width * (.24 + .76*taper) * (1. + .23*tooth);
    float body = 1. - smoothstep(.46*w, w + aa, abs(sd));
    float lip = 1. - smoothstep(.0, .25*w + aa, abs(sd + .53*w));
    return taper * (.68*body + .47*lip);
  }

  vec3 paintMoon(vec3 sky, vec3 ray, float pixel, float visibility) {
    float facing = dot(ray, uMoonC);
    vec2 p = vec2(dot(ray,uMoonR),dot(ray,uMoonU)) / max(.002, facing*uMoonTanRad);
    float r = length(p);
    float support = smoothstep(.95,.98,facing) * (1. - smoothstep(2.76,3.55,r));
    if (support <= 0. || visibility <= 0.) return sky;
    float aa = max(.009, .72*pixel / max(.002, facing*uMoonTanRad));
    vec2 dir = p / max(r, .0001);
    // Explicit LOD: derivatives of rays are evaluated before the support test.
    float lod = max(0., log2(max(1., 510.*aa)));
    vec4 dab = textureLod(uBrushTex, vec2(.27*p.x,.7*r) + .21*dir, lod);
    float tooth = 2.*textureLod(uCurlTex, .41*p + .13*dir, max(0.,lod-1.)).r - 1.;
    float outer = r - 1. + .014*tooth;
    float bite = .955 - length(p - vec2(.46,.215)) + .009*tooth;
    float sd = max(outer, bite);
    float mask = 1. - smoothstep(-aa, aa, sd);
    float ridge = 1. - smoothstep(.008, .061 + aa, abs(sd + .054 + .023*tooth));
    float lightSide = smoothstep(-.42,.63, dot(dir,vec2(-.88,-.46)));
    float halo = exp(-2.45*max(0.,outer)) * (.05 + .36*lightSide) * smoothstep(-.04,.15,outer);
    float arcs = moonArc(dir,r,-2.36,.94,1.35,.161,-.22,tooth,aa)
               + moonArc(dir,r,-.85,.53,1.64,.106,.22,tooth,aa)
               + moonArc(dir,r, 2.33,.68,1.58,.133,-.27,tooth,aa)
               + moonArc(dir,r,-2.99,.47,2.05,.193,.32,tooth,aa)
               + moonArc(dir,r,-1.68,.83,2.23,.163,-.33,tooth,aa)
               + moonArc(dir,r, 1.74,.35,2.43,.124,.46,tooth,aa)
               + moonArc(dir,r,-2.04,.43,2.85,.118,.36,tooth,aa);
    vec3 gold = mix(uColOchre, uColCadmium, sat(.24 + .48*dab.g + .24*tooth));
    vec3 painted = sky + uColCadmium*halo + gold * arcs * (.5 + .32*dab.g + .17*tooth);
    float inside = smoothstep(-.07,.09,bite) * (1. - smoothstep(.42,1.19,r));
    painted = mix(painted, mix(uColPrussian, uColCobalt, .41 + .2*tooth), .85*inside);
    vec3 belly = uColCrescentCore * vec3(1.52,1.07,.49) * (.88 + .25*dab.r + .095*tooth);
    vec3 scrape = vec3(2.65,2.21,1.19) * (.84 + .31*dab.b);
    painted = mix(painted, mix(belly,scrape,ridge), mask);
    return mix(sky, painted, support * visibility);
  }

  void main() {
    vec3 worldRay = unitRay(vLocalDir);

    // Hub reuses dome with yaw -16° and slower movement (§3.2)
    vec3 dRay = worldRay;
    if (uIsHub > 0.5) {
      float yaw = -0.27925268; // -16 deg in rad
      float cy = cos(yaw);
      float sy = sin(yaw);
      dRay = vec3(cy * worldRay.x + sy * worldRay.z, worldRay.y, -sy * worldRay.x + cy * worldRay.z);
    }

    float effDawn = uIsHub > 0.5 ? 0.0 : clamp(uDawn, 0.0, 1.0);
    float motionScale = uReducedMotion > 0.5 ? 0.25 : 1.0;
    float tEff = uTime * (uIsHub > 0.5 ? 0.55 : 1.0) * motionScale;

    float h = max(0.0, dRay.y);
    float pixel = max(.00001, max(length(dFdx(dRay)), length(dFdy(dRay))));
    vec3 sun = unitRay(uSunDir);
    float sunAngle = length(dRay - sun);
    float sunAA = max(.00045, .72*fwidth(sunAngle));

    // Base firmament gradient (§3.2)
    vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.65, h));
    sky *= mix(vec3(1.), vec3(.71,.73,1.05), smoothstep(.04,.31,h));

    // Thin milky blue haze below 6° (sin(6°) = 0.1045)
    float lowHazeMask = 1.0 - smoothstep(0.0, 0.115, h);
    vec3 milkyHaze = mix(uColRidgeBlue * 0.42, uColDawnApricot * 0.65, effDawn);
    sky = mix(sky, milkyHaze, lowHazeMask * mix(0.26, 0.34, effDawn));

    float dawnCloud = smoothstep(.085, .83, effDawn);
    float eastAz = dot(dRay.xz, sun.xz);
    float eastFactor = smoothstep(-.35, .92, eastAz);
    float westFactor = smoothstep(-.15, .85, -eastAz);
    float lateral = dot(dRay.xz, vec2(-sun.z,sun.x));
    float sunPath = exp(-square(lateral*3.4)) * eastFactor;
    float drumWindow = sunPath * (1. - smoothstep(.06, .23, h));
    vec3 atmosphere = dawnBase(dRay, sun, effDawn);
    vec3 twilight = mix(vec3(.47,.13,.22), vec3(.94,.27,.046), eastFactor);
    atmosphere = mix(atmosphere, twilight, exp(-9.*h) * (1.-.64*effDawn));
    atmosphere += vec3(.95,.39,.017) * sunPath * exp(-square((h-.63*sun.y)*5.6)) * effDawn;
    sky = mix(sky, atmosphere, smoothstep(.01,.69,effDawn));

    // Quiet forward opening: ±8° of forward heading (-Z) below 18° elevation (§3.2)
    float quietOpen = (1. - smoothstep(.075,.165,abs(dRay.x))) * (1. - smoothstep(.24,.35,h)) * step(0.,-dRay.z);
    float quietScale = mix(1.0, 0.24, quietOpen * (1.0 - 0.55 * uIsHub));

    // Two winding, broad, low-contrast streamlines between vortices (seam-free triplanar/hemisphere)
    vec2 streamUV = dRay.xz / (abs(dRay.y) + 0.52);
    vec2 streamCurl = sampleCurl(uCurlTex, streamUV * 0.35 + vec2(0.003 * tEff, -0.002 * tEff));
    float streamY = dRay.y * mix(9.5, 16.0, dawnCloud) + 1.45 * streamCurl.y + 0.65 * sin(streamUV.x * 2.1 + streamCurl.x * 2.2 - 0.05 * tEff);
    float streamBand = square(sat(0.5 + 0.5 * cos(streamY * 2.6 + 1.8 * texture2D(uCurlTex, streamUV * 0.55).r)));
    float streamBrush = texture2D(uBrushTex, vec2(streamUV.x * 1.4 + streamCurl.x * 0.4, streamY * 0.9)).r;
    float streamCov = streamBand * (0.45 + 0.55 * streamBrush) * smoothstep(0.03, 0.26, h) * quietScale;

    vec3 streamNightCol = mix(uColPrussian, uColCobalt, 0.58 + 0.32 * streamBrush);
    vec3 streamDawnCol = mix(vec3(.24,.15,.39), vec3(.058,.21,.55), smoothstep(.2,.68,h));
    sky = mix(sky, mix(streamNightCol, streamDawnCol, dawnCloud), streamCov * .28);

    // Three interleaved depths: a blue shelf, rolling coral banks and low
    // gilded scuds. Warp in direction space, with no longitude seam.
    float cloudCover = 0.;
    if (dawnCloud > 0.) {
      float drift = .004*tEff;
      vec2 crossSky = vec2(lateral + .28*dRay.z, h);
      vec2 eddy = textureLod(uCurlTex, crossSky*vec2(.32,.63) + vec2(drift,.21), 3.).bg*2.-1.;
      float bow = .058*sin(5.2*lateral + 2.*dRay.z - drift) + .016*eddy.y;
      float sweep = h - bow + .052*sin(7.*h + 3.5*lateral + .33*eddy.x);
      vec2 bankPos = hookWarp(vec2(lateral,sweep), vec2(.54,.25), .13, 1.09);
      bankPos = hookWarp(bankPos, vec2(-.45,.21), .108, -.92);
      vec2 q = vec2(.57*bankPos.x + .17*dRay.z + drift, 1.67*bankPos.y);
      vec4 load = texture2D(uBrushTex, q*vec2(1.38,1.62) + .008*eddy);
      vec4 cut = texture2D(uBrushTex, q*vec2(2.63,3.64) - .006*eddy);
      float mass = texture2D(uCurlTex, .39*q + .016*eddy).r;
      float paint = .57*load.r + .25*cut.g + .18*load.b;
      float field = .62*mass + .38*paint;
      float broken = smoothstep(.26,.65,field);
      float streak = smoothstep(.36,.76,paint + .14*mass);
      float pathGap = smoothstep(.066,.31,sunAngle) * (1. - .82*drumWindow);
      float high = smoothstep(.26,.53,sweep + .24*(mass-.5)) * (1. - smoothstep(.56,.88,h));
      float mid = 1. - smoothstep(.036,.124,abs(bankPos.y-.296 + .08*(mass-.5)));
      float low = 1. - smoothstep(.015,.083,abs(h - .122 - .55*bow + .032*eddy.x));
      float weight = dawnCloud * pathGap * smoothstep(.005,.075,h);
      vec3 violet = mix(vec3(.088,.032,.235), vec3(.15,.078,.34), westFactor);
      vec3 cobalt = mix(vec3(.027,.055,.286), vec3(.115,.245,.62), streak);
      vec3 rose = mix(vec3(.64,.225,.38), vec3(1.16,.244,.119), eastFactor);
      vec3 gilt = mix(vec3(.96,.419,.47), vec3(1.62,.69,.074), eastFactor);
      sky = mix(sky, cobalt, weight * high * (.31 + .6*broken));
      float bank = weight * mid * (.76 + .23*broken);
      float sunward = smoothstep(.19,.39,bankPos.y + .046*eddy.x);
      float coral = smoothstep(.31,.78,.52*field + .27*streak + .36*sunward);
      sky = mix(sky, mix(violet, rose, coral), bank);
      float scud = weight * low * (.24 + .69*broken);
      sky = mix(sky, mix(violet, rose, .32 + .59*streak), scud);
      float lit = smoothstep(.48,.88,.36*load.b + .19*cut.r + .37*paint + .24*sunward);
      sky = mix(sky, gilt, sat((.77*bank + scud + .19*weight*high)*lit));
      cloudCover = max(scud, bank);
    }

    // Five Van Gogh Starry Night spirals A-E (§3.2 exact tangent-plane formulation)
    float sumMark = 0.0;
    float sumRidge = 0.0;
    float spiralAOchre = 0.0;
    float spiralDRose = 0.0;

    for (int i = 0; i < 5; i++) {
      vec3 c = uSpiralC[i];
      float dc = dot(dRay, c);
      vec4 sp = uSpiralParams[i]; // x: tanAlpha, y: cosSkip, z: turns, w: drift

      if (dc >= sp.y) {
        vec2 p = vec2(dot(dRay, uSpiralR[i]), dot(dRay, uSpiralU[i])) / max(.001,dc * sp.x);

        // Unpainting the night: stretch vortex marks horizontally into layered dawn cloud banks
        vec2 pCloud = vec2(p.x * mix(1.0, .76, dawnCloud), p.y * mix(1.0, 1.49, dawnCloud));
        float r = length(pCloud);
        float falloff = 1.0 - smoothstep(0.55, 1.06, r);

        if (falloff > 0.001) {
          float effTurns = sp.z * mix(1.0, .53, dawnCloud);
          float phi = TAU * effTurns * pow(max(0.0, 1.0 - r), 1.65) + sp.w * tEff;
          vec2 q = rotCCW(phi, pCloud);
          float footprint = pixel / max(.001, dc * sp.x);
          float lod = log2(max(1., footprint*1024.));
          vec2 curl = textureLod(uCurlTex, .68*q + vec2(.004*tEff,0.), lod + 1.).bg;
          q += .033 * (2.*curl-1.) * vec2(1.,-1.);

          float nR = textureLod(uCurlTex, 1.36 * q, lod + .46).r;
          float phase = 33.0 * q.y + 2.84 * nR + .41*sin(8.*q.x) - 0.09 * tEff;
          float wave = sat(.5 + .5*cos(phase));
          float band = wave * wave;

          vec4 brSample = textureLod(uBrushTex, vec2(.76*q.x, 2.8*q.y), lod + .96);
          float paint = brSample.r;
          float ridge = brSample.b;

          float mark = falloff * (.16 + .73*band) * (.53 + .74*paint) * quietScale;
          sumMark += mark;
          sumRidge += mark * (0.45 * band + 0.55 * ridge);

          // Pale ochre strand occupies ONLY the outer 8% of spiral A (§3.2)
          if (i == 0) {
            float outer8 = smoothstep(0.86, 0.94, r) * (1.0 - smoothstep(0.96, 1.05, r));
            spiralAOchre += outer8 * (0.35 + 0.65 * band) * (0.6 + 0.4 * paint) * quietScale;
          }

          // Spiral D (behind the smoke) transforms into a luminous rose cloud at dawn (§3.2)
          if (i == 3) {
            spiralDRose += mark;
          }
        }
      }
    }

    float cov = min(sumMark, .86);
    float ridgeRatio = clamp(sumRidge / max(sumMark, 0.001), 0.0, 1.0);
    float contrastScale = 1. - dawnCloud * max(.85*drumWindow,1.-smoothstep(.07,.22,sunAngle));

    // Night swirl pigment: Prussian -> cobalt -> #71A5CB ridges
    vec3 swirlNight = mix(uColPrussian, uColCobalt, smoothstep(0.08, 0.58, cov));
    swirlNight = mix(swirlNight, uColRidgeBlue, smoothstep(0.32, 0.92, ridgeRatio) * 0.76);

    vec3 cloudLip = mix(vec3(.94,.355,.41), vec3(1.44,.59,.105), eastFactor);
    cloudLip = mix(cloudLip, vec3(.22,.39,.92), smoothstep(.35,.63,h));
    vec3 swirlDawn = mix(vec3(.064,.044,.24), vec3(.74,.184,.225), sat(spiralDRose * 1.4));
    swirlDawn = mix(swirlDawn, cloudLip, smoothstep(.21,.71,ridgeRatio));

    vec3 swirlCol = mix(swirlNight, swirlDawn, dawnCloud);
    sky = mix(sky, swirlCol, cov * contrastScale);

    // Subtle pale ochre strand on the outer 8% of Spiral A (fades softly at dawn)
    float ochreAmt = clamp(spiralAOchre, 0.0, 1.0) * (1.0 - 0.65 * dawnCloud);
    sky = mix(sky, uColPaleOchre, ochreAmt * 0.34);

    // Seven deliberate hero stars (§3.2) — extinguish via smoothstep(0.18, 0.68, d)
    float heroVis = 1.0 - smoothstep(0.18, 0.68, effDawn);
    if (heroVis > 0.002) {
      for (int i = 0; i < 7; i++) {
        vec3 sc = uStarC[i];
        vec4 st = uStarParams[i]; // x: coreRad, y: pulsePeriod, z: pulsePhase, w: cosSkip
        float dc = dot(dRay, sc);
        if (dc >= st.w) {
          float u = length(dRay - sc) / max(.0001,st.x);
          if (u < 12.2) {
            vec2 sp = vec2(dot(dRay, uStarR[i]), dot(dRay, uStarU[i]));
            float theta = abs(sp.x) < 1e-7 ? sign(sp.y)*1.57079633 : atan(sp.y,sp.x);

            // Pulse halo ±3% over 7-13s; cores remain fixed (§3.2)
            float pulse = uReducedMotion > 0.5 ? 1.0 : (1.0 + 0.03 * sin(TAU * uTime / max(.01,st.y) + st.z));

            // Bone-yellow core <= 1 at 4.5x
            float aaCore = max(.14, .75*pixel/max(.0001,st.x));
            float coreMask = 1.0 - smoothstep(1.0 - aaCore, 1.0 + aaCore, u);
            vec3 coreLight = uColBoneCore * (4.5 * coreMask);

            // Cadmium haze: 1.1 * exp(-0.58 * u)
            vec3 hazeLight = uColCadmium * (1.1 * exp(-0.58 * u) * pulse);

            // Ochre broken rings to u = 11 with 3 swept brush gaps
            float starLod = log2(max(1., aaCore*64.));
            float nRing = textureLod(uCurlTex, vec2(theta / TAU * 2.0 + 0.37 * float(i), u * 0.09), starLod).r;
            float ringWave = square(sat(.5 + .5*cos(5.4*u + 2.*nRing)));
            float ringRadial = exp(-0.16 * u) * smoothstep(0.85, 1.6, u) * (1.0 - smoothstep(9.6, 11.4, u));
            float gaps = smoothstep(-0.22, 0.34, cos(3.0 * theta + st.z + 0.28 * u));
            float ringBrush = .62 + .38*textureLod(uBrushTex,vec2(theta * 4./TAU,u * .15),starLod+1.).g;
            vec3 ringLight = uColOchre * (0.34 * ringRadial * ringWave * gaps * ringBrush * pulse);

            sky += (coreLight + hazeLight + ringLight) * heroVis * (1. - cloudCover);
          }
        }
      }
    }

    // Crisp Crescent Moon at D(+24°, 22°), radius 2.65°, dissolves via smoothstep(0.32, 0.77, d) (§3.2)
    float moonVis = (1.0 - smoothstep(0.32, 0.77, effDawn)) * (uIsHub > 0.5 ? 0.55 : 1.0);
    sky = paintMoon(sky, dRay, pixel, moonVis);

    // Rising Morning Watch Sun disc at uSunDir (§3.2): radius 1.9°, #FFF1C5 x 6, glow 2.2 * exp(-angle / 0.11)
    if (effDawn > 0.25) {
      float sunPresence = smoothstep(0.32, 0.92, effDawn);
      float aboveHorizon = smoothstep(-0.014, 0.016, dRay.y);
      float sunRad = 0.033161255; // 1.9 degrees in radians
      float sunDisc = (1.0 - smoothstep(sunRad - sunAA, sunRad + sunAA, sunAngle)) * aboveHorizon * smoothstep(-0.035, 0.01, uSunDir.y);

      float sunGlow = exp(-sunAngle / .071) * smoothstep(-.06,.05,dRay.y);
      sky += uColDawnGold * (sunGlow * sunPresence * .85);
      sky = mix(sky, uColSunCore * 6.0, sunDisc * sunPresence * (1. - cloudCover));
    }

    // Below horizon: smooth blend into deep sea/horizon mist so no seam ever shows
    float belowMask = 1. - smoothstep(-.14,.01,dRay.y);
    vec3 lowerFill = mix(uSkyHorizon * 0.52, uColDawnRose * 0.42, effDawn);
    sky = mix(sky, lowerFill, belowMask);

    gl_FragColor = vec4(clamp(mix(sky, atmosphere, isnan(sky)), 0., 32.), 1.);
  }
`;

const PINPRICK_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aBrightness;
  attribute vec3 aTint;
  attribute float aPhase;

  uniform float uTime;
  uniform float uDawn;
  uniform float uIsHub;
  uniform float uReducedMotion;
  uniform float uViewportHeight;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float effDawn = uIsHub > 0.5 ? 0.0 : clamp(uDawn, 0.0, 1.0);
    // Erase pinpricks via smoothstep(0.04, 0.50, d) (§3.2)
    float vis = 1.0 - smoothstep(0.04, 0.50, effDawn);

    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;

    // 0.6-1.6 px radius at 1800 px render height -> diameter 1.2-3.2 px (§3.2)
    float scaleH = clamp(uViewportHeight / 1800.0, 0.65, 1.65);
    gl_PointSize = max(1.0, aSize * 2.0 * scaleH);

    float twinkle = uReducedMotion > 0.5
      ? 1.0
      : (0.94 + 0.06 * sin(uTime * 1.15 + aPhase));

    // Stay strictly below bloom threshold (no bloom on dim pinpricks)
    vColor = aTint * (aBrightness * twinkle);
    vAlpha = vis;
  }
`;

const PINPRICK_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.) discard;
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float edge = 1.0 - smoothstep(.1024, 1., r2);
    gl_FragColor = vec4(clamp(vColor, 0., 1.), edge * clamp(vAlpha, 0., 1.));
  }
`;

export class SkyDomeSystem implements WorldSubsystem {
  public readonly group: THREE.Group;

  private readonly domeMesh: THREE.Mesh;
  private readonly domeGeo: THREE.SphereGeometry;
  private readonly domeMat: THREE.ShaderMaterial;

  private readonly starPoints: THREE.Points;
  private readonly starGeo: THREE.BufferGeometry;
  private readonly starMat: THREE.ShaderMaterial;

  private isHub: boolean;

  constructor(textures: PaintTextures, isHub = false) {
    this.isHub = isHub;
    this.group = new THREE.Group();
    this.group.name = 'SkyDomeSystem';

    // Precompute tangent bases for all 5 spirals A-E
    const spiralC: THREE.Vector3[] = [];
    const spiralR: THREE.Vector3[] = [];
    const spiralU: THREE.Vector3[] = [];
    const spiralParams: THREE.Vector4[] = [];

    for (const s of SPIRAL_SPECS) {
      const basis = buildTangentBasis(dirFromHeadingElev(s.headingDeg, s.elevDeg));
      const alphaRad = s.alphaDeg * DEG2RAD;
      spiralC.push(basis.c);
      spiralR.push(basis.r);
      spiralU.push(basis.u);
      spiralParams.push(
        new THREE.Vector4(Math.tan(alphaRad), Math.cos(1.43 * alphaRad), s.turns, s.drift)
      );
    }

    // Precompute tangent bases & pulse periods (7-13s) for all 7 hero stars
    const starRng = createRng(SEEDS.SKY, 20);
    const starC: THREE.Vector3[] = [];
    const starR: THREE.Vector3[] = [];
    const starU: THREE.Vector3[] = [];
    const starParams: THREE.Vector4[] = [];

    for (const st of HERO_STAR_SPECS) {
      const basis = buildTangentBasis(dirFromHeadingElev(st.headingDeg, st.elevDeg));
      const coreRad = st.coreRadiusDeg * DEG2RAD;
      const pulsePeriod = lerp(7.0, 13.0, starRng());
      const pulsePhase = starRng() * TAU;
      const cosSkip = Math.cos(Math.min(0.45, coreRad * 12.6));
      starC.push(basis.c);
      starR.push(basis.r);
      starU.push(basis.u);
      starParams.push(new THREE.Vector4(coreRad, pulsePeriod, pulsePhase, cosSkip));
    }

    // Crescent Moon basis at D(+24°, 22°), radius 2.65°
    const moonBasis = buildTangentBasis(dirFromHeadingElev(24, 22));
    const moonTanRad = Math.tan(2.65 * DEG2RAD);

    this.domeGeo = new THREE.SphereGeometry(520, 64, 40);
    this.domeMat = new THREE.ShaderMaterial({
      name: 'SkyDomeMaterial',
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      fog: false,
      uniforms: {
        uCurlTex: { value: textures.curlData },
        uBrushTex: { value: textures.brushRelief },
        uTime: { value: 0 },
        uDawn: { value: 0 },
        uIsHub: { value: isHub ? 1 : 0 },
        uReducedMotion: { value: 0 },
        uSkyZenith: { value: hexToLinearColor(isHub ? '#060D25' : '#081538') },
        uSkyHorizon: { value: hexToLinearColor(isHub ? '#203B68' : '#315785') },
        uSunDir: { value: dirFromHeadingElev(-12, -5) },

        uSpiralC: { value: spiralC },
        uSpiralR: { value: spiralR },
        uSpiralU: { value: spiralU },
        uSpiralParams: { value: spiralParams },

        uStarC: { value: starC },
        uStarR: { value: starR },
        uStarU: { value: starU },
        uStarParams: { value: starParams },

        uMoonC: { value: moonBasis.c },
        uMoonR: { value: moonBasis.r },
        uMoonU: { value: moonBasis.u },
        uMoonTanRad: { value: moonTanRad },

        uColPrussian: { value: hexToLinearColor('#0B2951') },
        uColCobalt: { value: hexToLinearColor('#2854A5') },
        uColRidgeBlue: { value: hexToLinearColor('#71A5CB') },
        uColOchre: { value: hexToLinearColor('#C98C36') },
        uColPaleOchre: { value: hexToLinearColor('#E5C787') },
        uColCadmium: { value: hexToLinearColor('#FFCF43') },
        uColBoneCore: { value: hexToLinearColor('#FFF0C2') },
        uColCrescentCore: { value: hexToLinearColor('#FFF0B0') },
        uColDawnRose: { value: hexToLinearColor('#D47775') },
        uColDawnGold: { value: hexToLinearColor('#FFBD63') },
        uColDawnApricot: { value: hexToLinearColor('#F2C29B') },
        uColSunCore: { value: hexToLinearColor('#FFF1C5') },
      },
    });

    this.domeMesh = new THREE.Mesh(this.domeGeo, this.domeMat);
    this.domeMesh.name = 'SkyDomeMesh';
    // Render LAST among opaques so Early-Z skips every sky pixel occluded by terrain/sea/actors.
    this.domeMesh.renderOrder = 100;
    this.domeMesh.frustumCulled = false;
    this.group.add(this.domeMesh);

    // 1,200 dim star pinpricks above 4° elevation on a 500m sphere (§3.2)
    const pinCount = 1200;
    const pinRng = createRng(SEEDS.SKY, 101);
    const positions = new Float32Array(pinCount * 3);
    const sizes = new Float32Array(pinCount);
    const brightness = new Float32Array(pinCount);
    const tints = new Float32Array(pinCount * 3);
    const phases = new Float32Array(pinCount);

    const tintPalette = [
      hexToLinearColor('#E8D5AC'), // bone
      hexToLinearColor('#BFD8FF'), // pale starlight blue
      hexToLinearColor('#F5DA9A'), // soft ochre star
      hexToLinearColor('#D5E6FA'), // silver-blue
    ];

    const minY = Math.sin(4 * DEG2RAD);
    const starRadius = 500;

    for (let i = 0; i < pinCount; i++) {
      const y = lerp(minY, 1.0, pinRng());
      const horiz = Math.sqrt(Math.max(0, 1 - y * y));
      const phi = pinRng() * TAU;
      positions[i * 3] = Math.cos(phi) * horiz * starRadius;
      positions[i * 3 + 1] = y * starRadius;
      positions[i * 3 + 2] = Math.sin(phi) * horiz * starRadius;

      // Radius 0.6-1.6 px at 1800 px height
      sizes[i] = lerp(0.6, 1.6, Math.pow(pinRng(), 1.6));
      // Dim linear brightness strictly below bloom threshold (1.05+)
      brightness[i] = lerp(0.28, 0.78, Math.pow(pinRng(), 1.4));

      const col = tintPalette[Math.floor(pinRng() * tintPalette.length)];
      tints[i * 3] = col.r;
      tints[i * 3 + 1] = col.g;
      tints[i * 3 + 2] = col.b;
      phases[i] = pinRng() * TAU;
    }

    this.starGeo = new THREE.BufferGeometry();
    this.starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.starGeo.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));
    this.starGeo.setAttribute('aTint', new THREE.BufferAttribute(tints, 3));
    this.starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.starMat = new THREE.ShaderMaterial({
      name: 'SkyPinpricksMaterial',
      vertexShader: PINPRICK_VERTEX_SHADER,
      fragmentShader: PINPRICK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uDawn: { value: 0 },
        uIsHub: { value: isHub ? 1 : 0 },
        uReducedMotion: { value: 0 },
        uViewportHeight: { value: 1080 },
      },
    });

    this.starPoints = new THREE.Points(this.starGeo, this.starMat);
    this.starPoints.name = 'SkyPinpricks';
    this.starPoints.renderOrder = -99;
    this.starPoints.frustumCulled = false;
    this.starPoints.rotation.y = isHub ? -16 * DEG2RAD : 0;
    this.group.add(this.starPoints);
  }

  public setHubMode(isHub: boolean): void {
    this.isHub = isHub;
    this.domeMat.uniforms['uIsHub'].value = isHub ? 1 : 0;
    this.starMat.uniforms['uIsHub'].value = isHub ? 1 : 0;
    this.starPoints.rotation.y = isHub ? -16 * DEG2RAD : 0;
  }

  public update(state: SimulationState, camera: THREE.PerspectiveCamera): void {
    // Follow camera translation ONLY (never rotation) (§3.2)
    this.group.position.copy(camera.position);

    const effectiveHub = this.isHub || state.phase === 'hub';
    const dU = this.domeMat.uniforms;
    dU['uTime'].value = state.t;
    dU['uDawn'].value = state.dawn;
    dU['uIsHub'].value = effectiveHub ? 1 : 0;
    dU['uReducedMotion'].value = state.reducedMotion ? 1 : 0;
    (dU['uSkyZenith'].value as THREE.Color).copy(state.photometrics.skyZenith);
    (dU['uSkyHorizon'].value as THREE.Color).copy(state.photometrics.skyHorizon);
    (dU['uSunDir'].value as THREE.Vector3).copy(state.sunDir);

    const sU = this.starMat.uniforms;
    this.starPoints.visible = effectiveHub || state.dawn < .5;
    sU['uTime'].value = state.t;
    sU['uDawn'].value = state.dawn;
    sU['uIsHub'].value = effectiveHub ? 1 : 0;
    sU['uReducedMotion'].value = state.reducedMotion ? 1 : 0;
    const vh =
      typeof window !== 'undefined'
        ? window.innerHeight * Math.min(window.devicePixelRatio || 1, 2)
        : 1080;
    sU['uViewportHeight'].value = vh;
    this.starPoints.rotation.y = effectiveHub ? -16 * DEG2RAD : 0;
  }

  public dispose(): void {
    this.domeGeo.dispose();
    this.domeMat.dispose();
    this.starGeo.dispose();
    this.starMat.dispose();
  }
}
