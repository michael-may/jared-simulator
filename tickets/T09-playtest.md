# T09 — Playtest pass + feedback capture

**Spec:** — (process ticket)
**Status:** todo — **unblocked**: every dependency (T01–T08) is done and the whole suite is green
(baseline sweep 2026-12-14, see `tickets/README.md`). The only thing filed ahead of it is
[T21](T21-warehouse-help.md), because a playtest where players can't find the controls produces
feedback about the controls.

> **Checked against the tree (2026-12-14).** The dependency list is satisfied and every tool this
> ticket names exists: the debug screen has `Time scale`, `🏭 Unlock warehouse`, `+$1,000`
> to each account, and `telemetry.service.ts` tracks four views (`trade`, `positions`,
> `finance`, `email`) with dwell time. Two things were stale:
>
> **⚠ Re-checked 2026-12-21 and this note has itself gone stale** — the failure it was written to
> warn about. `🧾 Bill due now` **is gone**: T40 replaced it with `Level +1`. The debug menu
> offers `Time scale`, `Level +1`, `🏭 Unlock warehouse` and `+$1,000` to each account. A tree
> check is a snapshot with an expiry date on it.
>
> - **"debug menu (🛠)" is the wrong route.** The 🛠 button lives in the modern topbar, and the
>   baseline view has no topbar at all. The debug screen is opened by pressing **`` ` ``** twice
>   within about 450 ms, in either view (`app.ts` `@HostListener`, `e.code === 'Backquote'`).
> - **The playtest script predates a lot of what is now in the build.** The back-rent opening (T15),
>   the savings ladder and locked rooms (T14), the DOS terminal as the baseline view (T13) and the
>   desk picker (T18) all changed what a first ten minutes _is_. Script question 4's "Outside Place"
>   door and question 6's cot both still exist, but nothing here asks about the onboarding arc, the
>   ladder, or whether the terminal reads as a computer. Those are the questions a playtest of this
>   build should actually answer, and they are the user's to add — flagged, not written.

## What

Run real playtests against the built prototype and capture findings back into the specs.

- Serve: `npx ng serve --port 4321` from `prototype/`. **The baseline view is the DOS terminal and
  has no topbar** — load `?modern=1` for the modern UI. Debug screen: press **`` ` ``** twice
  (time-scale, unlock warehouse, bill-due-now, add funds).
- Existing telemetry: `prototype/src/app/telemetry.service.ts` (tab opens/dwell) — read
  via debug menu. Add warehouse-side counters if cheap (guns cleaned/sold, door
  proximity events, trash opened) — these answer "did they engage the pipeline?".

## Questions the pass must answer (playtest script)

1. Do players understand the two jobs compete for time, or do they optimize one?
2. Does the clean→photo→stage pipeline read as work worth doing (T03/T04)?
3. Does the daily settlement feel like pressure release or anticlimax?
4. **Does anyone find the "Outside Place" door?** (If not, is that a labeling problem
   or a discoverability problem?) What did the escalation feel like?
5. Outgoing area as room vs. zone (T01 prototype decision) — did it matter?
6. Cot sleep skip: relief or loss? (T07 probe)
7. Does trash management (T05) get ignored, or does it bite?

## Output

Findings go to DESIGN.md (Decisions Log + relevant sections) per the settle-before-
speccing rule — landed conclusions only, not the journey of trial and error.
