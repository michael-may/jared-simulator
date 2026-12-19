# T40 — Debug menu: "Level +1" replaces "Bill due now"

**Status:** ✅ done (2026-12-19) · **Family:** tooling

## What

Swap the debug panel's **🧾 Bill due now** button for **⬆ Level +1**, which raises the player one rung
up the progression ladder.

## The thing that decides the implementation

**There is no stored level.** `levelOf(savings)` in `src/engine/ladder.ts` *is* the level: the index of
the highest rung the run's savings has reached. Rungs are `[-2000, 0, 500, 1500, 3000]`, and the same
numbers gate desk slots, the three locked rooms, short selling and after-hours.

So "+1 level" cannot increment a counter. Two options:

1. **Top savings up to the next rung.** The level rises because the money is there, and the things that
   ride the rung (a desk slot, a room) open with it. One source of truth.
2. Add a stored `level` field the gates also consult. This is precisely the second-source-of-truth
   drift `ladder.ts` was written to prevent — its header says the module "is the only place the
   numbering lives" so a rung can never be named two ways.

**Built: option 1.** Flagged for confirmation, because "raise my level" could have meant "let me see
the level-up UI without the money", and if that is what was wanted it is a different feature.

## What was built

- `debugLevelUp` command. Finds the lowest rung above current savings, credits exactly the difference,
  and toasts the level reached plus **what the rung opened** (desk slots, named rooms) — a debug button
  that moves a number without saying what it unlocked is how a rung gets mistaken for a bug.
- One past the top rung **refuses loudly** and names the level, matching `debugBillNow` and `buySlot`.
  A debug tool that quietly does nothing is worse than one that says no.
- **`creditSavings()` extracted from `cashOut`.** Both paths now agree on the side effects: savings is
  the progression currency, slots are granted from it and the back-rent gate reads it, so
  `syncBillGate` + `syncSlotLadder` belong on every path. Without this the debug button becomes a way
  to stand on a rung without arming the landlord. The back-rent sentence is a named constant for the
  same reason — two paths reach that moment and it must not be worded twice.
- Toast ordering is load-bearing and commented: `toast()` holds **one** message, so the level line is
  emitted *before* the credit and the back-rent beat is allowed to overwrite it. The crossing is the
  more surprising consequence.
- `billNow()` removed from the component; **`debugBillNow` stays in the engine** — it is still what
  `smoke-ledger` and `smoke-speaker` dispatch, and still reachable from the console.

## Done when

- [x] Button replaced in the panel; `ng build` clean.
- [x] Headless probe (`/tmp/probe-levelup.ts`, 22 assertions) green: rung arithmetic from a fresh run,
      the back-rent crossing, the rent schedule armed rather than left frozen, a room opening on its
      rung, the top-rung refusal, and a mid-rung start topping up to the *next* rung.
- [x] Live probe: clicking the button moved savings `-2000 → 0` in the running app.

## Notes from the probe

Two of the first five failures were the probe's assumptions, not the engine — worth recording because
both are traps for the next person writing one:

- `levelOf(700)` is **2**, not 1. The rungs are not one per thousand.
- Savings of 500 has cleared **three** slot thresholds, so `syncSlotLadder` grants three slots. A
  level-up does not equal one slot.
- And: `engine.toast()` is the **writer**, `private toast(message)`. Calling it with no argument to
  "read" the toast emits a garbage toast and returns `undefined` — which looks exactly like a toast
  that never fired. Collect from `engine.bus` instead.