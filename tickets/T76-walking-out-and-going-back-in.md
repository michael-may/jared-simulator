# T76 — Walking Out, and Going Back In

**Status:** implemented, UNPLAYTESTED by hand.
**Asked for:** 2026-12-27, as part of the same turn as the log-book rotation, the per-room tutorial
reveals and the cleaning-bench alignment.

> rework the "you win" screen to have more fanfare, be animated, and — most importantly — be
> reversible. The door should open and the user should go outside, and then be able to go back to
> the grind.

Four asks landed in one turn; this ticket covers the fourth. The other three are recorded in
DESIGN.md's Decisions Log and in T74/T75's tickets.

---

## 1. What the old behaviour was

`exitOutside` set `phase = 'credits'` and nothing else. The front door's whole T74 apparatus —
proximity gate, aim wedge, refusal in the engine — ended in a state assignment. The credits screen
had one button, **"Leaving for good"**, which made permanent departure the default reading of the
screen. DESIGN §4.6 said "going through the door rolls the credits", and that sentence was taken to
be the whole design.

It was two sentences wearing one: **the consequence** (the run ends; the player has won) and **the
presentation** (a credits screen appears). Only the presentation was ever specced, so the
consequence was lost — and a one-way door is the wrong shape for a game whose joke is that you can't
quit the rat race.

## 2. What it became

Going through the door plays a cutscene in the warehouse, then shows credits whose primary command
is **"GO BACK IN"**, which returns the player to the warehouse just inside the door with the leaf
shut behind them and the run continuing exactly as it was.

### 2.1 The door is hinged now

`buildFrontDoorFrame()` assembled the leaf out of individual pieces added to the scene directly,
with a comment saying it did not matter "even though nothing about it moves". That is no longer
true. The leaf is a `THREE.Group` hinged on the **north post**, and every piece is positioned in
local space through an `at()` helper. `setFrontLeaf(t)` maps 0..1 to a swing of
`FRONT_DOOR_SWING_MAX` **1.92 rad** (~110°) — deliberately past square-on, so the opening is not a
crack.

⚠ **Positive rotation opens east/outward.** The sign is recorded in code because the wrong one
swings the leaf into the player's face, and both directions look plausible in a still.

### 2.2 The cutscene is a frame-loop timeline, not a chain of `await`s

`advanceWalkOut(dt)` runs from the render loop. This is the **opposite** of `sleepSequence()`, and
the difference is the reason for the ticket:

- `sleepSequence()` is posture changes with a blackout between them. A chain of `await wait()` is
  fine for that, because nothing is supposed to be moving between the postures.
- The walk-out is **continuous motion** — a leaf swinging, a body crossing a threshold, a sky
  replacing a fog. A chain of sleeps animates nothing between the sleeps.

The timeline:

| constant | value | what it is |
|---|---|---|
| `WALK_OUT_WALK_AT` | 0.55 s | the leaf starts swinging first; the player waits for it |
| `WALK_OUT_RATE` | 2.0 | leaf ease rate |
| `WALK_OUT_FADE_AT` | 3.0 s | daylight begins |
| `WALK_OUT_DONE_AT` | 4.0 s | `enterCredits` dispatches |
| `WALK_OUT_TO` | [21.5, 4] | where the player ends up |
| `WALK_OUT_YAW` | π/2 | facing **back at the building** |

⚠ **`WALK_OUT_TO` is a framing decision with no collision under it.** The outside grove has no
colliders. Its hedge is a box at x 18.35..19.45; anything under ~19.5 puts the camera inside
foliage. If the framing ever changes, the constraint travels with it.

⚠ **The destination turns around on purpose.** The first version stopped the player outside facing
east "so the last thing they see is behind them", and the frame was a wall of tree trunks. Looking
back at the warehouse with its door standing open and the light on behind the glass is the only
framing out there with the building in it — and the one that makes going back in legible.

### 2.3 The cutscene replaces the door escalation, it does not blend against it

`applyDoorEscalation()` spends three tiers making the door awful — red vignette, drone, fade.
`applyWalkOutDaylight()` replaces it outright: full hemi, clear sky, fog, vignette 0, drone 0. A
blend would put a red vignette on a sunny exit.

`get busy()` includes the cutscene, so the keyboard is eaten with no new plumbing — the component
already gates input on `busy`, and a cutscene that reports itself busy needs nothing else.

### 2.4 The reversal is a flag, not a phase

Three fields on `GameState`, all optional so no save migrates:

- **`exiting`** — a **moment**. Set by `exitOutside`, cleared by `enterCredits`.
- **`won`** — a **fact**. Set when the credits are reached, and stays true for the rest of the run.
- **`entering`** — a **one-shot**, with an explicit `ackEntering` command.

⚠ **A new `Phase` would be the wrong implementation and the obvious one.** `app.html` switches on
`phase`, and Angular builds each `@case` as its own embedded view — a `credits` phase mid-animation
would **unmount the warehouse and rebuild every prop and physics body**, and the arrival would have
nothing to walk back into. `entering` exists as a separate field precisely because `won` is still
true on re-entry, and a `won`-keyed arrival animation would replay every time the player came back.

⚠ **White, not black.** The warehouse already has a black `fade` signal for the night, because the
night is a loss. The win is `whiteout`, a second signal — two signals rather than one with a colour
parameter. The overlay is placed **after** `.night-fade` in the DOM and above it in z-order: the
terminal is opaque, and an overlay placed before it is painted over silently with no error.

### 2.5 The credits screen works inside a standing ruling it does not own

⚠ **The first pass of this screen was wrong in a way only a screenshot could show.** It repainted
the screen as daylight — a pale blue radial field, dark navy ink, a white sunburst — and the result
measured as a **504 px pale rectangle floating in a black page**. Two independent causes:

1. **`app-credits.dos-crt` is already the centring flex container** (`display: flex; align-items:
   center; justify-content: center`), so `.credits` is a flex *item* in a column and shrinks to its
   content. A background painted on it paints that box and nothing else.
2. **Every colour was overridden.** `dos-crt.scss` carries a block scoped to `app-credits.dos-crt`
   that restyles the end screens into amber-on-black with `!important` on every colour, and its
   comment explains why: default view encapsulation compiles a component's rules to
   `.credits[_ngcontent-x] h1[_ngcontent-x]`, so the only way in from outside is `!important`. The
   computed h1 colour was `rgb(255,255,85)` while the component's SCSS said `#12303f`.

The ruling stands. The fanfare is now expressed **inside** the tube's vocabulary:

- **Light** — a `repeating-conic-gradient` sunburst, amber at low alpha, masked to a disc and
  turned over 120 s. Conic rather than radial because the rays have to be rays: a radial gradient
  gives a glow, and a glow behind "YOU WON" reads as a screen saver. Clipped by `overflow: hidden`
  on `.credits`, or the rays paint across the page background and stripe the tube's bezel.
- **Motion** — every block starts invisible and lands on its own inline `--d` delay, so the screen
  assembles rather than appears. The title gets a second rule (`h1.beat`, (0,1,1) beating `.beat`'s
  (0,1,0) on the name alone) that slams in with a letter-spacing settle.
- **Sound** — a C5-E5-G5-C6 triangle arpeggio in `ngOnInit`, 0.13 s apart with a 1.4 s tail.
  Deliberately against the grain of the door's 15 ms square stabs.

⚠ **`forwards` is required** on the arrival, and this is the trap worth keeping: without it the
element reverts to its base style — `opacity: 0` — the instant the animation ends, so the screen
assembles itself and then blanks out about two seconds later with nothing having gone wrong. Same
class of bug as the CRT collapse's `scaleY(0)`.

⚠ **No colour in the component's SCSS for anything the host block owns.** The one exception is the
primary button, and it does not need `!important`: `.primary[_ngcontent-x]` is (0,2,0) against the
host's `app-credits.dos-crt button` at (0,1,2), and class-level beats element-level.

**"GO BACK IN" is the primary button and "Main Menu" is offered rather than hidden.** Leaving for
good used to be the only button. Hiding the menu exit would be a trap, not a nudge — but making
*it* the default reading of the screen was the actual bug.

## 3. A pre-existing bug found on the way, and fixed

A probe measured `pos.y = -30.97` at warehouse start — the camera thrown 30 m underground in one
frame. The cause was not the walk-out at all:

`performance.now()` and the rAF timestamp disagreed by **13.3 s** when `start()` ran
(`this.last = 16466.4`, `t = 3189.7`), so `rawDt = -13.28`. The eye ease is
`pos.y += (targetEye - pos.y) * Math.min(dt * rate, 1)` — with `dt` negative, `k ≈ -43`, which is
not a small error but an **inversion**, and one frame is enough.

⚠ **`rawDt` is now clamped at BOTH ends**: `THREE.MathUtils.clamp((t - this.last) / 1000, 0, 0.1)`.
The upper clamp was already there; the lower one is the fix. **It is intermittent** — it depends on
how far apart the two clocks are when `start()` runs, which is why it survived this long. A frame
that arrived early is a frame with no time in it, and the honest value for that is 0. Nothing in
this loop has ever meant `dt < 0`.

Verified after: start `pos.y 0.95`, no drop anywhere in the walk-out or the re-entry.

## 4. Verification

- `npx tsc --noEmit -p tsconfig.app.json` clean; `npx ng build` clean (pre-existing budget warning
  only).
- Engine suites all green: test-bills 76, test-delirium 60, test-dividend 37, **test-frontdoor 43**,
  test-logbook 376, test-partial 27, test-positions 44, test-rats 60, test-rules 275, test-t68 40,
  test-t69 160.

  ⚠ **test-frontdoor went 21 → 43, and 2 of the 21 were red on a working build.** The two assertions
  `exitOutside` → `phase === 'credits'` encoded the old contract; they moved with the ruling rather
  than being deleted. §1/§2 now check the moment (`exiting`) and the consequence (`enterCredits` →
  credits + `won`), and §2b/§8/§8b cover the reversal, which had no coverage because it did not
  exist. Three NEGATIVE assertions were also strengthened: `phase === 'warehouse'` is now vacuous,
  because `exitOutside` never moves the phase — a green run would have meant nothing. They assert
  `exiting !== true`, which is the thing that must not be set.
- Browser timeline probe (`/tmp/wotl.mjs`, in-page 100 ms sampler so no round-trip lag enters the
  measurements): leaf 0→1 by ~1.0 s; x 14.2→21.5 and yaw −90°→90° arcing together; destination
  reached ~2.0 s; a full second of hold; fade 0→1 over 3.4–3.9 s; then `phase: credits`.
- Reversal: `phase: warehouse`, `pos [14.8, 0.95, 4]`, `leaf 0`, `busy false`, `won` still true.
- Credits DOM: `h1 "YOU WON"`, buttons `["Go back in", "Main Menu"]`, both laid out at y 556 with
  the primary in `#ffff55`.

⚠ **Nothing here has been played by a human.** Every `WALK_OUT_*` number is invented, and the
framing at the destination is the one thing a probe cannot judge.

## 5. Open questions

1. **What does `won` mean to the rest of the game?** It is set and nothing reads it. The credits'
   "you won" aside is static text. DESIGN §4.6 still has the win condition as UNRESOLVED and the
   leading candidate is a cashed-out score — so does walking out score anything, and does going back
   in cost the win? Unruled.
2. **Should going back in be free?** It currently is: no cost, no cooldown, no message beyond the
   arrival. A player who wants the credits again can walk back out in about four seconds. Whether
   the joke needs a price is open.
3. **Is the reversal the same door both ways?** The leaf is shut on arrival (`playArrival()` eases
   it wide→shut over 900 ms and plays the close sound), but the player re-enters at
   `REENTRY_POS = [14.8, 4]`, which is *inside*. Whether they should arrive having just pushed
   through it, or already through, is a framing question with a one-constant answer.
4. **The escalation tiers and the walk-out are now mutually exclusive by construction** — the
   cutscene replaces them. Nothing tests that a player who never gets close enough to open the door
   still sees the escalation; test-frontdoor covers the engine side only.