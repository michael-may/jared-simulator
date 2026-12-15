# T22 — prototype housekeeping (bundles, scaffolding, dead content)

**Status:** todo · **Depends on:** — · **Found:** repeatedly, and repeatedly ignored because
there was nowhere to put it

Everything in this ticket is **owed, not designed**. It is one ticket so that it stays one
"later", instead of three half-remembered warnings in three tickets.

## 1. Bundle budgets are over, loudly

`npx ng build` prints two warnings and nobody reads them any more:

- **initial bundle 5.65 MB vs a 3.00 MB budget** (Three.js + Rapier, both inlined).
  `prototype/angular.json` was _raised_ once to accommodate Three.js, which made the budget a
  record of a decision rather than a guard. It now fails silently in the sense that everyone
  has agreed to ignore it — which is worse than not having it.
- **`trading.component.scss` 15.13 kB vs 12 kB.** The DOS view's styles live in the _modern_
  trading component's stylesheet, so the modern view pays for terminal CSS it never renders.
  That split is itself the interesting part: the modern view is the future **smartphone**
  client (T13), so its stylesheet should end up sized for a phone, not a desktop dashboard.

**Done looks like:** either budgets that match reality and are _checked_ (a CI step, or at
least a `smoke-build` assertion), or budgets deleted with the reason written down. A budget
everyone ignores is a lie in `angular.json`.

## 2. The `DOS view` toggle should go

T13 shipped the terminal as the **baseline**: `?dos=1` is the default view and the modern UI
is reached with `?modern=1`. The "DOS view" checkbox in the top bar is scaffolding from the
days when the terminal was the experiment.

- Retire it, or make it honest about what it is (a dev flag, labelled as one).
- While in there: `/` has **no topbar at all** today, so most of the debug menu is unreachable
  without knowing the query-string route. AGENTS.md still tells a future session to use the
  top bar's 🛠 menu; that is now wrong for the default view. **Fix the doc or restore a route
  to the menu** — the debug screen's discoverability is a real trap (`` ` `` opens it).

## 3. Dead content: the slot price curve

T12 originally specced slots that **cost money** (`slotCosts: [100, 400, 900, 1800, 3200, 5500]`).
T14 replaced that with savings **thresholds** (`slotThresholds: [-2000, 0]`), so:

- `prototype/src/assets/game/investables.json`'s `slotCosts` is unread — **delete it**.
- `GameEngine`'s `buySlot` refusal text about slot prices is unreachable via that data.
  Either delete the refusal or make it name the ladder.
- **T12's ticket still asserts the old design is "confirmed"** in its Not-done section. That
  was corrected in place rather than left to contradict T14 — keep it that way; a stale spec
  inside a closed ticket is how the next session invents the mechanic again.

## 4. Suite hygiene worth one pass

Not a rewrite — the suites are the most durable thing here. But:

- Several pre-existing suites were re-aimed rather than fixed when the product moved
  (see `eeb1126` for the pattern: a fixture that typed coordinates now derives them from
  `WarehouseRenderer`). Sweep for the rest.
- `smoke-t13` is 134 assertions and takes most of the wall-clock time; if it ever gets slow
  enough that people skip it, split it by screen the way `smoke-help` did.

## Why one ticket

Three of these four are "we know, we just haven't paid". Split across tickets they read as
backlog trivia; together they are the price of the prototype being disposable, and the reason
AGENTS.md says re-implement from the specs rather than carrying debt forward.
