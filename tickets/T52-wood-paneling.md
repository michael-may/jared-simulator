# T52 — half-height wood paneling on the warehouse walls

**Status:** ✅ done, unjudged by eye.

## The ask

> "Let's try to add some half wood paneling to the walls (but NOT the wall where the
> outside door is in the main room)."

Two motives, and the second is the one worth remembering:

1. The white walls, the white ceiling and the near-white linoleum read as a **clinic**. A wood
   dado breaks the tallest plane in the building.
2. It hands the **CGA mode** a chromatic surface to land on. T51 measured the frame at 70.9%
   white 15 and 21.2% grey 7 — there was almost nothing for the palette to be *about*. A wood
   band is the first large surface in the building that is neither.

This also half-answers the parked "too clinical" note: the walls are no longer all wall.

## What was built

`WarehouseRenderer.ts` — paneling hangs off `wallBox()`, the one place every wall slab is made,
so it cannot drift from the walls as the map changes.

| constant | value | why |
|---|---|---|
| `PANEL_H` | `CEIL_H / 2` = 1.5 | **derived, not invented.** "Half the wall" means half the *visible* wall; `WALL_H` 5 is an occlusion height nobody sees. |
| `PANEL_T` | 0.05 | how far the field stands proud |
| `RAIL_H` / `RAIL_T` | 0.07 / 0.10 | the cap rail, proud of the field |
| `PANEL_PLANK_M` | 0.6 | real-world plank width; UVs are scaled by it |

Per wall run, **both faces**: a field slab 0 → 1.5 m carrying `woodPanelTexture()`, and a cap
rail 1.50 → 1.57 m. The rail is the piece that says *wainscot* rather than *brown stripe* — one
continuous proud member catches a highlight along the whole run. **76 meshes added** (38 fields +
38 rails).

The rail is deliberately **not** collided: it sits at 1.50–1.57 m, above the crouched camera
(`EYE_CROUCH` 0.95) and below the standing one (1.7), so no eye position can ever be inside it.

### The collider has to move with the paneling

`wallBox()` now grows its `wallBoxes` entry by `PANEL_T` **along the face normal only**. Without
this, a crouched camera at 0.95 m — which is *below* `PANEL_H` — ends up inside the slab, and
because the camera is a point it would see straight through the wood.

The run direction is untouched, so a doorway stays a doorway.

### The wood tone is computed, not eyeballed

A natural oak, about `rgb(150,110,70)`, folds to **CGA grey 8 at every light level** and would
read as a grey stripe in CGA mode — the exact failure T51 is about. `rgb(170,95,45)` folds to
**brown 6** at normal light levels. Base is `#aa5f2d`; the cap rail is `#7a4020`, darker so the
material break carries the read where shadow hides the geometry.

Dim light still folds to grey 8. That is the pipeline's known ceiling, not something a texture
can fix.

### UV scaling, or the planks stretch

`scaleU()` scales a `BoxGeometry`'s U by `len / 1.2` so one plank is 0.6 m on a 7 m run and on a
34 m run. V is left alone: every field is the same height and the texture is drawn to fill exactly
that height, so the grain never tiles vertically.

## The exclusion — and a judgement call in it

The front door is on the **east perimeter, x = 17**. `addFrontWall()` passes `panel: false`.

⚠ **This excludes the whole east run, z −12..19 — not just the work-room stretch (z −2..12) the
door is actually cut into.** The ask said "the wall where the outside door is in the main room",
which identifies the wall by reference, and a dado that stops mid-plane reads as a mistake. But it
is a reading, not a stated instruction, and it means **the office and the annex sections of that
same wall are bare too**. Narrowing it is one argument on each `wallBox()` call in
`addFrontWall()`.

## Verified — 10/10, `/tmp/panel.mjs`

Run under **`--use-angle=metal`**, not swiftshader: the wood texture is one of the first canvases
`buildMap()` creates, and swiftshader silently blanks those.

- 38 panel fields, every one spanning world y **0 → 1.5** exactly
- 38 cap rails, every one **1.50 → 1.57**
- **0 slabs near x = 17** — the front-door wall is bare — and the wall itself is still there (3 slabs)
- plank density **0.8333 per metre on every field**, i.e. constant across run lengths
- wood canvas actually drawn: `rgba(170,95,45,255)` (this is the swiftshader-trap check)
- collider differential: `blockedAt(0,-11.47)` is **true** and `blockedAt(0,-11.40)` is **false**.
  The stand-off boundary moved from z −11.5 to z −11.45, which only happens if the collider grew.
- **no paneling reaches into a doorway** — checked geometrically against `wallSpecs`, because
  `blockedAt()` at a gap centre is true regardless (the closed door leaf collides there) and has
  no discriminating power. The first version of this probe asserted gap-clear and failed for
  exactly that reason; the assertion was wrong, not the code.

## What is NOT verified

**Nobody has seen the wood.** No local setup produces correct textures *and* correct pixels —
swiftshader blanks the canvases, Metal renders black. The screenshots confirm placement (band at
the right height, rail on top, runs the whole wall, stops at the doorways) but the surface reads
as an untextured dark band in both. **The appearance is unjudged.**

Also unjudged: whether 1.5 m is the right height. It is half the ceiling because that is what
"half" said, not because it was tuned. Real wainscot is usually 0.9–1.2 m.

## Open

- The exclusion's scope (above) — whole east run or work-room stretch only.
- The height. 1.5 m is derived from the brief, not chosen.
- Furniture that sits against a wall is now intersected by 5 cm of paneling. Not chased; invisible
  from first person in every case seen so far.