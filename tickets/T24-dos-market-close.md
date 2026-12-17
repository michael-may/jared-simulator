# T24 — The DOS view never says the market is closed

**Status:** ✅ done · **Depends on:** T13 (DOS terminal view) · **Found:** chart/clock review, 2026-08-14

> **Landed 2026-12-14 — display only, as scoped.** The desk banner goes red and says
> `MARKET CLOSED  ORDERS REFUSED`; the order quote and the `B BUY`/`S SELL` hints come out of the
> footer rather than advertising orders the engine refuses. Red is **desk-only**, and after-hours
> keeps the blue bar. Of the four open questions below, 1, 3 and 4 are settled here; **question 2
> (what after-hours means to the player) was answered by a design decision that shipped separately
> as [T26](T26-after-hours-ladder.md)** — after-hours is now ladder-gated, so it needed a signal of
> its own, and T26 owns it. Read that ticket for the three-state table.
>
> One correction to the record: the Decisions Log row for the after-hours cap called it
> "Confirmed (headless-tested)". It was not — `test-rules.ts` had **no** session coverage at all
> until T26 added §11. A log row asserting a test exists is a hypothesis like any other.

## What changes

The engine already knows the market is closed and already refuses orders — the **DOS view just
never tells the player**. Two parts:

1. **Show the session on the desk.** `GameEngine.session()` returns `'regular' | 'after-hours' |
   'closed'` (from `MarketCalendar.marketSession(inGameNow())`). The modern view prints it
   (`TradingComponent.session()`); the DOS view prints **nothing** — grep `session` in
   `trading-dos.component.ts` and there is no hit. So in the baseline presentation, the desk shows a
   price and a BUY/SELL prompt, the player trades into a wall, and the only feedback is a refusal
   toast after the fact.
2. **Turn the bottom banner red when the market is closed.** `drawStatusBar()` (row 22) is painted
   `t.bar(22, C.blue, C.white)` unconditionally. The banner is the one persistent strip on every DOS
   screen, so it is the natural place for a state the player must not miss.

## What is already built (do not re-decide)

- **Enforcement is done and correct.** Both `buy` and `sell` check `session()` and refuse with
  *"Market is closed — trading resumes 9:30 AM on the next business day."* After-hours is a
  separate, softer state: `AFTER_HOURS_MAX_NOTIONAL` caps new risk (buys), while selling to reduce
  risk stays allowed. This ticket adds **display only** — no new gating.
- **Prices freeze when closed.** The market tick runs `if (session() !== 'closed') updatePrices()`
  (`GameEngine.ts`, on the game-minute grid — see ARCHITECTURE.md §3.1). So a closed market is
  already visible as a flat tape; the banner just names it.
- The engine is the single source of truth for session state; the view must read
  `engine.session()`, not re-derive hours from the clock.

## What the ticket must decide (open — do NOT guess in code)

1. **Where the session string goes.** The top bar already carries `DAY n HH:MM xN`; the desk screen
   has a price line. Top bar (visible on every app, but tight) or the desk's own header (next to the
   price, where the trade decision is made)? Probably both would be redundant.
2. **Red for `closed` only, or three states?** `after-hours` is a real state with its own rule (the
   notional cap) and a player who trades into the cap deserves the same up-front signal. Options:
   blue = regular, yellow = after-hours, red = closed; or a binary blue/red and after-hours is
   learned by hitting the cap. Do not ship three colors without deciding what after-hours *means*
   to the player.
3. **Which screens change.** `drawStatusBar()` has per-app branches (help, mail, finance, desk). The
   help footer deliberately paints its own bar and must not inherit the app underneath — does the
   market state bleed into help, or stay out? Same question for the mail app, where the market is
   irrelevant.
4. **Does the red banner also block input, or only inform?** Recommendation: **inform only.** The
   refusal already exists in the engine and a disabled desk hides the price the player is waiting
   on. But this is a design call, not an implementation detail.

## How we'll know it's done

- The DOS desk shows the session state, and it is **wrong-proof**: a test drives the game clock to a
  closed hour (night/weekend) and asserts the banner text/color, and to a regular hour and asserts
  it is not. Read the session from the engine, don't hardcode hours in the test.
- `smoke-t13.mjs` gains an assertion that the banner differs between an open and a closed market —
  the DOS view's terminal grid makes this a text assertion, which is the cheap kind.
- No behavior change to trading: `test-rules.ts` stays green (the engine gate is untouched).
- If `after-hours` gets its own state (open question 2), DESIGN.md §4.1.1 gets a line and the
  Decisions Log gets a row.