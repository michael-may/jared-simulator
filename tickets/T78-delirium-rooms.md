# T78 — Delirium room swap

**⚠ STATUS: DISABLED AND ABANDONED.** `ROOM_SWAP_ENABLED = false` in `GameEngine.ts`; the debug buttons
are gone; the automatic roll is not reached. The helpers stay in the tree and still pass their tests
because they are pure and the findings below are worth more than the feature — they are UNREACHABLE.

**Why.** Seven commits, each one a patch over the layer underneath: moving the walls moved the building
(§18: three doors on one wall, rooms bleeding together); moving the rooms without their contents put an
office desk behind a "Photo Room" sign (§16); the contents registry then misfiled everything on a wall,
double-moved every gun, and let the exempt Loading Dock slip through (§17, §19); and **the slots were
never the same size**, so nothing ever fitted — which was raised twice and not acted on until it was too
late to matter.

**The disorienting half already works without it.** Self-moving doors, relabelling signs, text
corruption, filth and the CGA cadence are all live, and none of them depends on a room moving. What is
lost is only the "the building rearranged itself" idea, and the record below is the map of why it was
expensive: it is a T54 phase-1 job (the building as a set of rooms), not a delirium effect.

**Status:** specced, NOT built. Depends on T54's phase 1.
**Asked for:** 2026-12-29, as "the moving rooms", with the escalation rule below added in the same turn.

> the room movement is the effect that actually relocates some of the rooms. it should be spec'd and
> the groundwork should be partially in to enable it. […] the effect should happen at level 2 very
> rarely (and just one pair of rooms) and should escalate.

This ticket covers the **mechanic and its escalation**. The architecture it lands on is
[tickets/T54-room-modularity.md](T54-room-modularity.md) option C (room modules + a slot graph), and
T54's phasing is unchanged by anything here.

---

## 1. The escalation rule — SETTLED 2026-12-29

| tier | what happens |
|---|---|
| 0 | nothing |
| 1 | nothing spatial. Tier 1 is the door-swing and the phantom-ding end of the ladder |
| **2** | **very rarely, and only ONE PAIR of rooms swaps** |
| 3 | more often; still one pair, or a pair plus a reorientation |
| 4 | the pair moves again, and may move a second time in the same visit |

Three constraints in that table, each of which is a ruling rather than an implementation detail:

### 1.1 It starts at TIER 2, not tier 1

Tier 1 already has two effects (the music and the phantom ding). Adding a spatial one there would
put the loudest effect in the ladder at its quietest rung, and — worse — a room that has moved while
the player has no other reason to distrust the building reads as a **bug**, not a hallucination. The
player needs to have seen something wrong before the building is wrong.

### 1.2 ONE PAIR, not a permutation

⚠ This is the constraint most likely to be quietly lost, because "rearrange the map" is the obvious
reading of the ticket title and a full permutation is the easy implementation. **A full shuffle is
not this effect.** Moving every room at once destroys the player's sense of direction completely,
which is not confusion — it is a different game, and one where the savings-ladder room locks become
unfindable rather than merely elsewhere.

One pair keeps the building *recognisably itself*: three rooms are where they were, so the player
concludes one of them moved, which is the intended reading.

### 1.3 It escalates in FREQUENCY, not in scope

T3 and T4 move the same kind of thing more often. "Bigger rearrangements at higher tiers" is the
tempting escalation and it is rejected: it turns the effect into a different mechanic per tier, and
each one needs its own playtest. Frequency is one number.

## 2. What "a pair" means

A pair is **two rooms exchanging slots**, not two rooms moving to empty space. Exchanging keeps the
slot graph a permutation, so no slot is ever left double-occupied or empty, and the contents problem
(§3) is the same shape at every tier.

The pair must be chosen from rooms the player **cannot currently see into**, per T54's visibility
oracle: back to the door, door shut, or the doorway out of view. That gate is continuous, not a
doorway-crossing event.

## 3. Contents never move between rooms

T54 rules this and it is load-bearing here: *"a rearranged room keeps its guns, crates and props;
slight positional drift is fine, loss is not."* Because a **pair exchanges**, contents travel with
their room by construction — there is no step at which a gun could be dropped. That is the reason to
prefer the exchange over "move room A into slot B", and it is worth more than the elegance.

## 4. Phantoms and filth interact here, and it must be decided

Filth is a **density over the whole map** (`filthDensity` counts trash, guns and rats outside the
outgoing zone, divided by `FILTH_AREA_M2`). If a room moves, its contents move with it, so the
density is unchanged — good, and nothing to do.

⚠ But **phantom** contents must never contribute (T79 rules this independently). If a phantom is
sitting in a room that then moves, the phantom moves too or vanishes; either is fine, but it must
not be *counted* at any point. The two tickets share this one rule and must not each invent a
reading of it.

## 5. What is NOT in this ticket

- **T54 phase 1 (room-local frames)** is the prerequisite and is not done. Converting
  `PHOTO_POS`, `DESK_POS`, the light spots, the couch/table and the `buildCouch()` AABBs into
  room-local coordinates is mechanical but wide, is invisible when correct, and is where the
  hand-written AABBs have to be **derived rather than typed** (a trap logged twice in this repo).
- **Doors becoming edges between rooms** (T54 phase 2). Unifies `WALLS` and the imperative perimeter
  calls; fixes a documented two-sources fault regardless of delirium.
- **The physics policy** (T54 phase 4).

## 6. Groundwork that CAN land first

The layout as **game state**, persisting to the save — T54 rules the layout is state, not
presentation, chosen to minimise bugs. A `layout` field with an identity default is the seam the
permutation will write, and it can be added and tested before any geometry moves.

Also landable: the **visibility oracle** as a query (`canRoomMove(id): boolean`), which is testable
against the existing door and lock state with nothing rearranged yet.

## 7. Open questions

1. Does a moved room's **door sign** change? §4.8c says sign text is derived from the map so it
   "cannot drift" — but if the room behind a door changes, the sign must follow, and a sign that
   follows is indistinguishable from the wrong-label effect at the bottom of the ladder. Those two
   effects may be the same effect.
2. What does the player **lose**? §4.8c: "route, not purpose". Is a rearranged map ever *worse* than
   the original for reaching the log book or the bench, and should that be prevented?
3. Does the layout **reset** on sleep, or persist? T54 says it persists to the save. Whether a night's
   sleep should quietly restore the true map is unasked.

---

## 8. ⚠ TWO MEASURED FINDINGS that block the straightforward build (2026-12-29)

Both were measured while attempting the build, and both change the shape of the work.

### 8.1 There are SEVEN rooms, not eight

§4.8c and T54 both say "Rooms are their own modules — **eight**, one per room". `ROOMS` in
`WarehouseRenderer.ts` holds **seven**: Office, Photo Room, Storage, Loading Dock, Main Work Room,
Cleaning / Mod, Outgoing (sale floor).

Not a bug — the sale floor used to be a zone inside the work room rather than a room of its own, so
the count moved when that changed. But **the module count in the spec is wrong and the ticket should
not be built against eight.** Either a eighth room exists that is not in the table, or the number in
§4.8c is stale. Decided: the table is the truth, the spec is wrong.

### 8.2 ⚠ EVERY ROOM HAS A DIFFERENT FOOTPRINT, so a "slot" cannot be a place

| room | footprint |
|---|---|
| Office | 14 × 10 |
| Photo Room | 8 × 10 |
| Storage | 12 × 10 |
| Loading Dock | 12 × 14 |
| Main Work Room | 22 × 14 |
| Cleaning / Mod | 10 × 7 |
| Outgoing (sale floor) | from `SALE_FLOOR` |

### ⚠ 8.2 CORRECTED — the outline does NOT change; the premise above was wrong

The paragraph this section was built on said swapping rooms "changes the building's outline". **That is
false for all five pairs, by arithmetic.** The north row spans `x −17..17` whatever order its three
rooms go in — 14+8+12, 8+14+12 and 8+12+14 all total 34 — and the south annex likewise (Cleaning 10×7
and Outgoing 12×7 both sit at `z 12..19`, together spanning `x −5..17`). **A permutation does not change
a sum.** The outer shell never moves; what moves is the **dividers between the rooms**.

The real constraint is therefore **"same row"**, not "same footprint" — a weaker condition that every
pair in the conservative list already satisfies. `roomsMayExchange()`'s shared-dimension check is a crude
proxy that happens to admit exactly the right five; it should become an explicit row table rather than
inferred from widths. (Noted, not yet done.)

**This unblocks the feature**, and `applyRoomSwap()` ships in this commit. It does not remove the work:
the dividers are hardcoded wall runs with hardcoded doorways, so a swap still has to reposition them.
What changes is the size of the job — repositioning dividers rather than redesigning the shell.

The three options below are kept because (a) and (b) are still live questions about the PROPER build,
but nothing here blocks the prototype any more.

So the slot graph is under-determined and one of these has to be chosen before phase 3:

- **(a) Uniform slots.** Redesign the floor plan so every room is the same size. Cheapest at
  permutation time, and it throws away a floor plan that already works.
- **(b) Size-compatible pairs only.** A room may only exchange with one whose footprint it could
  occupy. Keeps the map, and the legal pairs are few — the current table yields almost none that are
  strictly equal, so this needs a tolerance and a rule for what a tolerance means.
- **(c) Move the CONTENTS and the identity, not the geometry.** The room keeps its footprint; what
  relocates is what is in it and what its sign says. This is NOT "relocates some of the rooms" as
  asked for, and it is listed only because it is the only option that needs no phase-1 work.

⚠ **This is an open design question, not something to pick while implementing.** §4.8c settled that a
room's identity is its function; it did not settle what a room is made of.

## 9. What the build produced anyway

The BRAIN, not the geometry — pure, tested, and unwired:

- `swapRoomPair()` / `layoutIsIdentity()` — §6's seam. 14 assertions.
- `pickRoomPair()` — the escalation rule, the visibility gate and the exclusions, as a pure function
  over a layout. It refuses rather than guessing.
- `delirium.layout` in state, absent by default.

⚠ **Nothing writes `layout` and nothing reads it, deliberately.** A save that claimed a moved map
while the renderer still built the original would be exactly the kind of contradiction this repo logs
as worse than the missing feature. The seam lands before the geometry so the permutation has
somewhere durable to go, and the geometry waits on §8.2.


## 9. RULING: the swap happens only out of sight (2026-12-30)

> "it should only happen when they can't see it happening"

**A rearrangement watched happening is not a hallucination — it is a bug with good production values.**
This is the ruling that makes the visibility gate part of the feature rather than an optimisation of it.

Built as `rollRoomSwap(s, dt, tier, visible)`:

- **`DELIRIUM_SWAP_GAP_MS = [0, 0, 0, 240s, 180s]`** — nothing at T1 or T2. The swap is the loudest thing
  delirium does; at the bottom of the ladder it reads as the game being broken. It starts at **T3**, when
  door bursts and text corruption already give it context.
- **`WarehouseRenderer.roomVisible(name)`** raycasts from the eye to chest height in the room's centre
  against the physics world's wall colliders. Walls have colliders, doorways are gaps in them, so a room
  seen *through* a doorway correctly reads as visible and disqualifies any pair containing it.
- ⚠ **The fail-safe is REFUSE.** No physics world → `true` (visible) → no swap. Guessing "not visible"
  relocates the crates in front of the player, which is the exact failure the ruling exists to prevent.
- **The predicate is injected**, not imported: the engine cannot reach the scene, so the warehouse
  component hands it `roomVis` at construction. ⚠ Installed **once there**, not from a bus callback — a
  predicate installed by an event handler is only installed once an event fires.
- **A refusal re-arms in 20 s, not the full gap.** Waiting 240 s because the player stood in the wrong
  room when the timer fired would make the effect rare for a reason unrelated to the tier.
- **No wall work.** The walls do not move and are not meant to; the player is never there to see them.

### `test-roomswap.ts` — 20 assertions

Three of its failures were fixture bugs, all the same family and all worth keeping:
`dt=1` does not elapse a 240 s cooldown, so the retry assertion never reached the refusal path;
`s.guns[0]` is a *seeded* gun, not one the test placed, so "the Main Work Room is exempt" was measuring
a gun of unknown location; and the exempt-room check needed a loop that **proved it swapped something**
before the exemption claim meant anything at all.


## 10. ⚠ THE BUG THAT MADE IT LOOK INERT — state is a SEED, the body is the truth

First playtest: **neither debug button appeared to do anything.** The dispatch fired, the bindings
compiled (checked in the served bundle, not assumed), and the state positions genuinely changed. Nothing
moved on screen.

Cause: `WarehouseRenderer.sync()` calls `syncGunPose()` **only for non-physical guns**. A physical gun's
body is created once in `spawnGunBody()` from `gun.x/gun.z` and is dynamic from then on, so **physics
owns the transform** and the state position is read exactly once, at creation. Writing `g.x` in the engine
moves a number that nothing reads again.

Fix: `applyRoomSwap` now returns the **moved ids**, the engine emits `{type:'deliriumRoomSwap', ids}` on
the bus, and `WarehouseRenderer.teleportGuns()` sets the body translation (and zeroes linear/angular
velocity, or a gun teleported into a neighbour keeps its old speed and skates out of the new room along
its old heading).

**The bodies are teleported, not recreated.** Recreating loses the settled rotation the pile was given
and re-drops every gun from 0.12 m, which reads as the floor erupting.

### The diagnostic the readout was missing

"Swapped Storage ↔ Photo Room" is indistinguishable from "nothing happened" when both rooms are empty —
and a button that looks dead is the one report that cannot be triaged from its own readout. The message
now carries the count: `N guns moved`, or `NOTHING was in either room, so nothing moved. Try another press.`

### What still will NOT be visible, by design

The swap is ruled to happen out of sight. Pressing the button and looking around proves nothing — the
evidence is the readout naming the rooms and the count, then walking to a doorway to check.


## 11. THE ROOMS MOVE — walls, doors, signs, floors, contents

> "to be perfectly clear: the ROOMS AND THEIR CONTENTS should move"

Section 10 shipped a contents-only swap, which is why it looked dead: contents relocating into a room
the player cannot see is, by construction, invisible. The rooms themselves have to move.

### The interior walls are DERIVED, not hardcoded

`deriveInteriorWalls(ROOMS)` — two rooms share a wall when their rects touch on one axis and overlap on
the other; the door sits at the **centre** of that overlap. `INTERIOR_WALLS` is kept as the reference
the derivation is tested against, and `test-roomwalls` proves it reproduces **all seven walls exactly**,
invents none, and puts every door at the edge centre. A derivation that cannot rebuild the map it came
from cannot be trusted to rebuild one nobody has seen.

`swapRoomRects(a, b)` moves the **rect**, not the name. That is the trick: `roomAt()` is pure geometry
over this table, so signs, floor colours and "what room am I in" all follow with no per-system call
site. Contents move by name, so a room and its stuff travel together.

### Three bugs the rebuild had, all found by measuring door IDS rather than counts

1. **Every original door was tagged non-interior.** At init `buildDoors()` runs *after* the
   `buildingInterior` flag is cleared, so teardown skipped all eight and they stayed standing. Doors
   went **8 → 17**. Fixed by reading `interior` off the wall SPEC, which survives the flag.
2. **The derivation returned NINE runs, not seven.** The work room's two edges into the annex are built
   by `PERIMETER_WALLS`, so the building acquired **doubled walls and doubled door leaves** at z=12 from
   the moment the derivation replaced the table. A "does every wall reproduce" check stayed **green**
   while this happened — only a **count** assertion catches it, and it is now in the test.
3. **`buildDoors()` rebuilds ALL specs**, so leaving the perimeter's leaves standing put two leaves in
   the same annex doorway. Every leaf is now removed and rebuilt.

### It does not leak

Six consecutive swaps over all five legal pairs, measuring walls, doors, signs, collision boxes and
tracked objects: **walls stable at 17**, the rest oscillating between two stable states, with swaps 3
and 6 returning exactly to baseline.

### ⚠ A swap changes the building's CIRCULATION, and that is asserted, not discovered later

The no-door ruling is keyed by **name pair**. Move the Office into the Photo Room's slot and Storage now
borders the Office — a pair with no ruling — so **a doorway appears where there was none**. Measured: 6
doors become 7. This is a real consequence (a new shortcut through the north row), recorded in
`test-roomwalls` as expected behaviour rather than papered over.

### What the player still cannot do

Stand in either room, or within 2.5 m of any door, and the walls do **not** move — only the contents
do. Moving the floor out from under the player is a fall-through bug, and a doorway relocating under
their hand reads as the input failing.


## 12. ⚠ THE RECT EXCHANGE WAS A NO-OP, AND THE TEST SAID IT WAS THE GOAL

Playtest on the section-11 build: *"loading doors are disappearing. labels are changing, but the rooms
themselves aren't seeming to move."*

**Both halves were right, and the first one was my test's fault.** `swapRoomRects` exchanged the RECTS.
Two rooms in a row hold the same set of rects however you shuffle them, so every divider stayed exactly
where it was — the map came back geometrically identical. Only the names, signs, floor colours and
contents changed.

And `test-roomwalls` **asserted that no-op as the goal**:

> ok — exchanging two rooms in a row leaves the wall PLANES AND EXTENTS unchanged

Green, and describing exactly the bug. **A test that encodes the mechanism instead of the intent will
pass while the feature does nothing.** It now asserts the divider moves.

`swapRoomSlots` is the fix: each room keeps **its own width and depth** and the row is re-laid from its
left edge, so exchanging Photo (8) and Office (14) moves the divider from x=3 to x=9. It is a
**transposition**, not a reshuffle — the third room in the row keeps its place.

## 13. ⚠ THE FINDING: moving non-uniform rooms grows the wall graph without bound

Repartitioning a row moves its internal boundaries — and a **perpendicular** row that shared an edge no
longer lines up. The Dock spans only −17..−5, so once the north row's boundaries move to −3 and 5, part
of the dock sits under a different room, the divider **splits into four segments**, and each gets a door.

Measured over six swaps: `wallSpecs` 17 → 19, scene 379 → 414 objects, **monotonically**. Not a leak —
the map genuinely acquiring walls. But a swap that grows the floor plan every time is not a feature.

**The guard:** a row may only be repartitioned when everything across its edges **spans the whole row**.
Then the neighbour is cut by the new boundaries too and the edge count cannot change.

| Row | Across it | Verdict |
|---|---|---|
| South annex (Cleaning, Outgoing) | work room spans −5..17, annex spans −5..17 | **swappable** |
| North row (Storage, Photo, Office) | Dock spans only −17..−5 | **refused** |

Verified live: the annex swap moves the divider **x=5 → x=7**, flips `roomAt`, and leaves `wallSpecs`
and the door count untouched. Six swaps with the guard in place are **perfectly stable** — 17/6/12/37/53
and 379 scene children throughout, zero drift.

### So four of the five "legal" pairs cannot move, and that is not a bug to route around

The engine's `roomsMayExchange` still admits pairs the renderer refuses. Reconciling them is a design
call, not a fix:

- **(a) Uniform slots** — redesign the floor plan so every room is the same size. All pairs become
  swappable. This is T54 option (a), and it is the only option that makes the feature general.
- **(b) Keep the guard** — one swappable pair today. Sound, narrow, and honest about what the current
  floor plan supports.
- **(c) Contents and identity only** for the rest — which is section 10, and looks like nothing happening.

⚠ **Section 8.2's original claim was closer to right than my correction.** The outline really is fixed by
a permutation, but the *wall graph* is not — and "same row" is not a sufficient condition. §8.2 was
corrected on the strength of an outline argument and that correction was itself incomplete.

### The disappearing loading doors

The door leaves are removed and rebuilt from the wall specs, and the annex doorways were briefly getting
**two** leaves each because `buildDoors()` rebuilds every spec while teardown kept the perimeter's. Fixed
by removing all leaves. Under the new guard the counts are stable, so the disappearing doors should be
gone — but this is the part of the report I have only verified structurally, not by eye.


## 14. ⚠ THE GUARD WAS WRONG, AND IT WAS WHY NOTHING HAPPENED

*"It's still not working at all."*

§13 added a guard refusing any row whose perpendicular neighbour did not span it whole, on the grounds
that repartitioning misaligns that neighbour and the wall graph grows without bound. **That was a
misread of one measurement.** Twenty swaps with the guard lifted:

| swaps | wallSpecs | doors | collision boxes |
|---|---|---|---|
| start | 17 | 6 | 37 |
| 4 | 20 | 10 | 48 |
| 10 | **17** | **6** | **37** |
| 20 | **17** | **6** | **37** |

It **oscillates and returns exactly to baseline.** I watched one rise to 19 at swap 6 and called a
transient a leak.

**The cost of that was the entire feature.** The guard refused four of the five legal pairs — and the
engine does not know the guard exists, so `pickRoomPair` admitted a pair, the renderer refused it, and
the debug button reported `Swapped Storage ↔ Loading Dock: 34 guns moved` for a swap that never happened.
**A success message from a layer that does not own the geometry is worse than no message.**

Three fixes:
1. **The guard is gone.** All five pairs swap.
2. **`canSwapRoomSlots` / `legalRoomPairs`** — the renderer is now the authority, injected into the
   engine as `roomCanSwap`, so the engine can only report a swap the geometry can perform. Implemented
   as a snapshot-and-restore rather than a duplicated copy of the rule, because a second copy of "is this
   legal" is the kind that drifts and then lies in a different direction.
3. **`test-roomwalls` asserted the refusal as the goal** and was green while the feature was dead. It now
   asserts the north row MOVES its dividers (−5,3 → −5,9).

### Verified by eye, not only by numbers

Standing at (−1, −7) looking east: **before**, the HUD reads PHOTO ROOM facing a blank wall; **after**
swapping Photo/Office it reads OFFICE with a doorway and a `Storage` sign where the wall used to be. The
divider moved x=3 → x=9.

### ⚠ The contents will not move, and it is not a bug

**All 34 seeded guns are in the Loading Dock.** Its only same-row partner is the Main Work Room, which is
exempt (the Outside Place hangs off it, and swapping would put the front door inside the dock). So no
swap can ever move the starting stock. Measured with three guns moved into the Photo Room first: swapping
Photo/Storage moved the divider −5 → −9 **and** the three guns travelled with the room.

To see contents move, drop guns into a swappable room (`debugDropGun`), or accept that the starting stock
lives in the one room that cannot move.

## 15. ⚠ WHY TWO PRESSES IN THREE DID NOTHING — and it is the SAME bug twice

Reported as "still not working, and not swapping on every click." Measured over 20 forced presses:
**7 succeeded, 13 failed with "No legal pair."**

`pickRoomPair` chose using `roomsMayExchange`, which asks only whether two rooms **share a dimension** —
so it considers Office↔Storage legal. The renderer refuses that pair, because they are not in the same
row. §14 had installed the renderer's veto on the **apply** path, and that was half a fix: the engine still
*chose* from six dimension-compatible pairs of which four cannot be performed, so the common case was
picking one that would be thrown away.

**The fix is to let the owner choose, not to veto afterwards.** `pickRoomPair` takes a legality predicate
and the game passes the renderer's `canSwap`, so a press either moves something or says plainly that
nothing can. **20/20 succeed now**, spread over four real pairs.

**The lesson, twice in one feature: when two layers disagree about a rule, moving the disagreement to the
boundary does not fix it — one layer has to own the rule.** First the veto (`§14`), then the choice
(this). A veto leaves the chooser free to pick something unperformable; only ownership removes the gap.

### 15.1 ⚠ And the positional argument it broke

Inserting the predicate **before** `rng` silently reinterpreted every existing positional call —
`pickRoomPair(names, fp, [], () => 0)` passed its seeded RNG as the predicate, `may()` returned `0`,
every pair read illegal, and the chooser returned null. `test-roomlayout` caught it. **The predicate is now
the LAST parameter.** A new optional parameter inserted mid-signature is a silent change to every caller.

### 15.2 The tiling check, and what it proved

Added `liveRoomRects()` (`ROOMS` was module-private, so probes had to infer room geometry by grid-probing
`roomAt()` — indirect, which is how a seam stayed invisible). Six forced swaps:

| check | result |
|---|---|
| total room area | **970, constant** |
| sample points inside the building in ≠1 room | **0, constant** |
| sample points outside the building (the Outside Place) | 84, constant — expected, not a gap |
| walls / doors | oscillate 17→18 / 6→8, bounded (§14's table) |

So the room set still tiles cleanly and nothing overlaps or opens up. **What does NOT travel** — by
design, and it will look wrong to the eye: the **furniture and stations** (desk, couch, clean bench, photo
station, log book, gaylord), the **room lights**, the **Outgoing floor patch**, and the **Outside Place**.
Those are built once at hard-coded world positions. Moving them is the remaining work on this feature.

## 16. ⚠ DOING IT PROPERLY: A ROOM IS A BOX WITH ITS CONTENTS

User: *"you were supposed to be doing it properly the whole time. rooms should be treated as boxes
with their contents. they should be rotated/translated and moved to be behind another door."*

They were right, and §14–15 were eight commits of patching around the actual defect. The two playtest
screenshots said it plainly:

- a doorway and sign reading **Photo Room** with an **office desk, CRT and chair** visible through it;
- a door reading **OFFICE** containing a couch, coffee table and photo backdrop.

The walls, doors and signs relocated. **Every fixture stayed at its hard-coded world coordinate** —
96 `position.set` calls straight into the scene. So each swap produced a room with the wrong furniture
in it, and "half the office cut off" was office furniture straddling the new divider it never left.

**That is not disorienting, it is nonsense**, and it is why the feature kept reading as broken no
matter which layer I fixed next.

### 16.1 The registry

`roomContents: Map<string, Object3D[]>`, built by **position**, not by editing 96 call sites:
`tagRoomContents()` runs after `buildMap()` **and `buildDoors()`** (a door leaf is content in the room
it hangs in — filing before they exist would leave every swap with its doors behind), and files every
top-level scene object that is not structural under whichever room its **bounding-box centre** falls in.

- **Walls are structural** (`structural` set, marked in `addWall`) — they are the box, never the contents.
- ⚠ **`roomAt()` returns `'Warehouse'` for anywhere outside the rects** — the forecourt, the outside
  place, sky props. 38 objects were sitting in that bucket. It is not a room and is now excluded;
  translating it would drag the world sideways.
- ⚠ **Centre, not origin** — a group whose origin is at the world origin would be filed under whatever
  room (0,0) is in.
- Objects bigger than 20 m are skipped: they straddle rooms or are the ground.

`swapRooms` now translates each room's contents from its **old centre to its new centre** in the same
call that rebuilds the walls. A translation, not a re-placement — each object keeps its offset within
the room, so a desk against the north wall is still against the north wall. **That is the difference
between a room that relocated and furniture that was shuffled.**

### 16.2 Measured

Photo Room ↔ Office: **21 of 21 contents moved by exactly the expected +14 m**, and all 21 fall inside
the room afterwards. Room filing: Office 18, Photo 21, Storage 16, Dock 17, Cleaning 21, Outgoing 9,
Main Work 29.

⚠ **The first version of this check said `moved: 0` and was the probe's bug, not the code's**: it
derived the expected delta from the *other* room's old centre (11 m) instead of the swapped room's own
new one (14 m). Same family as §14's "a comparison that cannot be false" — here, a comparison that
cannot be *true*.

⚠ **`debugRoomContents()` counts proved nothing.** It reported 21 under the Photo Room before and after
and was equally happy whether they had travelled or stayed. `debugRoomContentPos()` returns positions,
because a count is the shape of bug this feature has been reporting all along.

### 16.3 ⚠ WHAT IS STILL NOT DONE — the other half of "properly"

The **engine's** anchors are separate module constants — `BENCH_POS`, `PHOTO_POS`, `LOGBOOK_POS`,
`DELIVERY_ZONE`, `OUTGOING_ZONE` — and they do **not** move with the meshes. So a bench you can now SEE
in the new room is **not the bench the game lets you USE**: the interaction point is still at the old
world coordinate. Moving them means converting constants to state and following every gameplay reader
(`nearby()`, the clean bench, the photo station, the log book, delivery, staging).

That is the remaining work, and it is the reason this feature has taken so long: the meshes were the
small half.

## 17. The tools and the palettes — two more filing bugs, found by playtest

*"the cleaning room and the outgoing room swapped, but the palettes didn't move"* and
*"also the tools didn't move to the new room."* Both are §16's registry, not new mechanisms.

### 17.1 ⚠ A CENTRE POINT is the wrong test for anything on a wall

The rects **share their boundaries**, `roomAt()` walks them in table order with **inclusive**
comparisons, and returns the first match. A pegboard bolted to the divide therefore resolved to
whichever room happened to be **listed first** — arbitrary. Every tool and pegboard was filed under
the wrong room, so they stayed behind while the room they hung in moved away from them.

**Fixed by filing on MAXIMUM FOOTPRINT OVERLAP** (`roomByOverlap`) instead of a centre point: a wall
fixture goes to the room it actually protrudes into. Measured: **0 stray objects** in both the Cleaning
and Outgoing registries after the change, where the centre test scattered them.

### 17.2 ⚠ Props created AFTER the build pass were never in the registry

The staging palettes spawn as capacity is **earned** (`palettesEarned(savings)`), long after
`tagRoomContents()` ran at init — so they were absent and stayed in the old room. **`swapRooms` now
re-tags from current positions before anything moves.**

### 17.3 ⚠ And re-tagging immediately double-moved every gun

The count gave it away at once: the **Loading Dock jumped 14 → 48** the moment re-tagging ran — the 34
seeded guns arriving in the registry. The engine already owns their transform (`applyRoomSwap` maps the
state, `teleportGuns` moves the body with velocity zeroed), so the registry would have translated each
gun **twice**. Guns are now excluded from the registry, and the Dock is stable at 14.

This is §10's rule again from the other side: **a transform with a single owner.** Two owners is not
redundancy, it is a double move.

### 17.4 ⚠ The probe was wrong twice more, in the SAME way

`0/20 moved` — and the code was fine. The expected delta was derived from the **other room's old
centre** (11 m) instead of the swapped room's **own new** centre (12 m), which differ whenever the row
is re-laid at unequal widths. §16.2 recorded this exact mistake and the probe repeated it within the
hour. **Read the delta off the room that moved, after it moved.**

Measured: **20/20 Cleaning contents moved by +12 m, nothing stuck.**

### 17.5 Still open (§16.3)

The engine anchors — `OUTGOING_ZONE`, `STAGE_*`, `DELIVERY_ZONE`, `LOGBOOK_POS` — are still module
constants. Staged-gun SLOT positions and the interaction points do not move with their rooms, so the
palette you now see in the new room is not yet where the game thinks the guns are.

## 18. ⚠ USER RULING — THE ARCHITECTURE DOES NOT MOVE. Doors are FIXED.

*"there are three doors on the same wall. rooms should swap with FIXED door positions (even if the
labels change. this is causing rooms to bleed together. that is NOT the requirement."*

**This overrules §11 through §13 outright.** Everything built under them — `swapRoomSlots` repartitioning
the row, `deriveInteriorWalls` re-cutting doorways at the centre of each new overlap, `rebuildInterior`
tearing walls and leaves down and building them again, and the row-span guard from §13 — is retired.
They were solving a problem nobody asked for, created by moving the building.

### 18.1 What a room is now

**A room is an IDENTITY — a name, a floor colour, a set of contents — occupying one of a FIXED set of
slots.** Swapping exchanges the identities between two rects that **never move**. Doors stay exactly
where they were cut; the SIGN above a door changes, which is the disorientation the feature is for.

`swapRoomIdentities(a, b)` exchanges the `name` each rect carries, and it writes to **both** tables —
the renderer's `ROOMS` and the engine's `ROOM_RECTS`. They are separate objects (the renderer maps over
the engine's), so swapping in one only would leave the renderer calling a rect "Photo Room" while the
engine called the same rect "Office".

`swapRooms` then: re-tags contents, moves the two lists between the fixed rects by the rect-to-rect
delta, relabels the sign plates in place (`relabelSigns` — positions and leaves untouched), and
repaints the floors. **No wall is torn down. No door is re-cut.**

`canSwap` no longer snapshot-and-restores a repartition to test it (§15's dead buttons). With the
building fixed there is nothing to survive; only the exempt room and a same-name pair are refused.

### 18.2 ⚠ `NO_DOOR_EDGES` was keyed by NAME, and that was the three doors

Rewriting `test-roomwalls` to assert the new ruling made it go **red**, and the red was a real bug the
test found rather than a stale expectation: `deriveInteriorWalls` looked solid walls up by
`[A.name, B.name].sort().join('|')`. Exchanging two rooms' identities changes which **name pair** sits
on each edge — so an edge that had been solid acquired a doorway and one that had a doorway lost it.
**The wall graph was supposed to be fixed and it was still moving.**

*"Office and Photo Room share a solid wall"* is a fact about the **building**, not about who is living
in it. `NO_DOOR_EDGES` is now keyed by **slot geometry** — `slotEdgeKey(axis, plane, a, b)` — which
never changes under an identity exchange.

`PERIMETER_HANDLES` **stays name-keyed, deliberately**: those two edges exist because the Main Work Room
is exempt and never swaps, so their identities really are fixed. Different reason, different key — noted
so nobody "fixes" it into consistency later.

### 18.3 Measured

| check | result |
|---|---|
| 8 forced presses | **8 ok, 0 fail** |
| wall specs across all 8 | **byte-identical** (17 → 17) |
| door ids across all 8 | **byte-identical** (6 → 6) |
| door GROUP positions | **unchanged** |
| sign plates | **24 → 24, text changed** |
| Cleaning contents | **20/20 moved** by the rect delta |

### 18.4 ⚠ The test that encoded the mechanism, for the THIRD time

`test-roomwalls` has now been written three times and each time asserted the opposite of the ruling
while green or red as appropriate:

1. *"exchanging two rooms leaves the wall planes unchanged"* — true, and it described the bug.
2. *"a swap has to MOVE the dividers"* — the repartition design (§11–13).
3. **"a swap moves NOTHING in the building; only the names change."**

It asserts the INTENT now, with a **positive control** that the names did change — and that control was
itself wrong first time: it compared **sorted** name lists, and sorting erases a permutation by
definition, so it could never have failed.

### 18.5 Still open (§16.3, unchanged by this)

Engine anchors — `OUTGOING_ZONE`, `STAGE_*`, `DELIVERY_ZONE`, `LOGBOOK_POS` — are still module
constants, so staged-gun slots and interaction points do not follow their rooms.

## 19. ⚠ The Loading Dock was moving, and it must not

*"the loading dock is now moving which was supposed to be excluded."*

It was excluded — **by the rule that no longer exists.** The dock was kept out by the dimension/row
gating (§11–13), and §18 replaced that gate with "the renderer decides", which knew only about the Main
Work Room. **Removing a rule removes every room it was accidentally protecting too.** The dock slipped
through on the first press.

### 19.1 Why the dock is exempt — a DIFFERENT reason from the work room's

- **Main Work Room** — the Outside Place hangs off it; §4.8c rules the outside static.
- **Loading Dock** — it holds `DELIVERY_ZONE` (−15..−7 × 0..10, inside the dock's −17..−5 × −2..12) and
  the **entire seeded stock** (~34 guns on a fresh run). Those are engine anchors and world constants
  that do **not** travel with a room (§16.3), so a swapped dock would leave the delivery crates and the
  start stock behind in whatever room it became.

So `IMMUTABLE_ROOM_NAMES` is a **set**, not a second constant: the two rooms are exempt for different
reasons, and folding them into one name would hide which rule applies to the next exemption added.
`roomIsExempt(name)` is the single question both layers ask. **When the anchors move (§16.3), this entry
should be re-litigated rather than inherited.**

### 19.2 Both layers, because they are two rules

`applyRoomSwap` refuses a pair touching either room, and `pickRoomPair` never *chooses* one. The second
matters independently: a chooser that keeps handing back a refused pair is the dead-button bug from §15
wearing a different hat.

Measured over 25 forced presses: **25 ok / 0 fail, dock touched 0 times, 34 guns still in the dock**,
spread over **13 distinct pairs** among the five movable rooms.

`test-roomswap` now covers it with a **positive control in the same fixture** (Office↔Photo still
performs, so the block cannot pass by refusing everything) and **400 picks** asserting no exempt room is
ever chosen — plus a control that the chooser still returns a pair 40+/50 times.
