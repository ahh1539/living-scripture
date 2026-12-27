import * as THREE from 'three';
import { angleDiffRad, clamp, DEG2RAD, lerp, smoothstep, TAU } from '../core/math.ts';
import {
  EYE_HEIGHT,
  ground,
  rimX,
  routeX,
  SIGHTLINE_PLATES,
  type SimulationState,
} from '../core/worldContract.ts';

export interface PlayerControllerCallbacks {
  onPointerLockExit?: () => void;
  onFirstInput?: () => void;
  onPauseRequest?: () => void;
  onLampToggle?: (lampOn: boolean) => void;
  onAutoPaceToggle?: (autoPace: boolean) => void;
}

interface GuidedMoveTarget {
  x: number;
  s: number;
  heading?: number;
  pitch?: number;
}

const MAX_WALK_SPEED = 2.65;
const MAX_SPRINT_SPEED = 3.2;
const AUTO_PACE_SPEED = 1.5;
const PITCH_LIMIT = 86 * DEG2RAD;
const LOOK_SENSITIVITY = 0.0022;
const KEY_TURN_RATE = 1.15; // rad/s for Q/E accessible turning
const MAX_GUIDED_TURN_RATE = 32 * DEG2RAD; // §7.3: ≤32°/s

export class PlayerController {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: PlayerControllerCallbacks;

  private enabled = false;
  private pointerLocked = false;
  private dragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastDragX = 0;
  private lastDragY = 0;

  private readonly keys = new Set<string>();
  private velX = 0;
  private velS = 0;
  private bobAmp = 0;
  private lastAspect = -1;
  private lastFov = -1;
  private guided: GuidedMoveTarget | null = null;
  private pendingLampToggle = false;
  private pendingAutoPaceToggle = false;
  private pendingPromptAction = false;
  private suppressLockExit = false;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onBlurBound: () => void;

  constructor(canvas: HTMLCanvasElement, callbacks: PlayerControllerCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerUpBound = (e) => this.handlePointerUp(e);
    this.onPointerLockChangeBound = () => this.handlePointerLockChange();
    this.onBlurBound = () => this.keys.clear();

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.dragging = false;
      this.velX = 0;
      this.velS = 0;
      this.guided = null;
      this.releasePointerLock();
    }
  }

  public requestPointerLock(): void {
    if (!this.enabled || document.pointerLockElement === this.canvas) return;
    try {
      const p = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // Ignore user-gesture pointer-lock rejections
    }
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      this.suppressLockExit = true;
      document.exitPointerLock?.();
    }
  }

  public requestGuidedMove(
    targetX: number,
    targetS: number,
    targetHeading?: number,
    targetPitch?: number
  ): void {
    this.guided = {
      x: targetX,
      s: targetS,
      heading: targetHeading,
      pitch: targetPitch,
    };
  }

  public cancelGuidedMove(): void {
    this.guided = null;
  }

  public resetToSpawn(state: SimulationState): void {
    const x = 0;
    const s = -16;
    const y = ground(x, s);
    this.velX = 0;
    this.velS = 0;
    this.bobAmp = 0;
    this.guided = null;
    this.keys.clear();
    state.playerPos.set(x, y, -s);
    state.eyePos.set(x, y + EYE_HEIGHT, -s);
    state.playerHeading = -0.08;
    state.playerPitch = -0.02;
    state.playerSpeed = 0;
    state.stepPhase = 0;
    state.furthestS = s;
    state.autoPace = false;
  }

  public snapToPlate(
    plateId: string,
    state: SimulationState,
    camera: THREE.PerspectiveCamera
  ): void {
    const plate = SIGHTLINE_PLATES[plateId];
    if (!plate) return;

    this.velX = 0;
    this.velS = 0;
    this.guided = null;
    this.bobAmp = 0;
    state.autoPace = false;

    const x = plate.eye[0];
    const z = plate.eye[2];
    const s = -z;
    const yGround = ground(x, s);
    state.playerPos.set(x, yGround, z);
    state.eyePos.set(x, plate.eye[1], z);
    state.furthestS = Math.max(state.furthestS, s);

    if (plate.lookDir) {
      state.playerHeading = plate.lookDir[0] * DEG2RAD;
      state.playerPitch = clamp(plate.lookDir[1] * DEG2RAD, -PITCH_LIMIT, PITCH_LIMIT);
    } else if (plate.lookAt) {
      const dx = plate.lookAt[0] - plate.eye[0];
      const dy = plate.lookAt[1] - plate.eye[1];
      const dz = plate.lookAt[2] - plate.eye[2];
      const horiz = Math.hypot(dx, dz);
      // Heading 0 faces -Z, positive toward +X
      state.playerHeading = Math.atan2(dx, -dz);
      state.playerPitch = clamp(Math.atan2(dy, Math.max(0.0001, horiz)), -PITCH_LIMIT, PITCH_LIMIT);
    }

    camera.position.copy(state.eyePos);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(state.playerPitch, -state.playerHeading, 0);
    this.applyResponsiveFov(camera);
  }

  private applyResponsiveFov(camera: THREE.PerspectiveCamera): void {
    const aspect = camera.aspect;
    if (Math.abs(aspect - this.lastAspect) < 0.001 && this.lastFov > 0) return;
    this.lastAspect = aspect;
    // §1.1: 65° at <=1.35, 61° at 16:10 (1.6), 58° at >=2.0
    let fov: number;
    if (aspect <= 1.35) {
      fov = 65;
    } else if (aspect <= 1.6) {
      fov = lerp(65, 61, (aspect - 1.35) / (1.6 - 1.35));
    } else if (aspect <= 2.0) {
      fov = lerp(61, 58, (aspect - 1.6) / (2.0 - 1.6));
    } else {
      fov = 58;
    }
    if (Math.abs(fov - this.lastFov) > 0.05) {
      this.lastFov = fov;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.enabled) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (e.repeat) {
      this.keys.add(code);
      return;
    }

    this.keys.add(code);
    this.callbacks.onFirstInput?.();

    if (code === 'KeyL' || code === 'KeyT') {
      this.pendingLampToggle = true;
    } else if (code === 'KeyP' || code === 'KeyF') {
      this.pendingAutoPaceToggle = true;
    } else if (code === 'Enter' && tag !== 'BUTTON' && tag !== 'A') {
      this.pendingPromptAction = true;
    } else if (code === 'Escape' && !this.pointerLocked) {
      this.callbacks.onPauseRequest?.();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.enabled || e.button !== 0) return;
    this.callbacks.onFirstInput?.();
    this.dragging = true;
    this.dragMoved = false;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.enabled) return;
    if (this.pointerLocked) {
      this.accumulateLookDelta(e.movementX, e.movementY);
      return;
    }
    if (this.dragging) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      if (Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) >= 4) {
        this.dragMoved = true;
      }
      if (this.dragMoved) {
        this.accumulateLookDelta(dx * 1.15, dy * 1.15);
      }
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.dragging) return;
    this.dragging = false;
    if (
      this.enabled &&
      !this.dragMoved &&
      !this.pointerLocked &&
      e.target === this.canvas
    ) {
      try {
        const res = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
        res?.catch?.(() => {});
      } catch {
        // Fallback drag look remains active seamlessly
      }
    }
  }

  private pendingLookDX = 0;
  private pendingLookDY = 0;

  private accumulateLookDelta(dx: number, dy: number): void {
    this.pendingLookDX += dx;
    this.pendingLookDY += dy;
  }

  private handlePointerLockChange(): void {
    const locked = document.pointerLockElement === this.canvas;
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;
    if (wasLocked && !locked) {
      if (this.suppressLockExit) {
        this.suppressLockExit = false;
      } else if (this.enabled) {
        this.callbacks.onPointerLockExit?.();
      }
    }
  }

  /** Apply collision & corridor bounds (§1.1) in (x, s) space */
  private clampToBounds(
    x: number,
    s: number,
    state: SimulationState
  ): { x: number; s: number } {
    const released = state.partingLatched || state.partingTime >= 18;
    const minS = state.pursuitActive || state.closeActive ? 203 : -24;
    const maxS = released ? 214 : -8;

    let cs = clamp(s, minS, maxS);
    let cx = x;

    let minX = -9;
    let maxX = 9;
    if (released) {
      if (cs >= 0 && cs <= 180) {
        minX = -Math.min(9, rimX(-1, cs) - 1.35);
        maxX = Math.min(9, rimX(1, cs) - 1.35);
      } else if (cs >= 193) {
        const w = lerp(9, 4, smoothstep(193, 206, cs));
        minX = -w;
        maxX = w;
      }
    }
    cx = clamp(cx, minX, maxX);

    // Exclude Moses' rocky shelf: center (-3.25, s = -5), r < 1.68
    const shelfDx = cx - -3.25;
    const shelfDs = cs - -5;
    const shelfDist = Math.hypot(shelfDx, shelfDs);
    if (shelfDist < 1.68) {
      const nx = shelfDist > 0.0001 ? shelfDx / shelfDist : 1;
      const ns = shelfDist > 0.0001 ? shelfDs / shelfDist : 0;
      cx = -3.25 + nx * 1.68;
      cs = -5 + ns * 1.68;
    }

    // Exclude Moses' hero body radius 0.62m
    const mDx = cx - state.mosesPose.x;
    const mDs = cs - state.mosesPose.s;
    const mDist = Math.hypot(mDx, mDs);
    if (mDist < 0.62) {
      const nx = mDist > 0.0001 ? mDx / mDist : 1;
      const ns = mDist > 0.0001 ? mDs / mDist : 0;
      cx = state.mosesPose.x + nx * 0.62;
      cs = state.mosesPose.s + ns * 0.62;
    }

    // Re-clamp station/width in case exclusion pushed against outer edge
    cs = clamp(cs, minS, maxS);
    cx = clamp(cx, minX, maxX);
    return { x: cx, s: cs };
  }

  public update(state: SimulationState, camera: THREE.PerspectiveCamera): void {
    const dt = clamp(state.dt, 0, 0.1);
    this.applyResponsiveFov(camera);

    // Process one-shot toggles even while stationary
    if (this.pendingLampToggle) {
      this.pendingLampToggle = false;
      state.lampOn = !state.lampOn;
      this.callbacks.onLampToggle?.(state.lampOn);
    }

    // Smooth lamp raise animation: 0.36s lower, 0.48s raise (§5.2)
    if (state.lampOn) {
      state.lampRaise = Math.min(1, state.lampRaise + dt / 0.48);
    } else {
      state.lampRaise = Math.max(0, state.lampRaise - dt / 0.36);
    }

    if (this.pendingAutoPaceToggle) {
      this.pendingAutoPaceToggle = false;
      state.autoPace = !state.autoPace;
      if (state.autoPace) {
        this.guided = null;
      }
      this.callbacks.onAutoPaceToggle?.(state.autoPace);
    }

    if (this.pendingPromptAction) {
      this.pendingPromptAction = false;
      if (state.standFirmPrompt) {
        // Witness position (0, ground, +9) => s = -9, facing Moses (-3.25, 3.59, 5)
        const dx = -3.25 - 0;
        const dz = 5 - 9;
        const dy = 3.59 - (ground(0, -9) + EYE_HEIGHT);
        const h = Math.atan2(dx, -dz);
        const p = Math.atan2(dy, Math.hypot(dx, dz));
        this.requestGuidedMove(0, -9, h, p);
        state.autoPace = false;
      } else if (state.lookBackPrompt) {
        // Witness bluff (0, ground, -210) => s = 210, looking west toward channel (0, -2.8, -92)
        const dx = 0;
        const dz = -92 - -210; // +118
        const dy = -2.8 - (ground(0, 210) + EYE_HEIGHT);
        const h = Math.atan2(dx, -dz); // PI (west)
        const p = Math.atan2(dy, Math.hypot(dx, dz));
        this.requestGuidedMove(0, 210, h, p);
        state.autoPace = false;
      }
    }

    // Apply free mouse look + Q/E accessible keyboard turn
    const turnInput =
      (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
    const hasLookInput =
      Math.abs(this.pendingLookDX) > 0 ||
      Math.abs(this.pendingLookDY) > 0 ||
      turnInput !== 0;

    if (hasLookInput) {
      state.playerHeading += this.pendingLookDX * LOOK_SENSITIVITY + turnInput * KEY_TURN_RATE * dt;
      state.playerPitch = clamp(
        state.playerPitch - this.pendingLookDY * LOOK_SENSITIVITY,
        -PITCH_LIMIT,
        PITCH_LIMIT
      );
      this.pendingLookDX = 0;
      this.pendingLookDY = 0;
      // Keep heading normalized inside [-PI, PI]
      state.playerHeading = angleDiffRad(state.playerHeading, 0);
      // Any look input releases guided look lock (§7.3)
      if (this.guided) {
        this.guided.heading = undefined;
        this.guided.pitch = undefined;
      }
    }

    // Read directional movement input
    let moveFwd = 0;
    let moveRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveFwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveFwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveLeftOrRight();
    function moveLeftOrRight() {
      moveRight -= 1;
    }

    const hasMoveInput = moveFwd !== 0 || moveRight !== 0;
    if (hasMoveInput) {
      if (state.autoPace) {
        state.autoPace = false;
        this.callbacks.onAutoPaceToggle?.(false);
      }
      this.guided = null;
    }

    const curX = state.playerPos.x;
    const curS = -state.playerPos.z;

    let targetVelX = 0;
    let targetVelS = 0;

    if (hasMoveInput) {
      const len = Math.hypot(moveFwd, moveRight);
      const nf = moveFwd / len;
      const nr = moveRight / len;
      const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const maxSpd = sprinting ? MAX_SPRINT_SPEED : MAX_WALK_SPEED;

      const sinH = Math.sin(state.playerHeading);
      const cosH = Math.cos(state.playerHeading);
      // Forward (dx, ds) = (sinH, cosH); Right (dx, ds) = (cosH, -sinH)
      targetVelX = (nf * sinH + nr * cosH) * maxSpd;
      targetVelS = (nf * cosH - nr * sinH) * maxSpd;
    } else if (this.guided) {
      const dx = this.guided.x - curX;
      const ds = this.guided.s - curS;
      const dist = Math.hypot(dx, ds);
      if (dist > 0.08) {
        const spd = Math.min(2.1, Math.max(0.55, dist * 1.45));
        targetVelX = (dx / dist) * spd;
        targetVelS = (ds / dist) * spd;
      }
      // Smooth heading/pitch turn capped at ≤32°/s (§7.3)
      if (this.guided.heading !== undefined) {
        const diff = angleDiffRad(this.guided.heading, state.playerHeading);
        const maxStep = MAX_GUIDED_TURN_RATE * dt;
        if (Math.abs(diff) <= maxStep) {
          state.playerHeading = this.guided.heading;
          this.guided.heading = undefined;
        } else {
          state.playerHeading += Math.sign(diff) * maxStep;
        }
      }
      if (this.guided.pitch !== undefined) {
        const diffP = this.guided.pitch - state.playerPitch;
        const maxStep = MAX_GUIDED_TURN_RATE * 0.85 * dt;
        if (Math.abs(diffP) <= maxStep) {
          state.playerPitch = this.guided.pitch;
          this.guided.pitch = undefined;
        } else {
          state.playerPitch += Math.sign(diffP) * maxStep;
        }
      }
      if (
        dist <= 0.08 &&
        this.guided.heading === undefined &&
        this.guided.pitch === undefined
      ) {
        this.guided = null;
      }
    } else if (state.autoPace) {
      const maxAutoS = state.partingLatched || state.partingTime >= 18 ? 210 : -8;
      if (curS >= maxAutoS - 0.12) {
        state.autoPace = false;
        this.callbacks.onAutoPaceToggle?.(false);
      } else {
        targetVelS = AUTO_PACE_SPEED;
        const targetRouteX = routeX(curS);
        targetVelX = clamp((targetRouteX - curX) * 0.85, -0.8, 0.8);
      }
    }

    // Smooth 0.35s ease to cruise; crisp braking ≤0.55m stopping distance (§1.1)
    const accelerating = Math.hypot(targetVelX, targetVelS) > 0.01;
    if (accelerating) {
      const k = 1 - Math.exp(-dt / 0.12); // reaches ~95% in 0.35s
      this.velX = lerp(this.velX, targetVelX, k);
      this.velS = lerp(this.velS, targetVelS, k);
    } else {
      const speed = Math.hypot(this.velX, this.velS);
      const decel = 9.5; // stopping distance at 3.2 m/s = 0.539m ≤ 0.55m!
      if (speed <= decel * dt) {
        this.velX = 0;
        this.velS = 0;
      } else {
        const sScale = (speed - decel * dt) / speed;
        this.velX *= sScale;
        this.velS *= sScale;
      }
    }

    // Integrate and constrain to exact corridor & collision bounds
    const nextPos = this.clampToBounds(curX + this.velX * dt, curS + this.velS * dt, state);
    const actualVx = dt > 0.0001 ? (nextPos.x - curX) / dt : 0;
    const actualVs = dt > 0.0001 ? (nextPos.s - curS) / dt : 0;
    const actualSpeed = Math.hypot(actualVx, actualVs);

    state.playerPos.set(nextPos.x, ground(nextPos.x, nextPos.s), -nextPos.s);
    state.playerSpeed = actualSpeed;
    state.furthestS = Math.max(state.furthestS, nextPos.s);

    // Subtle step bob: 0.018m Y, 0.011m lateral at 1.72 steps/s at cruise, faded to 0 at rest or reducedMotion (§1.1)
    const bobTarget = !state.reducedMotion && actualSpeed > 0.08 ? clamp(actualSpeed / MAX_WALK_SPEED, 0, 1) : 0;
    this.bobAmp = lerp(this.bobAmp, bobTarget, 1 - Math.exp(-dt / 0.14));

    if (actualSpeed > 0.05) {
      // 1 step = PI radians; 1.72 steps/s at 2.65 m/s cruise
      state.stepPhase = (state.stepPhase + dt * (actualSpeed / MAX_WALK_SPEED) * 1.72 * Math.PI) % (TAU * 100);
    }

    const bobY = 0.018 * Math.abs(Math.sin(state.stepPhase)) * this.bobAmp;
    const bobLat = 0.011 * Math.sin(state.stepPhase) * this.bobAmp;

    const rightX = Math.cos(state.playerHeading);
    const rightZ = Math.sin(state.playerHeading);

    state.eyePos.set(
      state.playerPos.x + rightX * bobLat,
      state.playerPos.y + EYE_HEIGHT + bobY,
      state.playerPos.z + rightZ * bobLat
    );

    camera.position.copy(state.eyePos);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(state.playerPitch, -state.playerHeading, 0);
  }

  public dispose(): void {
    this.releasePointerLock();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
  }
}
