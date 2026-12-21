# T56 — The photo booth is floating

**Status:** ✅ done (2026-12-21) · **Area:** render

*"Make sure the photo booth area isn't floating. The shelf should be attached to the wall and/or
floor, and the backdrop should be attached to the wall for now. this will be revised a bit when we
build out the photo tiers."*

## What is actually wrong

Two separate floats in `buildStations()`:

- **The "shelf"** is `ptop`, a `1.4 x 0.08 x 0.9` slab at `y = 0.8` with **no legs at all**. It is
  a table top hanging in the air.
- **The backdrop** is a `1.6 x 1.6 x 0.06` panel centred at `z = PHOTO_POS[1] - 0.45 = -11.25`.
  The north wall's inner face is `z = -11.9`, so the panel floats **0.62 m off the wall**, and its
  bottom edge is at `y = 0.8` — floating above the floor as well.

## Scope

Anchoring only. The photo tiers will revisit this, so nothing here should be load-bearing for them.

## Acceptance

- The shelf touches the floor (legs) or the wall (brackets) — no gap under it.
- The backdrop's back face meets the wall's inner face.

## What landed

Both floats were real and were two different problems:

- **The shelf** was a `1.4 x 0.08 x 0.9` top at `y = 0.8` with **no legs at all** — a table top
  hanging in the air. Four 0.07 m legs now run from the floor to the top's underside (0.76).
- **The backdrop** sat at `PHOTO_POS[1] - 0.45 = -11.25`. The wall's inner face is `-11.9`, so it
  floated **0.62 m off the wall** with its bottom edge at `y = 0.8` — adrift in two directions at
  once. Its back face is now flush with the wall.

The wall face is read off the ROOMS bound (`z0 + WALL_T/2`) rather than typed as -11.87, so a moved
map moves the backdrop with it. A hand-typed face would survive the T54 layout work as a panel
hanging in mid-air.

Verified `/tmp/t5558.mjs` 20/20: back face meets the wall within 5 mm, all four legs reach the
floor, and every leg top meets the underside of the top.
