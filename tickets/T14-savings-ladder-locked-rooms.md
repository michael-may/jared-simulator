# T14 — Savings ladder: slots unlock, three rooms start locked

**Design:** DESIGN.md §4.7 (savings is the ladder), §4.2 "Rooms start locked", §4.8 investable
slots. **Architecture:** ARCHITECTURE.md §4.3 ("Room locks are derived, not stored").

**Depends on:** T12 (slots), T13 (DOS terminal), the door work in `WarehouseRenderer.ts`.

## What changes

Savings becomes the spine of progression. It is one-way and never spent out of, so its balance
is monotonic and equal to lifetime banked (§4.7) — one number is both "what you have" and
"what you've earned". Two consequences are being built here:

1. **Desk slots stop being purchased.** They unlock at savings thresholds.
2. **Storage, Photography and Cleaning / Mod start locked**, and open as savings climbs.

## How to build it

- **Derive locks; don't store them.** `unlocked(room) => state.accounts.savings >= threshold`.
  No new progression state, no migration when a threshold moves, and a save can't drift out of
  sync with the ladder.
- **Retire the slot price, keep the shape.** `nextSlotCost()` and the `progression.json`
  `slotCosts` list become thresholds. `buySlot`'s brokerage debit goes away. The old curve
  `[100, 400, 900, 1800, 3200, 5500]` is a starting shape only.
- **A locked slot stays visible** as a readout — "slot 3 unlocks at $1,800 banked ($1,240 to
  go)". Hiding locked slots hides the ladder.
- **A locked door doesn't open and says why.** The interact prompt shows the threshold instead
  of `OPEN`/`CLOSE`, so the ladder is legible from the door rather than from a menu.
- **The door leaf stays renderer-local.** The gate is derived from engine state; only the leaf
  is cosmetic. Doors move behind the engine solely if something has to _path around_ a closed
  one — nothing does yet.

## ⚠ Resolve before tuning numbers

**The seed grant sits at the bottom of the ladder.** Uncle Ray's $1,000 lands in the
**brokerage**, which cashes out straight to savings — so claiming the seed puts $1,000 in
savings within the first minute of play. That is **at or above the first three rungs** of the
old cost curve. Any threshold ≤ $1,000 is free the moment the onboarding email is read.

Pick one: thresholds start above the grant · the seed isn't cashable · or the first unlock is
_meant_ to be the seed (a fine onboarding beat, but then the ladder's real start is rung two).

## What we still don't know

Threshold numbers, and the remaining ladders. Per §4.7 the plan is to discover the rest during
playtesting rather than design it up front.

Note that **two of the three locks gate money per gun, not room access**: the photo station
feeds `photo` quality and the cleaning bench removes rust, and both feed sale price (§4.2
pipeline). Locking them taxes everything the player sells until they earn their way in. That
is the point — but it means the early game is deliberately thinner and **the first threshold
must be reachable from delivery crates alone**, since holsters (Storage) are themselves gated.

Deliveries are unaffected: crates spawn in the Loading Dock, which stays open, and guns
materialise where the crate is opened. Verified — the "crates go dock → storage" comment is
intent, not a dependency.

## Done when

- [ ] A slot cannot be bought with money; it appears when `savings >= threshold`.
- [ ] Locked slots are visible with their threshold and the amount remaining.
- [ ] Storage, Photography and Cleaning / Mod are impassable at game start; the other four
      rooms are open.
- [ ] Standing at a locked door shows the threshold, and the door refuses to open.
- [ ] Reaching a threshold opens the room and the door, and the change is visible without
      opening a menu.
- [ ] The seed-grant collision above is resolved **and the resolution is written into
      DESIGN.md**, not just coded around.
- [ ] `smoke-doors.mjs` still passes, plus targeted tests for the new lock readouts. Per
      ARCHITECTURE.md §4.4: read the state, don't walk it.
