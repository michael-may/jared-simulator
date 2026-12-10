# T07 — Cot placement + sleep stub

**Spec:** DESIGN.md §4.2 (cot in office) + §4.8 (sleep direction captured — mechanics TBD)
**Status:** todo · **Depends on:** T01

## What
- Load `models/office/cot_placeholder.glb` (already built & exported, 1.93×0.68×0.42 m,
  origin at base) into the office room.
- Interact ("sleep") → **stub behavior:** advance the clock to the start of the next
  business day, reset any wakefulness counter if one exists (none yet — skip).

## Guardrail
Sleep mechanics are **TBD, not settled** — this stub is a *feel probe*, not a spec.
Do not build delirium/phantoms here (backlog). The playtest question this answers:
"does skipping to morning feel like relief or like loss?" — capture the answer.

## Done when
- Cot is visible in the office; interacting skips to next business morning.
- Bills/scheduler behave sanely across the skip (verify bill due dates don't all fire
  at once after the jump — this may expose scheduler edge cases; that's valuable).