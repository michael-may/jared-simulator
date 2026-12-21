# T52 — half-height wood paneling on the warehouse walls

**Status:** ✅ done, and seen. "it looks good" — the wood tone, the height and the rules all
accepted in play.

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
continuous proud member catches a highlight along the whole run. **78 slabs** (39 fields +
39 rails).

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

## Which walls stay bare

> "make sure the non-main-work-room rooms just have the paneling on every wall; the storage room
> should have no paneling inside."

**Every wall in every room, except:**

- **the storage room** — bare on every face it owns;
- **the work room's east wall** — the wall the outside door is in.

The office and the sale floor share the east plane with the work room and **keep** their paneling,
so those two rooms have paneling on every wall like the rest of the building. `addFrontWall()` is
now built as five stretches instead of two, and only the two either side of the door pass
`panel: false`.

That also resolves the open question the first pass left: the bare/paneled transition on the east
plane now lands on the two corners where the z=−2 and z=12 dividers meet it, rather than
mid-plane.

### The rule is per-FACE and per-RANGE, not per-wall

A wall slab is shared by two rooms, so "no paneling in the storage room" cannot mean "no paneling
on the walls that touch it" — the dock would lose its side of the very slab. `panelRanges()`
subtracts the stretches of **one face** that look into a bare room, probing a point a hair off the
face to decide whose air is on it.

It is also per-range: one slab can cross several rooms. The north perimeter run spans storage, the
photo room and the office, and only its western end looks into storage — so it panels from x=−5
east, not x=−17.

Driven off `PANEL_BARE_ROOMS = ['Storage']` read against `ROOMS`, so the exclusion follows the room
if the map ever moves it.

## Verified — 10/10 + 13/13

`/tmp/panel.mjs` (form/height/collider/doorway) and `/tmp/panel2.mjs` (which walls).

`panel2.mjs` tests **storage sees no paneling** by asking whether any slab's extent overlaps the
storage rectangle — a storage-side slab sits 0.125 inside it, a far-side slab sits outside, so the
test is exactly the claim, and it does not reuse `panelRanges()`, so the implementation is not
grading itself. It also checks the neighbours **kept** their side (4 slabs on the dock face of
z=−2, 2 on the photo face of x=−5), so the rule relocated paneling rather than deleting it, and
walks all six remaining rooms asserting no wall is missing — Main Work Room alone reports `E` bare.

⚠ Both probes had an assertion bug of mine before they had a code bug, and both were the same
mistake: testing a slab's **centre** against a room. Panel runs are now split into ranges and one
slab spans several rooms, so the centre lands in the wrong room. Extent overlap is the correct
test. Photo Room and Cleaning / Mod read as "missing a wall" until that was fixed.

Also visual, under swiftshader: **storage reads bare** floor-to-ceiling, and the **dock shows the
cap rail running continuously across the slab it shares with storage**.

### `/tmp/panel.mjs` — 10/10

Run under **`--use-angle=metal`**, not swiftshader: the wood texture is one of the first canvases
`buildMap()` creates, and swiftshader silently blanks those.

- 38 panel fields, every one spanning world y **0 → 1.5** exactly
- 38 cap rails, every one **1.50 → 1.57**
- **0 slabs on the door stretch of the east wall** (z −2..12), and the wall itself is still there (5 slabs at x = 17)
- plank density **0.8333 per metre on every field**, i.e. constant across run lengths
- wood canvas actually drawn: `rgba(170,95,45,255)` (this is the swiftshader-trap check)
- collider differential: `blockedAt(0,-11.47)` is **true** and `blockedAt(0,-11.40)` is **false**.
  The stand-off boundary moved from z −11.5 to z −11.45, which only happens if the collider grew.
- **no paneling reaches into a doorway** — checked geometrically against `wallSpecs`, because
  `blockedAt()` at a gap centre is true regardless (the closed door leaf collides there) and has
  no discriminating power. The first version of this probe asserted gap-clear and failed for
  exactly that reason; the assertion was wrong, not the code.

## What was verified by eye, and what never can be

**The user has seen it and it looks good.** So the wood tone (`#aa5f2d`), the 1.5 m height and the
per-face rules are all accepted in play — including the two things no probe here could judge.

That is worth stating precisely, because it is the shape of every local claim in this ticket:
**no local setup produces correct textures *and* correct pixels.** Swiftshader blanks the
procedural canvases; Metal draws every canvas but renders black. My screenshots confirmed
*placement* only — band at the right height, rail on top, runs the whole wall, stops at the
doorways, storage bare — with the surface reading as an untextured dark band in both.

**The appearance was never verifiable locally.** The probes here grade geometry and the rules;
the eye graded the material. Both were necessary and neither was sufficient.

## Open

- ~~The exclusion's scope~~ — settled: every wall in every room except storage, and the work
  room's east wall. The office and sale floor keep theirs.
- ~~The height~~ — settled at 1.5 m. It is `CEIL_H / 2` because the brief said "half", and real
  wainscot is usually 0.9–1.2 m, but it reads right. Tuned by eye, not by number.
- Furniture that sits against a wall is now intersected by 5 cm of paneling. Not chased; invisible
  from first person in every case seen so far.