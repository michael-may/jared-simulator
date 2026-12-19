# T37 — Holster prop: replace the box

**Status:** ✅ done (2026-12-19) · **Family:** props

## What

The Storage-room holster pickups are drawn by `WarehouseRenderer.makeHolsterProp()` as a single
`BoxGeometry(0.35, 0.5, 0.15)` at `y = 0.9`. Replace that with a real low-poly holster model —
the only prop in the warehouse that is *both* a collectible and the least modelled thing in it.

Design context (settled, do not re-open): holsters pay nothing. `collectHolster` toasts "Found a
holster. Nothing happens yet — their payoff needs the delirium system." So the prop's job is
purely to read as *a holster you could pick up*, not to advertise money.

## Reference

`/tmp/jared-gun-refs/holster.jpg` (en-wiki, `Gun holster`). A soft open-top nylon/paddle holster:
mouth wider than the base, wrapping curve on the front, a strap and a snap.

## What to build

- **Tapered shell**: wider at the mouth (top), narrower at the toe (bottom), curved front face,
  flat-ish back — the taper is what stops it reading as a box.
- **Open top with a rim**, and the **pistol grip poking out** of the mouth at a slight angle: at
  warehouse distance an empty holster and a shoe look alike, a grip in it does not.
- **Belt loop / strap** on the back so it reads as worn-carried rather than a bucket.
- Dark brown leather, one or two stitch/panel lines at most. Keep it under ~40 KB.

## Target

- `models/props/holster.glb`, holster ≈ **0.16 × 0.12 × 0.30 m** shell, grip adding ~0.12 m up.
- Renderer keeps the existing anchor: props sit at `y = 0.9` in Storage.

## Done when

- [x] GLB exported + screenshot-checked.
- [x] `makeHolsterProp()` loads the GLB, falling back to the current box if the fetch fails
      (same pattern as `loadGunGlbs()`), and preloaded in `glb-cache.ts` with the other GLBs.
- [x] Holster pickups still collectible (`smoke` untouched; targeted probe only).

## What was built (as-built notes)

**As built.** Four overlapping tapered sections (mouth wider than toe) so it stops reading as a box, a front spine bulge for the wrap, a two-plate belt loop on the back, and **the pistol grip poking out of the mouth** — that grip is the part that reads at warehouse distance; an empty holster and a shoe look alike. Origin is the **shell centre**, not the grip base, because the renderer anchors props at `HOLSTER_Y = 0.9` in mid-air (the magic number is now a named constant).

**Still unverified by a human:** the prop has not been looked at *in the warehouse*. Storage is savings-gated and the walking suites are disabled, so the check was at the asset level (boot fetch → 200) plus Blender renders. Worth one eyeball on the next manual playtest.

## Rework (2026-12-19, [T41](T41-second-review-pass.md)) — this ticket's as-built notes are void

Sent back as the worst offender: **"too round, looks a bit like a drinking mug"**, and it should
**not have a gun in it**. Both the shape notes and the reasoning above are overruled.

The reasoning was wrong, not just unused. "An empty holster and a shoe look alike" predicted the
complaint backwards: what made it read as a mug was that it *was* a vessel — a continuous flare to a
wide open mouth, plus a proud rim torus. Three attempts kept the flare and kept reading as a cup
(mug → pail → funnel). What broke it:

- **Invert the top half.** Narrow toe, *widest below the middle*, narrowing again to the top — a leaf,
  not a funnel. A vessel that flares continuously to a wide rim is a cup at any resolution.
- **The mouth is the dark segment**, not a rim ring. The torus was the second-strongest cup cue.
- **Squash Y × 0.36 and use 8 segments**, so it stays faceted like the rest of the pass. Smooth
  high-segment cones read as round, which was the original complaint.
- Strap standing **proud** (r 0.071 vs the shell's 0.066 — at 0.062 it rendered as *nothing*, buried
  inside the shell) and a flat back **paddle**. The earlier plate-plus-two-rails read as a comb.

The pistol grip is **deleted, not hidden**: an empty holster is a prop, a holstered pistol is a
character sprite. Now 0.153 × 0.078 × 0.298, 204 tris, 16 KB. Origin still the shell centre.

**Still unverified by a human in the warehouse**, and now more so than before: a retention strap and a
back paddle are exactly the details that stop reading at 2 m under dim light.

## Rework 2 (2026-12-19, [T41](T41-second-review-pass.md)) — "flatter and more squared", against a reference photo

The leaf-shaped version still read wrong: *"looks a bit like a pouch, it should be flatter and more
squared to fit the style."* Two words, two unrelated fixes, both of which the previous notes above
would have led you astray on.

**Flatter** — and the reason was not the shell. The build measured 0.078 across, and almost all of
that was the **back paddle**: 0.078 deep against a shell only 0.048 deep, so the widest part of the
object was a plate on its back. Shell 0.040, paddle 0.036, total **0.048** against a 0.148 length —
≈3:1, which is what a holster pressed against a body is.

**Squared** — every cone deleted, straight sides top to bottom. The leaf taper (widest below the
middle) went too; it was the last round thing left. Stepped toe instead of a rounded one, and **two**
retention straps with brass snaps as in the reference rather than one. The mouth stays the dark inset
box: inset 7 mm in X and 4 mm in Y, poking 5 mm above the body, so it reads as an opening and not a
leather lid. Still **no pistol** — the grip in the reference photo is not to be modelled.

`add_cone` lost its only caller and was **removed** from the builder rather than left defined: an
available frustum helper invites the next person to put the roundness back.

Final **0.148 × 0.048 × 0.272, 188 tris, 15 KB**. Origin still the shell centre. Still never looked
at in the warehouse.
