# T13 — DOS terminal view (the baseline presentation)

**Status:** ✅ done — built, and it _is_ the baseline: the terminal is what a player loads into.
The modern UI survives only as the future smartphone unlock (DESIGN.md §4.8b).

One tail, filed rather than buried: the `DOS view` toggle is development scaffolding and should be
removed rather than shipped (T22 §2). One claim below was wrong about how you reach the modern view,
and is marked in place rather than quietly fixed.

## What this is

The trading UI redrawn as an 80x25 character grid. **It is the default** — a player who loads the
game gets the terminal; the modern UI is reached with the ~~`DOS view` button~~ or `?modern=1`.
`Esc` from the desk app exits back out; `?dos=1` and `?modern=1` both force a view so no test
depends on what the default happens to be.

> **Corrected 2026-12-14 — the `DOS view` button is the way _back_, not the way in.** It renders
> inside `@if (!dosView() && …)` (`app.html:1`), i.e. only in the modern topbar, so a player sitting
> on the terminal has no button to press. **`?modern=1` is the only route to the modern view.** The
> button's own comment already said this; the prose above had it backwards. Same shape of stale
> claim as T21's phantom `F1` in the warehouse HUD — a control described that only exists on the
> other side of the thing it describes.

Because it is the floor of the game rather than a variant, it carries **three applications**
behind a menu bar — `F2 MAIL`, `F3 FINANCE`, `F4 DESK`, with `F1` reserved for help — not one
screen. A single-screen
terminal would have made email and finances unreachable, and the onboarding arc _is_ an email
link action, so a player who never saw the modern UI could not start the game.

## How it is built

- `prototype/src/app/dos/term.ts` — framework-free character-cell buffer (`px/str/bar/box/meter/
area`, `toHTML()` with run-length-encoded spans). No Angular import, same shape as `Rules.ts`.
- `prototype/src/app/dos/trading-dos.component.ts` — the app shell. Draws the menu bar and status
  line, then the active app: desk (MARKET/DESK/WATCH, chart, chart readout, POSITIONS, LEDGER,
  order bar), mail (inbox + reader + link actions, via `parseEmailBody` from `Rules.ts`), finance
  (accounts, margin debt, next bill + `[D]` to defer, transaction ledger). Redrawn each frame.
- `prototype/src/app/dos/dos-help.ts` — the key map and the help topics. `APP_KEYS` (F2 MAIL /
  F3 FINANCE / F4 DESK, with `F1` reserved for help) is rendered by the menu bar, both footers
  and `appNavHint()`; `HELP_TOPICS` is per-application help. Neither holds engine state:
  `switchRows(open)` and `helpSections(topic, flags)` take their answers as arguments, so the
  data cannot advertise a locked tab or a key the engine will refuse (DESIGN.md §4.8b).
- `prototype/smoke-help.mjs` — 23 assertions across three engine states: help opens while only
  mail is open, names only open apps, fits on every topic, returns you to the app you came
  from, and the keys it advertises actually switch app. The `D`-gating pair (omitted while the
  bill is on hold, listed once the back rent clears) is checked against the footer that always
  honoured it.
- `prototype/src/app/dos/dos-crt.scss` — CRT chrome, in the **global** `styles` array so the menu
  (the first DOS screen) is dressed before the desk ever loads. `.dos-crt` is the tube; `.dos-screen`
  adds the 80x25 cell metrics (`font-size: min(1.9vw, 3.3vh)`, `white-space: pre`). The split exists
  because the grid metrics break ordinary markup.
- `prototype/src/app/dos/menu-dos.component.ts` — the main menu, keyboard-only (arrows, `Enter`
  load, `N` new, `X` erase, `L` licenses). Keyboard-only on purpose: the warehouse desk ships
  without a mouse, and a click-only save list would contradict that.
- `prototype/src/app/warehouse/warehouse.component.scss` — `.dos-hud` re-skins the warehouse overlay
  (green phosphor panels, block meters, amber clock). The 3D view stays real-time; only the overlay
  is dressed, because the carrying/dirt/prompt state is already computed by the 3D loop.
- `prototype/smoke-t13.mjs` — 98 assertions: viewport fill, market/desk render, chart readout,
  keyboard buying, watch toggling, `L` listing, refusal messaging, app switching, mail reading,
  and `claimSeed` performed **through the terminal's own mail UI** (the real onboarding path);
  plus mouse regions, the debug toggle, and the warehouse HUD (panels opaque, container paints
  nothing over the room, panels shrink-wrapped, no screen-wide scanline, `return` region).
- `prototype/src/render/WarehouseRenderer.ts` — the desk is dressed to match (§4.8a): a deep CRT
  with scanline phosphor, a yellowed tower with floppy drives, a keyboard, and **no mouse**.
  Collision AABBs added for the desk and tower.

**No new write path.** Every action dispatches the same commands as the modern UI (ARCHITECTURE.md
§3.4). It reads state through the same facade, so a wrong change would show in both views.

**Deliberate loss:** a character grid cannot draw an OHLC candle body, so the chart is an area
picture with the open/high/low/volume in a readout line.

**Known compromise:** candle history lives in `TradingComponent`, not the engine, so the DOS view
keeps its own close-price series — switching views resets the visible history. If both views must be
live, the series moves to a shared service or the engine.

## Verification

`node prototype/smoke-t13.mjs` — 98 assertions: fills the viewport with no overflow; a full live desk
renders; the whole catalog is shown with prices and change; chart readout populated; cash, equity,
qty and a slot cost all correct; **buying through the keyboard updates the grid and the ledger**;
watch toggling; `L` listing an asset; **a refused buy surfaces a status message**; a rejected
`buySlot` keeps the message line clear. Zero console errors/warnings.

`npx ng build` clean; rules suite 119 passed; smoke-t10 17/17; smoke-t12 34/34; smoke-help 23/23.

Note on the key map: moving help onto F1 shifted the applications right by one (F2/F3/F4), which
broke 34 assertions in `smoke-t13.mjs` that hardcoded the old keys. Those were updated to the new
map rather than relaxed, and two of them changed meaning rather than just the letter — the
"locked tabs register no click region" count went 1 → 2 and "all three menu bar tabs are clickable"
3 → 4, because help is deliberately ungated and therefore always has a hit region.

## Open question (for the user, not for a ticket)

Whether this is a toggle, an art-direction direction, or a throwaway comparison. Captured in
DESIGN.md §4.8b; nothing specced as a feature.

## Bug fixed after first build: the chart never moved

`Term.area` had `values.length <= w ? values[values.length - w + i] : values[i]`. Past ~29 samples —
always, since the seed history is 41 — it took the `values[i]` branch and drew the **oldest** samples
forever. Prices ticked in the MARKET panel while the picture stayed byte-identical.

It was also normalising over the whole buffer while drawing only the tail, so even once the window was
right, recent action was a flat sliver against an old high.

Both fixed by one rule: **slice the window first, then normalise over the slice.** `LO`/`HI` moved to
the same window so the readout describes the picture.

The regression test does _not_ diff two idle frames — LO/HI legitimately stay put when new samples land
inside an existing range, so that assertion was flaky. It spikes the listed price and requires the
readout to pick it up, which is what "tracks the drawn window" actually means.

## Bug fixed after first build: the whole chart changed colour at once

The plot took one style from the aggregate window change (`chg >= 0`), so every block flipped
green↔red together as that single number crossed zero. Colour was carrying a _summary_ signal inside
the _detail_ layer — and the summary already has a home in the `CHG%` readout.

Now each block is coloured by its own tick (close vs previous close; first sample and unchanged
closes stay neutral so the left edge doesn't invent a direction). The `░` fill under the line stays
neutral so the shape still reads as one object rather than 29 stripes.

### ...and then the colours were attached to the wrong samples

The first fix passed `perCol`, an array built from the **whole 241-sample buffer**, while `area`
indexed it by **column**. Once the buffer outgrew the 29-column box those two disagree: the newest
samples' heights got the oldest samples' directions. Verified against live values — a tick that went
42.00 → 42.44 painted its block red, with the colour runs matching the seeded history rather than
recent action.

This is the third appearance of the same windowing mistake on this one chart, and it walked straight
through a green test suite, because "the chart shows two colours" is equally true when they're wrong.
`area` now takes a `colorFor(v, prev)` **callback** instead of an array, so alignment is structural.

The tests, in order of how much they actually pin down:

- **alignment** (the one that catches this bug): force a 2x move and check the colour of the
  **rightmost** block, grid column 53 — the newest sample. A/B confirmed: reintroducing the
  column-vs-sample offset fails it.
- **asymmetry**: drive a sustained decline and require green blocks to still appear, and a sustained
  rise and require red. A whole-chart colour can only be one or the other.

Two measurement traps cost real time here and are worth not repeating. Reading the price and the
rendered block in **separate** evaluates is racy — a market tick landing in the gap makes the newest
sample something other than the value just forced — so they are read in one `evaluate` and retried if
the price doesn't match. And the chart cell width is the font's advance width, **not** `hostWidth/80`;
dividing by 80 lands a couple of columns off and finds nothing at all, which is worse than failing
loudly.

- **Mouse works on the terminal.** Regions declared in grid cells via `Term.hit()`, stamped
  as `data-hit` on the emitted spans (`dos-mouse.ts`); clicks resolve in the DOM, not by
  dividing coordinates by a cell size. Menu save rows, license rows, the F1/F2/F3 bar and
  live email link-actions are all clickable; spent link-actions get no region at all.
- **The warehouse HUD is panels, not one grid.** Each panel is its own `Term` placed by CSS
  (status top-left, meters bottom-left, key bar on the floor, done bottom-right), because one
  80×25 buffer at a width-bound font size left the bottom row floating mid-screen on wide
  windows. The CRT filter moved onto the panels: scanlines across the whole screen made the 3D
  room look like a rendering fault. The key bar is DOM — a buffer can't span the viewport.
- **Debug panel returns** via double `` ` `` (`app.ts` global key handler), pinned over the
  terminal since the 🛠 button lives in chrome this view hides. Suppressed in the warehouse
  phase, where `` ` `` is the renderer's perf-overlay key. `DebugComponent.open` is a
  `model()` so both paths drive one panel.
