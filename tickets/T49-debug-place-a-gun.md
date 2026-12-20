# T49 — place any gun model into the warehouse; and the joint audit is not trustworthy

**Status: the drop action is BUILT (`e3c4d74`). The audit-parser fix is OPEN.**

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

## Part B — OPEN: `references/gun-joint-audit.py` cannot see most of what it audits

Asked "what is the issue with the joint audit?" while re-reading its output. The answer is
worse than the header's existing warnings, and it is now written into the script's own header
rather than only here.

### The parser silently drops repeated structure

The regexes want a bare quoted name and two flat numeric tuples:

```python
cube = re.compile(r"add_cube\(\s*'([^']+)',\s*\(([^)]*)\),\s*\(([^)]*)\)")
```

Every call that builds its name or measures itself from a variable therefore **never matches at
all** — it is not "parsed then skipped", it is invisible:

```python
add_cube('FS_Serr%d' % i, ...)                      # concatenated name
add_cube('HS_Col%d' % i, (cx, 0, (0.040+top)/2), (0.024, 0.040, top-0.040), ...)  # nested paren + variable
add_cube('SK_WireTop' + nm, (0.000, side, 0.158), ...)   # concatenated name + variable
```

Measured per builder, the losses are:

| builder | cube calls | seen | lost |
| --- | --- | --- | --- |
| build_skorpion | 12 | 8 | `SK_Mag%d`, `SK_MagBase`, `SK_WireLeg`, `SK_WireTop` |
| build_mp5 | 12 | 10 | `MP_Mag%d`, `MP_MagBase` |
| build_ak47 | 12 | 10 | `AK_Mag%d`, `AK_MagBase` |
| build_holster | 7 | 6 | `HS_Col%d` |
| build_five_seven / colt_python / p365 | 10 | 8 | the two serration/flute loops each |

**What is lost is exactly the repeated structure** — serrations, magazine segments, flutes, rail
slots, the holster's seven swoop columns, the Skorpion's wire-stock rails. Every builder loses
some, so every `comps` count in the output is computed over an incomplete part list.

### Which makes the four "isolated" findings suspect

| finding | verdict |
| --- | --- |
| `HS_Mouth` | **false positive.** Its body is `HS_Col%d`, invisible to the parser. The mouth is measured against a holster with no shell. |
| `SK_WireFront` / `SK_WireRear` | **false positive.** Welded to `SK_WireTop`/`SK_WireLeg`, also invisible. |
| `AK_Selector` | **unproven.** Has `rot=(0, 0, -22°)`; the script ignores `rot` entirely, so it measures an axis-aligned box the gun does not contain. |
| `P90_RearSight` "in `build_makarov`" | **attribution artifact.** `_p90()` is not a `def build_*():`, so its 94 lines fall inside the region attributed to the preceding builder. |

And the corollary: `build_p90` and `build_ps90` are 4-line wrappers with zero primitives, so
**the P90 and PS90 are never audited at all** — the two most recently reworked guns in the
catalog.

### Two more gaps

- `iso` only reports **singleton** components, so a floating subassembly of two or more parts is
  silent. `build_hellion` reports `2 comps` and names nothing.
- `build_mosin`'s `MN_BoltArm` / `MN_BoltKnob` are the one finding *not* explained by the above —
  but they sit beside an invisible `MN_Mag%d`, so check them by eye before acting.

### What a fix would have to do

1. Match on the call, not the name — parse the whole `add_cube(...)` argument list with a
   paren-balancing scan rather than `[^)]*`, which also fixes the nested-paren cases.
2. Evaluate the literal expressions (`top - 0.040`, `%d` formatting) rather than rejecting them,
   or at minimum **report the calls it could not read** so the count is not silently short.
3. Apply `rot` to the measured box, or exclude rotated parts from the verdict and say so.
4. Report every component that is not the largest one, not just singletons.
5. Treat `_p90` as part of the P90/PS90 rather than as filler between two builders.

The cheapest useful version is (2): **a tool that silently shortens its own input is worse than
no tool**, and the header's current warnings do not mention it at all.

---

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