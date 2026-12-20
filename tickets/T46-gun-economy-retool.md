# T46 — Gun economy retool: catalog, grades, filthy opening, severe fouling

**Status:** done — content, economy, opening pile, T38 model wiring, fouling visuals
**Blocked-on:** nothing (T38, previously a separate blocked ticket, is folded in here)

## What was asked

Replace the placeholder gun items with the seventeen models from the Blender pass and
figure out how they fit the economy. Rarity scales with max sell price. Sell prices near
real-life MSRP. Full-auto and/or historically significant guns (the FG 42 named) at an
extremely low drop rate and the most valuable thing in the game. A plan for showing
fouling — progressive rust/grime, per material.

## What landed

### One content file, not two

`prototype/src/assets/game/guns.json` — identity, economy grade, MSRP anchor, material,
`fullAuto`, and the FG 42's variants. Read through `prototype/src/engine/gun-content.ts`,
the only reader.

`render/gun-catalog.ts` was **not** deleted, but it is no longer a second catalog: it holds
the viewer's render metadata and must not carry prices. ⚠ If a future change adds a price
or a grade there, it has reintroduced the drift this ticket removed.

### Grades and rarity

| Grade | Name | Drop weight | Guns |
| --- | --- | --- | --- |
| 1 | Surplus | 100 | Makarov PM, Mosin-Nagant, Mossberg 500, SIG P365 |
| 2 | Common | 40 | Glock 19, BCM Recce 16, AK-47 |
| 3 | Collector | 12 | FN Five-seven, Uzi, CMMG Banshee, Springfield Hellion, FN PS90 |
| 4 | Restricted | 3 | Colt Python, FN P90, HK MP5, Skorpion vz. 61 |
| 5 | Relic | 0.3 | FG 42 |

A grade's weight is split evenly across its members, so grade *totals* equal the authored
weights. Catalog total ≈ 155.3.

**FG 42 = 0.1932% per gun, ~1 in 518.** No pity timer, by explicit decision — it will
usually never fire in a session. Do not "fix" this by raising the weight; see
*Decisions* below.

### The FG 42's secondary roll

Reproduction 88 / Original 12, rolled at spawn:

| Variant | baseValue | msrp |
| --- | --- | --- |
| Reproduction | $14,000 | $16,000 |
| Original | **$110,000** | $90,000 |

### Prices are compressed, not literal

`msrp` is flavour shown to the player; `baseValue` is the in-game 100% price. A
true-to-life FG 42 ($40–80k+) is **15× the entire progression ladder** (top rung $3,000),
so the curve is compressed by grade and the FG 42 is the single deliberate exception.

### The fouling penalty

`RUST_VALUE_LOSS` 0.8 → **0.95**: a fully fouled gun keeps 5% of clean value.

⚠ **Bug found and fixed:** `RUST_VALUE_LOSS` was declared at `GameEngine.ts:80` and its
formula was documented in `types.ts`, but `gunValue` computed `const clean = 1 - gun.rust`
— the constant was never used. A fully fouled gun therefore sold for **exactly $0**, not
the documented 20%. The doc comment described code that did not run.

### The opening situation

`seedStartingStock()` replaces the three day-1 crates in `newGame`:

- **26 loose guns**, `rust = 1.0`, scattered across the loading dock and spilling into the
  work room, ids prefixed `start-`
- **14 pieces of floor debris**
- **no packages**

Shipments in `tick()` are now gated: while `startingStockLeft()` is true, one crate every
`TRICKLE_DAYS` (4); once the opening stock is cleared, the normal daily cadence resumes.

## Decisions made, and why

- **One fouling number, per-material appearance.** The user confirmed this. Stainless
  never turns red, polymer never goes grey. Material is presentation, never mechanic.
  This *extends* the settled "single unified fouling bar" in §4.2 rather than reversing it.
- **The cleaning room is not a hard lock.** Asked whether cleaning should be gated on the
  $3,000 Cleaning/Mod rung; decided **no**. Baseline supplies stay available everywhere
  (cap 0.25) and the rung lifts the cap. Hard-locking at $3,000 with a 95% penalty needs
  ~200 guns to reach the rung — arithmetically dead, not hard.
- **Fouling-hides-provenance was proposed and DECLINED for now.** The idea that a dirty
  FG 42's repro/original identity is only revealed by cleaning it is still on the table;
  it is not built.
- **P90 is `fullAuto: true` and outranks the PS90** (grade 4, $3,400 vs grade 3, $2,600)
  even though the PS90 has a higher MSRP. Rarity tracks *value*, and the P90's value is
  the higher one; the select-fire flag is the in-fiction reason.

## Verification

`npx ng build` clean (3 pre-existing warnings). Targeted probe `/tmp/probe-t46.ts`
(25 assertions, all green): grade weights sum to the authored values, members within a
grade equally likely, every catalog gun reachable, FG 42 under 0.5%, variant roll 12% ±
0.5%, `RUST_VALUE_LOSS` wired in (fouled = 5%, clean = 100%), 26 loose fully-fouled guns
at start with no crates, debris present, every starting gun carries a real catalog id.

Two traps worth keeping:

- **Don't test a variant roll through `rollGun()`.** At 0.19% the FG 42 appears ~386 times
  in 200k draws, where sampling noise alone is ±1.6% — wider than any sane tolerance, so
  the test measures dice. Roll `rollVariant` directly.
- **Old saves need a `contentId` migration.** `loadSlot` spreads `...loaded`, so pre-T46
  guns load with `contentId: undefined` and TypeScript does not catch it. Repaired
  deterministically to the catalog entry whose `family` matches the placeholder — *not*
  randomly, so the same save reloads to the same guns.

## Added after the first pass: the pile, T38, and the fouling visuals

### The opening pile is heaps, not scatter (reviewed)

The first pass scattered across `DELIVERY_ZONE` widened by 6 m, which put guns at
**x −2.5 and z 16.8** — straight through the Dock|Work-room wall at x −5 and 4.8 m past
the south wall. The dock is `x −17..−5, z −2..12` (`WarehouseRenderer.ts` `ROOMS`).

Now: **five heaps** at a 0.7 m radius, everything clamped to `DOCK_INNER`, and clear of
both doorways (Dock|Storage at −11,−2 and Dock|Work-room at −5,5) so the player is never
boxed in on arrival. 34 guns, 14 debris clustered round the same heaps.

Two things the screenshots taught that the numbers did not:

- **A wide radius reads as scattered sticks, not a pile.** 1.15 m spread 34 long thin
  objects into a cloud. At 0.7 m they overlap into tangles, which is what a pile looks like.
- **Uniform radius, not uniform area.** `r = R * random()` puts more guns per unit area
  near the centre; `sqrt(random)` would even it out into a cloud.

### T38 — the warehouse draws the real models

`loadGunGlbs()` loads all 17 catalog GLBs **plus** the three placeholders, keyed by
`glb` stem. `makeGunProp` resolves by `Gun.contentId`, falling back to the placeholder
family for a legacy gun or a failed fetch. Physics half-extents are now **measured from
the resolved GLB's bounding box** instead of a three-entry table — the table could not
express 17 different guns.

### Fouling visuals

`render/gun-fouling.ts` — pure data, no Three.js, so it probes headlessly. One rust
number in, a per-material look out, three stages. The renderer clones **materials per gun
instance** (`clone(true)` shares them, so tinting one gun would have tinted every gun
drawn from the same GLB) and only rewrites colours when the **stage** changes, not every
frame.

Measured in the running warehouse, same gun, same geometry:

| | `Gun_Blued` colour | roughness |
| --- | --- | --- |
| clean (`rust 0.05`) | `0x555961` cool steel | 0.25 |
| fouled (`rust 1.0`) | `0x957257` rust brown | 0.65 |

**Plus per-mesh roughness jitter.** A uniform roughness bump makes a fouled gun look
uniformly *matte* — coated rather than dirty — so the stage bump is spread across meshes
(`foulingRoughnessJitter`): ±0.07 at stage 1, ±0.17 at stage 2, so heavy fouling reads as
rougher as well as darker. Hashed off the mesh index, never `Math.random()` per frame —
a fresh random value every frame would shimmer. Clamped to `[base, 1]` so a jitter can
never polish a material below its own cleanliness.

**Brief copy fixed:** "SORT THROUGH THE PILE OF BOXES" → "SORT THROUGH THE PILE". There
are no boxes at the start any more (T46 opens on loose guns), so the old line described
stock the player would never see. ⚠ The lines around it are still stale — "More are showing
up all the time" predates the trickle — and are left for a pass that rewrites the briefing.

## Traps found the hard way

- **Chromium's disk cache served a stale bundle, and it looked like a code bug.** 17 of
  20 GLBs never fetched, `glbsReady` stuck false, and `loadGunGlbs.toString()` reported
  the *current* source — so every code-side check said the code was fine. Only
  `CDP Network.setCacheDisabled` fixed it. **A probe that reports behaviour the current
  code cannot produce must check what is actually being served before it checks the code.**
- **`done()` clears `gunMeshes` and they only come back on the next `sync`.** Pre-existing,
  but with 20 GLBs the window is longer: guns can pop out and back in when loading
  finishes. Not fixed here — flag it if a playtest sees it.
- **Two probe invariants were wrong, not the code.** "Stainless stays neutral" also
  demanded `g >= b`, which a cool-toned stainless base fails correctly. And heavy rust is
  a **hue** change — pulling dark blued steel toward orange can *raise* luminance, so
  "ruined is darker" is the wrong invariant for `oxidising` and would have us fix correct
  rust. Stainless/wood/polymer do darken monotonically; oxidising is asserted on red
  dominance instead.
- **The test caught a real tint bug.** A "grey-brown" tarnish target of `(0.31,0.29,0.26)`
  pushed red above green on stainless — the one thing that family must not do. Now neutral.

## Not done

- **The pile has only been looked at from two poses** with placeholder-then-real models;
  whether 34 guns in five heaps reads as *abandoned* rather than *tidied* at 2 m is a
  playtest question.
- **`START_GUN_COUNT`, `TRICKLE_DAYS`, heap positions and radii** are invented prototype
  numbers, unplaytested.
- **Fouling has three stages but no intermediate blend** — a gun crosses stage boundaries
  in a visible step. Smoothing is a follow-up if the pop reads badly.
- **The FG 42 has never been seen in game.** At 0.19% per gun it will usually not appear
  in a session; verifying it needs a forced roll.
### Post-commit fix: the carried viewmodel showed the wrong gun

Reported with a screenshot: HUD read `CARRYING MOSIN-NAGANT FOUL 100%` while the gun in
hand was the AR-15 placeholder.

`syncCarried()` resolved the model with `gunGlbs.get(carried.model)`. `Gun.model` is the
**placeholder family**, so every gun was carried in its family's grey box — the catalog
resolution T38 added to `makeGunProp()` was never applied to the viewmodel. Two different
code paths drew "the gun in your hand" and only one of them knew about `contentId`.

`tintCarried()` had diverged the same way: it kept the old uniform `RUST_TINT` lerp, so a
carried gun looked nothing like the same gun lying on the floor. Both now go through one
`cloneGunMaterials()` + `tintGunFouling()` pair, with each material's clean colour and
roughness stored in `mat.userData` instead of a side map — the side map could only ever
describe world props, which is *why* the carried path drifted.

Verified on a Mosin-Nagant at 100% fouling, per material:

| material | clean | fouled | family behaviour |
| --- | --- | --- | --- |
| `Gun_Metal` | `76797e` cool steel | `9b7961` rust brown | oxidises ✓ |
| `Gun_Wood` | `9e734d` | `7b634e` dry, greyed | greys, does **not** rust ✓ |
| `Gun_WoodDark` | `865d3f` | `715c4a` | greys ✓ |

**Second bug found while verifying.** `syncCarried()` cached the mesh by gun id alone, so a
gun picked up during the few seconds GLBs take to arrive kept its grey box **for the rest
of the session** — the cache never upgraded. The key is now `id@source`, so it rebuilds when
the resolved source changes. GLB loading took 3–11 s across runs under swiftshader, so this
window is easy to hit in normal play.

**Also:** long guns were oversized in hand (a 1.24 m Mosin at 1.2× ran off both frame edges).
`VIEWMODEL_MAX` caps the longest axis at 0.62; pistols never reach the cap.

⚠ **Not fixed, and not diagnosed:** the same screenshot showed the gun in two disconnected
chunks. I first assumed near-plane clipping and measured it — in camera space the whole gun
sits between z −0.69 and −0.33, well past the 0.1 near plane, so **clipping is ruled out**.
The cause is still unknown. Do not "fix" it via `VIEWMODEL_MAX`; the comment in the source
says the same.

### Viewmodel framing and pile rotation (playtest feedback)

**"The Mossberg is a bit disconnected from the frame."** The report came with a screenshot
showing the gun as three separated chunks, which I had previously mis-attributed to
near-plane clipping. Measured properly this time:

- The GLB is solid — all five primitives overlap along X (`-0.338..0.664`, `-0.320..0.430`,
  `-0.040..0.730`, `-0.004..0.680`, bead `0.713..0.719`). No gaps in the model.
- Rendering the carried mesh with the room hidden shows one continuous shotgun. The
  "chunks" were the gun against a bright wall, not missing geometry.
- The real defect was framing: at `(0.28, -0.22, -0.55)` the Mossberg projected to screen
  **x 0.53..1.13**, a sixth of it off the right edge, floating mid-screen.

New pose `(0.26, -0.36, -0.72)` / rot `(0.12, -0.6, 0.22)`. Verified by projecting every
vertex of every gun to screen space — mossberg 0.53..0.96, mosin 0.50..0.88, recce
0.53..0.98, makarov 0.58..0.69, glock19 0.57..0.71, **all in frame**, nearest vertex
−0.48..−0.66 against a 0.1 near plane.

⚠ Two probe invariants were wrong before this number was trustworthy, and both produced a
false "7 OVERFLOWS": the near-plane test tracked the *farthest* vertex instead of the
nearest, and screen Y was read as image-space when it is camera-up (0 = bottom). Check
which end of an axis you are measuring before calling something broken.

**Pile guns looked uniform.** Gun bodies are dynamic with axis-aligned cuboid colliders, so
every gun spawned facing the same way and settled the same way. `Gun.rot` (yaw, radians) is
now set at creation and applied to the rigid body at spawn — physics owns the mesh transform
from then on, so the body is the only lever. Yaw only: a pitched or rolled gun would
intersect the floor it rests on. Y-rotation also leaves the collider's vertical offset
`(0, hy*G, 0)` untouched, so the box still matches the visual. Measured: 34 guns → 21
distinct 15° buckets, spread 0.7°..359.9°.

Pre-T46 saves have no `rot`; readers default to 0 (`gun.rot ?? 0`) rather than migrating,
since the field is purely cosmetic.

---

## OPEN — fouling does not read as dirty (T47 candidate)

Playtest: *"I can see it, but I'm not sure it reads as dirty. We might have to brainstorm
something — maybe an overlay model or some geometric pieces we can remove with the cleaning."*

### Why the current tint doesn't land

The fouling system is working as built — steel rusts brown, wood greys, roughness spreads —
but it fails at three specific things:

1. **It is uniform.** Every surface of a material gets the identical tint. Real grime is
   patchy and collects where a gun can't reach: the feed ramps, under the handguard, around
   the ejection port. A uniform brown is "painted brown", not "dirty".
2. **The silhouette never changes.** A clean gun and a ruined gun are the same shape.
   Nothing about the *outline* says corroded.
3. **Cleaning has no visible payoff.** Scrubbing moves a colour back. The player cannot see
   progress, which cheapens the single most time-consuming task in the game — and under the
   0.95 penalty that task is *the* limiter.

Point 3 is the one that matters most mechanically. The fix should make grime **countable**.

### Options

**A. Rust nodules at the joints** *(recommended)* — small dark boxes clustered at part
boundaries, count driven by the existing stage number: 0 clean, ~5 at stage 1, ~12 at
stage 2. They are removed as `rust` falls, so scrubbing visibly strips them off. Fits the
all-boxes aesthetic exactly. Placed **procedurally in the renderer** from each mesh's
bounding box with a deterministic hash, so it needs no per-gun authoring pass in Blender —
17 guns would otherwise each need hand-placed grime.

**B. Residue in the crevices** — dark boxes inside the receiver / around the ejection port,
appearing only at stage 1+. Cheap and very readable, because it is where dirt actually
collects. Complements A rather than replacing it; A alone would still leave the insides clean.

**C. Grime decal patches** — flat blotch planes scattered on surfaces, scaled by stage.
Reads as patchiness but risks z-fighting and needs surface-orientation work per part.

**D. Crust shell** *(the "overlay model" idea)* — one low-poly crust mesh per gun at ~1.02×,
fading out as it is cleaned. Rejected as the primary: it needs transparency, which is the
most expensive and ugliest thing to do in this renderer, and a shrink-wrap crust tends to
read as a second object rather than dirt on the first.

**E. Vertex-colour blotches** — pre-baked patch pattern in the GLBs, revealed by fouling.
No extra geometry, but needs a Blender pass over 17 models, and at box-level vertex density
the blotches would be single-face blocks. Blocky *might* fit the aesthetic, but it is the
most expensive option for the least control.

### Recommendation

**A + B**, both driven by the one fouling number we already have, so price and appearance
stay locked together (the settled rule: material is presentation, one number drives money).
The payoff to test is that **cleaning becomes legible** — the player watches nodules come
off rather than watching a colour drift.

Open questions before building:
- Do nodules go on **every** gun, or only oxidising ones? Stainless showing rust nodules
  would break the per-material rule that is already settled.
- Should nodules be **removed in order** (visible progress per scrub) or fade by count?
- Cost: ~10 pieces × 34 opening guns ≈ 340 extra meshes in the dock. Needs a perf check
  before committing; instancing may be required.

### ⚠ The fouling stage breaks and the cleaning cap do not compose (found while speccing T47)

Answers to the three T47 questions turned up a conflict that has to settle first.

`FOUL_STAGE_BREAKS = [0.34, 0.67]` and `CLEAN_CAP_BASELINE = 0.25`. **The baseline cleaning
floor sits *below* the first stage break.** So a gun cleaned with the free water-and-paper-
towels lands at 0.25 fouling = **stage 0 = visually spotless**, while `gunValue` still
charges it `0.25 × 0.95 = 23.75%` off. The player sees a clean gun and gets paid 76% with
nothing on screen explaining why.

That is precisely the illegibility the nodules are meant to fix, reintroduced by the numbers.
It also contradicts DESIGN.md §4.4.1: *"a baseline water-and-paper-towel wipe can only get
so deep; professional solvents reach near-full clean."* With the current breaks, baseline
reaches *fully* clean and better tools would change **nothing visible at all** — 0.25 → 0 is
stage 0 either way.

**Proposed fix:** move the breaks so the baseline floor lands inside stage 1 — e.g.
`[0.12, 0.5]`. Then a baseline-cleaned gun reads *lightly soiled* with a few nodules still
on it, and only the solvent tier reaches spotless. That composes with the spec's intent
instead of arguing with it. One-line change, but it moves a settled-looking number.

**Correction to an earlier claim of mine.** I previously recorded that "the $3,000
Cleaning/Mod rung lifts the cap". **It does not — that was never implemented.**
`cleanGun` uses `CLEAN_CAP_BASELINE` unconditionally; `roomThresholds["Cleaning / Mod"]`
gates the *door*, not cleaning capability. So there is currently no tool tier in code at all
— only tier 1, always available. The consumable ladder is spec (§4.4.1) but unbuilt.

This matters for the "auto-clean the rest once they have the tools" ask: the mechanic exists
**in the spec** as the cleaning-supply ladder, not as a room unlock, and §4.4.1 explicitly
settles that upgrades buy *better consumables, not the ability to clean*. Wiring it to the
$3,000 room instead would contradict that.

### Mossberg barrel gap, wood furniture, and the load-position bug

**I was wrong that the Mossberg was solid.** Having ruled out the model earlier, I checked
again and the barrel *was* detached: `MB_Barrel` starts at x 0.110 while `MB_Receiver` ends
at x 0.100 — a 10 mm void above the magazine tube. My earlier evidence was invalid: I read
"all five primitives overlap along X" as continuity, but **a primitive's bounding box is the
union of its disjoint parts**, so overlapping ranges prove nothing.

Two automated passes also missed it, which is worth recording:

1. An X-interval sweep reported "no gap" — the **mag tube** spans 0.100..0.620 and bridges
   the interval even though the barrel above it does not.
2. A 3D AABB union-find also reported 1 component — the **forend** (0.230..0.370) overlaps
   both barrel and mag tube and ties them together.

The check that works is asking whether the **barrel's rear face meets the receiver's front
face**. `references/gun-joint-audit.py` is now the durable version of this, with that
limitation written into its header so the next person does not trust a "1 comp" result.

Fixed by burying the barrel 40 mm into the receiver (0.060..0.670), the mag tube likewise,
and running the stock 30 mm *into* the receiver instead of stopping at its face — the old
joint was a touching plane, which is the "a corner clip is not a joint" trap.

**Wood furniture:** stock and forend moved `polymer` → `wood`, pump ridges → `darkwood`. The
synthetic stock read as a modern tactical gun rather than the field 500.

**Loading a save dropped you in the office holding a grey slab.** Two independent causes:

- `pos` is renderer-owned (`SPAWN` derives from `DESK_INTERACT`, the trading desk) and was
  **never in `GameState`**, so the save had no idea where the player was. Now `playerX` /
  `playerZ` are optional state fields the renderer writes each frame and restores once on
  sync. Optional rather than initialised by `newGame` because the dock coordinates belong to
  the renderer and the engine has no business knowing them.
- `loadGunGlbs`'s `done()` cleared `gunMeshes` but never re-synced, so the carried viewmodel
  kept its grey fallback box indefinitely — `syncCarried` only re-resolves when `sync()`
  runs, and nothing guarantees that. Confirmed: `glbsReady: true` with a 1-mesh unnamed
  grey box still in hand. `done()` now re-syncs, which also closes the pre-existing "props
  vanish and wait for the next state event" pop.

Verified round-trip: save holding a Mossberg in the warehouse → reload → position restored
exactly, carried mesh `Gun_Blued`, 6 meshes, scale 1.6.

**Bigger guns (provisional):** `GUN_SCALE` 1.3 → 1.6, and the carried gun now uses that same
scale instead of being shrunk to fit the frame (`VIEWMODEL_MAX` deleted). Long guns running
off screen in hand is accepted deliberately. Physics re-checked at the new collider sizes:
34 bodies, nothing launched, y span 0..0.35 over 12 s.

### ⚠ Open from the joint audit — not fixed

`references/gun-joint-audit.py` flags isolated parts on five guns: **MN_BoltKnob** (Mosin),
**HS_Mouth** (holster), **SK_WireFront/Rear** (Skorpion), **AK_Selector**, and a part named
**P90_RearSight inside `build_makarov`** — which looks like a copy-paste leftover and is
suspicious on its own. Some may be legitimate (a wire stock need not touch), but each needs
looking at rather than assumed.
