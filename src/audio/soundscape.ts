import { clamp, lerp, smoothstep } from '../core/math.ts';
import {
  floodAt,
  halfWidth,
  openAt,
  PURSUIT,
  type SimulationState,
} from '../core/worldContract.ts';

interface WallChannel {
  bodyFilter: BiquadFilterNode;
  sprayFilter: BiquadFilterNode;
  bodyGain: GainNode;
  sprayGain: GainNode;
  panner: StereoPannerNode;
}

interface PadVoice {
  osc: OscillatorNode;
  gain: GainNode;
}

export class SpatialSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private unlocked = false;
  private muted = false;
  private disposed = false;

  // Continuous beds
  private wallLeft: WallChannel | null = null;
  private wallRight: WallChannel | null = null;
  private windLowFilter: BiquadFilterNode | null = null;
  private windHighFilter: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windHighGain: GainNode | null = null;

  private pillarHumGain: GainNode | null = null;
  private pillarCrackleGain: GainNode | null = null;
  private pillarPanner: StereoPannerNode | null = null;
  private lampGain: GainNode | null = null;

  private chariotRumbleGain: GainNode | null = null;
  private chariotLfoGain: GainNode | null = null;
  private chariotFilter: BiquadFilterNode | null = null;
  private chariotPanner: StereoPannerNode | null = null;

  // Emotional procedural score pad
  private padFilter: BiquadFilterNode | null = null;
  private padMasterGain: GainNode | null = null;
  private padVoices: PadVoice[] = [];

  private readonly sources: AudioScheduledSourceNode[] = [];

  // Event & cadence trackers (reset cleanly on replay/jump)
  private lastPartingTime = 0;
  private lastCloseTime = 0;
  private lastPursuitTime = 0;
  private lastShoreTime = 0;
  private partingBoomFired = false;
  private closeCrashFired = false;
  private gazeChimeFired = false;
  private wheelFailFired = false;
  private nextHornTime = 4.0;
  private nextDrumTime = 18.0;
  private drumStep = 0;
  private lastStepIndex = 0;
  private wasAct1Horned = false;

  public unlock(): void {
    if (this.disposed) return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      try {
        this.ctx = new AudioCtor();
        this.buildGraph(this.ctx);
        this.unlocked = true;
      } catch {
        return;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.78, now, 0.08);
    }
  }

  private createPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    // Deterministic seed for repeatable organic texture
    let s = 141414;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s / 4294967296) * 2 - 1;
    };
    for (let i = 0; i < length; i++) {
      const white = rnd();
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private makeLoopingNoise(ctx: AudioContext, offsetSec: number): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.start(0, offsetSec % 2.8);
    this.sources.push(src);
    return src;
  }

  private buildWallChannel(ctx: AudioContext, offset: number, panInit: number): WallChannel {
    const src = this.makeLoopingNoise(ctx, offset);
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.value = 340;
    bodyFilter.Q.value = 0.9;

    const sprayFilter = ctx.createBiquadFilter();
    sprayFilter.type = 'bandpass';
    sprayFilter.frequency.value = 1480;
    sprayFilter.Q.value = 0.85;

    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.0;

    const sprayGain = ctx.createGain();
    sprayGain.gain.value = 0.0;

    const panner = ctx.createStereoPanner();
    panner.pan.value = panInit;

    src.connect(bodyFilter);
    bodyFilter.connect(bodyGain);
    bodyGain.connect(panner);

    src.connect(sprayFilter);
    sprayFilter.connect(sprayGain);
    sprayGain.connect(panner);

    panner.connect(this.compressor!);

    return { bodyFilter, sprayFilter, bodyGain, sprayGain, panner };
  }

  private buildGraph(ctx: AudioContext): void {
    this.noiseBuffer = this.createPinkNoiseBuffer(ctx);

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.78;
    this.masterGain.connect(ctx.destination);

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 3.5;
    this.compressor.attack.value = 0.02;
    this.compressor.release.value = 0.25;
    this.compressor.connect(this.masterGain);

    // 1. Stereo left & right roaring water walls
    this.wallLeft = this.buildWallChannel(ctx, 0.12, -0.85);
    this.wallRight = this.buildWallChannel(ctx, 1.37, 0.85);

    // 2. East wind (ruach)
    const windSrc = this.makeLoopingNoise(ctx, 0.65);
    this.windLowFilter = ctx.createBiquadFilter();
    this.windLowFilter.type = 'bandpass';
    this.windLowFilter.frequency.value = 260;
    this.windLowFilter.Q.value = 1.6;
    this.windLowGain = ctx.createGain();
    this.windLowGain.gain.value = 0.0;

    this.windHighFilter = ctx.createBiquadFilter();
    this.windHighFilter.type = 'bandpass';
    this.windHighFilter.frequency.value = 920;
    this.windHighFilter.Q.value = 2.8;
    this.windHighGain = ctx.createGain();
    this.windHighGain.gain.value = 0.0;

    windSrc.connect(this.windLowFilter);
    this.windLowFilter.connect(this.windLowGain);
    this.windLowGain.connect(this.compressor);

    windSrc.connect(this.windHighFilter);
    this.windHighFilter.connect(this.windHighGain);
    this.windHighGain.connect(this.compressor);

    // 3. Pillar of Fire harmonic drone + crackle
    this.pillarPanner = ctx.createStereoPanner();
    this.pillarPanner.connect(this.compressor);

    const pOsc1 = ctx.createOscillator();
    pOsc1.type = 'triangle';
    pOsc1.frequency.value = 73.42; // D2
    const pOsc2 = ctx.createOscillator();
    pOsc2.type = 'sine';
    pOsc2.frequency.value = 110.0; // A2
    const pFilter = ctx.createBiquadFilter();
    pFilter.type = 'lowpass';
    pFilter.frequency.value = 220;
    this.pillarHumGain = ctx.createGain();
    this.pillarHumGain.gain.value = 0;
    pOsc1.connect(pFilter);
    pOsc2.connect(pFilter);
    pFilter.connect(this.pillarHumGain);
    this.pillarHumGain.connect(this.pillarPanner);
    pOsc1.start();
    pOsc2.start();
    this.sources.push(pOsc1, pOsc2);

    const fireNoise = this.makeLoopingNoise(ctx, 2.04);
    const fireFilter = ctx.createBiquadFilter();
    fireFilter.type = 'bandpass';
    fireFilter.frequency.value = 1850;
    fireFilter.Q.value = 0.7;
    this.pillarCrackleGain = ctx.createGain();
    this.pillarCrackleGain.gain.value = 0;
    fireNoise.connect(fireFilter);
    fireFilter.connect(this.pillarCrackleGain);
    this.pillarCrackleGain.connect(this.pillarPanner);

    // Intimate held oil lamp whisper (slight right ear)
    const lampNoise = this.makeLoopingNoise(ctx, 0.91);
    const lampFilter = ctx.createBiquadFilter();
    lampFilter.type = 'highpass';
    lampFilter.frequency.value = 2400;
    this.lampGain = ctx.createGain();
    this.lampGain.gain.value = 0;
    const lampPan = ctx.createStereoPanner();
    lampPan.pan.value = 0.56;
    lampNoise.connect(lampFilter);
    lampFilter.connect(this.lampGain);
    this.lampGain.connect(lampPan);
    lampPan.connect(this.compressor);

    // 4. Egyptian chariot rumble (modulated by hoof/wheel cadence)
    const chSrc = this.makeLoopingNoise(ctx, 1.72);
    this.chariotFilter = ctx.createBiquadFilter();
    this.chariotFilter.type = 'lowpass';
    this.chariotFilter.frequency.value = 115;
    this.chariotFilter.Q.value = 1.4;
    this.chariotRumbleGain = ctx.createGain();
    this.chariotRumbleGain.gain.value = 0;
    this.chariotPanner = ctx.createStereoPanner();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 4.1;
    this.chariotLfoGain = ctx.createGain();
    this.chariotLfoGain.gain.value = 0.0;
    lfo.connect(this.chariotLfoGain);
    this.chariotLfoGain.connect(this.chariotRumbleGain.gain);
    lfo.start();
    this.sources.push(lfo);

    chSrc.connect(this.chariotFilter);
    this.chariotFilter.connect(this.chariotRumbleGain);
    this.chariotRumbleGain.connect(this.chariotPanner);
    this.chariotPanner.connect(this.compressor);

    // 5. Emotional procedural cello/string pad (D2, A2, F3/D3/F#3, E3/C#4, E4)
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 390;
    this.padFilter.Q.value = 0.8;
    this.padMasterGain = ctx.createGain();
    this.padMasterGain.gain.value = 0.08;
    this.padFilter.connect(this.padMasterGain);
    this.padMasterGain.connect(this.compressor);

    const baseFreqs: Array<[number, OscillatorType, number]> = [
      [73.42, 'sawtooth', -5],  // D2
      [110.0, 'sawtooth', 4],   // A2
      [146.83, 'triangle', 0],  // D3
      [174.61, 'triangle', -3], // F3 (Dorian minor 3rd -> shifts to F#3 at dawn!)
      [220.0, 'sine', 2],       // A3
      [261.63, 'sine', 0],      // C4 -> E4 / C#4 radiance at dawn
    ];
    for (const [freq, type, detune] of baseFreqs) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = 0.0;
      osc.connect(g);
      g.connect(this.padFilter);
      osc.start();
      this.sources.push(osc);
      this.padVoices.push({ osc, gain: g });
    }
  }

  private triggerSubSwell(startFreq: number, endFreq: number, duration: number, peak: number): void {
    if (!this.ctx || !this.compressor) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + duration * 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  private triggerRoarBurst(duration: number, centerFreq: number, peak: number): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(centerFreq * 1.4, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + duration);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + Math.min(0.45, duration * 0.12));
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.compressor);
    src.start(now, Math.random() * 1.5);
    src.stop(now + duration + 0.05);
  }

  /** Dry yabbashah limestone-sand footstep whisper synced to stepPhase */
  private triggerFootstep(): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1150 + Math.random() * 1100;
    filter.Q.value = 1.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055 + Math.random() * 0.025, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.compressor);
    src.start(now, Math.random() * 2.5);
    src.stop(now + 0.09);
  }

  /** Distant bronze war horn (shofar minor fifth call) */
  private triggerWarHorn(intensity: number, pan: number): void {
    if (!this.ctx || !this.compressor) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -0.9, 0.9);
    panner.connect(this.compressor);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.linearRampToValueAtTime(760, now + 0.65);
    filter.frequency.exponentialRampToValueAtTime(280, now + 2.4);
    filter.connect(panner);

    const freqs = [110.0, 164.81]; // A2 + E3 dark bronze fifth
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 0.97, now);
      osc.frequency.linearRampToValueAtTime(f, now + 0.35);
      osc.frequency.linearRampToValueAtTime(f * 0.985, now + 2.5);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.032 * intensity, now + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.55);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      osc.stop(now + 2.6);
    }
  }

  /** Chaotic wood-creak & splash when Egyptian chariot wheels bind at pursuit=18s */
  private triggerWheelCollapse(): void {
    if (!this.ctx || !this.compressor) return;
    this.triggerRoarBurst(2.2, 1600, 0.14);
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t0 = now + i * 0.22;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(290 - i * 48, t0);
      osc.frequency.exponentialRampToValueAtTime(92, t0 + 0.26);
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 540;
      f.Q.value = 3.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.055, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
      osc.connect(f);
      f.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.3);
    }
  }

  /** Radiant crystalline harmonic swell when the Morning Watch crown opens */
  private triggerGazeChime(): void {
    if (!this.ctx || !this.compressor) return;
    const now = this.ctx.currentTime;
    for (const freq of [293.66, 440.0, 587.33]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 4.8);
      osc.connect(g);
      g.connect(this.compressor);
      osc.start(now);
      osc.stop(now + 4.9);
    }
  }

  /** Warm frame-drum (toph) pulse for Miriam's Song of the Sea (§5.5) */
  private triggerTophDrum(accent: boolean, pan: number): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -0.8, 0.8);
    panner.connect(this.compressor);

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 132 : 108, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(accent ? 0.18 : 0.10, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(g);
    g.connect(panner);
    osc.start(now);
    osc.stop(now + 0.26);

    // Subtle crisp hide slap
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 1800;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.linearRampToValueAtTime(accent ? 0.04 : 0.02, now + 0.005);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    src.connect(f);
    f.connect(sg);
    sg.connect(panner);
    src.start(now, Math.random() * 2.0);
    src.stop(now + 0.06);
  }

  public update(state: SimulationState): void {
    if (this.disposed || !this.unlocked || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const s = -state.playerPos.z;
    const x = state.playerPos.x;

    // Detect chapter reset / beat jumps to re-arm one-shot cues cleanly
    if (state.partingTime < this.lastPartingTime - 0.5) this.partingBoomFired = false;
    if (state.closeTime < this.lastCloseTime - 0.5) {
      this.closeCrashFired = false;
      this.nextDrumTime = 18.0;
      this.drumStep = 0;
    }
    if (state.pursuitTime < this.lastPursuitTime - 0.5) {
      this.gazeChimeFired = false;
      this.wheelFailFired = false;
      this.nextHornTime = 1.8;
    }
    if (state.shoreTime < this.lastShoreTime - 0.5) {
      this.wasAct1Horned = false;
    }
    this.lastPartingTime = state.partingTime;
    this.lastCloseTime = state.closeTime;
    this.lastPursuitTime = state.pursuitTime;
    this.lastShoreTime = state.shoreTime;

    if (state.paused) {
      this.masterGain!.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    this.masterGain!.gain.setTargetAtTime(this.muted ? 0 : 0.78, now, 0.12);

    const isHub = state.phase === 'hub';

    // 1. Stereo left/right roaring water walls
    const sClamped = clamp(s, 0, 180);
    const hw = halfWidth(sClamped);
    const op = isHub ? 0 : openAt(sClamped, state.partingTime, state.partingLatched);
    const fl = isHub ? 0 : floodAt(sClamped, state.closeTime, state.closeActive);
    const wallActive = op * (1 - fl);
    const corridorDepth = isHub
      ? 0
      : smoothstep(-18, 6, s) * (1 - smoothstep(182, 210, s));
    const shoreWash = isHub ? 0 : 0.08 * (1 - corridorDepth) * (1 - 0.5 * state.dawn);

    const distLeft = Math.max(0.5, x + hw);
    const distRight = Math.max(0.5, hw - x);
    const proxL = clamp(1.0 - (distLeft - 1.5) / 14.0, 0.22, 1.0);
    const proxR = clamp(1.0 - (distRight - 1.5) / 14.0, 0.22, 1.0);

    // Rotate left (-X) and right (+X) wall directions by player heading
    const cosH = Math.cos(state.playerHeading);
    const panL = clamp(-cosH * 0.9, -0.95, 0.95);
    const panR = clamp(cosH * 0.9, -0.95, 0.95);

    const baseWallBody = shoreWash + wallActive * corridorDepth * 0.26;
    const baseWallSpray = wallActive * corridorDepth * 0.14;
    if (this.wallLeft && this.wallRight) {
      this.wallLeft.panner.pan.setTargetAtTime(panL, now, 0.09);
      this.wallRight.panner.pan.setTargetAtTime(panR, now, 0.09);
      this.wallLeft.bodyGain.gain.setTargetAtTime(baseWallBody * proxL, now, 0.15);
      this.wallRight.bodyGain.gain.setTargetAtTime(baseWallBody * proxR, now, 0.15);
      this.wallLeft.sprayGain.gain.setTargetAtTime(baseWallSpray * proxL, now, 0.15);
      this.wallRight.sprayGain.gain.setTargetAtTime(baseWallSpray * proxR, now, 0.15);
      this.wallLeft.bodyFilter.frequency.setTargetAtTime(280 + proxL * 240, now, 0.18);
      this.wallRight.bodyFilter.frequency.setTargetAtTime(280 + proxR * 240, now, 0.18);
    }

    // 2. East wind (ruach)
    if (this.windLowFilter && this.windHighFilter && this.windLowGain && this.windHighGain) {
      const w = isHub ? 0.06 : state.wind;
      const sweepLow = 210 + w * 240 + Math.sin(state.t * 0.43) * 45;
      const sweepHigh = 760 + w * 540 + Math.sin(state.t * 0.71 + 1.2) * 140;
      this.windLowFilter.frequency.setTargetAtTime(sweepLow, now, 0.12);
      this.windHighFilter.frequency.setTargetAtTime(sweepHigh, now, 0.12);
      this.windLowGain.gain.setTargetAtTime(w * 0.22, now, 0.15);
      this.windHighGain.gain.setTargetAtTime(w * 0.10, now, 0.15);
    }

    // 3. Parting split & closing collision one-shots
    if (state.partingActive && state.partingTime >= 2.85 && !this.partingBoomFired) {
      this.partingBoomFired = true;
      this.triggerSubSwell(62, 31, 6.2, 0.26);
      this.triggerRoarBurst(6.5, 980, 0.20);
    }
    if (state.closeActive && state.closeTime >= 4.2 && !this.closeCrashFired) {
      this.closeCrashFired = true;
      this.triggerSubSwell(74, 28, 5.4, 0.34);
      this.triggerRoarBurst(7.2, 1850, 0.28);
    }
    if (state.pursuitActive && state.pursuitTime >= PURSUIT.CHIME && !this.gazeChimeFired) {
      this.gazeChimeFired = true;
      this.triggerGazeChime();
    }
    if (state.pursuitActive && state.pursuitTime >= PURSUIT.FIRST_BIND && !this.wheelFailFired) {
      this.wheelFailFired = true;
      this.triggerWheelCollapse();
    }

    // 4. Pillar of Fire crackle & hum spatialized to pillar.foot
    if (this.pillarPanner && this.pillarHumGain && this.pillarCrackleGain) {
      if (isHub) {
        this.pillarHumGain.gain.setTargetAtTime(0, now, 0.2);
        this.pillarCrackleGain.gain.setTargetAtTime(0, now, 0.2);
      } else {
        const dx = state.pillar.foot.x - state.playerPos.x;
        const dz = state.pillar.foot.z - state.playerPos.z;
        const dist = Math.hypot(dx, dz);
        const rx = dx * Math.cos(state.playerHeading) + dz * Math.sin(state.playerHeading);
        const pan = dist > 0.1 ? clamp(rx / dist, -0.95, 0.95) : 0;
        const atten = Math.exp(-dist / 48) * (1 - state.pillar.dissolve);
        this.pillarPanner.pan.setTargetAtTime(pan, now, 0.12);
        this.pillarHumGain.gain.setTargetAtTime(0.065 * atten, now, 0.15);
        this.pillarCrackleGain.gain.setTargetAtTime(0.085 * atten, now, 0.15);
      }
    }

    // Held oil lamp delicate whisper
    if (this.lampGain) {
      const target = isHub ? 0 : state.lampRaise * 0.022 * (1 - 0.5 * state.dawn);
      this.lampGain.gain.setTargetAtTime(target, now, 0.1);
    }

    // 5. Dry yabbashah footsteps synced to stepPhase
    if (!isHub && state.playerSpeed > 0.25) {
      const stepIndex = Math.floor(state.stepPhase / Math.PI);
      if (stepIndex !== this.lastStepIndex) {
        this.lastStepIndex = stepIndex;
        this.triggerFootstep();
      }
    }

    // 6. Egyptian war horns & chariot rumble
    if (this.chariotRumbleGain && this.chariotPanner && this.chariotLfoGain) {
      if (state.phase === 'shore' && state.shoreTime >= 3.2 && !this.wasAct1Horned) {
        this.wasAct1Horned = true;
        this.triggerWarHorn(0.65, -0.15);
      }
      if (state.pursuitActive && state.pursuitTime < PURSUIT.HALT) {
        const distToAxle = Math.abs(s - state.leadAxleS);
        const proximity = clamp(1.0 - distToAxle / 195.0, 0.08, 1.0);
        const stallFade = 1 - smoothstep(PURSUIT.FIRST_BIND, PURSUIT.HALT, state.pursuitTime);
        this.chariotRumbleGain.gain.setTargetAtTime(0.18 * proximity * stallFade, now, 0.15);
        this.chariotLfoGain.gain.setTargetAtTime(0.09 * proximity * stallFade, now, 0.15);
        // Behind player (west) pans dynamically relative to gaze
        const pan = clamp(Math.sin(state.playerHeading) * 0.65, -0.85, 0.85);
        this.chariotPanner.pan.setTargetAtTime(pan, now, 0.15);

        if (state.pursuitTime < PURSUIT.GAZE_OPEN_START && state.pursuitTime >= this.nextHornTime) {
          this.triggerWarHorn(0.55 + proximity * 0.45, pan);
          this.nextHornTime = state.pursuitTime + 4.2;
        }
      } else {
        const shoreRumble = state.phase === 'shore' ? smoothstep(3.0, 12.0, state.shoreTime) * 0.045 : 0;
        this.chariotRumbleGain.gain.setTargetAtTime(shoreRumble, now, 0.2);
        this.chariotLfoGain.gain.setTargetAtTime(shoreRumble * 0.5, now, 0.2);
      }
    }

    // 7. Emotional swelling procedural score (Dorian midnight -> open fifths -> sunlit Dmaj7!)
    if (this.padFilter && this.padVoices.length === 6) {
      const d = state.dawn;
      const openLift = isHub ? 0 : smoothstep(0, 16, state.partingLatched ? 16 : state.partingTime);
      const songLift = state.closeActive ? smoothstep(12, 22, state.closeTime) : 0;

      // Filter breathes warmly brighter from night into dawn
      const cutoff = isHub
        ? 310 + Math.sin(state.t * 0.22) * 35
        : lerp(340, 1080, d) + openLift * 150 + Math.sin(state.t * 0.18) * 30;
      this.padFilter.frequency.setTargetAtTime(cutoff, now, 0.25);

      // Voice 0 (D2), Voice 1 (A2), Voice 2 (D3), Voice 3 (F3 -> F#3), Voice 4 (A3), Voice 5 (C4 -> C#4)
      const thirdFreq = lerp(174.61, 185.0, smoothstep(0.35, 0.85, d)); // F3 -> F#3
      const sevFreq = lerp(261.63, 277.18, smoothstep(0.45, 0.9, d));   // C4 -> C#4
      this.padVoices[3].osc.frequency.setTargetAtTime(thirdFreq, now, 0.8);
      this.padVoices[5].osc.frequency.setTargetAtTime(sevFreq, now, 0.8);

      const levelBase = isHub ? 0.055 : 0.072;
      this.padVoices[0].gain.gain.setTargetAtTime(levelBase * (1 + songLift * 0.3), now, 0.4);
      this.padVoices[1].gain.gain.setTargetAtTime(levelBase * (0.78 + openLift * 0.35), now, 0.4);
      this.padVoices[2].gain.gain.setTargetAtTime(levelBase * (0.28 + openLift * 0.45), now, 0.4);
      this.padVoices[3].gain.gain.setTargetAtTime(levelBase * (isHub ? 0.25 : 0.2 + d * 0.55), now, 0.5);
      this.padVoices[4].gain.gain.setTargetAtTime(levelBase * (0.15 + openLift * 0.38 + songLift * 0.25), now, 0.5);
      this.padVoices[5].gain.gain.setTargetAtTime(levelBase * (0.0 + d * 0.42), now, 0.6);

      // Miriam's Song of the Sea frame-drum (toph) starting at closeTime >= 18s (§5.5)
      if (state.closeActive && state.closeTime >= this.nextDrumTime) {
        const isAccent = this.drumStep % 4 === 0;
        const pan = this.drumStep % 2 === 0 ? -0.35 : 0.28;
        this.triggerTophDrum(isAccent, pan);
        // Gentle heartbeat cadence ~ 3.2s dance phrase (alternating 0.8s / 0.8s / 1.6s feel)
        const intervals = [0.78, 0.78, 0.84, 0.80];
        this.nextDrumTime = state.closeTime + intervals[this.drumStep % intervals.length];
        this.drumStep++;
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Already stopped
      }
    }
    this.sources.length = 0;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
