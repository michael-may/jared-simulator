# T45 — FN Five-seven in FDE

**Status:** ✅ done (2026-12-19) · **Family:** assets

*"recolor the fiveseven to be fde (greenish-brown) to help it look a little different and add some
variety."*

## Why

Every polymer in the set is 0.085–0.098 — `polymer`, `arbk`, `gripred` aside, they are all near-black.
At 2 m in the warehouse the pistols are eleven variations on one dark shape, and the only thing that
separates them is silhouette. FDE is the one hue that separates at a glance, so it goes on the gun
whose silhouette is already the most generic (a slab slide over a raked grip).

## What changed

New material `'fde'` = `Gun_FDE`, **linear** `(0.28, 0.245, 0.155)`, non-metallic, roughness 0.62.
Linear, not sRGB: that pair is sRGB ≈ `#8C876D`, an olive-tan with the green cast asked for. Going
warmer and more saturated — `(0.32, 0.20, 0.11)` — reads as chocolate, not FDE.

Applied to **slide, frame, grip and trigger guard**. Everything that is a *working part* stays dark:
rear serrations, rail notches, magazine floor plate, trigger, barrel, front sight, MRD and its lens.
That is how a Cerakote FDE pistol actually photographs, and it keeps the silhouette legible — an
all-FDE box with no dark accents lost its edges in the check render.

Geometry is untouched: 0.205 × 0.033 × 0.145, 424 tris, 31 KB, same as before.

## Verification

- `check_floating()` silent; `ng build` clean.
- Read in the **turntable against the mid-grey pedestal**, not just the check render — the pedestal
  is the closer analogue to warehouse lighting, and the check render's dim ortho lighting makes FDE
  look flatter and greyer than it is.
- `gun-catalog.ts` `tell` updated: the Five-seven's identifying trait is now its colour, not its
  slide. Same for the ARCHITECTURE §5.1 table row.

## Note

`'fde'` has exactly one caller. If more guns want it later, that is the signal to promote it to a
family palette rather than to keep adding one-off hues.