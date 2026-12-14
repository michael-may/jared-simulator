# T19 — Mail: the empty inbox and the uncle beat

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

- [ ] The empty inbox renders no market-open line, and a non-empty inbox is unaffected — assert
      **both** states, since "the line is gone" is only meaningful if mail still renders.
- [ ] The uncle letter arrives ~1 s after the landlord letter is closed, in a playthrough, not just
      in a `pumpMail()` harness.
- [ ] Suites that pump mail still pass. Note: they drive mail with explicit `pumpMail(2500)` calls,
      so a 2000→1000 change should be invisible to them — **if one of them starts failing, that's
      the suite encoding the old number, and it should be updated to the new beat, not relaxed.**
- [ ] Nothing in `DESIGN.md` needs to change unless (1) turns into "point at what you _can_ do",
      which is a copy decision worth a Decisions Log row.
