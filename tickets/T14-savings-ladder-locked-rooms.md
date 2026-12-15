# T14 — Savings ladder: slots unlock, three rooms start locked

**Status:** ✅ done (2026-12-13 — slots half `e0a6cf0`, rooms half `23d996a`; by-hand checks
recorded in `5808c4b`). All seven boxes ticked.
_No `**Status:**` line existed until 2026-12-14, so the tracker rendered this as `?`._

**Design:** DESIGN.md §4.7 (savings is the ladder), §4.2 "Rooms start locked", §4.8 investable
slots. **Architecture:** ARCHITECTURE.md §4.3 ("Room locks are derived, not stored").

**Depends on:** T12 (slots), T13 (DOS terminal), the door work in `WarehouseRenderer.ts`.

## What changes

Savings becomes the spine of progression. It is one-way and never spent out of, so its balance
is monotonic and equal to lifetime banked (§4.7) — one number is both "what you have" and
"what you've earned". Two consequences are being built here:

1. **Desk slots stop being purchased.** They unlock at savings thresholds. — **BUILT.**
2. **Storage, Photography and Cleaning / Mod start locked**, and open as savings climbs. — not started.

## How to build it

- **Derive locks; don't store them.** `unlocked(room) => state.accounts.savings >= threshold`.
  No new progression state, no migration when a threshold moves, and a save can't drift out of
  sync with the ladder.
- ~~**Retire the slot price, keep the shape.**~~ **Done:** `slotCosts` became
  `slotThresholds: [-2000, 0]` — two rungs, not six. `nextSlotCost()` is gone; the engine
  exposes `nextSlot` (`{ threshold, have, missing }`) so clients don't each do the arithmetic,
  and `syncSlotLadder()` runs wherever savings can move. `buySlot` is kept as a refusal.
- ~~**A locked slot stays visible** as a readout.~~ **Done** in both views: `SLOT 2 AT $0.00`
  / `$2,000.00 TO GO` in the terminal, the same two lines in the modern slot strip. Hiding
  locked slots would hide the ladder.
- **A locked door doesn't open and says why.** The interact prompt shows the threshold instead
  of `OPEN`/`CLOSE`, so the ladder is legible from the door rather than from a menu.
- **The door leaf stays renderer-local.** The gate is derived from engine state; only the leaf
  is cosmetic. Doors move behind the engine solely if something has to _path around_ a closed
  one — nothing does yet.

## ⚠ The seed grant — resolved for these two rungs, still open in principle

**The seed grant sits at the bottom of the ladder.** Uncle Ray's $1,000 lands in the
**brokerage**, which cashes out straight to savings. Against the old six-price curve that broke
the ladder outright: three rungs were at or below $1,000, so they were free the moment the
onboarding email was read.

Against `[-2000, 0]` it **doesn't**: the back rent is $2,000, so banking the seed takes savings
to −$1,000 and rung 2 is still half a seed away. The short ladder resolved this by being short.

**Still open:** the seed hands over half the first real rung without a trade behind it, which
reads either as a bailout that visibly moves the ladder or as a rung the player didn't earn.
Judge it while playtesting. If the rung list grows, this collision comes back — the file should
say so, which it now does.

## What we still don't know

The **remaining** threshold numbers and the remaining ladders. Per §4.7 the plan is to discover
them during playtesting rather than design them up front. The two slot rungs are settled; the
room locks have **no numbers yet**, which is why they are not built.

Note that **two of the three locks gate money per gun, not room access**: the photo station
feeds `photo` quality and the cleaning bench removes rust, and both feed sale price (§4.2
pipeline). Locking them taxes everything the player sells until they earn their way in. That
is the point — but it means the early game is deliberately thinner and **the first threshold
must be reachable from delivery crates alone**, since holsters (Storage) are themselves gated.

Deliveries are unaffected: crates spawn in the Loading Dock, which stays open, and guns
materialise where the crate is opened. Verified — the "crates go dock → storage" comment is
intent, not a dependency.

## Done when

- [x] A slot cannot be bought with money; it appears when `savings >= threshold`. (test-rules
      §8: rung 1 is the starting balance, banking to exactly the rung is enough, a spent ladder
      mints nothing, and an old save tops up on load.)
- [x] Locked slots are visible with their threshold and the amount remaining. (both views;
      `smoke-t12` reads the rendered text, `smoke-t13` reads the terminal grid.)
- [x] Storage, Photography and Cleaning / Mod are impassable at game start; the other four
      rooms are open. (`smoke-t14.mjs` reads each doorway's open flag **and** its collider —
      shut but walkable would be a lock in name only, and the suite has a wall as a positive
      control so the collider assertion can't pass on a scene with no colliders.)
- [x] Standing at a locked door shows the threshold, and the door refuses to open — and the
      refusal _answers_. The prompt reads `[F] LOCKED — $2,500.00 TO GO STORAGE`, and pressing
      the key raises a toast naming the room and the figure rather than doing nothing. An
      unlocked doorway is asserted alongside it, or "it never says OPEN" would be satisfied by
      a HUD that says nothing at all.
- [x] Reaching a threshold opens the room and the door, and the change is visible without
      opening a menu. The reconciler runs in the render loop, not on a state event
      (ARCHITECTURE §4.3): savings moves continuously, and the thing that sees it change is
      the thing that recomputes. The prompt's identity includes the leaf's state too, or it
      keeps offering `CLOSE` after you close it.
- [x] The seed-grant collision above is resolved for the settled rungs **and written into
      DESIGN.md §4.8**, not just coded around. Reopens if the rung list grows.
- [x] `smoke-doors.mjs` still passes, plus targeted tests for the new lock readouts. Per
      ARCHITECTURE.md §4.4: read the state, don't walk it. `smoke-doors` had to change with
      the design, not be relaxed: it now pushes savings past the top rung before measuring,
      because a locked door refuses the toggle and half the building was unmeasurable, and it
      measures geometry on **shut** leaves — an open leaf's world AABB is a slab swung into
      the room, so "spans its wall" read false on a door that was merely open. The lock
      semantics live in `smoke-t14.mjs`, which is where they belong.

  The four things no harness can check were verified by hand: the spawn reads as the desk you
  came from, an unlocked doorway stands open and toggles with `F` (prompt flipping to `OPEN`),
  a locked doorway names its rung and answers the key, and the swing and signage read correctly.

  **Still open on this ticket:** the thresholds are invented (see DESIGN §4.8) and the ladder
  has never been played. What a player _does_ with $500 of savings — Storage first, or saving
  for Photography because it taxes everything they sell — is the question the numbers are
  standing in for.
