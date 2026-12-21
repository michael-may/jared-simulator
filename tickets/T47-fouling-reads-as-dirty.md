# T47 — fouling that reads as dirty

**Status:** ✅ done · visual pass landed; the ordering question below is still open for playtest

The tint alone could not read as dirty. A fouled gun and a clean one were the same
object wearing a different shirt: the colour changed, the silhouette did not, and — the
fault that actually mattered — **cleaning had no visible payoff**. You wiped a gun, the
price went up, and nothing on screen told you why.

Three parts landed: rust nodules, a stink layer at the worst stage, and the SSAO fix that
had to happen for the stink to be visible at all.

## 1. Rust nodules

Small faceted lumps that break the silhouette, placed where rust actually collects.

- `gun-fouling.ts` — `noduleSpots()`, `noduleColor()`, `noduleSpacing()`, `NODULE_COUNT`.
  Still Three-free and probeable headlessly.
- `WarehouseRenderer.ts` — `foulingSurface()`, `applyDressing()`, an `InstancedMesh` per
  gun allocated at the stage-2 count so growing rust never reallocates.
- One shared 20-tri icosahedron, squashed along Y so it reads as a crust *on* a joint
  rather than a ball balanced on it. Faceted on purpose: a smooth sphere reads as a bead
  of paint laid on the surface.
- **Colours come from the existing `TINTS` table**, not a second one. A lump can therefore
  never disagree with the finish it sits on.

Counts: 5 at stage 1, 11 at stage 2. Verified live — 34 guns → 374 instances fouled, 170
soiled, 0 clean.

### ⚠ The placement algorithm had to be rewritten mid-build

The first version found **overlapping part bounding boxes** and put a lump where two parts
met. That is the right idea and it cannot work here: `join_export` writes every gun as
**one mesh with material groups**, so the only boxes available were the unions of everything
sharing a material. "All metal" ∩ "all wood" is not a joint — it is wherever those two sets
of parts happen to overlap, which can be empty air. Measured: 1 mesh per GLB (mosin 1,
mossberg 1, ak47 1, fg42 1) against 3–6 materials each.

Replaced with **real vertices**. `foulingSurface()` samples the mesh's own position buffer
(stride-capped at ~240 per mesh) and ranks each point by how deep inside its mesh's bounds
it sits — 0 on the outer hull, 1 in interior detail. Detail is where grime collects (a
sight, a trigger guard, a bolt, the barrel-to-receiver seam); a barrel's mid-span is thin
and stays near 0, so it does not get crusted along its whole length. That gets both "rust
at the joints" and "residue in the crevices" from one mechanism instead of two systems.

### The ordering property, and why it is load-bearing

`noduleSpots()` sorts by rank and picks greedily with a minimum spacing. **Neither the sort
nor the spacing pass looks at how many are still wanted**, so stage 1's list is a strict
*prefix* of stage 2's for the same gun. Rusting therefore grows lumps, and cleaning sheds
them from the tail: fine crevice crusts clear first, deep joint lumps go last.

That is the user's "maybe removed in order" answer, and it falls out of the sort rather
than needing bookkeeping. **It is still unplaytested** — the question of whether it *reads*
as cleaning, and whether the auto-clean-the-rest threshold feels right once the supply
ladder exists, is open.

## 2. The stink layer (stage 2 only)

Green haze plus drifting motes, added on request: *"a green cloud/aura and 'stink lines'
or instanced sprite files moving around it to show that it smells bad or has been peed on."*

- A radial-gradient aura sprite that pulses, and 14 `Points` motes per gun that climb and
  wobble, seeded off the gun id so a given gun's cloud never reshuffles.
- Per-mote fade rides in **vertex colours**: with additive blending a darker mote simply
  contributes less light, which is a per-mote alpha with no shader.
- **A 6 m distance cull.** This was not optional. Every gun in the opening pile starts at
  rust 1.0 and additive clouds *accumulate* — the whole dock at once washed the pile into
  an unreadable green fog and you could not see the guns you were meant to be sorting. At
  9 m it was already too much; 6 m keeps the stink on the guns you are standing over.

## 3. The SSAO fix the stink forced

Reported from playtest: *"the SSAO is applying to the stink effect, which looks a little
odd."* Confirmed by A/B — toggling the pass off turned the glow from a grey smudge into a
proper green haze. Two separate artifacts, both SSAO:

1. SSAO multiplies the whole composite by an occlusion term, so additive glow drawn in the
   scene pass gets darkened along with everything else.
2. The carried viewmodel hangs 0.72 m from the camera against a 0.4 m AO kernel, so it
   threw a hard-edged halo across whatever it covered.

Fix: both go on `LAYER_OVERLAY` and are composited by a second `RenderPass` **after** SSAO.
Neither should be in the AO depth pass at all — the viewmodel is a HUD element that happens
to be a mesh, and a smell has no surface to occlude.

### ⚠ `scene.background` silently defeats the overlay pass

The overlay pass wiped the frame to black *even when it drew nothing* — proven by moving
the overlay camera to a layer with no objects on it: luminance stayed dark, and disabling
the pass entirely restored it. The cause is in three.js `WebGLBackground`:

```js
} else if ( background && background.isColor ) {
    setClear( background, 1 );
    forceClear = true;      // <-- and later: if (renderer.autoClear || forceClear) clear()
}
```

A `Color` background forces a clear on **every** `renderer.render()` call, ignoring both
`renderer.autoClear` and `RenderPass.clear = false`. The clear colour now lives on the
renderer (`setClearColor`) instead of `scene.background`, which the first pass applies and
the overlay pass does not.

Two follow-ons found the same way, both by measuring rather than reasoning:

- **Light layers.** With the viewmodel on layer 1 it rendered as a flat black silhouette.
  Lights need `layers.enable(LAYER_OVERLAY)` or the overlay pass draws them unlit.
- **Nodules are created after the layer walk.** `applyDressing` adds the `InstancedMesh`
  to the carried mesh later, so without an explicit layer the lumps on the gun in hand
  slipped back into SSAO and re-introduced the exact halo the move was meant to avoid.
  World props deliberately stay on layer 0 so their rust is occluded like the gun it sits on.

## Bugs the probes caught (all fixed, all worth keeping)

- **Per-channel darkening broke the stainless rule.** `noduleColor` was written as
  `(r*0.85, g*0.80, b*0.70)` to add saturation. The stainless target is `(0.30, 0.295,
  0.29)` — a deliberate near-tie with red only just below green — and multiplying red by
  0.85 against green's 0.80 **flips the ordering**. Stainless grew rust-coloured nodules,
  the one thing that family must never do. A scale that differs per channel can reorder a
  near-tie, so it may not be used on a target chosen to be a near-tie. T46 had already
  been bitten by this same trap on the surface tint.
- **Uniform scaling was still not enough**, for a subtler reason: those targets are red-
  dominant to begin with. Harmless on the *surface*, where the cool base dominates the mix
  (and where the T46 probe checked the **applied** colour, not the target) — but a nodule
  has no base, so its colour *is* the target. The family rule is now enforced on the value
  that reaches the screen.
- **Tie-break off the array index made the layout order-dependent.** Reversing the input
  array rearranged every gun's rust. Now hashed off the position, which is the invariant.
- **The distance cull was one-way.** `if (!d.stink || !d.stink.visible) continue;` skipped
  anything already hidden, so once distance hid a cloud it never came back — walking back
  to the pile left nearby guns silently unsullied while the carried one glowed. Guns at
  2.67 m stayed hidden.
- **...and the fix for that over-corrected.** Letting the cull un-hide meant it also
  un-hid clouds on guns that had been *cleaned*. Intent and current state have to be
  separate fields: `stinkWanted` (stage 2 only) vs `visible` (`stinkWanted && !far`).

## Verification

- `/tmp/probe-t47.ts` — **40 assertions**, headless, pure module.
- `/tmp/probe-t47-browser.mjs` — stage transitions in the live warehouse: 374 nodules at
  stage 2, 170 at stage 1, 0 clean; stink present only at stage 2; the carried viewmodel
  gets its own dressing (keyed `@carried`, because a carried gun and its world prop share
  an id and would otherwise tear down and rebuild every frame).
- `/tmp/probe-t46.ts` 25 and `/tmp/probe-t46-fouling.ts` 42 still green — no regression.
- Live counts and distances measured, not eyeballed.

## Open

- **Does the ordering read as cleaning?** Built to the "removed in order" answer; needs a
  playtest before it is treated as settled.
- **"Auto-clean the rest at a floor threshold"** is specced but not built, and it is gated
  on the **cleaning-supply ladder**, which does not exist in code yet (only
  `CLEAN_CAP_BASELINE = 0.25` and `CLEAN_STEP = 0.06`, always available). Per DESIGN
  §4.4.1 upgrades should buy better *consumables*, not the ability to clean.
- `GUN_SCALE = 1.6` is now signed off (was provisional); the stink tuning (aura opacity,
  explicitly provisional.