# T12 — Investable slots: the desk constraint

**Status:** ✅ closed for this ticket · mechanic + UI landed, and the cost curve was **reversed** by T14
(slots unlock at savings thresholds; they are not bought). One tail remains and it is T14's, not
this ticket's: `buySlot` still exists as an action and handler (`GameEngine.ts:1623`), so the
reversal is documented but not finished.
**Spec:** DESIGN.md §4.8, Decisions Log (slots-with-choice, permanent selection, locked slots visible)
**Depends on:** T10 (onboarding arc gates the clock this ticket extends)

## What this is

The catalog is the universe; **slots are the constraint**. Before this, all five assets
were tradeable from day one, so "what do I buy" had no stakes beyond picking a coin. Now
the player owns a limited desk and must decide what earns a place on it.

## What landed

**Engine**

- `GameState.slots: (string | null)[]` — array length is slots owned; each entry is the
  listed symbol or `null` when the slot is empty.
- Slots are **not derived from positions**, because selection is permanent: a position can
  go flat but the listing stays. That is the whole reason they are separate state.
- ~~`buySlot` command + `nextSlotCost()`; costs read from `progression.json` `slotCosts`.~~
  **Reversed by T14:** slots unlock at savings thresholds, they are not bought. `buySlot`
  survives only as a loud refusal, so a client still wired to it hears why.
- `listAsset` command — assigns a catalog asset to the first empty slot. No `unlist`.
- `isListed(symbol)` gates `buy`. Selling needs no gate (a position implies a listing).
- ~~New `TxKind: 'expense'`; the slot charge writes a ledger row against brokerage.~~ No
  charge means no row; T14's grants write nothing.
- `deskLive` replaces `deskOpen` as the clock/kick gate: **time starts when the player
  lists their first asset**, not when they claim money. Claiming unlocks the desk;
  committing to an asset starts the clock.
- Pre-slot saves repair to `slots: []`; `deskLive` also accepts "holds a position" so an
  old save is never frozen.

**Content**

- ~~`progression.json` with `slotCosts`.~~ **Deleted** (`e0a6cf0`), replaced by
  `slotThresholds: [-2000, 0]` — see T14.

**UI**

- Left panel is **tabbed: Desk | Watch | Browse**. The watchlist is no longer a permanent
  sidebar showing the whole catalog — it is player-curated (`GameState.watchlist`) and
  starts empty.
- Desk tab: filled slots show the ticker, empty slots render a dashed `+`
  ("Choose an asset"), and the next unowned slot renders a dashed `+` with its price —
  locked slots stay visible with their cost (Decisions Log).
- Watch tab: watched symbols with a remove ✕, plus a dashed `+` to browse. The empty state
  explains itself instead of showing an empty table.
- **Market browser** — a terminal-style modal shared by both entry points. Columns are
  symbol / last / chg% / volatility / about; each row carries the catalog `flavor` text and
  two actions: **List on desk** (permanent) and **Watch** (reversible).
  - Opened from a desk slot it is _slot-filling_ mode: the header names the slot and the
    permanence warning shows. Opened from Browse/Watch it is _browsing_ mode: no slot
    header, and **List on desk is disabled** with a tooltip when no slot is free.
  - Watching and listing are deliberately separate: an unwatched asset can still be listed,
    and a watched one is still untradable until listed.
- `flavor` lives on `InvestableDef`, not the runtime `Asset`, so the browser reads it via
  `catalogFlavor(symbol)` rather than off state.
- Slot actions toast on **both** success and refusal — a click that silently does nothing
  reads as a broken UI rather than a decision.

## How we know it's done

- `prototype/test-rules.ts` — 59 assertions, headless. Covers: cannot list without a
  slot, unlisted asset cannot be bought, slot cost charged + ledger row, listing occupies
  the slot, clock still frozen on an empty desk, clock runs once the first asset is
  listed, listings are permanent (no double-list), and slots/balance survive a reload
  without re-granting.
- `prototype/smoke-t12.mjs` — 27 assertions in a real browser: watchlist starts empty,
  no permanent sidebar, slot costs read from content, the browser opens from both tabs,
  lists all five assets with flavor text, watch is reversible while the modal stays open,
  listing closes it and jumps to the desk tab, and **List on desk is disabled with no free
  slot**. Zero console warnings.
- `npx ng build` clean.

## Two things worth knowing

**The reload test was passing for the wrong reason.** It asserted persistence but never
saved — it rode on `tick(60_000)` crossing the 30s autosave threshold. When the clock gate
changed, the tick became a no-op and the assertion collapsed, exposing that it had never
actually tested a reload. It now saves explicitly. Worth remembering for any future test
that asserts persistence.

**The picker shows prices and nothing else.** It lists symbol, name, price — no risk, no
return, no volatility. That is deliberate for now, because the asset economic ladder
(DESIGN.md §4.4) is unsettled, and whatever the picker communicates about _performance_
becomes load-bearing the moment charts are backfilled. Flagging it as the next design
question, not a bug.

## Not done

- ~~**The slot cost curve is invented.**~~ **Settled the other way, and this ticket said the
  opposite for weeks.** "Slots cost money" was never confirmed — T14 replaced it with savings
  **thresholds** (`slotThresholds: [-2000, 0]`), because _money is not the constraint; slot
  count is_. There is no cost curve to design. What replaced it is a different open question,
  tracked in T22 §3 and DESIGN.md §4.8: what the picker tells the player about an asset when
  it can't show risk or return.
- **Money cannot be what limits asset choice at these prices.** With ~$900 left after slot
  one against a $0.95–$128.50 catalog, **all five assets are affordable**. "Afford one or
  two, and not the best" is only achievable through slot count today, or by widening the
  price range — which is the unsettled economic-ladder decision (DESIGN.md §4.4), not
  something to fold into a UI pass.
- **Catalog growth.** Slots-with-choice only works if the catalog outgrows the max slot
  count. Five assets and six slots is nearly no choice. Catalog content is T11 Part B work.
- **Unlisted assets do not simulate.** Every catalog asset ticks whether listed or not.
  DESIGN.md §4.8 wants one price model at two resolutions (unlisted = coarse daily); that
  is the persistence spike, not this ticket.
- **No slot-removal or swap.** Permanent by decision. If playtesting shows it feels like a
  trap rather than a commitment, that is a design finding to bring back, not a bug to fix.
- **First-run guidance.** The player has to discover that they must buy a slot, then pick
  an asset. Nothing tells them. Fine while we are watching over their shoulder; a real
  onboarding pass will want to say it.
