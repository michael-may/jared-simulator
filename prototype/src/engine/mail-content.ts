import mailJson from '../assets/game/mail.json';

/**
 * Mail content loading (`src/assets/game/mail.json`) — every letter the game can send.
 *
 * WHY THIS EXISTS. Four of the five letters were string literals inside `GameEngine.ts`, so
 * the only way to change what the landlord says was to change code. That is the wrong shape
 * for a game whose whole loop is reading things: the writing is content, and content belongs
 * in a data file beside rules.json / events.json (ARCHITECTURE.md §5.2), where it can be
 * edited and reviewed without a build.
 *
 * The numbers stay in code. A letter's dynamic parts are `{tokens}` — `{count}`, `{amount}`,
 * `{consignments}` — filled by the caller at send time, so "Rent due — $1,234.00" is a
 * template plus a number rather than a sentence the engine assembles.
 *
 * Validation follows the rule every other catalog follows (`Rules.ts`): **a bad edit fails
 * loudly at load, never silently mid-run.** A letter with no body, a token the engine cannot
 * fill, or a rule pointing at a key that does not exist all throw at import time, because a
 * letter that quietly renders as "" in front of a player is far worse than a build error.
 */

import type { DeliveryMode } from './types';

export interface MailDef {
  key: string;
  from: string;
  subject: string;
  body: string;
  delivery: DeliveryMode;
  /** stable selector so rules can reference this message (the `emailOpened` trigger selects by tag) */
  tag?: string;
}

/** Tokens the engine can fill. Anything else in a template is a typo, not a feature. */
export const MAIL_TOKENS = [
  'count',
  'amount',
  'consignments',
  // T75 — the ATF notice. ⚠ The whitelist here is the real one; the `_tokens` map in mail.json is
  // documentation and is NOT read. Adding a token to the JSON alone gets a load-time rejection
  // naming the three tokens above, which reads as a bad letter rather than a missing declaration.
  'unmatched',
  'handled',
  'percent',
] as const;

interface MailFile {
  mail: Array<Record<string, unknown>>;
}

function loadMail(): Record<string, MailDef> {
  const raw = mailJson as unknown as MailFile;
  if (!raw || !Array.isArray(raw.mail)) {
    throw new Error('[jared-sim] mail.json must have a top-level "mail" array');
  }
  const out: Record<string, MailDef> = {};
  for (const e of raw.mail) {
    const key = typeof e['key'] === 'string' ? (e['key'] as string) : '';
    if (!key) throw new Error('[jared-sim] mail.json: every letter needs a "key"');
    if (out[key]) throw new Error(`[jared-sim] mail.json: duplicate letter key "${key}"`);
    const str = (f: string): string => {
      const v = e[f];
      if (typeof v !== 'string') {
        throw new Error(`[jared-sim] mail.json: letter "${key}" needs a string "${f}"`);
      }
      return v;
    };
    const delivery = e['delivery'];
    if (delivery !== undefined && delivery !== 'normal' && delivery !== 'silent') {
      throw new Error(
        `[jared-sim] mail.json: letter "${key}" has delivery "${String(delivery)}" — ` +
          `expected "normal" or "silent"`,
      );
    }
    const def: MailDef = {
      key,
      from: str('from'),
      subject: str('subject'),
      body: str('body'),
      delivery: (delivery ?? 'normal') as DeliveryMode,
    };
    if (typeof e['tag'] === 'string' && e['tag']) def.tag = e['tag'];
    // A token the engine cannot fill would ship as literal "{count}" in front of a player.
    for (const [field, text] of [
      ['subject', def.subject],
      ['body', def.body],
    ] as const) {
      for (const m of text.matchAll(/\{(\w+)\}/g)) {
        if (!(MAIL_TOKENS as readonly string[]).includes(m[1])) {
          throw new Error(
            `[jared-sim] mail.json: letter "${key}" ${field} uses unknown token ` +
              `{${m[1]}} — known tokens: ${MAIL_TOKENS.join(', ')}`,
          );
        }
      }
    }
    out[key] = def;
  }
  return out;
}

/** Every letter, by key. Frozen-ish: callers must not mutate content. */
export const MAIL: Record<string, MailDef> = loadMail();

/** Throw rather than return undefined — a missing key is a content bug, not a runtime state. */
export function mailDef(key: string): MailDef {
  const def = MAIL[key];
  if (!def) {
    throw new Error(
      `[jared-sim] mail.json has no letter "${key}" — known keys: ${Object.keys(MAIL).join(', ')}`,
    );
  }
  return def;
}

/**
 * Fill a letter's `{tokens}`. Unknown tokens are impossible (the loader rejects them), but a
 * caller that forgets one would ship a literal `{count}`, so that throws too — loudly, in dev.
 */
export function fillMail(def: MailDef, values: Record<string, string | number> = {}): {
  from: string;
  subject: string;
  body: string;
  delivery: DeliveryMode;
  tag?: string;
} {
  const fill = (text: string, where: string): string =>
    text.replace(/\{(\w+)\}/g, (_all, name: string) => {
      const v = values[name];
      if (v === undefined) {
        throw new Error(
          `[jared-sim] mail "${def.key}" ${where} uses {${name}} but the caller passed no ` +
            `value for it (got: ${Object.keys(values).join(', ') || 'nothing'})`,
        );
      }
      return String(v);
    });
  const out: { from: string; subject: string; body: string; delivery: DeliveryMode; tag?: string } = {
    from: fill(def.from, 'from'),
    subject: fill(def.subject, 'subject'),
    body: fill(def.body, 'body'),
    delivery: def.delivery,
  };
  if (def.tag) out.tag = def.tag;
  return out;
}

/**
 * The text a delivered email should SHOW.
 *
 * A delivered letter used to be a snapshot: `email()` copied the resolved strings into
 * `state.emails` and the save reloaded them verbatim, so editing mail.json only changed
 * letters delivered from then on. That is the wrong shape for content iteration — a typo
 * fixed in a letter the player already has stays fixed nowhere they can see it, and the
 * only way to see it is to start a new run.
 *
 * So a letter now carries a REFERENCE (`mailKey` + `mailValues`) and resolves here at read
 * time. The stored strings are kept as a fallback, which is what makes saves from before
 * this change load unchanged: no key means the snapshot is all there is, and that is fine.
 *
 * Never throws. An inbox that crashes because a save predates the catalog is worse than an
 * inbox showing slightly stale text.
 */
export function emailText(e: {
  from: string;
  subject: string;
  body: string;
  mailKey?: string;
  mailValues?: Record<string, string | number>;
  bodyOverride?: string;
}): { from: string; subject: string; body: string } {
  const key = e.mailKey;
  if (!key) return { from: e.from, subject: e.subject, body: e.body };
  const def = MAIL[key];
  if (!def) return { from: e.from, subject: e.subject, body: e.body };
  try {
    const filled = fillMail(def, e.mailValues ?? {});
    return {
      from: filled.from,
      subject: filled.subject,
      // A body that did not come from the catalog (the rent letter takes its text from the
      // calendar event) keeps its own text rather than being overwritten by the default.
      body: e.bodyOverride ?? filled.body,
    };
  } catch {
    return { from: e.from, subject: e.subject, body: e.body };
  }
}

/** Every key, for the debug panel and the content editor. */
export function mailKeys(): string[] {
  return Object.keys(MAIL);
}

/**
 * tag -> catalog key, for re-linking letters that were sent before letters carried a
 * reference (see SaveSystem.migrate).
 *
 * DERIVED from the catalog rather than written as a second table, because a hand-kept
 * copy of this is exactly the kind that goes stale — the same failure as a duplicated key
 * list, which is why mailKeys() exists at all.
 *
 * Only letters that carry a tag can be re-linked, and only ones whose template needs no
 * values can be re-linked usefully: a letter with `{count}` in it and no stored values
 * would resolve to nothing. emailText() catches that and falls back to the snapshot, so
 * it degrades rather than throwing — but it is the reason this map is not simply "every
 * letter with a tag".
 */
export function mailKeyByTag(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(MAIL)) {
    const def = MAIL[key];
    if (def.tag && !/\{\w+\}/.test(def.body) && !/\{\w+\}/.test(def.subject)) {
      out[def.tag] = key;
    }
  }
  return out;
}