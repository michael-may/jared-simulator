# T22 — prototype housekeeping (bundles, scaffolding, dead content)

**Status:** in progress — item 3 mostly done, item 2's real defect found, items 1 and 4 open ·
**Depends on:** — · **Found:** repeatedly, and repeatedly ignored because there was nowhere to
put it

> **Checked against the code on 2026-12-15, and this ticket was wrong in three places.** It was
> written from memory of the sessions rather than from the tree. The corrections are inline and
> marked; the verified facts are what's left. A housekeeping ticket that overstates the debt is
> worse than none, because the next reader stops trusting the numbers in it.

Everything here is **owed, not designed**. It is one ticket so that it stays one "later",
instead of three half-remembered warnings in three tickets.

## 1. Bundle budgets: two warnings nobody reads — OPEN

`npx ng build` (verified, 2026-12-15):

```
Initial total                                   5.65 MB  (1.51 MB transfer)
▲ bundle initial exceeded maximum budget. Budget 3.00 MB was not met by 2.65 MB
▲ src/app/trading/trading.component.scss exceeded maximum budget.
  Budget 12.00 kB was not met by 3.13 kB with a total of 15.13 kB.
```

**What this ticket got wrong:** it called these "over budget" without saying _which_ budget.
`angular.json` sets **warning** 3 MB / **error** 6 MB, and component styles **warning** 12 kB /
**error** 24 kB. So the bundle is 0.35 MB under its error line and the stylesheet is 8.9 kB under
theirs — **neither build fails**. The debt is not "the build is red", it's that a warning has
become wallpaper.

**What this ticket also got wrong:** it claimed "the DOS view's styles live in the _modern_
trading component's stylesheet, so the modern view pays for terminal CSS it never renders."
**False.** `trading.component.scss` contains essentially no terminal CSS (one incidental match);
its 15.13 kB is the modern dashboard's own — `.tabpage`, `.browser-row`, `.browser-cols`,
`.watchlist`, `.ticket`, `.slot`. The DOS styles are where they should be, in `dos/*.scss`.
The real observation is smaller and still worth keeping: the modern view is the future
**smartphone** client (T13), and 15 kB of desktop dashboard is the wrong shape for a phone.

**Done looks like:** budgets that match reality and are _checked_ — either tightened to something
that would actually catch a regression, or deleted with the reason written down. A warning
everyone has agreed to ignore is a lie in `angular.json`. Do not raise them again to make them
quiet; that is the move that caused this.

## 2. The `DOS view` toggle — real defect found, but not the one filed

Verified: the toggle still exists (`app.html`, the `DOS view` button in the topbar), and
`toggleDos()` persists the choice to `localStorage`. But it is **not** symmetric scaffolding:
the topbar renders only `@if (!dosView() && …)`, so the button appears **only in the modern
view** and swaps back to DOS. From the baseline there is no way to reach modern except
`?modern=1`. That asymmetry is arguably _correct_ — the modern UI is a future smartphone unlock,
not a player preference — so "retire the toggle" was the wrong prescription.

**The actual defect** is one file over. AGENTS.md told a future session to use "the top bar's 🛠
menu" for pacing tests, in the same document that already said the bare URL has no topbar. That
contradiction is fixed (double `` ` `` is the route in any view). Left open:

- [ ] Decide whether the debug menu should be reachable from the DOS view _by design_ — it is
      today via a double-backquote shortcut that no in-game screen advertises. Undocumented and
      undiscoverable is fine for a dev tool; **undocumented while the docs point somewhere else**
      was not. (Now fixed, so this is a "keep it that way" item.)
- [ ] When the smartphone unlock is built, this toggle and `?modern=1` should become the grant,
      not a dev flag.
- [ ] **Remove the `DOS view` toggle before shipping** (T13's tail, moved here so a ✅ status does
      not bury it). It is dev scaffolding, and T13's prose once described it as the route _into_ the
      modern view when it is in fact the route back out — a control that only exists in one view is
      easy to keep and easy to misdescribe.

## 3. Dead content: the slot price curve — MOSTLY DONE (this ticket's biggest error)

Filed as outstanding work; most of it had already landed in `e0a6cf0`:

- [x] `slotCosts` is **gone** from `investables.json` and from `src/` entirely (grep is empty).
- [x] `buySlot` refuses loudly — _"Desk slots unlock on their own as your savings grow."_ — with
      a comment giving the reason (a command that says "bought" while charging nothing is worse
      than no command). That is better than what this ticket asked for.
- [x] **T12's ticket no longer asserts the reversed design.** It said _"Slots cost money" is a
      confirmed decision_ — corrected in place on 2026-12-15, along with its `slotCosts`
      references and its status line. **This was the dangerous one**: a reversed design asserted
      as settled inside a ticket is how the next session invents the mechanic again.
- [ ] Still open, and it is a _different_ question than filed: what does the picker tell the
      player about an asset now that charts don't exist yet (no risk/return/volatility readout)?
      Carried by T12 and DESIGN.md §4.8.

## 4. Suite hygiene — OPEN, unverified

Not a rewrite; the suites are the most durable thing here.

- [ ] Sweep for fixtures that were **re-aimed** rather than fixed when the product moved. The
      pattern to look for is `eeb1126`: a suite that typed coordinates now derives them from
      `WarehouseRenderer` (`doorAt`, `deskAt`, `interactRange`). Anything still hardcoding a
      pose or a threshold is a candidate. **No count is claimed here** — the last sweep found
      six suites red at once and all six were fixtures, so the honest statement is "unknown",
      not "a few".
- [ ] `smoke-t13` is 134 assertions and the slowest suite. Split by screen only if it starts
      getting skipped; skipping is a behaviour, not a fact, until someone skips it.

## Why one ticket

Two of these four are "we know, we just haven't paid"; the third was already paid and the fourth
is a hypothesis. That is the actual finding: **the ticket written from memory had a 1-in-4 error
rate against the tree.** Keep checking before believing a housekeeping list — including this one.
