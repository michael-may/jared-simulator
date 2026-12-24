import { Term, C } from './term';

/**
 * The title logo, as the terminal can hold it.
 *
 * WHY THIS IS A SEPARATE MODULE. The boot splash draws a WordArt JARED on a canvas — per-letter
 * arch, a slant, a dark-red extrude, chrome bands down the face. The save-slot screen needs the
 * same mark two storeys smaller, and it lives in a `Term` grid with no compositing to work with,
 * so it cannot borrow the splash's drawing code. This is the SMALL one: the splash keeps its own
 * canvas rendering and does not call in here. ⚠ Which means the two are NOT guaranteed to agree —
 * retuning the splash's wordmark will not move this one, and that is the accepted cost of a text
 * mode that cannot draw an arch. If they are ever meant to move together, the shared thing is the
 * WORD and the palette, not the geometry.
 *
 * The medium forces the compromise, and it is worth naming: there is no arch, no slant and no
 * gradient in a character cell. What survives is the silhouette, the extrude (a red pass offset
 * one column right — depth without spending a row) and the chrome banding (one bright row inside
 * a grey face, which is the only part of a metal gradient a text mode can honest-to-goodness
 * reproduce).
 */

/** One glyph, five rows of five columns. `#` is ink, `.` is nothing. */
const GLYPHS: Record<string, string[]> = {
  J: ['.####', '...##', '...##', '#..##', '.####'],
  A: ['.###.', '#...#', '#####', '#...#', '#...#'],
  R: ['####.', '#...#', '####.', '#..#.', '#...#'],
  E: ['#####', '#....', '####.', '#....', '#####'],
  D: ['####.', '#...#', '#...#', '#...#', '####.'],
};

const WORD = 'JARED';
/**
 * Advance per glyph: 5 ink columns plus a 2-column gap. ⚠ The gap is 2 and not 1 because the
 * extrude is drawn one column RIGHT of the ink — with a single-column gap the shadow of every
 * letter landed on the next letter's first column, and the word read as a red-and-white smear
 * rather than as five letters. Measured by looking at it, not by arithmetic.
 */
const GLYPH_W = 7;
export const LOGO_W = WORD.length * GLYPH_W - 1;
export const LOGO_H = 5;

/**
 * The chrome face, top to bottom. Two bright rows so the mark is legible at a glance, a light-cyan
 * band where the splash puts its white shine stop, then the metal falling away into the extrude.
 * Exported so a caller can count the rows it needs instead of guessing.
 */
const CHROME: number[] = [C.white, C.white, C.lcyan, C.grey, C.dgrey];

/**
 * Draw the logo with its top-left at (x, y). Returns the row below the last one drawn, so a
 * caller can stack "simulator" underneath without hard-coding an offset that goes stale when
 * the glyph height changes.
 */
export function drawWordmark(t: Term, x: number, y: number): number {
  // ⚠ TWO PASSES, and the order is the whole trick. Drawing each glyph's shadow immediately
  // before its own face puts glyph N+1's shadow ON TOP of glyph N's face, one column to the
  // right — which filled every inter-letter gap with red and turned five letters into one grey
  // smear. Shadows first, across the whole word, then every face over the top of them.
  const at = (row: number, col: number, i: number): [number, number] => [x + col + i, y + row];
  for (let row = 0; row < LOGO_H; row++) {
    let col = 0;
    for (const ch of WORD) {
      const glyph = GLYPHS[ch][row];
      for (let i = 0; i < glyph.length; i++) {
        if (glyph[i] === '#') {
          const [px, py] = at(row, col, i);
          t.str(px + 1, py, '█', { fg: C.red });
        }
      }
      col += GLYPH_W;
    }
  }
  for (let row = 0; row < LOGO_H; row++) {
    let col = 0;
    for (const ch of WORD) {
      const glyph = GLYPHS[ch][row];
      for (let i = 0; i < glyph.length; i++) {
        if (glyph[i] === '#') {
          const [px, py] = at(row, col, i);
          t.str(px, py, '█', { fg: CHROME[row] });
        }
      }
      col += GLYPH_W;
    }
  }
  return y + LOGO_H;
}

/**
 * The whole header: the wordmark and the script half stacked under it. `y` is the first row; the
 * screen budget is what it is, so this returns the row after everything it drew.
 *
 * ⚠ There is deliberately NO tagline. The old banner carried "day trader · gun broker" under the
 * title and it moved here rather than being dropped, so that the replacement would not also lose
 * information. It has since been removed on request (2026-12-30): the two jobs are the game's
 * premise and are stated by the credits and the boot sequence, and a third statement of them
 * above the save slots was clutter. If it ever comes back, it belongs beside the wordmark, not on
 * the row the script half occupies.
 */
export function drawLogo(t: Term, y: number, width: number): number {
  const x = Math.max(0, Math.floor((width - (LOGO_W + 1)) / 2));
  const below = drawWordmark(t, x, y);
  // WordArt stacked its second half off to the right rather than centring it — that offset is
  // the only thing left of the original composition once the arch and the slant are gone.
  t.str(x + 18, below, 'simulator', { fg: C.lmagenta });
  return below + 1;
}