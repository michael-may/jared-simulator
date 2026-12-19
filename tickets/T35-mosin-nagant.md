# T35 — Mosin-Nagant model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38)

## What

Low-poly GLB of the **Mosin-Nagant M91/30** — the longest gun in the set, and the only one whose
barrel is mostly *inside* the wood.

## Reference

`/tmp/jared-gun-refs/mosin.jpg` (Commons, `Mosin-remove-bg.png` via en-wiki).

- **Full wooden stock running nearly the whole length**, with the barrel exposed only at the muzzle
  end and a single barrel band about 3/4 of the way forward.
- **Straight, shallow comb** — no pistol grip at all, the wrist is part of the stock.
- **Bolt handle** sticking up and out on the right, with a round knob. At this scale it is the
  Mosin's most recognisable single part; make it chunky enough to see.
- Rear tangent sight as a small raised block mid-receiver; floorplate + a slight belly under the
  middle of the stock; bayonet lug at the muzzle.

## Target

- Length ≈ **1.25 m**, height ≈ **0.14 m** (sight up), width ≈ **0.05 m**.
- `mosin_nagant.glb`, archetype id `mosin`.

## Done when

- [x] GLB exported, screenshot-checked; bolt handle and barrel band both visible.
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

**Two corrections worth keeping:**

- The width is 0.091 m, not the 0.05 in the target — that is the bolt handle standing off one side, not a fatter gun. The check render for this model has to come from **+Y** or it hides the only identifying part.
- The buttstock was first built as one 0.105 m-tall box and read as a plank bolted to the barrel. It is now two stacked boxes (comb + toe), deep at the butt and cut back forward.
- An earlier "the butt is sloping upward" report on this model was **the check camera, not the geometry**: a perspective camera at 2.3 m slopes the top edge of any long box. Renders are ortho now.

**Rework (2026-12-19, [T41](T41-second-review-pass.md)).** Reported mirrored — the bolt was on the wrong side. It was not a modelling slip: **handedness was inverted in the harness too**, so the check render labelled `right` *was* the left side and the image looked correct while the gun was a mirror image. With +X the muzzle and +Z up, `right = forward × up = X × Z = −Y`, so the bolt arm, knob and new `MN_BoltSleeve` all moved to **−Y**. **The note above saying the check render "has to come from +Y" is wrong** — it comes from −Y now; `render_check()` renders both flanks by default so this cannot recur silently. Separately, `MN_Lug` was floating 4 mm below the barrel's underside (found by `check_floating()`, not by eye) and is now raised into it.

**Rework 2 (2026-12-19, [T41](T41-second-review-pass.md)) — front sight added.** T41 flagged that
this gun had a rear sight (`MN_SightBase`/`MN_SightLeaf`) and nothing at the muzzle end, so the
barrel's top line ran unbroken to the brake. `MN_FrontSightBase` + `MN_FrontSightBlade` now sit at
x 0.556; the barrel is r 0.011 at z 0.100, so its top is 0.111 and the base buries 2 mm into it with
the blade burying 2 mm into the base. 568 → **592 tris**.
