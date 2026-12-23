import { PALETTE } from '../../palette';

/**
 * Minimal CP437-ish character-cell terminal buffer.
 *
 * The point of this file is the *constraint*: every visual in the DOS view has to
 * be expressible as one character in one of 16 colors on one of 16 backgrounds.
 * No gradients, no antialiasing, no sub-cell positioning. Building on a real
 * grid means the palette and resolution limits are enforced by the data
 * structure instead of by taste.
 *
 * Deliberately framework-free (see ARCHITECTURE.md §3) — it is a buffer, not a
 * component, and could move to `engine/` if it ever needed to be headless.
 */

/**
 * Background index for "not painted". The palette has 16 colours, so this is a 17th
 * entry that means *no background at all*.
 *
 * It has to be the constructor default rather than a caller's choice: an unpainted cell
 * used to be index 0, i.e. opaque black, which made a character grid over a 3D view a
 * black rectangle with holes in it. The opaque screens are unaffected — they call
 * `clear()`, which paints the field explicitly.
 */
/** Re-exported so `./term` remains the one place existing importers reach for it. */
export { PALETTE };

export const TRANSPARENT_BG = 16;

/** Named aliases so layout code reads as intent rather than magic numbers. */
export const C = {
  black: 0,
  blue: 1,
  green: 2,
  cyan: 3,
  red: 4,
  magenta: 5,
  brown: 6,
  grey: 7,
  dgrey: 8,
  lblue: 9,
  lgreen: 10,
  lcyan: 11,
  lred: 12,
  lmagenta: 13,
  yellow: 14,
  white: 15,
} as const;

/**
 * One colour per MULTIPLIER TIER, coldest first: grey -> light blue -> yellow -> red. A status
 * row draws TWO of them: entry `n` is the track (the tier you are ON) and entry `n+1` is the fill
 * (the tier you are climbing toward). So 1x is a grey bar filling blue, 2x is blue filling yellow,
 * 3x is yellow filling red.
 *
 * Clamped at the top rung, not wrapped: there is nothing above 4x, so the last tier fills with
 * its own colour and the row stays red end to end. A wrap would paint grey into a red track
 * and read as a fifth tier that does not exist.
 *
 * The array is meant to track MULT_LEVELS, so a ladder change and a colour change are one edit.
 * Two earlier forms were wrong in the same way: a five-colour ramp banded across the BAR by cell
 * position (a half-full bar came out grey-then-blue-then-yellow, reading as three meters), and
 * then one uniform colour per row (which threw away the "next" half).
 *
 * HERE rather than in the desk component because the WAREHOUSE's STATUS panel draws the same
 * meter (T68) and a shared fact used by two screens lives in the layer below both.
 */
export const TIER_RAMP = [C.grey, C.lblue, C.yellow, C.lred];

/**
 * The DEL bar's rungs, indexed by `state.delirium.tier` (0..4).
 *
 * Deliberately NOT `TIER_RAMP`. That ramp is the multiplier's 1x-4x ladder and starts at index 1;
 * delirium has a tier 0 that means "nothing is happening", and handing TIER_RAMP a 0 would ask
 * for `TIER_RAMP[-1]`. Two systems that both happen to have four rungs are not on one ladder.
 *
 * Calm grey while flat, then up through yellow and red — the same direction FILTH reads in, so the
 * two meters that feed each other do not disagree about what bad looks like.
 *
 * Indexed by TIER, which is why it is five long for four tiers: index 0 is the flat rung.
 */
export const DELIRIUM_RAMP = [C.dgrey, C.yellow, C.yellow, C.lred, C.lred];

export interface Style {
  fg?: number;
  bg?: number;
}

/** Sparkline ramp, darkest to brightest block (CP437 lower eighths → full block). */
const RAMP = '▁▂▃▄▅▆▇█';

const SINGLE = { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│' };
const DOUBLE = { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║' };

export class Term {
  readonly w: number;
  readonly h: number;
  private readonly ch: string[];
  private readonly fg: Uint8Array;
  private readonly bg: Uint8Array;
  private readonly hits: { x: number; y: number; w: number; h: number; id: string }[] = [];

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.ch = new Array<string>(w * h).fill(' ');
    this.fg = new Uint8Array(w * h);
    this.bg = new Uint8Array(w * h).fill(TRANSPARENT_BG);
  }

  clear(fg = C.grey, bg = C.black): void {
    this.ch.fill(' ');
    this.fg.fill(fg);
    this.bg.fill(bg);
  }

  private at(x: number, y: number): number {
    return y * this.w + x;
  }

  /** Write one character, clipped at the buffer edge. */
  px(x: number, y: number, ch: string, st: Style = {}): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = this.at(x, y);
    this.ch[i] = ch;
    if (st.fg !== undefined) this.fg[i] = st.fg;
    if (st.bg !== undefined) this.bg[i] = st.bg;
  }

  /** Write a string left-to-right, clipped. Never wraps. */
  str(x: number, y: number, text: string, st: Style = {}): void {
    for (let i = 0; i < text.length; i++) this.px(x + i, y, text[i], st);
  }

  /** Write a string truncated (with an ellipsis) so it always fits `w`. */
  strFit(x: number, y: number, text: string, w: number, st: Style = {}): void {
    const s = text.length > w ? text.slice(0, Math.max(0, w - 1)) + '…' : text;
    this.str(x, y, s, st);
  }

  /** Right-aligned string inside [x, x+w). */
  strRight(x: number, y: number, text: string, w: number, st: Style = {}): void {
    const s = text.length > w ? text.slice(text.length - w) : text;
    this.str(x + w - s.length, y, s, st);
  }

  /** Centered string inside [x, x+w). */
  strCenter(x: number, y: number, text: string, w: number, st: Style = {}): void {
    this.str(x + Math.max(0, Math.floor((w - text.length) / 2)), y, text, st);
  }

  /** Full-width bar of one colour (inverse-video style), with optional text. */
  bar(y: number, bg: number, fg: number, text?: string): void {
    for (let x = 0; x < this.w; x++) this.px(x, y, ' ', { fg, bg });
    if (text) this.str(1, y, text, { fg, bg });
  }

  hline(x: number, y: number, w: number, ch = '─', st: Style = {}): void {
    for (let i = 0; i < w; i++) this.px(x + i, y, ch, st);
  }

  vline(x: number, y0: number, y1: number, ch = '│', st: Style = {}): void {
    for (let y = y0; y <= y1; y++) this.px(x, y, ch, st);
  }

  /** Box with all four sides; optional title stamped into the top edge. */
  box(x: number, y: number, w: number, h: number, st: Style = {}, title?: string): void {
    const b = SINGLE;
    this.px(x, y, b.tl, st);
    this.px(x + w - 1, y, b.tr, st);
    this.px(x, y + h - 1, b.bl, st);
    this.px(x + w - 1, y + h - 1, b.br, st);
    this.hline(x + 1, y, w - 2, b.h, st);
    this.hline(x + 1, y + h - 1, w - 2, b.h, st);
    this.vline(x, y + 1, y + h - 2, b.v, st);
    this.vline(x + w - 1, y + 1, y + h - 2, b.v, st);
    if (title) this.str(x + 2, y, ` ${title} `, st);
  }

  /** Draw a box using double-line characters (used for the outer frame). */
  boxDouble(x: number, y: number, w: number, h: number, st: Style = {}, title?: string): void {
    const b = DOUBLE;
    this.px(x, y, b.tl, st);
    this.px(x + w - 1, y, b.tr, st);
    this.px(x, y + h - 1, b.bl, st);
    this.px(x + w - 1, y + h - 1, b.br, st);
    this.hline(x + 1, y, w - 2, b.h, st);
    this.hline(x + 1, y + h - 1, w - 2, b.h, st);
    this.vline(x, y + 1, y + h - 2, b.v, st);
    this.vline(x + w - 1, y + 1, y + h - 2, b.v, st);
    if (title) this.str(x + 2, y, ` ${title} `, st);
  }

  /** Fill a rectangle with one character. */
  fill(x: number, y: number, w: number, h: number, ch = ' ', st: Style = {}): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) this.px(xx, yy, ch, st);
    }
  }

  /**
   * Sparkline: map `values` across `w` columns using the 8-level block ramp.
   * Used instead of candles — the ramp is what a text-mode chart can actually do,
   * and it keeps OHLC in a readout line rather than trying to fake candle bodies.
   */
  spark(x: number, y: number, w: number, values: readonly number[], st: Style = {}): void {
    if (values.length === 0 || w <= 0) return;
    let lo = values[0];
    let hi = values[0];
    for (const v of values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const span = hi - lo;
    for (let i = 0; i < w; i++) {
      // sample the last w values so the newest data sits at the right edge
      const src = values.length <= w ? values[values.length - w + i] : values[i];
      if (src === undefined) continue;
      const t = span === 0 ? 1 : (src - lo) / span;
      const level = Math.min(RAMP.length - 1, Math.max(0, Math.round(t * (RAMP.length - 1))));
      this.px(x + i, y, RAMP[level], st);
    }
  }

  /**
   * Filled area chart over a `w`×`h` cell block: one column per sample, filled down
   * to the bottom of the box with `░` and capped with `█`.
   *
   * This is why the DOS view has no candlesticks. A text grid can express a *shape*
   * per column but not an open/body/close triplet, so OHLC moves to a readout line and
   * the chart becomes a trend picture. That is a real difference in what the player can
   * see, not just a restyle.
   */
  area(
    x: number,
    y: number,
    w: number,
    h: number,
    values: readonly number[],
    st: Style = {},
    colorFor?: (v: number, prev: number | undefined) => Style,
  ): void {
    if (values.length === 0 || w <= 0 || h <= 0) return;
    // Window FIRST, then normalise over the window. Scaling over the whole series while
    // drawing only its tail made recent price action a flat sliver against an old high —
    // the picture barely moved even when it was updating. The caller owns the window; the
    // scale must describe what is actually on screen.
    const start = Math.max(0, values.length - w);
    const win = values.slice(start);
    let lo = win[0];
    let hi = win[0];
    for (const v of win) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const span = hi - lo;
    const track: Style = { fg: C.dgrey };
    for (let i = 0; i < w; i++) {
      // Right-anchored: the newest sample sits on the right edge. Negative indices
      // self-skip, so a series shorter than the box grows from the right.
      const gi = values.length - w + i; // index into the FULL series, not the column
      const src = values[gi];
      if (src === undefined) continue;
      const t = span === 0 ? 1 : (src - lo) / span;
      const row = y + h - 1 - Math.round(t * (h - 1));
      for (let yy = row; yy < y + h; yy++) this.px(x + i, yy, '░', track);
      // Per-point colour (tick direction); the fill below stays on the neutral track either
      // way, so the shape still reads as one picture.
      //
      // `colorFor` is a CALLBACK rather than a per-column array on purpose. An array is
      // indexed by column here but a caller building it from the series naturally indexes it
      // by sample — and once the buffer outgrew the box those disagree, painting the oldest
      // samples' colours onto the newest samples' heights. That is the same windowing bug
      // that froze this chart once already, so the alignment is now structural: the callback
      // receives the value AND its predecessor from the full series.
      this.px(x + i, row, '█', colorFor?.(src, values[gi - 1]) ?? st);
    }
  }

  /** Horizontal bar meter, `█` blocks over `░` track — used for cash/equity gauges. */
  meter(x: number, y: number, w: number, frac: number, st: Style = {}): void {
    const f = Math.max(0, Math.min(1, frac));
    const n = Math.round(f * w);
    for (let i = 0; i < w; i++) {
      this.px(x + i, y, i < n ? '█' : '░', st);
    }
  }

  private static esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * Mark a rectangle clickable. `id` is looked up by the host component's delegated
   * click handler, so regions are declared by identity rather than position.
   *
   * Regions exist so the menus can be driven by mouse without abandoning the grid:
   * a real DOS program was as likely to be mouse-driven as not, and a keyboard-only
   * rule was a constraint we invented. Clicks are resolved by the **browser** against
   * the emitted `data-hit` spans rather than by converting mouse coordinates to cell
   * coordinates — that conversion needs the font's advance width, which is exactly the
   * measurement that was wrong (and silently so) when the chart was probed. Overlapping
   * regions resolve to the one declared last, so a small control drawn on top of a
   * larger row wins.
   */
  hit(x: number, y: number, w: number, h: number, id: string): void {
    this.hits.push({ x, y, w, h, id });
  }

  /** Hit id covering a cell, or '' — used by tests and by anything hit-testing by hand. */
  hitAt(x: number, y: number): string {
    let found = '';
    for (const r of this.hits) {
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) found = r.id;
    }
    return found;
  }

  /**
   * Greedy word wrap into `cols`-wide lines. Word-level, never character-level: a
   * terminal reads as a terminal because words stay whole. A single word longer than
   * the column is hard-split rather than dropped, since prices and tickers must not
   * silently vanish.
   */
  static wrap(text: string, cols: number): string[] {
    const out: string[] = [];
    for (const para of text.split('\n')) {
      if (para.trim() === '') {
        out.push('');
        continue;
      }
      let line = '';
      for (const word of para.trim().split(/\s+/)) {
        let w = word;
        while (w.length > cols) {
          if (line !== '') {
            out.push(line);
            line = '';
          }
          out.push(w.slice(0, cols));
          w = w.slice(cols);
        }
        if (line === '') line = w;
        else if (line.length + 1 + w.length <= cols) line += ' ' + w;
        else {
          out.push(line);
          line = w;
        }
      }
      if (line !== '') out.push(line);
    }
    return out;
  }

  /**
   * Render to HTML as run-length-encoded spans: adjacent cells sharing a colour
   * collapse into one `<span class="fN bM">`. 80×25 is 2000 cells but usually
   * only a few hundred runs, so re-rendering every frame stays cheap.
   */
  toHTML(): string {
    const rows: string[] = [];
    for (let y = 0; y < this.h; y++) {
      const out: string[] = [];
      let run = '';
      let curFg = -1;
      let curBg = -1;
      let curHit = '';
      const flush = (): void => {
        if (run === '') return;
        // The hit id rides on the span, so a click anywhere inside a region resolves
        // through the browser instead of through arithmetic on cell widths.
        const hit = curHit === '' ? '' : ` data-hit="${Term.esc(curHit)}"`;
        out.push(`<span class="f${curFg} b${curBg}"${hit}>${Term.esc(run)}</span>`);
        run = '';
      };
      for (let x = 0; x < this.w; x++) {
        const i = this.at(x, y);
        const fg = this.fg[i];
        const bg = this.bg[i];
        const c = this.ch[i];
        const hit = this.hitAt(x, y);
        // Hit id joins the colour in the run-break condition. Without it a region
        // spanning two colours would emit one span carrying only the first id, and
        // the far half of the control would stop responding to clicks.
        if (fg !== curFg || bg !== curBg || hit !== curHit) {
          flush();
          curFg = fg;
          curBg = bg;
          curHit = hit;
        }
        run += c;
      }
      flush();
      rows.push(out.join(''));
    }
    // Joined, not appended: a trailing newline after the last row makes a <pre>
    // render one extra blank line, which reads as a 26th row.
    return rows.join('\n');
  }
}
