# T33 — BCM Recce 16 model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38)

## What

Low-poly GLB of the **BCM Recce-16** — an AR-15-pattern carbine with a 16" barrel: longer and
thinner than `ar15_placeholder`, with a rail handguard and no carry handle.

## Reference

**No reference image found** — Commons search for `Recce-16`, `BCM Recce`, and
`Bravo Company Manufacturing` all return nothing relevant (checked 2026-12-19). Built from
AR-pattern knowledge plus the existing `ar15_placeholder.glb` as the family baseline. If a photo
turns up later, re-check the handguard profile against it.

- **Flat-top upper with a full-length rail** and a low-profile gas block; no carry handle, no
  A2 front sight post — a flip-up or nothing.
- **Slim rail handguard**, longer than the placeholder's, with slot notches.
- **16" barrel** with a birdcage/compensator muzzle device.
- **Carbine buffer tube + stock** at the rear, standard AR lower with a curved 5.56 magazine.

## Target

- Length ≈ **0.87 m** (stock collapsed), height ≈ **0.20 m**, width ≈ **0.06 m**.
- `bcm_recce16.glb`, archetype id `recce16`.

## Done when

- [x] GLB exported, screenshot-checked; visibly longer/thinner than `ar15_placeholder`.
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

**As built.** No reference image exists on Commons, so this one is AR-pattern knowledge plus the existing placeholder as the family baseline: flat-top rail, no carry handle, slim slotted handguard, low-profile gas block, carbine tube. First build came out 0.965 m — 11 % over — and was pulled in by shortening the barrel and the tube. **If a photo turns up, re-check the handguard profile against it**; that is the one part guessed rather than looked at.

**Rework (2026-12-19, [T41](T41-second-review-pass.md)).** Reported as a detached buffer tube. The tube met the lower's rear face over **5 mm** of X and missed it in Z as well (`z 0.128` vs a top edge of `0.125`) — the worst corner clip in the pass. Now −0.265..−0.015 at `z 0.122`: 65 mm of overlap with the lower and it reaches under the upper (which starts at −0.060). Length 0.905 → 0.885 m. The handguard profile is still the one part guessed rather than looked at.
