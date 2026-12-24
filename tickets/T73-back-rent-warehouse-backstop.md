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

## 4. The card does NOT follow the early route — tried, and reversed (2026-12-28)

The second-job card was keyed on `firstRegularClose` alone, so a player who cleared the rent at noon
got an open warehouse and only a toast. Raising the card on that route was built and tested: the
gate went to `if (!closed && !warehouseUnlocked)`, and it worked — the card came up at 12:00 with
`firstRegularClose` still false.

**Reversed the same day.** The card lands on top of the debt-repaid toast, so the one announcement
that explains what just happened is the one the player never reads. Trading a clear sentence for a
card that covers it is a bad trade, and the early route did not need the card anyway:

- **The toast is the announcement.** "Back rent cleared — the landlord will start collecting in
  earnest now. The warehouse is open…"
- **`ESC` is the affordance, and it already worked.** `canLeaveTerminal()` reads
  `warehouseUnlocked`, so the key starts working and the footer starts offering `ESC EXIT` at the
  same instant the rent is paid. Verified: ESC after repayment lands in `phase: 'warehouse'`.

So the gate is back to `if (!closed)`, and `syncCloseNote()` now carries a ⚠ ruling comment saying
so, because the early route is a real gap that someone will notice and try to close again.

What survives of the attempt: the card body rewrite ("You've been working hard.") stands on its own
merits, and the title problem below **disappears with the revert** — on route 1 the day genuinely is
done, so `TRADING DAY DONE` is accurate again.

## Still open

- **The trigger is still `firstRegularClose` in the normal case**, so a player who reaches 16:00
  gets the warehouse with the original toast, and one who clears the debt early gets a
  warehouse-flavoured rent toast. Two announcements for one event is fine; two for the same
  announcement is not, and the ternary is what keeps it that way. If a third route appears, it
  should go through `unlock()` too rather than writing the field.
## 5. RULING — ESC on this card is a hint, not a refusal (2026-12-28)

I flagged the rewritten body ("Maybe you should ESC for a bit") against `onKey`, which routes
`trading-day-done` to `clockIn()` before the Enter/Escape test, and called it a contradiction.

**User ruling: it is fine as written.** ESC is a hint to press the key; pressing it dismisses the
card and brings the player to the warehouse, **where the cot offers `SLEEP UNTIL`**. Rest is a
destination the card points at, not something the card declines to give.

What survives of my objection, stated precisely so it is not re-litigated: the handler's comment
"the card offers no staying" is **still true** — what the card offers is no staying *at the desk*.
ESC still clocks in; nothing about the key changes. The wrong part was my reading of the body as
promising rest in place. The DOS footer's `ESC EXIT` is consistent with this too, since ESC does
exit — the terminal.

⚠ So do not "fix" the body to match the handler, or the handler to match the body. The pair works.