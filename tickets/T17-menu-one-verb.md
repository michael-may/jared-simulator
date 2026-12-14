# T17 — Main menu: one verb per slot, and erase asks first

**Design:** DESIGN.md §4.8 (the terminal is the baseline presentation). **Architecture:**
ARCHITECTURE.md §4.5 (Angular ↔ engine bridge) — the menu dispatches `newGame` / `loadSlot` and
`SaveSystem.remove()`.

**Depends on:** nothing. Touches `src/app/dos/menu-dos.component.ts` and `src/app/dos/dos-help.ts`.

## What changes

The slot menu has two keys that mean one thing and one key that means nothing safe:

1. **`N` starts a new game and `Enter` loads** — so an empty slot tells you `SLOT n IS EMPTY —
PRESS N`, and the key bar reads `[N] NEW GAME`. Two verbs for two slot states.
2. **`X` (and `Delete`) erases a slot immediately**, with no confirmation. That is the only
   irreversible action in the game and it is one keystroke from a slot select.

Simplify to: **`Enter` on a slot creates it if empty, loads it if filled.** `X` stays, but asks
first.

## How to build it

- **`Enter` branches on the slot, not on the key.** `load()` already knows the slot is empty
  (`SLOT ${n} IS EMPTY`); that branch becomes `newGame()` instead of a complaint. The empty-slot
  note goes away entirely — it was only ever there to send the player to `N`.
- **Erase confirms in the gray modal.** The pattern already exists: the intro note
  (`drawIntroNote()` in `trading-dos.component.ts`) is a filled grey card with a boxed title, drawn
  over the screen with its own hit region registered last. Reuse that shape — `X` opens
  `ERASE SLOT n?  [Y] ERASE  [N] CANCEL`-style, and the answer is the only key that acts.
  - **The modal claims its own keys.** While it is up, `Enter`, `X` and the arrows must not reach
    the slot list underneath — the last bug of this kind was a note that didn't register a hit
    region. And a cancelled prompt must leave the selection exactly where it was.
  - **`Delete` and `X` are the same action today.** Keep them together or drop one deliberately;
    don't leave `Delete` as an unconfirmed second door into the same wipe.
- **Help and the key bar are one table.** `dos-help.ts` and the menu's own footer hint row both
  list the keys; they drift the moment one is edited. Update both, and don't leave `N` advertised
  anywhere — including in the `[ENTER] LOAD   [X] ERASE` per-slot hint.

## Open question — the modern menu

`src/app/menu/menu.component.html` is button-driven, so it has no `N` problem, but its **Delete
button has no confirmation either**. Whether it gets the same guard is a parity question, and
parity with the modern UI is **deferred, not abandoned** — the modern view is the future smartphone
unlock. Recommend: fix the DOS menu now, note the modern one, decide parity when the phone ladder
is designed. **Flagged, not built.**

## Done when

- [ ] No key binds `N` to anything on the menu, and no hint text mentions it.
- [ ] `Enter` on an empty slot starts a run there; `Enter` on a filled slot loads it.
- [ ] `X` on a filled slot opens a confirmation; cancel leaves the slot list untouched; confirm
      erases. One keystroke no longer destroys a save.
- [ ] Help and the footer key bar match the real keys (the contract from T13: help never promises a
      key the screen refuses, and never omits one it accepts).
- [ ] Covered by a suite that reads the rendered text — the menu currently has none, so this needs
      one, and it should assert both the hint row and the confirm prompt appearing and cancelling.
