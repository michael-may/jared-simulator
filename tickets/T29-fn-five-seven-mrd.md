# T29 — FN Five-seven MRD Mk 3 model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38 for how they get into the game)

## What

Low-poly GLB of the **FN Five-seven MRD** — the MRD variant (integrated micro red dot sitting low
behind the slide's rear), not the plain USG. New archetype; the existing `pistol_placeholder.glb`
test gun stays as it is.

## Reference

`/tmp/jared-gun-refs/five-seven.jpg` (Commons, `FN57mag01.JPG`, via the en-wiki page image).
Silhouette to read at 1.3× on a warehouse floor:

- **Slab-sided rectangular slide**, flat on top, sides flat — no rounded crown like a Beretta. The
  slide is the widest, tallest block and it overhangs the frame slightly at the muzzle.
- Short **stub dust cover** with an accessory rail cut under it (the rail is a few notches).
- **Tall polymer frame** with a nearly straight, chunky grip and a squared-off trigger guard with a
  visible gap; the grip flares at the base into a magwell lip.
- Barrel barely peeks out past the slide — the Five-seven is a *short, fat* pistol, not a long one.

## Target

- Length ≈ **0.20 m**, height ≈ **0.145 m**, width ≈ **0.032 m** (real: 194 × 139 × 32 mm).
- `fn_five_seven.glb`, archetype id `five-seven`.

## Done when

- [x] GLB exported, dims within ~10 % of target, screenshot-checked from the side.
- [x] No floating/detached parts (the bug class screenshots exist to catch).
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

- [x] No floating/detached parts. One caught and fixed: the accessory-rail notches floated 1.5 mm below the dust cover and read as nubs.

**As built.** The slab slide + MRD block on the rear is what carries the read; the frame is deliberately thin so the slide stays the dominant mass. The MRD lens is a separate dark-teal face so the optic reads as an optic at 1.3× rather than as a lump.
