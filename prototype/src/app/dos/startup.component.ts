import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  signal,
} from '@angular/core';
import { PALETTE } from './term';

/** The command the player "types" at the floppy prompt. */
const CMD = 'JAREDSIM.EXE';

/** The splash buffer: 192x108 "pixels", upscaled pixelated. Small on purpose — the
 *  chunk is the style. Everything drawn here is quantized to the CGA 16 afterwards. */
const SPLASH_W = 192;
const SPLASH_H = 108;

const PAL_RGB = PALETTE.map((h) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
]);

/** Nearest of the 16 CGA colors — the dithered chrome and the chunky script edges come
 *  out of this quantization, not out of gradients (user: too high-fidelity otherwise). */
function nearestCGA(r: number, g: number, b: number): number[] {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < PAL_RGB.length; i++) {
    const [pr, pg, pb] = PAL_RGB[i];
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return PAL_RGB[best];
}

/**
 * The boot sequence: a black tube, an A: prompt with a blinking cursor, the command
 * typed out character by character — then it WAITS for a keypress or click (no
 * on-screen prompt; the blinking cursor is the affordance), dots type in one at a
 * time while the disk is read, then the WordArt splash — metallic JARED, script
 * simulator, a flared version line — and a blinking PRESS ENTER. The splash hums
 * a terrible MIDI-ish rendition of the Tetris theme (WebAudio) until the menu takes
 * over; the post-typing gate is the user gesture the audio policy demands, so the
 * music is unlocked by the time the splash lands.
 *
 * View-level, not an engine phase: nothing here touches GameState, so a reload replays
 * the boot and the menu phase (and its autosave semantics) is unchanged. It REPLACES
 * the menu in the DOS view rather than overlaying it: menu-dos binds window keydown, so
 * an overlay would let one Enter both dismiss the boot and load slot 1 underneath.
 *
 * Any key or click after the command is typed runs it; any key or click mid-boot
 * skips to the splash; Enter or a click on the splash emits `started`. The modern
 * view does not boot: the tube theater is the DOS
 * presentation's opening act, and a fake DOS prompt in the clean UI would read as a bug.
 */
@Component({
  selector: 'app-startup',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dos-crt dos-screen boot-screen" (click)="skipOrStart()">
      @if (stage() !== 'splash') {
        <div class="boot-term">
          <div class="boot-line">
            <span class="boot-prompt">A:\\&gt;</span><span>{{ typed() }}</span
            ><span class="boot-cursor"></span>
          </div>
          @if (stage() === 'loading') {
            <div class="boot-cap">READING DISK IN A: — DO NOT REMOVE</div>
            <div class="boot-dots">{{ dots() }}</div>
          }
        </div>
      } @else {
        <!-- Chunky CGA pixel art on a low-res canvas, upscaled pixelated. Smooth CSS
             gradients read as too high-fi for the tube; the quantizer below is what
             makes chrome out of three grays and script out of a 20px brush face. -->
        <div class="boot-splash">
          <canvas
            #splash
            class="boot-canvas"
            [attr.width]="SPLASH_W"
            [attr.height]="SPLASH_H"
          ></canvas>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .boot-screen {
        display: flex;
        align-items: flex-start;
        justify-content: flex-start;
        cursor: default;
        user-select: none;
      }

      /* ---- the terminal stages ---- */
      .boot-term {
        font-size: min(1.9vw, 3.3vh);
        line-height: 1.35;
        padding-top: 0.4em;
      }
      .boot-prompt {
        color: #fcfc54;
      }
      .boot-cursor {
        display: inline-block;
        width: 0.6em;
        height: 1.1em;
        margin-left: 1px;
        vertical-align: text-bottom;
        background: #a8a8a8;
        animation: boot-blink 1.06s step-end infinite;
      }
      .boot-cap {
        margin-top: 1.6em;
        color: #a8a8a8;
      }
      /* Dots type in one at a time, the way a terminal progress indicator would —
         no sweep, no glow: the accumulation is the whole animation. */
      .boot-dots {
        margin-top: 0.8em;
        color: #a8a8a8;
        white-space: pre;
        letter-spacing: 0.35em;
      }
      @keyframes boot-blink {
        0%,
        49% {
          opacity: 1;
        }
        50%,
        100% {
          opacity: 0;
        }
      }

      /* ---- the splash ---- */
      .boot-splash {
        margin: auto;
        display: flex;
        flex-direction: column;
        align-items: center;
        animation: boot-fade 0.6s steps(4) both;
      }
      @keyframes boot-fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
      /* Chunk is the style: a 192x108 buffer upscaled with no smoothing. */
      .boot-canvas {
        image-rendering: pixelated;
        width: min(92vw, 980px);
        height: auto;
      }
    `,
  ],
})
export class StartupComponent implements OnInit, OnDestroy {
  @Output() readonly started = new EventEmitter<void>();

  readonly stage = signal<'idle' | 'typing' | 'loading' | 'splash'>('idle');
  readonly typed = signal('');
  readonly dots = signal('');
  readonly SPLASH_W = SPLASH_W;
  readonly SPLASH_H = SPLASH_H;

  @ViewChild('splash') private splashRef?: ElementRef<HTMLCanvasElement>;

  private timers: number[] = [];
  private typedIdx = 0;
  private splashTimer: number | null = null;
  private ticks = 0;
  /** Set once JAREDSIM.EXE is fully typed: the boot waits here for a key or
   *  click (no on-screen prompt — the blinking cursor is the affordance). */
  private awaitingInput = false;

  // ---- title-screen music state ----
  private audio: AudioContext | null = null;
  private musicPump: number | null = null;
  private musicGesture: (() => void) | null = null;
  private musicRunning = false;
  private noteIdx = 0;
  private nextNoteTime = 0;
  private bassIdx = 0;
  private nextBassTime = 0;
  private keepAliveSrc: AudioBufferSourceNode | null = null;

  ngOnInit(): void {
    // The cursor blinks alone for a beat first — a prompt that types the instant it
    // appears reads as a replay, not as a machine waking up.
    this.after(800, () => {
      this.stage.set('typing');
      const iv = window.setInterval(() => {
        this.typedIdx++;
        this.typed.set(CMD.slice(0, this.typedIdx));
        if (this.typedIdx >= CMD.length) {
          window.clearInterval(iv);
          // The boot does not run itself: it waits for the player. This gate is
          // also the user gesture the audio policy demands, so the title music
          // is unlocked by the time the splash lands.
          this.awaitingInput = true;
        }
      }, 95);
      this.timers.push(iv);
    });
  }

  private beginLoading(): void {
    this.awaitingInput = false;
    // The gate keypress/click is the one moment the audio policy will definitely
    // accept: create the AudioContext HERE, inside the gesture, not 2.5 s later
    // at the splash. Safari in particular wants the context born in a gesture.
    this.ensureAudio();
    this.stage.set('loading');
    // Paced like a real disk read: slow seek dots, then chunks a few at a time,
    // then the burst — the rest of the file landing quickly once the head is
    // positioned. [gap ms, dots this tick].
    const steps: Array<[number, number]> = [
      [420, 1],
      [420, 1],
      [420, 1],
      [240, 2],
      [240, 3],
      [60, 5],
      [60, 5],
      [60, 4],
    ];
    let i = 0;
    const add = (): void => {
      if (i >= steps.length) return;
      const [gap, count] = steps[i++];
      this.after(gap, () => {
        this.dots.update((d) => d + '.'.repeat(count));
        add();
      });
    };
    add();
    this.after(2500, () => {
      this.stage.set('splash');
      this.startSplash();
    });
  }

  /** After the command is typed, ANY key or click runs it; mid-boot, any key or
   *  click skips to the splash; on the splash, Enter or a click starts. */
  skipOrStart(): void {
    if (this.stage() === 'splash') {
      this.started.emit();
      return;
    }
    if (this.awaitingInput) {
      this.beginLoading();
      return;
    }
    this.clearTimers();
    // Mid-boot skip still lands on the splash: give the audio context the
    // gesture-born treatment too (Safari wants it created in a gesture).
    this.ensureAudio();
    this.typedIdx = CMD.length;
    this.typed.set(CMD);
    this.stage.set('splash');
    this.startSplash();
  }

  /**
   * One frame of the splash, drawn small and quantized: chrome is three grays banded
   * and dithered by the quantizer, the script is a 20px brush face whose upscale does
   * the chunking, the version flare is a clipped white band sweeping the text. Redrawn
   * on a ~8 fps interval — the frame rate is part of the look.
   */
  private drawSplash(): void {
    const cv = this.splashRef?.nativeElement;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const W = SPLASH_W;
    const H = SPLASH_H;
    const phase = this.ticks++;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = PALETTE[0];
    ctx.fillRect(0, 0, W, H);

    // JARED — the Word 95 clipart preset: per-letter arch and slant, a dark-red
    // extruded side for the bevel depth, chrome bands on the face. Letter by letter
    // because the arch and the per-glyph extrude both need the position; the
    // quantizer chunks the gradient bands into the metallic rows afterwards.
    ctx.font = 'bold 34px Impact, "Arial Black", sans-serif';
    const jy = 46;
    const chrome = ctx.createLinearGradient(0, jy - 30, 0, jy + 4);
    chrome.addColorStop(0, PALETTE[15]);
    chrome.addColorStop(0.35, PALETTE[7]);
    chrome.addColorStop(0.5, PALETTE[8]);
    chrome.addColorStop(0.55, PALETTE[15]);
    chrome.addColorStop(0.8, PALETTE[7]);
    chrome.addColorStop(1, PALETTE[15]);
    ctx.save();
    ctx.transform(1, 0, -0.22, 1, 0, 0); // the slant
    const word = [...'JARED'];
    const widths = word.map((ch) => ctx.measureText(ch).width + 1);
    const total = widths.reduce((a, b) => a + b, 0);
    ctx.textAlign = 'left';
    // The shear shifts the word left as y grows; start right to compensate.
    let x = W / 2 - total / 2 + 8;
    word.forEach((ch, i) => {
      const t = (i + 0.5) / word.length;
      const y = jy - Math.sin(t * Math.PI) * 5; // arch: the middle letters ride high
      ctx.fillStyle = PALETTE[4]; // extruded side, down-right
      ctx.fillText(ch, x + 2, y + 2);
      ctx.fillStyle = chrome;
      ctx.fillText(ch, x, y);
      x += widths[i];
    });
    ctx.restore();
    ctx.textAlign = 'center';

    // simulator — brush script in gold, offset right the way WordArt stacked its halves.
    ctx.save();
    ctx.translate(W / 2 + 16, 62);
    ctx.rotate(-0.05);
    ctx.font = 'bold italic 23px "Brush Script MT", "Bradley Hand Bold", cursive';
    // Cyan into magenta, not gold: the warm script sat too close to the red extrude
    // on JARED and muddied both; the cool pair separates from it and from the chrome.
    const script = ctx.createLinearGradient(0, -18, 0, 6);
    script.addColorStop(0, PALETTE[11]);
    script.addColorStop(1, PALETTE[13]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = PALETTE[0];
    ctx.strokeText('simulator', 0, 0);
    ctx.fillStyle = script;
    ctx.fillText('simulator', 0, 0);
    ctx.restore();

    // VERSION 2.1 — gray metal with a white shine band sweeping across the letters.
    ctx.font = '10px "Courier New", monospace';
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '2px';
    const vy = 84;
    const vw = ctx.measureText('VERSION 2.1').width;
    // textAlign is 'center' from the JARED pass: everything on this line positions off
    // the centre, vx is only the left edge the shine clip and the stars hang off.
    const vx = W / 2 - vw / 2;
    // One fill, one animated gradient: the flare is a white band INSIDE the gradient
    // that fills the letters, so the highlight cannot mismatch the metal. The old
    // flare was a second flat-white pass clipped to a rect — and it was drawn at `vx`
    // while the base fill went at `W/2`, so under center alignment the "shine" landed
    // half a line-width away from the text it was supposed to light.
    const band = ((phase * 0.05) % 1.4) - 0.2; // 0..1 across the line, with off-time
    const shine = ctx.createLinearGradient(vx - 8, 0, vx + vw + 8, 0);
    const cl = (v: number): number => Math.max(0, Math.min(1, v));
    shine.addColorStop(0, PALETTE[7]);
    if (band - 0.1 > 0) shine.addColorStop(cl(band - 0.1), PALETTE[7]);
    if (band >= 0 && band <= 1) {
      // Two white stops with room between them: a single stop with gray on both sides
      // is a zero-width band (an instant, not an area) and the flare vanished; an
      // 0.08 core quantized down to a couple of speck pixels, not a shine. The core is
      // ~a character-and-a-half wide now, ramps either side.
      shine.addColorStop(cl(band), PALETTE[15]);
      shine.addColorStop(cl(band + 0.18), PALETTE[15]);
      shine.addColorStop(cl(band + 0.28), PALETTE[7]);
    }
    shine.addColorStop(1, PALETTE[7]);
    ctx.fillStyle = shine;
    ctx.fillText('VERSION 2.1', W / 2, vy);

    // Two stars, blinking out of phase.
    ctx.fillStyle = PALETTE[14];
    if (phase % 8 < 4) this.star(ctx, vx - 10, vy - 5);
    if ((phase + 4) % 8 < 4) this.star(ctx, vx + vw + 6, vy - 5);

    // PRESS ENTER — blinks like the terminal cursor did.
    if (phase % 8 < 4) {
      ctx.font = '9px "Courier New", monospace';
      ctx.fillStyle = PALETTE[11];
      ctx.fillText('PRESS ENTER', W / 2, 101);
    }

    // The CGA pass: every pixel snaps to the nearest of the 16.
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const q = nearestCGA(d[i], d[i + 1], d[i + 2]);
      d[i] = q[0];
      d[i + 1] = q[1];
      d[i + 2] = q[2];
    }
    ctx.putImageData(img, 0, 0);
  }

  private star(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillRect(x + 1, y, 1, 3);
    ctx.fillRect(x, y + 1, 3, 1);
  }

  private startSplash(): void {
    if (this.splashTimer !== null) return;
    this.splashTimer = window.setInterval(() => this.drawSplash(), 125);
    this.drawSplash();
    this.armMusic();
  }

  /**
   * Korobeiniki — the Tetris theme — as a LOOSE COVER, not a copy: square-wave
   * lead with a few cents of drift per note (the cheap-detune wobble of a bad
   * soundfont), triangle bass alternating A2/E2 every two beats, three altered
   * spots (a regrouped bar-3, a split peak, a B instead of A at the final
   * cadence) so it recognises as the tune without being the tune. Playtest:
   * "less like actual tetris" — the alterations are the dial.
   *
   * [frequency Hz, length in eighth notes]; frequency 0 is a rest.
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

  /**
   * Create the AudioContext. Safari wants the context BORN inside a user gesture,
   * so this runs from the gate keypress/click (beginLoading), not from the splash.
   * Idempotent; an existing suspended context gets a resume nudge while we're
   * still inside a gesture.
   */
  private ensureAudio(): void {
    if (this.audio) {
      if (this.audio.state !== 'running') this.audio.resume().catch(() => undefined);
      return;
    }
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ac = new Ctor();
    this.audio = ac;
    // Debug handle (prototype convention, cf. __engine/__warehouse): lets a probe
    // or the Safari console watch the context state over time.
    (window as unknown as { __bootAudio?: AudioContext }).__bootAudio = ac;
    if (ac.state !== 'running') ac.resume().catch(() => undefined);
  }

  /**
   * Called when the splash appears. The context should already exist and be
   * running (the gate created it inside a gesture); if it is somehow still
   * suspended — Safari can refuse the first resume — a listener keeps nudging
   * resume() on EVERY keypress/click until the context actually runs. If the
   * player leaves the title screen before that, the music never plays, which is
   * fine.
   */
  private armMusic(): void {
    const ac = this.audio;
    if (!ac) return;
    const go = (): void => {
      if (this.musicRunning) return;
      this.musicRunning = true;
      this.dropMusicGesture();
      this.startTune(ac.currentTime + 0.1);
      (window as unknown as { __bootMusic?: boolean }).__bootMusic = true;
    };
    if (ac.state === 'running') {
      go();
      return;
    }
    this.musicGesture = (): void => {
      ac
        .resume()
        .then(() => {
          if (ac.state === 'running') go();
        })
        .catch(() => undefined);
    };
    window.addEventListener('keydown', this.musicGesture as EventListener);
    window.addEventListener('pointerdown', this.musicGesture as EventListener);
  }

  private dropMusicGesture(): void {
    if (this.musicGesture !== null) {
      window.removeEventListener('keydown', this.musicGesture as EventListener);
      window.removeEventListener('pointerdown', this.musicGesture as EventListener);
      this.musicGesture = null;
    }
  }

  /**
   * Lookahead scheduler ("a tale of two clocks"): a 90 ms wall-clock tick queues
   * anything due within the next 250 ms of AUDIO time. The old whole-loop
   * setTimeout re-arm drifted against the audio clock and left silent gaps
   * between loops — the tab's audio indicator flashed on and off. The same tick
   * also resumes the context if the browser suspended it, and a silent looping
   * source keeps the render graph continuously active between notes.
   */
  private startTune(at: number): void {
    const ac = this.audio;
    if (!ac) return;
    this.noteIdx = 0;
    this.nextNoteTime = at;
    this.bassIdx = 0;
    this.nextBassTime = at;
    this.startKeepAlive(ac);
    this.pumpTune();
    this.musicPump = window.setInterval(() => {
      const a = this.audio;
      if (!a) return;
      if (a.state === 'suspended') a.resume().catch(() => undefined);
      if (a.state !== 'closed') this.pumpTune();
    }, 90);
  }

  private pumpTune(): void {
    const ac = this.audio;
    if (!ac || ac.state === 'closed') return;
    const B = StartupComponent.TUNE_BEAT;
    const horizon = ac.currentTime + 0.25;
    // The tempo wanders: a ±6% sine over ~9 s, shared by lead and bass, so the
    // whole tune sits off the metronome and drifts back. Playtest: "make the
    // beats off the tempo a bit" — this is the dial.
    const drift = 1 + 0.06 * Math.sin(performance.now() / 9000);
    while (this.nextNoteTime < horizon) {
      const [f, beats] = StartupComponent.TUNE[this.noteIdx % StartupComponent.TUNE.length];
      // Each note is rushed or dragged a little on its own (0.86–1.16 of its
      // written length) — a player, not a sequencer. 0.92 gate length leaves a
      // hair of air between notes, the chiptune staccato. Volumes are
      // deliberately loud: a quiet square-wave tune reads as "broken" even when
      // it is playing (Safari report: audio icon present, "I hear nothing").
      const human = drift * (0.86 + Math.random() * 0.3);
      if (f > 0) this.voice(ac, f, 'square', this.nextNoteTime, beats * B * 0.92 * human, 0.16);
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
    g.connect(ac.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private stopMusic(): void {
    if (this.musicPump !== null) window.clearInterval(this.musicPump);
    this.musicPump = null;
    this.dropMusicGesture();
    if (this.keepAliveSrc !== null) {
      try {
        this.keepAliveSrc.stop();
      } catch {
        // already stopped — nothing to clean up
      }
      this.keepAliveSrc = null;
    }
    const ac = this.audio;
    this.audio = null;
    if (ac) ac.close().catch(() => undefined);
  }

  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') event.preventDefault();
    // The post-typing gate takes ANY key, but the splash keeps its own contract
    // (the canvas says PRESS ENTER) — other keys must not start the game there.
    if (this.stage() === 'splash' && event.key !== 'Enter') return;
    this.skipOrStart();
  }

  private after(ms: number, fn: () => void): void {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private clearTimers(): void {
    for (const t of this.timers) {
      window.clearTimeout(t);
      window.clearInterval(t);
    }
    this.timers = [];
  }

  ngOnDestroy(): void {
    this.clearTimers();
    if (this.splashTimer !== null) window.clearInterval(this.splashTimer);
    this.stopMusic();
  }
}