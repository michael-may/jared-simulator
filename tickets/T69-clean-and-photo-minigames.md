# T69 — The clean bench and the photo station become minigames

**Status: SPEC'D — not built.** Requirements recorded from the brief before the implementation
pass, per the request. Everything under **Open questions** is a decision the brief did not make
and that I should not invent; the proposals there are mine, flagged as proposals.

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

| tier | rung | supplies | fouling floor | reads as |
|---|---|---|---|---|
| 1 | 4 — the room's own unlock | paper towels + water | **TBD (Q2)** | the stink goes, the rust stays |
| 2 | 6 | brake cleaner + rags | **TBD (Q2)** | dirt out, patina still there |
| 3 | 8 | professional solvents + patches | **≈ 0** | clean |

⚠ **"The lowest tier should only remove the stink effect and maybe some of the dirt. It should
unlock some value, but not much" is in tension with a number already in the build.** Today's
`CLEAN_CAP_BASELINE = 0.25` is *generous*: it takes a fouled gun from 5% of value to **76%**. Under
the brief, tier 1 must be worth much less than that. So tier 1's floor is a new number and 0.25 is
no longer the baseline cap — it becomes roughly tier 2's floor. See **Q2**.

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
- **Three controls to fight: focus, aperture, exposure.** Keys are **not specified in the brief** —
  see **Q5**.
- **Sway the player has to fight** (DESIGN already carries *"steadiness/sway tuning"* as TBD).
- **Tier 1 lighting is poor**, so a naive shot comes out blurry.

### 2.2 Shot → review → retake

1. Shoot. **Capture the frame** — a real render of the gun, not a number.
2. **Show it to the player.** They may **retake**.
3. **Show the estimated value the photo adds.**
4. Commit, or retake.

### 2.3 Tiers

| tier | rung | what it fixes | what is left to the player |
|---|---|---|---|
| 1 | 3 — the room's own unlock | nothing; poor lighting, hand-held, manual everything | focus, aperture, exposure, sway |
| 2 | 5 | **fixed lighting + automatic light balancing** | focus, aperture, sway |
| 3 | 7 | **tripod** — sway gone | line up the shot and shoot |

The brief's (f) says *"a camera with automatic controls and a tripod"*; (g) then splits that across
two rungs and names only **light balancing** for tier 2 and **the tripod** for tier 3. **(g) is the
refinement and supersedes (f)**, but it leaves focus and aperture unassigned — at tier 3 the player
"is basically just lining up the shot", which cannot be true while they are still hand-focusing.
**Q6**: tier 3 auto-focuses and auto-stops too, so tier 3 really is *line up and shoot*.

---

## 3. The ladder — this is the ladder rework that was already pending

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

**Q1 — Are supplies a consumable or a permanent unlock?** ⚠ **This reverses a recorded ruling.**
DESIGN §4.4 line 406 says the supply tiers are *"a **consumable** tier ladder"* and DESIGN §4.4.1
still carries the unanswered note about *"which account pays"* for cleaning supplies. The brief says
*"whatever is unlocked with the ladder"*, which is a permanent gear tier with no cost and no restock.
The permanent reading is simpler, removes an unanswered economic question, and matches the photo
ladder's shape — **proposal: permanent, and the consumable ruling in §4.4 is overruled.** But it is
a real reversal with a real cost: a consumable is a *recurring business expense*, which is the one
kind of pressure this sim is otherwise short of. Worth a deliberate yes rather than a default.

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

**Q5 — What keys are focus / aperture / exposure?** Not in the brief, and WASD is taken by design
(disabled) and the mouse is taken by sway. Proposal: **scroll wheel steps focus, `[` / `]` step
aperture, `-` / `=` step exposure** — or, if a wheel is unreliable under pointer lock, three
numeric keys. Needs a ruling because the key row is a promise and this screen will have to print it.

**Q6 — Does tier 3 automate focus and aperture?** Proposal: **yes.** *"basically just has to line up
the shot and shoot"* cannot survive hand-focusing, and (g) already supersedes (f)'s grouping.

**Q7 — ⚠ If retakes are free and the value estimate is exact, photography is "repeat until 100%".**
This is the one I think is a genuine hole in the brief rather than a detail. `gunValue` is
deterministic in `photo`, so an exact estimate plus unlimited retakes plus no cost makes the photo
a pure loop with no decision — the player just re-shoots until the number stops moving. The brief
asks for the estimate (*"we should estimate the value increase"*) and for retakes (*"allowing them
to retake if they want"*) as separate features, and together they eat the mechanic. Three ways out,
**not interchangeable**:
1. **Retakes cost time** — the game clock runs, so a perfectionist pays in game-hours. Cheapest to
   build, and it makes the in-game clock matter in the warehouse.
2. **A shot budget** — film per gun, so the count is the resource. Reads as period-appropriate but
   adds an inventory the player has to manage.
3. **The estimate is not exact** — the buyer's number is a range, so "better" is never provable.
   Preserves the gamble but weakens the readout the brief asked for.
Proposal: **(1)**, because the clock is already the scarce resource in this game and it needs no new
economy. **Needs a ruling.**

**Q8 — Does cleaning remove the stink, or is stink a function of fouling?** The brief says tier 1
*"should only remove the stink effect and maybe some of the dirt"*, which reads as two separate
things. But DESIGN §4.4 settles that there is **one unified fouling bar** — *"no separate rust stat
and grime stat"* — and the stink motes are fouling's presentation. Proposal: **stink is a function
of fouling and is not separately removable**; tier 1 gets the stink to stop by getting the fouling
down to where the motes thin out. That keeps one number. If the brief really wants stink gone while
rust remains, that is a second stat and a ruling against §4.4.

**Q9 — Prerequisite found while surveying, not part of the brief:** the `bench`, `photo` and `stage`
targets still use the **old distance-only comparison** (`bd < bestDist`) and never went through
`wins()` in the targeting rework (`6657fef` / `86df8d5`). So while carrying a gun, standing within
2.5 m of the bench prompts "clean" **regardless of which way you are facing** — the exact defect
fixed for litter and doors. Both of these minigames are entered from those prompts, so the prompt
quality is now load-bearing. **Proposal: fold all three into `wins()` in the same pass.**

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