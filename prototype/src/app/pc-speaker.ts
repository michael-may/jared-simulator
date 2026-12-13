import { Injectable, OnDestroy } from '@angular/core';

/**
 * The IBM PC's internal speaker, as far as we need it.
 *
 * The machine's beeper was a single square-wave voice driven on and off: no
 * envelope, no filter, no pitch glide, and it clicked when it started and
 * stopped. Everything here exists to keep that character, which is why the
 * obvious "polished" moves are deliberately absent:
 *
 *  - a gain ramp in or out would make it sound like a phone notification, which
 *    is the one thing this must not be;
 *  - `sine` or `triangle` is warm, and warmth is what makes audio feel modern;
 *  - two voices at once reads as music, and music implies a soundtrack we do not
 *    have. The real POST beeped once.
 *
 * So: a square oscillator, hard gate, one note at a time, and short enough that a
 * player who is reading mail does not flinch.
 */

/**
 * The arrival chime: three notes climbing.
 *
 * Ascending rather than the descending `di-dah` of a PC error tone, because an
 * error tone is a punishment — the player has just been told rent is held while
 * they're in debt, and the next letter is a way forward. It is the same idea as
 * a modem handshake, which is to say: the sound of a machine paying attention.
 */
const CHIME_NOTES: readonly [hz: number, ms: number][] = [
  [1318, 70], // E6
  [1760, 70], // A6
  [2637, 120], // E7 — lands high and thin, the way a beeper sounds at the top of its range
];

/** Gap between notes. Long enough to read as three distinct beeps, not one warble. */
const NOTE_GAP_MS = 25;

/** Beeper volume. Low — a system beep is a chirp, and this plays over the drone. */
const CHIME_VOLUME = 0.06;

/** Beeper square-wave duty is 50%, which is exactly what `square` gives us. */
const WAVEFORM: OscillatorType = 'square';

/**
 * Sits outside Angular's change detection: it makes no signal any template
 * reads, it just schedules audio. Injected wherever a presentation layer needs
 * to make a noise.
 */
@Injectable({ providedIn: 'root' })
export class PcSpeaker implements OnDestroy {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private readonly onGesture = (): void => {
    // One-time: the AudioContext is only allowed to start after a user gesture,
    // and mail can arrive from the clock with no click anywhere near it. Waking
    // the context on the first click or keypress means a chime triggered later by
    // a scheduled rule is not silently dropped.
    if (this.unlocked) return;
    this.unlocked = true;
    this.ensure();
  };

  constructor() {
    window.addEventListener('pointerdown', this.onGesture, { once: true });
    window.addEventListener('keydown', this.onGesture, { once: true });
  }

  /**
   * Announce mail in the inbox. No-ops when the machine has no speaker: headless
   * test runs and browsers without Web Audio should not throw, because the
   * alternative is a broken smoke suite over a missing sound.
   */
  chime(): void {
    const ctx = this.ensure();
    if (!ctx || ctx.state !== 'running') return;
    let at = ctx.currentTime;
    for (const [hz, ms] of CHIME_NOTES) {
      this.beep(ctx, hz, ms / 1000, at);
      at += (ms + NOTE_GAP_MS) / 1000;
    }
  }

  private beep(ctx: AudioContext, hz: number, seconds: number, at: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = WAVEFORM;
    osc.frequency.value = hz;
    // Hard gate, one instant in and one instant out: `setValueAtTime` rather than
    // `linearRampToValueAtTime`, because a ramp is an envelope and an envelope is
    // not a beeper. The click at each end is part of the instrument.
    gain.gain.setValueAtTime(0, at);
    gain.gain.setValueAtTime(CHIME_VOLUME, at);
    gain.gain.setValueAtTime(CHIME_VOLUME, at + seconds);
    gain.gain.setValueAtTime(0, at + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + seconds);
  }

  /** Lazily create + resume the context; null when Web Audio is unavailable. */
  private ensure(): AudioContext | null {
    if (!this.ctx) {
      const w = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const Ctor = w.AudioContext ?? w.webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    // suspended until a gesture; resume is idempotent and cheap to re-request
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  ngOnDestroy(): void {
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    void this.ctx?.close();
  }
}