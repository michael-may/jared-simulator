# T39 — Debug turntable for the GLB assets

**Status:** ✅ done (2026-12-19) · **Family:** tooling

## What

The eight real gun models from T29–T36 and the holster from T37 are built, exported and fetching
with a 200 — and **have never been looked at**. Nothing in the game spawns them (T38 owns that),
so the only way to answer "does the Mosin read as a Mosin" was to open Blender.

Add a turntable inspector to the debug panel so any asset in the catalog can be spun, framed and
measured without leaving the app.

## Scope

- A small WebGL canvas in the debug panel, off by default (it opens a GL context and runs a render
  loop, and the panel is also mounted over the DOS terminal).
- Rows for the nine built assets **plus the three placeholders**, so "built" can be compared against
  "shipping" rather than remembered.
- A readout of the model's real dims and triangle count, taken off the loaded GLB — not typed into a
  catalog, because a number in a comment goes stale the moment someone edits a mesh.
- Drag to rotate, a spin toggle to hold a pose.

## Not in scope

Spawning any of this into the warehouse, or changing `GunModel` / `GUN_COLLIDER` / `GUN_NAMES`.
That is T38, and it is blocked on a content decision. This ticket deliberately stops short of it.

## Done when

- [x] `src/render/gun-catalog.ts` holds the nine archetypes + the three placeholders in one place.
- [x] `src/app/debug/gun-viewer.component.*` renders every row, measures it, and reports a load failure
      loudly instead of showing an empty canvas.
- [x] Debug panel scrollable, so adding the viewer cannot push rows off the bottom of the screen.
- [x] `ng build` clean; targeted Playwright probe green.

## What was built

`gun-catalog.ts` is inventory only — `family` says which placeholder a model stands in for, and the
comment says out loud that it is **not** wired to the game. `GunViewerComponent` reads GLBs through
`preloadGlb` and **clones**; `takeGlb` would be the wrong call even though it is the cache's other
front door, because it is consume-once and a viewer click would empty the entry the boot preloaded,
making the warehouse re-fetch and re-parse the asset on arrival.

Three things the probe caught that reading the code would not have:

- **The panel had no `max-height`.** It is anchored at its top edge and grows downward, so the viewer's
  canvas + 12 rows put the last rows below a 720 px viewport with no way to reach them. Now
  `max-height: calc(100vh - 130px); overflow-y: auto`.
- **The turntable measured the box mid-spin.** `Box3.setFromObject` returns a *world-space* box, so
  measuring a model the auto-spin had already turned returned its rotated envelope — the Mosin
  measured `X 29.6 / Z 122.9`, axes swapped. Fix is two lines and both matter: reset the pivot
  rotation **before** measuring, and call `updateMatrixWorld(true)`, because writing `rotation` only
  marks it dirty and the world matrix still holds the old spin until the render loop walks the graph.
  Symptom was "the first asset looks right and every one after it does not".
- **Framed on the longest 3D dimension instead of the screen extents.** Every gun is long along +X and
  the camera looks down −Z, so the length is screen *width*; fitting `max(size)` pushed the camera so
  far back the Mosin filled a fifth of the frame. Fit vertical and horizontal separately — the panel is
  ~2:1.

Also: the canvas background had to leave the panel's near-black. Every black polymer here sits at 0.085
base colour, so against `#101216` the receiver and barrel vanished and only the tan grip was visible —
a viewer whose job is reading silhouettes. Mid grey (`#6b7280`) makes both the dark guns and the wood read.

**What it found immediately:** the Colt Python's grip was a single 3.8 × 9.4 cm slab raked 17°, which
reads as a flat plank hanging off the frame — the one thing a Python is not. Reworked into five
segments with a progressive rake and a varying thickness (flare, waist, butt flare); see T30.

## Left for a human

Whether the eight silhouettes read at *warehouse distance and warehouse lighting*. The turntable is a
clean mid-grey pedestal, not a dim concrete room; T38 is what would answer that.
## Rework 2 (2026-12-19) — the turntable was showing the wrong flank, and that manufactured two bug reports

After the FG 42's magazine was moved to the gun's left side it was **reported as still wrong**. The
model was right. The viewer was not:

**The glTF export mirrors Y.** Blender is Z-up, glTF is Y-up, and the remap is `glTF.z =
−Blender.y` (with `glTF.y = Blender.z`) — verified off the FG 42's accessor min/max rather than
assumed: the mag at Blender y −0.028..+0.081 comes out as glTF z **−0.083..+0.028**. The camera here
sits at glTF **+Z** looking down −Z, so **the default pose is the gun's right flank, always**, and
every left-flank feature is hidden behind the receiver on first load. Dragging reaches the far side,
but only by fighting a live auto-spin — and a part that reads as absent for three seconds reads as
missing.

Three changes:

- **⇋ flip button**, snapping to an absolute **three-quarter** of the chosen flank. Not a dead-on
  flank: a side-mounted part is foreshortened to its own face in profile, which is precisely how a
  protruding magazine reads as "a block under the receiver".
- **The readout names the flank.** "Is this part on the left?" was otherwise unanswerable from the
  image, because nothing said which side was facing you. The status is composed by `writeStatus()`
  rather than written once — the first version left the label reading "right" while showing the
  left, which is the same class of bug as the check-render labels in T41.
- **Held by default instead of auto-spinning.** A live spin makes "which side is this?" unanswerable
  and any label stale within a second. The default pose is now the same three-quarter `flip()`
  returns to, so the readout's "¾" is true on first load.

**Rule out of it: never decide which side a part is on from a render — read the GLB accessor
min/max.** [`references/glb-bounds.mjs`](references/glb-bounds.mjs) prints them straight off the JSON chunk, no dependencies.
