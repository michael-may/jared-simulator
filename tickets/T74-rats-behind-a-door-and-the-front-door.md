# T74 — The rats arrive with a door, the front door means what it says

Two warehouse asks, one theme: **a reveal that happens off-screen is not a reveal, and a prompt that
offers the win condition from across the room is not a prompt.**

---

## 1. The rats were running before the player had ever opened a room

`syncRats()` gated on `Object.keys(roomThresholds()).length - lockedRooms().length >= 1` — a
count of rooms the ladder has **unlocked**, read as though it meant "a door has opened". It does
not: a room unlocks the moment savings crosses its rung, which happens **at the desk while the
player is looking at a chart**. So the building could already be infested before the player had
walked into a single locked room, and the beat built around the rats' arrival had already happened
with nobody watching.

**The gate is now a stored fact, not a derivation** (`state.ratsUnleashed`), set in the
`doorOpened` case when the doorway is one of **Storage, Photo Room, or Cleaning / Mod**:

```ts
const RAT_GATE_ROOMS = ['Storage', 'Photo Room', 'Cleaning / Mod'];
```

Two things about the shape of that:

- **⚠ It cannot be derived.** `state.doors` is a mirror of what is open **now**; "has this ever
  been opened" is a different question, and a door can be shut again. Latched once, never reset —
  the rats do not leave because a door closed (`test-rats.ts` §5 pins both halves).
- **⚠ Room NAMES matched against the doorway KEY with `.includes()`, deliberately not the key
  strings.** The doorway key is a sorted `Room A|Room B` built by the renderer from its wall table;
  the engine cannot import `ROOMS` (dependency direction), and writing three full keys here would
  put a fourth copy of the map's geometry in a third file. `RAT_GATE_ROOMS` is exported so the
  test can compare it against the rule rather than against a copy of itself (§9).

**Old saves default the latch to false**, so a loaded run starts with no rats and gets them on its
next room opening. That is the deliberate direction: the alternative is handing a returning player
a building that is already infested before they have seen the reveal.

### The reveal is armed at the door and RELEASED at the card

`doorOpened` sets `ratsRevealPending`; `closeModal` clears it and emits `{ type: 'ratsReveal' }`.
The ordering matters — **a modal covers the screen and holds the clock**, so panning at the doorway
spends the whole beat behind an opaque panel. Draining it in `closeModal` rather than in the view
means only putting *this* card down releases it: a view that dismisses some other card while the
flag is up cannot replay or eat it (`test-rats.ts` §6).

### The camera pans; it does not cut

`WarehouseRenderer.lookAtRats()` aims at the first live rat, or the dock corner if none is on
screen. It **rides the posture settle** (`settleTo('stand', RAT_PAN_RATE, …)`) rather than writing
`yaw`/`pitch` itself, which is a constraint and not a convenience: the settle is the only *eased*
driver of those two axes, and `aimAtPhotoSubject()`'s own doc records the hazard of a second writer
("the desk once magnetised the player to the chair"). It also brings the settle's deadline, so a
pan that never quite arrives cannot eat the controller for the life of the visit.

- **A pan, not a cut**, and that is the difference from `aimAtWorldPoint()`. The other two aims are
  cuts — the hand lands on the gun or the subject while attention is elsewhere, so a jump costs
  nothing. Here the player *is* looking, and a cut shows them the floor.

### ⚠ Two bugs the player found before any test did (§5.1)

Both shipped green through 35 headless assertions. Neither was catchable by them, and both are
recorded here because they are the kind that only a person in the room sees.
- **Down at the floor, not level.** A rat is ~15 cm tall; a horizontal gaze puts it at the very
  bottom edge or off it.
- **`RAT_PAN_RATE = 1.4`**, slower than every posture rate (2.6–3.2) on purpose. ⚠ PROVISIONAL.
- **No `resetCameraMotion()`** — unlike the station snaps, this motion *is* the beat, and zeroing
  the measured aim would tell the frame loop the camera had stopped mid-turn.

### 5.1 ⚠ What the player reported, and what it actually was

> "the rat reveal animation doesn't work from the photo room (at least). it just slowly transitions
> the player to the computer desk clipping through the wall"

Three separate faults behind that one sentence, found in the order they were fixed:

1. **The pan rode the posture settle, and the settle owns POSITION.** `settleTo()` eases
   `pos.x/z` toward `goal.x/z` on every axis, and the pan only passed yaw and pitch — so the eye
   walked to whatever stale point the last settle left in `goal`, with no collision on the path.
   **A settle that owns four axes cannot be borrowed for a two-axis job.** The pan now drives
   `ratPanYaw`/`ratPanPitch` and the frame loop eases exactly those two, never `pos`. Measured
   after the fix: **`maxDrift` 0.000 m** over the pan, from the Photo Room doorway with a stale
   desk goal planted in `goal`.
   - It is a **second writer on yaw/pitch**, the hazard `aimAtPhotoSubject` documents, and it is
     safe for the one reason that makes it safe: **any player input cancels it** (`cancelRatPan`,
     from mouse-move and from `MOVE_KEYS`). A settle fights the mouse because it runs to completion
     on a timer; this yields on the first move, so there is no tug-of-war to lose. `RAT_PAN_MAX_MS`
     is the backstop for a player who never touches anything.
   - ⚠ It uses its own `RAT_PAN_RATE`, not the posture `k = dt * poseRate` in the same block —
     `poseRate` is whatever the last posture change left behind, so borrowing it would pan at the
     speed of sitting down, differently depending on what the player did last.

2. **The camera aimed through a wall.** The rats live in the dock and the work room; the door that
   fires this can be any of **three** rooms, and from the Photo Room doorway the nearest rat
   measured **6.6 m away with drywall between**. It now picks the **nearest rat in
   `lineOfSight()`** — the same occlusion test the interaction prompt uses, so "visible" means one
   thing in both places — and with nothing in sight it tilts down at the floor **in front of the
   player** rather than at a fixed far corner. Measured after: from the Photo Room, `yawSpan` 0°
   (it does not turn to face a wall) and the pitch eases down.

3. **The eye was read off `camera.position`, which is not authoritative.** It measured **y −3.48**
   when the reveal fired, against a `PLAYER_HEIGHT` of 1.7. That number went straight into the
   pitch trigonometry, hit the `max(0.3, …)` floor, and produced a target of −8.5° instead of −39°:
   the camera barely tilted, and "pan down to the rats" read as nothing happening. Now reads
   `this.pos`, which is what `aimAtWorldPoint()` has always read.

⚠ **A probe that moves `r.pos` without moving `state.playerX/Z` measures the position-restore
teleport, not the pan.** The first run of this probe reported a 14.6 m "drift" that was entirely
`sync()`'s one-time restore of the saved position. The state has to agree with the pose.
- **Fallback is a fixed point**, not a computed second-best target: with no rat on screen there is
  nothing to frame, and panning at an empty patch of floor reads as a bug.

### The tutorial rule was retargeted, and the matcher grew an ANY-OF

`warehouse-intro-on-first-door` fired on `Main Work Room|Office` — the nearest doorway to spawn, a
convenience, not where the building opens up. It now names the three gated rooms:

```json
"door": ["Loading Dock|Storage", "Main Work Room|Photo Room", "Cleaning / Mod|Main Work Room"]
```

`TriggerSpec.door` accepts `string | string[]`, array = **any-of** (`Rules.doorMatches`). One rule
with three doors is one card once; three `once: true` rules would be a tutorial shown two or three
times, and `once` is per *rule*, not per door. `test-rules.ts` §14 pins that with a second-gated-door
case, because a future edit splitting the array would keep every other assertion green.

**The three keys were verified against the running renderer, not derived by reading.** All six
doorways in the building, read off `renderer.doors[].key`:

```
Cleaning / Mod|Main Work Room      Loading Dock|Main Work Room
Loading Dock|Storage               Main Work Room|Office
Main Work Room|Outgoing (sale floor)   Main Work Room|Photo Room
```

Each of the three gated rooms has exactly one doorway, so all three are reachable.

---

## 2. The rat animation

`rat.glb` ships **0 animation clips** (1 mesh, 204 triangles), so everything the player reads as
"animation" is position and rotation stepping — which is why the fix is in the motion, not the model.

Three causes, three fixes:

1. **Instant speed changes.** `wanderRats()` stepped 0 → full → 0. Rats now carry `sp` (current
   speed, m/s) and accelerate through `RAT_ACCEL_M_PER_S2`, braking while they wait rather than
   freezing.
2. **Derived heading.** The renderer took heading from last frame's position, so a rat that paused
   had no previous delta and a rat that turned snapped. The engine now writes `hd`
   (`atan2(-dz, dx)`) and the renderer eases `rotation.y` toward it over the shortest arc
   (`RAT_HEADING_EASE = 0.35`). ⚠ **Rotation only** — `consumeRat` is aimed through `nearby()`,
   which ranks a rat by its STATE position, so a renderer-side position offset would put the prompt
   on an empty patch of floor.
3. **Darts too short to read.** Targets are now picked as the farthest of four candidates with a
   `RAT_DART_MIN_M = 1.2` floor, arrival eases off over the last metre, and the pause band went
   `[400, 2200]` → `[900, 2600]` ms.

⚠ **All five numbers are PROVISIONAL TUNING** and none has been playtested.

---

## 3. ⚠ The front door's "you won" gag now needs proximity AND aim

**This reverses a standing ruling.** `nearby()` listed the front door among its view exemptions —
"the front door (T06), the cot, and everything keyed to a gun or crate you are CARRYING are not
things you look at — they are things you are holding or standing in". The ruling was right for a door
that merely opened somewhere. It was wrong for the one that **ends the game**. The comment block is
corrected in place rather than left arguing for behaviour the code no longer has.

Two conditions, both load-bearing:

| Condition | Value | Why |
|---|---|---|
| Very close | `FRONT_DOOR.range = 1.6` m, **not** the shared `INTERACT_RANGE` 2.5 | At 2.5 m the offer reaches back across a third of the work room; a player walking a crate stack past the wall could end the run on an F pressed at something else |
| Looking at it | `viewRank(…) === 2`, the inner wedge | Rank 1 (in front, outside the wedge) is deliberately not enough — standing at the door with the camera a metre off would still offer to end the run, and the prompt is the only thing between a mis-aimed F and the credits |

It **falls through** when the gate fails rather than returning nothing, so the rest of the ranking
still runs: a player at the door looking away gets whatever else is in reach instead of a dead
prompt.

### ⚠ The check is split by what each layer can actually see

`FRONT_DOOR = { x: 15.6, z: 4, range: 1.6 }` is exported from `GameEngine` and read by both. The
engine's `exitOutside` now refuses on **distance** (and on an unset `playerX`/`playerZ`, refusing
rather than defaulting to "at the door" — the same call `debugDropGun` already made). It **cannot**
check the look: the engine holds no camera. So the split is:

> **The renderer decides what to OFFER. The engine decides what to HONOUR. Each enforces only the
> half it can see.**

Without the engine-side guard, a stale build or a probe dispatching the command directly would still
end the run from across the room — and this is the one command whose refusal the player cannot undo.

### ⚠ Open: the wedge is wide, and that may not be "directly"

`viewRank` uses `viewHalfAngle() ≈ 52°`, the same wedge every other target uses. Measured on the
running renderer, the gate reads:

| distance | 0° | 20° | 45° | 90° | 180° |
|---|---|---|---|---|---|
| 0.9 m | outside | outside | outside | — | — |
| 1.55 m | outside | outside | outside | — | — |
| **1.65 m** | **—** | **—** | **—** | — | — |
| 2.4 m | — | — | — | — | — |

(— = not offered; 90° and 180° are null at every distance.) So "looking directly at it" is currently
**±52°**, which is the game's established notion of looking at a thing but is generous for a win
condition. Kept as-is for consistency and flagged rather than silently narrowed — a tighter cone for
this one target is a one-number change, and it is the user's call.

---

## 4. What was verified, and how

- **`prototype/test-rats.ts` — 35/35.** The gate holds until a qualifying door opens; all three
  rooms latch it; the office door and the dock-to-work-room door do not; **a negative control**
  proves rats do eventually spawn (without it, "no rats" is green whether or not the gate works);
  the latch survives the door being shut again; the reveal is a one-shot released by `closeModal`
  and does not replay on later dismissals; the tutorial rule is any-of and fires once; and §9
  compares the engine's **exported** `RAT_GATE_ROOMS` against the JSON in both directions.
- **`prototype/test-frontdoor.ts` — 21/21.** Positive control first, then refusal at 2.0 / 5.0 / 20 m
  and down the building; the boundary measured ±0.05 m off `FRONT_DOOR.range` rather than hardcoded
  (so it moves with the constant instead of passing while the radius changes under it); unset
  position refuses; the phase gate still comes first; a refusal leaves `phase` untouched.
- **`prototype/test-rules.ts` — 269/269**, after §14 moved with the retarget.
- **Browser probe** (`/tmp/frontdoor74.mjs`) on the running dev server: all six doorway keys read
  off the renderer, and the distance × yaw grid above.
- **Browser probe** (`/tmp/reveal74.mjs`) on the reveal itself, from the Photo Room doorway with a
  stale desk goal planted: **`maxDrift` 0.000 m**, `settling` false on every frame, yaw and pitch
  easing, rats moving at `sp 1.1` with `hd` set. ⚠ This probe is the one that found §5.1 — the
  headless suite could not, because none of it can see a camera.
- `npx tsc --noEmit -p tsconfig.app.json` clean; `npx ng build` exits 0 (only the two pre-existing
  warnings: NG8113 DecimalPipe, and the 5.58 MB budget).

### A bug the probe found in the new code

`doorOpened` with **no `door` field** threw on `cmd.door.includes(room)` — the command is optional
there and the rules matcher treats a bare `doorOpened` as "any door", so a crash in the gate would
have taken the whole dispatch down for a command the engine otherwise accepts. Now `(cmd.door ?? '')`,
which matches nothing — the right answer for a door nobody named.

---

## 5. Open

- ⚠ **None of the five rat-motion numbers has been played.** `RAT_ACCEL_M_PER_S2`, `RAT_DART_MIN_M`,
  `RAT_SPEED_M_PER_S`, the `[900, 2600]` pause band and `RAT_PAN_RATE` are all first guesses.
- ⚠ **Is ±52° "looking directly at it"?** See §3. One-number change, user's call.
- **The reveal has never been watched end to end.** §5.1's three faults are fixed and measured
  (zero drift, no wall-aim, sane eye), but nobody has seen the finished beat. Whether the camera
  actually finds the rats, and whether `RAT_PAN_RATE = 1.4` is too slow or too fast, is a human
  question — and it is the third version of this code, so it should be looked at before it is
  tuned.
- ⚠ **The reveal now has two different shapes and nobody has decided that is right.** From a door
  with a rat in sight it turns toward the rat; from one without, it only tilts down at the floor in
  front of the player. That is a deliberate fallback, but it means the beat looks different
  depending on which of the three doors opened first — and the whole point of gating the rats on
  the door was that the door matters.
- **The rats may already be standing still when the camera arrives.** Their homes are `DOCK_INNER`
  and `WORK_INNER`, both of which exist before the gate opens and neither of which the gate touches,
  so the reveal may show rats idling rather than scurrying out of somewhere. Unmeasured.
- **Does the tutorial card still belong on the office door as a fallback?** It was removed, not
  added-to. A player who somehow reaches the office first now gets no briefing at all.