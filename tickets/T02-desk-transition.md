# T02 — Trading desk 3D↔2D transition

**Spec:** DESIGN.md §4.2 (transition settled; treatment = prototype-time decision)
**Status:** todo · **Depends on:** T01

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