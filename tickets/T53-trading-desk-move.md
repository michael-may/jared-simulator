# T53 — the trading desk moves into the room

**Status:** ✅ done (2026-12-20, `2e98731`) · desk flipped and moved, stool behind it,
four cable passes. Final pass fixed a burial probe that could not fail.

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

### The cable, four times

First attempt: a riser up out of a floor grommet with a stub at the top and a short jump to the
monitor. **Rejected on sight — "the cable looks weird" — because every endpoint was in mid-air.**
The screenshot showed a floating bracket beside the tower: a vertical line with a horizontal top,
connected to nothing, so the eye had no shape to resolve it against.

The fix was not thicker or longer cable. It was **endpoints that land on real objects**:

> there should be a line going from under the desk to the tower and one going to the monitor

Now three runs, each between two things you can see:

| run | from | to |
|---|---|---|
| floor feed | grommet at y 0.006 | the tower's side |
| tower → monitor | tower top | up over the desk edge, along the top, into the back of the tube |
| under desk → tower | beneath the desktop | down and across to the tower top |

`seg()` spans two arbitrary points with one stretched box, which is what makes the routing
possible without hand-computing an axis-aligned segment for each leg. Still straight boxes, not a
swept tube: these read at two or three metres, and a cylinder would be the first curve in a room
built entirely out of boxes.

Two routing facts the geometry forced:
- the tower→monitor cable **has to rise before it crosses** — the tower is outboard of the
  desktop (its x 1.24..1.46 clears the top's 1.1 edge), so a straight run would pass through the
  desktop;
- the under-desk cable is routed at **z 0.40, in front of the right-hand leg** (which spans
  z −0.4..0.4). At any nearer z it is embedded in the leg, and a cable growing out of solid wood
  reads worse than one hanging under a desk edge.

### Third pass: it drooped, and the corners were rounded

Connecting the endpoints was necessary and not sufficient — **"still odd and unnatural"**. The
endpoints were fine. What was wrong was that **every run was one straight, taut box with a hard
kink at each end**, so it read as a rod or a scaffolding strut. Measured: 47° and 64° turns.

**"Boxes, not a swept tube" is a constraint on the PRIMITIVE VOCABULARY, not on the SHAPE.** The
previous two attempts read it as "one straight box per run" and that is what produced the
scaffolding. A cable can be made of boxes and still curve. So each run is now:

1. **densified and drooped** — each leg pushed down by a parabola that is zero at both ends and
   `sags[i]` at its middle, so the chain stays continuous through a waypoint. Per-leg sag rather
   than span-derived, because the same cable lies along the desktop in one place (a droop there
   sinks it into the top, y 0.71..0.79) and hangs through open air in another;
2. **Chaikin-smoothed, twice**, to round the corners. **Chaikin rather than Catmull-Rom on
   purpose**: it only cuts corners *inside* the control polygon, so it cannot overshoot into the
   desktop the way a spline tensioned through the same points would. First and last point are
   carried through unchanged, which is what keeps both ends landing on what they plug into;
3. **merged** into one mesh per run (`mergeGeometries`) — rounding the corners costs segment
   count (~60–150 boxes a run) and this is a static prop.

Two routing facts the geometry forced, both found by the burial test rather than by looking:
the monitor run **leaves the desktop before it descends** (the top ends at x 1.1, so sagging
earlier buries the cable), and the under-desk run is routed at **z 0.44, in front of the
right-hand leg** — at z 0.30 the cable ran straight through the leg's wood, since the leg spans
z −0.4..0.4 and the desktop only reaches 0.45. About 4 cm of margin; the alternative was a cable
growing out of solid timber.

The centreline is now on the mesh (`userData.path`, desk-local). Not decoration: the cable's
*shape* is the thing that has been wrong three times, it cannot be judged locally, and without
it the only check available is guessing from a screenshot.

**Verified 6/6** (`/tmp/cable3.mjs`, metal): three runs merged; max turn 19.2° (was 64°);
deepest hang 55 mm below the end-to-end chord; longest link 14 mm, so it is a chain and not a
rod; **every vertex** of all three runs tested against the desktop and both leg boxes — none
buried; both ends of every run land on a real object.

⚠ Three probe bugs, each of which briefly looked like a product finding:

- the **droop measurement was wrong by 23×**. It measured the dip below the chord joining each
  point's *immediate* neighbours; on a 148-point chain that chord spans 2 cm, so the deviation is
  ~1e-5 no matter how much the cable sags. It reported **0.0015 m for a cable drooping 3.5 cm**
  and read as "the sag does nothing". Global droop has to be measured against the run's
  end-to-end chord.
- **a text replacement bounded by comments silently deleted two of the three cable calls.** The
  edit spanned from `cableMat` to the `// Floor feed:` comment, and the monitor and under-desk
  runs lived inside that range. The probe caught it only because it reported *one* run instead of
  three — a replacement anchored on comments can delete the code you meant to keep.
- the burial test originally sampled each segment at three points and checked the run's *ends*;
  interior chain vertices hang in mid-air by design, so testing every vertex reported a dozen
  "floating ends" on a cable doing exactly the right thing. Test the ends of a **run**, and test
  **every vertex** for burial.

### Fourth pass: the routing was specified, and the burial test was vacuous

The style was accepted; the **routing** was not. The spec:

> The floor plug should have two slots. One cable runs to the back of the computer, another
> goes behind the computer and behind the desk and up to the monitor.

Two named faults: the monitor cable **clipped through the tower** on its way down, one cable went
**through the side of the tower**, and another came out of the **front and randomly ended in front
of the desk** — a stray.

So the three-run tangle (floor feed + tower→monitor + under-desk) collapsed to **two runs off a
two-slot floor plate** at local `(1.42, 0.006, -0.58)`, all on the group's local `-z` side, which
is behind both the tower and the desk once the yaw is applied. Slots are dark inset boxes at x
1.33 and 1.51: a box cannot cut a hole, so **the slot *is* the dark inset**, and at this size a
recess and a dark mark are the same thing to the eye.

The interesting part is not the routing. It is that **the test that was supposed to catch the
tower clip could not fail.**

I built a negative control — deliberately routed the power lead back through the tower's side,
the exact reported fault — and the burial probe still said "clear". The probe was the bug. It
built a `DOMMatrixReadOnly` from three's **column-major** `elements` in the wrong order; the
matrix came out singular, `.inverse()` returned all NaN, and every `Math.abs(NaN - c) < tol` was
false. **A NaN comparison is never true, so "no vertex is buried" was a tautology.** The probe had
reported a clean burial check on geometry that ran through the tower.

Three fixes, in the order they mattered:

1. **Invert the rigid transform by hand**: `p_local = R^T (p_world - t)`. No matrix inversion, no
   DOMMatrix, nothing to get the layout wrong. Verified against a known world point before
   trusting it.
2. **Test every solid, not a curated few.** The old obstacle list was the desktop and two legs —
   which is *why* it passed while the lead went through the tower: the tower was not on the list.
   A burial test over a hand-picked obstacle set grades the obstacles you happened to remember.
   Now it traverses the whole `desk` group and collects **22 solid parts** (every mesh whose
   smallest dimension is ≥ 0.03 m), tower, CRT body and taper included.
3. **Name the runs.** Already done, and it earned its keep: the cables are found by
   `name === 'cable'`, not by "near-black and thin", which had matched 19 of 8 meshes.

Two more probe traps found on the way, both of which reported a fault that did not exist:

- **Landing needs thin parts; burial does not.** The floor plug is a 0.012 m plate, below the
  burial threshold, so a cable correctly ending *in* it read as floating 0.31 m off the nearest
  solid. Two lists now: `solids` (≥ 0.03 m) for burial, `pads` (≥ 0.005 m) for landing.
- **`userData.path` is already desk-local.** Pushing it through the world→local transform as well
   double-transformed it and put every endpoint 10.9 m from anything. Only live geometry buffers
   need transforming.

And one real geometry bug the fixed probe found immediately:

- **A centre is not a face.** The comment said the monitor lead stopped "at the taper's rear face
  (local z -0.39)". `-0.39` is the taper's **position** — its centre. With depth 0.14 it spans
  z **-0.46 .. -0.32**, so the rear face is -0.46 and the cable at -0.41 was **5 cm inside the
  box**. Rerouted to -0.462 and the comment now writes the span instead of a single number.

**Verified (`/tmp/cable4.mjs`, metal):** two runs, both merged; power 40 pts / max turn 8.4°,
monitor 192 pts / 13.1°; **zero buried vertices across all 22 solids**; every endpoint within
10 mm of what it plugs into (power: the tower's rear face at 0.01 m; monitor: the tube taper at
0.002 m; both starts in a slot box at 0 m). The negative control — the lead through the tower's
side — now fails with 4 buried vertices and a 35.7° kink, so the test can fail.

⚠ The standing rule this adds: **a negative control is not optional for a test whose whole job is
to say "nothing is wrong."** The burial probe passed for a full pass on geometry that was inside
the tower. Nothing about the passing output looked suspicious.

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

## Verified 14/14 + 4/4 (`/tmp/desk.mjs`, `/tmp/cable.mjs`, metal)

The cable probe tests the property that was actually violated: **every segment endpoint must land
on a real mesh or another segment's endpoint.** It transforms each cable box's local X axis into
world space to get its two ends, measures the distance to the nearest non-cable mesh's world AABB,
and separately samples each segment at t = 0.1/0.5/0.9 against the desktop and leg boxes to catch
one buried in solid geometry. 8 segments, no floating ends, nothing buried, grommet at y 0.006.

⚠ The first run of that probe reported **19 "cables" out of 8** and passed the floating-end test
against the junk: selecting cable meshes by "near-black and thin" also caught the vent slots and
the floppy drives, which share the dark slot material. Selecting by **name** instead is what made
the check mean anything. A geometry probe that identifies its subjects by appearance is grading
whatever it happened to match.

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