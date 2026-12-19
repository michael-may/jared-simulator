# T32 — Mossberg 500 model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38)

## What

Low-poly GLB of the **Mossberg 500** pump shotgun. Note this is a *different* shotgun from the
existing `shotgun_placeholder.glb` test gun: that one is a wood-furniture hunting gun, this one is
the black synthetic heat-shielded one.

## Reference

`/tmp/jared-gun-refs/mossberg500.jpg` (en-wiki page image).

- **Perforated heat shield** over the barrel — a flat-topped shroud with a row of holes. At
  warehouse scale the *holes* are what reads; a row of small dark cubes/notches along the top is
  enough, do not boolean-drill 30 of them.
- **Ribbed pump forend** (a short block with 4–5 ridges) under the barrel, forward of the receiver.
- **Magazine tube** visible under the barrel, ending in a magazine cap at the muzzle.
- **Straight-comb synthetic stock** with a pistol-grip-ish bend and a rounded butt; receiver is a
  rectangular box with the loading port underneath.

## Target

- Length ≈ **1.02 m**, height ≈ **0.16 m**, width ≈ **0.045 m** (500 Field, 20").
- `mossberg_500.glb`, archetype id `mossberg500`.

## Done when

- [x] GLB exported, screenshot-checked; heat shield + pump forend both read in profile.
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

**As built.** The heat shield's perforations are a row of seven dark plates along the top rather than drilled holes, as planned — at 1.3× on a warehouse floor the row reads as a shield either way. The stock was rebuilt axis-aligned (see the `Ry(θ)` note in ARCHITECTURE §5.1): the rotated version raised the butt.

**Rework (2026-12-19, [T41](T41-second-review-pass.md)).** Not reported by a human — found by the new `check_floating()` island check, which flagged the brass front bead as touching nothing: it sat at `x 0.660`, **10 mm past the heat shield's front edge** (0.650), hanging in air off the muzzle. Moved onto the barrel at `x 0.656 / z 0.130`, where it buries 4 mm into the bore line. Height 0.144 → 0.142.
