# T04 — Fouling/rust decay + pause-while-handled

**Spec:** DESIGN.md §4.2 (unified fouling bar; decay pause for active handling settled)
**Status:** ✅ done (2026-12-10) · **Depends on:** T03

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

## What was built (as-built notes)

- Most of this landed inside T03 already: single `rust` field re-documented as
  **fouling**, decay paused for carried / handled / staged guns, `gunValue` subtractive
  side (`base × (1 − fouling) × photo`), floor-gun meshes tint steel→brown by fouling,
  carried-gun HUD shows fouling %.
- **New in T04**: `unstageGun` command (settled behavior — retrieve from the Outgoing
  zone keeps the fouling level but resumes the fouling timer); staged guns on the sale
  floor are now `'unstage'` interact targets instead of dead `'gun'` targets.
- **Chosen interval (prototype-only tuning)**: `RUST_FULL_MS = 180_000` — a ignored
  gun reaches full fouling in 3 real minutes (= 3 game-hours at the 60× in-game
  speed, i.e. roughly one workday). `CLEAN_STEP = 0.06`, baseline cap `0.25`.
- Verified by `prototype/smoke-t04.mjs` (6 steps, all PASS): sitting gun fouls,
  carried/staged fouling frozen, unstage target + command keeps fouling and resumes
  the timer, retrieved-and-carried gun stays frozen.

## Known issues

- "Being photographed" is only a distinct state insofar as the gun is carried during
  the minigame — fouling is frozen by the carried rule; no separate check needed.
- Full fouling still tints only (no droppings/hazard coupling — that's the rodent
  backlog item, needs a design pass).
