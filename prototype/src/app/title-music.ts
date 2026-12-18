import { Injectable } from '@angular/core';
import { AudioVolume } from './audio-volume';

/**
 * The title tune: a LOOSE COVER of Korobeiniki (the Tetris theme) — square-wave
 * lead with a few cents of detune wobble per note (the cheap-detune sound of a
 * bad MIDI port), triangle bass alternating A2/E2, three altered spots so it
 * recognises as the tune without being the tune — layered with elements of the
 * Outside Place door: a faint 55/57.5 Hz saw drone bed and occasional
 * dissonant stab blips, so the menu's music carries the warehouse's menace.
 *
 * Root-level so the tune survives the boot -> menu handoff: it starts on the
 * boot gate (the user gesture the autoplay policy demands), keeps playing
 * through the disk-read dots, the splash AND the menu, and stops only when a
 * game begins (EngineService calls stop() on newGame/loadSlot).
 *
 * Scheduling: lookahead pump — a 90 ms wall-clock tick queues anything due
 * within a 250 ms audio-time horizon. The original whole-loop setTimeout re-arm
 * drifted against the audio clock and left silent gaps (the tab's audio
 * indicator flashed on and off). A silent looping source keeps the render graph
 * continuously active between notes, same reasoning as PcSpeaker.chime.
 */
@Injectable({ providedIn: 'root' })
export class TitleMusic {
  private ctx: AudioContext | null = null;
  private pump: number | null = null;
  private keepAliveSrc: AudioBufferSourceNode | null = null;
  private droneOsc: OscillatorNode[] = [];
  private nudge: (() => void) | null = null;
  private nextNoteTime = 0;
  private nextBassTime = 0;
  private noteIdx = 0;
  private bassIdx = 0;
  private running = false;
  private master: GainNode | null = null;

  /** Notes scheduled so far — a diagnostic for "is the pump scheduling at all?"
   *  (read via __titleMusic.notesScheduled, or the debug panel's sound check). */
  notesScheduled = 0;

  constructor(private readonly volume: AudioVolume) {
    this.volume.subscribe((v) => {
      if (this.master) this.master.gain.value = v;
    });
    // (the subscribe callback fires immediately with the current slider value)
  }

  /**
   * Start the tune. Call from inside a user gesture (the boot gate): Safari
   * wants the AudioContext BORN inside a gesture, and if the first resume is
   * refused a listener keeps nudging on every keypress/click until it runs.
   * Idempotent.
   */
  start(): void {
    if (this.running) return;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ac = new Ctor();
    this.ctx = ac;
    // Master gain: the debug-panel volume slider hangs here (AudioVolume fans
    // out to every audio system; each has its own context, so there is no bus).
    this.master = ac.createGain();
    this.master.gain.value = this.volume.value();
    this.master.connect(ac.destination);
    // Debug handle for the volume fan-out probe: the slider's effect has to be
    // assertable without a microphone.
    (window as unknown as { __titleMusicMaster?: GainNode }).__titleMusicMaster = this.master;
    // Debug handles (prototype convention, cf. __engine/__warehouse): let a probe
    // or the Safari console watch the context and the player over time.
    (window as unknown as { __bootAudio?: AudioContext }).__bootAudio = ac;
    (window as unknown as { __titleMusic?: TitleMusic }).__titleMusic = this;
    if (ac.state !== 'running') {
      ac.resume().catch(() => undefined);
      const nudge = (): void => {
        if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => undefined);
      };
      this.nudge = nudge;
      window.addEventListener('keydown', nudge);
      window.addEventListener('click', nudge);
    }
    this.running = true;
    (window as unknown as { __bootMusic?: boolean }).__bootMusic = true;
    this.nextNoteTime = ac.currentTime + 0.1;
    this.nextBassTime = ac.currentTime + 0.1;
    this.noteIdx = 0;
    this.bassIdx = 0;
    this.startDrone(ac);
    this.startKeepAlive(ac);
    this.pump = window.setInterval(() => this.pumpTune(), 90);
    this.pumpTune();
  }

  /** Silence and close. Called when a game begins; the desk and the warehouse
   *  have their own sounds, and the title tune must not follow them in. */
  stop(): void {
    if (this.pump !== null) {
      window.clearInterval(this.pump);
      this.pump = null;
    }
    if (this.nudge !== null) {
      window.removeEventListener('keydown', this.nudge);
      window.removeEventListener('click', this.nudge);
      this.nudge = null;
    }
    if (this.keepAliveSrc !== null) {
      try {
        this.keepAliveSrc.stop();
      } catch {
        // already stopped — nothing to clean up
      }
      this.keepAliveSrc = null;
    }
    for (const o of this.droneOsc) {
      try {
        o.stop();
      } catch {
        // already stopped
      }
    }
    this.droneOsc = [];
    const ac = this.ctx;
    this.ctx = null;
    (window as unknown as { __titleMusicMaster?: GainNode }).__titleMusicMaster = undefined;
    if (ac) ac.close().catch(() => undefined);
    this.running = false;
    (window as unknown as { __bootMusic?: boolean }).__bootMusic = false;
  }

  /** Debug fixture (cf. __bootMusic): is the tune playing right now? */
  get isRunning(): boolean {
    return this.running;
  }

  /** The live context, for diagnostics (the debug panel's sound check). */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /**
   * Two test tones, straight to the output — bypassing the tune, the master
   * gain and the volume slider:
   *
   *   tone 1 — 440 Hz on the context the tune uses (created, if needed, inside
   *            this call — i.e. inside the click);
   *   tone 2 — 880 Hz, ~1 s later, on a BRAND-NEW context created inside this
   *            same click.
   *
   * The pair isolates the failure: tone 1 audible + tone 2 silent means new
   * contexts are fine and the tune's existing one is cursed; tone 1 silent +
   * tone 2 audible means the page mutes the pre-existing context (a second
   * AudioContext, or one born in a keydown rather than a click, are the known
   * Safari-shaped suspects); both silent means the page mutes everything.
   * Call from a click: the click is the gesture Safari wants the contexts born
   * in.
   */
  testTones(): void {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!this.ctx) {
      this.ctx = new Ctor();
      (window as unknown as { __bootAudio?: AudioContext }).__bootAudio = this.ctx;
    }
    const ac = this.ctx;
    if (ac.state !== 'running') void ac.resume();
    this.blip(ac, 440, ac.currentTime + 0.05, 0.6);

    // A second, throwaway context — born in this same click, closed after the
    // test so it can't linger.
    const ac2 = new Ctor();
    if (ac2.state !== 'running') void ac2.resume();
    this.blip(ac2, 880, ac2.currentTime + 1.0, 0.6);
    window.setTimeout(() => void ac2.close().catch(() => undefined), 3000);
  }

  /** One sine blip, direct to the destination. */
  private blip(ac: AudioContext, hz: number, at: number, dur: number): void {
    const o = ac.createOscillator();
    o.type = 'sine';
    o.frequency.value = hz;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.3, at);
    g.gain.setValueAtTime(0.3, at + dur - 0.05);
    g.gain.linearRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    g.connect(ac.destination);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  /** Korobeiniki — the Tetris theme — as a LOOSE COVER, not a copy: three
   *  altered spots (a regrouped bar-3, a split peak, a B instead of A at the
   *  final cadence) so it recognises as the tune without being the tune.
   *  Playtest: "less like actual tetris" — the alterations are the dial.
   *
   *  [frequency Hz, length in eighth notes]; frequency 0 is a rest.
   */
  private static readonly TUNE: Array<[number, number]> = [
    [659.25, 2], [493.88, 1], [523.25, 1], [587.33, 2], [523.25, 1], [493.88, 1],
    [440.0, 2], [440.0, 1], [523.25, 1], [659.25, 2], [587.33, 1], [523.25, 1],
    [493.88, 2], [523.25, 2], [587.33, 2], [659.25, 2],
    [523.25, 2], [440.0, 2], [440.0, 2], [0, 2],
    [587.33, 3], [698.46, 1], [880.0, 1], [783.99, 1], [698.46, 1],
    [659.25, 3], [523.25, 1], [659.25, 2], [587.33, 1], [523.25, 1],
    [493.88, 3], [523.25, 1], [587.33, 2], [659.25, 2],
    [523.25, 2], [440.0, 2], [493.88, 2], [0, 2],
  ];

  /** Seconds per eighth note — brisk, but not drum'n'bass. */
  private static readonly TUNE_BEAT = 0.18;

  private pumpTune(): void {
    const ac = this.ctx;
    if (!ac || ac.state === 'closed') return;
    const B = TitleMusic.TUNE_BEAT;
    const horizon = ac.currentTime + 0.25;
    // The tempo wanders: a ±6% sine over ~9 s, shared by lead and bass, so the
    // whole tune sits off the metronome and drifts back. Playtest: "make the
    // beats off the tempo a bit" — this is the dial.
    const drift = 1 + 0.06 * Math.sin(performance.now() / 9000);
    while (this.nextNoteTime < horizon) {
      const [f, beats] = TitleMusic.TUNE[this.noteIdx % TitleMusic.TUNE.length];
      // Each note is rushed or dragged a little on its own (0.86–1.16 of its
      // written length) — a player, not a sequencer. 0.92 gate length leaves a
      // hair of air between notes, the chiptune staccato. Volumes are
      // deliberately loud: a quiet square-wave tune reads as "broken" even when
      // it is playing (Safari report: audio icon present, "I hear nothing").
      const human = drift * (0.86 + Math.random() * 0.3);
      if (f > 0) {
        this.notesScheduled++;
        this.voice(ac, f, 'square', this.nextNoteTime, beats * B * 0.92 * human, 0.16);
      }
      this.nextNoteTime += beats * B * human;
      this.noteIdx++;
    }
    while (this.nextBassTime < horizon) {
      this.voice(
        ac,
        this.bassIdx % 2 === 0 ? 110.0 : 82.41,
        'triangle',
        this.nextBassTime,
        2 * B * 0.9 * drift,
        0.18,
      );
      this.nextBassTime += 2 * B * drift;
      this.bassIdx++;
    }
    // Outside Place's signature, sprinkled in: an occasional dissonant stab
    // blip over the tune (~1% of pump ticks, i.e. roughly one every few
    // seconds) — the door's character arriving as texture, not as a second
    // instrument. User: elements of the door sounds brought to the menu.
    if (Math.random() < 0.012) {
      const at = ac.currentTime + 0.05;
      const o = ac.createOscillator();
      o.type = 'square';
      o.frequency.value = 500 + Math.random() * 700;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.09, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
      o.connect(g);
      g.connect(this.master ?? ac.destination);
      o.start(at);
      o.stop(at + 0.16);
    }
  }

  /** The Outside Place door's drone (55/57.5 Hz saws, the same pair the
   *  warehouse renderer uses), dropped to a faint bed under the tune. */
  private startDrone(ac: AudioContext): void {
    const gain = ac.createGain();
    gain.gain.value = 0.012;
    gain.connect(this.master ?? ac.destination);
    this.droneOsc = [55, 57.5].map((f) => {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(gain);
      o.start();
      return o;
    });
  }

  /** One second of silence, looped forever: present to the render graph (and to
   *  the browser's "this tab is playing audio" notion) without a single audible
   *  sample. Gain stays at -80 dB so even a buggy mix can't leak a hum. */
  private startKeepAlive(ac: AudioContext): void {
    if (this.keepAliveSrc) return;
    const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ac.createGain();
    g.gain.value = 0.0001;
    src.connect(g);
    g.connect(ac.destination);
    src.start();
    this.keepAliveSrc = src;
  }

  private voice(
    ac: AudioContext,
    freq: number,
    type: OscillatorType,
    t: number,
    dur: number,
    vol: number,
  ): void {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    // A few cents of drift per note — the detune wobble of a cheap MIDI port.
    o.detune.value = Math.random() * 14 - 7;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.setValueAtTime(vol, t + dur - 0.03);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master ?? ac.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
}