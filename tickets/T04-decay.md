# T04 — Fouling/rust decay + pause-while-handled

**Spec:** DESIGN.md §4.2 (unified fouling bar; decay pause for active handling settled)
**Status:** todo · **Depends on:** T03

## What
- Every inventory gun carries a **single fouling level** that rises on a timer
  (rust/contamination unified — no separate stats).
- Decay **pauses** while the gun is actively held, being photographed, or staged.
  Resumes when left sitting.
- Fouling lowers sale price (subtractive side of the T03 formula).

## Done when
- A gun ignored for N game-minutes visibly degrades (material/tint change or HUD bar)
  and sells for less.
- Holding/photographing/staging freezes its fouling; unstaging restores the timer but
  keeps the fouling level (settled behavior).
- Numbers are prototype-only tuning; note the chosen interval in the ticket when set.