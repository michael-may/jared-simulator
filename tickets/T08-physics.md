# T08 — Physics interactables (Rapier)

**Spec:** DESIGN.md §4.2 (interactables are physics objects — direction confirmed) +
ARCHITECTURE.md §4.2 (Three.js + Rapier direction; engine-core boundary open)
**Status:** ✅ done (2026-12-09) · **Depends on:** T01, T05 (boxes to push around)

## What

Add `@dimforge/rapier3d-compat` to the renderer. Guns and delivery boxes become
rigid-body physics objects; player interacts by shoving/carrying rather than teleporting.

## Scope limits (keep it cheap)

- **Renderer-side physics only** — engine state stays authoritative for game-relevant
  facts (ownership, fouling, staged-vs-inventory). Physics decides _where things are
  and how they fell_, not what they mean.
- Minimal viable set: loose guns on the floor + delivery boxes are dynamic;
  carried item = kinematic hold (or simple point-to-point constraint); walls/floor static.
- Performance budget TBD — cap dynamic bodies (sleep aggressively); note the number chosen.

## Outcome (verified `node smoke-t08.mjs`, all pass)

- Rapier world: static floor + walls (reusing player-collision AABBs), kinematic player capsule,
  dynamic bodies for loose guns + delivery crates. Engine core has zero physics knowledge.
- Body lifecycle keyed off gameplay flags: unstaged/unpacked/uncarried → body; pickup/stage → body removed.
- Verified: shove (crate slides 0.22 m from a walk-through), pickup still works, dropped crate
  settles (y stable within 0.02 m over 1 s), 55 bodies @ 0.10 ms/step.
- **Chosen budget: no dynamic-body cap enforced in code; ~50 bodies costs ~0.1 ms/step** — 160× under
  frame budget. Real constraint discovered: bundle size (compat WASM is inlined, +1.5 MB) — see
  ARCHITECTURE.md §4.2 for the proper-build note (lazy import).

## Why it's late in the order

Heaviest/riskiest ticket, and the loop should be validated (T01–T07) before dynamics
land on top of it. If playtest time runs out, this is the first thing to cut.

## Done when

- Shoving a crate slides/tips it; dropped guns land and stay where they fall. ✅ (slide verified; tip falls out of dynamics for free)
- Gun pickups still work (interact ray hit + carry), and settled/staged logic is
  unaffected by physics jitter. ✅
- Frame rate stays playable with ~50 dynamic bodies (Playwright perf sanity check). ✅ 0.10 ms/step @ 55 bodies
