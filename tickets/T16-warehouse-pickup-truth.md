# T16 — Warehouse pickup: the prompt and the key must say the same thing

**Design:** DESIGN.md §4.2 (the gun pipeline — pickup is the entry to sort→clean→photo→stage→
settle). **Architecture:** ARCHITECTURE.md §4.3 ("a nearness the player causes must be recomputed
from position, not from a state event").

**Depends on:** nothing. Builds on the nearness fix (`aa9b390`), which is landed.

**Status:** ✅ done (2026-12-13, `e6a0d2c`) — the reach question is parked, not answered.
_No `**Status:**` line existed until 2026-12-14 and the four boxes below were never ticked, so
`tickets/README.md` claimed "✅ done" against a ticket that read as untouched. Both corrected after
re-checking each claim against the code; the work itself was always there._

## What changes

Half of the "the game remembers I was holding it" bug is fixed: nearness is now published by the
renderer's own loop, so the prompt and the key read one answer that tracks the camera. The other
half is still open — **the prompt picks its verb from the target's kind and ignores what you're
carrying.**

Stand next to a gun while holding another gun and the HUD reads `PICK UP <name>`. Press E and you
**drop the gun you're holding**, not the one being pointed at. The prompt describes the thing in
reach; the key acts on the thing in hand. Two different objects, one screen.

This is the same rule as "never advertise a control that refuses", just aimed at a verb instead of
a key: the prompt is a promise about what the next keypress does.

## How to build it

- **The verb follows the action, not the target.** While carrying, E drops — so the prompt says
  drop, and says it about the carried gun. The nearby gun's name is not what E is acting on, so
  naming it as the object of `PICK UP` is the bug.
- **One answer, still.** Don't re-derive this in the HUD. `drawDosHud()` should read carrying state
  and the nearness target together, the same way the key handler does — the two halves of the last
  bug were two readers of the same question.
- **Decide what a second gun nearby is _for_.** See the open question below; until it's answered,
  the minimal correct behaviour is that the prompt describes what E does.

## Open question — do not build the answer yet

**Should the engine check reach at all?** `pickupGun` (`GameEngine.ts` ~935) validates the gun id
and whether you're already carrying, and then trusts the caller for distance. The renderer fix makes
the caller honest, but the contract is still "trust me" — a hand-dispatched command from a probe, a
save, or a later client can pick up a gun across the warehouse.

The alternative is a reach check inside the command, which means positions live in state or get
passed in, and that's an engine-surface decision, not a UI one. **Flagged, not decided.** If it
lands, `blockedAt()`-style tests should cover it rather than a probe.

## Also here: the pickup fixtures predate the crate-only start

`smoke-t03.mjs` asserts `gun nearby -> gun target` and is **red**. It teleports the player to
`(-2, 1.6)` and expects a loose gun at `(-2, 1)`, but `freshState` spawns **no loose guns** — the
run begins with sealed delivery crates and a gun only materialises where a crate is opened
(`openPackage`). So the suite has been failing for a stale reason, not a product one, and it has
been sitting in the "known red" pile where it stops being a signal.

Fix the fixture to use a gun that the run actually has (open a crate, or read the first loose gun's
position out of state) rather than relaxing or deleting the assertion. Same for any other suite
that hardcodes a spawn position.

## Done when

- [x] Standing next to a gun while carrying a different gun: the prompt names the action E performs,
      and pressing E performs it (`warehouse.component.ts:270` is the comment describing the old
      chain that read `PICK UP <the gun in hand>`).
- [x] Standing next to a gun while empty-handed still reads `PICK UP` and picks it up — the
      positive control, so the fix can't pass by hiding the prompt (`:278`, `:280`).
- [x] `smoke-t03` green against a gun that exists at run start — re-walked in `e6a0d2c` and green
      again in the 2026-12-14 baseline sweep. The fixture no longer hardcodes a spawn position.
- [x] The reach question is **parked with a reason**, in DESIGN.md §4.2: _"Does the engine check
      reach, or trust its caller? (parked, T16.)"_ — checking it would put gun and player positions
      on the engine surface, which changes the engine API rather than the UI, so it is a decision
      rather than a fix. The load-bearing assumption is written down next to it.
