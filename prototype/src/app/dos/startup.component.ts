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
  inject,
  signal,
} from '@angular/core';
import { PALETTE } from './term';
import { TitleMusic } from '../title-music';
import { preloadGlb } from '../../render/glb-cache';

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
 * on-screen prompt; the blinking cursor is the affordance), a dot bar sweeps across
 * the tube while the disk is read — which is real: it preloads the warehouse's GLB
 * assets into the renderer's cache — then the WordArt splash — metallic JARED, script
 * simulator, a flared version line — and a blinking PRESS ENTER. The post-typing
 * gate BIRDS the audio context (TitleMusic.unlock — the user gesture the autoplay
 * policy demands) but stays silent; the title tune itself — a loose Korobeiniki
 * cover with the Outside Place door's drone bed and stab blips woven in — starts
 * when the PRESS ENTER splash lands and carries through the menu, stopping only
 * when a game begins. The disk read between gate and splash is deliberately quiet.
 *
 * View-level, not an engine phase: nothing here touches GameState, so a reload replays
 * the boot and the menu phase (and its autosave semantics) is unchanged. It REPLACES
 * the menu in the DOS view rather than overlaying it: menu-dos binds window keydown, so
 * an overlay would let one Enter both dismiss the boot and load slot 1 underneath.
 *
 * Any key or click after the command is typed runs it; while the command is still
 * typing (or before), input is ignored — the boot plays its animation out, with no
 * click-through to the splash; Enter or a click on the splash emits `started`. The modern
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

        /* No tube blur here, and that is deliberate rather than an omission.
         *
         * dos-crt and dos-screen are the SAME element on this screen, and the scanline overlay
         * is the element's ::after — so the filter: blur() dos-crt carries blurs the scanlines
         * and the pixel-art canvas along with the text. Blurring 2px-wide stripes does not
         * soften them, it merges them into a grey wash: the tube structure goes, and the result
         * reads as a filter over the screen rather than light coming out of it. The phosphor
         * glow this screen actually wants is the text-shadow further up, which is per-glyph and
         * never touches the scanlines or the chunky pixels.
         *
         * It removes the blur outright rather than dialling it down, which matters because the
         * complaint was that the screen looked right and then CLICKED blurry a moment later.
         * A reduced blur would still be there to arrive.
         *
         * NO BACKTICKS IN HERE. This comment lives inside the component's styles template
         * literal, so one backtick character closes the string and the AOT compiler reports
         * "Failed to resolve styles at position 0 to a string" — an error ng build prints with
         * no "error TS" anywhere in it, which is how it survived a grep for those.
         */
        filter: none;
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
      /* The dot bar travels across the tube as the real assets load: a row of dots
         filling from the left edge toward the right, the sweep itself the progress
         readout. No wrap, no glow. */
      .boot-dots {
        margin-top: 0.8em;
        color: #a8a8a8;
        white-space: pre;
        letter-spacing: 0.3em;
        overflow: hidden;
        max-width: 100%;
        min-height: 1.3em; /* hold the layout while the bar is empty */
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
  /** Real-preload state: GLBs landed so far, the dot-bar interval, the load start
   *  time (for the bar's time ramp), and a flag so a gate firing after teardown
   *  can't start the tune for a boot that no longer exists. */
  private preloadDone = 0;
  private barTimer: number | null = null;
  private loadStart = 0;
  private destroyed = false;

  private readonly music = inject(TitleMusic);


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
    // The gate keypress/click is the one moment the autoplay policy will
    // definitely accept: BIRD the audio context here (unlock), but stay silent.
    // The tune waits for the splash — the context is born in a gesture, and the
    // running context carries the tune when it starts.
    this.music.unlock();
    this.stage.set('loading');
    this.runPreload();
  }

  /** The WebGL assets the warehouse will need: the office cot, the three gun
   *  placeholders, and the Storage holster (T37).
   *  This is what makes the loading screen REAL — it fetches and parses them (into
   *  the renderer's GLB cache) while the player is still at the prompt, and the dot
   *  bar tracks the load instead of a fixed schedule.
   *  Only what the warehouse draws *on arrival* belongs here.
   *
   *  ⚠ STALE — flagged, not changed: this list predates T38, which is now done. The
   *  warehouse draws the 17 catalog models from `guns.json`, so the balance is
   *  backwards: it preloads three PLACEHOLDER guns that almost nothing draws any more
   *  and none of the seventeen the opening pile is made of. Those load on demand in the
   *  warehouse (~500 KB, 3–11 s under swiftshader), which is why the pile can show grey
   *  boxes for a moment after arrival.
   *  TBD: preload the real set and pay ~500 KB at boot, or keep on-demand and accept the
   *  pop. A boot-time cost, not a correctness bug — left alone deliberately. */
  private static readonly PRELOAD_URLS = [
    '/models/office/cot_placeholder.glb',
    '/models/guns/pistol_placeholder.glb',
    '/models/guns/shotgun_placeholder.glb',
    '/models/guns/ar15_placeholder.glb',
    '/models/props/holster.glb',
  ];

  /** The dot bar's full width, in dots — the sweep spans most of the tube. */
  private static readonly BAR_DOTS = 44;

  private runPreload(): void {
    const MIN_MS = 1300; // keep the screen up long enough to read it
    const MAX_MS = 6000; // a failed/slow asset must never hang the boot
    const TOTAL = StartupComponent.BAR_DOTS;
    const N = StartupComponent.PRELOAD_URLS.length;
    this.loadStart = performance.now();
    this.preloadDone = 0;
    this.dots.set('');

    // The real work: fetch + parse each GLB into the cache the renderer reads from.
    // preloadGlb never rejects (a missing asset resolves to null), so `all` always
    // settles — the bar advances and the gate fires even when an asset 404s.
    const all = Promise.all(
      StartupComponent.PRELOAD_URLS.map((url) =>
        preloadGlb(url).then(() => {
          this.preloadDone++;
        }),
      ),
    );

    // The dot bar travels across the screen: a time ramp guarantees a smooth sweep
    // even when the (small) GLBs land instantly, but it never sits at 100% while a
    // real load is still running — it holds just shy of full until every GLB has
    // landed, then runs out and snaps full as the splash takes over.
    const tick = (): void => {
      const timeFill = Math.min(1, (performance.now() - this.loadStart) / MIN_MS);
      const allLanded = this.preloadDone >= N;
      const fill = allLanded ? timeFill : Math.min(timeFill, 0.94);
      this.dots.set('.'.repeat(Math.round(fill * TOTAL)));
    };
    this.barTimer = window.setInterval(tick, 50);
    tick();

    // Gate the splash on real preload completion AND the minimum read time; the
    // MAX_MS race is the fallback so the boot proceeds even if an asset truly hangs.
    const minTime = new Promise<void>((resolve) => window.setTimeout(resolve, MIN_MS));
    const hardTimeout = new Promise<void>((resolve) => window.setTimeout(resolve, MAX_MS));
    void Promise.race([Promise.all([all, minTime]), hardTimeout]).then(() => {
      if (this.destroyed) return;
      if (this.barTimer !== null) {
        window.clearInterval(this.barTimer);
        this.barTimer = null;
      }
      this.dots.set('.'.repeat(TOTAL)); // snap the bar full as the splash lands
      this.stage.set('splash');
      this.startSplash();
      // The tune starts when the PRESS ENTER splash lands. The context was born
      // (unlocked) at the gate, so no new gesture is needed here.
      this.music.start();
    });
  }

  /** After the command is typed, ANY key or click runs it; on the splash, Enter or
   *  a click starts. While the command is still typing (or before), input is
   *  ignored — the boot plays its animation out. */
  skipOrStart(): void {
    if (this.stage() === 'splash') {
      this.started.emit();
      return;
    }
    if (this.awaitingInput) {
      this.beginLoading();
      return;
    }
    // idle / typing: the boot plays out on its own. A click-through to the splash
    // from here let users skip the whole typing + disk-read animation, which read
    // as the show being broken rather than skipped — so input is ignored.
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
    this.destroyed = true;
    this.clearTimers();
    if (this.splashTimer !== null) window.clearInterval(this.splashTimer);
    if (this.barTimer !== null) window.clearInterval(this.barTimer);
  }
}