# T18 — The desk is a slot board

**Status:** in progress — picker landed (2026-12-13, `07c62ce`); item 4 (a listing holds a share)
is open behind the affordability fork, and catalog ordering is open. Five of six boxes ticked.
_No `**Status:**` line existed until 2026-12-14, so the tracker rendered this as `?` — and the
`tickets/README.md` row said "✅ done", which overstated it: item 4 is still unbuilt._

**Design:** DESIGN.md §4.8 (investable slots — the desk constraint), §4.3.3 (the ledger), §7.2e
(trading UI workspace redesign, gated on tab telemetry). **Architecture:** ARCHITECTURE.md §4.1.

**Depends on:** T12 (slots), T14's slot half (thresholds, `nextSlot`). Touches
`drawDesk()` and `onDeskKey()` in `src/app/dos/trading-dos.component.ts`, and `listAsset` in
`GameEngine.ts`.

## What changes

The screen titled `DESK / MARKET` is two screens stacked: a desk (your listings, your positions,
the ladder) and, below it, **the whole catalog** — every asset you could ever list. The catalog is
a browser parked on the desk, and the desk is the smaller half of the screen.

Three changes, in this order because the order matters:

1. **Rename the header to `DESK`.** The screen stops advertising two things.
2. **Hide the MARKET section** (the catalog list) — hidden, not deleted; it comes back as the
   picker in (3).
3. **`Enter` on an empty desk slot browses assets.** The picker replaces the catalog rather than
   sitting beside it: you slot from the desk, so browsing happens from the slot you're filling.
4. **Listing an asset buys at least one share.** `listAsset` (`GameEngine.ts` ~1162) writes
   `s.slots[empty] = cmd.symbol` and nothing else — you can list a symbol and own **zero** of it.
   A slot with no position in it shows nothing in the P&L and nothing in equity, so "I listed it"
   and "I have it" are different states that look identical.

> ⚠ **Do (2) and (3) together.** Hiding the catalog before the picker exists leaves the game with
> **no way to choose an asset at all** — `listSelected()` reads the symbol out of the market list,
> so the only route to `listAsset` disappears with it. Land them as one change or the prototype is
> unplayable in between.

## How to build it

- **The picker is a modal over the desk, not a mode.** It takes the slot being filled, lists the
  catalog, and `Enter` lists into _that_ slot. Today `listAsset` takes the **first empty slot**
  (`s.slots.indexOf(null)`) — with a picker per slot that's the wrong target, so the command needs
  the slot, or the component needs to stop pretending it knows which slot will be used. Prefer the
  command taking it: the engine owns the slot list, and a client guessing is how the wrong slot
  gets filled.
- **Buying the share is part of the listing, or the listing is a lie.** If (4) lands, decide whether
  it's one command that does both or two that must both succeed. Two commands that can half-succeed
  is exactly the "listed but empty" state (4) exists to remove — so if it's two, the failure path
  has to unwind the slot.
- **Keep the ladder readout.** The locked-slot rows (`SLOT 2 AT $0.00` / `$2,000.00 TO GO`) are the
  progression ladder and stay visible while locked (T14: hiding a locked slot hides the ladder).
  Hiding MARKET must not take them with it.

## Open questions — do not build an answer yet

- **What happens when you can't afford one share?** Options: refuse the listing outright, or allow
  a zero-share listing (today's behaviour). This is a real fork and it's a design call, not a
  detail — **flagged, not decided.**
- **It makes money a listing constraint, which cuts against a settled decision.** DESIGN says
  _"money is not the constraint; slot count is."_ Forcing one share means the cheapest asset's price
  becomes a tax on listing it, which is a constraint of a different kind. It also collides with the
  still-open catalog/economic-ladder question (_"cheap = trap"_ — see the Backlog in
  `tickets/README.md`), because a cheap asset becomes the default pick precisely when the player is
  short of funds.
- **Where does the browse list get its ordering?** The catalog list renders in file order today.
  With five assets it doesn't matter; the catalog is supposed to outgrow the slot count, at which
  point unsorted browsing is the whole problem.

## Also here: stale copy that advertises a control that refuses

`listAsset`'s no-slot refusal reads **`No empty slots — buy another slot first`**
(`GameEngine.ts` ~1170). Slots are not bought — they unlock at savings thresholds (T14), and
`buySlot` was deliberately kept as a loud refusal. So the game's own error message sends the player
to a control that refuses. Same class of defect as the transfers line that was fixed in T13:
**never advertise a control that refuses.** Reword to name the threshold, which the engine already
knows via `nextSlot`.

## Done when

- [x] The header reads `DESK`; no MARKET section renders.
- [x] `Enter` on an empty slot opens a picker over the catalog; `Enter` on a row lists that symbol
      into that slot; `Esc` leaves the slot untouched.
- [ ] A listed asset holds at least one share, and the position is visible in the desk readout
      without opening another screen. (Assert the share count from state _and_ the rendered row —
      the rendered half is the one the player sees.) **Blocked on the affordability fork below.**
- [x] A player with an empty desk and no funds is told something true about slots, not told to buy
      one. (`No empty slots — slot N unlocks at $X`, or `bank more to earn another` when the ladder
      is exhausted.)
- [x] The ladder rows still render while slots are locked.
- [x] `smoke-t13` covers the picker: opening it, listing into the selected slot, cancelling, the
      taken-row refusal, and the locked-slot readout surviving; `smoke-t12` covers the engine half
      (a named slot is honoured, a taken slot refuses without spilling, a slot number that does not
      exist refuses). Negative assertions with positive controls.

## Landed, and what it cost

- **The picker is a modal, and it takes the slot.** `listAsset` gained `slot?: number`. The modern
  view omits it and lets the engine choose; the DOS picker always sends it. A named slot that is out
  of range or taken is a **refusal naming the row** — the first cut of the assertion set had no
  way to tell "honoured" from "first empty", because on a two-slot desk those coincide; the
  taken-slot check is what pins it (A/B: making the engine ignore `cmd.slot` fails exactly three
  `smoke-t12` checks).
- **`L` is gone, and proving it gone took two attempts.** `L is no longer bound` first asserted the
  slot count after pressing `l` on an _empty_ row — which passes whether or not anything is bound,
  because there is no symbol to list. Re-aimed onto a **listed** row, where the observable is the
  status line: bound, it answers with the engine's `already listed`; unbound, the desk's default
  branch says nothing. (A/B: re-binding `l` fails that one check.)
- **Two copy fixes fell out of the work.** The empty-slot row read `1 -- EMPTY` plus a right-aligned
  `PRESS ENTER`, and the pair overwrote each other's last glyph — `1 -- EMPTPRESS ENTER`, ten columns
  of label into a twenty-column row. It is one string now. And the picker's refusal for a taken row
  is the picker's own words, not a silent no-op.

## Still open here

- **Item 4 (a listing holds at least one share)** and the **affordability fork** above — both need a
  decision before they can be built. The picker does not change either answer.
- **Catalog ordering** for when the catalog outgrows the slot count.
- **The desk onboarding note** — deferred separately; `introFor` is keyed by app, so the note would
  be a fourth app-scoped string rather than part of this screen.
