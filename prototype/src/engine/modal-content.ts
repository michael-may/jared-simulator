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
}

type RawLine = string | { redacted?: boolean; indent?: string; blocks?: number };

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
    out[key] = {
      key,
      title,
      prompt,
      lines: lines.map((l, j) => normalise(key, l as RawLine, `${where} line ${j}`)),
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