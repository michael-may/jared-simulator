# T43 — Fourth review pass: FG 42 mag again, and the holster's swoop

**Status:** ✅ done (2026-12-19) · **Family:** assets

Everything else in the set was reported good after T42. Two models were not.

## What was asked

1. **FG 42** — magazine, again.
2. **Holster** — *"add the characteristic swoop on the top. it still looks a little flat from the
   profile on top."*

## FG 42 — it was low, not just shallow

T42 had turned the mag on its side and pushed it 71 mm proud, which fixed the *side* and left the
*height* wrong. The receiver spans z 0.091..0.169; the mag body spanned **0.065..0.131**, so most of
it sat below the line it was meant to be proud of. It read as a box slung under the receiver rather
than a slab bolted to its flank — which is the same read T41 had been fighting, from the other axis.

### Step 1 — raised, and too thick

| Part          | before                            | after                             |
| ------------- | --------------------------------- | --------------------------------- |
| `FG_MagHousing` | `(0.010, 0.030, 0.100)` × `(0.140, 0.046, 0.072)` | `(0.010, 0.034, 0.112)` × `(0.140, 0.052, 0.080)` |
| `FG_Mag`        | `(0.010, 0.058, 0.098)` × `(0.150, 0.078, 0.066)` | `(0.010, 0.066, 0.116)` × `(0.150, 0.086, 0.072)` |
| `FG_MagBase`    | `(0.010, 0.058, 0.061)` × `(0.156, 0.082, 0.014)` | `(0.010, 0.068, 0.076)` × `(0.156, 0.092, 0.016)` |

Correct on height, wrong on bulk: **"it looks double tall."** Raising the mag for legibility had also
grown its cross-section — the mag to 72 mm tall and the housing to **80 mm, taller than the mag it
houses**, so the pair read as two stacked boxes and the assembly came out 84 mm against a receiver
only 78 mm tall.

### Step 2 — protrusion kept, cross-section cut

| Part          | step 1                            | final                             |
| ------------- | --------------------------------- | --------------------------------- |
| `FG_MagHousing` | `(0.010, 0.034, 0.112)` × `(0.140, 0.052, 0.080)` | `(0.010, 0.034, 0.132)` × `(0.140, 0.052, 0.054)` |
| `FG_Mag`        | `(0.010, 0.066, 0.116)` × `(0.150, 0.086, 0.072)` | `(0.010, 0.066, 0.130)` × `(0.150, 0.086, 0.048)` |
| `FG_MagBase`    | `(0.010, 0.068, 0.076)` × `(0.156, 0.092, 0.016)` | `(0.010, 0.068, 0.100)` × `(0.156, 0.092, 0.014)` |

The **Y standoff is untouched** — 86 mm proud of the flank, which is what the last two rounds asked
for and what makes the mag legible at 2 m. Only Z came down: mag 72 → 48 mm, housing 80 → 54 mm, and
the housing is now *taller* than the mag, so the mag sits inside the housing's z span and the housing
**frames** it instead of stacking on it. That inversion is what killed the doubled read.

Assembly z 0.093..0.159 — inside the receiver's 0.091..0.169, in its upper half, nothing hanging below
the belly. Housing still bites 20 mm into the receiver, so it is a joint and not a kiss.

1.170 × **0.142** × 0.186, 604 tris, 42 KB — the envelope is unchanged, because only the cross-section
moved. `check_floating()` silent.

## Holster — three builds, two of them wrong

### Build 1: stacked slabs → a pile of crates

Five full-width slabs stacked in Z, tallest at the rear, with a raised wing and a recessed mouth.
0.146 × 0.048 × 0.293, 248 tris. The render read as **a pile of blocks** — because a staircase built
by stacking in Z puts its steps on the **side** face, which was the one face that was already fine.
The requested swoop was in the *side profile*, so varying height along Z could not have produced it.

### Build 2: columns with varying depth → corrugated sheet

Six full-height columns, each spanning z 0.040 up to its own top, with **different Y depths** so the
plan outline would stop being a rectangle. The top view got an organic shape; the side got six pairs
of vertical grooves running the entire length, and the shell read as corrugated sheet rather than
moulded leather. **Varying depth to fix the plan view ruins the flank.**

### Build 3: columns differing in top edge only, all one depth → the swoop

Seven columns, all Y ±0.020, each 0.024 wide on an 0.018 pitch (6 mm overlap), differing **only** in
their top edge:

```
(0.048, 0.234) (0.030, 0.240) (0.012, 0.248) (-0.006, 0.258)
(-0.024, 0.271) (-0.042, 0.285) (-0.060, 0.297)
```

Coplanar side faces show no seam, so the flanks stay flat and the side profile becomes a curve. The
steps are **6/8/10/13/14/12 mm**, not a constant 7 — an eased rise reads as a sweep, a constant one
reads as a ramp with a lip on it.

Supporting parts re-seated to the new envelope: stepped toe kept (`HS_Toe1`/`HS_Toe2`), `HS_Mouth`
a **recessed** near-black inset at `(−0.010, 0, 0.255)` × `(0.062, 0.026, 0.026)` — deliberately
*below* the rear columns, so they read as the wing and stay the highest points (T41: a proud rim reads
as a cup rim). Straps up to `(−0.005, 0, 0.206)` × `(0.136, 0.050, 0.026)` and
`(−0.005, 0, 0.122)` × `(0.132, 0.048, 0.024)`, snaps at x 0.064/0.062, paddle back to
`(−0.078, 0, 0.190)`.

0.153 × 0.050 × 0.294, 260 tris, 20 KB. Still **empty** — no pistol, per T41.

## Verification

- Full builder run: `check_floating()` silent across all sixteen assets.
- `glb-bounds.mjs`: fg42 Z −0.114..0.028 (mag proud to the left, as it must be);
  holster X 0.153 / Y 0.294 / Z 0.050.
- Check renders read at `three`, `front`, `top` (`/tmp/jared-gun-checks/`).

## Durable lessons (also in ARCHITECTURE.md §5.1)

- **The axis you stack along decides which face gets the steps.** Stacking in Z steps the side; the
  swoop wanted the side, so the fix had to vary the top edge along X.
- **Varying depth to fix the plan view corrugates the flank.** One depth, varying top edge, gets both.
- **"Flat on top" is a complaint about an edge, not a surface.** Read it as *the profile of the top
  edge* before reaching for taper or flare.
- **Make an eased rise eased.** Constant steps read as a ramp.
- **A flank-mounted part has three independent axes, and "more visible" only ever needs one.** Every
  FG 42 adjustment in this pass moved two at once, which is how four rounds of feedback produced a
  part that was right in protrusion and wrong in everything else. When a side-mounted part reads as
  too big, cut the **cross-section**, not the standoff — and check that no sub-part is taller than the
  part it is supposed to contain.