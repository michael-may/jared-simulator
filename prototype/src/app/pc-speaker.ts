import { Injectable, OnDestroy } from '@angular/core';
import { AudioVolume } from './audio-volume';
import { SharedAudio } from './shared-audio';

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

/**
 * The two answers a command can get.
 *
 * A desk keypress either does the thing or is told no, and until now both arrived
 * as text on row 24 — so the ear had no way to tell them apart without reading, and
 * a player scanning for "did that work?" had to. These are the shortest possible
 * versions of the two oldest computer sounds, and they are deliberately NOT new
 * ideas: `reject` is the descending di-dah the chime's own comment warns off, and
 * `accept` is that same shape run the other way.
 *
 * Both are ONE note shorter than the mail chime and quieter. Anything here fires on
 * a keypress — dozens a session — and a confirmation you hear every time has to sit
 * under an announcement you hear rarely.
 */
/**
 * The shipment landing at DELIVERY_HOUR (08:00).
 *
 * One pitch, struck twice — nothing else in this set does that. The mail chime
 * rises through three notes and the accept/reject pair go up a fifth, so every
 * other sound in the game is a small melody; this is a struck bell, and it is
 * deliberately the only one. A long second strike is what separates it from a
 * truncated chime.
 *
 * It is also the one sound on the delirium notification pool (T67 §3a): it fires
 * once for the real delivery, so when it fires again with no crate arriving, the
 * player has no way to tell which was which. That is the point of it being here.
 */
const DING_NOTES: readonly [hz: number, ms: number][] = [
  [1568, 130], // G6 — struck
  [1568, 320], // the same pitch again, and held longer. The second strike is the sound.
];
const DING_GAP_MS = 70;

const ACCEPT_NOTES: readonly [hz: number, ms: number][] = [
  [1046, 35], // C6
  [1568, 55], // G6 — up a fifth, the shortest possible "yes"
];

/** The refusal, descending. Two notes, the second lower and longer, which is the
 *  shape of a machine saying no rather than a machine asking. */
const REJECT_NOTES: readonly [hz: number, ms: number][] = [
  [392, 60], // G4
  [261, 130], // C4 — down, and held: the beat that reads as "no"
];

/** Under the chime's 0.18. See the note above. */
const ANSWER_VOLUME = 0.11;
const ANSWER_GAP_MS = 18;

/**
 * Beeper volume.
 *
 * Was 0.06, which is about -24 dBFS, and the player could not hear it at all — so
 * this is a tuning number moved by a report, not an aesthetic choice. Square waves
 * are perceptually loud, but "low" here meant "a chirp, not a klaxon" and it
 * undershot that badly enough to read as the sound being broken. Prototype-only
 * tuning until a real audio pass says otherwise.
 */
const CHIME_VOLUME = 0.18;

/**
 * How far ahead of `currentTime` the notes are scheduled.
 *
 * Scheduling at exactly `currentTime` puts the first oscillator's start in the
 * past by the time the audio thread picks it up, which clips the attack — and the
 * attack is the click that makes it sound like a beeper rather than a fade-in.
 */
const LOOKAHEAD_S = 0.02;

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
  private master: GainNode | null = null;
  private unlocked = false;

  /**
   * Counters for "did it even try?", because the alternative — a chime that
   * silently does nothing — is indistinguishable from a chime nobody hears.
   * `attempted` counts every announcement asked for; `played` counts the ones that
   * reached an audio thread. If those disagree, the sound is not broken, it is
   * being refused, and the gap says where.
   */
  readonly stats = { attempted: 0, played: 0, refusedSuspended: 0, noAudio: 0 };
  private readonly onGesture = (): void => {
    // One-time: the AudioContext is only allowed to start after a user gesture,
    // and mail can arrive from the clock with no click anywhere near it. Waking
    // the context on the first click or keypress means a chime triggered later by
    // a scheduled rule is not silently dropped.
    if (this.unlocked) return;
    this.unlocked = true;
    this.ensure();
  };

  constructor(
    private readonly volume: AudioVolume,
    private readonly shared: SharedAudio,
  ) {
    window.addEventListener('pointerdown', this.onGesture, { once: true });
    window.addEventListener('keydown', this.onGesture, { once: true });
    this.volume.subscribe((v) => {
      if (this.master) this.master.gain.value = v;
    });
    // Same escape hatch as __engine / __warehouse: when the question is "did the
    // sound fire or was it refused?", that has to be answerable from the console
    // rather than guessed at by ear.
    (window as unknown as Record<string, unknown>)['__speaker'] = this;
  }

  /**
   * Announce mail in the inbox. No-ops when the machine has no speaker: headless
   * test runs and browsers without Web Audio should not throw, because the
   * alternative is a broken smoke suite over a missing sound.
   */
  chime(): void {
    this.stats.attempted++;
    const ctx = this.ensure();
    if (!ctx) {
      this.stats.noAudio++;
      return;
    }
    if (ctx.state !== 'running') {
      // resume() is asynchronous, and scheduling into a suspended context is
      // legal but useless: the notes are queued against a clock that is not
      // moving, and by the time it starts they have expired. The old code just
      // returned here, which dropped the announcement permanently — a mail sound
      // that goes missing looks exactly like no mail. Wait for the context
      // instead; the only way to reach this branch is mail arriving before the
      // player has touched anything, which is a narrow window.
      this.stats.refusedSuspended++;
      void ctx
        .resume()
        .then(() => this.play(ctx))
        .catch(() => {
          this.stats.noAudio++;
        });
      return;
    }
    this.play(ctx);
  }

  /**
   * The shipment has landed at the dock. Routed from the engine's bus, because the
   * moment lives in the simulation and the sound lives here: the delivery branch in
   * GameEngine sets `lastDeliveryDay` and the toast, and both of those are already
   * the wrong places to be making noise.
   */
  ding(): void {
    this.stats.attempted++;
    const ctx = this.ensure();
    if (!ctx) {
      this.stats.noAudio++;
      return;
    }
    if (ctx.state !== 'running') {
      // Same suspended-context handling as `chime`, for the same reason.
      this.stats.refusedSuspended++;
      void ctx
        .resume()
        .then(() => this.notes(ctx, DING_NOTES, DING_GAP_MS, CHIME_VOLUME))
        .catch(() => {
          this.stats.noAudio++;
        });
      return;
    }
    this.notes(ctx, DING_NOTES, DING_GAP_MS, CHIME_VOLUME);
  }

  /** The command worked. */
  accept(): void {
    this.answer(ACCEPT_NOTES, NOTE_GAP_MS);
  }

  /** The command was refused, or the key did nothing there. */
  reject(): void {
    this.answer(REJECT_NOTES, ANSWER_GAP_MS);
  }

  /** One short run of notes at the answer level. Same resume-then-play handling as
   *  `chime`, for the same reason: a sound scheduled into a suspended context is
   *  queued against a clock that is not moving. */
  private answer(notes: readonly [number, number][], gapMs: number): void {
    this.stats.attempted++;
    const ctx = this.ensure();
    if (!ctx) {
      this.stats.noAudio++;
      return;
    }
    if (ctx.state !== 'running') {
      this.stats.refusedSuspended++;
      void ctx
        .resume()
        .then(() => this.notes(ctx, notes, gapMs))
        .catch(() => {
          this.stats.noAudio++;
        });
      return;
    }
    this.notes(ctx, notes, gapMs);
  }

  private notes(
    ctx: AudioContext,
    notes: readonly [number, number][],
    gapMs: number,
    level = ANSWER_VOLUME,
  ): void {
    if (ctx.state !== 'running') {
      this.stats.noAudio++;
      return;
    }
    let at = ctx.currentTime + LOOKAHEAD_S;
    for (const [hz, ms] of notes) {
      this.beep(ctx, hz, ms / 1000, at, level);
      at += (ms + gapMs) / 1000;
    }
    this.stats.played++;
  }

  private play(ctx: AudioContext): void {
    if (ctx.state !== 'running') {
      this.stats.noAudio++;
      return;
    }
    let at = ctx.currentTime + LOOKAHEAD_S;
    for (const [hz, ms] of CHIME_NOTES) {
      this.beep(ctx, hz, ms / 1000, at, CHIME_VOLUME);
      at += (ms + NOTE_GAP_MS) / 1000;
    }
    this.stats.played++;
  }

  private beep(
    ctx: AudioContext,
    hz: number,
    seconds: number,
    at: number,
    level = CHIME_VOLUME,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = WAVEFORM;
    osc.frequency.value = hz;
    // Hard gate, one instant in and one instant out: `setValueAtTime` rather than
    // `linearRampToValueAtTime`, because a ramp is an envelope and an envelope is
    // not a beeper. The click at each end is part of the instrument.
    gain.gain.setValueAtTime(0, at);
    gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + seconds);
    gain.gain.setValueAtTime(0, at + seconds);
    osc.connect(gain).connect(this.master ?? ctx.destination);
    osc.start(at);
    osc.stop(at + seconds);
  }

  /** Lazily create + resume the context; null when Web Audio is unavailable.
   *  The context is the app's ONE shared AudioContext (SharedAudio) — Safari
   *  goes dead silent when a page runs several — with this speaker's own master
   *  gain on top for the debug-panel volume slider. */
  private ensure(): AudioContext | null {
    const ctx = this.shared.ensure();
    if (!ctx) return null;
    if (!this.master) {
      this.master = ctx.createGain();
      this.master.gain.value = this.volume.value();
      this.master.connect(ctx.destination);
    }
    this.ctx = ctx;
    // suspended until a gesture; resume is idempotent and cheap to re-request
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  }

  ngOnDestroy(): void {
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    const w = window as unknown as Record<string, unknown>;
    if (w['__speaker'] === this) delete w['__speaker'];
    this.master = null;
    this.ctx = null;
    // NOT closing the context: it is the app's shared one (SharedAudio), and
    // the tune / door sounds still need it.
  }
}