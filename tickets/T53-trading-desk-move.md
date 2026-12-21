# T53 — the trading desk moves into the room

## The ask

> a couple more small things, actually. flip the computer desk 180 and move it closer to the
> middle of the room, then add a small swivel stool behind it. make sure a power cable runs
> up from the ground

## What changed

`DESK_POS` `[9, -11.2]` → `[11, -8]`, with `DESK_YAW = π`. The desk stood against the north
wall with the typist's side facing into the room; it now stands toward the office centre
(10, −7) and faces the other way, so the CRT backs onto the room and the chair looks toward
the door.

**The desk is now built into one `THREE.Group`** in local coordinates that match the old world
offsets, with the group carrying the position and the yaw. Previously every part was placed
with absolute `dx`/`dz` and hand-written offsets, so "turn it around" would have meant
negating a dozen of them. Moving or turning it again is now one constant each.

**New: a swivel stool** on the typist's side — five-star base (five boxes at 72°, a caster at
each end), gas column, seat, low tipped back. The star is the part that says *swivel*; a plain
pedestal would read as a fixed stool. It is parked 0.32 rad askew rather than square to the
desk. Boxes only, per the standing lo-fi constraint.

**New: a power cable up out of the floor.** Against the wall a cord could have run down behind
the desk; freestanding in the middle of the office there is no socket within reach, so it comes
up through a floor grommet beside the tower — three drifting segments to the underside of the
top, then across to the tower inlet, then a short jump to the monitor. Boxes, not a swept tube:
this reads at two or three metres, and a cylinder here would be the first curve in a room made
entirely of boxes.

## The three things that moved with it, and were not asked for

None of these were requested. All three are consequences of moving the desk, and leaving them
would have been a regression rather than an omission:

1. **The desk's collision blockers.** Two hand-written AABBs in `buildCouch()`, hardcoded to
   the old footprint. They became a solid invisible box in the middle of an empty floor, and the
   player would have walked *through* the desk while being blocked by nothing where it used to
   be. Recomputed from the group. **These numbers are not derived from `DESK_POS`** — they are
   the same trap in a second place, and the comment now says so.
2. **`SPAWN`.** Derived from `DESK_INTERACT`, so it did follow the desk — but the `+0.6` offset
   was a fact about which side the desk was on, and that side reversed. It landed the player
   *inside* the desk. Now `−0.6`, and the comment records that the derivation gives you the
   position but not the sign.
3. **`yaw`.** `private yaw = 0` faced north. With the desk south of the anchor that spawns the
   player looking at a wall with their back to the trading computer — losing T02's framing of
   standing at the computer you just walked away from. Now `SPAWN_YAW = π`.

`DESK_INTERACT` moved to `[10.7, -9.1]`, to the other side of the desk. It is load-bearing: it
is the 3D↔2D trading transition anchor (T02) and the spawn is derived from it.

The stool is deliberately **not** collided — 0.45 m of vinyl on casters, and the interact anchor
sits where a person would stand in front of it.

## Verified 14/14 (`/tmp/desk.mjs`, metal)

Desk is a named group at (11, −8) with yaw π; the CRT is on the south side of it (z −7.86 vs
−8), i.e. the flip happened rather than only the numbers changing; the stool has 5 legs and 5
casters and sits on the seat side; the cable has 4 near-black 0.026 m segments with its lowest
at y = 0.005, so it really does reach the floor; the spawn is not inside a collider, faces the
desk (dot 0.98), and is 0.60 m from the trading anchor against a 2.5 m range; the old footprint
is free and the new one plus the tower are blocked.

Seen under swiftshader from four poses (`/tmp/dsht.mjs`): the desk reads freestanding with a dark
screen facing the room, the stool's star base is legible, and the cable is visible rising beside
the tower.

⚠ Two probe bugs before the first green run, both the same shape as before — `window.THREE` is
not in the bundle, so world positions had to be read off `matrixWorld.elements`; and the helper
returned an array that the assertions kept reading as `.x`/`.z`. **A probe that crashes on its
own bookkeeping is not evidence about the code.**

## Open

- **The orientation reading is mine.** "Flip 180" plus "closer to the middle" leaves it open
  whether the CRT should face the room or the wall; I chose screen-faces-north with the chair
  looking at the door. Reversing it is `DESK_YAW = 0` plus flipping the `SPAWN` offset sign and
  the yaw — three lines, and the comment says where.
- **The desk has no shadow-casting relationship with the new floor position** — untested whether
  the fluorescents at x 6/12, z −9.5/−4.5 light it as well from here as it did against the wall.
- Everything else from T52's open list stands.