import { Injectable } from '@angular/core';
import { AudioVolume } from './audio-volume';
import { SharedAudio } from './shared-audio';

/**
 * The monitor, as far as we need it: the sound of a picture arriving and leaving.
 *
 * Deliberately NOT more voices in `PcSpeaker`. That class has a stated contract —
 * one square oscillator, hard gate, no envelope, no glide — because the machine's
 * beeper was that, and every "polished" move listed in its header would break it.
 * A CRT is a different instrument: the things that make its power sound are a
 * collapsing field and a spinning flyback, and both are inherently gliding. Putting
 * them in the beeper would have meant breaking the beeper's rules to serve them.
 *
 * What it keeps from the rest of the machine: the app's ONE AudioContext
 * (`SharedAudio`), a master gain of its own for the debug volume slider, the same
 * stats escape hatch so "did it fire or was it refused?" is answerable from the
 * console, and no-op-instead-of-throw when there is no audio at all.
 *
 * Both sounds are short. They fire on every trip between the desk and the
 * warehouse, which in a long session is dozens of times, and a two-second
 * transition sound is a song by the tenth one.
 */

/** How far ahead to schedule. Same reasoning as PcSpeaker: scheduling at
 *  `currentTime` lands in the past on a busy frame. */
const LOOKAHEAD_S = 0.02;

/** Master level. Prototype tuning, like every other number in here — the desk's
 *  confirmation blips sit well under this, because a sound you hear on every
 *  keypress has to stay under the ones you hear on events. */
const POWER_VOLUME = 0.16;

/**
 * Wipe-out. A pitch fall IS here — the first attempt at this effect had none, and that
 * was wrong: a monitor losing power audibly winds down as the deflection field lets go.
 *
 * What made the FIRST version read as "a bit laser-like" was not the fall, it was three
 * things stacked on it: a SQUARE wave (odd harmonics, bright, buzzy), a 1400 Hz start
 * with a STATIC filter so it stayed bright all the way down, and a hard gate holding it
 * at full level for the whole 0.26 s. A bright unchanging tone falling precisely is the
 * sci-fi death ray. None of those three are the fall.
 *
 * So the ramp is kept and the laser is taken out of it:
 *   - a triangle, not a square — few harmonics, warm rather than buzzy;
 *   - a lowpass that FALLS WITH the pitch, so the timbre darkens as it descends, the
 *     way a real flyback loses energy instead of sailing down intact;
 *   - a decay envelope, so it rings away rather than being held to a stop;
 *   - a 520 Hz start, not 1400, and a shorter fall.
 *
 * It sits UNDER the thud, which is still the body of the sound and the only thing with
 * real level. Order is picture-then-body: the raster collapses, the thud lands as the
 * pitch bottoms out, and the degauss coil settles a beat later.
 *   1. the raster collapsing — a filtered noise tick plus the falling ramp;
 *   2. the thud — the body;
 *   3. the degauss coil settling, quieter and lower.
 */

/** The raster going to a dot. Short and dull; a lowpass keeps it from being a hiss. */
const OFF_TICK: readonly [seconds: number, cutoffHz: number, level: number] = [0.045, 700, 0.07];

/** [from Hz, to Hz, sweep s, decay s]. A THUD needs a decay — hard-gating it the way
 *  the beeper is hard-gated turns it into a click, because a click has no body. The
 *  sweep is short on purpose: under about 100 ms it reads as weight rather than as a
 *  note falling, which is the line between a thunk and a siren. */
const OFF_THUD: readonly [from: number, to: number, sweep: number, decay: number] = [
  190, 40, 0.09, 0.26,
];

/** The coil, after the thud. Same shape, quieter, and lower so the two do not merge. */
const OFF_COIL: readonly [from: number, to: number, sweep: number, decay: number] = [
  96, 52, 0.07, 0.16,
];
/**
 * [from Hz, to Hz, glide s, decay s]. The fall the eye sees: the raster shrinking to a
 * dot. Shorter and lower than the death-ray version it replaced, and the decay runs
 * PAST the glide so the tone rings away after the pitch has landed rather than being
 * switched off at the bottom — a tone that stops dead at its lowest note is a synth,
 * one that keeps fading is a machine running out of power.
 */
const OFF_RAMP: readonly [from: number, to: number, glide: number, decay: number] = [
  520, 55, 0.2, 0.3,
];
/** Under the thud. The ramp is the gesture; the thud is the weight. */
const OFF_RAMP_LEVEL = 0.12;
/** [start Hz, end Hz] of the ramp's lowpass. It tracks the pitch down at roughly 3x it,
 *  which is the whole anti-laser measure — a static cutoff over a descending tone keeps
 *  it bright to the end, and bright-and-falling is what sounded like a weapon. */
const OFF_RAMP_FILTER: readonly [startHz: number, endHz: number] = [2000, 170];
/** How far after the collapse the thud lands: as the ramp bottoms out, so the two read
 *  as one gesture finishing rather than two sounds stacked. */
const OFF_THUD_DELAY_S = 0.17;
const OFF_THUD_LEVEL = 0.2;
/** How far after the thud the coil lands. Late enough to be a second event. */
const OFF_COIL_DELAY_S = 0.075;
/** The thud's lowpass. Above this it stops sounding like a frame and starts sounding
 *  like a synth bass. */
const OFF_THUD_CUTOFF_HZ = 420;

/** Spin-up: the horizontal deflection coming up to rate. Starts below the thunk
 *  and climbs past it, which is what reads as "the machine waking". */
const ON_GLIDE_HZ: readonly [from: number, to: number, seconds: number] = [42, 760, 0.2];

/** The picture arriving: two short notes, the second an octave up. Not a melody —
 *  the chime owns melody, and this is a machine saying it is live. */
const ON_SETTLE_HZ: readonly [hz: number, seconds: number][] = [
  [880, 0.05],
  [1320, 0.07],
];

@Injectable({ providedIn: 'root' })
export class CrtAudio {
  /** Counters for "did it even try?" — the same hatch `PcSpeaker` uses, because a
   *  sound that silently does nothing is indistinguishable from one nobody heard. */
  readonly stats = { attempted: 0, played: 0, refusedSuspended: 0, noAudio: 0 };

  private master: GainNode | null = null;
  private ctx: AudioContext | null = null;

  constructor(
    private readonly volume: AudioVolume,
    private readonly shared: SharedAudio,
  ) {
    this.volume.subscribe((v) => {
      if (this.master) this.master.gain.value = v;
    });
    (window as unknown as Record<string, unknown>)['__crtAudio'] = this;
  }

  /** The monitor switching off. Played by whatever is leaving the screen, before
   *  the phase changes — the same rule the collapse animation follows. */
  powerOff(): void {
    this.run((ctx, at) => {
      this.noise(ctx, OFF_TICK[0], OFF_TICK[1], at, OFF_TICK[2]);
      this.collapse(ctx, OFF_RAMP, at, OFF_RAMP_LEVEL);
      const body = at + OFF_THUD_DELAY_S;
      this.thud(ctx, OFF_THUD, body, OFF_THUD_LEVEL);
      this.thud(
        ctx,
        OFF_COIL,
        body + OFF_COIL_DELAY_S,
        OFF_THUD_LEVEL * 0.45,
      );
    });
  }

  /** The monitor switching on, and the picture arriving under it. */
  powerOn(): void {
    this.run((ctx, at) => {
      this.glide(ctx, ON_GLIDE_HZ, at, POWER_VOLUME * 0.7, 'sawtooth');
      let t = at + ON_GLIDE_HZ[2] * 0.75;
      for (const [hz, s] of ON_SETTLE_HZ) {
        this.blip(ctx, hz, s, t, POWER_VOLUME);
        t += s;
      }
    });
  }

  /** One attempt: get a running context, or count why there isn't one. Mirrors
   *  `PcSpeaker.chime`, including the resume-then-play branch — scheduling into a
   *  suspended context queues the sound against a clock that is not moving, and by
   *  the time it starts the sound has expired. */
  private run(body: (ctx: AudioContext, at: number) => void): void {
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
        .then(() => {
          if (ctx.state !== 'running') {
            this.stats.noAudio++;
            return;
          }
          body(ctx, ctx.currentTime + LOOKAHEAD_S);
          this.stats.played++;
        })
        .catch(() => {
          this.stats.noAudio++;
        });
      return;
    }
    body(ctx, ctx.currentTime + LOOKAHEAD_S);
    this.stats.played++;
  }

  /** A pitch travel. `exponentialRamp` because frequency perception is logarithmic
   *  and a linear sweep from 1400 to 48 spends most of its time bunched at the top. */
  private glide(
    ctx: AudioContext,
    spec: readonly [number, number, number],
    at: number,
    level: number,
    type: OscillatorType,
  ): void {
    const [from, to, seconds] = spec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + seconds);
    this.hardGate(gain, at, seconds, level);
    osc.connect(gain).connect(this.master ?? ctx.destination);
    osc.start(at);
    osc.stop(at + seconds + 0.01);
  }

  /** A low, decaying weight. The one place in here that is allowed an envelope:
   *  a thunk with a hard gate is a click, and a click is not a machine going quiet. */
  private thud(
    ctx: AudioContext,
    spec: readonly [number, number, number, number],
    at: number,
    level: number,
  ): void {
    const [from, to, sweep, decay] = spec;
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + sweep);
    lp.type = 'lowpass';
    lp.frequency.value = OFF_THUD_CUTOFF_HZ;
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(lp).connect(gain).connect(this.master ?? ctx.destination);
    osc.start(at);
    osc.stop(at + decay + 0.02);
  }

  /**
   * The falling raster. A descending glide whose lowpass descends with it.
   *
   * The moving cutoff is the point of the method rather than a flourish: the pitch fall
   * alone is what a laser does, and what keeps it out of that family is the timbre
   * darkening as it goes. Both ramps are exponential because frequency and brightness
   * are both heard logarithmically — a linear ramp would appear to fall off a cliff at
   * the end and crawl at the start.
   */
  private collapse(
    ctx: AudioContext,
    spec: readonly [number, number, number, number],
    at: number,
    level: number,
  ): void {
    const [from, to, glide, decay] = spec;
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + glide);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(OFF_RAMP_FILTER[0], at);
    lp.frequency.exponentialRampToValueAtTime(OFF_RAMP_FILTER[1], at + glide);
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(lp).connect(gain).connect(this.master ?? ctx.destination);
    osc.start(at);
    osc.stop(at + decay + 0.02);
  }

  /** Filtered white noise. The raster's grit, laid over the falling ramp: the noise is
   *  the picture breaking up, the ramp is the field letting go. Kept very short and dull
   *  — stretch it and it stops reading as a collapsing frame and starts hissing. */
  private noise(
    ctx: AudioContext,
    seconds: number,
    cutoffHz: number,
    at: number,
    level: number,
  ): void {
    const n = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoffHz;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    src.connect(lp).connect(gain).connect(this.master ?? ctx.destination);
    src.start(at);
    src.stop(at + seconds + 0.01);
  }

  /** A flat note. Hard gate, like the beeper's — the click at each end is part of
   *  the machine, and these are short enough that a ramp would be inaudible anyway. */
  private blip(ctx: AudioContext, hz: number, seconds: number, at: number, level: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = hz;
    this.hardGate(gain, at, seconds, level);
    osc.connect(gain).connect(this.master ?? ctx.destination);
    osc.start(at);
    osc.stop(at + seconds);
  }

  private hardGate(gain: GainNode, at: number, seconds: number, level: number): void {
    gain.gain.setValueAtTime(0, at);
    gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + seconds);
    gain.gain.setValueAtTime(0, at + seconds);
  }

  private ensure(): AudioContext | null {
    const ctx = this.shared.ensure();
    if (!ctx) return null;
    if (!this.master) {
      this.master = ctx.createGain();
      this.master.gain.value = this.volume.value();
      this.master.connect(ctx.destination);
    }
    this.ctx = ctx;
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  }
}
