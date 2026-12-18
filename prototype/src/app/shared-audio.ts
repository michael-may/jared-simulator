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

  /** The live context, or null when Web Audio is unavailable. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Create (once) and resume. Idempotent; safe to call from any gesture. */
  ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    }
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    // Debug handle (prototype convention, cf. __engine/__warehouse).
    (window as unknown as { __sharedAudio?: AudioContext }).__sharedAudio = this.ctx;
    if (this.ctx.state !== 'running') void this.ctx.resume();
    return this.ctx;
  }
}