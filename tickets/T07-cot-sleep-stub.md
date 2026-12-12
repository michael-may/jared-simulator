# T07 — Cot placement + sleep stub

**Spec:** DESIGN.md §4.2 (cot in office) + §4.8 (sleep direction captured — mechanics TBD)
**Status:** ✅ done (2026-12-10) · **Depends on:** T01

## What

- Load `models/office/cot_placeholder.glb` (already built & exported, 1.93×0.68×0.42 m,
  origin at base) into the office room.
- Interact ("sleep") → **stub behavior:** advance the clock to the start of the next
  business day, reset any wakefulness counter if one exists (none yet — skip).

## Guardrail

Sleep mechanics are **TBD, not settled** — this stub is a _feel probe_, not a spec.
Do not build delirium/phantoms here (backlog). The playtest question this answers:
"does skipping to morning feel like relief or like loss?" — capture the answer.

## Done when

- Cot is visible in the office; interacting skips to next business morning.
- Bills/scheduler behave sanely across the skip (verify bill due dates don't all fire
  at once after the jump — this may expose scheduler edge cases; that's valuable).

## What was built (as-built notes)

- **Renderer**: `cot_placeholder.glb` loaded via `GLTFLoader` at `/models/office/...`,
  placed against the office west wall (`COT_POS [-15.6, -7]`, rotated 90° so the
  1.93 m length runs along z), with a COT label. Interact point `[-14.3, -7]`,
  nearby target kind `'cot'`.
- **Engine**: `sleepAtCot` — stub that jumps `elapsedMs` to 07:30 on the next
  business day (`isBusinessDay` walk-forward) and toasts. No wakefulness counter,
  no delirium — mechanics stay TBD per DESIGN §4.8; this is a feel probe only.
- **Bill check across the skip**: `billsPaid` 0 → 0 in the smoke run — the scheduled
  bills didn't burst-fire after the day jump; scheduler held its schedule.
- Verified by `prototype/smoke-t07.mjs` (4 steps, all PASS) + screenshot of the cot
  in the office.

## Known issues

- **Dev-server gotcha**: the running `ng serve` predated the `src/assets/models →
/models` mapping in angular.json, so every glb 404'd until the server was
  restarted. If model loads suddenly 404 after an angular.json change, restart serve.
- Sleep gives no feedback besides the toast — fine for the stub; the playtest
  question (relief vs. loss) needs the feel, not more UI.
