import { Injectable } from '@angular/core';
import { AudioVolume } from './audio-volume';
import { SharedAudio } from './shared-audio';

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
  private wowLfo: OscillatorNode | null = null;
  private wowGain: GainNode | null = null;

  /** Notes scheduled so far — a diagnostic for "is the pump scheduling at all?"
   *  (read via __titleMusic.notesScheduled, or the debug panel's sound check). */
  notesScheduled = 0;

  constructor(
    private readonly volume: AudioVolume,
    private readonly shared: SharedAudio,
  ) {
    this.volume.subscribe((v) => {
      if (this.master) this.master.gain.value = v;
    });
    // (the subscribe callback fires immediately with the current slider value)
  }

  /**
   * Born the AudioContext inside a user gesture — create (once) and resume — WITHOUT
   * making a sound. The boot gate calls this: it is the gesture the autoplay policy
   * demands, but the song itself waits for the PRESS ENTER splash. Idempotent.
   */
  unlock(): void {
    // One AudioContext for the whole app (SharedAudio): Safari goes dead silent
    // when a page runs several, so the tune hangs off the same context as the
    // mail chime and the door sounds. ensure() creates it inside this gesture.
    const ac = this.shared.ensure();
    if (!ac) return;
    this.ctx = ac;
    // Master gain: the debug-panel volume slider hangs here (AudioVolume fans
    // out to every audio system; the context is shared, the gain is per-system).
    if (this.master === null) {
      this.master = ac.createGain();
      this.master.gain.value = this.volume.value();
      this.master.connect(ac.destination);
      // Debug handle for the volume fan-out probe: the slider's effect has to be
      // assertable without a microphone.
      (window as unknown as { __titleMusicMaster?: GainNode }).__titleMusicMaster = this.master;
    }
    // Debug handles (prototype convention, cf. __engine/__warehouse): let a probe
    // or the Safari console watch the context and the player over time.
    (window as unknown as { __bootAudio?: AudioContext }).__bootAudio = ac;
    (window as unknown as { __titleMusic?: TitleMusic }).__titleMusic = this;
    // If the first resume was refused, a listener keeps nudging on every
    // keypress/click until the context runs. Added once, only while it is not
    // already running (a running context needs no nudge).
    if (ac.state !== 'running' && this.nudge === null) {
      ac.resume().catch(() => undefined);
      const nudge = (): void => {
        if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => undefined);
      };
      this.nudge = nudge;
      window.addEventListener('keydown', nudge);
      window.addEventListener('click', nudge);
    }
  }

  /**
   * Start the tune — the pump, the drone bed, the keep-alive. Call from inside a
   * user gesture, or after unlock() has born the context (the splash lands on a
   * timer, but the context is already running from the gate, so no new gesture is
   * needed). Idempotent.
   */
  start(): void {
    if (this.running) return;
    this.unlock();
    const ac = this.ctx;
    if (!ac) return;
    this.running = true;
    (window as unknown as { __bootMusic?: boolean }).__bootMusic = true;
    this.nextNoteTime = ac.currentTime + 0.1;
    this.nextBassTime = ac.currentTime + 0.1;
    this.noteIdx = 0;
    this.bassIdx = 0;
    this.startDrone(ac);
    this.startKeepAlive(ac);
    this.startWow(ac);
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
    if (this.wowLfo !== null) {
      try {
        this.wowLfo.stop();
      } catch {
        // already stopped
      }
      this.wowLfo = null;
    }
    this.wowGain?.disconnect();
    this.wowGain = null;
    this.master?.disconnect();
    this.master = null;
    (window as unknown as { __titleMusicMaster?: GainNode }).__titleMusicMaster = undefined;
    // The context is SHARED (SharedAudio) — the chime and the door sounds still
    // need it, so tear down only this tune's nodes, never the context itself.
    this.ctx = null;
    this.running = false;
    (window as unknown as { __bootMusic?: boolean }).__bootMusic = false;
  }

  /** Debug fixture (cf. __bootMusic): is the tune playing right now? */
  get isRunning(): boolean {
    return this.running;
  }

  /** The live context, for diagnostics (the debug panel's sound check). */
  get context(): AudioContext | null {
    return this.ctx ?? this.shared.context;
  }

  /**
   * Raw 440 Hz test tone on the SHARED context, straight to the destination —
   * bypassing the tune, the master gain and the volume slider. If this is
   * silent while the context reports `running`, the problem is below the graph
   * (browser delivery), not in our nodes. Call from a click: the click is the
   * gesture Safari wants the context born in. (The old two-tone variant that
   * created a throwaway second context is retired — a second context on the
   * page is exactly what Safari chokes on.)
   */
  testTone(): void {
    const ac = this.shared.ensure();
    if (!ac) return;
    if (ac.state !== 'running') void ac.resume();
    this.blip(ac, 440, ac.currentTime + 0.05, 0.8);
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

  /** Seconds per eighth note — deliberately dragged now. The old 0.18 was brisk;
   *  this sits heavier, like the tune is being played on a dying organ. */
  private static readonly TUNE_BEAT = 0.23;

  private pumpTune(): void {
    const ac = this.ctx;
    if (!ac || ac.state === 'closed') return;
    const B = TitleMusic.TUNE_BEAT;
    const horizon = ac.currentTime + 0.25;
    // The tempo wanders on two overlapping sines — a lurch, a settle, a lurch
    // again — so the whole tune sits off the metronome and never quite finds it
    // again. Playtest: "make the beats off the tempo a bit" — this is the dial.
    const now = performance.now();
    const drift = 1 + 0.07 * Math.sin(now / 9000) + 0.045 * Math.sin(now / 23000);
    while (this.nextNoteTime < horizon) {
      const [written, beats] = TitleMusic.TUNE[this.noteIdx % TitleMusic.TUNE.length];
      // Each note is rushed or dragged a little on its own (0.86–1.16 of its
      // written length) — a player, not a sequencer. 0.92 gate length leaves a
      // hair of air between notes, the chiptune staccato. Volumes are
      // deliberately loud: a quiet square-wave tune reads as "broken" even when
      // it is playing (Safari report: audio icon present, "I hear nothing").
      const human = drift * (0.86 + Math.random() * 0.3);
      // The melody occasionally lurches an octave or a semitone out of true (~8%
      // of notes) — right rhythm, wrong note, the cover never quite settling.
      let f = written;
      if (f > 0 && Math.random() < 0.08) {
        const roll = Math.random();
        if (roll < 0.4) f *= 2;
        else if (roll < 0.7) f /= 2;
        else f *= 1.0595;
      }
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
    // blip over the tune (~3.5% of pump ticks, roughly one every couple of
    // seconds) across a wide, ominous range — the door's character arriving as
    // texture, not as a second instrument. User: more of the door sounds in it.
    if (Math.random() < 0.035) {
      const at = ac.currentTime + 0.05;
      const o = ac.createOscillator();
      o.type = 'square';
      o.frequency.value = 350 + Math.random() * 1050;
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
    // 0.012 was a subliminal bed; 0.04 sits audible under the tune so the door's
    // presence is felt, not just implied. Still quiet enough to stay a bed.
    gain.gain.value = 0.04;
    gain.connect(this.master ?? ac.destination);
    this.droneOsc = [55, 57.5].map((f) => {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(gain);
      o.start();
      return o;
    });
    // 77.78 Hz rides under the door's pair a tritone above 55 — an undercurrent of
    // unease the door itself never quite reaches. Its own quieter gain so it tints
    // the bed rather than competing with it.
    const triGain = ac.createGain();
    triGain.gain.value = 0.015;
    triGain.connect(this.master ?? ac.destination);
    const tri = ac.createOscillator();
    tri.type = 'sawtooth';
    tri.frequency.value = 77.78;
    tri.connect(triGain);
    tri.start();
    this.droneOsc.push(tri);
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

  /** A slow tape-wobble LFO on every note's detune — the worn-tape "wow and
   *  flutter" that makes a cover sound like it's being played on something dying.
   *  ~0.7 Hz, ±7 cents, summed on top of each note's random detune. */
  private startWow(ac: AudioContext): void {
    if (this.wowLfo) return;
    this.wowGain = ac.createGain();
    this.wowGain.gain.value = 7; // cents of wobble
    this.wowLfo = ac.createOscillator();
    this.wowLfo.type = 'sine';
    this.wowLfo.frequency.value = 0.7;
    this.wowLfo.connect(this.wowGain);
    this.wowLfo.start();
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
    // A fifth of the notes bend in from slightly off-pitch — the pitch-wheel wobble
    // of a synth that can't hold tune; the rest sit at pitch (but see the detune).
    if (Math.random() < 0.22) {
      o.frequency.setValueAtTime(freq * (1 + (Math.random() * 0.16 - 0.08)), t);
      o.frequency.exponentialRampToValueAtTime(freq, t + 0.07);
    } else {
      o.frequency.setValueAtTime(freq, t);
    }
    // Wide detune wobble per note — ±20 cents, the sound of a cheap MIDI port that
    // has given up on staying in tune — plus the slow tape-wobble LFO summed on top.
    o.detune.value = Math.random() * 40 - 20;
    if (this.wowGain) this.wowGain.connect(o.detune);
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