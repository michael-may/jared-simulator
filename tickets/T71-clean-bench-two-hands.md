# T71 — The clean bench: the gun on the bench, two hands, and a dry rag

**Status: ✅ done (prototype).** Follows T70 §20 and closes its open item.

**The ask**, in the user's words across three messages:

> let's set the gun on the bench like we do in the photo game. let's let the user hold "F" to
> dispense the fluid, then make them hold left mouse to do the polishing step. make the polishing
> less effective if it is dry

> put a shelf beside the cleaning bench with the current cleaning supply models so the gun doesn't
> overlap when it's being cleaned. this is starting to look much better. let the fluid and the
> scrubbing move with mouse look. make sure the fluid completes its animation and isn't left
> hovering in the air. make sure the scrubbing works with the mouse held down

> if this is not recorded, make sure a gun doesn't have its condition deteriorate while being
> carried, worked on, or staged for sale

---

## 1. The gun goes on the bench

T70 had it **floating in the carry pose**, camera-welded. It now lies on the bench top exactly the
way the photo station poses its subject:

- `BENCH_SUBJECT = [0, 0.95, 18]` — the bench top is a 0.1 slab centred at y 0.9, so 0.95 is where
  things rest. Same derivation as `PHOTO_TABLE_TOP`, and for the same reason it is derived from the
  slab rather than eyeballed.
- `syncGunPose` grew ONE shared branch for both stations (`photoSubjectId || cleanSubjectId`),
  because they share the pose — lying flat along X, origin on the surface. Two copies of that
  transform is how a gun ends up standing on its grip on one of the two tables.
- The gun stays `carried` in the engine for the whole mode, as it does at the photo station. This is
  a presentation of that fact; closing the bench hands it back to the player's hands
  (`setCleanSubject(null)`).
- `aimAtCleanSubject()` snaps the view at it once on open. `aimAtPhotoSubject` and this now share
  `aimAtWorldPoint()` — a second copy of the trigonometry is a station aimed at the wrong table the
  first time somebody flips a sign in one of them.

**This is what makes the rest of the ticket possible**, and it is also what retired T70's look lock
(§3 below): a camera-welded gun and free mouse look are mutually exclusive, a world gun and free
mouse look are not.

## 2. Two hands: F is the bottle, LMB is the rag

One gesture became two, which is what gives the minigame an order of operations.

| key | what it does | state |
|---|---|---|
| **hold F** | dispense the fluid; the mist runs while it is down | `sprayHeld`, cleared on **keyup** |
| **hold LMB + move** | polish — travel buys fouling ticks | `polishHeld` |
| **ENTER** | confirm and leave, saying the ACTUAL fouling | — |

- **A swipe with no button cleans nothing.** Travel alone was the trigger, so sweeping the mouse
  across the room cleaned the bench from across it. The hand still *follows* the mouse with the
  button up — a hand that froze whenever the rag was lifted reads as a dropped input.
- **Dry resists.** `stepWet(wet, spraying, dt)` fills at `WET_FILL_PER_SEC` 0.9 (≈1.1 s to soak)
  and drains at `WET_DRAIN_PER_SEC` 0.18 (≈5.5 s to dry), so the rhythm is *soak → work it in →
  spray again*. `wetFactor` scales the travel from `SCRUB_DRY_FACTOR` 0.35 dry to 1.0 soaked.
- **⚠ The penalty is applied by buying FEWER ticks per pixel, never by touching `rust` twice.**
  The engine's `cleanGun` keeps its single owner; the dry rate is a multiplier on the travel that
  feeds it. Same rule the off-face multiplier followed.
- **The card grew a FLUID row** (bar + `DRY`/`DAMP`/`SOAKED`) on the row that used to be blank, so
  the card is still 10 rows. A dry-multiplied scrub with no readout is indistinguishable from a
  stuck input, and the bar is the same `wet` the polish is scaled by — it cannot promise a rate the
  scrub does not have.
- Key row: `HOLD F SPRAY  HOLD LMB POLISH  ENTER STOP`.

## 3. ⚠ LOOK IS UNLOCKED, and the reason the old lock existed is gone

T70 locked look as well as movement, and the note said so at length: the carried gun was a CHILD of
the camera, so mouse look swung the room around a gun that never moved, which read as *"the gun is
moving around when I move the mouse"*. That was correct then.

The gun is a **world object** now. Turning the head leaves it exactly where it lies, so the premise
the lock rested on no longer holds and `controlsLocked` became **`moveLocked`** — locomotion only.
The mouse is how the player **aims** the fluid and the rag, which is what "let the fluid and the
scrubbing move with mouse look" asked for.

WASD stays locked: walking away from the thing you are cleaning is still the wrong answer.

## 4. The mist finishes, and it stops sticking to the head

Two bugs in one system, both from the same cause — the particle system's only clock was its emitter:

- **Released F froze every airborne mote in mid-air** over the bench, until the next spray pushed
  them along or the bench closed. `sprayStep(dt, emitting)` now splits the two halves: advance and
  retire **always**, emit only while F is down. The component calls it every frame the bench is
  open. Motes also fall now (`vy -= 0.55·dt`) — a mist that hangs is a decal.
- **Walking out mid-spray left them hanging forever.** `setCleanSupply(false)` hid the POOL, but a
  mote is popped out of the pool while it flies, so every live one stayed visible. Live motes are
  hidden too.
- **⚠ And the motes had to leave the camera.** As camera children they swam with the view the
  moment look came back. They are now spawned in the **scene** at the nozzle's world position,
  thrown along the camera's forward, and they stay on `LAYER_OVERLAY` — so SSAO still cannot grey
  them and the overlay pass still keeps scene depth, so the bench occludes them. Scratch vectors,
  so it stays allocation-free.

## 5. A shelf beside the bench

The kit tray was dressed at `BENCH_POS + 0.2 m` — **on the bench top, where the gun now lies.**
Two props on one 1.8 m surface read as one blob under the clean card.

- `buildSupplyShelf()` stands a unit at `(1.9, ·, 18.73)`: against the south wall (the room's z1 is
  19 with a 0.2 wall, so the inner face is 18.9), clear of the bench's 0.9 m half-width. Two boards,
  boxes only.
- **The kit tray moved to the lower board**; the upper board holds the tier's supplies.
- **Three kits are built and the ladder shows one.** `cleanTierProvider` is polled per frame like
  `photoTierProvider`, and `syncSupplyShelf()` early-outs on the tier. The shelf shows **the
  current tier's** kit, not all three: a shelf stocked with the two kits the player cannot afford is
  an advertisement for a purchase the desk already makes. Showing all three is a one-line change if
  a playtest wants the ladder in the room.
- ⚠ **The early-out has to include "and not yet built".** `buildStations` runs after the first
  frames, so latching "tier 1 is showing" against an EMPTY kit list leaves the shelf bare for the
  whole session with no error anywhere.
- No collider, matching the bench and the other dressed props.

## 6. The hand was behind the card — measured, and now it is not

T70 §20's open item, closed. The hand rested at `y - 0.1` in camera space; projected, its origin
landed at **y 507 px of an 820 px frame, inside a card spanning 433..705** — so the bottle the
player is meant to be holding was drawn behind an opaque panel and only the mist showed, by
accident of drifting.

The rest position is now the **crosshair**, nudged 0.11 to the right so the bottle does not sit on
the crosshair itself. Measured after: origin at **(747, 410)**, above the card's top edge.

## 7. Rust does NOT move while the gun is at the bench — verified, already recorded

The user asked for this to be checked rather than built, and it was already true in both halves:

- **Spec:** DESIGN §4.2, *"Decay pause for active handling (settled)"* — a gun stops deteriorating
  while actively held, being photographed, or staged for sale.
- **Code:** `GameEngine.tick` skips `pickedUp || carried || staged || packed`.
- **Both stations keep the gun `carried`** for the whole mode, so "worked on" is covered by the same
  term as "carried" — there is no third case to add.
- **Measured:** at the bench with the clock stepped to 5×, `rust` read `0.9 → 0.9` over 3 s.

Nothing to change; recorded here because the question was asked.

---

## Verification

`test-t69` **160/160** (eight new wetness assertions), `ng build` clean, and a Playwright probe
(`/tmp/cleanbench2.mjs`) on the real F route:

| check | result |
|---|---|
| gun mesh posed on the bench | `[0, 0.95, 18]`, viewmodel hidden, back in hand after ENTER |
| look free at the bench | yaw moved under mouse travel |
| shelf | 3 kits built, exactly 1 visible, at `[1.9, 1.47, 18.73]`, tier 3 |
| rust at the bench, 5× clock | `0.9 → 0.9` |
| swipe with no button | `0.9 → 0.9` |
| DRY polish, ~3600 px | `0.9 → 0.78` (2 ticks) |
| WET polish, same travel | `0.9 → 0.60` (5 ticks) — ratio 0.40 against a 0.35 constant, integer ticks |
| mist | 9 live, all parented to the SCENE; 0 live and 0 drawn 0.9 s after F is up |

⚠ **Two probe bugs cost a round each, and both are the documented kind.** A pose taken before
`pos.y` finishes easing aims the snap at the **ceiling** (the trap T69's framing reference hit), and
`faceBench()` with a hand-typed pitch put the gun below the frame — the station's own aim snap
exists precisely so a probe does not have to re-derive it. Screenshots taken after mouse-travel
blocks also caught the view spun away by the probe's own rubbing; re-aim before shooting.

## Still open

- **Polishing counts regardless of where the view is pointing.** The fluid now goes where the
  player looks, but the scrub is triggered by travel, not by aim — so holding LMB and wagging the
  mouse cleans a gun the player is not looking at. Gating the polish on the gun being in the
  crosshair is the obvious next rule and is **not built**: it was not asked for, and it would make
  the minigame about aiming as well as rubbing.
- **The wet/dry numbers are unplaytested.** The fill rate is the one that matters for feel — it is
  the one the player waits on.
- **`SCRUB_PX_PER_TICK` is still 600** (T70's fix for "cleaned basically immediately"), and the dry
  penalty now sits on top of it, so a dry clean is ~3× that again. Wants a hand on it after a
  playtest rather than another measurement.