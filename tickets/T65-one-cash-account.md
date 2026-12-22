# T65 — Collapse BROKERAGE + BUSINESS into one CASH account

**Status:** ✅ done (raised and closed 2026-12-29) · **Area:** engine (accounts), DOS finance screen, DESIGN §4.1

Three spendable-looking accounts became two: **CASH** (everything the player can spend) and
**SAVINGS** (one-way, the score and the progression ladder). The `transfer` command is gone.

## Why

The split came from DESIGN §4.1: gun money and trading money were different kinds of money, and
the buckets kept them pure. It never became a mechanic, and it charged rent on the core loop.

1. **The constraint it bought did not exist.** Transfers were free and instant. The one place the
   split did real work was `equity()` excluding business, so gun proceeds did not raise the 2×
   margin cap — defeatable with one keystroke. That is a delay, not a rule.
2. **It taxed every payment.** `liquid` already summed both accounts everywhere the *check*
   happened (bill affordability, game over, the finance gate), so the split was invisible to the
   check and visible to the *draw*: `payBill` took a named `from` and refused on that account
   alone. Once the back rent was banked and brokerage hit $0, **every rent payment required
   switching accounts first** — with `liquid` having just said the player could plainly afford it.
3. **Every future consumer was explicitly undesigned.** The automation ladder (§4.4.1), cleaning
   supplies (§4.x:705), rodent control (§4.2:445) and the ATF audit debt (§4.8:1060) all carry
   notes about *which account pays*, and none had been answered. Collapsing removes a question
   that would otherwise be answered four more times, badly.

**What is lost, stated plainly:** the fantasy that gun money and trading money are different
kinds of money. If the bucket flavour ever comes back it should arrive as something that *does*
work — a cost, a tax, a deadline — not as an account switch.

**Open consequence, deliberately not specced:** with one pile, the two halves of the game now
compete for the same balance. Whether that needs a nudge is **TBD**. Do not invent one here.

## What changed

**Types (`engine/types.ts`)**
- `AccountId` deleted. `AccountName = 'cash' | 'savings'`.
- `transfer` command removed. `cashOut` lost its `from`. `payBill` lost its `from`.
- `debugAddFunds` narrowed to `account: 'cash'` — adding to SAVINGS would hand out unearned
  ladder progress and does not go through `creditSavings()`.

**Engine (`GameEngine.ts`)**
- `accounts: { cash: 0, savings: -STARTING_DEBT }`.
- `liquid` is `accounts.cash`. "Broke" is `cash <= 0` with no positions.
- Auction settlement, close bonus, buy/sell, the seed grant and the pending-bill row all write
  `cash`. `collectBill` and `payBill` draw from `cash` with no overflow branch.
- `isAccount()` **deleted** — it guarded a `from`/`to` string, and there is no name to guard now.
  The lesson it encoded (a runtime membership check is the price of a name arriving as a string)
  is recorded in ARCHITECTURE §3.4.
- **`equity()` now includes gun proceeds.** This is the one behavioural change and it is a
  consequence, not a bug — documented at DESIGN §4.5's margin bullet as the line to revisit if
  leverage ever lets a gun run out-leverage a trading run.

**Preserved invariants** (these were load-bearing and are untouched):
- `cashOut` is still the **only** write path to savings.
- `wasInDebt` is still captured **before** the debit, and still chooses between a `'bill'` row
  ("Back rent paid") and a `'transfer'` row ("Cash out → savings"). Verified live: banking the
  back rent writes `bill -2000 Back rent paid`.
- Savings writes remain monotonic. Nothing moves money back out, and no bill can be paid from it.

**Save migration (`SaveSystem.migrate`)** — unlike the multiplier unit change, an unmigrated
account record is not merely a wrong number: `cash` reads `undefined` and every expression
touching it is NaN, so the screen blanks. `cash = brokerage + business` is the honest
destination. Savings is untouched, so a returning player keeps their hole.

**Views**
- Finance account strip: `CASH │ MARGIN? │ SAVINGS`. The `>` source marker is gone — there is
  nothing left to pick, and a marker on the only account would advertise a control the screen
  does not have. **LEFT/RIGHT is no longer handled** in the finance screen rather than handled
  and ignored.
- Bottom box retitled `PAY / TRANSFER` → **`PAY / CASH OUT`** (`FinSec`'s `'transfer'` variant
  became `'pay'`, named for the work rather than the history). Destinations: a staged payable,
  then SAVINGS.
- `finance-accounts` card rewritten — it used to teach BROKERAGE / SAVINGS / EQUITY and the last
  line said "Moving money between accounts happens here", which is now false.
- Help: the three finance rows lost their `xferRoutes` gate. It could only ever be true now, and
  a condition that never falls is a row that is always right by accident.
- `mail.json`'s auction letter no longer says "deposited to the business account".
- Debug panel: one `+$1,000 cash` button instead of two.

**Tests** — premises updated, assertions NOT relaxed:
- `test-bills.ts` §6 tested a DRAW ORDER that no longer exists. Replaced with the two questions
  that replace it: money leaves exactly once, and a short CASH **refuses rather than dipping into
  savings**. Added §6b for the refusal. 63 → **66 passed**.
- `test-partial.ts` had `accounts.cash = cash; accounts.cash = 0;` — the old
  `brokerage = cash; business = 0` pair collapsed onto one key, silently zeroing the fixture.
  **27/27.**
- `test-rules.ts` summed the balance twice (`brokerage + business`) in its netWorth expectation.
  The second netWorth check now reads `equity() + savings`, which is the real gap between the
  two figures and fails if they ever start counting the same thing. **250/251** — the 1 is the
  pre-existing stage-grid bug, unrelated.
- `test-positions.ts` **44/44**.

## Verified in the shipped view (real keys, not dispatched commands)

Walked the honest arc — boot → name → back rent → Uncle Ray → `claimSeed` → list → bills — then
F4 into FINANCE:

- Account strip reads `CASH $6,000.00 │ SAVINGS -$2,000.00`.
- `PAY / CASH OUT` lists only `SAVINGS` until a payable is staged; key row is
  `UP/DN TO  ,/. AMOUNT  ENTER SEND  TAB SECTION` — no LEFT/RIGHT.
- ENTER on SAVINGS at FULL refuses in words: `SET AN AMOUNT WITH , / .`
- Staged a bill and paid a **partial**: `PAID $50.00 OF $250.00 — Rent & utilities.`,
  cash 6000 → 5950.
- Staged the back rent and paid it in full: `BACK RENT CLEARED — $2000.00 BANKED.`,
  cash → 4000, savings → 0, **slot 2 opened**, ledger row `bill -2000 Back rent paid`.
- The rewritten `finance-accounts` card fits inside the box.

## Two strings the collapse left behind, found while checking the above

Both are the same failure: a prompt describing a choice the screen no longer offers.

1. **`BACK RENT STAGED — CHOOSE AN ACCOUNT, THEN ENTER TO BANK IT.`** and its bill twin
   `… STAGED — CHOOSE A SOURCE, THEN ENTER TO PAY.` Staging used to be half of a two-step choice —
   *which* payable and *which* account. The account half went with the split, so both prompts sent
   the player looking for a key that does nothing. Now `… STAGED — ENTER TO BANK IT.` /
   `… STAGED — ENTER TO PAY.`
2. **The `ENTER` verb disagreed with the row it labelled.** The key row said `ENTER PAY` on the
   back-rent row while the message row said "ENTER TO BANK IT". A prompt naming a different action
   than the one it just described reads as two controls. The verb is now per-row: `ENTER BANK` on
   the debt, `ENTER PAY` on a bill, `ENTER SEND` on an account. Both branches measured.

## The debt-goal card said a figure it could not know

`desk-debt-goal` hardcoded **"You have $2,000 in liquid cash. That is the back rent."** The trigger
is `liquid >= STARTING_DEBT`, so it fired on a player who arrived with a trading profit — the card
told them a balance they did not have, and named $2,000 as the amount to bank even when only part
of the debt stood.

Fixed with tokens, which needed plumbing that did not exist:

- **`state.modal` carries an id and nothing else**, so a rule-raised card reaches `fillModal` with
  an empty value map — and `fillModal` **throws** on a token with no value. A rule-raised card
  therefore could not carry a token at all. New `noteValues(note)` derives them at draw time,
  keyed on the note so one card cannot inherit another's figures, merged *under* `introValues` so
  a card whose numbers were chosen deliberately keeps them.
- **`moneyPlain()`** — `$2,000`, no cents, for card prose. The cents are the difference between a
  line that fits 54 columns and one that wraps under a six-figure balance. Screens that report a
  BALANCE keep `money()`; a rounded balance disagrees with the ledger, and that is worse than a
  long word.

Measured across four balances ($2,000, $12,480, $99,999,999, and a partially-paid debt):
**14 lines / cardH 18, zero lines over the measure, no wrap in any case.** Verified live at
$13,480 against the status bar's `CASH $13480.00`.

**Not changed, and worth knowing:** the trigger and the `financeOpen` gate both test
`liquid >= STARTING_DEBT` — a constant — while the debt itself is a variable (`debtOutstanding`).
So the card can fire when only part of the debt stands. The card is now *honest* about that; the
threshold is still the constant. Changing it is a mechanic, not a fix.
