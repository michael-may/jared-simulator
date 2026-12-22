/**
 * The terminal's key map and help text — one source, three renderers.
 *
 * The app-switch row used to be written out in three separate places (the menu-bar
 * loop, `appNavHint()`, and the finance footer), which meant a remap was three edits
 * and a mismatch was a live bug. This file exists because a help screen would have
 * been the *fourth* copy, and a help screen is the worst place for a stale one: it
 * is a static claim about controls in a UI whose controls are dynamic. Locked tabs
 * are hidden and the standing rule is never to advertise a control that refuses —
 * a help screen that still lists FINANCE while FINANCE is shut is that violation,
 * and the player only finds out by pressing the key and being refused.
 *
 * So the menu bar, the footer hints, and the help screen all read from here.
 *
 * Help content is sections of `[keys, what]` rows rather than prose. That shape is
 * deliberately the same for a key list and for a future concept explainer: when
 * short selling or margin fees need explaining, that is another section in the
 * topic, not another screen. (Keys only for now — glossary deferred, not forgotten.)
 */

/** The applications the terminal switches between. Help is an overlay, not a peer. */
export type DosAppId = 'mail' | 'finance' | 'desk';

export type DosScreen = DosAppId | 'help';

/** F1 is help everywhere in DOS, so the apps step one key to the right. */
export const HELP_KEY = 'F1';

/**
 * The app-switch row, in menu order. `gate` is deliberately absent: whether an app
 * is open is the engine's answer (`appOpen()`), and copying that judgement in here
 * is how the help screen ends up advertising a locked tab.
 */
// DESK is listed before FINANCE, and takes F3 with it. The order is the priority: the desk
// is where the money goes to work and where a run starts, and since the seed-money note
// sends the player there (see syncClaim), a menu that offered FINANCE first was pointing at
// the secondary screen. The key letters live ONLY in this table — nothing else in the app
// names F3 or F4 — so this one swap moves the menu bar, the help screen and the row-23 hint
// line together, and they cannot disagree.
export const APP_KEYS: readonly { key: string; id: DosAppId; label: string }[] = [
  { key: 'F2', id: 'mail', label: 'MAIL' },
  { key: 'F3', id: 'desk', label: 'DESK' },
  { key: 'F4', id: 'finance', label: 'FINANCE' },
];

/**
 * Engine facts help is allowed to know about. Everything here is something the
 * screen already conditions on elsewhere, so help can agree with it instead of
 * guessing. Adding a flag is the extension point for conditional keys.
 */
export interface HelpFlags {
  /** Finance's D only defers when a bill is actually pending and deferrable. */
  canDeferBill: boolean;
  /** ESC in the inbox returns to the desk only if a desk exists to return to. */
  deskReachable: boolean;
}

/**
 * `[keys, what]`. `what` may be a function of the flags: it returns the wording to
 * print, or `null` to drop the row entirely.
 *
 * That second case is the point. A help screen that lists `D  Defer the pending
 * bill` while there is no pending bill advertises a control that refuses, which is
 * the one thing this file exists to prevent — and the finance footer already gates
 * that key, so help was the only place lying about it.
 */
export type HelpRow = readonly [keys: string, what: string | ((f: HelpFlags) => string | null)];

export interface HelpSection {
  heading: string;
  /** Left column is fixed width so the descriptions line up. */
  rows: readonly HelpRow[];
}

/** A section with its rows resolved to plain strings: what the renderer draws. */
export interface ResolvedSection {
  heading: string;
  rows: readonly (readonly [keys: string, what: string])[];
}

/**
 * Resolve a topic's rows against the flags, dropping the ones that would lie.
 * Returns `ResolvedSection`, not `HelpSection`: the whole point is that the
 * functions are gone, and re-annotating as `HelpSection` would hand the renderer
 * back a type that still admits them.
 */
export function helpSections(topic: HelpTopic, flags: HelpFlags): ResolvedSection[] {
  return topic.sections
    .map((section) => ({
      heading: section.heading,
      rows: section.rows
        .map(([keys, what]) => [keys, typeof what === 'function' ? what(flags) : what] as const)
        .filter((row): row is readonly [string, string] => row[1] !== null),
    }))
    .filter((section) => section.rows.length > 0);
}

export interface HelpTopic {
  title: string;
  blurb: string;
  sections: readonly HelpSection[];
}

/**
 * Per-application help. Every key listed here must actually work — this is the file
 * to re-read after touching any `on*Key` handler, because the contract is that help
 * never promises a key the screen will refuse.
 */
export const HELP_TOPICS: Record<DosScreen, HelpTopic> = {
  mail: {
    title: 'MAIL',
    blurb: 'Letters from outside the two jobs: rent, offers, reminders.',
    sections: [
      {
        heading: 'INBOX',
        rows: [
          ['UP / DOWN', 'Select a letter'],
          ['TAB / SHIFT+TAB', 'Cycle letters, wrapping at either end'],
          ['ENTER', 'Open the selected letter'],
          // Only mail is open until the seed is delivered, so ESC leaves the
          // terminal rather than returning to a desk that is not there yet.
          ['ESC', (f) => (f.deskReachable ? 'Back to the desk' : 'Leave the terminal')],
        ],
      },
      {
        heading: 'READING A LETTER',
        rows: [
          ['UP / DOWN', 'Scroll'],
          ['LEFT / RIGHT', 'Choose a link'],
          ['ENTER', 'Follow the link'],
          ['ESC', 'Close the letter'],
        ],
      },
    ],
  },
  finance: {
    title: 'FINANCE',
    blurb: 'What you hold, and what has been charged against it.',
    sections: [
      {
        heading: 'KEYS',
        rows: [
          [
            // No `xferRoutes` gate any more. It used to drop these three rows when there was
            // no account route to move along; with one spendable account the bottom box always
            // has somewhere to go — a staged bill or savings — so the flag could only ever be
            // true, and a condition that never falls is a row that is always right by accident.
            'UP / DN',
            'Pay the staged row, or cash out to savings',
          ],
          [', / .', 'Step the amount by $100'],
          ['ENTER', 'Pay it, or cash it out'],
          ['D', (f) => (f.canDeferBill ? 'Defer the pending bill (a fee is added)' : null)],
          ['ESC', 'Back to the desk'],
        ],
      },
    ],
  },
  desk: {
    title: 'DESK',
    blurb: 'The assets you have listed, your chart, and your levels.',
    sections: [
      {
        heading: 'MOVING AROUND',
        rows: [
          ['UP / DOWN', 'Move the selection'],
          ['ENTER', 'Open the picker on the selected slot'],
          ['ESC', 'Leave the terminal'],
        ],
      },
      {
        // Quantity shares the trading heading on purpose: as its own section it pushed
        // the switching row off the bottom of the box, and a help screen that silently
        // drops the keys you most need is worse than a slightly dense one.
        heading: 'TRADING & QUANTITY',
        rows: [
          ['B', 'Buy the selected quantity'],
          ['S', 'Sell the selected quantity'],
          ['W', 'Add or remove from the watchlist'],
          [', / .', 'Quantity: one fewer / one more'],
          ['[ / ]', 'Quantity: halve / double and add one'],
        ],
      },
    ],
  },
  help: {
    title: 'HELP',
    blurb: 'What the keys do, for the screen you were on.',
    sections: [],
  },
};

/**
 * The switching section help always shows, so the keys are findable from inside help.
 *
 * `open` is the caller's answer from `appOpen()` rather than something derived here:
 * this module must not know what gates an app, or it will end up advertising a locked
 * one. Passing the open list in makes the locked-tab rule impossible to get wrong by
 * forgetting it.
 */
export function switchRows(open: readonly DosAppId[]): ResolvedSection {
  return {
    heading: 'SWITCHING APPLICATIONS',
    rows: [
      ...APP_KEYS.filter((a) => open.includes(a.id)).map(
        (a) => [a.key, a.label] as [string, string],
      ),
      [HELP_KEY, 'This screen'],
    ],
  };
}
/** The topic title for an app — used by the help status bar. */
export function topicTitle(app: DosAppId): string {
  return HELP_TOPICS[app].title;
}
