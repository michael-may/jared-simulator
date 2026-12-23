import { C, Term } from './term';

/**
 * The SYSTEM card and its ink, shared between the warehouse's pointer-lock gate and the shell's
 * focus-loss overlay.
 *
 * It lives HERE rather than in either caller because the two must not drift: they are the same
 * object seen from two different reasons for the machine to have stopped. The warehouse had this
 * first and it was module-private there, which is how the shell ended up with a CSS-dressed
 * lookalike instead — right words, wrong machine.
 *
 * Drawn with `term.ts` for the same reason the warehouse draws its gates that way: the palette,
 * the box characters and the cell metrics all come from the one terminal, so a card cannot end up
 * the wrong shade of green or a character wide.
 */
export const GATE_INK = { fg: C.black, bg: C.grey };
export const GATE_EDGE = { fg: C.black, bg: C.white };
export const GATE_PROMPT = { fg: C.black, bg: C.yellow };

/** The gate cards are 34x6. Fixed rather than fitted to the text: a card that changes size when
 *  the prompt changes reads as a different window, and every gate shares one shape. */
export const SYSTEM_CARD_W = 34;
export const SYSTEM_CARD_H = 6;

/**
 * The SYSTEM / [ PAUSED ] card.
 *
 * The prompt is a parameter because the two callers cannot promise the same key. The warehouse's
 * says ENTER, and there ENTER genuinely re-grabs the pointer lock. The shell's says CLICK, because
 * when the window is not focused a keypress cannot reach it at all — an instruction that names a
 * key the machine will not take is the same defect as advertising a dead prompt.
 */
export function pauseCard(prompt: string): string {
  const W = SYSTEM_CARD_W;
  const H = SYSTEM_CARD_H;
  const t = new Term(W, H);
  t.fill(0, 0, W, H, ' ', GATE_INK);
  t.box(0, 0, W, H, GATE_EDGE, ' SYSTEM ');
  t.strCenter(2, 2, '[ PAUSED ]', W - 4, GATE_INK);
  t.strFit(2, H - 2, prompt, W - 4, GATE_PROMPT);
  return t.toHTML();
}