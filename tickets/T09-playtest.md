# T09 — Playtest pass + feedback capture

**Spec:** — (process ticket)
**Status:** todo · **Depends on:** T01–T07 (T08 optional)

## What

Run real playtests against the built prototype and capture findings back into the specs.

- Serve: `npx ng serve --port 4321` from `prototype/`; debug menu (🛠) for pacing tests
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
