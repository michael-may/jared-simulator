# T41 — Second review pass: detached parts, mirrored Mosin, mug-shaped holster

**Status:** ✅ done (2026-12-19) · **Family:** assets

## What

The T29–T37 models went back for a second look and came back with five faults:

1. **BCM Recce 16** — buffer tube detached from the receiver.
2. **CMMG Banshee** — buffer tube detached, *and a hole in the back*.
3. **Mosin-Nagant** — mirrored; the bolt is on the wrong side.
4. **FG 42** — magazine sticking out the **right** side, disconnected.
5. **Holster** — "too round, looks a bit like a drinking mug". It should also **not have a gun in it**.

None of these were visible in the T29–T37 check renders, and two of the five are not what they looked
like. This ticket is the pass that fixed them, plus the two harness changes that make the class
checkable.

## Root causes

### Handedness was inverted, and the harness was inverted with it

With **+X the muzzle and +Z up**, the gun's **right side is −Y**: `right = forward × up`, so
`X × Z = −Y`. Two builders had it backwards, and the check renders could not catch it **because the
view labels were inverted along with the geometry** — the Mosin's bolt went on the left and the shot
labelled `right` *was* the left side. The image looked correct and the gun was a mirror image.

> **A render whose labels can be wrong is not a check.** The same shape of failure as the Python grip
> in T39: a check that only ever confirms the thing it was tuned on.

`render_check()` now defaults to **both flanks** plus a front and a **rear** three-quarter, so a
mirrored model has to be wrong on two images to hide.

### "A hole in the back" was a corner clip, not a hole

The Banshee's tube met the lower receiver's rear face over **7.5 mm of X**, and at `z 0.128` against a
receiver whose top edge is `0.125` it barely touched in **Z** either. The contact was a crescent, with
open air above the receiver between it and the brace — and that notch is what read as a hole. The
Recce 16 was worse: **5 mm** of X overlap and a Z miss as well.

**A corner clip is not a joint.** "Attached" means overlap in *both* axes. Both tubes now bury
47–65 mm into the receiver and reach under the upper.

### The holster read as a cup because it *was* a cup

Three attempts kept the continuous flare to a wide open mouth and kept reading as a mug, then a pail,
then a funnel. What finally broke it:

- **Invert the top half** — narrow toe, *widest below the middle*, narrowing again toward the top. A
  leaf, not a funnel. A vessel that flares continuously to a wide rim is a cup at any resolution.
- **The mouth is the dark segment**, not a proud rim torus. The rim ring was the second-strongest cup
  cue after the flare.
- **Squash the cross-section** (Y × 0.36) and use **8 segments**, so it stays faceted like the rest of
  the pass — smooth high-segment cones read as round, which was the original complaint.
- A retention strap that stands **proud** of the shell (r 0.071 vs the shell's 0.066) and a flat back
  **paddle**. The strap at r 0.062 rendered as *nothing at all* — it was buried inside the shell.

The pistol in it was **deleted**, not hidden: an empty holster is a prop, a holstered pistol is a
character sprite.

## What else the new check found

`check_floating()` in `references/blender-gun-model-pass.py` walks the joined mesh's connected
components and warns about any island whose bounding box overlaps **no other** island's. Island
*count* proves nothing — overlapping-but-unmerged primitives stay separate islands after a join — but
a non-touching island is floating in empty space, whatever its vertex count.

One run found the two reported tubes **plus two floaters nobody had seen**:

| Asset          | Floater              | Was                          | Fix                    |
| -------------- | -------------------- | ---------------------------- | ---------------------- |
| Mossberg 500   | `MB_Bead`            | 10 mm past the heat shield   | moved onto the barrel  |
| Mosin-Nagant   | `MN_Lug`             | 4 mm below the barrel        | raised into the barrel |

It is a **net, not a proof**: bbox overlap is generous, so it misses parts that merely nest inside a
neighbour's box. But it turns the whole "detached part" class from a visual bug into a build-time
warning, and it costs one export.

## Done when

- [x] All five reported faults fixed in `references/blender-gun-model-pass.py`.
- [x] `check_floating()` reports **zero** non-touching islands across all nine assets.
- [x] `render_check()` renders both flanks; a mirrored model can no longer hide behind its own label.
- [x] Holster is flat, faceted, empty, and no longer reads as a cup.
- [x] All nine GLBs re-exported; the turntable probe still green (13/13, no console errors).

## Results

| Asset            | Dims (m)         | Tris | Size  |
| ---------------- | ---------------- | ---- | ----- |
| `cmmg_banshee`   | 0.549 × 0.045    | 552  | 38 KB |
| `bcm_recce16`    | 0.885 × 0.039    | 588  | 39 KB |
| `mossberg_500`   | 1.068 × 0.043    | 600  | 41 KB |
| `mosin_nagant`   | 1.236 × 0.091    | 568  | 37 KB |
| `fg42`           | 1.170 × 0.097    | 604  | 42 KB |
| `holster`        | 0.153 × 0.078    | 204  | 16 KB |

The FG 42's Y dropped 0.113 → 0.097 and the holster's 0.199 × 0.145 → 0.153 × 0.078; those two are
the fixes showing up in the numbers.

## Left for a human

- Whether the holster still reads as a holster **in the warehouse**, hung at `HOLSTER_Y` under dim
  light. The turntable is a mid-grey pedestal; a strap and a paddle are exactly the details that stop
  reading at 2 m.
- The Mosin has a rear sight (`MN_SightBase`/`MN_SightLeaf`) and **no front sight**, while the
  Mossberg has a bead. Noted, not added — adding a part is a content call, not a fix.
---

## Second round (2026-12-19) — three more reports, and one of them was the viewer's fault

Reviewed again. *"You can fix the mosin. The fg42 still has the magazine wrong, it should stick out
of the left side. The holster looks a bit like a pouch, it should be flatter and more squared"* —
with a reference photo of a leather pistol holster attached (gun in it; **not** to be modelled).

### The FG 42 was on the correct side both times

Reported wrong a second time, so this was investigated rather than re-modelled. Two real causes:

**1. The debug turntable shows the RIGHT flank, always.** The glTF export remaps Blender's Z-up to
glTF's Y-up as **`glTF.z = −Blender.y`** — confirmed off the FG 42's accessor min/max rather than
assumed: the mag at Blender y −0.028..+0.081 comes out as glTF z **−0.083..+0.028**. The viewer's
camera sits at glTF +Z, so the default pose looks at the gun's right side and a left-flank magazine
is hidden behind the receiver. T39 now has a **⇋ flip** button, a flank label in the readout, and a
held default pose (a live auto-spin makes "which side?" unanswerable and any label stale in a
second). New durable tool: **`references/glb-bounds.mjs`** prints a GLB's real bounds with no deps.

**2. It read as hanging, not protruding.** At 0.175 m tall and canted 32°, 9 cm ran below the
receiver and the 39 mm side offset was a footnote — the same visual language as the grip, which is
also an angled box hanging down. Turned on its side: 0.150 along X, 0.064 tall, **53 mm proud of the
flank**, housing bridging 22 mm into the receiver, floor plate outboard. Y 0.097 → **0.111**, Z
0.246 → **0.186**.

### Holster, round four: flatter and more squared

**Flatter** was not about the shell — the 0.078 width was almost all the **back paddle** (0.078 deep
against a 0.048 shell), so the widest part of the object was a plate on its back. Shell 0.040,
paddle 0.036, total 0.048 against a 0.148 length ≈ 3:1.

**Squared**: every cone deleted, straight sides top to bottom (the leaf taper went too — the last
round thing left), stepped toe, and **two** straps with brass snaps as in the reference. `add_cone`
lost its only caller and was removed rather than left defined. Final **0.148 × 0.048 × 0.272, 188
tris, 15 KB**.

### Mosin: front sight added

`MN_FrontSightBase` + `MN_FrontSightBlade` at x 0.556; 568 → **592 tris**.

### Verification

- [x] `check_floating()` still reports **zero** non-touching islands across all nine assets.
- [x] `ng build` clean (only the three pre-existing T22 warnings).
- [x] Turntable probe green — 12 assertions, no console errors, all 13 GLBs fetch 200.
- [x] Flip verified in the browser: FG 42 right ¾ shows no magazine, left ¾ shows it protruding;
      the readout tracks the flip (it did not at first — see T39's rework note).
