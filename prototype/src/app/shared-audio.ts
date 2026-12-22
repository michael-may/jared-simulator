import { Injectable } from '@angular/core';

/**
 * The app's ONE AudioContext.
 *
 * Safari is famously shaky with multiple AudioContexts on a page: a playtest
 * found the minimal single-context beep page audible while the game page —
 * three contexts alive (speaker, tune, a throwaway test context) — was dead
 * silent with every context reporting `running` and the tab showing two audio
 * indicators. One context also means one clock for the tune, the mail chime and
 * the door sounds, which is what the architecture wanted anyway.
 *
 * Lazily created on first need, which is always inside a user gesture (the
 * boot gate keydown, the speaker's gesture listener, the pointer-lock click) —
 * what Safari's autoplay policy demands.
 */
@Injectable({ providedIn: 'root' })
export class SharedAudio {
  private ctx: AudioContext | null = null;
  /** Set by `pause()`. `ensure()` has to respect it — see below. */
  private wantPaused = false;

  /** The live context, or null when Web Audio is unavailable. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /**
   * Silences EVERYTHING at once, and stays silenced.
   *
   * One suspend on the shared context covers the whole board — the desk bed, the warehouse
   * bed, the beeper, the door squeak, the CRT collapse — which is the point of having one
   * context. No service has to learn what pause means.
   *
   * It does not disturb the beat grid, because the grid schedules against `ctx.currentTime`,
   * which stops advancing while suspended: the lookahead pump simply stops queueing, and on
   * resume it picks up where the audio clock left off. A scheduler driven from `setTimeout`
   * alone would pile up every missed beat and fire it at once on resume.
   */
  pause(): void {
    this.wantPaused = true;
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  /** Undo `pause()`. Idempotent; safe from a listener that fires on every change. */
  unpause(): void {
    this.wantPaused = false;
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  get paused(): boolean {
    return this.wantPaused;
  }

  /** Create (once) and resume. Idempotent; safe to call from any gesture. */
  ensure(): AudioContext | null {
    if (this.ctx) {
      // The guard matters as much as `pause()` itself: three services call `ensure()` on
      // first need, and it resumes a suspended context by design. Without this, the first
      // thing to touch audio after a pause would UN-pause it — so anything started while
      // paused comes up muted instead of audible.
      if (this.ctx.state === 'suspended' && !this.wantPaused) void this.ctx.resume();
      return this.ctx;
    }
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    // A pause has to be an invariant, not a coincidence of nothing calling resume. Five other
    // places resume this context directly — the beeper's and the CRT's resume-then-play chains,
    // the title tune's keypress nudge, the pointer-lock click. None of them can fire while the
    // window is blurred, which is when a pause comes from, so the old code was unreached rather
    // than wrong. This makes it wrong-by-construction instead: if the context ever finds itself
    // running under a pause, it is put back. `wantPaused` is the only thing that decides.
    this.ctx.onstatechange = () => {
      if (this.wantPaused && this.ctx?.state === 'running') void this.ctx.suspend();
    };
    // Debug handle (prototype convention, cf. __engine/__warehouse).
    (window as unknown as { __sharedAudio?: AudioContext }).__sharedAudio = this.ctx;
    if (this.ctx.state !== 'running' && !this.wantPaused) void this.ctx.resume();
    // A context BUILT while paused has to come up suspended: `new AudioContext()` starts
    // running, so a pause that happened before the context existed would otherwise apply
    // only to everything that already did.
    if (this.wantPaused && this.ctx.state === 'running') void this.ctx.suspend();
    return this.ctx;
  }
}