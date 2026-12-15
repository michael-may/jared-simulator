# T17 — Main menu: one verb per slot, and erase asks first

**Status:** ✅ done (2026-12-13, `6130551`). All six boxes ticked.
_No `**Status:**` line existed until 2026-12-14, so the tracker rendered this as `?`._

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

- [x] No key binds `N` to anything on the menu, and no hint text mentions it. The `n` branch is
      gone rather than left as a second door; `grep -rn "NEW GAME\|\[N\]" src/` now returns only
      the empty-row hint (`[ENTER] NEW GAME`) and the confirm's own `[N] CANCEL`, which is a
      different key context.
      _Evidence:_ `smoke-menu.mjs` — `the legend no longer lists N for new game`,
      `the legend lists ENTER as the one start verb`, `an empty row says ENTER starts it`.
- [x] `Enter` on an empty slot starts a run there; `Enter` on a filled slot loads it. The
      `SLOT n IS EMPTY — PRESS N` note is gone; `load()` keeps an empty-slot refusal because the
      mouse row action also calls it and should not create by accident.
      _Evidence:_ `ENTER on an empty slot created a save`, `the run it made is slot 1`,
      `starting a run leaves the menu`, `ENTER on a filled row loaded it`.
- [x] `X` on a filled slot opens a confirmation; cancel leaves the slot list untouched; confirm
      erases. `X` and `Delete` are the same verb and both ask; `Escape` also cancels, because a
      confirm you can only answer yes to is a trap.
      _Evidence:_ `X opens a confirm naming the slot`, `nothing is erased by asking`,
      `N closes the card` + `cancelling is answered on screen` + `cancel leaves the saves alone`,
      `Y erases for real` + `the row is empty again`, `Escape cancels`,
      `Delete asks too, rather than erasing outright`.
- [x] **A modal answers only the keys it prints.** The first cut of the confirm also took `Enter`
      and `Delete` for "yes"; caught by the suite's own "ENTER does not act under the card" check,
      which found a save being destroyed from under a card that said `[Y]/[N]`. ENTER under the card
      now says `ANSWER Y OR N.` rather than going silent (a blocked keypress still answers).
- [x] Help and the footer key bar match the real keys. **Ticket premise corrected:** `dos-help.ts`
      does _not_ cover the main menu at all (`HELP_TOPICS` is keyed on the in-terminal screens), so
      there was nothing there to drift — the only two places that listed the keys were the footer row
      and the per-slot hint, and both now read `ENTER START/LOAD` / `[ENTER] LOAD [X] ERASE` /
      `[ENTER] NEW GAME`.
      _Evidence:_ `smoke-menu.mjs` reads all of that out of `app-menu-dos`'s rendered grid.
- [x] Covered by a suite that reads the rendered text: **`prototype/smoke-menu.mjs`, 33/33.**
      Each phase reloads the page, because starting a run leaves the menu and the note row is not
      observable after that — the save list is the evidence instead.

**One suite had to be re-walked, not relaxed:** `smoke-speaker.mjs` started its run by pressing `n`,
so with the key gone it booted no game and failed seven steps later (no chime, no onboarding, `deskLive`
false) — it now presses `Enter`. `smoke-t13`'s `n` press stays: it asserts the key does _nothing_ in the
terminal, which is still true.

**A/B:** restoring `n`→newGame / `Enter`→load-only, and making `Delete` erase without asking, fails
the one-verb and erase assertions (`ENTER on an empty slot created a save (0 filled)` and friends);
restoring both gives 33/33 again.

**Two notes for whoever picks this up.** (1) `ENTER` on a filled row is only _distinguishably_ a load
via elapsed time — `state.slot` alone passes for the wrong reason, since the run was already that slot
when the menu came up. (2) The slot label renders negative net worth as `$-2000.00 net`, so a regex of
`\$[\d.]+` misses every starting slot; `\$-?[\d.]+` does not.
