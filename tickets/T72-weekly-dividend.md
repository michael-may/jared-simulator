# T72 — MOD pays a weekly dividend

**Status: ✅ done (prototype).**

**The ask**, in the user's words:

> let's add a sensible (weekly) dividend to MOD, so it stays "slow and steady" and useful in late game

> remember to exclude the dividend calculation if in short

---

## 1. The mechanic

`investables.json` gains `dividendYield` — a fraction of the position's **market value** per week.
MOD carries `0.01`. Every other entry is absent and pays nothing; the loader carries the field
through and validates it like price and volatility, and **warns** (does not refuse) above 5%/week,
which is ≈365%/yr and not a dividend.

Paid on the market's **last trading day** of the week at `SETTLEMENT_HOUR`, into **cash**, as one
`earnings` ledger row naming the symbols plus one toast.

## 2. Why the dividend exists — measured, not guessed

Five-session buy-and-hold medians, 400 runs, through the real walk:

| | MOD | JRC | GUN | AMMO | MEME |
|---|---|---|---|---|---|
| price return | **+16.1%** | +35.6% | +47.7% | +74.4% | **+112.6%** |

MOD was already the safest. But its entire case was a **walk**, and a walk can still be erased — a
shock takes MEME down harder and MOD's smaller variance only means it survives more often, not that
it cannot lose. That is why "slow and steady" read as a description rather than a strategy.

A dividend is paid on **shares held** and sits outside the walk. It is the one return in this game
that cannot be shocked away. **That is the mechanic; the 1% is tuning.**

1% was picked against that ladder rather than against the real world: a genuine 3%/yr yield is
about 0.06%/week at this time compression and would never be noticed. It is flagged PROTOTYPE
TUNING in content and in DESIGN.md.

## 3. ⚠ "Weekly" means the market's LAST trading day — not Friday

`isLastTradingDayOfWeek(d)` in `MarketCalendar.ts`: a business day whose next day is not one.

A Friday-only gate is the obvious implementation and it is wrong here — on a holiday Friday it
loses the **entire week's** payment and tells the player nothing, because nothing happens and no
error is raised. July 4 2026 falls on a Saturday, so the observance moves to Friday July 3 and that
week ends **Thursday July 2**. Deriving the week's end from the same `isBusinessDay` the rest of
the calendar uses means a holiday moves the payment the way it moves everything else.

⚠ It reads the **date**, not `getDay() === 5`. That would be the bug this function exists to
prevent.

## 4. ⚠ SHORTS ARE EXCLUDED — and not charged

The user's second message, and the exclusion is the **first line of the loop** (`if (p.qty <= 0)
continue`) rather than a consequence of the arithmetic.

A short neither receives a dividend **nor owes one**. Charging a short for a dividend it never
received is the more realistic reading and was rejected as a second mechanic that is invisible on
the position row — it would make shorting the safest asset lose money for a reason the desk never
mentions. If it becomes a design it is its own ticket, not a line in `payDividends`.

## 4a. Where the player SEES it (2026-12-27, follow-up)

- **The MOD panel says so.** The chart's instrument-stat block gains a `DIV 1.0% OF VALUE / WK`
  row at y17, directly under `VOL`, with `LONGS ONLY` right-aligned. Row 17 was blank. It sits
  beside `VOL` because those two are what say what an instrument is — one is what it can cost you,
  the other is what it pays for holding it — and the yield is the half outside the walk.
  **Drawn only for payers:** a `DIV 0.0%` on the other four is a row that explains nothing, and
  the absence of the row is itself the information. The rate is the AUTHORED fraction, not a
  computed payout, so it is a fact about the instrument rather than a claim about a week that may
  not have happened yet.
- **The ledger already had it, and this is worth stating because it looks like a gap.** The
  payment writes one `earnings` row (`Dividend — MOD`) through `tx()`, and `earnings` is a P&L
  kind (`isPnl`, `NOT_PNL = ['transfer']`), so it renders on the FINANCE ledger with the sign and
  the date like any other. Nothing to add.

⚠ **The panel row is an interpretation of "the overlay for MOD".** The word `overlay` is already
taken in this codebase by `StatusRow.overlay` (the LIQ `LIQUIDATED` word) and by the help overlay;
neither is a MOD surface. The chart panel is where MOD is presented, so that is where it went —
moving it is a one-line change if that is not the surface meant.

## 5. Two smaller rulings

- **Into cash, never savings.** Savings is the progression currency and the ladder is derived from
  it (`ladder.ts`); a dividend that moved savings would unlock slots and rooms on a schedule the
  player did not earn, on a week they did not choose.
- **No inbox letter.** A weekly mail is ~52 entries a year for the largest recurring sum in the
  game. The toast plus the ledger row is the record. Revisit if players report missing it.

## 6. Old saves

`lastDividendDay` defaults to `''` on load, so a save from before dividends existed is **paid at
its next week's close** rather than being charged a week it already lived through.

---

## Verification

`test-dividend.ts` — **37 assertions, 0 failed** — plus every existing suite still green
(`test-rules` 268, `test-positions` 44, `test-t69` 160, `test-t68` 40, `test-bills` 76,
`test-partial` 27, `test-delirium` 60), `tsc -p tsconfig.app.json` and `ng build` clean.

The probe drives the real engine through the real calendar rather than calling `payDividends`,
because both bugs worth catching are in the **cadence**, not the arithmetic:

- the holiday week pays, on Thursday, and the observed Friday is not a payment day;
- a full week pays **exactly once** — not per day, not twice;
- the payment is exactly `qty × price × yield`, to the cent;
- MOD is the only payer in the catalog.

### ⚠ Three fixture bugs, and the first two are the same bug twice

1. **`timeScale = 0` froze the clock**, so no week ever crossed `SETTLEMENT_HOUR`. Every payment
   assertion read 0 — and the **short ones read as PASS**, because a short that is never paid looks
   exactly like a short that was correctly excluded.
2. **`deskLive`.** `tick()` returns at `if (!this.deskLive) return`, and a fixture that writes
   `slots[0]` without `deskOpen = true` runs a clock that never ticks. Same symptom, same false
   green.
3. **The first BUY raises `desk-debt-goal`, and a modal HOLDS THE CLOCK.** `tick()` returns above
   `elapsedMs += dt`, so the walk stopped at elapsedMs 1000 and read as "dividends do not fire".
   `walkMinutes()` retires the card each beat, which is the honest move when the cadence is under
   test — a suite testing the pause wants the opposite.

**(1) and (2) are why section 3 carries a positive control.** The long half of that section pays in
the *same* fixture at the *same* hour; without it the four short assertions grade nothing. This is
the AGENTS.md negative-control rule in its sharpest form — a negative assertion about money is
green whenever the money never moves at all.

One assertion was also **wrong in a way that passed**: section 5 first walked from Mon Jul 6 and
asserted Thursday Jul 9, an ordinary week with no holiday in it. It went green under the buggy
behaviour too. The week that contains the observed holiday is Jun 29–Jul 5.

## Still open

- **Nothing says a dividend is COMING.** The panel now states the rate, but there is no ex-date, no
  countdown and no position-row marker — you find out from the toast on the week's last evening.
  Same family as the open §4.1 gap about short-selling and margin having no standing readout.
- **The yield is unplaytested** and 1% is an argument from the measured ladder, not from a run.
- **A dividend on a position bought and sold inside the week** still pays in full — there is no
  ex-date or holding-period rule. Fine at a weekly cadence; would matter if the rate went up.