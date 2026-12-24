/**
 * Declarative rule system — `when` / `if` / `then` (docs/event-system.md).
 *
 * Rules are game content (src/assets/game/rules.json), loaded and validated like
 * every other catalog (investables.json, events.json): a bad edit fails loudly at
 * load, never silently mid-run.
 *
 * Not a scripting language — see docs/event-system.md §1. Commands remain the only
 * write path for player intent; rules are the engine's way of saying "when X happens,
 * do Y", and every effect they call is an existing engine capability.
 */

import { MAIL } from './mail-content';

/** cascade guard — both are prototype tuning values, not design decisions */
export const MAX_CHAIN_DEPTH = 16;
export const FIRE_BUDGET = 64;

/**
 * A trigger subscription. Closed set for v1; payload fields are optional and
 * narrow the match (a bare `{trigger:'emailOpened'}` matches any email opened).
 */
export interface TriggerSpec {
  trigger: string;
  /** `command` — the command type to react to */
  command?: string;
  /** `flagSet` / `flag` / `flagNot` — the flag name */
  flag?: string;
  /** `emailOpened` / `emailClosed` — select by stable tag */
  tag?: string;
  /** `emailOpened` / `emailClosed` — select by numeric email id */
  id?: number;
  /** `raise` — the raised trigger name */
  name?: string;
  /**
   * `doorOpened` — the door's content key. Omitted, a bare `doorOpened` matches any door.
   *
   * ⚠ An ARRAY is ANY-OF, not "every one of". It exists because a doorway key is a sorted
   * `Room A|Room B` string built from the renderer's wall table, so a rule that wants "any of these
   * three doors" otherwise needs three near-identical `once: true` rules — and two of them firing
   * is a tutorial card shown twice. One rule with three doors is one card, once.
   */
  door?: string | string[];
}

/** A read-only predicate. Failing one drops the rule silently — normal, not an error. */
export interface ConditionSpec {
  cond: string;
  flag?: string;
  phase?: string;
  account?: string;
  amount?: number;
  symbol?: string;
}

/**
 * An effect call. Deliberately an open bag: the registry is the code-side extension
 * point, so adding an effect means adding a handler, not a type change here.
 */
export interface EffectSpec {
  effect: string;
  [key: string]: unknown;
}

export interface RuleDef {
  id: string;
  /** OR-ed — any match subscribes this rule */
  when: TriggerSpec[];
  /** AND-ed — all must pass */
  if?: ConditionSpec[];
  /** applied in order */
  then: EffectSpec[];
  /** fire at most once per run (generalizes the old `maxOccurrences: 1`) */
  once?: boolean;
}

/** persisted fire state — `{ id, fired }[]`, kept in GameState.triggers */
export interface TriggerState {
  id: string;
  fired: boolean;
}

export const KNOWN_TRIGGERS = new Set([
  'command',
  'flagSet',
  'emailOpened',
  'emailClosed',
  'raise',
  'doorOpened',
  /**
   * The broker closed the player out. Raised from `forceLiquidate`, so a card explaining a
   * forced liquidation is content hanging off a real event rather than prose the view has to
   * guess at. `once: true` on the rule is what makes it fire on the first one only.
   */
  'liquidated',
  /**
   * Liquid cash first reached the back rent, i.e. the debt BECAME PAYABLE. Raised from
   * `syncDebtGoal` on the crossing, not from a command — the player earns this by trading or
   * by the warehouse, and either path has to raise it or the beat is missing on one of them.
   * `once: true` is what makes it the FIRST time rather than every time.
   */
  'debtAffordable',
  /**
   * Margin machinery first EXISTS — the moment the LIQ gauge has something to measure. Raised
   * from `updateMargin()` on the transition into debt-or-shorts, so a card hanging off it can
   * warn BEFORE anything has been taken rather than while the close-out is underway.
   * `liquidated` is the same story one beat later, when it is too late to do anything.
   */
  'marginStarted',
]);
export const KNOWN_CONDITIONS = new Set([
  'flag',
  'flagNot',
  'phase',
  'warehouseUnlocked',
  'balanceAtLeast',
  'balanceBelow',
  'holdsPosition',
]);
export const KNOWN_EFFECTS = new Set([
  'email',
  'tx',
  'bill',
  'setFlag',
  'unlock',
  'toast',
  'priceShock',
  'schedule',
  'raise',
  'modal',
]);

/** per-trigger required payload — anything missing is a content bug, not a runtime surprise */
const REQUIRED_TRIGGER_FIELD: Record<string, string> = {
  command: 'command',
  flagSet: 'flag',
  raise: 'name',
};

/**
 * What the dispatcher needs from the engine. Keeping this an interface is what
 * lets the whole rule system be tested headlessly with a fake clock.
 */
export interface RuleHost {
  /** all registered rules */
  rules(): RuleDef[];
  /** has this once-only rule already fired? */
  fired(id: string): boolean;
  /** mark a rule fired (persisted) */
  markFired(id: string): void;
  /** evaluate one condition */
  check(cond: ConditionSpec): boolean;
  /**
   * apply one effect.
   *
   * ⚠ `raised` is the trigger that fired the rule, passed so an effect can be authored ONCE and
   * still act on the thing that triggered it (T75). The warehouse briefing is the case: one card
   * with a black bar per room, and which bar comes off depends on WHICH doorway raised it. Without
   * this the effect has no way to know, and the engine was reading that fact off an unrelated
   * field — which is how a room's step stayed black after that room opened.
   */
  apply(effect: EffectSpec, raised?: TriggerSpec): void;
}

/** A doorway selector against a raised door. Array = any-of; `undefined` raised matches only a bare selector. */
function doorMatches(want: string | string[], raised: string | string[] | undefined): boolean {
  // A RAISED door is always one string — the key of the leaf that swung. The array is only ever
  // on the rule side, so the any-of test runs one way.
  if (Array.isArray(want)) return typeof raised === 'string' && want.includes(raised);
  return want === raised;
}

function triggerMatches(sub: TriggerSpec, raised: TriggerSpec): boolean {
  if (sub.trigger !== raised.trigger) return false;
  // only compare fields the rule actually constrains
  if (sub.command !== undefined && sub.command !== raised.command) return false;
  if (sub.flag !== undefined && sub.flag !== raised.flag) return false;
  if (sub.name !== undefined && sub.name !== raised.name) return false;
  if (sub.tag !== undefined && sub.tag !== raised.tag) return false;
  if (sub.id !== undefined && sub.id !== raised.id) return false;
  if (sub.door !== undefined && !doorMatches(sub.door, raised.door)) return false;
  return true;
}

/**
 * Load and validate the rule catalog. Bad entries are warned-and-skipped by name
 * (same discipline as loadInvestables/loadCalendarEvents) so one typo can't take
 * the run down — but it is never silent.
 */
export function loadRules(json: unknown): RuleDef[] {
  const raw = Array.isArray(json) ? json : [];
  const rules: RuleDef[] = [];
  const seen = new Set<string>();

  for (const entry of raw as RuleDef[]) {
    const where = entry?.id ? `rule "${entry.id}"` : 'rule with no id';

    if (!entry?.id || typeof entry.id !== 'string') {
      console.warn('[jared-sim] rules: skipping entry with no id', entry);
      continue;
    }
    if (seen.has(entry.id)) {
      console.warn(`[jared-sim] rules: duplicate id "${entry.id}" — skipping`);
      continue;
    }
    if (!Array.isArray(entry.when) || entry.when.length === 0) {
      console.warn(`[jared-sim] rules: ${where} has no "when" — a rule with nothing to listen for can never fire; skipping`);
      continue;
    }
    if (!Array.isArray(entry.then) || entry.then.length === 0) {
      console.warn(`[jared-sim] rules: ${where} has no "then" — it would fire and do nothing; skipping`);
      continue;
    }

    let bad = false;
    for (const t of entry.when) {
      if (!t || !KNOWN_TRIGGERS.has(t.trigger)) {
        console.warn(`[jared-sim] rules: ${where} has unknown trigger "${t?.trigger}"; skipping rule`);
        bad = true;
        break;
      }
      // emailOpened may select by tag *or* id; the others have hard requirements
      if (t.trigger === 'emailOpened' && t.tag === undefined && t.id === undefined) {
        // legal: match any email opened
        continue;
      }
      const req = REQUIRED_TRIGGER_FIELD[t.trigger];
      if (req && t[req as keyof TriggerSpec] === undefined) {
        console.warn(`[jared-sim] rules: ${where} trigger "${t.trigger}" is missing required field "${req}"; skipping rule`);
        bad = true;
        break;
      }
    }
    if (bad) continue;

    for (const c of entry.if ?? []) {
      if (!c || !KNOWN_CONDITIONS.has(c.cond)) {
        console.warn(`[jared-sim] rules: ${where} has unknown condition "${c?.cond}"; skipping rule`);
        bad = true;
        break;
      }
    }
    if (bad) continue;

    for (const e of entry.then) {
      if (!e || !KNOWN_EFFECTS.has(e.effect)) {
        console.warn(`[jared-sim] rules: ${where} has unknown effect "${e?.effect}"; skipping rule`);
        bad = true;
        break;
      }
      // An email effect's prose lives in mail.json (`"mail": "<key>"`) or inline. A key that
      // does not exist is a content typo, and the alternative — a letter that silently never
      // arrives, or arrives empty — is the one failure a player would report as a bug in the
      // game rather than in the file.
      if (e.effect === 'email') {
        const key = typeof e['mail'] === 'string' ? (e['mail'] as string) : '';
        if (key) {
          if (!MAIL[key]) {
            console.warn(
              `[jared-sim] rules: ${where} references mail key "${key}", which mail.json does not ` +
                `have (known: ${Object.keys(MAIL).join(', ')}); skipping rule`,
            );
            bad = true;
            break;
          }
        } else if (typeof e['body'] !== 'string' || typeof e['subject'] !== 'string') {
          console.warn(
            `[jared-sim] rules: ${where} has an "email" effect with neither "mail" nor inline ` +
              `"subject"/"body"; skipping rule`,
          );
          bad = true;
          break;
        }
      }
    }
    if (bad) continue;

    seen.add(entry.id);
    rules.push({
      id: entry.id,
      when: entry.when,
      if: entry.if,
      then: entry.then,
      once: entry.once === true,
    });
  }

  if (raw.length > 0 && rules.length === 0) {
    console.warn('[jared-sim] rules: catalog loaded but every entry was rejected — check the warnings above');
  }
  return rules;
}

// ---- email link-actions (docs/event-system.md §7) ----

/** a `[[action:name:payload|label]]` token, parsed */
export interface EmailAction {
  name: string;
  payload?: string;
  /** what the player sees; falls back to `name` when the token omits a label */
  label: string;
  /** the raw token, so an unknown action can render as text instead of a broken button */
  raw: string;
}

export type EmailSegment =
  | { kind: 'text'; text: string }
  | { kind: 'action'; action: EmailAction };

const TOKEN_RE = /\[\[action:([^\]]+)\]\]/g;

/**
 * Split an email body into text and action tokens. Pure, so the desk client (and
 * this test) can render it without the engine.
 *
 * Tolerates both `[[action:name|label]]` and `[[action:name:payload|label]]`, and a
 * missing label. Malformed tokens come back as **text** — a broken button is worse
 * than an ugly literal.
 */
export function parseEmailBody(body: string): EmailSegment[] {
  const segs: EmailSegment[] = [];
  let last = 0;
  for (const m of body.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    if (at > last) segs.push({ kind: 'text', text: body.slice(last, at) });
    const raw = m[0];
    const inner = m[1];
    const pipe = inner.indexOf('|');
    const head = pipe >= 0 ? inner.slice(0, pipe) : inner;
    const label = pipe >= 0 ? inner.slice(pipe + 1).trim() : '';
    const colon = head.indexOf(':');
    const name = (colon >= 0 ? head.slice(0, colon) : head).trim();
    const payload = colon >= 0 ? head.slice(colon + 1) : undefined;
    if (!name) {
      segs.push({ kind: 'text', text: raw });
    } else {
      segs.push({ kind: 'action', action: { name, payload, label: label || name, raw } });
    }
    last = at + raw.length;
  }
  if (last < body.length) segs.push({ kind: 'text', text: body.slice(last) });
  return segs;
}

/**
 * Bounded, synchronous, re-entrant-safe dispatcher.
 *
 * Rules raised *during* a dispatch are queued and drained, never recursed into, so a
 * rule can't observe half-applied state from its own trigger. Overflow is a loud
 * warning naming what was dropped — a silently-swallowed chain is invisible in
 * playtest, and this is the bug class that already cost a debugging session.
 */
export class RuleDispatcher {
  private queue: TriggerSpec[] = [];
  private draining = false;

  constructor(private host: RuleHost) {}

  /** raise a trigger now. Safe to call from inside an effect. */
  raise(spec: TriggerSpec): void {
    this.queue.push(spec);
    if (this.draining) return; // an enclosing drain will pick it up
    this.drain();
  }

  private drain(): void {
    this.draining = true;
    let rounds = 0;
    let firedCount = 0;

    try {
      while (this.queue.length > 0) {
        if (++rounds > MAX_CHAIN_DEPTH) {
          console.warn(
            `[jared-sim] rule dispatch exceeded max chain depth (${MAX_CHAIN_DEPTH}); ` +
              `dropped ${this.queue.length} queued trigger(s):`,
            this.queue.map(q => q.trigger).join(', '),
          );
          this.queue.length = 0;
          break;
        }

        const batch = this.queue.splice(0, this.queue.length);
        for (const raised of batch) {
          for (const rule of this.host.rules()) {
            if (rule.once && this.host.fired(rule.id)) continue;
            if (!rule.when.some(sub => triggerMatches(sub, raised))) continue;
            if ((rule.if ?? []).some(c => !this.host.check(c))) continue;

            if (rule.once) this.host.markFired(rule.id);
            firedCount++;
            for (const effect of rule.then) this.host.apply(effect, raised);

            if (firedCount >= FIRE_BUDGET) {
              console.warn(
                `[jared-sim] rule dispatch exceeded fire budget (${FIRE_BUDGET}); ` +
                  `dropped ${this.queue.length} queued trigger(s):`,
                this.queue.map(q => q.trigger).join(', '),
              );
              this.queue.length = 0;
              this.draining = false;
              return;
            }
          }
        }
      }
    } finally {
      this.draining = false;
      this.queue.length = 0;
    }
  }
}