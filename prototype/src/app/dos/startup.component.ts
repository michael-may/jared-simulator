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
 * typed out character by character, dots sweeping the screen while the disk is read,
 * then the WordArt splash — metallic JARED, script simulator, a flared version line —
 * and a blinking PRESS ENTER.
 *
 * View-level, not an engine phase: nothing here touches GameState, so a reload replays
 * the boot and the menu phase (and its autosave semantics) is unchanged. It REPLACES
 * the menu in the DOS view rather than overlaying it: menu-dos binds window keydown, so
 * an overlay would let one Enter both dismiss the boot and load slot 1 underneath.
 *
 * Enter during the terminal stages skips to the splash; Enter on the splash (or a
 * click) emits `started`. The modern view does not boot: the tube theater is the DOS
 * presentation's opening act, and a fake DOS prompt in the clean UI would read as a bug.
 */
@Component({
  selector: 'app-startup',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dos-crt boot-screen" (click)="skipOrStart()">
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
          this.after(350, () => this.beginLoading());
        }
      }, 95);
      this.timers.push(iv);
    });
  }

  private beginLoading(): void {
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

  /** Enter (or a click) mid-boot jumps to the splash; on the splash it starts. */
  skipOrStart(): void {
    if (this.stage() === 'splash') {
      this.started.emit();
      return;
    }
    this.clearTimers();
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
    // Metal without the groove: light-into-mid, no dark band. The dark middle row of
    // the old grooved fill cut straight through the 8px strokes and made the line
    // hard to read; this keeps a chrome read and the white sweep still flares over it.
    const metal = ctx.createLinearGradient(0, vy - 9, 0, vy + 2);
    metal.addColorStop(0, PALETTE[15]);
    metal.addColorStop(1, PALETTE[7]);
    ctx.fillStyle = metal;
    ctx.fillText('VERSION 2.1', W / 2, vy);
    const sweep = ((phase * 5) % (vw + 30)) - 15;
    ctx.save();
    ctx.beginPath();
    ctx.rect(vx + sweep, vy - 9, 7, 11);
    ctx.clip();
    ctx.fillStyle = PALETTE[15];
    ctx.fillText('VERSION 2.1', vx, vy);
    ctx.restore();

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
    if (event.key === 'Enter') {
      event.preventDefault();
      this.skipOrStart();
    }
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
  }
}