# T49 — place any gun model into the warehouse; and the joint audit is not trustworthy

**Status: all three parts DONE. The drop action is built (`e3c4d74`); the joints were checked against the exported GLBs and the Glock 19\u0027s 1 mm slide gap is fixed.**

---

## Part A — BUILT: the gun viewer can drop a model into the world

The turntable (T39) answers "does this read as the right gun" on a pedestal, under studio
lighting, at whatever scale the viewer picks. It cannot answer "does it read at the scale
`GUN_SCALE` gives it, under the warehouse's own light, next to the other guns on the floor" —
and that is the question that matters, because the FG 42 has never been seen in play at all
(0.19% per gun, no pity timer by the user's call).

### What was added

- `Command`: `{ type: 'debugDropGun'; contentId: string; fouling?: number }`.
- `GameEngine`: resolves the id through `gunContentById`, clamps fouling to 0..1, and calls the
  normal `makeGun(id, { content, variant: null }, s.playerX, s.playerZ, false, foul)`. The gun
  arrives with content, value and a physics body like any other — nothing is special-cased in
  the renderer, so what you see is what a drop in play would look like.
- **It refuses rather than guesses.** `playerX`/`playerZ` are only set once the warehouse is
  entered, and dropping "somewhere" would be worse than saying why it could not:
  `Visit the warehouse first — the player has no position yet.`
- Gun viewer: **⤓ Drop \<label\> at my feet**, plus a fouling button cycling
  `clean (0) / stage 1 (0.3) / stage 2 (0.85)`. The presets exist so the T47 dressing — rust
  nodules at stage 1, stink motes at stage 2 — can be looked at deliberately instead of waited
  for.
- Rows with no `guns.json` entry are marked display-only and the button explains why.

### Why the id matching is not looser

The viewer lists **catalog archetype** ids (`gun-catalog.ts`, 21 entries); the warehouse
resolves a prop through **`GUN_CONTENT`** (`guns.json`, 17 entries) via `catalogStem()`. The two
do not share keys:

| archetype id | content id |
| --- | --- |
| `p90` | `fn_p90` |
| `ps90` | `fn_ps90` |
| `pistol` / `shotgun` / `ar15` | — (placeholders, content never issues them) |
| `holster` | — (a prop, not a gun) |

Matching by stem or by label would have silently produced a *different gun* rather than
failing, which is the worst available outcome. So `ViewerItem.contentId` is resolved against
`GUN_CONTENT` at construction and the drop is refused for the four that have none.

**This is a render-metadata split, not a bug** — `gun-catalog.ts` is display metadata (T39's
own note) and the placeholder archetypes are there to be looked at. But it means *any* future
feature that wants to act on a viewer selection has to go through `contentId`, not the id.

### Verified

`/tmp/drop-probe.mjs` (8 assertions) and `/tmp/drop-probe3.mjs` (6): drop adds a gun at the
player's exact position, the fouling preset reaches `rust`, the holster is refused with the
explanation, the panel's checkbox and `G` drive one signal, and the panel opens in the warehouse.

---

## Part B — CLOSED: the joints were checked, one real fault found and fixed

Asked "what is the issue with the joint audit?" while re-reading its output. The audit was
untrustworthy *and* the question underneath it was unanswered, so both got done.

### B1. Why the source audit cannot be trusted

`gun-joint-audit.py` parses the builder's `add_cube(...)` calls with a regex that wants a bare
quoted name and two flat numeric tuples. Every call that builds its name from a variable
(`'HS_Col%d' % i`, `'SK_WireTop' + nm`) or computes a dimension (`top - 0.040`) therefore
**never matches at all** — it is not parsed-and-skipped, it is invisible:

| builder | cube calls | seen | lost |
| --- | --- | --- | --- |
| build_skorpion | 12 | 8 | `SK_Mag%d`, `SK_MagBase`, `SK_WireLeg`, `SK_WireTop` |
| build_ak47 / mp5 | 12 | 10 | `AK_Mag%d`/`AK_MagBase`, `MP_Mag%d`/`MP_MagBase` |
| build_holster | 7 | 6 | `HS_Col%d` |

**What is lost is exactly the repeated structure** — serrations, magazine segments, flutes, the
holster's seven swoop columns, the Skorpion's wire-stock rails. Every builder loses some, so
every `comps` count is computed over an incomplete part list. That makes all four of its
"isolated" verdicts unusable:

| finding | verdict |
| --- | --- |
| `HS_Mouth` | false — its body is `HS_Col%d`, invisible; measured against a holster with no shell |
| `SK_WireFront` / `SK_WireRear` | false — welded to `SK_WireTop`/`Leg`, also invisible |
| `AK_Selector` | false — has `rot=(0, 0, -22°)`, which the script ignores; measured as an axis-aligned box the gun does not contain |
| `P90_RearSight` "in `build_makarov`" | attribution artifact — `_p90()` is not a `def build_*():`, so its 94 lines fall inside the preceding builder's region; and `build_p90`/`build_ps90` are 4-line wrappers with zero primitives, so **the P90 and PS90 are never audited at all** |

### B2. A tool that measures the thing that ships

`references/gun-joint-audit-glb.py` (new) reads each exported GLB, splits it into connected
islands of triangles, and reports any component that is not the largest one plus near-misses
in `[0.5 mm, 30 mm)`. The export is already resolved, so loop variables, `%d` names and
`rot=` are all baked in. Pure stdlib — `struct` + `json` + `zlib`, no Blender, no node.

Result on the shipped set: **all 17 guns and the holster are one connected component with no
near-miss.** The two placeholders (`ar15_placeholder`, `pistol_placeholder`) do have detached
parts; they come from `blender-asset-builders.py`, not this pass, and T46 left them alone.

### B3. The one real fault: the Glock 19's slide floated 1 mm over its frame

`GL_Slide` sat at z 0.103..0.133 and `GL_Frame` at 0.082..0.102. A 1 mm slab gap. **Fixed** by
growing the frame 2 mm upward (`0.092 ± 0.010` → `0.093 ± 0.011`, so its top now buries 1 mm
inside the slide) — bottom unchanged, silhouette unchanged.

The source audit had already said `glock19 … 2 comps` and named nothing, for two reasons that
are the durable part of this:

1. `iso` filters to **singleton** components, so a detached group of 2+ islands is silent.
2. Its near-miss test requires all three axes within 30 mm, so a slab gap — 1 mm along Z
   between boxes 170 mm apart along X — is never listed. Measured: per-axis separation
   `[0, 0, 1]` mm, test result `False`.

Rebuild verified byte-for-byte: of the 21 GLBs, **only `glock19.glb` changed** (the build is
deterministic). Glock dims unchanged at 0.190 × 0.032 × 0.146; 384 tris.

### B4. Two bugs in the new tool, both of which produced a confident green

Worth more than the fix, because the failure mode is the one AGENTS.md keeps warning about:

- `'indices' in attrs` — `indices` is a **sibling** of `attributes`, so the test is always
  false and the fallback walks the vertex list as if it were an index list: 468 "triangles"
  for a part with 264. Plausible-looking numbers throughout.
- `COMP = 5` used as a divisor — `round(x / 5)` buckets every vertex into a **5-metre** cell,
  welds the whole gun into one island, and reports "nothing is loose". Every gun showed 3–6
  islands instead of 15–27.

Both were caught by the triangle counts not adding up. **A geometry tool's first assertion is
that its own part count matches the exporter's** — the `EXPORTED … tris N` line the builder
already prints. Neither bug would have been caught by reading the code.

### B5. What is still not covered

AABB overlap is generous: a part that merely *nests inside* a neighbour's box counts as
connected. The Mossberg-class fault — two parts that overlap somewhere and still have a visible
hole where they meet — needs the per-interface check at the bottom of
`gun-joint-audit.py`, which is bespoke and was not generalised. The near-miss pass covers
anything with a real gap, so what remains uncovered is specifically *interpenetrating* parts
with a hole at the junction.

## Part C — also done in `e3c4d74`: coords off by default, with a real switch

The coords overlay (room, x/y/z, yaw/pitch, heading, front-door distance + tier, live
`fog`/`clear` hex) had been forced on by default while the front-door colour bug was open. It is
off now, and reachable two ways sharing one signal:

- `G` in the warehouse, as before;
- a 📍 checkbox in the debug panel.

That second route did not exist before, and the reason is worth keeping: the signal was a private
field on `WarehouseComponent`, and the panel is a **sibling** under `app.html`, so it had no way
in. It now lives in `DebugFlags` (`src/app/debug-flags.ts`, root-injectable). It deliberately does
**not** live in `GameState.debug`, which serializes with the save — a view toggle should not
survive a reload.

The panel's `phase === 'warehouse'` guard is removed. See ARCHITECTURE §4.1: a double press fires
the perf overlay twice, so the "conflict" it was protecting never existed.

## Open question carried forward

Does the no-brand-names question extend past the AR-15? **Settled as NO** — DESIGN.md now records
it as a per-gun call whose test is whether the model is generic (a pattern rifle over-specifies;
a Mosin-Nagant's name carries information). The remaining trademarked names are left as they are.