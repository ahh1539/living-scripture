import * as THREE from 'three';
import { clamp, hexToLinearColor, lerp, smoothstep } from './core/math.ts';
import {
  createInitialSimulationState,
  bed, EYE_HEIGHT, wallHeight,
  ground, PURSUIT, rimX,
  type SimulationState,
} from './core/worldContract.ts';
import { StoryDirector, type JumpBeat } from './core/director.ts';
import type { WorldSubsystem } from './core/types.ts';

import { createPaintTextures } from './world/textures.ts';
import { SkyDomeSystem } from './world/skyDome.ts';
import { RuachWindSystem } from './world/ruachWind.ts';
import { TerrainSystem } from './world/terrain.ts';
import { FoliageSystem } from './world/foliage.ts';
import { ReedsSystem } from './world/reeds.ts';
import { PainterlyPostProcessor } from './world/postProcess.ts';

import { SeaWallsSystem } from './sea/seaWalls.ts';
import { WildlifeSystem } from './sea/wildlife.ts';
import { SeaEffectsSystem } from './sea/seaEffects.ts';

import { PillarOfFireSystem } from './actors/pillarOfFire.ts';
import { MosesSystem } from './actors/moses.ts';
import { ProcessionSystem } from './actors/procession.ts';
import { EgyptChariotsSystem } from './actors/egyptChariots.ts';
import { MiriamSongSystem } from './actors/miriamSong.ts';
import { HeldLampSystem } from './actors/heldLamp.ts';

import { ObservatoryHubSystem, type HubChapterIndex } from './hub/observatoryHub.ts';
import { PlayerController } from './controls/playerController.ts';
import { SpatialSoundscape } from './audio/soundscape.ts';
import { MinimalUI, type BeatJumpTarget } from './ui/minimalUI.ts';

declare global {
  interface Window {
    __LIVING_SCRIPTURE__?: {
      enterChapter: () => void;
      returnToHub: () => void;
      focusHubChapter: (index: HubChapterIndex) => void;
      jumpBeat: (beat: JumpBeat) => void;
      setPlate: (
        plateId: string,
        overrides?: Record<string, number | boolean>
      ) => void;
      setPaused: (paused: boolean) => void;
      setCaptions: (enabled: boolean) => void;
      getStats: () => {
        phase: string;
        act: number;
        t: number;
        dawn: number;
        wind: number;
        calls: number;
        triangles: number;
        pixelRatio: number;
        width: number;
        height: number;
        cssWidth: number;
        cssHeight: number;
        playerPos: [number, number, number];
        lastRowS: number;
        leadAxleS: number;
      };
    };
  }
}

interface QualityTier {
  readonly name: 'ULTRA' | 'HIGH' | 'BALANCED' | 'PERFORMANCE';
  readonly oilScale: number;
  readonly sprayDensity: number;
  readonly dprScale: number;
  readonly downThresholdMs: number;
}

const QUALITY_TIERS: readonly QualityTier[] = [
  { name: 'ULTRA', oilScale: 0.55, sprayDensity: 1.0, dprScale: 1.0, downThresholdMs: 17.5 },
  { name: 'HIGH', oilScale: 0.48, sprayDensity: 0.85, dprScale: 1.0, downThresholdMs: 17.8 },
  { name: 'BALANCED', oilScale: 0.44, sprayDensity: 0.70, dprScale: 0.90, downThresholdMs: 18.2 },
  { name: 'PERFORMANCE', oilScale: 0.40, sprayDensity: 0.55, dprScale: 0.80, downThresholdMs: Infinity },
];

function computeTargetPixelRatio(cssW: number, cssH: number, dprScale = 1): number {
  const dpr = window.devicePixelRatio || 1;
  const maxByBudget = Math.sqrt(4200000 / Math.max(1, cssW * cssH));
  return Math.max(0.75, Math.min(dpr, 2, maxByBudget) * dprScale);
}

function boot(): void {
  const app = document.getElementById('app')!;
  const canvas = document.getElementById('webgl-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  if (!canvas || !uiRoot) {
    throw new Error('Missing #webgl-canvas or #ui-root');
  }

  // ── Renderer (WebGL2, ACES Filmic, sRGB, Soft Shadows) ─────────────────────
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.97;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;

  const initW = app.clientWidth || 1;
  const initH = app.clientHeight || 1;
  const initRatio = computeTargetPixelRatio(initW, initH);
  renderer.setPixelRatio(initRatio);
  renderer.setSize(initW, initH, false);

  // ── Shared Procedural Paint Atlas (generated once deterministically) ───────
  const textures = createPaintTextures();

  // ── Simulation State & Authoritative Story Director ────────────────────────
  const state: SimulationState = createInitialSimulationState();
  const director = new StoryDirector();

  // ── Chapter I World Scene & Camera (§1.1) ──────────────────────────────────
  const worldScene = new THREE.Scene();
  worldScene.name = 'ExodusChapterOneScene';
  const worldFog = new THREE.FogExp2(hexToLinearColor('#243B59'), 0.0082);
  worldScene.fog = worldFog;

  const worldCamera = new THREE.PerspectiveCamera(61, initW / initH, 0.055, 650);
  worldCamera.rotation.order = 'YXZ';

  // ── Master Lighting Rig (§2.2, §2.3) ───────────────────────────────────────
  const hemiLight = new THREE.HemisphereLight(
    hexToLinearColor('#8BAAF1'),
    hexToLinearColor('#A86848'),
    0.74
  );
  worldScene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(hexToLinearColor('#ABCFFF'), 1.36);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.left = -18;
  keyLight.shadow.camera.right = 18;
  keyLight.shadow.camera.top = 18;
  keyLight.shadow.camera.bottom = -18;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 152;
  keyLight.shadow.normalBias = 0.026;
  keyLight.shadow.bias = -0.00018;
  keyLight.shadow.radius = 2.6;
  worldScene.add(keyLight);
  worldScene.add(keyLight.target);

  // Fixed 4-slot PointLight rig (decay 2, zero point shadows, §2.2)
  const slotAHeldLamp = new THREE.PointLight(hexToLinearColor('#FFAF52'), 2.6, 4.4, 2);
  const slotBFireOrLantern = new THREE.PointLight(hexToLinearColor('#FF8B32'), 710, 62, 2);
  const slotCLantern = new THREE.PointLight(hexToLinearColor('#FFB755'), 0, 5.5, 2);
  const slotDLantern = new THREE.PointLight(hexToLinearColor('#FFB755'), 0, 5.5, 2);
  worldScene.add(slotAHeldLamp, slotBFireOrLantern, slotCLantern, slotDLantern);

  // ── World Subsystems ───────────────────────────────────────────────────────
  const skyDome = new SkyDomeSystem(textures, false);
  const terrain = new TerrainSystem(textures);
  const foliage = new FoliageSystem(textures);
  const reeds = new ReedsSystem(textures);
  const ruachWind = new RuachWindSystem(textures);
  const seaWalls = new SeaWallsSystem(textures);
  const wildlife = new WildlifeSystem(textures);
  const seaEffects = new SeaEffectsSystem(textures);
  const pillarOfFire = new PillarOfFireSystem(textures);
  const moses = new MosesSystem(textures);
  const procession = new ProcessionSystem(textures);
  const egyptChariots = new EgyptChariotsSystem(textures);
  const miriamSong = new MiriamSongSystem(textures);
  const heldLamp = new HeldLampSystem(textures);

  const subsystems: WorldSubsystem[] = [
    skyDome,
    terrain,
    foliage,
    reeds,
    ruachWind,
    seaWalls,
    wildlife,
    seaEffects,
    pillarOfFire,
    moses,
    procession,
    egyptChariots,
    miriamSong,
  ];
  for (const sys of subsystems) {
    worldScene.add(sys.group);
  }

  // Only the Pillar has a range above 40 m. Recover its foot-to-fragment
  // displacement from the view-space vector, independent of camera heading,
  // mesh deformation, instancing and the renderer's point-light ordering.
  const receivers = new Set<THREE.Material>();
  worldScene.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials: THREE.Material[] = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of materials) {
      if (receivers.has(m) || m instanceof THREE.ShaderMaterial) continue;
      receivers.add(m);
      const compile = m.onBeforeCompile;
      const key = m.customProgramCacheKey();
      m.customProgramCacheKey = () => `${key}|east-fire-v2`;
      m.onBeforeCompile = function(shader, renderer) {
        compile.call(this, shader, renderer);
        const src = shader.fragmentShader;
        const analytic = !!(shader.uniforms.uPillarFoot || shader.uniforms.fireFoot);
        const anchor = 'light.color *= getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay );';
        const lights = THREE.ShaderChunk.lights_pars_begin.replace(anchor, `${anchor}
          if (pointLight.distance > 40.0) {
            vec2 toFoot = (lVector * mat3(viewMatrix)).xz + vec2(0.0, 4.0);
            float east = toFoot.y / max(length(toFoot), 0.001);
            light.color *= ${analytic ? '0.0' : 'smoothstep(0.0, 0.24, east)'};
          }`);
        // The shared analytic washes feather slightly past the terminator.
        // Clamp that feather to the camp half-space for these receivers too.
        const gated = analytic ? src
          .replace('smoothstep(-0.18, 0.24, dot(dirXZ', 'smoothstep(0.0, 0.24, dot(dirXZ')
          .replace('smoothstep(-.18,.24,toFlame.z', 'smoothstep(0.,.24,toFlame.z') : src;
        shader.fragmentShader = gated.replace('#include <lights_pars_begin>', lights);
      };
    }
  });

  // ── Observatory Hub (3-Chapter Universe, §6) ───────────────────────────────
  const hub = new ObservatoryHubSystem(textures);
  hub.resize(initW, initH);

  // ── HDR Post-Processing Composer (§8.1) ────────────────────────────────────
  const postProcess = new PainterlyPostProcessor(renderer, hub.scene, hub.camera);
  postProcess.resize(initW, initH, initRatio);

  // ── Spatial Web Audio ──────────────────────────────────────────────────────
  const soundscape = new SpatialSoundscape();

  // ── Player Controller & Minimal Gold-Leaf UI ───────────────────────────────
  let activeSceneMode: 'hub' | 'world' = 'hub';
  let worldWarmed = false;
  let hubTime = 0;
  let qaFrozen = false;

  // ── 4-Tier Hysteresis Adaptive Quality Governor ────────────────────────────
  // Locked strictly to ULTRA during qaFrozen / setPlate / paused / hub so visual QA
  // and static plates always render at full quality; smoothly protects 60fps in live play.
  let qualityTierIndex = 0;
  let emaFrameMs = 14.0;
  let highFrameStreak = 0;
  let lowFrameStreak = 0;
  let tierCooldown = 90;

  const applyQualityTier = (nextIndex: number): void => {
    const clamped = clamp(Math.round(nextIndex), 0, QUALITY_TIERS.length - 1);
    if (clamped === qualityTierIndex) return;
    const prevDprScale = QUALITY_TIERS[qualityTierIndex].dprScale;
    qualityTierIndex = clamped;
    const tier = QUALITY_TIERS[qualityTierIndex];
    postProcess.setOilScale(tier.oilScale);
    seaEffects.setDensityScale(tier.sprayDensity);
    if (tier.dprScale !== prevDprScale) {
      handleResize();
    }
  };

  const lockQualityUltra = (): void => {
    highFrameStreak = 0;
    lowFrameStreak = 0;
    tierCooldown = 90;
    emaFrameMs = 14.0;
    applyQualityTier(0);
  };

  const stepQualityGovernor = (rawFrameMs: number): void => {
    if (rawFrameMs <= 0 || rawFrameMs > 100) return;
    emaFrameMs = emaFrameMs * 0.92 + rawFrameMs * 0.08;
    if (tierCooldown > 0) {
      tierCooldown--;
      return;
    }
    const tier = QUALITY_TIERS[qualityTierIndex];
    if (qualityTierIndex < QUALITY_TIERS.length - 1 && emaFrameMs > tier.downThresholdMs) {
      highFrameStreak++;
      lowFrameStreak = 0;
      if (highFrameStreak >= 45) {
        highFrameStreak = 0;
        tierCooldown = 90;
        applyQualityTier(qualityTierIndex + 1);
      }
    } else if (qualityTierIndex > 0 && emaFrameMs < 13.8) {
      lowFrameStreak++;
      highFrameStreak = 0;
      if (lowFrameStreak >= 150) {
        lowFrameStreak = 0;
        tierCooldown = 90;
        applyQualityTier(qualityTierIndex - 1);
      }
    } else {
      highFrameStreak = Math.max(0, highFrameStreak - 1);
      lowFrameStreak = Math.max(0, lowFrameStreak - 1);
    }
  };

  const switchToWorldScene = (): void => {
    if (activeSceneMode === 'world') return;
    activeSceneMode = 'world';
    postProcess.setScene(worldScene, worldCamera);
    postProcess.setVolumetricPillar(pillarOfFire, worldCamera);
    postProcess.setForegroundOverlay(heldLamp.scene, heldLamp.camera);
    controller.setEnabled(true);
  };

  const switchToHubScene = (): void => {
    activeSceneMode = 'hub';
    lockQualityUltra();
    director.reset(state);
    state.phase = 'hub';
    state.act = 0;
    state.paused = false;
    state.autoPace = false;
    director.syncDerivedState(state);
    controller.setEnabled(false);
    hub.resetDissolve();
    postProcess.setScene(hub.scene, hub.camera);
    postProcess.setVolumetricPillar(null, null);
    postProcess.setForegroundOverlay(null, null);
    ui.setIrisOpacity(0, state.reducedMotion);
    ui.resetRun();
  };

  const warmWorldOnce = (): void => {
    if (worldWarmed) return;
    worldWarmed = true;
    // Update all subsystems once at spawn & pre-compile shaders so entry has zero hitch
    director.syncDerivedState(state);
    updateAllWorldSystems();
    renderer.compile(worldScene, worldCamera);
    renderer.compile(pillarOfFire.volumeScene, worldCamera);
    renderer.compile(heldLamp.scene, heldLamp.camera);
  };

  const beginChapterEntry = (): void => {
    soundscape.unlock();
    if (hub.getDissolveProgress().active) return;
    warmWorldOnce();
    hub.startEntryDissolve();
  };

  const togglePause = (forcePause?: boolean): void => {
    if (state.phase === 'hub') return;
    const next = forcePause !== undefined ? forcePause : !state.paused;
    state.paused = next;
    if (next) {
      controller.releasePointerLock();
    }
  };

  const controller = new PlayerController(canvas, {
    onFirstInput: () => {
      soundscape.unlock();
      director.dismissControlsHint(state);
      ui.notifyInput();
    },
    onPauseRequest: () => {
      if (state.phase !== 'hub') {
        togglePause();
        if (!state.paused) controller.requestPointerLock();
      }
    },
    onPointerLockExit: () => {
      if (state.phase !== 'hub' && !state.paused) {
        togglePause(true);
      }
    },
    onLampToggle: () => {
      soundscape.unlock();
    },
    onAutoPaceToggle: () => {
      soundscape.unlock();
    },
  });

  const ui = new MinimalUI(uiRoot, {
    onFocusChapter: (index: HubChapterIndex) => {
      // Focus also fires during UI construction and pointer hover.
      if (navigator.userActivation?.isActive) soundscape.unlock();
      hub.setFocusedChapter(index);
    },
    onEnterChapter: () => {
      controller.setEnabled(true);
      controller.requestPointerLock();
      beginChapterEntry();
    },
    onResume: () => {
      soundscape.unlock();
      togglePause(false);
      controller.requestPointerLock();
    },
    onToggleFullscreen: async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await app.requestFullscreen();
      } catch {
        // The browser may refuse a gesture; keep the current display and menu.
      }
    },
    onTogglePause: () => {
      togglePause();
    },
    onToggleCaptions: () => {
      state.captionsEnabled = !state.captionsEnabled;
    },
    onToggleReducedMotion: () => {
      state.reducedMotion = !state.reducedMotion;
    },
    onToggleGuidedFraming: () => {
      state.guidedFraming = !state.guidedFraming;
    },
    onToggleMute: () => {
      soundscape.unlock();
      state.muted = !state.muted;
      soundscape.setMuted(state.muted);
    },
    onToggleAutoPace: () => {
      state.autoPace = !state.autoPace;
    },
    onToggleLamp: () => {
      state.lampOn = !state.lampOn;
    },
    onJumpBeat: (beat: BeatJumpTarget) => {
      soundscape.unlock();
      if (activeSceneMode !== 'world') {
        switchToWorldScene();
      }
      director.jumpToBeat(beat, state);
      controller.requestPointerLock();
      wildlife.reset();
      ui.resetRun();
      state.paused = false;
      updateCameraFromState();
      updateAllWorldSystems();
    },
    onRestartChapter: () => {
      soundscape.unlock();
      if (activeSceneMode !== 'world') {
        switchToWorldScene();
      }
      director.reset(state);
      wildlife.reset();
      controller.resetToSpawn(state);
      controller.requestPointerLock();
      ui.resetRun();
      state.paused = false;
      updateCameraFromState();
      updateAllWorldSystems();
    },
    onReturnToHub: () => {
      switchToHubScene();
    },
  });

  // ── Pointer Parallax for Observatory Hub ───────────────────────────────────
  window.addEventListener('pointermove', (e: PointerEvent) => {
    if (activeSceneMode !== 'hub') return;
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    hub.setPointerNormalized(nx, ny);
  });

  // Pause safely on window blur / tab hidden (§7.3)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.phase !== 'hub' && !state.paused) {
      togglePause(true);
    }
  });

  // ── Resize Handling (§8.2) ─────────────────────────────────────────────────
  let resizePending = true;
  let deviceRatio = window.devicePixelRatio;
  const queueResize = () => { resizePending = true; };
  const handleResize = (): void => {
    resizePending = false;
    deviceRatio = window.devicePixelRatio;
    const w = app.clientWidth, h = app.clientHeight;
    if (!w || !h) return;
    const ratio = computeTargetPixelRatio(w, h, QUALITY_TIERS[qualityTierIndex].dprScale);
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);

    worldCamera.aspect = w / h;
    // Match PlayerController's live framing even when simulation is frozen.
    worldCamera.fov = 65 - 4 * clamp((w/h - 1.35) / .25, 0, 1)
      - 3 * clamp((w/h - 1.6) / .4, 0, 1);
    worldCamera.updateProjectionMatrix();
    if (activeSceneMode === 'world' && (state.paused || qaFrozen)) {
      updateCameraFromState();
      updateAllWorldSystems();
    }

    hub.resize(w, h);
    postProcess.resize(w, h, ratio);
  };
  new ResizeObserver(queueResize).observe(app);
  window.addEventListener('resize', queueResize);
  document.addEventListener('fullscreenchange', queueResize);

  // ── Lighting & Camera Helpers ──────────────────────────────────────────────
  const tmpCamLocal = new THREE.Vector3();
  const tmpFocus = new THREE.Vector3();
  const tmpLightPos = new THREE.Vector3();
  const lightSpaceQuat = new THREE.Quaternion();
  const invLightQuat = new THREE.Quaternion();
  const tmpSnap = new THREE.Vector3();
  const unitZ = new THREE.Vector3(0, 0, 1);
  const cFire = hexToLinearColor('#FF8B32');
  const cLantern = hexToLinearColor('#FFB755');

  function updateCameraFromState(): void {
    worldCamera.position.copy(state.eyePos);
    worldCamera.rotation.order = 'YXZ';
    worldCamera.rotation.set(state.playerPitch, -state.playerHeading, 0);
    worldCamera.updateMatrixWorld();
  }

  function updateWorldLights(): void {
    const p = state.photometrics;
    worldFog.color.copy(p.fogColor);
    worldFog.density = p.fogDensity;

    hemiLight.color.copy(p.hemiSky);
    hemiLight.groundColor.copy(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity + 0.17 * smoothstep(0.57, 1, state.dawn);

    // Shadow-casting key light focusing 8m ahead along ground, texel-snapped (§2.2)
    const fwdX = Math.sin(state.playerHeading);
    const fwdZ = -Math.cos(state.playerHeading);
    const fx = state.playerPos.x + fwdX * 8.0;
    const fz = state.playerPos.z + fwdZ * 8.0;
    const fs = -fz;
    tmpFocus.set(fx, ground(fx, fs), fz);

    // Snap target in light space to 36 / 2048m to prevent shadow crawling
    lightSpaceQuat.setFromUnitVectors(
      unitZ,
      tmpLightPos.copy(p.keyDir).normalize()
    );
    invLightQuat.copy(lightSpaceQuat).invert();
    tmpSnap.copy(tmpFocus).applyQuaternion(invLightQuat);
    const texel = 36 / 2048;
    tmpSnap.x = Math.round(tmpSnap.x / texel) * texel;
    tmpSnap.y = Math.round(tmpSnap.y / texel) * texel;
    tmpFocus.copy(tmpSnap).applyQuaternion(lightSpaceQuat);

    tmpLightPos.copy(tmpFocus).addScaledVector(p.keyDir, 80);
    keyLight.position.copy(tmpLightPos);
    keyLight.target.position.copy(tmpFocus);
    keyLight.target.updateMatrixWorld();
    keyLight.color.copy(p.keyColor);

    // Feather shadow opacity cleanly across moon -> sun switchover at dawn = 0.49 (§2.3)
    const switchFeather = smoothstep(0.0, 0.04, Math.abs(state.dawn - 0.49));
    keyLight.intensity = p.keyIntensity;
    keyLight.shadow.intensity = switchFeather;
    keyLight.castShadow = keyLight.intensity >= 0.02;

    // Slot A: Held oil lamp camera-local (0.24, -0.27, -0.52) (§2.2)
    const rawFlicker = heldLamp.getFlickerIntensity(state.t);
    const flicker = state.reducedMotion ? lerp(1.0, rawFlicker, 0.2) : rawFlicker;
    let heldBaseCd = 2.6;
    if (state.phase === 'parting') heldBaseCd = 2.1;
    else if (state.phase === 'walk' || state.phase === 'bluff') heldBaseCd = 2.4;
    heldBaseCd = lerp(heldBaseCd, 0.45, state.dawn);

    tmpCamLocal.set(0.24, -0.27, -0.52).applyMatrix4(worldCamera.matrixWorld);
    slotAHeldLamp.position.copy(tmpCamLocal);
    slotAHeldLamp.intensity = heldBaseCd * state.lampRaise * flicker;
    slotAHeldLamp.distance = lerp(4.4, 2.5, state.dawn);

    // Slot B: Pillar of Fire eastern face in Acts I/II -> 3rd nearest lantern in Act III (§2.2)
    const sPlayer = -state.playerPos.z;
    const usePillarSlotB =
      (state.phase === 'shore' || state.phase === 'parting' || sPlayer < 22) &&
      state.pillar.baseLift < 0.85 &&
      state.pillar.dissolve < 0.85;

    if (usePillarSlotB) {
      const fireCd = state.phase === 'parting' ? 810 : 710;
      const fireMod = (1 - state.pillar.baseLift) * (1 - state.pillar.dissolve);
      slotBFireOrLantern.color.copy(cFire);
      slotBFireOrLantern.position.set(
        state.pillar.foot.x,
        state.pillar.foot.y + 8.0,
        state.pillar.foot.z - 4.0
      );
      slotBFireOrLantern.distance = state.phase === 'parting' ? 65 : 62;
      slotBFireOrLantern.intensity = fireCd * fireMod * (0.94 + 0.06 * flicker);
    } else {
      const slot2 = state.lanternSlots[2];
      slotBFireOrLantern.color.copy(cLantern);
      slotBFireOrLantern.position.copy(slot2.position);
      slotBFireOrLantern.distance = lerp(5.0, 3.0, state.dawn);
      slotBFireOrLantern.intensity =
        slot2.active ? slot2.intensity * lerp(3.1, 0.0, smoothstep(0.4, 0.95, state.dawn)) : 0;
    }

    // Slots C & D: Nearest two Hebrew lanterns (§2.2)
    const lanternScale = lerp(3.8, 0.0, smoothstep(0.45, 0.95, state.dawn));
    const lanternDist = lerp(5.5, 3.0, state.dawn);
    const l0 = state.lanternSlots[0];
    const l1 = state.lanternSlots[1];
    slotCLantern.position.copy(l0.position);
    slotCLantern.distance = lanternDist;
    slotCLantern.intensity = l0.active ? l0.intensity * lanternScale : 0;

    slotDLantern.position.copy(l1.position);
    slotDLantern.distance = lanternDist;
    slotDLantern.intensity = l1.active ? l1.intensity * lanternScale : 0;
  }

  function updateAllWorldSystems(): void {
    // Culling and lighting read the camera before the renderer's matrix update.
    worldCamera.updateMatrixWorld();
    // Actors first so procession publishes lastRowS & lanternSlots before lights/terrain read them
    moses.update(state, worldCamera);
    procession.update(state, worldCamera);
    egyptChariots.update(state, worldCamera);
    pillarOfFire.update(state, worldCamera);
    miriamSong.update(state, worldCamera);

    updateWorldLights();

    skyDome.update(state, worldCamera);
    terrain.update(state, worldCamera);
    foliage.update(state, worldCamera);
    reeds.update(state, worldCamera);
    ruachWind.update(state, worldCamera);
    seaWalls.update(state, worldCamera);
    wildlife.update(state, worldCamera);
    seaEffects.update(state, worldCamera);
    heldLamp.update(state, worldCamera);
  }

  const projected = new THREE.Vector3();
  let upper = false;
  function updateUI(): void {
    app.classList.toggle('ls-walkthrough-active', activeSceneMode === 'world' && !state.paused);
    let lowerRisk = 0, upperRisk = 0;
    const protect = (x: number, y: number, z: number, radius: number) => {
      projected.set(x, y, z).applyMatrix4(worldCamera.matrixWorldInverse);
      if (projected.z >= -0.05) return;
      const r = radius * worldCamera.projectionMatrix.elements[5] / -projected.z;
      projected.applyMatrix4(worldCamera.projectionMatrix);
      const width = Math.min(.84, 672 / app.clientWidth);
      if (Math.abs(projected.x) > width + r / worldCamera.aspect) return;
      const risk = (y: number) => 1 - smoothstep(r, r + .24, Math.abs(projected.y - y));
      lowerRisk += risk(-.46);
      upperRisk += risk(.56);
    };
    if (state.phase !== 'hub') {
      const m = state.mosesPose;
      protect(m.x, m.y + 1.5, m.z, .85);
      protect(m.x - .38, m.y + 2 + m.staffLift, m.z, .38);
      if (state.closeActive) {
        if (state.closeTime < 12) {
          const crown = state.pillar.crown;
          protect(crown.x, crown.y, crown.z, 9);
          const travel = clamp((state.closeTime - 5) * 24, 0, 77);
          for (const side of [-1, 1]) {
            const s = 90 + side * travel;
            protect(0, bed(s) + wallHeight(s) + 8, -s, 12);
          }
        }
        protect(-5.6, 9.35, -222, .65);
        for (let i = 0; i < 8; i++) {
          protect(-8 + 1.55*i, 9.35, -224 - 1.6*Math.sin(Math.PI*i/7), .65);
        }
      }
      if (state.pillar.gazeShaftStrength > 0) {
        for (let y = 0; y <= 48; y += 8) protect(0, y, -90, 4);
      }
      if (state.lampRaise > .5 && app.clientWidth < 1000) lowerRisk += .6;
    }
    if (Math.abs(lowerRisk - upperRisk) > .35) upper = lowerRisk > upperRisk;
    else if (!lowerRisk && !upperRisk) upper = false;
    ui.update(state, upper);
  }

  function renderFrame(): void {
    updateUI();
    renderer.info.reset();
    if (activeSceneMode === 'world' && wildlife.group.visible) {
      seaWalls.capture(renderer, worldCamera, wildlife.group.interior);
    }
    postProcess.render(state);
  }

  // ── QA / Visual Review Debug Hook ──────────────────────────────────────────
  window.__LIVING_SCRIPTURE__ = {
    enterChapter: () => {
      qaFrozen = false;
      director.reset(state);
      wildlife.reset();
      switchToWorldScene();
      ui.setIrisOpacity(0, state.reducedMotion);
      ui.resetRun();
      updateCameraFromState();
      updateAllWorldSystems();
      renderFrame();
    },
    returnToHub: () => {
      qaFrozen = false;
      switchToHubScene();
      hub.update(hubTime, 1 / 60, state.reducedMotion);
      renderFrame();
    },
    focusHubChapter: (index: HubChapterIndex) => {
      hub.setFocusedChapter(index);
      ui.focusChapter(index);
    },
    jumpBeat: (beat: JumpBeat) => {
      qaFrozen = false;
      if (activeSceneMode !== 'world') switchToWorldScene();
      director.jumpToBeat(beat, state);
      wildlife.reset();
      ui.setIrisOpacity(0, state.reducedMotion);
      ui.resetRun();
      state.paused = false;
      updateCameraFromState();
      updateAllWorldSystems();
      renderFrame();
    },
    setPlate: (plateId: string, overrides?: Record<string, number | boolean>) => {
      lockQualityUltra();
      if (plateId === 'hub') {
        qaFrozen = false;
        switchToHubScene();
        hubTime = 3.5;
        ui.focusChapter(0);
        hub.update(hubTime, 1 / 60, state.reducedMotion);
        renderFrame();
        return;
      }
      if (activeSceneMode !== 'world') switchToWorldScene();
      hub.resetDissolve();
      ui.resetRun();
      upper = false;
      const manta = plateId === 'manta';
      const peak = plateId === 'closing_peak';
      const impact = peak || plateId === 'closing_crash' ||
        (plateId === 'deliverance' && overrides?.closeActive === true);
      const settings = impact
        ? { closeTime: peak ? 6.5 : 5.5, ...overrides, closeActive: true,
            pursuitActive: false, pursuitTime: PURSUIT.CLOSING }
        : plateId === 'deliverance' ? { pursuitTime: PURSUIT.CLOSING, ...overrides } : overrides;
      director.configurePlateState(manta ? 'first_descent' : impact ? 'deliverance' : plateId, state, settings);
      if (impact) state.phase = 'closing';
      if (manta) {
        state.playerPos.set(0, ground(0, 26), -26);
        state.eyePos.copy(state.playerPos);
        state.eyePos.y += EYE_HEIGHT;
        state.furthestS = 26;
        state.walkTime = 40 / 1.55;
        state.t = 40 + state.walkTime;
        const dx = rimX(1, 44) + 3.2;
        state.playerHeading = Math.atan2(dx, 18);
        state.playerPitch = Math.atan2(bed(44) + wallHeight(44) * .46 + .68 - state.eyePos.y, Math.hypot(dx, 18));
        director.syncDerivedState(state);
      }
      updateCameraFromState();
      wildlife.reset();
      for (let i = 0; i < 4; i++) {
        wildlife.update(state, worldCamera);
      }
      if (manta || plateId === 'smallness' || plateId === 'whale' || plateId === 'first_descent') {
        const savedT = state.t;
        for (let step = 0; step < 30; step++) {
          state.t = savedT + step * 0.4;
          state.dt = 0.4;
          wildlife.update(state, worldCamera);
        }
        state.t = savedT + 12.0;
        state.dt = 1 / 60;
      }
      state.paused = false;
      qaFrozen = true; // freeze exact plate without opening pause menu
      ui.setIrisOpacity(0, state.reducedMotion);
      updateCameraFromState();
      updateAllWorldSystems();
      renderFrame();
    },
    setPaused: (paused: boolean) => {
      togglePause(paused);
      if (!paused) qaFrozen = false;
    },
    setCaptions: (enabled: boolean) => {
      state.captionsEnabled = enabled;
      updateUI();
    },
    getStats: () => ({
      phase: state.phase,
      act: state.act,
      t: Number((state.phase === 'hub' ? hubTime : state.t).toFixed(2)),
      dawn: Number(state.dawn.toFixed(3)),
      wind: Number(state.wind.toFixed(3)),
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      pixelRatio: renderer.getPixelRatio(),
      width: renderer.domElement.width,
      height: renderer.domElement.height,
      cssWidth: app.clientWidth,
      cssHeight: app.clientHeight,
      playerPos: [
        Number(state.playerPos.x.toFixed(2)),
        Number(state.playerPos.y.toFixed(2)),
        Number(state.playerPos.z.toFixed(2)),
      ],
      lastRowS: Number(state.lastRowS.toFixed(2)),
      leadAxleS: Number(state.leadAxleS.toFixed(2)),
    }),
  };

  // ── Fixed-Step 60Hz Main Loop (§7.3) ───────────────────────────────────────
  const FIXED_DT = 1 / 60;
  let lastNow = performance.now();
  let accumulator = 0;

  const animate = (now: number): void => {
    requestAnimationFrame(animate);
    if (resizePending || deviceRatio !== window.devicePixelRatio) handleResize();

    const rawFrameMs = now - lastNow;
    const frameDt = Math.min(0.1, Math.max(0, rawFrameMs / 1000));
    lastNow = now;

    if (activeSceneMode === 'hub') {
      hubTime += frameDt;
      hub.update(hubTime, frameDt, state.reducedMotion);

      const dissolve = hub.getDissolveProgress();
      ui.setIrisOpacity(dissolve.irisOpacity, state.reducedMotion);

      if (dissolve.switchReady) {
        director.reset(state);
        wildlife.reset();
        controller.resetToSpawn(state);
        ui.resetRun();
        switchToWorldScene();
        updateCameraFromState();
        updateAllWorldSystems();
      }

      director.syncDerivedState(state);
      soundscape.update(state);
      renderFrame();
      return;
    }

    // Complete remaining iris fade-out after crossing into Chapter I
    const dissolve = hub.getDissolveProgress();
    if (dissolve.active) {
      hub.update(hubTime, frameDt, state.reducedMotion);
      ui.setIrisOpacity(hub.getDissolveProgress().irisOpacity, state.reducedMotion);
    } else {
      ui.setIrisOpacity(0, state.reducedMotion);
    }

    if (!state.paused && !qaFrozen) {
      stepQualityGovernor(rawFrameMs);
      accumulator = Math.min(accumulator + frameDt, 0.1);
      while (accumulator >= FIXED_DT) {
        state.dt = FIXED_DT;
        controller.update(state, worldCamera);
        const { songAutoTurn } = director.step(state, FIXED_DT);

        // Guided turn toward Miriam at Song of the Sea if guided framing is active
        if (songAutoTurn && !state.reducedMotion) {
          controller.requestGuidedMove(0, 210, -0.22, 0.02);
        }
        // In guided framing, gently walk to witness spot before Act II
        if (
          state.guidedFraming &&
          state.phase === 'shore' &&
          state.shoreTime >= 15.5 &&
          state.shoreTime < 16.0
        ) {
          controller.requestGuidedMove(0, -9, -0.22, 0.08);
        }

        accumulator -= FIXED_DT;
      }

      updateAllWorldSystems();
      soundscape.update(state);
    } else {
      // Keep camera responsive to resize while paused
      updateCameraFromState();
    }

    renderFrame();
  };

  requestAnimationFrame(animate);
}

boot();
