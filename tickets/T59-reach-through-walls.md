# T59 — You cannot reach through a wall

**Status:** ✅ done (2026-12-21)

Reported with a screenshot and a coordinate overlay: standing in the **Photo Room**, facing a
wall, with `[F] COLLECT HOLSTER` on screen. The holster was in **Storage**, on the far side of
the `x = -5` partition.

```
x -4.04  z -9.94  y 1.70      hdg 299NW  front door 25.08 m  tier 0
```

## What was wrong

`nearby()` ranked every candidate by plain XZ distance and never asked whether anything solid
was in between. `INTERACT_RANGE` is 2.5 m and the partition is 0.1 m thick, so **anything within
about 2.4 m of the far face of a wall was collectable from the other side.** Holster 2 sits at
`(x -6, z -9)`; from the reporter's pose that is 2.17 m away. In range, through a wall.

It was not only holsters. `nearby()` has four item loops — guns, holsters, crates, packing
trash — and all four had the same gap.

## The fix

One predicate, `lineOfSight(tx, tz)`, tested against **`wallBoxes` — the same boxes the player
collides with**, not a second occluder list. Two properties come free from reusing it:

- **A shut door blocks and an open one does not, with no door logic at all.** `setDoorOpen`
  pushes a leaf's box into `wallBoxes` when it shuts and pulls it back out when it opens, so a
  door occludes exactly while it is shut.
- **A doorway is a real gap.** `addWall` splits a run around its openings, and `wallBox` only
  pushes ground-level slabs (`y0 === 0`) — so the lintel above a doorway is not in the list and
  does not block a sight line across an open door.

The cost of the shared list is that **furniture blockers are occluders too**: you cannot reach
across the trading desk any more than you can walk through it. That was accepted deliberately —
one rule with no exception, rather than a second list that has to be maintained in step with the
first. Hand-written AABBs have already been a trap in a second place twice in this project.
Flagged below in case it bites in play.

Sight is tested **only after a candidate has won the distance comparison**, so the frame loop is
not segment-testing every prop in the building to find the nearest one.

`LOS_INSET = 0.03` inflates the boxes before the test, so a prop the physics solver has left a
centimetre inside a wall collider is still reachable. 3 cm off each face of the thinnest
collider here (0.20 m) opens no real hole.

Boxes containing the player are skipped: a camera clipped inside a collider by physics jitter
would otherwise report the whole map as occluded rather than the one box it is standing in.

## Verified

`/tmp/los.mjs` — 15 checks, all passing. The reporter's exact pose is the first case.

Every blocking assertion has a matching "and it still works from the right side", because a
line-of-sight test that always returned false would have passed all of them.

Two of my own probe assertions were wrong before the code was wrong, and both are worth keeping:

- **The door case passed trivially the first time.** The test holster was at `(x -6.6, z 5)`,
  which is 3.0 m from the pose — outside `INTERACT_RANGE` on *both* sides of the doorway. The
  "shut door blocks it" check was therefore true because nothing was ever a candidate. Moved to
  `(x -6.0, z 5)` at 2.4 m, which is in range on both sides, and the probe now asserts the
  distance explicitly before asserting the sight line.
- **The always-false control was a tautology.** It posed in the Main Work Room, found 0 guns
  there, and asserted `0 === 0`. Guns only spawn in the delivery zone. Reposed in the Loading
  Dock: **34/34 guns in the player's own room are in sight**, and the probe now requires a
  non-zero count.

```
1. Photo Room (-4.04, -9.94), holster at Storage (-6, -9)   -> not collectable   PASS
2. same holster approached from Storage (-6.8, -9)          -> collectable        PASS
3. holster west of the wall plane, from the Photo Room      -> not collectable    PASS
4. doorway x=-5 z=5, holster 2.4 m beyond it
     shut: in range 2.4 < 2.5, lineOfSight false, blocked          PASS
     open: same distance, lineOfSight true, collectable            PASS
     and the holster out-prompts the doorway it sits in            PASS
5. Loading Dock, 34 guns in the same room               -> 34/34 in sight         PASS
```

## Open, not decided

- **Furniture as an occluder is untested in play.** No one has yet tried to reach across the
  desk or the cleaning bench. If it turns out to feel like the gun has vanished rather than
  "I can't reach it", the fix is a separate wall-only list — not a special case inside
  `lineOfSight`.
- **The prompt is the only gate.** `nearby()` decides, and the component dispatches on its
  result, so there is one place to fix. The engine does not re-validate position on
  `collectGun` / `collectHolster`; that is fine while the renderer is the only client, and is
  worth knowing before anything else can issue those commands.