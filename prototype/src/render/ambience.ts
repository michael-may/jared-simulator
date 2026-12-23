import { LEAD_AT, DRUM_AT, IND_AT, RED_AT } from './music-stages';

/**
 * The warehouse bed — and, since T60, the desk bed. T58 built it inside `WarehouseRenderer`;
 * the DOS side wanted the same music and the renderer is not there at the desk, so it moved
 * out here rather than being copied. Two copies of a 450-line beat grid would have diverged
 * the first time one of them was retuned.
 *
 * It takes its context and its destination as FUNCTIONS, not values, because both owners
 * build their graph lazily: the renderer resolves `master` when audio initialises (after a
 * user gesture), and the desk resolves the shared context the first time the player trades.
 * A node handed in at construction would be null at exactly the moment it is needed.
 *
 * Nothing here touches `droneGain`, which the Outside Place escalation owns.
 */
export interface AmbienceSources {
  /** The app's ONE AudioContext, created on demand; null when Web Audio is unavailable. */
  context(): AudioContext | null;
  /** Where the bed lands — the debug volume fan-out, so one slider governs every bed. */
  out(): AudioNode | null;
}

export class Ambience {
  // ---- tuning ----
  /** Dark-ambient level. Tuning, not a designed number — raise/lower to taste. */
  private static readonly AMB_LEVEL = 0.8;
  /** Tempo of the bed. Slow enough to read as ambient, fast enough to feel a beat when
   *  the energy is up — a pad with no pulse cannot "ramp". */
  private static readonly AMB_BPM = 76;
  /** D minor pentatonic across two octaves. Pentatonic on purpose: no note can grind
   *  against another, so a sparse sequence never turns into a clinker. */
  private static readonly AMB_SCALE = [73.42, 87.31, 98.0, 110.0, 130.81, 146.83, 174.61, 220.0];

  /**
   * Lookahead pump, the shape TitleMusic already proved out: a 90 ms WALL-CLOCK tick queues
   * anything due inside a 250 ms AUDIO-TIME horizon. The title tune's original whole-loop
   * setTimeout re-arm drifted against the audio clock and left silent gaps, and a beat grid
   * is far less forgiving of that than a loose melody — every drift shows as a stumble.
   */
  private static readonly AMB_PUMP_MS = 90;
  private static readonly AMB_HORIZON = 0.25;

  /** Tempo at full energy. 76 is ambient; this is the pulse the industrial stage drives at.
   *  Blended, not switched — a beat grid cannot change tempo mid-bar without stumbling. */
  private static readonly AMB_BPM_MAX = 104;
  /** How much of the drum bus is taken through the shaper at full industrial. Wet-only path:
   *  the dry bus is untouched, so a bed below this stage is bit-identical to what it was. */
  private static readonly IND_DRIVE = 0.5;
  /**
   * The extra four-on-the-floor kicks join one at a time, on the odd beats, rather than all
   * at once — the bar gets BUSIER as energy climbs instead of the pattern swapping under the
   * player. Indexed by (bar - 1) / 2, so beats 1, 3, 5, 7.
   */
  private static readonly IND_KICK_AT = [0.15, 0.35, 0.55, 0.75];

  // ---- redline (see RED_AT) ----
  /** Tempo at redline. Industrial tops out at 104, which is a fast ambient pulse; this is meant
   *  to read as a drum machine being pushed, so the gap is deliberately wider than the one below
   *  it rather than a further nudge. */
  private static readonly RED_BPM = 142;
  /** Level of the saw line. It is the loudest new ingredient in the bed, and the bed is already
   *  at its loudest stage — this is a tuning number to come back to, not a derived one. */
  private static readonly RED_LEVEL = 0.5;
  /**
   * The riff: four eighth notes per bar walking the low end of the scale.
   *
   * **Indices into `AMB_SCALE`, not semitone offsets — and that is the whole point of the change.**
   * This used to be offsets, and one of them was outside the key outright. Measured, by converting
   * each offset back to a pitch: `3` is F, in; `4` is **F#**, which is not in D minor pentatonic at
   * all and lands under a soft clipper with everything else in the bed — the one genuine clash in
   * the layer. `-2` is **C**, which IS a pentatonic note in the abstract but is not one of the eight
   * tones this bed ever plays (`AMB_SCALE` is D F G A and nothing else), so it sat outside the
   * harmony the rest of the track was built from. F# was the PEAK of the riff, so it was the note
   * you heard.
   *
   * The old doc comment claimed "octaves and fifths only" and "pentatonic for the same reason the
   * whole bed is". The offsets were 0, 3, 4 and -2 — root, minor third, MAJOR third, and a whole
   * step below the root — with no fifth and no octave anywhere in the array. A comment describing a
   * riff the data does not play is worse than no comment, because it is the thing that stops anyone
   * checking the data. (Writing the replacement comment, I got the two pitches wrong on the first
   * pass — G# and C# rather than F# and C — and the conversion script above is what caught it.)
   *
   * The new intervals, measured the same way, are 0, 3, 5 and 7 semitones from the root: root,
   * minor third, perfect fourth, perfect fifth. Every one of them is a note the bed uses.
   *
   * As indices it is now structurally impossible to write a note the bed is not in — the same
   * reasoning as a name that arrives as a string costing a membership check. The contour keeps the
   * old shape (oscillate around the root, peak, settle) and the register is untouched: index 0 is
   * still D2, and the call site still halves it.
   */
  private static readonly RED_RIFF = [0, 0, 2, 0, 3, 2, 0, 1];
  /**
   * KEPT, heard and approved 2026-12-26 — it shipped as an experiment marked for reverting and
   * survived, so the label would now be a lie and a future pass would throw away working code.
   * One caveat worth recording: the approval was for the bed as a whole, not this layer in
   * isolation. If the arp specifically turns out to be too much, `57d748c` is the single commit to
   * pull and nothing else depends on it.
   *
   * Redline doubled the beat to sixteenths but left the LEAD
   * at roughly one pluck per two beats, so the top of the bed went from "sparse with a pulse"
   * straight to "a pulse with nothing on it". This is the missing middle: a sixteenth-note
   * arpeggio that gives the sixteenth kicks something to sit against.
   *
   * Indices into `AMB_SCALE`, up and back down rather than a monotone climb — the same reasoning as
   * the riff, and the reason the previous commit had to replace semitone offsets. A rising-only arp
   * never resolves, so it reads as a bug in the synth rather than as a part.
   */
  private static readonly RED_ARP = [0, 2, 4, 6, 7, 6, 4, 2];
  /** Sits under the riff on the same bus, so it inherits RED_LEVEL and the stage's fade. This is
   *  the arp's share of that, and it is low on purpose: a fill that is loud is a second lead. */
  private static readonly RED_ARP_LEVEL = 0.34;

  // ---- state ----
  private ambGain: GainNode | null = null;
  private leadGain: GainNode | null = null;
  private drumGain: GainNode | null = null;
  private ambDelay: DelayNode | null = null;
  private drumShaper: WaveShaperNode | null = null;
  private drumDrive: GainNode | null = null;
  /** The redline saw bus, 0 everywhere below RED_AT. Wet-and-dry, like the drum drive. */
  private sawGain: GainNode | null = null;
  private ambOscs: OscillatorNode[] = [];
  private noiseBuf: AudioBuffer | null = null;
  private nextBeat = 0;
  private beatIdx = 0;
  private pump: number | null = null;

  /**
   * Where the lead line is, and which way it is going. State rather than a per-note roll because
   * a melody is the difference between the two: the lead used to pick a uniformly random scale
   * note on every beat, which is a note GENERATOR. Nothing in D minor pentatonic clashes with
   * anything else in it, so at low corruption that only reads as aimless — but as the bed climbs
   * it stops being able to hide. At redline there is a riff underneath establishing a key and an
   * expectation of where the line goes, and a random pluck against it lands somewhere else every
   * time; and `corruptFreq` is throwing semitone lurches at it by then, which is what turns
   * "aimless" into "discordant".
   *
   * A walk with a direction that PERSISTS is what makes it a line: a fresh random sign every beat
   * is still a random walk with no contour, but keeping the direction produces a run up the scale
   * that has to come back down, and the ear follows it.
   */
  private leadStep = 0;
  private leadDir = 1;

  private energy = 0;
  private corrupt = 0;
  /** The door fade. Applied to all three layers so they fade together rather than the drums
   *  dropping out first and leaving a lead behind at the door. */
  private fade = 1;

  constructor(private readonly src: AmbienceSources) {}

  /** Smoothstep blend of one layer over an energy window. Hard on/off thresholds would
   *  make the bed switch instruments instead of gaining energy. */
  private static layerMix(level: number, lo: number, hi: number): number {
    const t = Math.min(1, Math.max(0, (level - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  }
  // LEAD_AT / DRUM_AT / IND_AT live in music-stages.ts: the debug panel's slider pips are drawn
  // from the same windows, and a second copy of a stage boundary here would be wrong the first
  // time one of them is retuned.

  /** True once the graph is up. Idempotent — a second call is a no-op, so an owner that
   *  re-enters a screen does not stack two pumps on one context. */
  get running(): boolean {
    return this.pump !== null;
  }

  get energyLevel(): number {
    return this.energy;
  }

  /**
   * A slow pad plus a beat-locked grid, in three layers whose gains are derived from one
   * energy value:
   *
   *   pad    — continuous detuned saws plus sparse slow notes. Always on; the baseline.
   *   lead   — plucked notes on the beat grid, fading in over energy 0.2..0.6.
   *   drums  — kick / snare / hat, over 0.55..0.95, routed DRY (see below).
   *
   * Drums are deliberately dry: through the same feedback delay as the pad they turn washy,
   * and a washy kick is not a kick.
   */
  start(): void {
    const ctx = this.src.context();
    if (!ctx || this.ambGain) return;
    const out = this.src.out() ?? ctx.destination;

    // One shared delay for the tonal layers. Built once so the pad and the lead sit in the
    // same room; dry, they read as test tones rather than as music in a space.
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    const wet = ctx.createGain();
    wet.gain.value = 0.4;
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(out);
    this.ambDelay = delay;

    const tone = (freq: number): GainNode => {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = freq;
      lp.Q.value = 0.6;
      lp.connect(out);
      lp.connect(delay);
      return lp;
    };

    // Pad bus: dark and dull.
    this.ambGain = ctx.createGain();
    this.ambGain.gain.value = 0;
    this.ambGain.connect(tone(900));
    // Lead bus: brighter, or plucked notes disappear under the pad.
    this.leadGain = ctx.createGain();
    this.leadGain.gain.value = 0;
    this.leadGain.connect(tone(2600));
    // Drum bus: dry, straight to master.
    this.drumGain = ctx.createGain();
    this.drumGain.gain.value = 0;
    this.drumGain.connect(out);

    // A PARALLEL drive path, wet only: the shaper gets a copy of the drums and its output is
    // blended back over the dry bus. Series distortion would grit the clean bed too, and a
    // dry kick is the one thing the bed is built on; this way the crunch is an ingredient that
    // arrives with the industrial stage and its wet level is 0 everywhere below it.
    // Soft clip, normalised so unity input stays under unity output — a shaper that boosts
    // would put the master over on the one stage that is already the loudest.
    const shaper = ctx.createWaveShaper();
    const n = 1024;
    const curve = new Float32Array(n);
    const norm = Math.tanh(3);
    for (let i = 0; i < n; i++) curve[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * 3) / norm;
    shaper.curve = curve;
    shaper.oversample = '2x'; // else the harmonics alias into inharmonic clangour
    const drive = ctx.createGain();
    drive.gain.value = 0;
    this.drumGain.connect(shaper);
    shaper.connect(drive);
    drive.connect(out);
    this.drumShaper = shaper;
    this.drumDrive = drive;

    // The redline saw: a dedicated bus, so its level travels on its own window rather than riding
    // the drum drive (which is the industrial stage's, and would put the saw in at 0.72).
    // A soft clip on the way out is what makes it read as a guitar rather than as a beep —
    // the same curve shape as the drum drive, for the same aliasing reason.
    const sawShape = ctx.createWaveShaper();
    const sc = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) sc[i] = Math.tanh(((i / 1023) * 2 - 1) * 4) / Math.tanh(4);
    sawShape.curve = sc;
    sawShape.oversample = '2x';
    const saw = ctx.createGain();
    saw.gain.value = 0;
    sawShape.connect(saw);
    saw.connect(out);
    this.sawGain = saw;
    // The shaper is kept per-note rather than on the bus: each riff note builds its own
    // oscillator into it, so there is nothing persistent to hold a reference to.

    // The pad bed: root, fifth, octave. Quiet enough to sit under the notes rather than with them.
    for (const f of [55, 82.5, 110]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 12;
      const g = ctx.createGain();
      g.gain.value = 0.05;
      o.connect(g);
      g.connect(this.ambGain);
      o.start();
      this.ambOscs.push(o);
    }

    this.nextBeat = ctx.currentTime + 0.1;
    this.beatIdx = 0;
    this.pump = window.setInterval(() => this.pumpTick(), Ambience.AMB_PUMP_MS);
    this.applyMix();
  }

  /**
   * Raise or lower the bed's energy. 0 is the baseline pad; the lead comes in around 0.4 and
   * the drums around 0.75, so a ramp passes through stages instead of swapping straight to
   * full. At the warehouse the debug panel moves it; at the desk the performance multiplier
   * does (see `musicEnergyFromLevel`).
   */
  setEnergy(level: number): void {
    this.energy = Math.min(1, Math.max(0, level));
    this.applyMix();
  }

  /**
   * Delirium corruption, 0 clean to 1 unhinged — off key, off tempo, unstable. The same
   * vocabulary the title tune uses (see title-music.ts): random cents of detune per note,
   * tempo wandering on two overlapping sines, and an occasional octave or semitone lurch so
   * the rhythm lands on the right beat with the wrong note. Scaled by corruption, so 0 is
   * provably the clean bed and not merely a quieter one.
   */
  setCorruption(level: number): void {
    this.corrupt = Math.min(1, Math.max(0, level));
  }

  /** Door fade, 0..1. */
  setFade(level: number): void {
    this.fade = Math.min(1, Math.max(0, level));
    this.applyMix();
  }

  private applyMix(): void {
    const ctx = this.src.context();
    if (!ctx) return;
    const e = this.energy;
    const L = Ambience.layerMix;
    const lvl = Ambience.AMB_LEVEL;
    const set = (g: GainNode | null, v: number): void => {
      if (g) g.gain.setTargetAtTime(v, ctx.currentTime, 0.5);
    };
    // The pad recedes slightly as the bed gets busy, so "more energy" reads as more, not louder.
    // `fade` is applied to all three so the layers fade together rather than the drums dropping
    // out first and leaving a lead behind at the door.
    const f = this.fade;
    const ind = this.industrial();
    set(this.ambGain, lvl * (1 - 0.3 * e) * f);
    set(this.leadGain, lvl * L(e, ...LEAD_AT) * f);
    set(this.drumGain, lvl * L(e, ...DRUM_AT) * f);
    // The drive rides the SAME drums, so it is scaled by the drum layer as well — otherwise a
    // bed with the industrial stage up but no drums yet would have nothing to distort.
    const drums = L(e, ...DRUM_AT);
    if (this.drumDrive) set(this.drumDrive, Ambience.IND_DRIVE * ind * drums * f);
    // The saw is scaled by redline alone. It is NOT scaled by `drums`: a riff over no drums is
    // still a riff, and gating it on the drum layer would make it arrive twice.
    if (this.sawGain) set(this.sawGain, Ambience.RED_LEVEL * this.redline() * f);
  }

  /**
   * How far into the industrial stage the bed currently is, 0..1. ONE definition, read by the
   * mix (drive amount) and by the beat grid (tempo, extra kicks, the clang) — the two must not
   * be able to disagree about what "max" means, or the tempo would climb while the crunch
   * stayed behind.
   */
  private industrial(): number {
    return Ambience.layerMix(this.energy, ...IND_AT);
  }

  /**
   * How far into REDLINE the bed is, 0..1. Same one-definition rule as `industrial()`: the mix
   * and the beat grid both read this, so the tempo cannot climb while the saw stays silent.
   */
  private redline(): number {
    return Ambience.layerMix(this.energy, ...RED_AT);
  }

  /** Tempo drift on the title tune's two overlapping sines — a lurch, a settle, a lurch.
   *  Scaled by corruption, so a clean bed sits exactly on the metronome. */
  private beatDrift(now: number): number {
    return 1 + this.corrupt * (0.07 * Math.sin(now / 9000) + 0.045 * Math.sin(now / 23000));
  }

  /** Pitch corruption: cents of wobble, and an occasional octave/semitone lurch. */
  private corruptFreq(f: number): number {
    const c = this.corrupt;
    if (c <= 0) return f;
    if (Math.random() < 0.12 * c) {
      const r = Math.random();
      if (r < 0.4) return f * 2;
      if (r < 0.7) return f / 2;
      return f * 1.0595; // a semitone: right rhythm, wrong note
    }
    return f * Math.pow(2, (c * (Math.random() * 50 - 25)) / 1200);
  }

  /** The beat grid. Runs on the pump, scheduling ahead by AMB_HORIZON. */
  private pumpTick(): void {
    const ac = this.src.context();
    if (!ac || ac.state === 'closed' || !this.ambGain) return;
    // The tempo CLIMBS with the industrial stage. spb is recomputed every pump tick and the
    // grid advances by it, so the change lands on a beat boundary rather than mid-beat — the
    // grid cannot be retuned between two scheduled notes without one of them landing early.
    const ind = this.industrial();
    const red = this.redline();
    const bpm =
      Ambience.AMB_BPM +
      (Ambience.AMB_BPM_MAX - Ambience.AMB_BPM) * ind +
      (Ambience.RED_BPM - Ambience.AMB_BPM_MAX) * red;
    const spb = 60 / bpm;
    const horizon = ac.currentTime + Ambience.AMB_HORIZON;
    const drift = this.beatDrift(performance.now());
    const L = Ambience.layerMix;
    const S = Ambience.AMB_SCALE;
    const leadOn = L(this.energy, ...LEAD_AT) > 0.02;
    const drumOn = L(this.energy, ...DRUM_AT) > 0.02;
    const sawOn = red > 0.05;

    while (this.nextBeat < horizon) {
      const t = this.nextBeat;
      const bar = this.beatIdx % 8;
      // Per-note rush or drag, growing with corruption. At 0 this is exactly 1, so the clean
      // bed is on the clock; at 1 it is the title tune's 0.86..1.16 spread.
      const human = drift * (1 + this.corrupt * (0.86 + Math.random() * 0.3 - 1));

      // Pad: a slow note every other bar. Baseline, always.
      if (bar === 0) {
        this.playAmbNote(this.corruptFreq(S[Math.floor(Math.random() * S.length)]), t, 3 + Math.random() * 2.5);
      }
      // Lead: plucks on the beat, skipping some so it reads as a part rather than a sequencer.
      // The skip stays — a line played on every eighth is a sequencer — but the PITCH now walks
      // instead of being rolled.
      if (leadOn && Math.random() < 0.55) {
        const f = this.corruptFreq(this.leadNote());
        this.playLead(f, t, 0.16 + Math.random() * 0.12);
      }
      if (drumOn) {
        if (bar === 0 || bar === 4) this.playKick(t);
        // Four-on-the-floor, filling in one kick at a time rather than all at once.
        if (bar % 2 === 1 && ind > Ambience.IND_KICK_AT[(bar - 1) >> 1]) {
          this.playKick(t);
        }
        if (bar === 2 || bar === 6) this.playSnare(t);
        this.playHat(t + spb * 0.5 * human, 0.5);
        // The 8th-note hats come with the stage: a driving beat is as much the offbeats as
        // the kicks, and they are what makes 104 read as fast rather than merely full.
        if (ind > 0.3) {
          this.playHat(t + spb * 0.25 * human, 0.32);
          this.playHat(t + spb * 0.75 * human, 0.32);
        }
        // The industrial voice: a struck-metal clang on the back beats. Not a drum — an
        // inharmonic ring, which is what separates this from a busier version of the same kit.
        if (ind > 0.5 && (bar === 1 || bar === 5)) this.playClang(t, ind);
        // REDLINE DRUMS: the beat doubles rather than gaining another layer. Four-on-the-floor
        // at 104 is a pulse; sixteenths at 142 are a drive, and it is the subdivision that
        // reads as faster — the industrial stage got there by ADDING kicks, which fills a bar
        // out, and a busier bar is not the same feeling as a faster one.
        //
        // Gated past 0.4 so the double does not land on top of the first offbeat hat: two
        // sources on one subdivision is a flam, and a flam at this tempo reads as a mistake.
        if (red > 0.4) {
          this.playKick(t + spb * 0.25 * human, 0.6);
          this.playKick(t + spb * 0.75 * human, 0.6);
          this.playHat(t + spb * 0.5 * human, 0.42);
        }
      }
      // The riff. Outside the drum gate on purpose — it is a line, not a kit, and a bed that
      // reaches redline with the drums already up should still get it.
      // REDLINE ARP. Four notes per beat, so it moves at the same rate as the doubled kick and
      // fills the space the lead leaves. Gated at 0.25 rather than 0.4: the flam gate above is
      // about two KICKS on one subdivision, and an arp landing there is not a flam — it is the
      // only thing that would explain why the sixteenths started.
      if (red > 0.25) {
        for (let k = 0; k < 4; k++) {
          const i = (this.beatIdx * 4 + k) % Ambience.RED_ARP.length;
          this.playArp(S[Ambience.RED_ARP[i]] * 2, t + spb * 0.25 * k * human, spb * 0.22, red);
        }
      }
      if (sawOn) {
        const step = this.beatIdx % Ambience.RED_RIFF.length;
        // Index 0 of the scale is the root at ~73 Hz; the riff sits an octave under the lead and
        // two octaves under nothing, which is where a distorted line has room to be felt rather
        // than heard as a second melody fighting the lead. An INDEX into the scale rather than an
        // offset from it, so every note here is one the bed already uses.
        const f = S[Ambience.RED_RIFF[step]] * 0.5;
        this.playSaw(f, t + spb * 0.5 * human, spb * 0.46, red);
      }
      this.nextBeat += spb * human;
      this.beatIdx++;
    }
  }

  /** A slow pad note: long attack, longer release. The envelope IS the genre. */
  private playAmbNote(freq: number, when: number, dur: number): void {
    const ctx = this.src.context();
    const bus = this.ambGain;
    if (!ctx || !bus) return;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.1, when + 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    // An octave up, very slightly detuned, for shimmer without adding a new pitch.
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = freq * 2.003;
    const g2 = ctx.createGain();
    g2.gain.value = 0.3;

    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    g.connect(bus);
    o.start(when);
    o2.start(when);
    o.stop(when + dur + 0.1);
    o2.stop(when + dur + 0.1);
  }

  /**
   * The next note of the lead line. Mostly stepwise, with the occasional leap, and the direction
   * held between notes so it travels rather than jitters.
   *
   * The ends BOUNCE rather than clamp. Clamping would park the line on the top or bottom note
   * indefinitely — the direction keeps asking for the way out — and a lead stuck on one pitch for
   * four seconds is the sequencer sound this is meant to avoid.
   *
   * `corruptFreq` is applied by the CALLER, not here: the corruption is a property of the world at
   * this moment, and a melodic line that is being corrupted should still be a line underneath it.
   */
  private leadNote(): number {
    const n = Ambience.AMB_SCALE.length;
    if (Math.random() < 0.3) this.leadDir = -this.leadDir;
    // A leap is rare enough to be an event. Stepwise motion is the bulk of what reads as melody;
    // leaps are punctuation, and at 0.5 the "line" is two unrelated notes in a row.
    const step = Math.random() < 0.15 ? 2 : 1;
    let next = this.leadStep + this.leadDir * step;
    if (next < 0 || next > n - 1) {
      this.leadDir = -this.leadDir;
      next = this.leadStep + this.leadDir * step;
      if (next < 0) next = 0;
      if (next > n - 1) next = n - 1;
    }
    this.leadStep = next;
    // The lead sits an octave over the pad, as it always has.
    return Ambience.AMB_SCALE[this.leadStep] * 2;
  }

  /** A plucked lead note — the "guitar"/synth layer. Fast attack, quick decay, so it sits
   *  ON the beat where the pad note drifts under it. */
  private playLead(freq: number, when: number, dur: number): void {
    const ctx = this.src.context();
    const bus = this.leadGain;
    if (!ctx || !bus) return;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    // 0.18, measured: at 0.07 the lead was inaudible next to the pad — muting the bus moved
    // the master peak by 1.3x, where the drums moved it 5x. The pad bed alone is three saws
    // at 0.05, so a pluck has to clear roughly 0.15 to read as a part rather than a texture.
    g.gain.exponentialRampToValueAtTime(0.18, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.25);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    o.connect(g);
    g.connect(bus);
    o.start(when);
    o.stop(when + dur + 0.3);
  }

  /**
   * `scale` defaults to 1 so every existing caller is unchanged. It exists because the redline
   * doubles the beat in sixteenths, and sixteen sixteenths at full level is a wall rather than a
   * drive — the subdivisions sit under the on-beats at 0.6 so the pulse still has a front.
   */
  private playKick(when: number, scale = 1): void {
    const ctx = this.src.context();
    const bus = this.drumGain;
    if (!ctx || !bus) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, when);
    o.frequency.exponentialRampToValueAtTime(45, when + 0.12);
    g.gain.setValueAtTime(0.3 * scale, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.22);
    o.connect(g);
    g.connect(bus);
    o.start(when);
    o.stop(when + 0.25);
  }

  /**
   * A struck-metal clang — the industrial stage's own voice. Two SQUARE oscillators at
   * inharmonic ratios through a high-Q bandpass: square because a sine has no partials to
   * rub, and inharmonic because harmonic ratios fuse into a pitch and this should read as an
   * OBJECT being hit, not a note. The pitch corruption still applies, so a delirious bed has
   * the machinery going out of true with itself.
   */
  private playClang(when: number, amount: number): void {
    const ctx = this.src.context();
    const bus = this.drumGain;
    if (!ctx || !bus) return;
    const base = this.corruptFreq(411);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.09 * (0.6 + 0.4 * amount), when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.34);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1750;
    bp.Q.value = 7;
    // 1 : 1.51 : 2.34 — deliberately not 1:2:3. Those would fuse into one tone.
    for (const r of [1, 1.51, 2.34]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = base * r;
      o.connect(bp);
      o.start(when);
      o.stop(when + 0.4);
    }
    // A noise transient on the attack: without it the hit has no front edge and reads as a
    // tone switching on rather than something being struck.
    bp.connect(g);
    g.connect(bus);
    this.playNoise(when, 0.03, 0.07, 'bandpass', 3200, 2.5);
  }

  private playSnare(when: number): void {
    this.playNoise(when, 0.13, 0.14, 'bandpass', 1800, 1.2);
  }

  /**
   * The redline line: a sawing, distorted riff note. Sawtooth because that is the waveform a
   * guitar pedal is modelled on and the only one of the four with enough partials to crunch
   * into; two detuned voices a fifth apart so it is not a single thin line; a lowpass that
   * CLOSES over the note so it has an envelope of its own rather than being a gated buzz; and
   * the soft clip on the way to the bus, which is what makes the difference between "saw" and
   * "guitar".
   *
   * Built per note like every other voice here rather than held open, so the riff stops when
   * the stage drops without a tail hanging over a bed that has moved on.
   */
  /**
   * A redline arp note: short, high, and duller than everything around it. The lowpass is the
   * whole design — at 142 BPM a bright square on every sixteenth is piercing within a bar, and
   * this layer's job is DENSITY, not attention. Two octaves over the root keeps it clear of both
   * the riff (which is under D1) and the lead (which walks over D3..A4).
   */
  private playArp(freq: number, when: number, dur: number, amount: number): void {
    const ctx = this.src.context();
    const bus = this.sawGain;
    if (!ctx || !bus) return;
    const g = ctx.createGain();
    const lvl = Ambience.RED_ARP_LEVEL * (0.14 + 0.1 * amount);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(lvl, when + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800 + 2200 * amount;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = this.corruptFreq(freq);
    o.connect(lp);
    lp.connect(g);
    g.connect(bus);
    o.start(when);
    o.stop(when + dur + 0.02);
  }

  private playSaw(freq: number, when: number, dur: number, amount: number): void {
    const ctx = this.src.context();
    const bus = this.sawGain;
    if (!ctx || !bus) return;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.22, when + 0.012); // fast attack: a pick, not a swell
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 6;
    // Opens on the attack and shuts again — the filter sweep is half of why a riff note reads
    // as played rather than as switched on. Scaled by how far into redline we are, so the note
    // brightens as the stage arrives instead of always arriving pre-bright.
    lp.frequency.setValueAtTime(400 + 2600 * amount, when);
    lp.frequency.exponentialRampToValueAtTime(300 + 500 * amount, when + dur);

    for (const [mult, det] of [
      [1, -6],
      [1.5, 7],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      // Corruption still reaches it: a delirious bed has the riff going out of true with the
      // pad under it, which is the point of routing every voice through corruptFreq.
      o.frequency.value = this.corruptFreq(freq * mult);
      o.detune.value = det;
      o.connect(lp);
      o.start(when);
      o.stop(when + dur + 0.02);
    }
    lp.connect(g);
    g.connect(bus);
  }

  private playHat(when: number, scale: number): void {
    this.playNoise(when, 0.045, 0.05 * scale, 'highpass', 6500, 0.7);
  }

  /** One filtered noise burst. Shared by every percussive voice. */
  private playNoise(when: number, dur: number, amp: number, type: BiquadFilterType, freq: number, q: number): void {
    const ctx = this.src.context();
    const bus = this.drumGain;
    const buf = this.ensureNoise();
    if (!ctx || !bus || !buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Start somewhere random in the buffer so repeated hats are not the same waveform.
    const off = Math.random() * (buf.duration - dur - 0.01);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(f);
    f.connect(g);
    g.connect(bus);
    src.start(when, Math.max(0, off));
    src.stop(when + dur + 0.02);
  }

  /** One second of white noise, built on first use. The bed owns its own copy rather than
   *  borrowing the renderer's: the renderer's buffer is torn down with the warehouse, and a
   *  bed that outlived its noise source would schedule hats against a null buffer. */
  private ensureNoise(): AudioBuffer | null {
    const ctx = this.src.context();
    if (!ctx) return null;
    if (this.noiseBuf) return this.noiseBuf;
    const n = Math.floor(ctx.sampleRate);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    return buf;
  }

  /** Tear the graph down and stop the pump. Safe to call when nothing is running. */
  stop(): void {
    if (this.pump !== null) {
      clearInterval(this.pump);
      this.pump = null;
    }
    for (const o of this.ambOscs) {
      try {
        o.stop();
      } catch {
        // Already stopped — nothing to do, and a throw here would abort teardown.
      }
    }
    this.ambOscs = [];
    // Every bus, not just the pad: leaving the lead or drum bus connected would keep a
    // scheduled note ringing after the owner is gone.
    const buses = [this.ambGain, this.leadGain, this.drumGain];
    // The drive path is a PARALLEL leg off the drum bus, so dropping drumGain alone would leave
    // the shaper connected to its destination with nothing feeding it — harmless, but the node
    // would outlive the owner and the next start would find the old one still wired in.
    const extra = [this.drumShaper, this.drumDrive];
    this.drumShaper = null;
    this.drumDrive = null;
    this.ambGain = null;
    this.leadGain = null;
    this.drumGain = null;
    const delay = this.ambDelay;
    this.ambDelay = null;
    const ac = this.src.context();
    if (ac) {
      for (const b of buses) b?.gain.setTargetAtTime(0, ac.currentTime, 0.2);
    }
    // Let the tail ring out before dropping the nodes, or the fade-out clicks.
    window.setTimeout(() => {
      buses.forEach((b) => b?.disconnect());
      delay?.disconnect();
      extra.forEach((n) => n?.disconnect());
    }, 900);
  }
}