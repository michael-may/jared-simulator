# T69 — The clean bench and the photo station become minigames

**Status: SPEC'D — not built.** Requirements recorded from the brief before the implementation
pass, per the request. Everything under **Open questions** is a decision the brief did not make
and that I should not invent; the proposals there are mine, flagged as proposals.

**2026-12-23 rulings, second pass:** Q1 ruled (permanent, not consumable), Q7 ruled (a shot budget:
3 polaroids at tier 1, unlimited digital from tier 2), Q8 ruled (stink is a function of fouling —
and verified it already is, so there is nothing to build). Q2 half-ruled: tier 2 and tier 3 are
pinned, tier 1 is still a number, and §1.1 now carries a constraint that decides it. Still open:
**Q3, Q4, Q5, Q6, Q9, and the new Q10.**

The user's brief, in their words:

> 1. Cleaning room: we want this to be a minigame where the user brings a gun to the desk and is
>    prompted to clean with `<current tier item>`.
>    a. The item should be whatever is unlocked with the ladder. It should be in the spec, starting
>       with paper towels and water. The lowest tier should only remove the stink effect and maybe
>       some of the dirt. It should unlock some value, but not much.
>    b. Add the tiers to the ladder at: room unlocked, two levels after that, and two more levels
>       after that. This will interleave with the photo ladder.
>    c. For the gameplay: the user will use the wasd keys to rotate the gun around and use the mouse
>       to "scrub" the gun. it should be cleaned as they move it with a bar indicating their progress
>       against the maximum. The game should end automatically when completed and leave the gun in
>       their hands.
> 2. Photography: the user should bring a gun and set it on the shelf to take a picture.
>    a. the user should have to adjust focus, aperture, and exposure and be holding the camera. wasd
>       should be disabled, they should be at a fixed point.
>    b. the camera should have some sway that they will have to fight.
>    c. the room lighting should be poor at the first tier, causing the user to likely take a blurry
>       photo.
>    d. we should capture the photo and show it to the user, allowing them to retake if they want.
>    e. we should estimate the value increase from the photo and show the user.
>    f. increased tiers will make it easier by adding a camera with automatic controls and a tripod.
>    g. the second tier should come 2 levels after the first and fix the lighting and add automatic
>       light balancing, the third tier should come two levels after and add a tripod so the user
>       basically just has to line up the shot and shoot for the best picture.

---

## 0. What already exists — this is a rework of two stubs, not new ground

Both mechanics are already in the engine as **one-line stubs**, and both are reachable today.
The work is to replace the stubs with the games, keeping the commands' shapes where they still fit.

| | today | where |
|---|---|---|
| clean | `cleanGun {id}` — **instant**, needs the gun carried, subtracts `CLEAN_STEP 0.06` once, floors at `CLEAN_CAP_BASELINE 0.25`, refuses past the cap with *"Baseline supplies can't get it cleaner"* | `GameEngine.ts:2289` |
| photo | `photographGun {id, quality}` — **quality arrives from the caller**, clamped to `[0.15, 1]` | `GameEngine.ts:2295` |
| price | `gunValue = baseValue × (1 − RUST_VALUE_LOSS·fouling) × (photo ?? NO_PHOTO_FACTOR)`; `RUST_VALUE_LOSS 0.95`, `NO_PHOTO_FACTOR 0.5` | `GameEngine.ts:3051` |
| prompt | `bench` and `photo` are already `NearbyTarget` kinds, offered **only while carrying a gun**, at `BENCH_INTERACT [0, 17.2]` and `PHOTO_INTERACT [−1, −10]` | `WarehouseRenderer.ts:2514-2525` |
| rooms | `Photo Room` (−5..3, −12..−2) and `Cleaning / Mod` (−5..5, 12..19) both exist and both start locked | `WarehouseRenderer.ts:182,193` |
| fouling art | three visual stages that **must straddle `CLEAN_CAP_BASELINE`** — moving the cap breaks the art | `src/render/gun-fouling.ts:23-28` |

The supply ladder is already **named in the spec** (DESIGN §4.4 / line 406): *paper towels + water
(baseline, always in stock) → brake cleaner + rags → professional solvents + patches.* That is the
"starting with paper towels and water" the brief asks for, and it is three tiers, which matches
three ladder rungs exactly.

---

## 1. Cleaning

### 1.1 The tier item, and what each tier can reach

The bench names the supplies it has: **`[F] CLEAN <gun> WITH PAPER TOWELS + WATER`**. The item is
whatever the highest unlocked supply tier is — never chosen by the player, never a consumable the
player carries (see **Q1**, this reverses a recorded ruling).

| tier | rung | supplies | fouling floor | value it reaches | reads as |
|---|---|---|---|---|---|
| 1 | 4 — the room's own unlock | paper towels + water | **< 0.5, see below** | ~57% | the stink goes, the rust stays |
| 2 | 6 | brake cleaner + rags | **0.25** *(ruled)* | **76%** | dirt out, patina still there |
| 3 | 8 | professional solvents + patches | **0.0** *(ruled)* | **100%** | clean |

**Ruled 2026-12-23: the old baseline number moves down a rung.** "76 is way too high for tier 1 —
that should likely be tier 2, with tier 3 being 100." So `CLEAN_CAP_BASELINE = 0.25` stops being the
*baseline* cap and becomes **tier 2's** floor, and tier 3 reaches fouling 0 outright. Value is
`1 − 0.95 × fouling`, so those are 76.25% and 100% exactly.

⚠ **Tier 1's floor is not a free number, and the constraint is in the art, not the economy.** Stink
is stage 2 and stage 2 is `rust ≥ 0.5` (`FOUL_STAGE_BREAKS = [0.12, 0.5]`, and the stink cloud is
gated on `stage === 2`). The brief says tier 1 "should only remove the stink effect", so **tier 1's
floor must land strictly below 0.5** or the gun it cleans still stinks and the tier does not do the
one thing it was described as doing.

**That collides with "maybe some of the dirt."** The opening pile is at fouling 1.0, so getting
below 0.5 means removing **more than half the fouling** — there is no floor that both kills the
stink and leaves most of the dirt. The two halves of that sentence cannot both be literal.
Proposal: **floor 0.45** — stink gone, 57% of value, and still a clear 19-point gap under tier 2's
76% so the ladder means something. The alternative, if playtest says tier 1 feels like too much
progress, is to **raise the stink threshold** (stage 2 starting higher than 0.5) so a shallow wipe
can clear the smell while leaving the grime — that is an art change affecting every gun, not a
cleaning number. **Q2 is therefore half-open: the number is still to be picked.**

⚠ Whatever it is, `gun-fouling.ts`'s breaks must still straddle it, and the file's own warning says
so — the old `[0.34, 0.67]` let a baseline wipe render spotless while `gunValue` still charged 23.75%.

### 1.2 The minigame

- **Entered from the bench while carrying the gun.** The gun stays in the player's hands
  (*"leave the gun in their hands"*) — so this is a **mode inside the warehouse view**, not a
  screen swap, and the carried viewmodel is already on its own render layer (`LAYER_OVERLAY`).
- **WASD rotates the gun.** Not movement. In this mode WASD is re-bound to rotation, and the
  movement handler must not also run — one owner per key, the same rule the E/F split follows.
- **Mouse scrubs.** Scrubbing removes fouling as it moves; **a bar shows progress against the
  maximum** — see **Q3** for which maximum.
- **Ends automatically when the tier's floor is reached**, and the player is left holding the gun.
  No confirm key, no exit ritual: the job is done, the hands are full, the game says so.
- **Escaping early must keep the progress.** A player who stops halfway has cleaned halfway; the
  fouling number is already written. (Proposal — not in the brief. The alternative, all-or-nothing,
  punishes exactly the interruption the delirium effects exist to cause.)

### 1.3 Where the fouling actually comes off

Proposal, to confirm: fouling falls **per scrub tick** (reuse `CLEAN_STEP`) but only while the
mouse is actually moving over the gun, and rotating with WASD **exposes** a face rather than
cleaning it — so the gun has to be turned to reach every side. That gives WASD a job that is not
"hold a key and wait", which is the difference between a minigame and a progress bar with extra
steps. **Q4**: whether an un-turned face is *immovable* (real gating) or merely slower.

---

## 2. Photography

### 2.1 The setup

- The gun goes **on the shelf** — it leaves the hands, unlike cleaning. The camera is what is held.
- **Fixed point, WASD disabled.** The player cannot walk during the shot.
- **Two controls to fight: focus and SHUTTER.** Keys are **not specified in the brief** — see
  **Q5**.
- **Sway the player has to fight** (DESIGN already carries *"steadiness/sway tuning"* as TBD).
- **Tier 1 lighting is poor**, so a naive shot comes out blurry.

### 2.2 Shot → review → retake

1. Shoot. **Capture the frame** — a real render of the gun, not a number.
2. **Show it to the player.** They may **retake**.
3. **Show the estimated value the photo adds.**
4. Commit, or retake.

### 2.3 Tiers

| tier | rung | gear | shots | what it fixes | what is left to the player |
|---|---|---|---|---|---|
| 1 | 3 — the room's own unlock | **instant camera**, poor light, hand-held, manual everything | **3** | nothing | focus, shutter, sway, and *spending the shots* |
| 2 | 5 | **digital** — fixed lighting | **unlimited** | the light | focus, shutter, sway |
| 3 | 7 | **tripod** | unlimited | sway | line up the shot and shoot |

**Ruled 2026-12-23: the shot budget is the answer to the retake loop.** *"Maybe tier 1 gives you 3
tries, polaroid style; tier 2 gives you unlimited tries, digital camera."* That is the scarcity the
mechanic needed, and it arrives dressed as gear rather than as a rule — the player experiences "I
have three sheets of film" rather than "this feature is rate-limited". It also lands on the same
rung as the lighting fix, so tier 2 is a genuine upgrade in two ways at once.

Note what this does to tier 1's decision: with only three sheets **and** the value estimate on
screen (req. 2e), the player is now making a real choice about when to stop — which is what makes
the estimate worth showing at all. See **Q10** for the one thing still undecided about it.

The brief's (f) says *"a camera with automatic controls and a tripod"*; (g) then splits that across
two rungs and names only **light balancing** for tier 2 and **the tripod** for tier 3. **(g) is the
refinement and supersedes (f)**, but it leaves focus and the shutter unassigned — at tier 3 the
player "is basically just lining up the shot", which cannot be true while they are still
hand-focusing. **Q6**: tier 3 auto-focuses, so tier 3 really is *line up and shoot*.

**⚠ Q6 is now HALF-ruled and the other half is a deliberate divergence.** Tier 3 keeps autofocus
and loses sway. It does **NOT** get an automatic shutter. An auto-exposing body would delete the
room's own hazard — the tube that fails mid-shot — because the camera would simply compensate for
it, and the flicker is the reason the tier-1 room is interesting. So the shutter is manual at every
tier, and what tier 3 buys is a steady frame, not a smarter one.

---

## 3. The ladder — this is the ladder rework that was already pending

> **⚠ SUPERSEDED (2026-12-23).** The room row of the table below is wrong: the room unlock order
> was then ruled as **Storage L1, Photo L2, Cleaning / Mod L3** (three consecutive rungs, on the
> thresholds slots 2/3/4 already use). The gear rungs did not move — still L5-L8 — so the
> "room unlock, then two levels, then two more" spacing below no longer describes the shipped
> ladder and was never chosen as a spacing in its own right. `DESIGN.md` §4.7 holds the landed
> version; the table stays as the record of what this ticket specced.

`progression.json` today has **five** rungs, `[-2000, 0, 500, 1500, 3000]` → levels 0-4. Rooms sit
at Storage 500 (L2), Photo 1500 (L3), Cleaning / Mod 3000 (L4). The brief's spacing —

> room unlocked, two levels after that, and two more levels after that

— puts the two ladders six rungs apart and interleaved, which is exactly the interleaving asked for:

| level | savings | what opens |
|---|---|---|
| 2 | $500 | **Storage** room |
| 3 | $1,500 | **Photo Room** + photo tier 1 |
| 4 | $3,000 | **Cleaning / Mod** + cleaning tier 1 |
| 5 | TBD | **photo tier 2** — lighting + auto light balance |
| 6 | TBD | **cleaning tier 2** — brake cleaner + rags |
| 7 | TBD | **photo tier 3** — tripod |
| 8 | TBD | **cleaning tier 3** — solvents + patches |

Two consequences that are easy to miss and must be handled:

- **The ladder has to grow from 5 rungs to 9.** This is the pending ladder rework
  (`PALETTE_RUNGS` already names index 6, which nothing else reaches) — **this brief is what
  defines it**, so the rework is no longer blocked on a guess.
- **Rungs 5-8 open no desk slot.** `progression.json`'s own comment ties slots to the catalog: five
  slots because `investables.json` holds exactly five assets. So the top four rungs are **gear-only**,
  and the desk's slot strip must not promise a sixth slot it cannot have. A rung that unlocks
  nothing visible on the desk is fine; a rung that *says* "LEVEL 5" next to five slots is not.
- The thresholds for L5-8 are **invented numbers** like the rest of the room ladder, and stay
  labelled as unplaytested.

---

## 4. Open questions — decisions the brief did not make

These are the ones I should not invent. Proposals are mine and flagged as such.

**Q1 — ✅ RULED 2026-12-23: permanent, for now.** *"Let's say they're permanent for now. Maybe we
tie that to a ledger item later, like a monthly fee, but not now."*

This **overrules DESIGN §4.4 line 406**, which called the supply tiers *"a **consumable** tier
ladder"* — corrected there in the same pass, with the monthly-fee idea recorded as the deferred
option rather than deleted, because it is the answer to the *"which account pays"* note §4.4.1 has
been carrying unanswered. A recurring supply fee would be a business expense, which is the one kind
of pressure this sim is short of; it is simply not this ticket. **Prototype saves need no migration**
— nothing about supplies is stored, the tier is derived from the ladder on read.

**Q2 — What are the three fouling floors?** The brief only says tier 1 is "not much". Today's
`CLEAN_CAP_BASELINE 0.25` yields 76% of value, which is *a lot* for a paper towel. Proposal: tier 1
**0.60**, tier 2 **0.25**, tier 3 **0.0** — so tier 1 moves a fouled gun from 5% → 43% of value
(real progress, not a payoff), and the old 0.25 becomes tier 2. ⚠ `gun-fouling.ts` **must straddle
the new tier-1 floor**, so the art thresholds move with it.

**Q3 — "progress against the maximum" — which maximum?** Proposal: **the tier's own floor**, with
the unreachable remainder drawn as dead track. That makes the ceiling *visible* instead of implied,
which is the same reasoning that put guns upright in the holster (a container that hides its
contents makes the mechanic unreadable). The alternative — a bar to spotless — would mean tier 1
could never fill, which reads as broken rather than limited.

**Q4 — Does an un-turned face clean at all?** Proposal: yes, but **slower**, so turning is a
multiplier and not a gate. Hard gating risks a player scrubbing vigorously at a face that silently
does nothing, which is indistinguishable from a stuck input.

**Q5 — What keys are focus / shutter?** Not in the brief. Proposal: **scroll wheel steps focus,
`[` / `]` step the shutter.** Needs a ruling because the key row is a promise and this screen will
have to print it.

**⚠ Q5 WAS ANSWERED DIFFERENTLY BY A LATER REQUEST (2026-12-23), and the answer is the shipped
one.** The aperture and the exposure knob are **gone**: *"drop aperture entirely — exposure should
just be shutter speed"*, plus *"exposure should be a pip-based feedback bar like a real camera's
meter"*. So there are now **two** knobs, not three:

- **`[` / `]` step the SHUTTER** through `1/15 → 1/30 → 1/60 → 1/125 → 1/250` — whole stops. The
  shutter is the exposure control; there is no separate exposure value to learn.
- **FOCUS IS A FUNCTION OF DISTANCE**, ruled on a later playtest pass: *"make sure focus is a
  function of distance"*. The ring maps 0..1 → **0.6 m .. 7 m** logarithmically, and the error is
  measured in **octaves** off the subject's real distance (three-quarters of an octave is the sharp
  band). The per-gun hash this replaced made the sweet spot a property of *which gun you were
  holding* — invisible, unlearnable, and not something a lens does. Distance is a property of the
  room, it is what a real focus ring is set against, and it ties the knob to WASD: **step in and
  the picture goes soft until the ring follows you.** The card prints the ring's focal distance in
  metres; the live feedback is the picture itself, which the lens shader blurs.
- **The viewfinder window stays SMALL, and the CARD is what goes edge to edge.** The letterboxed
  mask (pure-black surround) was deleted once on a misreading of *"the box can go edge to edge"* and
  put back at once — it is the strongest cue that a station is a **MODE over the live room** rather
  than a new screen. It was then ENLARGED to 7%/9% on the theory that "more integrated" meant a
  bigger window, and that was wrong too: *"it looked good small, I was just saying the UI could go
  edge to edge instead of showing a tiny sliver of viewfinder"*. So the window is **13% / 18%** and
  the card runs down to the bottom of the screen. **The card's fieldset title is gone** — it read
  `PHOTO STATION` two lines under a HUD bar that already said `PHOTO ROOM`, i.e. it named the room
  the player was standing in.
  ⚠ **The two numbers are one SCSS variable, because the mask is PURE BLACK.** Anything whose box
  reaches into the masked band is not dimmed — it is not drawn. The first pass at "card to the
  bottom edge" put 88 px of the review card under the black at 1100×800: `BEST CASE` printed,
  `VALUE` did not, and the border stopped mid-box. `$vf-inset-v/h` and a clearance derived from it
  (`calc($vf-inset-v + 1vh)`), and note that a percentage `padding-bottom` resolves against WIDTH,
  so the vertical inset had to become `vh` for the derivation to be on the right axis.
- **The tube now DIMS FOR A STRETCH, not just flashes.** Flutter alone (7 cells/s) is a hazard you
  can ignore — every dropout is shorter than a blink, so the right play is to press the button and
  hope. A second, slower layer (a ~1.15 s cell at 1.0 / 0.80 / 0.55) sits under it, so the room is
  measurably dark for a second or three, the meter drops and STAYS down, and the player has to
  choose: slow the shutter and take the smear, or wait. Measured over 60 s the darkest whole second
  averages 0.16 against a brightest of 0.94 — that contrast is the mechanic.
- **The film budget is SUSPENDED** (2026-12-24, *"space is NOT working in my test. likely because i
  hit the 3 photo cap before. remove it for now."*). `PHOTO_SHEETS_ENABLED = false` — a FLAG, not a
  deletion: the arithmetic, `PHOTO_SHOTS_TIER1` and the card's sheet row are all still there, and the
  debug toggle that used to shoot through the budget is **gone**, because an override of a branch the
  simulation never takes is a dead control. **What is lost while it is off:** the review's value
  estimate stops being a decision — `gunValue` is deterministic in `photo`, so unlimited retakes is
  "re-shoot until it stops moving" with nothing to weigh. That reading is recorded here so it can be
  argued with when the budget comes back.
- **The review print is a REAL photograph now.** `WarehouseRenderer.grabFrame()` reads the render
  canvas at the moment of the shot: `preserveDrawingBuffer: true` (a key handler runs between frames,
  so without it the read is blank and looks exactly like a photo that never captured), **cropped to
  the viewfinder window** by reading `--vf-inset-v/h` back out of the stylesheet that draws the mask
  — the black surround is over the eyepiece, not part of the room, and a print that included it would
  be a picture of the screen. The stand-in's `blur()`/`brightness()` filter is **gone with it**: the
  frame it copies is already defocus-blurred by the lens shader and exposed by the very shutter the
  grade comes from, so the filter blurred an already-blurred frame by a fixed 6px that had nothing to
  do with *why* the shot lost points.
- **The card no longer names the gun**, and no longer prints "— 3 SHEETS" unless the budget is being
  spent. The HUD bar two lines up reads `CARRYING <NAME> FOUL … PHOTO …`; a title that advertises a
  constraint the code does not impose is a label that lies.
- **The flow is TWO STEPS, and the cap is gone.** Shoot → review → decide. `PHOTO_SHEETS_ENABLED`
  is false, so there is no maximum number of photos: the gate is the review itself. **A retake goes
  back into the camera with every control on its default** — a retake that carried the last ring
  position and the last shutter forward is a retake with the work already done, so the second sheet
  would buy a confirmation rather than a decision. `PHOTO_FOCUS_DEFAULT` is one constant because
  the open and the retake both write the rig AND the station signal.
- **The review is a bar toward the best case.** `[██████░░░░]  $18` with the achieved `$10` stacked
  directly under it. Two labelled rows made the player do the division; the bar answers "is that
  good?" without arithmetic, and the numbers stay because a bar with no scale is a shape.
- **THE TOP-TIER CAMERA HAS NO GRAIN** — and it has to be switched off in the VIEWFINDER, not in the
  print, because the print is a copy of the frame. Scoped to the station, **not** to the whole
  warehouse at tier 3: the grain is the look of the building, and buying a better camera should not
  repaint every room. Grain now has ONE writer (`applyGrain()`), because the debug flat-lens switch
  and the photo station were both writing `uniforms['grain']` and the later one to run won.
- **A focus mark on the viewfinder.** `[ ]` at dead centre: green `[·]` sharp, amber `[ ]` drifting,
  **red `[×]` off** — *"a little too hard to tell when it's in focus when everything is going on. I
  like the chaos, but a small indicator will help."* The glyph changes shape as well as the colour,
  so it still reads without the red. It is cut from the SAME `focusError` the lens shader blurs by,
  so it cannot report SHARP over a soft frame. The `+` crosshair **stands down while it is up** —
  two marks at dead centre is one mark too many in the busiest frame in the game.
- **⚠ A CONTRADICTION FOUND IN PLAYTEST, and the rule it produced: a readout's thresholds must not
  be independent of the verdict it is supposed to predict.** *"I'm getting 'out of focus' for an
  image that said it was in focus in the viewfinder."* Both halves were computing correctly and the
  pair was incoherent:
  - `gradeNote` took `Math.max` over the three failure terms and printed the winner **as a verdict**.
    That is a superlative answering an absolute question — a shot with a fifth of its quality gone to
    misfocus is "OUT OF FOCUS", and so, technically, is a near-perfect frame with a hair of smear,
    because misfocus merely out-ranked the others.
  - The mark's green ran to a THIRD of the range, on the reasoning that `quality` is linear in
    misfocus. Which is why a 0.20 misfocus — quality 0.80, under the good line, blamed on focus —
    still wore a green `[·]`. Reproduced: `mf 0.200, band 0 (SHARP), q 0.80 → "OUT OF FOCUS"`.
  - **The fix is one shared cut, not two tuned ones.** `NOTE_FLOOR = 0.12` is the smallest failure
    the review may BLAME — below it a term is not a cause, it is a thing the player cannot see and
    cannot fix, and naming it sends them to turn a control that is already right. `FOCUS_MARK_BANDS`
    now opens AT that number, which makes "the mark is green ⟹ the note cannot say OUT OF FOCUS"
    structural rather than a promise. The red cut is the same radius argument one step up (0.5 is
    ~3.5 canvas px of defocus, which is mush rather than a hair of softness).
  - Every note now names the CONTROL too — `OUT OF FOCUS — TURN THE RING` — because what-went-wrong
    without what-to-do sends the player back to the knob they already turned.
  - When NOTHING clears the floor the note says nothing, deliberately: inventing a culprit is the
    bug. Bounded at the other end — with every term just under the floor quality bottoms out near
    0.70, so this is a "70–85% with no single culprit" note, not a silent failure.
- **THE PHOTO GRADE TAXES THE SUBJECT'S FILTH.** *"Let's make sure the shot grade takes into account
  the filth level of the gun. I know this is a bit of a double tax but the payoff is making sure the
  user cleans the gun before taking the picture once they can. A full fouling level shouldn't drop
  the photo's value by more than 25%."* `PHOTO_FOUL_LOSS = 0.25`, linear in `gun.rust`, so full
  fouling costs exactly a quarter of the shot.
  - **It IS a second tax and it is deliberately so.** `gunValue` already takes up to 95% off the
    SALE (`1 - RUST_VALUE_LOSS * rust`); the photo takes up to 25% more off the shot. They land on
    different decisions — the sale tax punishes selling dirty, which a player can dodge by selling
    later, while this punishes PHOTOGRAPHING dirty, which is the step that produces the number they
    are chasing.
  - **It is what makes the ORDER matter.** `gun.photo` is stored at the shutter, so clean-then-shoot
    outscores shoot-then-clean, and only the first order pays. That is the payoff being asked for.
  - Capped at a quarter because the run STARTS with every gun maximally fouled and the cleaning
    bench is several rungs away: uncapped, the first photograph would be worthless rather than worse.
  - Fouling sits in `PhotoInputs` beside `subjectM`, **not** on `PhotoRig` — it is a property of what
    is in the frame, and the same camera should grade a spotless pistol and a caked rifle differently.
  - The note is `DIRTY GUN — CLEAN IT FIRST`, which is the only diagnosis that sends the player OUT
    of the station instead of to a knob in it. Below the floor it is not mentioned at all.
  - Measured live: pinned-light pairs, **ratio 0.7500 exactly**; dirty `DIRTY GUN — CLEAN IT FIRST`,
    clean no note. The ceiling (`gunValue` with `photo: 1`) is untouched by the tax, so the review's
    bar still reads as "fraction of the best possible".
- **THE REVIEW CARD WAS REBUILT around the score.** *"Put the positive attributes first and remove
  that whole 'THE LIGHT FAILED' status line... Let's remove the dollar values, since this is going
  to end up being an input into the total possible value of the gun, not a fixed dollar range."*
  - `PHOTO SCORE` is the title (the camera tier was the rig card's, and writing row 1 on BOTH faces
    left the tail of `INSTANT CAM`+`ERA` standing under the new title — **"PHOTO SCOREERA"**).
  - **The bar is the SCORE**, not a price ratio. It drew `value / ceiling`, which the request
    removed twice over: the photo is an input into the gun's value, not a price of its own. The
    percentage beside the title is its scale, so it is not a shape without numbers.
  - **No dollars, no status line.** `Shot` lost `value`, `ceiling` and `note` — three fields nothing
    read any more. The +/- list is the diagnosis now, per attribute, instead of one superlative.
  - **Pluses first.** Leading with the red made every review read as a scolding, even a good shot.
  - **ENTER ACCEPT / ESC RETAKE.** ESC is still "back out one level" — the station off the rig face,
    the sheet off the review — so one key keeps one meaning at two depths. ENTER ACCEPT was DEAD on
    the first pass: the review guard returned before the key was read, so the card advertised a key
    that did nothing.
  - **The "N sheets left" row is gone and so is its cause.** It printed `gun.shotsLeft` off the
    save, and while `PHOTO_SHEETS_ENABLED` is false that field is a stale artifact of an older save
    — the user's screenshot showed `0 sheets left` against a camera with unlimited film. The engine
    toast printed the same lie and is gated the same way now.
- **FRAMING IS SCORED, and the obvious version of it is wrong.** *"Points should be docked for
  including the wall... this might be tricky, so we can push back, but we need some way to quantify
  how visible the gun is in the frame."*
  - `WarehouseRenderer.photoFraming()` projects the subject's bounding-box corners and publishes
    three numbers: **coverage against this gun's own opening framing** (`ratio`), **how much of it is
    outside the frame** (`crop`), and **how far off centre** it sits (`off`). `framingError` takes the
    worst of the three, because they are opposite failures — backing off makes the gun small, leaning
    in crops it, and pointing past it leaves it the right size and off centre. No single coverage
    number can tell those apart.
  - ⚠ **An absolute coverage threshold would have been a bug, and measuring it is what caught that.**
    At one pose, one distance: a SIG P365 covers **0.019** of the frame and a Mosin-Nagant **0.38** —
    a 20x spread, because a rifle really is the bigger subject. A band tuned to either end would
    grade the CONTENT LIST rather than the photograph. So coverage is scored against the same gun's
    own reference framing, captured per station open.
  - ⚠ **Two ways the reference could be wrong, both found by measurement.** It cannot be taken in
    `setPhotoSubject` (the camera still points wherever the player was looking) **nor** in
    `aimAtPhotoSubject` (`yaw`/`pitch` are only written into the camera by the update loop, so the
    projection uses the previous frame's matrix). It is deferred to the next frame with the matrices
    refreshed by hand. Verified: **ratio 1.009, crop 0, off 0.137** at the opening pose.
  - ⚠ **The off-centre band has to clear the hand tremor's own swing (~0.16 of a frame).** The first
    value (0.15 free) charged a Framing minus to every well-framed shot — the grade was scoring the
    shake as bad composition. Now 0.30 free / 0.75 full.
  - ⚠ **A probe that poses before `pos.y` finishes easing aims the camera at the ceiling** (pitch
    came out +1.29 rad) and every framing number then reads "out of frame" about a product that is
    fine. Same class as the stale-`ng serve` trap: the number the code cannot produce.
- **THE CAMERA TIER NOW CAPS WHAT A GUN CAN BANK.** *"Each camera has a higher contribution to the
  total price threshold... tier 3 camera (good shot) and tier 3 cleaning will bring a gun to its
  full latent value for sale."* `PHOTO_TIER_CEIL = [0.7, 0.85, 1.0]`, applied by `photoFactorOf` at
  the shutter, so the ladder is 0.5 (no photo) → 0.70 → 0.85 → 1.00 and the top rung needs BOTH
  tier-3 services (cleaning is the other half of the ceiling — `CLEAN_FOUL_FLOOR[2]` is 0).
  - **The cap is applied where the shot is BANKED, not at sale time**, because `gun.photo` is the
    number the review card showed and the top bar reads. Capping in `gunValue` would leave the card
    and the bar disagreeing about the same photograph.
  - ⚠ **THE CAPS SIT ABOVE `NO_PHOTO_FACTOR`, deliberately.** A camera that could not beat no photo
    would make the first room unlock a downgrade.
- **⚠ LONG GUNS WERE BEING GRADED FOR THE STATION'S FRAMING, not the player's.** *"Make sure good
  photos can be taken of longer guns. They might be getting too much of a framing penalty since you
  can't keep them in front of the backdrop."* Confirmed by measurement, and worse than a tuning
  number: `ratio` was per-gun but `crop` and `off` were graded against FIXED thresholds. At the pose
  the station hands the player for free, a Mosin-Nagant measured **crop 0.55–0.61** against
  `FRAMING_CROP_FULL = 0.34` and **off up to 0.78** against `FRAMING_OFF_FREE = 0.30` — a FULL
  framing penalty for the opening pose, unavoidable by skill, because the camera distance is fixed by
  where the player stands and a 1.1 m rifle genuinely does not fit the backdrop at it.
  - **ALL THREE TERMS ARE NOW EXCESSES OVER THE POSE THE STATION HANDS YOU.** `photoFraming()`
    subtracts the reference crop and off from the live ones, floored at 0, so the opening pose is the
    zero for every term and the player is graded on what they DO to it. `framingError` needed no
    change — it already divides by a full scale.
  - Measured after: **crop and off are 0 at the reference pose for every gun in the inventory.**
  - ⚠ **A FALSE ALARM, recorded because the wrong claim was written down first.** A probe that
    called `setPhotoSubject`/`aimAtPhotoSubject` DIRECTLY measured `ratio` swinging 0.67 → 1.75 for
    the same gun, and this ticket said the yardstick was still racing. **It was the harness.** Those
    two calls skip `setPhotoCamHeld(true)` and `setLookShake(0,0)`, which the station's real F-press
    does, so the probe was measuring a camera that was never posed. Through the real route the ratios
    are 0.91 / 0.93 / 1.09 / 1.35 for Mosin-Nagant, AK-47, Mossberg 500 and Makarov PM — the
    yardstick works. **Measure through the route the player takes, or the spread is the harness.**
  - **ONE REAL RESIDUE:** the first gun opened in a session (SIG P365 in the run above) read
    `ratio 4.866, off 0.615` while every later gun read ~1.0. Something about the FIRST
    `aimAtPhotoSubject` of a session mis-measures — a stale reference or an aim that had not landed.
    Narrow, reproducible, and not yet diagnosed.
- **THE CARRYING LINE IS A VALUE BAR.** *"Remove the 'Carrying' text, but just show the name and
  then a compound bar that shows the total value... maybe color coded bar segments?"*
  - `GLOCK 19  [brown fill / grey track][grey track]  $202` with `CONDITION` and `PHOTO` under the
    halves they name. "Carrying" restated what the player could see in their hands and FOUL/PHOTO
    are the two INPUTS; what they act on is what those inputs are worth.
  - **ONE TRACK, TWO STACKED SEGMENTS, and the price is CURRENT / LATENT.** *"I want it to feel like
    condition and photo contribute to the same total, so the cyan bar stacks against the brown...
    show the current range compared to the theoretical total."* `gunValueParts()` splits the product
    into DOLLARS — condition owns everything up to the no-photo price, the photograph owns what it
    added above that — so `condition$ + photo$ === gunValue(gun)` by construction and the bar is one
    total filling in two colours. `latent` is `baseValue`, which the content file already documents
    as "the in-game clean+photographed 100% price", so `$109 / $350` needs no new number.
    ⚠ The two half-width meters this replaced could not say that: a full brown beside a half cyan
    left the eye to work out whether either was near done.
  - ⚠ **Two captions on one row need a floor between them.** The photo caption tracks the seam, so a
    short brown segment put its `P` on top of CONDITION's `N` — **CONDITINO**. Both were drawn at a
    column derived from the same split.
  - ⚠ **EACH SERVICE GETS ITS OWN HALF OF THE BAR.** *(superseded by the stacking above, but the
    overflow it records still holds and is why the segments are drawn at FRAC 1 over their own run)* They multiply into the price and each runs
    0..1, so scaling both against one track overflows it — a spotless photographed gun came to 1.85
    of the bar width and the tail painted over the price.
  - ⚠ **`meter` TINTS ITS WHOLE RUN.** An empty PHOTO half drawn in cyan was a cyan dither across
    the whole half — a contribution the player never made. The neutral grey track is painted first
    and the fill overpainted at **width n, frac 1**; passing `width halfW, frac r` paints the empty
    cells in the fill colour and reads as a longer full bar than it is.
  - **NO PHOTOGRAPH MEANS NO CONTRIBUTION, not "half."** `gunValue` still charges
    `NO_PHOTO_FACTOR`, but the bar reports work DONE. The caption goes dim with its track empty —
    unavailable and zero-performed are different facts.
- **⚠ ESC CANNOT BE A STATION KEY — the browser eats it.** *"The 'pause' action on esc is
  conflicting with the modal dismiss after taking photos."* Chrome CONSUMES the Escape that
  releases pointer lock and never delivers it to the page, so the station's ESC branch could not
  run at all while it held the lock: the press dropped the lock, `gatePaused()` drew over the
  review, and the retake silently did not happen. Both station cards were advertising a dead key.
  - **SPACE is the shutter on the rig face and the RETAKE on the review** — one meaning, two faces.
  - **ENTER CONFIRMS THE FACE at both depths**: keep the photograph when there is one, stand away
    from the camera when there is not. The clean bench's `ESC LEAVE` became `ENTER LEAVE` for the
    same reason, and `ESC STOP` on the rig card became `ENTER STOP`.
- **The exposure meter is a READOUT, not a control.** A 21-cell track with `+` at centre, a needle
  (`<` / `>` / `O`) that moves with the current light, and a stops number. It cannot be adjusted —
  it tells you which way the shutter has to go. That matters because the light **moves**: the
  failing tube makes the meter wander, so the player times the shutter to the room instead of
  setting it once and walking away.
- **A slow shutter smears — by a MEASURED DISTANCE.** Three.js has no motion-blur pass worth using
  here: `AfterimagePass` exists but its fragment is `max(new, old)`, a light *trail*, which would
  paint the white backdrop's ghost over the gun. So the smear is a measured **exposure integral**:
  `exposureTravelPx(pxPerSec, shutterIdx)` = how far the image travelled while the shutter was open,
  in **pixels**, measured every frame off the camera's own aim through a pinhole conversion
  (`focal = (height/2)/tan(fov/2)`) and clamped to 220 px. `SMEAR_PER_SEC` and the shader's
  unitless radius are gone; the radius is `travel × 0.5 px` over four taps each side. This is the
  fix for a smear that *"felt a bit disconnected"*: the mouse, the posture settle and the tremor all
  land in one number, **the grade reads the same getter the shader does**, so the preview and the
  score cannot disagree. Two riders:
  - **The `rig.sway` gate came OFF.** The tripod's benefit is that the tremor stops *moving the
    frame*; gating the grade on the rig on top of that also switched off the smear from the player's
    own pan, and a tripod does not freeze a pan.
  - **The station opens on the shutter the room is exposed for** (`defaultShutter(light)`, the step
    closest to correct) rather than the top of the dial, which in a dim room guaranteed a dark first
    shot and a scold before the player had touched anything.
  - **A camera snap is not motion.** `aimAtPhotoSubject()` snaps the aim, so without
    `resetCameraMotion()` the frame after the station opens measures the jump and smears the first
    half-second over a camera the player never moved.
  `SMEAR_PX_FULL = 150` (one full smear at that much travel) is **unplaytested**.
- **The hand tremor got stronger and SLOWER.** *"Sway against mouse needs to be stronger still, it
  feels like the mouse easily overrides it"* — amplitude went **0.045 → 0.085 rad yaw / 0.030 →
  0.055 pitch**, and the slow lobe's period went **0.8/0.63 → 0.42/0.37 rad/s** (15–17 s). Amplitude
  alone was half the fix: at the old rate a lobe completed a cycle inside the time it takes to move
  the mouse twice, so the aim sprang back before the player had committed to a correction and the
  whole thing read as jitter on a steady aim. The slow lobe is what makes the aim drift somewhere
  the player has to keep chasing.

**Q6 — Does tier 3 automate focus and the shutter?** Proposal: **yes** for focus. **The shutter is
ruled NO** — see the ⚠ note under §2.3 above; automating it would auto-compensate the failing tube
away and the room's hazard would stop being a hazard.

**Q7 — ✅ RULED 2026-12-23: a shot budget, not a clock cost.** *"Maybe tier 1 gives you 3 tries,
polaroid style; tier 2 gives you unlimited tries, digital camera."* Of the three ways out, this is
**(2)** — my proposal was **(1)**, retakes costing game-clock time, and it was not taken. Recorded
because the rejected option is not worthless: the clock route would have made the in-game clock
matter in the warehouse, and if the shot budget turns out not to bind, that lever is still there.

The hole it closes: `gunValue` is deterministic in `photo`, so an exact estimate plus unlimited
retakes plus no cost was a loop with no decision — re-shoot until the number stops moving. Three
sheets of film is a resource the player can run out of, and it arrives as *gear* rather than as a
rule. **Q10 below is the one thing the ruling leaves open.**

**Q8 — ✅ RULED 2026-12-23: stink is a function of the cleaning bar.** *"For the stink, just make
that a function of the cleaning bar and resolve that first, maybe?"*

**Verified before recording: this is already true in the code, so there is nothing to build.** The
stink cloud is gated on `stage === 2` (`WarehouseRenderer.ts:4774`) and `foulingStage()` puts stage 2
at `rust ≥ 0.5` — stink is already a pure function of the one fouling number, with no second stat
anywhere. A cleaner gun stops stinking on its own, which the code even comments ("a cleaner gun must
not still be stinking").

So the ruling costs nothing **except that it turns into a constraint on Q2**: if stink must go, the
tier-1 floor must be below 0.5, and that is what §1.1 now says. Had this been checked after the
numbers were picked, tier 1 would have shipped not doing the thing it was described as doing.

**Q9 — Prerequisite found while surveying, not part of the brief:** the `bench`, `photo` and `stage`
targets still use the **old distance-only comparison** (`bd < bestDist`) and never went through
`wins()` in the targeting rework (`6657fef` / `86df8d5`). So while carrying a gun, standing within
2.5 m of the bench prompts "clean" **regardless of which way you are facing** — the exact defect
fixed for litter and doors. Both of these minigames are entered from those prompts, so the prompt
quality is now load-bearing. **Proposal: fold all three into `wins()` in the same pass.**

---

**Q10 — NEW, opened by the Q7 ruling: after the third sheet, does the gun keep the BEST shot or the
LAST one?** The budget decides how many shots you get; it does not say what happens to the ones you
took. Proposal: **the best.** Taking the last would mean shot 3 could leave you worse off than shot
1, which reads as the game punishing you for having taken a shot at all — and a player who has just
spent a scarce resource should never come out behind for spending it. It also keeps the estimate on
screen honest: with "best of three" the number shown is the number that sticks.

⚠ Related and worth a look at the same time: at tier 1 the player has three sheets **and** the value
estimate. If the estimate updates live as they focus and open up, the first shot is usually already
the best they can do in three, and the budget stops being a decision. **Q11**: does the estimate only
appear **after** a shot is taken, or continuously while framing? Proposal: **only after a shot** —
three guesses you have to commit to is a minigame; a live number is a settings menu.

---

## 5. How we'll know it's done

- **Clean:** carrying a gun to the bench prompts with the *current tier's* supplies named; the minigame
  takes WASD for rotation and will not also walk the player; fouling falls only while scrubbing; the
  bar fills to the tier floor and **stops there**, not at spotless; the game ends itself and the gun
  is still in the hands. A tier-1 clean of a 100%-fouled gun does **not** reach the tier-2 floor.
- **Photo:** WASD is dead at the station; sway is present and fightable; a tier-1 shot in poor light
  is measurably blurrier than a tier-2 shot of the same framing; the captured frame is shown; the
  value estimate is shown; retake works; tier 3 needs only the line-up.
- **Ladder:** nine rungs; the interleaving is L3/4 rooms, L5/6/7/8 gear; **no sixth slot is ever
  advertised**; `levelFor()` names every new threshold rather than falling back to money copy.
- Headless probes for the fouling math and the ladder; a browser probe for the two key-mode switches
  (WASD-rotates vs WASD-walks) since those are the parts a headless test cannot see.
---

## 6. Build pass 1 — what shipped, and what the probe could not prove

Both stations are built and playable. Nine rungs, three clean floors, the film budget and the
photo rig are all in. `prototype/test-t69.ts` is 51 assertions; the browser probe
(`/tmp/t69ui.mjs`, 16 checks) covers the two key-mode switches and the overlay.

### 6.1 Both stations are MODES, not screens

Neither opens a canvas. The gun stays in the hands, the warehouse keeps rendering behind the
overlay, and WASD is re-bound for the duration. One `station()` signal owns "a minigame is up",
so the two can never both be open and the HUD can ask one question instead of two.

### 6.2 A defect the browser pass found that no unit test could

`cleanTiltFromKeys()` advanced the gun by a **fixed 1/60 s per rAF**, so the turn rate was
frame-locked: holding A took ~0.55 s at 60 fps and **~4 s** under swiftshader. Everything else
in the warehouse is dt-scaled, so a minigame that is not is a minigame that feels different on
every machine. It now takes the real rAF delta, clamped to 0.1 s so a stall or a tab switch
cannot snap the gun to its limit.

Also found and fixed on the way: the bench's old hold-F-scrub branch ran *before* the station
block and silently won, so the bench could never open; and the HUD kept advertising
`WASD MOVE` while a station owned WASD.

### 6.3 What is NOT proven, and why

**The square-on vs edge-on scrub rate is not measurable headlessly.** Synthetic `MouseEvent`s
do not deliver reproducibly under swiftshader: two passes that should have differed by ~2× both
came back with fouling moved by exactly one tick, identical to the byte. That is not evidence
the multiplier is broken — the pure math is covered (`scrubFactor`, and now `offFaceFromYaw` →
`scrubFouling`) — but it does mean the *wiring* was only ever checkable by a flaky probe, which
is why `offFaceFromYaw` was extracted into `station-rigs.ts` and unit-tested. **The feel is left
to a human playtest.**

Two earlier attempts read "edge-on does not clean at all". Both were probe bugs, not product
bugs, and both are worth recording because they will look like bugs again:

- A full square-on pass at tier 1 clears the whole band and **closes the station** (correct
  behaviour). The second pass then found no station.
- Holding **W** tilts in *pitch*, which the multiplier ignores — only yaw counts.

### 6.4 Open, carried forward

- **Pitch does not scrub slower.** W/S turns the nose away in the render but buys full rate.
  Probably should count; not designed.
- **Tier 1 and tier 2 render identically.** Both land in fouling stage 1
  (`FOUL_STAGE_BREAKS = [0.12, 0.5]`), so a 0.45 clean and a 0.25 clean look the same. A fourth
  break between them would fix it, but it would silently move which stage stinks — art pass.
- **The tier-1 floor `0.45` is invented.** Its only real constraint is "strictly below 0.5 or the
  gun still stinks". Unplaytested.
- **The print is a still of the FRAME, not of the gun.** `grabFrame()` copies the render canvas, so
  the photograph is whatever the viewfinder was showing — including the table legs and the guns
  behind the subject. A cut-out of the subject on a clean backdrop would be a studio product shot,
  and this is a guy in a room with a camera. Whether that is the right photograph is a design
  question, not a defect; flagged rather than assumed.
- **The gear thresholds are shape, not a curve.** 5000/8000/13000/20000 is a provisional
  interleaving to be replaced after playtest.

### 6.5 Where every question actually landed

| Q | Status as built |
|---|---|
| Q1 supplies permanent | Ruled. Implemented; tier derived from the ladder, nothing stored. |
| Q2 fouling floors | **Half-ruled.** `[0.45, 0.25, 0.0]` shipped. Tier 2/3 are the ruling; **tier 1's 0.45 is invented** and unplaytested. |
| Q3 which maximum | Built as proposed — the tier's own floor; the remainder is dead track. |
| Q4 un-turned face | Built as proposed — slower, not locked out. `scrubFactor` 1.0 → 0.35. |
| Q5 keys | **Overruled by a later request.** Wheel focus, `[` `]` **shutter**. Aperture and the `-` `=` exposure knob are deleted; exposure is a read-only meter. The wheel is in **notches** (`deltaY/120 × 0.03`), so a trackpad's small deltas move proportionally less than a mouse click — *"too sensitive on a trackpad"* was a units bug, not a sensitivity one. **Awaiting confirmation**: the key row is a promise. |
| Q6 tier 3 automation | **Half-ruled.** Autofocus and no sway, as proposed. **No auto-shutter** — it would compensate the failing tube away. |
| Q7 shot budget | Ruled. Three polaroid sheets at tier 1, unlimited digital after. |
| Q8 stink ∝ fouling | Ruled, and verified **already true** — zero lines. It produced the constraint that tier 1 must land under 0.5. |
| Q9 prompts through `wins()` | Done — bench and photo both rank on visibility now, not distance alone. |
| Q10 best vs last | Built as proposed — **best** shot sticks. Flagged as an assumption. |
| Q11 estimate timing | Built as proposed — shown on the review card, after a shot, never live. |

Everything in this table marked "as proposed" is **my proposal implemented, not a ruling**. They
are listed here so a playtest can reverse any of them without having to reverse-engineer what the
code decided.

### 6.6 Dressing (added to the brief mid-pass)

Both stations were empty tables while the game named their contents in the prompt. Two Blender
props closed that: `cameratripod.glb` and `benchkit.glb` (see
`references/blender-t69-builders.py`). Neither has a collider or any behaviour — they are absent,
not replaced by boxes, if a load fails.

Still unbuilt and still worth doing: **the pegboards are empty.** Three boards with 135 holes and
nothing hanging on them. Tools on them would finish the clean room; it was left out of this pass
rather than approximated badly.
