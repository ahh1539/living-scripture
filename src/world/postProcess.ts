import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { SimulationState } from '../core/worldContract.ts';
import type { PillarOfFireSystem } from '../actors/pillarOfFire.ts';
import { LivingOilPass } from './LivingOilPass.ts';

/**
 * Composites PillarOfFire's raymarched volumes & sparks directly onto the resolved
 * world HDR color buffer while sampling the resolved world depth texture with ZERO
 * depth-copy blit and ZERO framebuffer feedback loop: temporarily detaches the FBO's
 * DEPTH_ATTACHMENT while drawing color-only (depthTest=false), then re-attaches it.
 */
class PillarVolumetricPass extends Pass {
  public pillar: PillarOfFireSystem | null = null;
  public camera: THREE.PerspectiveCamera | null = null;

  constructor() {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.enabled = false;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    if (!this.pillar || !this.camera) return;
    if (!this.pillar.hasVisibleVolumes(this.camera)) return;

    const target = this.renderToScreen ? null : readBuffer;
    const depthTex = readBuffer.depthTexture ?? null;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const oldAutoClear = renderer.autoClear;
    let detachedDepth: WebGLTexture | null = null;

    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(target);
      if (target && depthTex) {
        const objType = gl.getFramebufferAttachmentParameter(
          gl.FRAMEBUFFER,
          gl.DEPTH_ATTACHMENT,
          gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE
        );
        if (objType === gl.TEXTURE) {
          detachedDepth = gl.getFramebufferAttachmentParameter(
            gl.FRAMEBUFFER,
            gl.DEPTH_ATTACHMENT,
            gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME
          ) as WebGLTexture | null;
          if (detachedDepth) {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
          }
        }
      }
      this.pillar.bindSceneDepth(detachedDepth ? depthTex : null, this.camera);
      renderer.render(this.pillar.volumeScene, this.camera);
    } finally {
      if (detachedDepth) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, detachedDepth, 0);
      }
      this.pillar.bindSceneDepth(null, this.camera);
      renderer.autoClear = oldAutoClear;
    }
  }
}

/**
 * Renders an optional camera-local foreground scene (such as the held clay oil lamp)
 * cleanly onto the current HDR readBuffer after clearing depth only, so the lamp has
 * zero world fog, never clips into geometry, and still receives bloom & grade (§5.2, §8.1).
 */
class ForegroundOverlayPass extends Pass {
  public scene: THREE.Scene | null = null;
  public camera: THREE.PerspectiveCamera | null = null;

  constructor() {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.enabled = false;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    if (!this.scene || !this.camera) return;

    const oldAutoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
      renderer.clearDepth();
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.autoClear = oldAutoClear;
    }
  }
}

/** Linear split grade. Let the key pigments and the hottest cores keep their own hue. */
const VAN_GOGH_GRADE_SHADER = {
  name: 'VanGoghGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uDawn: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uDawn;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 rgb = clamp(mix(texel.rgb, vec3(0.), isnan(texel.rgb)), 0., 256.);

      float Y = dot(rgb, vec3(0.2126, 0.7152, 0.0722));

      float shadowWeight = 1.0 - smoothstep(0.045, 0.29, Y);
      float highlightWeight = smoothstep(0.28, 0.95, Y) * (1. - smoothstep(1.2, 3., Y));
      rgb *= mix(vec3(1.), vec3(.96, 1.01, 1.095), shadowWeight);
      rgb *= mix(vec3(1.), vec3(1.062, 1.013, .925), highlightWeight);
      rgb = max(vec3(0.), mix(vec3(Y), rgb, 1. + .045 * smoothstep(.035,.23,Y)));
      float r = length(2.0 * vUv - 1.0) * 0.70710678;
      float vigStrength = mix(0.088, 0.042, clamp(uDawn, 0.0, 1.0));
      float vig = 1.0 - vigStrength * smoothstep(0.52, 1.0, r);
      rgb *= vig;

      gl_FragColor = vec4(rgb, texel.a);
    }
  `,
};

function supportsHalfFloatRenderTarget(renderer: THREE.WebGLRenderer): boolean {
  if (!renderer.capabilities.isWebGL2) return false;
  return (
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float')
  );
}

/** World + depth → volumetric pillar → oil → lamp → grade → HDR bloom → ACES/sRGB. */
export class PainterlyPostProcessor {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly worldRenderPass: RenderPass;
  private readonly volumetricPass: PillarVolumetricPass;
  public readonly livingOilPass: LivingOilPass;
  private readonly overlayPass: ForegroundOverlayPass;
  private readonly gradePass: ShaderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly hdrSupported: boolean;
  private width: number;
  private height: number;
  private pixelRatio: number;
  private physWidth: number;
  private physHeight: number;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) {
    this.renderer = renderer;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const size = renderer.getSize(new THREE.Vector2());
    this.width = Math.max(1, Math.round(size.x || window.innerWidth || 1280));
    this.height = Math.max(1, Math.round(size.y || window.innerHeight || 720));
    this.pixelRatio = renderer.getPixelRatio() || 1;

    this.hdrSupported = supportsHalfFloatRenderTarget(renderer);
    const physW = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const physH = Math.max(1, Math.floor(this.height * this.pixelRatio));
    this.physWidth = physW;
    this.physHeight = physH;
    const depth = new THREE.DepthTexture(physW, physH, THREE.UnsignedIntType);
    depth.minFilter = depth.magFilter = THREE.NearestFilter;

    const rtOptions: THREE.RenderTargetOptions = {
      type: this.hdrSupported ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: 0,
      depthTexture: depth,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };

    const baseTarget = new THREE.WebGLRenderTarget(physW, physH, rtOptions);
    baseTarget.texture.name = 'PainterlyPostProcessor.hdrRT';

    this.composer = new EffectComposer(renderer, baseTarget);
    // The supplied target already has physical dimensions. Both composer
    // buffers own distinct depth textures, including after swaps and resize.
    this.composer.setPixelRatio(1);

    this.worldRenderPass = new RenderPass(scene, camera);
    this.volumetricPass = new PillarVolumetricPass();
    this.livingOilPass = new LivingOilPass(camera, 2);
    this.setOilEnabled(true);
    this.overlayPass = new ForegroundOverlayPass();
    this.gradePass = new ShaderPass(VAN_GOGH_GRADE_SHADER);
    this.gradePass.material.depthTest = this.gradePass.material.depthWrite = false;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(physW, physH),
      0.52,
      0.32,
      1.55
    );
    this.bloomPass.enabled = this.hdrSupported;
    this.outputPass = new OutputPass();

    this.composer.addPass(this.worldRenderPass);
    this.composer.addPass(this.volumetricPass);
    this.composer.addPass(this.livingOilPass);
    this.composer.addPass(this.overlayPass);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
  }

  public setScene(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.worldRenderPass.scene = scene;
    this.worldRenderPass.camera = camera;
    this.livingOilPass.camera = camera;
  }

  public setVolumetricPillar(
    pillar: PillarOfFireSystem | null,
    camera: THREE.PerspectiveCamera | null
  ): void {
    this.volumetricPass.pillar = pillar;
    this.volumetricPass.camera = camera;
    this.volumetricPass.enabled = pillar !== null && camera !== null;
  }

  public setOilEnabled(enabled: boolean): void {
    this.livingOilPass.enabled = this.hdrSupported && enabled;
  }

  public setOilScale(scale: number): void {
    this.livingOilPass.setScale(scale);
  }

  public setForegroundOverlay(
    scene: THREE.Scene | null,
    camera: THREE.PerspectiveCamera | null
  ): void {
    this.overlayPass.scene = scene;
    this.overlayPass.camera = camera;
    this.overlayPass.enabled = scene !== null && camera !== null;
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.pixelRatio = pixelRatio > 0 ? pixelRatio : 1;

    const nextPhysW = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const nextPhysH = Math.max(1, Math.floor(this.height * this.pixelRatio));
    if (nextPhysW === this.physWidth && nextPhysH === this.physHeight) return;
    this.physWidth = nextPhysW;
    this.physHeight = nextPhysH;

    this.composer.setSize(nextPhysW, nextPhysH);
  }

  public render(state: SimulationState): void {
    const p = state.photometrics;

    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = p.exposure;

    const hub = state.phase === 'hub';
    this.livingOilPass.keyWorld.copy(p.keyDir);
    this.livingOilPass.u.radiusPx.value = hub ? 3.8 : 6.0;
    this.livingOilPass.u.strength.value = hub ? 0.62 : 0.92;
    this.gradePass.uniforms['uDawn'].value = state.dawn;

    this.bloomPass.threshold = p.bloomThreshold + (hub ? .24 : .46);
    this.bloomPass.strength = p.bloomStrength * .43;
    this.bloomPass.radius = p.bloomRadius * .82;

    this.composer.render(state.dt);
  }

  public dispose(): void {
    this.worldRenderPass.dispose();
    this.volumetricPass.dispose();
    this.livingOilPass.dispose();
    this.overlayPass.dispose();
    this.gradePass.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
