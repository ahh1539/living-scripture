import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-500-italic.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/source-sans-3/latin-400.css';
import '@fontsource/source-sans-3/latin-600.css';
import '../styles/main.css';

import { clamp, smoothstep } from '../core/math.ts';
import {
  BEAT_CAPTIONS,
  HUB_COPY,
  type CaptionCue,
  type SimulationState,
} from '../core/worldContract.ts';
import type { HubChapterIndex } from '../hub/observatoryHub.ts';

export type BeatJumpTarget = 'shore' | 'parting' | 'crossing' | 'morning_watch';

export interface UICallbacks {
  onFocusChapter?: (index: HubChapterIndex) => void;
  onEnterChapter?: () => void;
  onResume?: () => void;
  onTogglePause?: () => void;
  onToggleFullscreen?: () => void;
  onToggleCaptions?: () => void;
  onToggleReducedMotion?: () => void;
  onToggleGuidedFraming?: () => void;
  onToggleMute?: () => void;
  onToggleAutoPace?: () => void;
  onToggleLamp?: () => void;
  onJumpBeat?: (beat: BeatJumpTarget) => void;
  onRestartChapter?: () => void;
  onReturnToHub?: () => void;
}

interface CueWindow {
  cue: CaptionCue;
  opacity: number;
}

function envelopeOpacity(
  clock: number,
  start: number,
  end: number,
  fadeIn: number,
  fadeOut: number
): number {
  if (clock < start || clock > end) return 0;
  const inO = fadeIn > 0 ? smoothstep(start, start + fadeIn, clock) : 1;
  const outO = fadeOut > 0 ? 1 - smoothstep(end - fadeOut, end, clock) : 1;
  return clamp(Math.min(inO, outO), 0, 1);
}

export class MinimalUI {
  private readonly root: HTMLElement;
  private readonly callbacks: UICallbacks;

  // Hub elements
  private readonly hubEl: HTMLElement;
  private readonly chapterBtns: HTMLButtonElement[] = [];
  private readonly emblemHits: HTMLButtonElement[] = [];
  private readonly teaserLabelEl: HTMLElement;
  private readonly teaserRefEl: HTMLElement;
  private readonly teaserBodyEl: HTMLElement;
  private readonly enterBtn: HTMLButtonElement;
  private readonly comingSoonEl: HTMLElement;

  // Iris dissolve overlay
  private readonly irisEl: HTMLElement;

  // Narrative layer
  private readonly narrativeEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly poetryEl: HTMLElement;
  private readonly controlsHintEl: HTMLElement;
  private readonly contextPromptEl: HTMLElement;

  // Corner icons
  private readonly muteBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly fullscreenBtn = document.createElement('button');
  private readonly fullscreenRow = document.createElement('button');
  private readonly syncFullscreen = () => {
    const active = Boolean(document.fullscreenElement);
    const label = active ? 'Exit Fullscreen' : 'Fullscreen';
    this.fullscreenRow.textContent = label;
    this.fullscreenBtn.title = label;
    this.fullscreenBtn.setAttribute('aria-label', label);
    const path = active
      ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6'
      : 'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6';
    this.fullscreenBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  };

  // Pause overlay
  private readonly pauseEl: HTMLElement;
  private readonly pauseCaptionsState: HTMLElement;
  private readonly pauseReducedState: HTMLElement;
  private readonly pauseGuidedState: HTMLElement;
  private readonly pauseAudioState: HTMLElement;
  private readonly pauseAutoState: HTMLElement;
  private readonly pauseLampState: HTMLElement;

  private focusedChapter: HubChapterIndex = 0;
  private hubActive = true;
  private muted: boolean | undefined;

  // Once-per-run cue tracking (§7.3)
  private act3Triggered = false;
  private act3TriggerTime = -1;
  private beat4Finished = false;
  private controlsHintStart = -1;
  private controlsHintDismissed = false;
  private currentTitleId = '';
  private currentPoetryId = '';

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(root: HTMLElement, callbacks: UICallbacks = {}) {
    this.root = root;
    this.callbacks = callbacks;

    // ── Observatory Hub ──────────────────────────────────────────────────
    this.hubEl = document.createElement('section');
    this.hubEl.className = 'ls-hub';
    this.hubEl.setAttribute('aria-label', 'Living Scripture Observatory');

    const header = document.createElement('h1');
    header.className = 'ls-hub-header ls-gold';
    header.textContent = HUB_COPY.header;
    this.hubEl.appendChild(header);

    const subtitle = document.createElement('p');
    subtitle.className = 'ls-hub-subtitle';
    subtitle.textContent = HUB_COPY.subtitle;
    this.hubEl.appendChild(subtitle);

    const chaptersWrap = document.createElement('div');
    chaptersWrap.className = 'ls-hub-chapters';

    // Create buttons in visual left-to-right order (II, I, III) for clean tabbing
    const visualOrder: HubChapterIndex[] = [1, 0, 2];
    for (const idx of visualOrder) {
      const ch = HUB_COPY.chapters[idx];

      // Invisible clickable hitbox directly over 3D constellation emblem
      const hit = document.createElement('button');
      hit.type = 'button';
      hit.className = 'ls-hub-emblem-hit ls-focusable';
      hit.dataset.chapter = String(idx);
      hit.setAttribute(
        'aria-label',
        `${ch.chapterLabel}. ${ch.citationStatus}. ${ch.title}`
      );
      hit.addEventListener('pointerenter', () => this.focusChapter(idx));
      hit.addEventListener('focus', () => this.focusChapter(idx));
      hit.addEventListener('click', () => {
        this.focusChapter(idx);
        if (ch.playable) {
          this.callbacks.onEnterChapter?.();
        }
      });
      chaptersWrap.appendChild(hit);
      this.emblemHits[idx] = hit;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ls-hub-chapter-btn ls-focusable';
      btn.dataset.chapter = String(idx);
      btn.setAttribute(
        'aria-label',
        `${ch.chapterLabel}. ${ch.citationStatus}. ${ch.title}`
      );
      const romanSpan = document.createElement('span');
      romanSpan.className = 'ls-hub-roman';
      romanSpan.textContent = ch.roman;
      const titleSpan = document.createElement('span');
      titleSpan.className = 'ls-hub-title';
      titleSpan.textContent = ch.title;
      btn.append(romanSpan, titleSpan);

      btn.addEventListener('pointerenter', () => this.focusChapter(idx));
      btn.addEventListener('focus', () => this.focusChapter(idx));
      btn.addEventListener('click', () => {
        this.focusChapter(idx);
        if (ch.playable) {
          this.callbacks.onEnterChapter?.();
        }
      });
      chaptersWrap.appendChild(btn);
      this.chapterBtns[idx] = btn;
    }
    this.hubEl.appendChild(chaptersWrap);

    const teaser = document.createElement('div');
    teaser.className = 'ls-hub-teaser';
    teaser.setAttribute('aria-live', 'polite');

    this.teaserLabelEl = document.createElement('p');
    this.teaserLabelEl.className = 'ls-hub-teaser-label';
    this.teaserRefEl = document.createElement('p');
    this.teaserRefEl.className = 'ls-hub-teaser-ref';
    this.teaserBodyEl = document.createElement('p');
    this.teaserBodyEl.className = 'ls-hub-teaser-body';
    teaser.append(this.teaserLabelEl, this.teaserRefEl, this.teaserBodyEl);
    this.hubEl.appendChild(teaser);

    const actionWrap = document.createElement('div');
    actionWrap.className = 'ls-hub-action-wrap';

    this.enterBtn = document.createElement('button');
    this.enterBtn.type = 'button';
    this.enterBtn.className = 'ls-hub-enter-btn ls-focusable';
    this.enterBtn.textContent = 'Enter';
    this.enterBtn.setAttribute('aria-label', 'Enter Chapter I — Moses & the Sea of Reeds');
    this.enterBtn.addEventListener('click', () => {
      if (this.focusedChapter === 0) {
        this.callbacks.onEnterChapter?.();
      }
    });

    this.comingSoonEl = document.createElement('span');
    this.comingSoonEl.className = 'ls-hub-coming-soon';
    this.comingSoonEl.textContent = 'Coming Soon';
    this.comingSoonEl.style.display = 'none';

    actionWrap.append(this.enterBtn, this.comingSoonEl);
    this.hubEl.appendChild(actionWrap);
    this.root.appendChild(this.hubEl);

    // ── Iris Dissolve Overlay ───────────────────────────────────────────
    this.irisEl = document.createElement('div');
    this.irisEl.className = 'ls-iris-overlay';
    this.root.appendChild(this.irisEl);

    // ── Narrative Layer ─────────────────────────────────────────────────
    this.narrativeEl = document.createElement('div');
    this.narrativeEl.className = 'ls-narrative is-hidden';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'ls-caption-slot ls-caption-title ls-gold';
    this.titleEl.setAttribute('aria-live', 'polite');

    this.poetryEl = document.createElement('div');
    this.poetryEl.className = 'ls-caption-slot ls-caption-poetry ls-gold';
    this.poetryEl.setAttribute('aria-live', 'polite');

    this.controlsHintEl = document.createElement('div');
    this.controlsHintEl.className = 'ls-controls-hint';
    this.controlsHintEl.textContent =
      'WASD to walk · Mouse to look · P to walk with the procession · L for lamp';

    this.contextPromptEl = document.createElement('div');
    this.contextPromptEl.className = 'ls-context-prompt';

    this.narrativeEl.append(
      this.titleEl,
      this.poetryEl,
      this.controlsHintEl,
      this.contextPromptEl
    );
    this.root.appendChild(this.narrativeEl);

    // ── Corner Icon Controls (Sound + Pause) ────────────────────────────
    const corners = document.createElement('div');
    corners.className = 'ls-corner-controls ls-corner-actions';

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'ls-icon-btn ls-focusable';
    this.muteBtn.setAttribute('aria-label', 'Toggle audio mute');
    this.muteBtn.addEventListener('click', () => this.callbacks.onToggleMute?.());
    this.updateMuteIcon(false);

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'ls-icon-btn ls-focusable';
    this.pauseBtn.setAttribute('aria-label', 'Pause menu (Escape)');
    this.pauseBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="7" y1="6" x2="7" y2="18"/><line x1="17" y1="6" x2="17" y2="18"/></svg>';
    this.pauseBtn.addEventListener('click', () => this.callbacks.onTogglePause?.());

    corners.append(this.muteBtn, this.pauseBtn);
    this.root.appendChild(corners);

    // ── Quiet Dark-Wash Pause Overlay ───────────────────────────────────
    this.pauseEl = document.createElement('div');
    this.pauseEl.className = 'ls-pause';
    this.pauseEl.setAttribute('role', 'dialog');
    this.pauseEl.setAttribute('aria-modal', 'true');
    this.pauseEl.setAttribute('aria-label', 'Living Scripture Menu');

    const inner = document.createElement('div');
    inner.className = 'ls-pause-inner';

    const pTitle = document.createElement('h2');
    pTitle.className = 'ls-pause-heading ls-gold';
    pTitle.textContent = 'Living Scripture';

    const pRef = document.createElement('p');
    pRef.className = 'ls-pause-ref';
    pRef.textContent = 'Chapter I · Exodus 14–15';

    const resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'ls-pause-primary ls-focusable';
    resumeBtn.textContent = 'Resume';
    resumeBtn.addEventListener('click', () => this.callbacks.onResume?.());

    const list = document.createElement('div');
    list.className = 'ls-pause-list';
    if (document.fullscreenEnabled && callbacks.onToggleFullscreen) {
      this.fullscreenBtn.className = 'ls-icon-btn ls-focusable';
      this.fullscreenRow.className = 'ls-pause-row ls-focusable';
      for (const button of [this.fullscreenBtn, this.fullscreenRow]) {
        button.type = 'button';
        button.addEventListener('click', callbacks.onToggleFullscreen);
      }
      corners.append(this.fullscreenBtn);
      list.append(this.fullscreenRow);
      document.addEventListener('fullscreenchange', this.syncFullscreen);
      this.syncFullscreen();
    }

    const makeToggle = (label: string, onClick: () => void): HTMLElement => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ls-pause-row ls-focusable';
      const lbl = document.createElement('span');
      lbl.textContent = label;
      const st = document.createElement('span');
      st.className = 'ls-pause-state';
      row.append(lbl, st);
      row.addEventListener('click', onClick);
      list.appendChild(row);
      return st;
    };

    this.pauseCaptionsState = makeToggle('Captions', () =>
      this.callbacks.onToggleCaptions?.()
    );
    this.pauseReducedState = makeToggle('Reduced Motion', () =>
      this.callbacks.onToggleReducedMotion?.()
    );
    this.pauseGuidedState = makeToggle('Guided Framing', () =>
      this.callbacks.onToggleGuidedFraming?.()
    );
    this.pauseAudioState = makeToggle('Audio', () =>
      this.callbacks.onToggleMute?.()
    );
    this.pauseAutoState = makeToggle('Walk with Procession (P)', () =>
      this.callbacks.onToggleAutoPace?.()
    );
    this.pauseLampState = makeToggle('Held Lamp (L)', () =>
      this.callbacks.onToggleLamp?.()
    );

    const beats = document.createElement('div');
    beats.className = 'ls-pause-beats';
    const beatDefs: ReadonlyArray<{ label: string; id: BeatJumpTarget }> = [
      { label: 'Shore', id: 'shore' },
      { label: 'Parting', id: 'parting' },
      { label: 'Crossing', id: 'crossing' },
      { label: 'Morning Watch', id: 'morning_watch' },
    ];
    for (const b of beatDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ls-pause-link ls-focusable';
      btn.textContent = b.label;
      btn.addEventListener('click', () => this.callbacks.onJumpBeat?.(b.id));
      beats.appendChild(btn);
    }

    const footer = document.createElement('div');
    footer.className = 'ls-pause-footer';

    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'ls-pause-link ls-focusable';
    restartBtn.textContent = 'Restart Chapter';
    restartBtn.addEventListener('click', () => this.callbacks.onRestartChapter?.());

    const hubBtn = document.createElement('button');
    hubBtn.type = 'button';
    hubBtn.className = 'ls-pause-link ls-focusable';
    hubBtn.textContent = 'Constellations';
    hubBtn.addEventListener('click', () => this.callbacks.onReturnToHub?.());

    footer.append(restartBtn, hubBtn);
    inner.append(pTitle, pRef, resumeBtn, list, beats, footer);
    this.pauseEl.appendChild(inner);
    this.root.appendChild(this.pauseEl);

    // Keyboard navigation for Observatory Hub
    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.hubActive) return;
      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        // Visual order: II (1) ← I (0) → III (2)
        if (this.focusedChapter === 0) this.focusChapter(1);
        else if (this.focusedChapter === 2) this.focusChapter(0);
        this.chapterBtns[this.focusedChapter].focus();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (this.focusedChapter === 0) this.focusChapter(2);
        else if (this.focusedChapter === 1) this.focusChapter(0);
        this.chapterBtns[this.focusedChapter].focus();
      } else if (e.code === 'Escape') {
        if (this.focusedChapter !== 0) {
          e.preventDefault();
          this.focusChapter(0);
          this.chapterBtns[0]?.focus();
        }
      } else if (e.code === 'Enter') {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag !== 'BUTTON' && this.focusedChapter === 0) {
          e.preventDefault();
          this.callbacks.onEnterChapter?.();
        }
      }
    };
    window.addEventListener('keydown', this.onKeyDownBound);

    this.focusChapter(0);
  }

  private updateMuteIcon(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.muteBtn.innerHTML = muted
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 010 7"/><path d="M19 5a9.5 9.5 0 010 14"/></svg>';
  }

  public focusChapter(index: HubChapterIndex): void {
    this.focusedChapter = index;
    const ch = HUB_COPY.chapters[index];
    this.teaserLabelEl.textContent = ch.chapterLabel;
    this.teaserRefEl.textContent = ch.citationStatus;
    this.teaserBodyEl.textContent = ch.teaser;

    for (let i = 0; i < 3; i++) {
      this.chapterBtns[i]?.classList.toggle('is-focused', i === index);
      this.chapterBtns[i]?.setAttribute('aria-pressed', i === index ? 'true' : 'false');
    }

    if (ch.playable) {
      this.enterBtn.style.display = '';
      this.comingSoonEl.style.display = 'none';
    } else {
      this.enterBtn.style.display = 'none';
      this.comingSoonEl.style.display = '';
    }
    this.callbacks.onFocusChapter?.(index);
  }

  public setIrisOpacity(opacity: number, reducedMotion = false): void {
    this.irisEl.classList.toggle('is-reduced-motion', reducedMotion);
    this.irisEl.style.opacity = String(clamp(opacity, 0, 1));
  }

  public notifyInput(): void {
    if (this.controlsHintStart >= 0 && !this.controlsHintDismissed) {
      this.controlsHintDismissed = true;
    }
  }

  public resetRun(): void {
    this.act3Triggered = false;
    this.act3TriggerTime = -1;
    this.beat4Finished = false;
    this.controlsHintStart = -1;
    this.controlsHintDismissed = false;
    this.currentTitleId = '';
    this.currentPoetryId = '';
    this.titleEl.style.opacity = '0';
    this.poetryEl.style.opacity = '0';
  }

  private evaluateActiveCue(state: SimulationState): CueWindow | null {
    const s = -state.playerPos.z;
    if (!this.act3Triggered && (s >= 193 || state.furthestS >= 193)) {
      this.act3Triggered = true;
      this.act3TriggerTime = state.t;
    }
    if (state.partingActive && state.partingTime >= 17.5) {
      this.beat4Finished = true;
    }

    const candidates: CueWindow[] = [];
    const pushCue = (id: string, clock: number, start: number, end: number) => {
      const cue = BEAT_CAPTIONS[id];
      const op = envelopeOpacity(clock, start, end, cue.fadeIn, cue.fadeOut);
      if (op > 0.002) {
        candidates.push({ cue, opacity: op });
      }
    };

    // §7.3 exact timing table
    if (!state.partingActive && !state.partingLatched) {
      pushCue('act1_title', state.shoreTime, 0.2, 2.9);
      pushCue('beat1', state.shoreTime, 3.3, 7.9);
      pushCue('beat2', state.shoreTime, 8.6, 13.7);
      pushCue('act2_title', state.shoreTime, 14.2, 16.9);
      pushCue('beat3', state.shoreTime, 17.3, 21.6);
    }

    if (state.partingActive && !state.walkActive) {
      pushCue('beat4', state.partingTime, 11.2, 17.5);
    }

    if (this.act3Triggered && this.act3TriggerTime >= 0) {
      pushCue('act3_title', state.t, this.act3TriggerTime, this.act3TriggerTime + 3.2);
    }

    if (state.closeActive) {
      pushCue('beat5', state.closeTime, 5.4, 11.8);
      pushCue('act4_title', state.closeTime, 14.3, 17.3);
      pushCue('beat6', state.closeTime, 21.5, 29.0);
    }

    if (candidates.length === 0) return null;
    // Never show title and poetry simultaneously (§7.1)
    candidates.sort((a, b) => b.opacity - a.opacity);
    return candidates[0];
  }

  public update(state: SimulationState, preferUpperZone = false): void {
    const isHub = state.phase === 'hub';
    this.hubActive = isHub;
    this.hubEl.classList.toggle('is-hidden', !isHub);
    this.narrativeEl.classList.toggle('is-hidden', isHub);
    this.pauseBtn.style.display = isHub ? 'none' : '';
    this.fullscreenBtn.style.display = isHub ? '' : 'none';

    this.updateMuteIcon(state.muted);

    // Pause menu state sync
    this.pauseEl.classList.toggle('is-open', !isHub && state.paused);
    if (state.paused) {
      this.pauseCaptionsState.textContent = state.captionsEnabled ? 'On' : 'Off';
      this.pauseReducedState.textContent = state.reducedMotion ? 'On' : 'Off';
      this.pauseGuidedState.textContent = state.guidedFraming ? 'On' : 'Off';
      this.pauseAudioState.textContent = state.muted ? 'Muted' : 'On';
      this.pauseAutoState.textContent = state.autoPace ? 'On' : 'Off';
      this.pauseLampState.textContent = state.lampOn ? 'Lit' : 'Lowered';
    }

    if (isHub) return;

    this.poetryEl.classList.toggle('is-upper-zone', preferUpperZone);

    // Active caption
    if (!state.captionsEnabled) {
      this.titleEl.style.opacity = '0';
      this.poetryEl.style.opacity = '0';
    } else {
      const active = this.evaluateActiveCue(state);
      if (!active) {
        this.titleEl.style.opacity = '0';
        this.poetryEl.style.opacity = '0';
      } else if (active.cue.type === 'title') {
        if (this.currentTitleId !== active.cue.id) {
          this.currentTitleId = active.cue.id;
          this.titleEl.textContent = active.cue.text;
        }
        this.titleEl.style.opacity = active.opacity.toFixed(3);
        this.poetryEl.style.opacity = '0';
      } else {
        if (this.currentPoetryId !== active.cue.id) {
          this.currentPoetryId = active.cue.id;
          this.poetryEl.textContent = active.cue.text;
        }
        this.poetryEl.style.opacity = active.opacity.toFixed(3);
        this.titleEl.style.opacity = '0';
      }
    }

    // Whisper-quiet first-play control hint (after beat 4 or flagged by state, lasts 5s or until input)
    if (
      (this.beat4Finished || state.controlsHintVisible) &&
      this.controlsHintStart < 0 &&
      !this.controlsHintDismissed
    ) {
      this.controlsHintStart = state.t;
    }
    const hintOpen =
      this.controlsHintStart >= 0 &&
      !this.controlsHintDismissed &&
      state.t - this.controlsHintStart < 5.0;
    this.controlsHintEl.classList.toggle('is-visible', hintOpen);

    // Contextual Stand firm / Look back prompt
    if (state.standFirmPrompt) {
      this.contextPromptEl.textContent = 'Stand firm — Press Enter';
      this.contextPromptEl.classList.add('is-visible');
    } else if (state.lookBackPrompt) {
      this.contextPromptEl.textContent = 'Look back — Press Enter';
      this.contextPromptEl.classList.add('is-visible');
    } else {
      this.contextPromptEl.classList.remove('is-visible');
    }
  }

  public dispose(): void {
    document.removeEventListener('fullscreenchange', this.syncFullscreen);
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.hubEl.remove();
    this.irisEl.remove();
    this.narrativeEl.remove();
    this.pauseEl.remove();
    this.muteBtn.parentElement?.remove();
  }
}
