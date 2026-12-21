/**
 * The 16-colour CGA/EGA palette, in CGA order.
 *
 * Its home is here rather than in `dos/term.ts` or in the renderer because THREE things read
 * it and none of them owns it: the Term that paints every text surface, the startup screen's
 * canvas logo, and the warehouse's CGA render mode (T51). The last two live in different
 * layers — `app/` and `render/` — and a render module importing from `app/` would put the
 * dependency arrow the wrong way round, so the palette sits below both.
 *
 * One copy is the point. The render mode exists to make the 3D view and the DOS HUD look like
 * one machine; a second hardcoded set of sixteen hexes in the shader would be wrong the first
 * time either side was retuned.
 */
export const PALETTE: readonly string[] = [
  '#000000', //  0 black
  '#0000a8', //  1 blue
  '#00a800', //  2 green
  '#00a8a8', //  3 cyan
  '#a80000', //  4 red
  '#a800a8', //  5 magenta
  '#a85400', //  6 brown
  '#a8a8a8', //  7 light grey
  '#545454', //  8 dark grey
  '#5454fc', //  9 light blue
  '#54fc54', // 10 light green
  '#54fcfc', // 11 light cyan
  '#fc5454', // 12 light red
  '#fc54fc', // 13 light magenta
  '#fcfc54', // 14 yellow
  '#fcfcfc', // 15 white
];
