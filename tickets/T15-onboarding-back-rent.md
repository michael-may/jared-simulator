# T15 — Onboarding: the back rent

**Status:** ready to build · **Depends on:** T10 (rules/email), T13 (DOS view) · **Spec:** DESIGN.md §4.9, §4.7, §4.5

## The idea

The game stops opening with a grant and starts opening with a **debt**. Jared is $2,000 behind on
rent; the first act is banking that away. This makes Uncle Ray's $1,000 a **bailout** instead of
free money, and it deletes the seed/unlock collision in DESIGN.md §4.7 rather than patching it:
banking the seed leaves you at −$1,000, so nothing unlocks.

Already landed in this ticket's first pass:

- `STARTING_DEBT = 2_000` — savings initialises negative (`freshState`).
- **The rent schedule is disarmed while savings is negative** (`syncBillGate()`), armed on the
  crossing. The landlord's "grace" is mechanical, not just prose.
- `deferBill` refuses a held bill, and `canDeferBill()` reports false so the control greys out.
  (Before this, pressing D during grace charged the 3% fee for a deferral that never happened.)
- `billOnHold` / `debtOutstanding` engine accessors, so the UI can be honest instead of printing
  `billDueInMs() === Infinity` — which rendered as **"DUE IN InfinityD"**.
- Signed money everywhere: `-$2,000.00`, never `$-2,000.00`. New `MoneyPipe` + matching logic in
  both DOS `money()` helpers. Negative balances render red in the finance panel.
- Holsters pay nothing now (the $500 pickup is gone); the toast says so rather than pretending.

## What's left

1. **The landlord letter.** Replaces the throwaway `Landlord Larry / Rent, as always` line in
   `seedInbox()`. It has to carry three things: you're behind, he's giving grace, and **the locked
   rooms stay closed until the back rent is made up**. Written as content in `rules.json` (the
   trigger system), not hardcoded — that's what T10 is for.
2. **Sequencing.** Ray's letter should arrive _after_ the landlord's, and the trading/finance tabs
   revealed after that. Today both emails are seeded at `newGame`. Decide: both in the inbox at
   boot, or staggered? (`unlock('desk')` already raises `flagSet`, so a rule can hang the reveal
   off the seed claim without new plumbing.)
3. **Start on the inbox.** The run should boot into mail, not into the trading desk.
4. **The crossing beat.** Savings reaching zero is the game's first real win condition and nothing
   marks it. A toast exists; decide whether it deserves more (an email from Larry, a state change).
5. **Threshold numbers** — shared with T14. The first room unlock must be reachable from
   **Loading Dock deliveries alone**, because holsters are no longer income (they used to be the
   cheap gun source and were themselves gated behind Storage).

## Done when

- [ ] A new run boots into the inbox with the landlord letter at the top
- [ ] The letter states the back rent, the grace, and that locked rooms stay closed
- [ ] Ray's letter arrives after it; claiming it does **not** unlock anything
- [ ] Trading + finance tabs are hidden until the desk unlock fires
- [ ] No rent fires while savings is negative; the finance panel says `BACK RENT … OWED`
- [ ] Crossing zero arms the schedule and the game says so
- [ ] `deferBill` during grace is refused and the control is visibly unavailable
- [ ] No readout anywhere renders `$-` or `Infinity`
- [ ] `npx ng build` clean; `test-rules`, `smoke-ledger`, `smoke-t10`, `smoke-t12`, `smoke-t13`,
      `smoke-doors` green

## Notes

- **Two different negatives — don't conflate them.** _Broke_ = business and brokerage empty → the
  warehouse kick (§4.5), an operational state. _In debt_ = savings negative → the back rent, a
  progression state. A player can be deeply in debt and operationally fine.
- The debt goes in **savings** because business/brokerage are the only accounts read by the
  broke-kick, the bill split, and the unpayable-bill check, and all three misbehave on a negative.
  Savings is read in four places and none care about sign. Don't move the debt.
- Delirium is **designed but unbuilt** (DESIGN.md §4.8, including the settled "delirium is the ONLY
  sleep currency" consolidation). Holster-as-delirium-relief is deferred until the happy path
  works; that's why they currently pay nothing.
