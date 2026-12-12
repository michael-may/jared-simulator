# T02 — Trading desk 3D↔2D transition

**Spec:** DESIGN.md §4.2 (transition settled; treatment = prototype-time decision)
**Status:** ✅ done (2026-12-10) · **Depends on:** T01

## What

Walk up to the computer in the office → enter the 2D trading view; leave → back to 3D.
Today the trading UI is a separate app screen with a hard swap. The settled ideal is a
smooth hand-off, not a screen swap.

## Prototype treatment (pick cheapest that reads as "at the desk")

Candidate: DOM overlay that scales/fades in over the 3D view with the camera pushed
toward the monitor; reverse on exit. Fade-only is an acceptable v0 — log the choice.

## Done when

- Enter/exit is repeatable with no state loss (positions, open tabs preserved).
- Time keeps running during the transition (it already does engine-side; verify the
  canvas/renderer doesn't stall the clock).
- No hard black-screen swap in the happy path.

## What was built (as-built notes)

- **Desk prop + interactable**: desk + monitor in the Office at `DESK_POS [-11, -11.2]`,
  interact point `[-11, -10.6]`; `NearbyTarget.kind` extended with `'computer'`.
- **Engine**: new `goToWarehouse` command gated only on `warehouseUnlocked` — the
  broker-goal gate stays on `returnToTrading` only (warehouse→trading direction).
- **Entry**: walk to the desk, press E → `returnToTrading`.
- **Exit**: "Leave desk" button in the trading topbar (shown when
  `warehouseUnlocked && phase === 'trading'`) → `goToWarehouse`.
- **Transition treatment**: v0 fade-only — `fading` signal in `App` driven by an
  `effect()` watching the phase crossing trading↔warehouse; full-screen overlay with
  `desk-fade` keyframes (~350 ms each way). No camera push-toward-monitor yet.
- Verified by `prototype/smoke-t02.mjs` (5 steps, all PASS): desk nearby → computer
  target, goal gate before/after, desk→trading, Leave desk→warehouse.

## Known issues

- Fade is uniform, not anchored to the monitor; fine for v0, replace if playtests
  say the swap still feels like a screen change.
