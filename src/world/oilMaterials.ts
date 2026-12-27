import * as THREE from 'three';

export interface OilMaterialUniforms {
  oilMap: { value: THREE.Texture };
  oilScale: { value: THREE.Vector2 };
  oilAmount: { value: number };
  oilHeight: { value: number };
  oilShadowTint: { value: THREE.Color };
  oilLitTint: { value: THREE.Color };
  oilOutlineStrength: { value: number };
}

export interface OilMaterialOptions {
  repeats?: THREE.Vector2;
  /** 0..1 intensity of broken-color Van Gogh impasto paint treatment */
  amount?: number;
  /** Relief height in metres for surface-gradient impasto ridge normals */
  heightM?: number;
  /** Linear cool shadow tint (default Prussian cobalt) */
  shadowTint?: THREE.Color;
  /** Linear warm lit highlight tint (default cadmium gold/ochre) */
  litTint?: THREE.Color;
  /** 0..1 subtle painted Prussian-umber grazing contour stroke */
  outlineStrength?: number;
}

/**
 * Transforms any MeshStandardMaterial into a broken-color Van Gogh oil-paint surface
 * verified against Three.js r188 shader chunks (docs/tech-art-research-v2.md §1).
 * Preserves shadow maps, fog, normal maps, roughness, emissives, and instancing.
 */
export function applyOilMaterial(
  m: THREE.MeshStandardMaterial,
  brushRelief: THREE.Texture,
  options: OilMaterialOptions = {}
): OilMaterialUniforms {
  const {
    repeats = new THREE.Vector2(3, 6),
    amount = 0.82,
    heightM = 0.0014,
    shadowTint = new THREE.Color(0.32, 0.58, 1.38),
    litTint = new THREE.Color(1.48, 1.08, 0.48),
    outlineStrength = 0.24,
  } = options;

  const u: OilMaterialUniforms = {
    oilMap: { value: brushRelief },
    oilScale: { value: repeats.clone() },
    oilAmount: { value: amount },
    oilHeight: { value: heightM },
    oilShadowTint: { value: shadowTint.clone() },
    oilLitTint: { value: litTint.clone() },
    oilOutlineStrength: { value: outlineStrength },
  };

  const prevCompile = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey ? m.customProgramCacheKey() : '';

  const patch = (src: string, marker: string, replacement: string): string => {
    if (!src.includes(marker)) {
      throw new Error(`Missing Three.js r188 oil shader anchor: ${marker}`);
    }
    return src.replace(marker, replacement);
  };

  m.customProgramCacheKey = () => `${prevKey}|living-oil-uv-v2`;
  m.onBeforeCompile = function (shader, renderer) {
    prevCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, u);

    shader.vertexShader =
      'varying vec2 vOilUV;\n' +
      patch(
        shader.vertexShader,
        '#include <uv_vertex>',
        '#include <uv_vertex>\n  vOilUV = uv;'
      );

    shader.fragmentShader =
      /* glsl */ `
      varying vec2 vOilUV;
      uniform sampler2D oilMap;
      uniform vec2 oilScale;
      uniform float oilAmount;
      uniform float oilHeight;
      uniform vec3 oilShadowTint;
      uniform vec3 oilLitTint;
      uniform float oilOutlineStrength;
      ` + shader.fragmentShader;

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <map_fragment>',
      /* glsl */ `
      #include <map_fragment>
      vec2 oilQ = vOilUV * oilScale;
      vec4 oilBig = texture2D(oilMap, oilQ);
      vec4 oilSmall = texture2D(oilMap, mat2(0.96, 0.28, -0.28, 0.96) * oilQ * 2.31 + 0.37);
      vec4 oilDab = mix(oilBig, oilSmall, 0.36);
      float oilAmt = clamp(oilAmount, 0.0, 1.0);
      float oilH = oilHeight * oilAmt * oilDab.r;
      vec3 oilDx = dFdx(-vViewPosition);
      vec3 oilDy = dFdy(-vViewPosition);
      vec2 oilDh = vec2(dFdx(oilH), dFdy(oilH));
      // Subtle broken-pigment dab variation directly in base color
      diffuseColor.rgb *= (1.0 + oilAmt * oilDab.a * (0.14 * (oilDab.r - 0.5) + 0.07 * (oilDab.g - 0.5)));
      `
    );

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <normal_fragment_maps>',
      /* glsl */ `
      #include <normal_fragment_maps>
      vec3 oilR1 = cross(oilDy, normal);
      vec3 oilR2 = cross(normal, oilDx);
      float oilDet = dot(oilDx, oilR1);
      vec3 oilGrad = (oilR1 * oilDh.x + oilR2 * oilDh.y) * sign(oilDet) / max(abs(oilDet), 1e-10);
      normal = normalize(normal - oilGrad / max(1.0, length(oilGrad) / 0.28));
      roughnessFactor = clamp(roughnessFactor - 0.16 * oilAmt * oilDab.b, 0.22, 1.0);
      `
    );

    shader.fragmentShader = patch(
      shader.fragmentShader,
      '#include <opaque_fragment>',
      /* glsl */ `
      const vec3 oilLumaW = vec3(0.2126, 0.7152, 0.0722);
      float oilL = max(dot(totalDiffuse, oilLumaW), 0.0);
      float oilV = oilL / (0.35 + oilL);
      float oilMark = clamp(0.70 * oilDab.r + 0.30 * oilDab.g, 0.0, 1.0);
      float oilX = clamp(oilV + 0.11 * (oilMark - 0.45), 0.0, 1.0) * 6.0;
      float oilBand = (floor(oilX) + smoothstep(0.28, 0.72, fract(oilX))) / 6.0;
      float oilLit = smoothstep(0.12, 0.68, oilBand);
      vec3 oilTint = mix(oilShadowTint, oilLitTint, oilLit);
      float oilCov = oilAmt * (0.35 + 0.65 * oilDab.a);
      float oilGain = clamp(1.0 + 0.82 * (oilBand - oilV) + 0.30 * (oilMark - 0.45), 0.74, 1.28);
      vec3 oilPaint = totalDiffuse * oilGain * mix(vec3(1.0), oilTint, 0.26 + 0.44 * oilMark);
      vec3 oilEye = vViewPosition * inversesqrt(max(dot(vViewPosition, vViewPosition), 1e-10));
      float oilNdotV = clamp(dot(normal, oilEye), 0.0, 1.0);
      float oilEdge = pow(1.0 - oilNdotV, 3.4);
      // Warm impasto grazing rim on lit surfaces + subtle dark painted contour on silhouette edges
      vec3 oilRim = oilTint * min(oilL, 0.85) * oilEdge * oilDab.b * 0.36;
      float oilContour = smoothstep(0.55, 0.92, 1.0 - oilNdotV) * oilOutlineStrength * oilAmt;
      vec3 oilFinal = mix(oilPaint + oilRim, oilPaint * vec3(0.22, 0.28, 0.44), oilContour * (1.0 - oilLit * 0.55));
      outgoingLight += oilCov * (oilFinal - totalDiffuse);
      #include <opaque_fragment>
      `
    );
  };

  m.needsUpdate = true;
  return u;
}

/**
 * Convenience preset factory for crisp, expressive Van Gogh oil-paint surfaces.
 */
export const OIL_PRESETS = {
  robe: { repeats: new THREE.Vector2(2.6, 4.4), amount: 0.88, heightM: 0.0016, outlineStrength: 0.28 },
  skin: { repeats: new THREE.Vector2(3.2, 3.2), amount: 0.36, heightM: 0.00032, outlineStrength: 0.16 },
  wood: { repeats: new THREE.Vector2(1.8, 5.5), amount: 0.82, heightM: 0.0018, outlineStrength: 0.22 },
  clay: { repeats: new THREE.Vector2(2.4, 2.4), amount: 0.76, heightM: 0.00085, outlineStrength: 0.18 },
  stone: { repeats: new THREE.Vector2(1.4, 2.2), amount: 0.90, heightM: 0.0038, outlineStrength: 0.24 },
  coral: { repeats: new THREE.Vector2(2.8, 2.8), amount: 0.84, heightM: 0.0022, outlineStrength: 0.22 },
  horse: { repeats: new THREE.Vector2(2.2, 3.6), amount: 0.78, heightM: 0.0012, outlineStrength: 0.26 },
  bronze: { repeats: new THREE.Vector2(2.0, 2.0), amount: 0.55, heightM: 0.0008, outlineStrength: 0.18 },
} as const;
