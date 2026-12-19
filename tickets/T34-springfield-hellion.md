# T34 — Springfield Hellion model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38)

## What

Low-poly GLB of the **Springfield Armory Hellion** — a bullpup. Its whole value in the asset set
is that its *layout is backwards* compared to every other long gun here: the magazine sits behind
the pistol grip.

## Reference

`/tmp/jared-gun-refs/hellion.jpg` (Commons, `The Springfield Armory July 25 2026 Hellion 5.56 …03.jpg`).

- **Boxy rectangular receiver**, no taper anywhere — the most angular thing in the set.
- **Full-length top rail** running the whole body, optic sitting on it over the rear half.
- **Pistol grip forward of the magazine**; the mag housing is the rear block of the gun.
- **Short barrel with a fat cylindrical muzzle device** sticking out past a small forend.
- Everything is one slab: no stock, no separate handguard, just the box plus protrusions.

## Target

- Length ≈ **0.70 m**, height ≈ **0.22 m** (with optic), width ≈ **0.07 m**.
- `springfield_hellion.glb`, archetype id `hellion`.

## Done when

- [x] GLB exported, screenshot-checked; magazine-behind-grip reads in profile.
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

**As built.** One box for the whole body with everything protruding from it — no stock, no separate handguard — which is both accurate and the cheapest way to make it read as *not an AR*. The full-length rail is slotted so the top edge isn't a flat bar.
