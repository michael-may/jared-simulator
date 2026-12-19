# T30 — Colt Python model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38)

## What

Low-poly GLB of the **Colt Python** — the stainless 6" competition revolver. The read here is
entirely silhouette, because the Python's silhouette is unmistakable.

## Reference

`/tmp/jared-gun-refs/python.jpg` (Commons, `Colt Python IMG 6783-4.jpg`).

- **Full-length underlug** under the barrel — the barrel shroud runs the whole length and the
  ejector-rod housing sits under it. This is the single most recognisable Python trait.
- **Vent rib along the top of the barrel**, flat and thin.
- **Fluted cylinder**, visibly wider than the frame, with a round cross-section.
- Exposed hammer + rounded spur, wide trigger guard, **wooden grip** with a rounded bottom and a
  medallion. Grip is the only warm colour on the gun — keep it wood, not rubber.

## Target

- Length ≈ **0.31 m** (6" barrel version), height ≈ **0.15 m**, width ≈ **0.036 m**.
- `colt_python.glb`, archetype id `python`.

## Done when

- [x] GLB exported, screenshot-checked; the underlug and the rib must both read in profile.
- [x] Wood grip material (new `GunWood` reuse is fine).
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

- [x] Wood grip (`Gun_Wood`) with a brass medallion each side.

**Two things the reference photo taught, both about reads rather than shapes:**

1. **A cylinder along X is invisible in profile** — its side silhouette is the same rectangle as the frame's, so the first build's drum simply disappeared into the frame mass. Six axial flutes fixed it, but only once they were made **proud** of the drum surface (r 0.0215 on a 0.021 drum); the first attempt buried them at 0.019 and they showed nothing at all.
2. The 6" length target (0.31) came out at 0.286 — the shroud was extended once and that is where it landed. Left as is: at warehouse scale the difference is not visible and the underlug-to-grip proportion matters more.

## Rework (2026-12-19, found by the T39 turntable)

**The first build was wrong and the check renders had been lying about it.** Putting the model on the debug turntable showed the grip as a **flat plank hanging off the frame** — a single 3.8 × 9.4 cm box raked 17°. The plow-handle grip is the most distinctive feature of a Python and it was the one part with no shape at all.

Why the Blender check renders missed it: they were *tight on the whole gun*, and a slab reads as a plausible grip at that size against a dark background with flat workbench shading. The turntable's mid-grey backdrop and the ability to spin it made it obvious in one look. **A check render that only ever shows the object it was tuned on is not a check.**

What changed:

- **Grip is five segments, not one box** — top swell (square, under the frame), upper grip, waist, lower grip, butt flaring back and down — with a progressive rake (0° → 16° → 23° → 27° → 6°) and a thickness that varies with it, so the waist is visibly narrower than the swell and the butt. The flare-waist-flare curve is the whole read.
- **Barrel shroud halved in height** (3.0 cm → 1.8 cm). It had been the same slab height as the frame, so the entire front end read as one fat rectangle — closer to a shotgun than a revolver. On the real gun the barrel-and-underlug stack is about half the height of the drum.
- **Drum now hangs ~1 cm below the underlug line**, which is the bulge that says "revolver" in profile.
- **New `Gun_Mahogany` material** (0.42, 0.15, 0.055). Python grips are a warm reddish mahogany; `Gun_Wood` rendered as flat tan and the gun read as a toy. Added as a new key rather than changing `wood`, which the Mosin and FG 42 walnut depend on.

Landed at **0.308 × 0.049 × 0.145 m, 652 tris, 44 KB** — the length target this ticket asked for, and note 2 above is now moot.
