# T54 — Room modularity for the delirium ladder

**Status:** todo — analysis only, nothing built · **Depends on:** — · **Found:** 2026-12-20
**Requested:** 2026-12-20 — *"we need the connected rooms to be modular, so we can flip their
positioning for the delirium ladder"* (full quote in **The ask** below)

## Checklist

Q1–Q7 are SETTLED (2026-12-21) — see "The seven answers". Item text here is ESCAPED, not rendered
as markdown (tickets-web.mjs uses esc(), not md()), so no ** or ` in these lines.

- [x] Q1 — visibility-gated, not crossing-gated. A room may move with the player inside if their back is to the door or it is shut.
- [x] Q2 — contents must not be lost; slight positional drift is fine. Dispose-and-respawn DECLINED.
- [x] Q3 — Outside Place stays static; the door may change on the ladder, not the map location.
- [x] Q4 — the layout persists to the save, deliberately, to minimise bugs.
- [x] Q5 — no explanation or tell required. Out of scope.
- [x] Q6 — eight modules, one per room; contents never move between rooms.
- [x] Q7 — yaw, not mirroring. Settled.
- [x] Q8 — labels reflect what is actually behind the door; WRONG labels are a deliberate low-delirium effect. Room FUNCTION is fixed even as location drifts.
- [x] Q9 — layouts are authored, not shuffled, so the variation space is small by construction. My drift concern dissolves.
- [x] ⚠ RESOLVED by Q8: function is fixed under drift, so name-keyed state (roomThresholds, roomLock) is stable and the save-compat worry was unfounded.
- [x] ⚠ RESOLVED by Q9: authored layouts, bounded by construction. No drift bound needed.
- [x] ⚠ SETTLED: the five are Office / Photo / Storage / Cleaning / Outgoing; dock + work room (+ the front door) stay fixed. Everything becomes 11x10.
- [ ] Derive OUTGOING_ZONE from the sale floor's bounds instead of a constant — the 2D stage grid follows it, and nearby() tests the sale floor by name.
- [ ] Apply the 11x10 map re-plan: 5 ROOMS bounds, 3 WALLS planes, annex outer wall z 19->22, office light pair off x=6.
- [ ] ⚠ SUPERSEDED, kept for the record: which four rooms? Three one-wall divider edits give three PAIRS (11x10, 12x12, 11x7); a single four-room group needs the north row widened to 36 m.
- [ ] Apply divider edits B (z -2 -> 0) and C (x 5 -> 6) - both are free, no lights or constants move.
- [ ] Apply divider edit A (x 3 -> 6) - costs two office ceiling lights + re-check PHOTO_POS/DESK_POS.
- [ ] ⚠ NEW, from the footprint measurement below: fixed-slot permutation is GEOMETRICALLY IMPOSSIBLE (exactly one legal assignment, the identity). Choose between (a) authored whole-map floor plans and (b) local re-partition at a doorway.
- [ ] Measure a one-room swap for cost. Frequent swaps (Q1) have to be cheap, and reversible.
- [ ] Phase 0 — door edge-state driver (close/open/lock). Nearly free: DoorLeaf.box and roomThresholds already exist.
- [ ] Phase 1 — room-local frames: convert PHOTO_POS, DESK_POS, the 24 light spots, couch/table and the buildCouch() AABBs into room-local. Derive the AABBs, do not retype them.
- [ ] ~~Phase 1.5 — fix the slots~~ DEAD: there are no footprint classes. See the measurement below.
- [ ] Phase 0.5 — wrong door labels as a delirium effect. CHEAPEST THING IN THIS TICKET and needs no room modularity at all: sign text is already derived from roomAt(), so a lie is a one-knob override.
- [ ] Phase 2 — walls become edges between slots, unifying the WALLS table with the imperative perimeter calls.
- [ ] Phase 3 — layout permutation + the visibility oracle that gates it.
- [ ] Phase 4 — physics AND engine-state migration, player carried. No longer optional.
- [ ] Phase 5 — serialise the layout to the save + migrate pre-existing saves.

## Notes

<!-- dated notes the user adds in the ticket viewer land here -->

- 2026-12-21: 1. The layout may only change while a player is unable to see inside or outside a room. The room's location may change even if they are inside it if their back is to the door or the door is closed.
2. Yes, it's okay if the position changes slightly, but the contents of the room must not be lost.
3. The outside place is static for now. We may want to adjust the door as part of the delirium ladder, but not the actual map location.
4. Yes, it should persist to minimize bugs especially.
5. No, an explanation shouldn't be required.
6. I don't understand the questions. The rooms should count as their own modules and shouldn't shift contents between others.
7. I'm not married to a specific implementation. Yaw is acceptable if it works well, same with mirroring (but it sounds like mirroring is best avoided)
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

### ~~The free hiding window~~ — SUPERSEDED by answer 1, but the measurement still matters

⚠ Answer 1 replaced this: the gate is a continuous visibility predicate, not a crossing event.
The crossing numbers below are still worth measuring, because frequent swaps have to be cheap.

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

## The seven answers — SETTLED 2026-12-21

| # | question | answer | consequence |
|---|---|---|---|
| 1 | when may the layout change | only when the player cannot see inside or outside a room; a room may move even with the player inside it, if their back is to the door or the door is shut | **not a crossing window — a continuous visibility predicate.** Supersedes the "free hiding window" framing below. |
| 2 | does the player's stuff move | position may drift slightly, but contents must not be lost | **dispose-and-respawn is DECLINED.** Real migration, and phase 4 stays. |
| 3 | Outside Place | static for now; the *door* may change on the ladder, not the map location | exit edge, not a module — my assumption was right. Doubly anchored: it is also in the work room, which does not move. |
| 4 | does it persist | yes, "to minimize bugs especially" | the layout **is game state**. Needs serialising and a migration for pre-existing saves. |
| 5 | must the player be able to tell | no, an explanation shouldn't be required | no tell UI. Drops out of scope entirely. |
| 6 | modules distinct or reused | "the rooms should count as their own modules and shouldn't shift contents between others" | **8 modules, one per room, contents never cross rooms.** My reuse question was not the right question. |
| 7 | yaw or mirroring | not married to it; yaw acceptable, mirroring "sounds like best avoided" | **rotations, not mirrors.** Settled, matches the winding-order argument above. |

---

## What the answers change, including where they overrule me

### DECLINED: dispose-and-respawn

I recommended that a changed room's contents be destroyed and respawned, on the argument that a
hallucination faithfully preserving the guns you scattered last visit "is not a hallucination."
**The user overruled it: contents must not be lost.** Recorded because it was my recommendation and
it is now wrong, and the next person should not re-derive it.

The relief in the answer is the phrase *"it's okay if the position changes slightly."* So the
requirement is **no loss, not exact preservation** — migration can clamp to the nearest legal
position rather than solve for the true transformed pose. And because engine state is authoritative
and physics only owns where props *look* (`:984`), the thing that must be rewritten is the engine's
`x`/`z`; a mesh left in the wrong place is a bug, a missing `x`/`z` is **a gun deleted from the
save**. Sleep the bodies first or they interpenetrate on the next step.

### Q1 replaces my crossing-window model with a visibility oracle

I framed the hiding opportunity as a ~200–360 ms doorway crossing. That is now wrong in an
important way: the constraint is not "at the crossing" but **"whenever no doorway is watchable."**
The predicate is continuous and much more permissive — back to the door, door shut, or the doorway
outside the camera frustum. Three.js can test that per frame against a `Frustum` built from the
camera, cheaply, against each doorway centre.

Two consequences I did not have before:

- **Swaps become frequent, not rare.** A player walking around with their back to a door offers a
  swap opportunity constantly. So swaps must be cheap, and must be **reversible** — a layout that
  can only move one way degenerates within a session.
- **The map drifts over a session.** Which leads to the risk below.

### Q1 + Q2 together force the slot graph — harder than what I wrote above

Moving a room while keeping it *connected* is impossible if rooms translate freely: R's doorway
stops lining up with its neighbour's. So the only coherent model is:

> **Slots are fixed in the world. Modules occupy slots. A "room move" permutes which module sits in
> which slot.** The slot's walls, doorways and edges never move — only what is *behind* the door.

This is stronger than the "slot graph" I proposed, because I had not committed to slots being
fixed. It also reconciles every answer: edges always line up; "change what is behind a door" is a
re-point; contents travel with the module (Q2/Q6); the player, if inside, travels with it and does
not fall into the void or into a stranger's room.

**And a footprint constraint falls out of it.** Modules cannot permute freely, because the rooms
are not the same shape: Loading Dock 12×14, Main Work Room 22×14, Cleaning / Mod 10×7. Putting the
work room in the cleaning-room slot is exactly the clipping the ask anticipated. So **permutation
is within footprint-compatible slots**, and the layout table needs a footprint class per module.
The work room — the biggest, and the one the user says stays put — anchors the graph.

### ⚠ The risk these answers create, and it is not resolved

**Two existing systems are spatial, and room permutation breaks both.**

1. **The delivery/logistics workflow.** `ROOMS` says of the current arrangement: *"the office now
   sits over the sale floor beside the front door, and the storage room sits over the loading dock
   — crates go dock → storage without crossing the work room."* That adjacency is the design. If
   storage moves, the route the game teaches is meaningless.
2. **The savings-ladder room locks.** `roomThresholds` gates Storage / Photo Room / Cleaning-Mod by
   **name**. With modules as the identity (Q6), the lock travels with the module — which is
   coherent, but means "unlock Storage" no longer tells the player *where to go*.

Also unresolved: does a persisted, drifting layout need a **bound**? Over hours of play the building
could become unrecognisable, and the player has tasks that depend on finding rooms.

**This is why nothing has gone into DESIGN.md yet.** The seven answers are settled, but they
collide with two designed systems, and speccing the collision away would be exactly the
half-remembered intermediate state the workflow norms warn against.

---

## Two more answers (2026-12-21), and a measurement that kills my proposal

### Q8 — labels, and function is fixed under drift

> are you asking if the labels should move? … yes, the label should reflect what's actually
> behind the door, generally, but incorrect labels would be a good, subtle delirium effect for
> the lower end of the scale. the functionality of the room should remain fixed even if their
> location drifts.

**Two things fall out, and the first one is free.**

Door signs are **already derived from the map.** `buildDoors()` samples `roomAt()` either side of
every gap (`:1193-1197`) precisely so labels "cannot drift from the map the way a hand-typed label
table would." So *"the label should reflect what's actually behind the door"* is not work — it is
existing behaviour, and it will follow any layout change for free. (It does have to be **re-derived**
when the layout changes; `buildDoors()` runs once.)

Which makes **wrong labels the cheapest delirium effect in the whole design.** A lie is a deliberate
divergence between the derived name and the displayed text — a small override, one knob, and it
needs **none of the room modularity**. It is the low rung of the ladder and it is nearly free while
the high rung is a refactor. Worth building first for exactly that reason.

**Second: identity is function, not position.** Storage is functionally Storage wherever it is. That
retires a worry I raised: `roomThresholds` and `roomLock()` are keyed by room **name**, and since the
name denotes the *function*, the savings-ladder locks are **stable under movement** and the
save-compat problem I flagged does not exist. The delivery workflow's *route* (dock → storage
adjacency) is lost when the map changes, but its *function* is not, and per this answer that is
accepted.

### Q9 — authored, not shuffled

> we don't have that many rooms or positions for them, so, even if each room randomly shuffles
> behind any of the doors, we don't have an infinite number of variations to choose from

Right, and this **dissolves my drift concern** — though for a reason neither of us stated. If the
layouts are **authored** rather than generated, there is no drift at all: the layout is a *function
of the ladder rung*, and there are exactly as many as we write. Bounded by construction, no cap
needed. My "the building could become unrecognisable over a session" was a worry about random
shuffling, which is not what this is.

### ⚠ The measurement: fixed-slot permutation is impossible

I claimed the fix for the clipping problem was to permute modules among **footprint-compatible**
slots. I computed it instead of asserting it, and **there are no footprint classes — all seven
rooms are differently shaped, and the plan is rigidly packed.**

| room | w × d | area |
|---|---|---|
| Main Work Room | 22 × 14 | 308 |
| Loading Dock | 12 × 14 | 168 |
| Office | 14 × 10 | 140 |
| Storage | 12 × 10 | 120 |
| Outgoing (sale floor) | 12 × 7 | 84 |
| Photo Room | 8 × 10 | 80 |
| Cleaning / Mod | 10 × 7 | 70 |

**Zero congruent pairs**, even allowing a 90° rotation. And the packing is not merely tight, it is
*forced*: two slots are traps — Cleaning / Mod's 10 × 7 hole takes **only** Cleaning / Mod, and
Photo Room's 8 × 10 takes only Photo Room or Cleaning / Mod. Enumerating every legal assignment with
the work room fixed gives **exactly one: the identity.** Every room is already in its only possible
slot.

So **"permute modules among fixed slots" is dead**, and phase 1.5 as I wrote it is dead with it.
There is no cheaper middle path where the walls stay put and the contents swap.

**That leaves two real options, and this is the decision that is still open:**

- **(a) Authored whole-map floor plans.** The partition itself is part of the layout; a delirium
  rung selects a different plan and the building is regenerated. Compatible with Q9 (a handful of
  authored plans) and with Q8 (function fixed, so the same rooms appear in different places).
  Expensive — it makes **phase 2 (walls become data) the critical path**, not phase 1.5 — but it is
  the only option that actually moves a room.
- **(b) Local re-partition at a doorway.** Leave the plan alone and change only the space behind
  one door, rebuilding that stretch of wall. Cheap, and it delivers *"change what room is behind a
  user as they walk out"* literally, but it cannot deliver *"flip their positioning"* — nothing
  travels far.

**Recommendation: (a), with (b) as the low rung.** The delirium ladder wants a graded effect, and
(a) and (b) are the two ends of it — a doorway that leads somewhere wrong is subtle, a building
whose floor plan has changed is not. That also matches Q8's own framing, where wrong labels are the
bottom of the ladder.

⚠ Under (a) the layout is a **floor plan**, not a permutation, so the thing to author is a small set
of plans (probably 3–5) rather than a module table. That is a content-authoring question with an
art cost, and it is the largest remaining unknown in this ticket.

## Making the map easier to swap — three one-wall edits

You proposed extending the main room or shrinking Outgoing and the Office. **Both of your specific
suggestions are exactly right**, and each one independently creates a swappable pair. Computed, not
eyalled:

| divider | move | result | cost |
|---|---|---|---|
| Photo / Office, **x 3 → 6** | 3 m | both **11 × 10** | 1 wall; 2 office ceiling lights fall outside and need moving |
| Storage / Loading Dock, **z −2 → 0** | 2 m | both **12 × 12** | 1 wall; **nothing else moves** — every light, the door at x −1, all stay put |
| Cleaning / Outgoing, **x 5 → 6** | 1 m | both **11 × 7** | 1 wall; **nothing else moves** — `OUTGOING_ZONE` x 7…16.4 already fits inside 6…17 |

Each is a single `WALLS` entry plus the `ROOMS` bounds it implies, and `roomAt()` follows
automatically because it reads `ROOMS`. Room *names* don't change, so `roomThresholds` and the
savings-ladder locks are untouched.

**Edit B and edit C are essentially free.** Edit A costs two ceiling lights (the office pair at
x = 6 lands exactly on the new divider) plus a re-check of `PHOTO_POS` and `DESK_POS` — the desk at
x 11 stays inside the office either way, and both doors stay inside their room's new span.

### Why this matters more than it looks

Congruence is what converts *"regenerate the whole floor plan"* into *"move a room."* Every pair
above is a room you can actually swap without redrawing the building — which is the difference
between phase 2 being the critical path and it not being.

### The five-room plan: everything 11 × 10

Settled target: **Office, Photo Room, Storage, Cleaning / Mod and Outgoing** all swappable; the
**Loading Dock** and the **Main Work Room** (and therefore the front door / Outside Place) fixed.

The five live in **two separate bands** — the dock and work room sit between them — so all five must
share one footprint while each band tiles independently. North band holds 3, annex holds 2, so the
footprint width must divide both 34 and 22, and the two band depths must be equalised. Enumerating
every candidate, **11 × 10 is the only one that creates no dead space**:

| footprint | north band | annex band | verdict |
|---|---|---|---|
| **11 × 10** | 34×10 → **33×10** (−1 width) | 22×7 → **22×10** (+3 depth) | **wins** — no dead space, annex width unchanged |
| 11 × 7 | 34×10 → 33×**7** (−3 depth) | 22×7 unchanged | leaves a 34×3 dead strip above the dock |
| 12 × 10 | 34×10 → **36**×10 (+2) | 22×7 → **24**×10 (+2, +3) | both bands overhang the work room's fixed east wall |
| 12 × 7 | +2, −3 | +2 | same overhang, plus dead space |

```
Storage          x -17..-6    z -12..-2     11x10
Photo Room       x  -5..6     z -12..-2     11x10
Office           x   6..17    z -12..-2     11x10
Cleaning / Mod   x  -5..6     z  12..22     11x10   (annex 3 m deeper)
Outgoing         x   6..17    z  12..22     11x10
Loading Dock     x -17..-5    z  -2..12     FIXED
Main Work Room   x  -5..17    z  -2..12     FIXED
```

Verified: no overlaps; **every** ceiling light, `PHOTO_POS`, `DESK_POS`, all three band doors, the
whole `OUTGOING_ZONE` rect and the front door land inside the room they belong to. The only thing
that falls outside is the **office light pair at x = 6**, which lands on the new Photo/Office
divider and needs moving (≈ 8.5 / 14.5).

**Permutation space: 5 rooms in 5 slots = 120 arrangements** — far more than anyone will author,
which is fine, because per Q9 the ladder picks *authored* layouts rather than enumerating.

### What it costs in code

- 5 `ROOMS` bounds, 3 `WALLS` planes (Storage|Photo −5→−6, Photo|Office 3→6, annex divider 5→6),
  the annex outer wall z 19→22, and one ceiling-light pair.
- **`OUTGOING_ZONE` must become derived, not a constant.** ⚠ This is the one that matters. It is a
  fixed world rect in `GameEngine.ts:100` that the **2D stage-slot grid derives from**, and
  `nearby()` tests the sale floor **by name**. Move the sale floor to another slot and the grid stays
  at the old coordinates, inside whatever room now occupies them — the player stages auctions in the
  wrong room with no error. Making it a function of the sale floor's bounds is contained, but it is
  the engine coupling this whole ticket has been circling, and it now has to be paid.
- Room **names** don't change, so `roomThresholds`, the savings-ladder locks and every save are
  untouched.

### ⚠ But three pairs is not one group of four

The pairs have **different footprints** (11×10, 12×12, 11×7), so they don't merge into a single
four-room swap group. And a genuine 4-room group can't be reached by divider moves alone:

- Office + Photo + Storage + Dock cover **508 m²**, and 508/4 = **127, which is prime** — so at the
  current total area the only four-way split is four 1×127 rooms. The group area has to change.
- Their combined region is **L-shaped**, not a rectangle, so no grid tiling applies at all.
- The cheapest concrete four-of-a-kind: **widen the north row to 36 m** (three 12×10 rooms — and
  **Storage is already 12×10**, so it doesn't move) and take the **dock down to 12×10**, which frees
  a 12×4 strip that the main work room could absorb. That is the only reading of *"extend the main
  room"* that produces four congruent rooms, and it changes the building's outer footprint.

**Which four rooms did you have in mind?** If it's Office/Photo/Storage/Dock, the three-divider route
gets you two pairs and the four-group needs the widening above. If it's a different four, the
arithmetic changes and I should redo it.

## Revised phasing

Phase 4 is no longer optional. Phase 1.5 is dead — see the measurement — and phase 2 is now the critical path.

| phase | what | change from before |
|---|---|---|
| **0** | Door edge-state driver (close/open/lock) | unchanged — still nearly free |
| **0.5** | **Wrong door labels.** Needs no modularity: sign text is already derived from `roomAt()`, so a lie is a one-knob override. | **new**, and the cheapest rung of the ladder |
| **1** | Room-local frames; derive the `buildCouch()` AABBs | unchanged |
| ~~**1.5**~~ | ~~fix the slots with footprint classes~~ | **DEAD — there are no footprint classes; exactly one legal assignment exists (the identity)** |
| **2** | Walls become data; the floor plan becomes a layout input | **promoted to critical path** — under option (a) the plan itself varies |
| **3** | Layout selection + the visibility oracle that gates it | trigger is a per-frame predicate, not a crossing event |
| **4** | Physics + engine-state migration, player carried | **no longer optional** — Q2 declined dispose-and-respawn |
| **5** | Serialise the layout to the save + migrate pre-existing saves | unchanged, from Q4 |

Phase 4 is no longer optional. Phase 1.5 is dead — see the measurement — and phase 2 is now the critical path.

| phase | what | change from before |
|---|---|---|
| **0** | Door edge-state driver (close/open/lock) | unchanged — still nearly free |
| **1** | Room-local frames; derive the `buildCouch()` AABBs | unchanged, still the expensive invisible phase |
| **1.5** | **Fix the slots.** Slots become data with footprint classes; walls and doorways belong to the slot, contents to the module | **new**, and forced by Q1+Q2 |
| **2** | Walls become edges between slots, unifying `WALLS` with the imperative perimeter | unchanged |
| **3** | Layout permutation + the **visibility oracle** that gates it | the trigger is now a per-frame predicate, not a crossing event |
| **4** | **Physics + engine-state migration**, with the player carried | **no longer optional** — Q2 declined dispose-and-respawn |
| **5** | Save serialisation of the layout + migration for pre-existing saves | **new**, from Q4 |

## What I did NOT do

No code changed, no build run, nothing committed beyond this ticket. The `WALLS`/`ROOMS`
structures are untouched. This is a proposal to be settled before it is specced or built.

---

## Step 1 done: `OUTGOING_ZONE` derived from the room (`91b01c3`)

The sale-floor rect existed **twice as hand-typed copies** — the renderer's `ROOMS` entry and the
engine's `OUTGOING_ZONE` staging patch. They agreed, but the bug one level down (the stage grid
derived from a rect that no longer matched the patch, which teleported staged guns into the wrong
room) makes this exactly the duplication a map edit must not inherit.

`GameEngine` now exports `SALE_FLOOR` (the room rect) and `outgoingZoneIn(room)` — a pure function
applying **asymmetric** insets (the patch starts 2 m off the left wall to leave an aisle for walking
guns in). The renderer's `ROOMS` entry spreads `SALE_FLOOR`. A function rather than a constant,
because under the layout system the sale floor will move and per-room computation is the shape that
needs no further change. **Verified**: `/tmp/probe-outgoing-zone.ts` 14/14 and `/tmp/zone3.mjs` 3/3
(`stageGun` now lands a gun at 7.8 / 14.3, inside the zone).

**Three of my own probe assertions were wrong before the code was wrong** — all engine behaviour I
assumed instead of read:

- zone *size* is not invariant — the insets are absolute, so a deeper room yields a deeper patch.
  The invariant is the **inset**, not the extent.
- `freshState()` starts at `version: 0`, but `migrate()` bumps it (it reads **2**).
- `stageGun` **refuses a gun that is not carried**, and returns a `fail` rather than throwing — so
  the probe had to `pickupGun` first. A direct `stageGun` looks like a no-op, not an error.

And the boot timeout was a red herring: `curl` of the served bundle confirmed the new code was live
(`outgoingZoneIn` ×2, `SALE_FLOOR` ×4) before I believed anything else, per the stale-`ng serve`
rule. The app simply needs >30 s to boot under swiftshader.

---

## Phase 2 done: the walls are data (`cc2de93`, `55cb0e7`)

**The overhead door first** (`cc2de93`). The map never said where shipments come in —
`DELIVERY_ZONE` (-15..-7 x 0..10) already spawns crates inside the dock but nothing on the wall
explained it. Front of the building is east, so the dock's back wall is the west perimeter at
x = -17. `buildOverheadDoor()` puts a roll-up door there: 7 slats with real shadow gaps, jambs,
header, weather seal. **Non-functional** — no gap cut, no collider change, nothing interactive.
An opening would be a second way in and would need an invisible collider like the front door's.

The west perimeter split at z = -2 so only the dock's section goes bare; Storage keeps its dado.
`addWall()` gained a `panel` flag, and `wallBox()` now gates the collider's `PANEL_T` growth on
it too — an unpainted wall has no dado standing off its face, so the collider would otherwise
claim 5 cm that is not there.

**Then phase 2** (`55cb0e7`). Before, the interior was a table (`WALLS`) and the perimeter was
seven imperative `addWall()` calls plus a hand-written `addFrontWall()`. "The map" existed in two
places and the perimeter was the half nobody could read — the same split the earlier door-sign bug
fell into.

`WallRun` now describes a run, with three fields that did not exist before: `openings` (a gap with
NO leaf and NO sign), `panel`, and `seal`. `INTERIOR_WALLS` + `PERIMETER_WALLS` hold every wall and
`buildWalls()` is the only thing that turns a row into geometry.

**`addFrontWall()` is deleted.** It was `addWall()` by hand. Once `addWall()` could cut a gap
without registering a leaf, all of it folded into three ordinary east runs, the middle carrying
`openings: [DOOR_POS[1]]`, `panel: false`, `seal: true`.

### Verified behaviour-preserving

`/tmp/wallsfp.mjs` fingerprints the SHIPPED scene and was captured before and after by stashing:
**35 colliders, 31 wall slabs, 38 panel slabs, 38 rails, 6 leaves, 12 signs — all byte-identical**,
including the seal collider's exact rect. `wallSpecs` grows 14 → 17, which is the point: the east
runs now record themselves, and leaves/signs stayed 6/12, so the extra three specs minted **no**
spurious doors.

### Two things review would not have caught

- **`buildWalls()` was defined but never called.** Replacing the imperative block with a comment
  deleted the calls without adding the call. `ng build` was silent. The fingerprint read 4 colliders
  and 0 wall slabs. This is the second time a comment-bounded replacement has done this.
- **A total mesh count is useless as a regression signal here.** Two runs of the *same* build gave
  636 and 652 meshes, because starting stock is seeded at random. Only the structural fields are
  comparable; a count is not one of them.
