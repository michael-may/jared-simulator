# T08 — Physics interactables (Rapier)

**Spec:** DESIGN.md §4.2 (interactables are physics objects — direction confirmed) +
ARCHITECTURE.md §4.2 (Three.js + Rapier direction; engine-core boundary open)
**Status:** todo · **Depends on:** T01, T05 (boxes to push around)

## What
Add `@dimforge/rapier3d-compat` to the renderer. Guns and delivery boxes become
rigid-body physics objects; player interacts by shoving/carrying rather than teleporting.

## Scope limits (keep it cheap)
- **Renderer-side physics only** — engine state stays authoritative for game-relevant
  facts (ownership, fouling, staged-vs-inventory). Physics decides *where things are
  and how they fell*, not what they mean.
- Minimal viable set: loose guns on the floor + delivery boxes are dynamic;
  carried item = kinematic hold (or simple point-to-point constraint); walls/floor static.
- Performance budget TBD — cap dynamic bodies (sleep aggressively); note the number chosen.

## Why it's late in the order
Heaviest/riskiest ticket, and the loop should be validated (T01–T07) before dynamics
land on top of it. If playtest time runs out, this is the first thing to cut.

## Done when
- Shoving a crate slides/tips it; dropped guns land and stay where they fall.
- Gun pickups still work (interact ray hit + carry), and settled/staged logic is
  unaffected by physics jitter.
- Frame rate stays playable with ~50 dynamic bodies (Playwright perf sanity check).