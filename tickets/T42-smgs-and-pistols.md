# T42 — FG 42 magazine, four SMGs, three more 9mm pistols

**Status:** done · **Blocked on:** — · **Touches:** `references/blender-gun-model-pass.py`,
`prototype/src/render/gun-catalog.ts`, 7 new GLBs, `fg42.glb`

## The ask

> "the magazine should stick out a bit more on the FG 42, per the reference pictures" … and add an
> MP5, an Uzi, a Škorpion, an AK-47, and several small 9mm pistols (which pistols is your call).

## 1. FG 42 magazine — 53 mm → 69 mm proud

The T41 fix turned the mag on its side and got it onto the **left** flank, which was correct, but it
still read as a bulge pressed into the receiver rather than a magazine hanging off it. The side
offset was the wrong number: the receiver flank is at y +0.017 and the mag only reached y +0.070,
so 53 mm of a 64 mm-tall part was buried.

| Part | before | after |
| --- | --- | --- |
| `FG_MagHousing` | loc y 0.026, dims y 0.040 | loc y 0.030, dims y **0.046** |
| `FG_Mag` | loc y 0.050, dims y 0.062 | loc y **0.058**, dims y **0.078** |
| `FG_MagBase` | loc y 0.050, dims y 0.066 | loc y **0.058**, dims y **0.082** |

Mag now spans y 0.019..0.097 → **69 mm proud** (measured 71 mm off the GLB). The housing still
bridges 21 mm inside the receiver, so the joint is a clip, not a kiss. FG 42 is now
1.170 × **0.127** × 0.186, 604 tris, 42 KB.

## 2. Seven new models

Which pistols was left to me: **Glock 19, SIG P365, Makarov PM**. Chosen so the three plus the
existing Five-seven and Python do not read alike — the Glock has no rail, no external hammer and no
optic (the Five-seven has all three), the P365 is the only micro-compact, and the Makarov is the
only one with an exposed hammer.

| File | Dims (m) × z | Tris | KB | The tell, and what the first attempt got wrong |
| --- | --- | --- | --- | --- |
| `makarov.glb` | 0.149 × 0.035 | 436 | 30 | blunt slide, exposed hammer, round guard, maroon grips |
| `p365.glb` | 0.154 × 0.032 | 408 | 28 | micro-compact, serrations at **both** ends |
| `glock19.glb` | 0.190 × 0.032 | 384 | 27 | slab slide, trigger-face lever; **13° of rake read as a 1911**, now 8° |
| `uzi.glb` | 0.334 × 0.049 | 632 | 40 | shallow box, mag out of the grip floor; **first pass was 0.080 m tall with the mag a 0.11 m post** |
| `skorpion.glb` | 0.336 × 0.046 | 500 | 35 | long low receiver, tall wood grip, wire stock folded over the top |
| `mp5.glb` | 0.720 × 0.053 | 644 | 42 | long forend, near-straight mag; **grip and guard were 0.07 m forward of where the photo puts them** |
| `ak47.glb` | 0.838 × 0.071 | 540 | 37 | banana mag curving forward, wood furniture; **50° arc → hook, now 28°** |

All seven follow the existing conventions: metres, +X is the muzzle, one joined mesh, origin at the
grip base, `check_floating()` clean on every export.

## 3. Harness fixes found on the way

- **`render_check` cropped every pistol.** `ortho_scale` covers the frame's larger dimension, so at
  560×360 a tall pistol was cut at muzzle and mag floor — and the crop read as a modelling fault
  until the framing was checked. Now `span = max(max(spans) * 1.15, spans[2] * 1.15 * w / h)`.
  The vertical term is **w/h**, not h/w; the first attempt had it inverted and produced an identical
  crop.
- **Floaters `check_floating()` did not catch**, found by eye on the renders: the Makarov's hammer
  boss 8 mm behind the slide (hidden because the *spur*'s bbox overlapped the boss's), and all three
  pistols' trigger guards clear of the frame but overlapping the grip's envelope. **The net is only
  as good as the pairing.**
- **Magazine arcs are placed, not eyeballed.** `AK_Mag*`/`MP_Mag*` now sit on a real arc of radius
  R at `(x0 + R(1−cos a), z0 − R sin a)` with rotation −a about Y.

## 4. Catalog

`GUN_ARCHETYPES` goes from 9 to 16 entries, re-sorted shortest-first so the viewer's row order
matches the table above. The holster prop stays last. Nothing is wired to the game — that is
still [T38](T38-gun-catalog-wiring.md), still blocked on the same content decision.

## Verification

- `references/blender-gun-model-pass.py` runs clean end to end; **zero** non-touching islands
  across all sixteen assets.
- `npx ng build` clean (3 pre-existing warnings).
- `/tmp/probe-t43.mjs`: **19 rows** in the turntable, every one loads and measures, **20/20 model
  fetches 200**, no console errors. Dims in the status line match the table above.
- Check renders reviewed against `/tmp/jared-gun-refs/` for all seven, plus the in-viewer shots
  (`/tmp/gv-t43-*.png`) which is a mid-grey pedestal, not warehouse lighting.

## Still open

- **Warehouse eyeball.** These are turntable reads. A strap and a paddle stop reading at 2 m, and
  so will the Škorpion's wire stock; that needs a playtest under warehouse lighting.
- **T38**, unchanged.