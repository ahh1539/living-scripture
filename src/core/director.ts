import * as THREE from 'three';
import {
  BEAT_CAPTIONS,
  computeDawn,
  computeWind,
  getEgyptLeadAxleS,
  getMosesBlocking,
  getPillarBlocking,
  ground,
  EYE_HEIGHT,
  PURSUIT,
  SIGHTLINE_PLATES,
  updatePhotometrics,
  type CaptionCue,
  type SimulationState,
} from './worldContract.ts';
import { angleDiffRad, clamp, DEG2RAD, smoothstep } from './math.ts';

export interface ActiveCaption {
  cue: CaptionCue;
  opacity: number;
}

export type JumpBeat = 'shore' | 'parting' | 'crossing' | 'morning_watch' | 'song';

const MOSES_CHEST = new THREE.Vector3(-3.25, 3.59, 5);
const TMP_TO_MOSES = new THREE.Vector3();
const TMP_LOOK_DIR = new THREE.Vector3();

export class StoryDirector {
  private firedCues = new Set<string>();
  private activeCue: { cue: CaptionCue; elapsed: number; duration: number } | null = null;
  private act3TitleDone = false;
  private act3TitleTriggered = false;
  private witnessGazeTimer = 0;
  private bluffReadyTimer = 0;
  private lookBackGazeTimer = 0;
  private lookBackBuffered = false;
  private egyptStageProgress = 0;
  private controlsHintTimer = 0;
  private controlsHintDismissed = false;
  private songTurnTriggered = false;

  public reset(state: SimulationState): void {
    this.firedCues.clear();
    this.activeCue = null;
    this.act3TitleDone = false;
    this.act3TitleTriggered = false;
    this.witnessGazeTimer = 0;
    this.bluffReadyTimer = 0;
    this.lookBackGazeTimer = 0;
    this.lookBackBuffered = false;
    this.egyptStageProgress = 0;
    this.controlsHintTimer = 0;
    this.controlsHintDismissed = false;
    this.songTurnTriggered = false;

    const spawnX = 0;
    const spawnS = -16;
    const spawnY = ground(spawnX, spawnS);

    state.t = 0;
    state.phase = 'shore';
    state.act = 1;
    state.actTime = 0;
    state.shoreTime = 0;
    state.partingTime = 0;
    state.partingActive = false;
    state.partingLatched = false;
    state.walkTime = 0;
    state.walkActive = false;
    state.pursuitTime = 0;
    state.pursuitActive = false;
    state.closeTime = 0;
    state.closeActive = false;
    state.furthestS = spawnS;
    state.dawn = 0;
    state.wind = 0.18;
    state.lastRowS = -45;
    state.leadAxleS = -78;
    state.playerPos.set(spawnX, spawnY, -spawnS);
    state.eyePos.set(spawnX, spawnY + EYE_HEIGHT, -spawnS);
    state.playerHeading = -0.09; // Moses slightly left of center
    state.playerPitch = -0.015;
    state.playerSpeed = 0;
    state.stepPhase = 0;
    state.autoPace = false;
    state.standFirmPrompt = false;
    state.lookBackPrompt = false;
    state.controlsHintVisible = false;

    this.syncDerivedState(state);
  }

  public dismissControlsHint(state: SimulationState): void {
    this.controlsHintDismissed = true;
    state.controlsHintVisible = false;
  }

  public forceStartParting(state: SimulationState): void {
    if (state.phase !== 'shore') return;
    state.phase = 'parting';
    state.act = 2;
    state.actTime = 0;
    state.partingTime = 0;
    state.partingActive = true;
    state.standFirmPrompt = false;
    this.witnessGazeTimer = 0;
  }

  public forceStartPursuit(state: SimulationState): void {
    if (state.phase !== 'bluff' && state.phase !== 'walk') return;
    this.egyptStageProgress = 1;
    state.phase = 'pursuit';
    state.act = 3;
    state.actTime = 0;
    state.pursuitTime = 0;
    state.pursuitActive = true;
    state.lookBackPrompt = false;
    this.lookBackGazeTimer = 0;
    this.lookBackBuffered = false;
  }

  public jumpToBeat(beat: JumpBeat, state: SimulationState): void {
    this.reset(state);

    if (beat === 'shore') {
      return;
    }

    if (beat === 'parting') {
      state.shoreTime = 22;
      state.t = 22;
      state.phase = 'parting';
      state.act = 2;
      state.partingActive = true;
      state.partingTime = 0.2;
      state.playerPos.set(0, ground(0, -9), 9);
      state.eyePos.set(0, ground(0, -9) + EYE_HEIGHT, 9);
      state.playerHeading = -0.22;
      state.playerPitch = 0.08;
      state.furthestS = -9;
      for (const id of ['act1_title', 'beat1', 'beat2', 'act2_title', 'beat3']) {
        this.firedCues.add(id);
      }
      this.syncDerivedState(state);
      return;
    }

    if (beat === 'crossing') {
      state.shoreTime = 22;
      state.partingTime = 18;
      state.partingActive = false;
      state.partingLatched = true;
      state.walkActive = true;
      state.walkTime = 38;
      state.t = 78;
      state.phase = 'walk';
      state.act = 2;
      state.playerPos.set(0, ground(0, 48), -48);
      state.eyePos.set(0, ground(0, 48) + EYE_HEIGHT, -48);
      state.playerHeading = 0;
      state.playerPitch = 0.06;
      state.furthestS = 48;
      for (const id of ['act1_title', 'beat1', 'beat2', 'act2_title', 'beat3', 'beat4']) {
        this.firedCues.add(id);
      }
      this.controlsHintDismissed = true;
      this.syncDerivedState(state);
      return;
    }

    if (beat === 'morning_watch') {
      state.shoreTime = 22;
      state.partingTime = 18;
      state.partingActive = false;
      state.partingLatched = true;
      state.walkActive = true;
      state.walkTime = 152;
      this.egyptStageProgress = 1;
      state.pursuitActive = true;
      state.pursuitTime = 0.6;
      state.t = 188;
      state.phase = 'pursuit';
      state.act = 3;
      state.lastRowS = 192;
      state.playerPos.set(0, ground(0, 210), -210);
      state.eyePos.set(0, ground(0, 210) + EYE_HEIGHT, -210);
      state.playerHeading = Math.PI; // looking west back across the sea
      state.playerPitch = -0.09;
      state.furthestS = 210;
      for (const id of ['act1_title', 'beat1', 'beat2', 'act2_title', 'beat3', 'beat4', 'act3_title']) {
        this.firedCues.add(id);
      }
      this.act3TitleTriggered = true;
      this.act3TitleDone = true;
      this.controlsHintDismissed = true;
      this.syncDerivedState(state);
      return;
    }

    if (beat === 'song') {
      state.shoreTime = 22;
      state.partingTime = 18;
      state.partingActive = false;
      state.partingLatched = true;
      state.walkActive = true;
      state.walkTime = 180;
      this.egyptStageProgress = 1;
      state.pursuitActive = false;
      state.pursuitTime = PURSUIT.CLOSING;
      state.closeActive = true;
      state.closeTime = 14.1;
      state.t = 225;
      state.phase = 'song';
      state.act = 4;
      state.lastRowS = 220;
      state.playerPos.set(0, ground(0, 210), -210);
      state.eyePos.set(0, ground(0, 210) + EYE_HEIGHT, -210);
      state.playerHeading = -0.22; // facing Miriam & eastern sunrise
      state.playerPitch = 0.02;
      state.furthestS = 210;
      for (const id of [
        'act1_title',
        'beat1',
        'beat2',
        'act2_title',
        'beat3',
        'beat4',
        'act3_title',
        'beat5',
      ]) {
        this.firedCues.add(id);
      }
      this.act3TitleTriggered = true;
      this.act3TitleDone = true;
      this.controlsHintDismissed = true;
      this.syncDerivedState(state);
    }
  }

  /** Direct state setter for automated visual QA plates (§1.4, §8.3) */
  public configurePlateState(
    plateId: string,
    state: SimulationState,
    overrides?: Partial<{
      shoreTime: number;
      partingTime: number;
      partingActive: boolean;
      partingLatched: boolean;
      walkTime: number;
      walkActive: boolean;
      pursuitTime: number;
      pursuitActive: boolean;
      closeTime: number;
      closeActive: boolean;
      furthestS: number;
      lampOn: boolean;
    }>
  ): void {
    this.reset(state);
    this.controlsHintDismissed = true;
    state.controlsHintVisible = false;

    const plate = SIGHTLINE_PLATES[plateId];
    if (plate) {
      const [ex, ey, ez] = plate.eye;
      const s = -ez;
      state.playerPos.set(ex, ground(ex, s), ez);
      state.eyePos.set(ex, ey, ez);
      state.furthestS = Math.max(state.furthestS, s);

      if (plate.lookAt) {
        const dx = plate.lookAt[0] - ex;
        const dy = plate.lookAt[1] - ey;
        const dz = plate.lookAt[2] - ez;
        const horiz = Math.hypot(dx, dz);
        state.playerHeading = Math.atan2(dx, -dz);
        state.playerPitch = Math.atan2(dy, Math.max(0.001, horiz));
      } else if (plate.lookDir) {
        state.playerHeading = plate.lookDir[0] * DEG2RAD;
        state.playerPitch = plate.lookDir[1] * DEG2RAD;
      }
    }

    // Sensible dramatic defaults per named plate
    if (plateId === 'first_breath') {
      state.shoreTime = 4.2;
      state.t = 4.2;
    } else if (plateId === 'turn_egypt') {
      state.shoreTime = 16.0;
      state.t = 16.0;
    } else if (plateId === 'staff_wind') {
      state.shoreTime = 22.0;
      state.phase = 'parting';
      state.act = 2;
      state.partingActive = true;
      state.partingTime = 6.2;
      state.t = 28.2;
    } else if (plateId === 'gates_open') {
      state.shoreTime = 22.0;
      state.phase = 'parting';
      state.act = 2;
      state.partingActive = true;
      state.partingTime = 16.2;
      state.t = 38.2;
    } else if (
      plateId === 'first_descent' ||
      plateId === 'smallness' ||
      plateId === 'cathedral' ||
      plateId === 'whale' ||
      plateId === 'first_rose'
    ) {
      state.shoreTime = 22.0;
      state.phase = 'walk';
      state.act = 2;
      state.partingLatched = true;
      state.partingTime = 18.0;
      state.walkActive = true;
      const s = -state.playerPos.z;
      state.walkTime = Math.max(12, (s + 14) / 1.55);
      state.furthestS = s;
      state.t = 40 + state.walkTime;
    } else if (plateId === 'deliverance') {
      state.shoreTime = 22.0;
      state.phase = 'pursuit';
      state.act = 3;
      state.partingLatched = true;
      state.partingTime = 18.0;
      state.walkActive = true;
      state.walkTime = 160;
      this.egyptStageProgress = 1;
      state.pursuitActive = true;
      state.pursuitTime = 10.4;
      state.lastRowS = 195;
      state.furthestS = 210;
      state.t = 210;
    } else if (plateId === 'silence') {
      state.shoreTime = 22.0;
      state.phase = 'song';
      state.act = 4;
      state.partingLatched = true;
      state.partingTime = 18.0;
      state.walkActive = true;
      state.walkTime = 180;
      this.egyptStageProgress = 1;
      state.pursuitTime = PURSUIT.CLOSING;
      state.closeActive = true;
      state.closeTime = 13.5;
      state.lastRowS = 220;
      state.furthestS = 210;
      state.t = 230;
    } else if (plateId === 'song') {
      state.shoreTime = 22.0;
      state.phase = 'song';
      state.act = 4;
      state.partingLatched = true;
      state.partingTime = 18.0;
      state.walkActive = true;
      state.walkTime = 195;
      this.egyptStageProgress = 1;
      state.pursuitTime = PURSUIT.CLOSING;
      state.closeActive = true;
      state.closeTime = 22.5;
      state.lastRowS = 225;
      state.furthestS = 210;
      state.t = 240;
    }

    if (overrides) {
      if (overrides.shoreTime !== undefined) state.shoreTime = overrides.shoreTime;
      if (overrides.partingTime !== undefined) state.partingTime = overrides.partingTime;
      if (overrides.partingActive !== undefined) state.partingActive = overrides.partingActive;
      if (overrides.partingLatched !== undefined) state.partingLatched = overrides.partingLatched;
      if (overrides.walkTime !== undefined) state.walkTime = overrides.walkTime;
      if (overrides.walkActive !== undefined) state.walkActive = overrides.walkActive;
      if (overrides.pursuitTime !== undefined) state.pursuitTime = overrides.pursuitTime;
      if (overrides.pursuitActive !== undefined) state.pursuitActive = overrides.pursuitActive;
      if (overrides.closeTime !== undefined) state.closeTime = overrides.closeTime;
      if (overrides.closeActive !== undefined) state.closeActive = overrides.closeActive;
      if (overrides.furthestS !== undefined) state.furthestS = overrides.furthestS;
      if (overrides.lampOn !== undefined) {
        state.lampOn = overrides.lampOn;
        state.lampRaise = overrides.lampOn ? 1 : 0;
      }
    }

    this.syncDerivedState(state);
  }

  public step(state: SimulationState, dt: number): { songAutoTurn: boolean } {
    let songAutoTurn = false;
    if (state.paused || state.phase === 'hub') {
      this.syncDerivedState(state);
      return { songAutoTurn };
    }

    state.dt = dt;
    state.t += dt;
    state.actTime += dt;

    const s = -state.playerPos.z;
    if (s > state.furthestS) {
      state.furthestS = s;
    }

    // Advance active caption clock
    if (this.activeCue) {
      this.activeCue.elapsed += dt;
      if (this.activeCue.elapsed >= this.activeCue.duration) {
        if (this.activeCue.cue.id === 'act3_title') {
          this.act3TitleDone = true;
        }
        this.activeCue = null;
      }
    }

    // ── Phase I: Shore ───────────────────────────────────────────────────────
    if (state.phase === 'shore') {
      state.shoreTime += dt;
      const st = state.shoreTime;

      if (st >= 0.2) this.fireOnce('act1_title', 2.7);
      if (st >= 3.3) this.fireOnce('beat1', 4.6);
      if (st >= 8.6) this.fireOnce('beat2', 5.1);
      if (st >= 14.2) {
        state.act = 2;
        this.fireOnce('act2_title', 2.7);
      }
      if (st >= 17.3) this.fireOnce('beat3', 4.3);

      // Check I -> II trigger (§7.3)
      if (st >= 22.0) {
        const toMoses = TMP_TO_MOSES.subVectors(MOSES_CHEST, state.eyePos).normalize();
        const lookDir = TMP_LOOK_DIR.set(
          Math.sin(state.playerHeading) * Math.cos(state.playerPitch),
          Math.sin(state.playerPitch),
          -Math.cos(state.playerHeading) * Math.cos(state.playerPitch)
        );
        const angleDeg = Math.acos(clamp(lookDir.dot(toMoses), -1, 1)) * (180 / Math.PI);

        const inWitnessZone =
          s >= -12.5 && Math.abs(state.playerPos.x) <= 4.5 && state.playerSpeed < 0.22;
        if (inWitnessZone && angleDeg <= 36) {
          this.witnessGazeTimer += dt;
        } else {
          this.witnessGazeTimer = Math.max(0, this.witnessGazeTimer - dt * 1.5);
        }

        if (this.witnessGazeTimer >= 1.2 || (state.guidedFraming && st >= 22.5)) {
          this.forceStartParting(state);
        } else if (st >= 28.5) {
          state.standFirmPrompt = true;
        }
      }
    }

    // ── Phase II: Parting (0..18s) ───────────────────────────────────────────
    else if (state.phase === 'parting') {
      state.partingActive = true;
      state.partingTime += dt;

      if (state.partingTime >= 11.2) {
        this.fireOnce('beat4', 6.3);
      }

      if (state.partingTime >= 18.0) {
        state.partingLatched = true;
        state.partingActive = false;
        state.phase = 'walk';
        state.actTime = 0;
        state.walkActive = true;
        state.walkTime = 0;
        if (!this.controlsHintDismissed) {
          state.controlsHintVisible = true;
          this.controlsHintTimer = 0;
        }
      }
    }

    // ── Phase III: Walk & Bluff (Dynamic Catch-Up Pacing, Round 2 §A) ────────
    else if (state.phase === 'walk' || state.phase === 'bluff') {
      state.walkActive = true;

      // Gently pace the procession forward when the visitor walks briskly ahead
      // so rear households, flock, and Moses reach the eastern shore promptly with zero long bluff wait!
      const expectedWalkTimeForPlayer = Math.max(0, (state.furthestS + 26) / 1.48);
      const aheadGap = Math.max(0, expectedWalkTimeForPlayer - state.walkTime);
      let marchRate = 1.0 + clamp(aheadGap * 0.045, 0, 1.15);
      if (state.furthestS >= 180 && (state.lastRowS < 185 || state.walkTime < 123)) {
        marchRate = Math.max(marchRate, 2.35);
      }
      state.walkTime += dt * marchRate;

      // Stage Egypt smoothly from ridge toward s=-22 under cloud cover once Israel clears west mouth
      if (state.lastRowS > 6) {
        this.egyptStageProgress = Math.min(1, this.egyptStageProgress + dt * 0.16);
      }

      if (state.controlsHintVisible) {
        this.controlsHintTimer += dt;
        if (this.controlsHintTimer >= 6.0 || state.playerSpeed > 0.35) {
          state.controlsHintVisible = false;
          this.controlsHintDismissed = true;
        }
      }

      if (s >= 193 && !this.act3TitleTriggered) {
        this.act3TitleTriggered = true;
        state.act = 3;
        this.fireOnce('act3_title', 3.2);
      }

      if (state.phase === 'walk' && s >= 203) {
        state.phase = 'bluff';
        state.actTime = 0;
        this.bluffReadyTimer = 0;
        this.lookBackGazeTimer = 0;
        this.lookBackBuffered = false;
      }

      if (state.phase === 'bluff') {
        if (s < 200) {
          // Reset readiness cleanly if player retreats back down the slope
          this.bluffReadyTimer = 0;
          this.lookBackGazeTimer = 0;
          this.lookBackBuffered = false;
          state.lookBackPrompt = false;
        } else {
          // Count west-facing gaze anywhere across the bluff (within ±45° for 0.25s) and buffer while tail clears
          const westDiff = Math.abs(angleDiffRad(Math.PI, state.playerHeading));
          if (westDiff <= 45 * DEG2RAD) {
            this.lookBackGazeTimer += dt;
            if (this.lookBackGazeTimer >= 0.25) {
              this.lookBackBuffered = true;
            }
          } else {
            this.lookBackGazeTimer = Math.max(0, this.lookBackGazeTimer - dt * 1.5);
          }

          const tailSafe = state.lastRowS >= 183;
          const mosesArrived = state.walkTime >= 122;

          if (tailSafe && mosesArrived) {
            this.egyptStageProgress = Math.min(1, this.egyptStageProgress + dt * 1.8);
            this.bluffReadyTimer += dt;

            if (this.lookBackBuffered || this.bluffReadyTimer >= 1.8) {
              this.forceStartPursuit(state);
            } else if (this.bluffReadyTimer >= 0.6) {
              state.lookBackPrompt = true;
            }
          }
        }
      }
    }

    // ── Phase IV: Tight Pursuit (0..12.5s, lance @ 10.0s, halt @ 12.4s) ──────
    else if (state.phase === 'pursuit') {
      state.walkTime += dt;
      this.egyptStageProgress = 1;
      state.pursuitActive = true;
      state.pursuitTime += dt;
      state.lookBackPrompt = false;

      if (state.pursuitTime >= PURSUIT.CLOSING) {
        state.pursuitActive = false;
        state.phase = 'closing';
        state.actTime = 0;
        state.closeActive = true;
        state.closeTime = 0;
      }
    }

    // ── Phase IV: Closing (0..14s) & Song (14s+) ─────────────────────────────
    else if (state.phase === 'closing' || state.phase === 'song') {
      state.walkTime += dt;
      state.closeActive = true;
      state.closeTime += dt;

      if (state.closeTime >= 5.4) {
        this.fireOnce('beat5', 6.4);
      }

      if (state.closeTime >= 11.1 && !this.songTurnTriggered && state.guidedFraming) {
        this.songTurnTriggered = true;
        songAutoTurn = true;
      }

      if (state.phase === 'closing' && state.closeTime >= 14.0) {
        state.phase = 'song';
        state.act = 4;
        state.actTime = 0;
      }

      if (state.closeTime >= 14.3) {
        this.fireOnce('act4_title', 3.0);
      }
      if (state.closeTime >= 21.5) {
        this.fireOnce('beat6', 7.5);
      }
    }

    this.syncDerivedState(state);
    return { songAutoTurn };
  }

  public getActiveCaption(state: SimulationState): ActiveCaption | null {
    if (!state.captionsEnabled || !this.activeCue || state.phase === 'hub') {
      return null;
    }
    const { cue, elapsed, duration } = this.activeCue;
    const fadeIn = smoothstep(0, cue.fadeIn, elapsed);
    const fadeOut = 1 - smoothstep(duration - cue.fadeOut, duration, elapsed);
    const opacity = clamp(Math.min(fadeIn, fadeOut), 0, 1);
    if (opacity <= 0.002) return null;
    return { cue, opacity };
  }

  private fireOnce(id: string, duration: number): void {
    if (this.firedCues.has(id)) return;
    const cue = BEAT_CAPTIONS[id];
    if (!cue) return;
    this.firedCues.add(id);
    this.activeCue = { cue, elapsed: 0, duration };
  }

  public syncDerivedState(state: SimulationState): void {
    state.dawn = Math.max(
      state.dawn,
      computeDawn(state.furthestS, state.pursuitTime, state.closeTime)
    );
    state.wind = computeWind(
      state.partingTime,
      state.partingActive,
      state.partingLatched,
      state.closeTime,
      state.closeActive
    );
    state.mosesPose = getMosesBlocking(
      state.partingTime,
      state.partingActive,
      state.walkTime,
      state.walkActive,
      state.closeTime,
      state.closeActive
    );
    getPillarBlocking(
      state.shoreTime,
      state.partingTime,
      state.partingActive,
      state.partingLatched,
      state.pursuitTime,
      state.pursuitActive,
      state.closeTime,
      state.closeActive,
      state.pillar
    );
    state.leadAxleS = getEgyptLeadAxleS(
      state.shoreTime,
      state.pursuitTime,
      state.pursuitActive,
      state.closeActive,
      this.egyptStageProgress
    );
    updatePhotometrics(state);
  }
}
