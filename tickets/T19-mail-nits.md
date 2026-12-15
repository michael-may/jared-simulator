# T19 — Mail: the empty inbox and the uncle beat

**Status:** ✅ done (2026-12-13, `0bd46b3`). All four boxes ticked.
_No `**Status:**` line existed until 2026-12-14, so the tracker rendered this as `?`._

**Design:** DESIGN.md §4.3.3 (engine-owned email). **Ticket lineage:** both items are leftovers from
T15 (the onboarding arc) — filed here so they're closable instead of living in a finished ticket's
notes.

**Depends on:** nothing. Touches `src/app/dos/trading-dos.component.ts` and
`src/assets/game/rules.json`.

## What changes

Two small mail-view things found while iterating on the terminal.

### 1. The empty inbox promises a market that isn't the problem

`drawMail()` prints **`Check back after the market opens.`** when there is no mail
(`trading-dos.component.ts` ~1110).

An empty inbox is not a "nothing new right now" state for this player — it's the state you're in at
the start of a run and the state you land in after reading and closing everything. Telling someone
whose terminal is otherwise gated, and who owes $2,000 in back rent, to _wait for the market_ is a
dead end: there is nothing to do, and the one line on the screen points at the thing they can't do
yet.

Remove the line. If the empty state needs anything, it should point at what the player _can_ do
(the desk, the finance screen) rather than at a clock — but that's a copy decision, and the
smallest correct change is to say nothing.

### 2. Uncle Ray arrives one second late

`rules.json`'s `onboarding-uncle-letter` fires on `emailClosed` / `landlord-back-rent` with
**`afterMs: 2000`**. It should be **`1000`** — a beat, not a pause.

Two seconds after closing one letter reads as "nothing happened"; one second reads as "the next
thing arrived". This is a **content tuning number in a content file**, not engine code, and the
delay is on the wall clock by design (T15: the letters stagger on wall-clock time, not simulation
time) — so changing it doesn't touch the scheduler.

> The stagger _mechanism_ is settled and specced (T15). Only this number moves. Don't re-litigate
> the mechanism here, and don't make the delay configurable "for tuning later" — one number in one
> rule is the tuning surface.

## Done when

- [x] The empty inbox renders no market-open line, and a non-empty inbox is unaffected — assert
      **both** states, since "the line is gone" is only meaningful if mail still renders.
      (`smoke-t13`: `the empty inbox does not point at the market`, with
      `the landlord letter arrives on the wall clock` as the positive control that mail does
      still render. A/B'd: putting the line back fails the first and only the first.)
- [x] The uncle letter arrives ~1 s after the landlord letter is closed, in a playthrough, not
      just in a `pumpMail()` harness. (`smoke-t13` measures it on the real clock — no pump —
      and brackets the boundary: not there at 850 ms, there by 1350 ms. A/B'd: putting
      `afterMs` back to 2000 fails the second and only the second.)
- [x] Suites that pump mail still pass, and exactly one encoded the old number:
      `test-rules.ts` asserted `remainingMs === 2000` on the uncle letter. Updated to the new
      beat rather than relaxed, per the ticket. `smoke-help`, `smoke-ledger`, `smoke-t12` and
      `smoke-t10` are unaffected — their `pumpMail(2500)` clears either delay.
- [x] Nothing in `DESIGN.md` changed: (1) landed as "say nothing", so there is no copy decision
      to record. If the empty state later points at the desk or finance instead, that is the
      version worth a Decisions Log row.
