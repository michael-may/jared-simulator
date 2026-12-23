# T73 — Clearing the back rent opens the warehouse if it hasn't

**Status: ✅ done (prototype).** User request, 2026-12-27:

> Make sure clearing back rent unlocks the warehouse if it has not been.

---

## 1. What was true, and why the hole is reachable

The warehouse's normal unlock is the rule `onboarding-warehouse-open` (`rules.json`), which fires on
the `firstRegularClose` trigger — the 16:00 close of day one. In a **played** run that always lands
first: the $2,000 the rent needs cannot be raised inside the opening hours, so by the time the debt
is clear the warehouse has been open for a while.

**So this is a backstop, not the primary path — and a backstop with three ways in:**

- a debug grant plus `cashOut` clears the rent at **noon on day one**, before any close exists.
  This is what the fixture does, and it is the same sequence several `/tmp` probes use.
- a save can be loaded past a close that never fired — a `firstRegularClose` that was missed, a
  hand-edited save, a build from before that rule existed.
- any future rule that pays the rent from a letter takes the same route through `creditSavings`.

In each, the player clears the one milestone the game announces out loud and is left with the
second job still shut, with no way to reach it and nothing explaining why.

## 2. The fix

One place, in `creditSavings` — the single function every savings-moving path goes through, and the
one that already owns the crossing test (`wasInDebt && savings >= 0`):

```ts
this.toast(
  s.warehouseUnlocked
    ? BACK_RENT_CLEARED
    : `${BACK_RENT_CLEARED} The warehouse is open — that work keeps no market hours.`,
);
if (!s.warehouseUnlocked) this.unlock('warehouse');
```

Three things about that shape, all of them forced:

- **`unlock()`, not `state.warehouseUnlocked = true`.** `unpayableBill` and `debugUnlockWarehouse`
  write the field directly, which is right for a phase change and wrong here: `unlock()` is
  idempotent and fires the `flagSet: warehouseUnlocked` **trigger**, so content can hang off this
  opening and not only off `firstRegularClose`.
- **⚠ It is one toast, and that is why the announcement is a ternary.** `toast()` holds a single
  message, so a warehouse notice fired beside `BACK_RENT_CLEARED` is overwritten within the same
  call — dead text that reads like a working announcement. This is the same reasoning that makes
  `debugLevel` toast its rung *before* crediting: whichever consequence is more surprising gets the
  screen. Here the rent is the milestone and the warehouse is a consequence of clearing it, so it
  rides the same line. **The already-open case must not claim an opening it did not do**, which is
  the other half of the ternary.
- **The read happens BEFORE `unlock()`**, because `unlock()` answers "was it shut?" by opening it.

⚠ **`unlock()` does not write `state.flags['warehouseUnlocked']`** — only `setFlag()` does, and
using that here would fire the trigger twice. The two names are a known trap with a long note in
`rampDelirium` about *reading* the flag instead of the field. Nothing in this fix reads either.

## 3. Verification

`test-dividend.ts` §7 — six assertions, both directions:

- a shut warehouse is opened, and the rent toast says so;
- an **already-open** warehouse is left alone and its toast does **not** claim an opening.

The second is the half that stops the backstop from becoming a second announcement. Asserting on
`state.flags['warehouseUnlocked']` was tried and removed: it is not a real invariant (see above),
and a test that depends on it depends on the wrong half of the pair.

## Still open

- **The trigger is still `firstRegularClose` in the normal case**, so a player who reaches 16:00
  gets the warehouse with the original toast, and one who clears the debt early gets a
  warehouse-flavoured rent toast. Two announcements for one event is fine; two for the same
  announcement is not, and the ternary is what keeps it that way. If a third route appears, it
  should go through `unlock()` too rather than writing the field.