import modalJson from '../assets/game/modals.json';

/**
 * Tutorial card content (`src/assets/game/modals.json`) — what a rules-raised modal SAYS.
 *
 * WHY THIS EXISTS. The warehouse briefing was a function literal in `warehouse.component.ts`,
 * so rewriting the tutorial meant editing the view. The engine has always treated this as
 * content — `effect: modal` stores nothing but an id, and the comment on it says the view
 * decides what an id looks like — but the id-to-prose table was code. This finishes the split:
 * rules.json says WHEN, modals.json says WHAT, the component says HOW.
 *
 * THE REDACTION STAYS IN CODE. A redacted line is `{"redacted": true, "indent": …, "blocks": …}`
 * here and becomes a run of CP437 full blocks in the view's ink. The file says a line is
 * blacked out and how wide; it never carries the block glyph or the colour. That is the same
 * line mail.json draws — prose is content, rendering is code — and it means a prose edit
 * cannot break the box drawing.
 *
 * Validation follows the rule every other catalog follows (`Rules.ts`): **a bad edit fails
 * loudly at load, never silently mid-run.** A card with no lines, a duplicate key, or a
 * negative block count throws at import, because a tutorial that renders as an empty box in
 * front of a player is worse than a build error.
 */

export interface ModalLine {
  /** Plain prose. Absent on a redacted line, which carries `blocks` instead. */
  text?: string;
  /** A blacked-out line: `indent` followed by `blocks` block glyphs. */
  redacted?: boolean;
  /** Leading whitespace kept verbatim — the list numbers live here ("  2.  "). */
  indent?: string;
  /** How many block glyphs. The glyph itself and its ink are the view's. */
  blocks?: number;
}

export interface ModalDef {
  key: string;
  title: string;
  prompt: string;
  lines: ModalLine[];
  /**
   * Card width in terminal columns, when the view needs one told. Height is always derived
   * from `lines`, so a card can never be authored too short for its own prose — which is
   * the failure a hand-written cardH produced. Omitted, each view picks its own default.
   */
  width?: number;
}

type RawLine = string | { redacted?: boolean; indent?: string; blocks?: number };

/**
 * Card width used by the overflow check when a modal does not declare one. Both views draw
 * at 58 today; a modal that wants a different width says so, and the check then measures
 * against the width it will actually be drawn at.
 */
export const CARD_WIDTH_DEFAULT = 58;

/**
 * The most lines a card may carry.
 *
 * Derived from the view's geometry rather than picked: `drawNote` centres at
 * `y = max(2, (H - cardH) / 2)` with `cardH = lines + 4` (title row, body, the blank gap row
 * above the yellow action band, the prompt row and the bottom border), on a terminal `H = 25`
 * rows tall. Past `cardH = 23` the `max(2, …)` floor takes over and the card's last row lands
 * below row 24, which is off the screen.
 *
 * THE BOUND IS THE FRAME, NOT THE PROSE. It dropped from 20 to 19 when `drawNote` gained its
 * gap row: the frame went from three rows to four, so one fewer line of prose fits. Change the
 * frame in `drawNote` and this number moves with it, or a card will silently lose its last row
 * to the bezel — the failure the margin warning shipped with.
 *
 * 19 is the ceiling, not the target. Every card in the game is well under it (the longest is
 * 17), and a card that fills the terminal has stopped being an overlay and become a second
 * screen — so the check catches the overflow a player would actually notice rather than the
 * last legal row.
 */
export const CARD_HEIGHT_MAX = 19;

/** A `{token}` in the authored line. Anything carrying one is measured at fill time, not load. */
const TOKEN = /\{\w+\}/;

/**
 * Greedy word wrap to `cols`, preserving a leading indent verbatim.
 *
 * WHY WRAPPING IS CODE AND NOT AUTHORING. A card that carries `{tokens}` cannot be hand-wrapped:
 * its width is not known until the numbers arrive. `desk-clamp-buy` was authored as four short
 * hand-broken lines so the template would clear the load check, and the player saw the result —
 * prose breaking at 34 columns inside a 54-column card, which reads like a phone held at an
 * angle rather than like a terminal. Worse, the check could not have caught the other direction:
 * it measures the TEMPLATE, so a long enough `{asked}` filled straight past the measure and the
 * terminal ellipsised it — the exact truncation the load check exists to prevent, arriving after
 * the check had already passed.
 *
 * So the measure belongs to the one place that knows the real width: `fillModal`. Authored prose
 * may now run long on purpose and be broken here, on word boundaries, at draw time.
 */
export function wrapText(text: string, cols: number): string[] {
  if (cols <= 0 || text.length <= cols) return [text];
  const m = /^\s*/.exec(text)?.[0] ?? '';
  const words = text.slice(m.length).split(/\s+/).filter((w) => w.length > 0);
  const out: string[] = [];
  let line = m;
  for (const w of words) {
    // A word longer than the measure gets its own line rather than being split: the terminal
    // ellipsises a hard break, and a broken symbol is worse than a short line.
    if (line === m || line.length + 1 + w.length <= cols) {
      line += (line === m ? '' : ' ') + w;
    } else {
      out.push(line);
      line = m + w;
    }
  }
  if (line !== m) out.push(line);
  return out.length > 0 ? out : [text];
}

const raw = modalJson as unknown as { modals?: RawLine[] } & Record<string, unknown>;

function normalise(key: string, line: RawLine, where: string): ModalLine {
  if (typeof line === 'string') return { text: line };
  if (!line || typeof line !== 'object') {
    throw new Error(`[jared-sim] modal "${key}" ${where}: a line must be a string or an object`);
  }
  if (line.redacted) {
    const blocks = line.blocks;
    if (typeof blocks !== 'number' || !Number.isInteger(blocks) || blocks < 0) {
      throw new Error(
        `[jared-sim] modal "${key}" ${where}: a redacted line needs a whole, non-negative "blocks"`,
      );
    }
    return { redacted: true, blocks, indent: line.indent ?? '' };
  }
  // Not redacted, so it is prose. `text` is allowed alongside the flag-free form; anything
  // else on the line is a typo the author should hear about rather than have ignored.
  const text = (line as { text?: string })['text'];
  if (typeof text !== 'string') {
    throw new Error(`[jared-sim] modal "${key}" ${where}: an unredacted line needs "text"`);
  }
  return { text };
}

function load(): Record<string, ModalDef> {
  const list = raw.modals;
  if (!Array.isArray(list)) {
    throw new Error('[jared-sim] modals.json: "modals" must be an array');
  }
  const out: Record<string, ModalDef> = {};
  list.forEach((entry, i) => {
    const e = entry as unknown as Record<string, unknown>;
    const key = typeof e?.['key'] === 'string' ? (e['key'] as string) : '';
    const where = `entry ${i}${key ? ` ("${key}")` : ''}`;
    if (!key) throw new Error(`[jared-sim] modals.json ${where}: every modal needs a "key"`);
    if (out[key]) throw new Error(`[jared-sim] modals.json ${where}: duplicate key "${key}"`);
    const title = typeof e['title'] === 'string' ? (e['title'] as string) : '';
    if (!title.trim()) {
      throw new Error(`[jared-sim] modal "${key}" ${where}: "title" must not be empty`);
    }
    const prompt = typeof e['prompt'] === 'string' ? (e['prompt'] as string) : '';
    if (!prompt.trim()) {
      throw new Error(
        `[jared-sim] modal "${key}" ${where}: "prompt" must not be empty — a card with no ` +
          `prompt reads as unfinished`,
      );
    }
    const lines = e['lines'];
    if (!Array.isArray(lines) || lines.length === 0) {
      throw new Error(`[jared-sim] modal "${key}" ${where}: "lines" must be a non-empty array`);
    }
    const width = e['width'];
    if (width !== undefined && (typeof width !== 'number' || !Number.isInteger(width) || width < 20)) {
      throw new Error(
        `[jared-sim] modal "${key}" ${where}: "width" must be a whole number of 20+ columns`,
      );
    }
    const norm = lines.map((l, j) => normalise(key, l as RawLine, `${where} line ${j}`));
    // A line wider than the card is TRUNCATED with an ellipsis by the terminal, which is
    // invisible in a diff and looks like intentional prose in play. The warehouse briefing
    // shipped one 55 columns into a 54-column card before this check existed. Fail at load
    // instead, naming the line and the limit.
    const cols = width ?? CARD_WIDTH_DEFAULT;
    norm.forEach((l, j) => {
      const text = l.redacted
        ? (l.indent ?? '') + 'x'.repeat(l.blocks ?? 0)
        : (l.text ?? '');
      // A token line is EXEMPT, because this check cannot measure it: `{asked}` is one char in
      // the file and however many the player dialled in play. Those lines are wrapped by
      // `fillModal` against the width they will really be drawn at, so the guarantee still
      // holds — it is just made at fill time instead of load time. Static prose keeps the
      // hard check, which is where the 55-columns-into-54 briefing was caught.
      if (!l.redacted && TOKEN.test(l.text ?? '')) return;
      if (text.length > cols - 4) {
        throw new Error(
          `[jared-sim] modal "${key}" line ${j} is ${text.length} columns and the card is ` +
            `${cols} wide (${cols - 4} usable) — it would be cut off mid-word: ${JSON.stringify(text.slice(0, 40))}`,
        );
      }
    });
    // The same obligation, vertically. `drawNote` centres a card at `y = max(2, (H - cardH)/2)`
    // with `cardH = lines + 4`, so a card taller than `CARD_HEIGHT_MAX` starts at row 2 anyway
    // and runs off the BOTTOM of a 25-row terminal — the last lines are simply gone, with no
    // error and no visible cause. The margin warning shipped 21 lines and lost its closing
    // advice to the bezel before this check existed.
    if (norm.length > CARD_HEIGHT_MAX) {
      throw new Error(
        `[jared-sim] modal "${key}" has ${norm.length} lines and the card holds ${CARD_HEIGHT_MAX} ` +
          `— it would run off the bottom of the screen: ${JSON.stringify(norm[norm.length - 1])}`,
      );
    }
    out[key] = {
      key,
      title,
      prompt,
      lines: norm,
      ...(width === undefined ? {} : { width }),
    };
  });
  return out;
}

/** Every card, keyed by the id a rule raises. Throws at import on a bad edit. */
export const MODALS: Record<string, ModalDef> = load();

export function modalDef(key: string): ModalDef | undefined {
  return MODALS[key];
}

/** Every key, for the debug panel and the content editor. */
export function modalKeys(): string[] {
  return Object.keys(MODALS);
}

/**
 * A card with its `{tokens}` filled. Most cards are static prose and are read straight out of
 * `MODALS`; these two carry numbers, because "your order was too big" without the numbers is
 * the sentence a player has to go and work out for themselves.
 *
 * Same contract as `fillMail` in mail-content.ts, and for the same reason: a token the caller
 * passed no value for THROWS at the call site rather than rendering `{held}` on screen. A card
 * that shows its own template is worse than no card — it reads as the game breaking.
 */
export function fillModal(
  def: ModalDef,
  values: Record<string, string | number> = {},
): ModalDef {
  const fill = (text: string, where: string): string =>
    text.replace(/\{(\w+)\}/g, (_all, name: string) => {
      const v = values[name];
      if (v === undefined) {
        throw new Error(
          `[jared-sim] modal "${def.key}" ${where} uses {${name}} but the caller passed no ` +
            `value for it (got: ${Object.keys(values).join(', ') || 'nothing'})`,
        );
      }
      return String(v);
    });
  const cols = (def.width ?? CARD_WIDTH_DEFAULT) - 4;
  return {
    key: def.key,
    title: fill(def.title, 'title'),
    prompt: fill(def.prompt, 'prompt'),
    // Wrapped AFTER substitution and not before, so the break falls on the width the numbers
    // actually produced. Blank and short lines pass through untouched — this only ever breaks a
    // line that would not fit, which is why a card authored to the measure looks the same here
    // as it did before.
    lines: def.lines.flatMap((l, i) => {
      if (l.redacted) return [l];
      const text = fill(l.text ?? '', `line ${i}`);
      return wrapText(text, cols).map((t) => ({ text: t }));
    }),
    ...(def.width === undefined ? {} : { width: def.width }),
  };
}