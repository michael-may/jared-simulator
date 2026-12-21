# T54 — Room modularity for the delirium ladder

**Status:** todo — analysis only, nothing built · **Depends on:** — · **Found:** 2026-12-20
**Requested:** 2026-12-20 — *"we need the connected rooms to be modular, so we can flip their
positioning for the delirium ladder"* (full quote in **The ask** below)

## Checklist

Nothing is started. The first seven are decisions, not work — they gate everything after them,
and Q1 in particular decides whether phase 3 is cheap or expensive.

⚠ Item text here is ESCAPED, not rendered as markdown (tickets-web.mjs uses esc(), not md()),
so no ** or ` in these lines — they would show as literal asterisks and backticks.

- [ ] Q1 — May the layout change while the player is standing in a room, or only at a crossing? HIGHEST LEVERAGE: it decides whether a swap must fit inside the ~200-360 ms doorway window.
- [ ] Q2 — Does the player's stuff move with a hallucinated room? No means dispose-and-respawn; yes means real physics migration.
- [ ] Q3 — Is the Outside Place a module in the graph, or an exit edge with no module?
- [ ] Q4 — Does the delirium layout persist in the save? Also settles module-vs-slot for roomThresholds, which is keyed by room name.
- [ ] Q5 — Must the player be able to tell they are in a hallucinated room? Where on the legibility dial?
- [ ] Q6 — Are the eight modules distinct, or reused across slots? Reused means a room's identity is its contents, not its walls.
- [ ] Q7 — Four yaw states or true mirroring? An art constraint, so it must be settled before phase 1, not after.
- [ ] Phase 0 — A driver for door edge state (close/open/lock). Nearly free: DoorLeaf.box and roomThresholds already exist.
- [ ] Phase 1 — Room-local frames: convert PHOTO_POS, DESK_POS, the 24 light spots, couch/table and the buildCouch() AABBs into room-local. Derive the AABBs, do not retype them.
- [ ] Phase 2 — Walls become edges between rooms, unifying the WALLS table with the imperative perimeter calls.
- [ ] Phase 3 — Slot graph + layout permutation + the delirium driver.
- [ ] Phase 4 — Physics policy: dispose-and-respawn for changed rooms; migration only where continuity matters.
- [ ] Measure a one-room swap against the ~200-360 ms doorway crossing before building phase 3.

## Notes

<!-- dated notes the user adds in the ticket viewer land here -->

## The ask

> we need the connected rooms to be modular, so we can flip their positioning for the delirium
> ladder. the central room would stay the same, but we would want to be able to close doors,
> change what is behind each, or, potentially, even change what room is behind a user as they
> walk out. … we may need to mirror the room geometry if a room moves from one wall to another;
> rooms may clip through other rooms or spill into "the outside place". consider if we could use
> any engine tricks to achieve this, like portals or something, or if we should actually shuffle
> the rooms and their contents around the map. we'd have to make sure we didn't mess up physics
> objects contained in the rooms if we moved the rooms themselves

Delirium itself is designed but unbuilt (`DESIGN.md` §4.8; the only two mentions in code are a
reserved HUD row in `warehouse.component.ts:490` and the holster's "payoff needs the delirium
system" toast at `GameEngine.ts:1390`). So this is greenfield architecture, not a refactor of
something that exists.

---

## What the code actually is (measured, not assumed)

**1. The room graph exists but is not modular.** `ROOMS` (`WarehouseRenderer.ts:151`) is
`{name, x0, x1, z0, z1, color}` — bounds only. `WALLS` (`:857`) is a table of interior
dividers. **But the perimeter is not in that table** — it is six imperative `addWall()` calls
plus `addFrontWall()` (`:1948-1957`). The code already knows this is a fault and says so at
`:2067`:

> Recorded as built, not read back out of `WALLS`: the perimeter is a list of `addWall()` calls
> rather than table entries, and the annex doors only exist there. Reading `WALLS` alone silently
> gave those two doorways no leaf and no sign.

Two sources for one map is a divergence hazard that has already bitten once. Any module system
has to unify them or inherit the bug.

**2. Everything is world-anchored. There are no room-local frames.** This is the load-bearing
finding. Concretely:

| what | where | anchored to |
|---|---|---|
| photo room interact | `PHOTO_POS = [-1, -10.8]` | world |
| trading desk | `DESK_POS = [11, -8]`, `DESK_INTERACT = [10.7, -9.1]` | world |
| front door | `DOOR_POS = [16.8, 4]`, `DOOR_INTERACT = [15.6, 4]` | world |
| 24 ceiling lights | hand-typed per-room coordinate lists (`:2040-2048`) | world |
| desk collision blockers | two hand-written AABBs in `buildCouch()` | world |
| gun / package positions | `x`/`z` in engine state, Rapier bodies at world coords | world |

**3. The deepest coupling is engine-side, not render-side.** `OUTGOING_ZONE = {x0:7, x1:16.4,
z0:13.5, z1:18.4}` lives in **`GameEngine.ts:100`** and the 2D trading slot grid derives from
it (`STAGE_X0 = OUTGOING_ZONE.x0 + 0.8`, `STAGE_DX`, `STAGE_Z0`, `:104-106`). The stage-auction
check in `nearby()` tests the room by name string. So **moving the sale floor moves the slot grid
of the 2D UI**, through an engine constant. This is the one dependency that will surprise us.

**4. The scene is flat.** 32 × `this.scene.add(...)`; ~11 `THREE.Group`s, all for articulated
props (desk, stool, couch, gun, viewmodel), none for rooms.

**5. Doors already have exactly the seams this needs.** `wallSpecs` records every doorway as
built; `DoorLeaf` carries `key` (the two room names, **sorted**, so it does not depend on which
side you stood on), `names` **read from `roomAt()` sampled either side of the plane** rather than
hand-typed (`:1193-1197`), and `box` added/removed from `wallBoxes` while shut. `roomAt()` is a
pure function of world coords over `ROOMS` bounds, and `roomThresholds` gates rooms by name.
**So `roomAt()`, door naming, sign naming and room locks all already follow the data.** That is
the good news, and it is most of the reason "close doors" is nearly free.

**6. There is no partial rebuild path.** `dispose()` (`:1611`) frees the physics world and the
renderer wholesale; it is a teardown for `ngOnDestroy`. Nothing re-lays the map and keeps state.

---

## The three asks are one operation

Closing a door, changing what is behind a door, and changing what room is behind you as you walk
out are not three features. They are the **same mutation at three levels of permanence**:

```
layout = { slots: [SlotDef], edges: Map<edgeId, { open, closed, moduleA, moduleB }> }
```

- **close a door** → set `edge.closed`, add its collider. *Already implemented* as `DoorLeaf.box`.
- **change what is behind a door** → re-point `edge.moduleB` to a different module.
- **change what room is behind you as you walk out** → the same re-point, **timed to the crossing**.

Designing three mechanisms would be a mistake; designing one mutation with a timing parameter is
not. This is the main structural conclusion.

---

## Options assessed

### A — Real portal rendering (render the next room to a texture, draw it in the opening)

**Rejected, and decisively.** The cost is not the shader. It is that **a portal is for a space you
look at but do not enter, and the player walks into every room in this game.** Delirium's premise
is stepping through a door and finding a different building; a portal gives you a painted window
and then nothing behind it. Secondary costs: the existing swinging leaf and `wallBoxes` collision
assume a real wall; `SSAOPass` is already in the post chain and a portal needs independent depth;
and every doorway would need its own render target. High complexity, wrong mechanic.

### B — Literal shuffle: permute room contents across a fixed map

Cheapest to build, and the user's instinct is right that *something* has to move. But permuting
*contents* without permuting *footprints* is the clipping problem the ask anticipates, and the
`ROOMS` comment at `:157` shows this already biting once — the annex was "kept out of the core
footprint so the dock keeps its whole west half and the work room keeps its sort floor."

### C — Room modules with local frames + a slot graph (**recommended**)

Each room becomes a module built into a `THREE.Group` at a local origin; a layout assigns modules
to slots and sets edge state. All three asks become the one mutation above.

`buildDesk()` already demonstrates the required pattern: everything built in local coordinates
into one named Group, the group carrying position and yaw. Turning the desk was previously a
dozen negated hand-written offsets; that is the whole argument for local frames, at room scale.

**Cost, honestly: this is a real refactor.** The prerequisite is converting every world-anchored
constant in the table above into room-local. That is mechanical but wide, and it is where the
`buildCouch()` hand-written AABBs will have to be derived rather than typed (a trap already
logged twice).

---

## The three hard sub-problems

### Mirroring — offer rotations, not mirrors

The ask anticipates mirroring a room that moves from one wall to another. **Do not do this with a
negative scale.** A negative-determinant transform on a `THREE.Group` inverts triangle winding,
which makes faces cull inside-out and reads wrong under the directional light. If a module must
genuinely be mirrored, its geometry has to be **rebuilt**, not scaled.

The cheap alternative: author modules so that **four yaw states (0/90/180/270)** cover the
placement cases. Yaw is a safe transform. This also means modules should be authored roughly
rotationally-neutral, which is a constraint on art, not on code — worth deciding before the
refactor, because it is much cheaper to author a module that works at four yaws than to retrofit
one that does not.

Note the current rooms are **not** uniformly shaped: Loading Dock 12×14, Main Work Room 22×14,
Cleaning / Mod 10×7. A slot graph that assumes interchangeable footprints will overlap.

### Physics — do not migrate what a hallucination is going to destroy anyway

The ask flags this correctly. The code makes it easier than it looks:

> engine state stays authoritative for gameplay, physics owns where loose props *look* (`:984`)

So migration is: rewrite engine `x`/`z` by the room's rigid transform, then `setTranslation()` on
the body. `bodies` is a `Map<string, RigidBody>` keyed by gun/package id, so this is tractable.
Bodies must be **put to sleep first** or they will drift and interpenetrate on the next step.

But the cheaper answer for delirium specifically: **if the room behind the door changes, its
contents change with it, so dispose and respawn rather than migrate.** A hallucinated room that
faithfully preserves the guns you scattered last visit is not a hallucination. Migration is only
needed when the *same* room moves and continuity matters — and for this mechanic it should not.

**Do not `free()` the physics world to do this.** That is the expensive part; the GLBs are
already preloaded and cloned, so re-cloning props is cheap. Re-init the world and you pay for it
on every delirium step.

### Clipping and the Outside Place — the exit is not a room

The front door is an **exit edge, not a room-to-room edge**: `addFrontWall()` builds the east
perimeter with a glazed push-door gap at `DOOR_POS[1] = 4`, deliberately **not walkable**, with an
invisible collider at `{x0:16.7, x1:17.1}` because "the glass IS the barrier" and leaving it open
would let the player "walk out past x 17 into the void — the room containment stops at
`ROOMS.x1`, not at this wall."

So the edge model needs **three kinds**, not two:
1. interior (room ↔ room, may be open/closed/locked),
2. **exit** (room ↔ Outside Place, interaction-gated, `exitOutside` T06),
3. **sealed** (no door at all — the north row dividers and the annex divider currently have empty
   `doors: []`, deliberately, so neither the office nor the storage room can be used to cut across
   the photo room).

Also note the front door sits in the **Main Work Room's** east wall, and the work room is the room
the user says stays put. If the work room never moves, the exit edge never moves, which removes
the worst clipping case. Worth confirming as a design decision rather than assuming.

### The free hiding window (an actual engine trick, and not a portal)

At `DOOR_W = 1.8` and `MOVE_SPEED = 5` (sprint ×1.75 ≈ 8.75), crossing a doorway takes roughly
**0.2–0.36 s**, and the doorframe fills the view through it. That is a near-free occlusion window
in which to swap a room — **if the rebuild fits inside it.** That is a measurement to make, not an
assumption: build one room swap, time it, and compare against 200 ms. If the swap is slower than
the crossing, the options are (a) start the swap at the door *interaction* rather than the
crossing, (b) use the swinging leaf as the occluder, or (c) let it be seen, because delirium is
supposed to be noticed.

---

## Recommended shape

**C — modules + slot graph + one edge mutation — built in phases, cheapest first.** The point of
the phasing is that phases 0 and 1 are useful on their own and phase 0 is nearly free.

| phase | what | why it stands alone |
|---|---|---|
| **0** | A driver for door edge state. `DoorLeaf.box` and `roomThresholds` already exist; add "these edges are closed" and honour it. | "Close doors" is asked for independently of delirium, and it is testable today. |
| **1** | Room-local frames: convert `PHOTO_POS`, `DESK_POS`, light spots, couch/table, and the `buildCouch()` AABBs into room-local. Derive the AABBs, do not retype them. | Pure prerequisite. No behaviour change, so it is verifiable by a geometry probe alone. |
| **2** | Walls become **edges between rooms**, unifying `WALLS` and the imperative perimeter calls. | Fixes the documented two-sources fault regardless of delirium. |
| **3** | Slot graph + layout permutation + the delirium driver. | The actual mechanic. |
| **4** | Physics policy: dispose-and-respawn for changed rooms; migration only where continuity matters. | Only needed once 3 exists. |

Phase 1 is the expensive one and it is invisible. That is the phase to budget for.

---

## Open design questions — **these need the user's word, not my guess**

Per the standing rule I have **not** written any of this into `DESIGN.md`. Nothing here is settled.

1. **When may the layout change?** Only at a threshold/room crossing, or *while the player is
   standing in a room*? This decides whether a rebuild must fit inside a ~250 ms crossing window or
   can take a frame budget of several seconds. **This is the highest-leverage question** — it is
   the difference between phase 3 being cheap and it not being.
2. **Does the player's stuff move with a hallucinated room?** If not, physics is dispose-and-respawn
   and phase 4 largely disappears. If yes, we need real migration and sleep-first discipline.
3. **Is the Outside Place a module in the graph, or an exit edge with no module?** I have assumed
   exit edge, from `addFrontWall()`, but it is a design choice.
4. **Does the delirium layout persist in the save?** A layout that survives reload is game state;
   a transient hallucination is presentation. This also collides with the standing gotcha that
   **renaming a room key does not reach an existing save** — and `roomThresholds` and `roomLock()`
   are keyed by room **name**, so name-vs-slot becomes ambiguous the moment modules are permuted.
   Which does the save mean: the module ("this is a storage room") or the slot ("the north-west
   room")?
5. **Must the player be able to tell?** Full navigational legibility defeats delirium; total
   illegibility makes the game unplayable. Where on that dial, and is there a tell (light colour,
   sound, the CGA mode the user has already approved as a possible delirium effect)?
6. **How many modules, and are rooms reused across slots?** Eight distinct modules give a
   permutation space nobody will author. If modules are **smaller than rooms** and reused (the same
   "storage" module in three slots), that is a materially different art pipeline — and it means a
   room's identity is its *contents*, not its walls.

Also worth settling early because it constrains art rather than code: **four yaws or true
mirroring** (see above). Authoring for four yaws is cheap now and expensive to retrofit.

---

## What I did NOT do

No code changed, no build run, nothing committed beyond this ticket. The `WALLS`/`ROOMS`
structures are untouched. This is a proposal to be settled before it is specced or built.