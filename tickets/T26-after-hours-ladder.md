# T26 — After-hours trading is gated on the ladder (buys only)

**Status:** ✅ done · **Depends on:** T23 (levels), T24 (the banner it renders in) · **Settled:** 2026-12-14

## What changed

After-hours used to be a *sizing* rule: any order over `AFTER_HOURS_MAX_NOTIONAL` ($1,000) was
refused, and the session was otherwise open. It is now gated twice over, in this order:

1. **May you trade out of hours at all?** `GameEngine.afterHours` — a rung on the same
   one-way savings ladder as the slots and short selling. Below it, buys are refused:
   *"Broker declines — after-hours trading unlocks once your savings are clear"* (or
   *"…unlocks at $X in savings"* when the rung is above zero).
2. **How much?** Past the rung, the $1,000 cap still binds, buys only.

The gate sits **in front of** the cap, not instead of it. Folding them into one check would leave
`AFTER_HOURS_MAX_NOTIONAL` dead for everyone who passed the gate — so both are asserted
separately (`test-rules.ts` §11).

### Sells are never gated — this is the load-bearing half

Selling to reduce risk stays allowed in every session, rung or no rung. Blocking it would disable
the panic-sell exactly when panic strikes, which is the rule the original cap was built on
(DESIGN.md §4.1 and the Decisions Log row that called it Confirmed). It is also the same principle
short de-risking follows. **Do not "simplify" this into a blanket session block** — the asymmetry
is the design, and `test-rules.ts` §11 asserts it by name.

## What the player sees

Three states, **two colors**. The bar stays **blue** through after-hours: the market is open and
prices are moving, this is a permission the player has not earned, not an emergency. Red is
reserved for "the market is shut" (T24). The words carry the difference — which is why three states
did not need three colors:

| Session | Bar | Desk centre segment | Footer |
| --- | --- | --- | --- |
| regular | blue | `BUY n SYM $cost` | `B BUY  S SELL` |
| after-hours, locked | blue | `AFTER HOURS  BUYS UNLOCK WITH SAVINGS` | `S SELL` only |
| after-hours, unlocked | blue | `AFTER HOURS  ORDERS CAPPED AT $1,000` | `B BUY  S SELL` |
| closed | **red** | `MARKET CLOSED  ORDERS REFUSED` | neither |

The footer follows the same rule as everywhere else in the terminal: a key the engine refuses comes
out of the hint line rather than sitting there advertising an order that cannot be sent. Locked
after-hours drops `B BUY` and **keeps** `S SELL`, because only the buy is refused.

## Threshold

`afterHoursThreshold` in `progression.json`, **⚠ PROVISIONAL — not playtested**, and set to the same
rung as `shortSellThreshold` (0, i.e. clear the back rent). Kept as a **separate key** so the two
numbers can diverge after playtest even though they ride the same ladder today. Derived on read,
never stored — the same promise `shortSell` and the room locks make, so no save can carry a stale
lock and moving the number in content cannot lock a player out of their own save.

> **⚠ The two diverged on 2026-12-23:** `shortSellThreshold` moved to `500` (LEVEL 2) and this one
> was left at `0` (LEVEL 1). That is the separate key earning its keep, not an oversight. Whether
> after-hours should follow short selling up a rung is **not decided**.

## ⚠ The cost of a hard block, recorded before it is regretted

Blocking after-hours cuts the tradeable window from **16 h to 6.5 h of the game day** — 41% of what
is open today, 27% of the day outright. At 60× that is ~6.5 real minutes per 24-minute day where the
desk refuses orders.

That may be the point: you cannot trade while you are at the warehouse, which is good synergy with
the two-jobs loop. But if it plays as **dead time rather than tension**, the cheaper lever is a
*smaller cap* (or fewer tradable assets out of hours), not the block — see DESIGN.md §4.1's open
question on after-hours flavor. Do not reach for the block again if playtest says the window feels
empty; the cap already exists and is one number.

## How we know it's done

- `test-rules.ts` §11 — **18 checks**, the first session coverage in the repo (§10 pins the
  market's *cadence*; nothing pinned its *rules*). The hour is aimed at through
  `MarketCalendar`, never hardcoded, and the rung is read from `progression.json`. Covers: in-hours
  buys unaffected by the ladder; locked buy refused with a ladder-shaped message; **locked sell
  still allowed**; unlocked small buy allowed; cap still binding past the rung with a *different*
  message; the gate derived on read; closed refusing everyone regardless of rung.
- `smoke-t13.mjs` — renders all four rows of the table above in the real terminal. Both after-hours
  states are painted by moving savings for the duration and restoring it, because by that point in
  the run the debug panel has usually pushed savings past the rung and a single unconditional check
  would only ever exercise the unlocked half.
- **Timezone trap, worth remembering:** `MarketCalendar` reads `getHours()`, i.e. the machine's
  local time. A test that aims the clock with `setUTCHours` lands in a different hour and every
  assertion silently tests a different session than the one it names — which is exactly how §11
  first failed, with 9 red rows that all read like engine bugs.

## Follow-through (not built, not claimed)

- **The automation tier must inherit this gate.** DESIGN.md says bot orders "must respect the
  after-hours cap"; a bot that trades through the ladder gate is an exploit of the same shape. No
  bot exists in the prototype yet, so nothing is broken — but whoever builds that tier owes this.
- The **modern view** (`?modern=1`) prints the session already but knows nothing about the gate; it
  will offer a BUY the engine refuses out of hours. DOS is the baseline presentation, so this is
  deliberately left, not missed.
- Whether the **help screen** should document the rung (it documents facts the screens condition
  on) is open — help is not touched by this ticket.