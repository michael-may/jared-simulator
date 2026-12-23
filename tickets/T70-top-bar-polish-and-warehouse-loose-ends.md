# T70 — top-bar polish, and six warehouse loose ends

Six asks from one playtest pass (2026-12-23), plus the standing jitter question. Tracked before
touching anything so the arc survives a compacted session.

**Source screenshot:** the Main Work Room, DOS view. `CASH 51.72` / `SAVINGS 1,500.00` on row 2,
`MOSSBERG 500 [bar] $16 / $450  CONDITION PHOTO` on row 3 over the bright ceiling, STATUS box
bottom-left with `FILTH / DEL / MUL x1`.

---

## 1. The accounts row — two accounts, dollar signs, tighter layout

- **Observed:** `CASH 51.72` and `SAVINGS 1,500.00`, no `$` on either, and the two cells occupy
  the first TWO thirds of an 80-column bar — so the right third is empty and the numbers sit far
  apart with a dead gap between them.
- **The cause is stale geometry.** The row is built as THREE equal cells (`third = floor(cols/3)`,
  cells `[1,third] [third+1,2*third] [2*third+1,cols]`) with two separators. T65 collapsed the
  accounts to two (CASH absorbed brokerage) but the layout kept three cells. **The row is still
  laying out for an account that no longer exists.**
- **Ask:** dollar signs on both, and revisit the layout for two accounts rather than patching the
  labels.
- ⚠ **The left-aligned rule survives.** The comment above those cells records WHY they are not
  right-aligned: right-aligning a column of figures fixes the trailing edge but makes the GAP
  between label and value change width, and that moving gap is the thing the layout exists to
  remove. Revisiting the layout must not silently reintroduce it.
- ⚠ `strFit` not `str` — a cell must never run its figure into the separator.

## 2. The gun row has scanlines behind it and no background

- **Observed:** `MOSSBERG 500 [bar] $16 / $450 CONDITION PHOTO` is drawn straight onto the live 3D
  view. Over the bright ceiling the bar's `░` track and the captions are unreadable — the dither and
  the room are the same value.
- **Ask:** *"The gun section shouldn't have scanlines behind it without a background. Maybe that can
  also go in a black box?"*
- The STATUS box already solves this — it paints its own `┌─ STATUS ─┐` frame over a black
  background. The carry row is the one HUD element that does not.
- ⚠ **The carry row's own buffer is 52 wide and positioned by a MEASURED offset** (`barEl.offsetHeight`),
  not a hardcoded row count, because the row count used to change with the window. Wrapping it in a
  box changes its height, so the measured offset has to keep working — this is the trap the existing
  comment warns about.

## 3. Rename MULTIPLIER → PRODUCTIVITY, and filth pickup contributes

- **Observed:** STATUS row 3 reads `MUL` with `x1`.
- **Ask:** *"Let's rename multiplier to 'productivity'; let's count picking up filth as a small
  amount of productivity."*
- Two changes with different shapes:
  - the RENAME is presentation — `MUL` → `PROD` (the row is 3 characters wide in the STATUS box, so
    the full word may not fit; check before promising it).
  - **picking up filth granting productivity is a MECHANIC change**, not a label. It needs a number
    and a decision about whether it stacks, decays, or is a one-shot per pickup.
- ⚠ **TBD, flagged not invented:** the magnitude, and whether it stacks. DESIGN.md §4.1a is the
  multiplier's home; the standing open question there (`MULT_BAR_MS`, the drain tempo) is still
  unanswered and this interacts with it.

## 4. Long guns clip out of the gaylord's front face

- **Observed (reported, not yet reproduced):** some long guns still clip out the front face.
- ⚠ **Known-good context:** `makeGunProp` already snaps every gun model so its bbox underside sits at
  the GROUP origin, then scales by `GUN_SCALE = 1.6` — **the origin IS the underside. Never
  re-measure it downstream.** So a clip is a placement error, not a model error.
- ⚠ A GLB loader that falls through to `GLTFLoader` on a cache miss is ASYNC, and a `dress()`-style
  helper must take a **sink callback** — a placement computed before the load resolves places
  nothing.
- **Verify with a screenshot, not a code read** — the project rule is that geometry changes get
  eyeballed because a numeric audit misses detached and clipping parts.

## 5. The DEL bar doesn't update, and the awake-time acceleration is missing

- **Observed (reported):** the DEL row does not appear to move, and the longer-accelerated delirium
  contribution is not arriving.
- Two claims, and they may be one bug or two:
  - **the bar not moving** is a repaint problem — the HUD refreshes on a state tick (`notify()` fires
    on dispatch), and delirium advances on the CLOCK. A value that only moves with time and is only
    drawn on dispatch looks frozen. (Same shape as the coords readout going stale while walking.)
  - **the awake acceleration** is a simulation problem. T67 shipped `DELIRIUM_TIERS 4` and
    `DELIRIUM_PREVALENCE [1,1.25,1.6,2]` — check whether the tier advance is actually driven by
    time-awake and whether anything writes it.
- ⚠ **A signal whose only writer was a deleted presentation silently stays false forever.** Check
  the WRITER exists before debugging the reader.
- ⚠ **A pose written only inside `sync()` never runs** — `sync()` fires on engine state events and
  the warehouse clock is frozen unless `deskLive`.

## 6. Rats should skitter around the whole map, not sit in the dock

- **Observed (reported):** rats do not leave the dock.
- ⚠ Known context: `START_TRASH_COUNT 60`, `RAT_DROP_MS 600_000`, `FILTH_AREA_M2 ~477`, and rats are
  tied to filth. If they spawn AT filth and filth is concentrated in the dock, they are not "sitting
  in the dock" — they are correctly where the filth is, and the ask becomes "filth should be spread".
  **Find out which before moving anything.**
- ⚠ A GLB loader miss is ASYNC (see 4).
- **Still open from T68:** whether the rat RUSH-OUT animation (T68 req. 6) should be built.

## 7. Standing question — the settlement jitter (from the previous pass)

- DESIGN.md §4.2 settles it: *"the '100%' value... carries a few percent of random jitter... **the
  roll happens at settlement**, unknown until the day closes."* Logged as Confirmed.
- **It is NOT implemented** — `grep jitter src/engine/*.ts` finds only a yaw jitter.
- ⚠ **The bar must stay a point estimate.** The range display asked for on 2026-12-22 would hand the
  player the range before settlement, which is exactly what "the player can't plan or time around it"
  forbids. Raising the conflict rather than resolving it silently.
- ⚠ **The magnitude is still listed as OPEN in §4.2**, so any number here is invented until ruled on.

---

## Findings from the first pass

- **5b RESOLVED — the awake term now keys off the clock from 8pm.** It builds across the night
  (20:00 → 02:00, `DELIRIUM_NIGHT_SPAN_H = 6`) and is clamped by time-since-sleep so "until the
  user sleeps" holds. ⚠ The first attempt used `hourOfDay >= 20`, which **resets the ramp at
  midnight** — at 02:00 the hour is 2, the test fails, and delirium falls back to zero every night
  instead of building through it. Hours-since-20:00 modulo the day, gated to a 10-hour night.
- **5b was NOT missing, it was scheduled past a play session.** `DELIRIUM_WAKE_GRACE_H = 14` and
  `DELIRIUM_WAKE_FULL_H = 40` (game hours), and a game day is 24. So the awake term contributes
  **nothing at all for the first 14 hours** and only reaches full at 40 — nearly two game days.
  `d.level = 0.55 * wake + 0.45 * filth`, so in any session shorter than 14 game hours the bar is
  driven by FILTH ALONE and time-awake is invisible. The mechanic is wired correctly (`rampDelirium`
  runs on the same continuous beat as rust, one call site). **This is a tuning question, not a bug**
  — and it is the same class as the other invented T69 numbers: it needs a playtest ruling.
- **5a follows from 5b.** The bar is not frozen; it is not moving because the term that would move it
  is switched off for the length of a session. Worth confirming against a time-jumped run before
  changing the HUD at all — the coords readout's stale-value trap is the other candidate and the
  cheap test distinguishes them.
- **3a is done** (`MUL` → `PROD`). Four characters in a seven-wide label field (x2..BAR_X-1).
- **1 and 2 are done** — see the commit.

## Status

- [x] 1. accounts row — dollar signs, two-account layout *(4c98d7f)*
- [x] 2. gun row — black box background *(4c98d7f)*
- [x] 3a. `MUL` → `PROD` rename
- [x] 3b. filth pickup grants productivity — 5% of the bar per item *(2 rulings below)*
- [~] 4. long guns clipping the gaylord front face — **NOT REPRODUCED**, and the opposite
  problem is real (see §16)
- [~] 5a. DEL bar not updating — **NOT A BUG**; it moves, slowly (§17)
- [x] 8. menu bar overflow — F4 FINANCE was painted over (§18)
- [x] 5b. awake acceleration — now clock-driven from 8pm; `DELIRIUM_NIGHT_SPAN_H = 6`
- [x] 6. rats roam — they skitter now, across two rooms (§19)
- [x] 7. settlement jitter — ±3% per gun at settlement, disclosed as `~` *(ruling below)*
---

## 8. "I took a 67% photo and got no bar update" — the bar was rounding its own evidence away

**Observed:** a 67% photograph banked correctly and the carry bar did not move.

**It banked.** The bar had already switched to the `PHOTO` caption, so the photograph was on the
gun. What did not move was the **bar**, and the cause is arithmetic, not wiring:

On a fully-fouled Makarov (`rust = 1.0`, `RUST_VALUE_LOSS = 0.95` → `condition = 0.05`):

| | dollars | cells of a 29-wide bar |
|---|---|---|
| condition (no photo) | $8.75 | `round` → 1 |
| the photograph's contribution | $2.98 | `round` → **0** |

The photo's honest share of the bar is a **quarter of one cell**. `Math.round` sent it to zero, so
the segment the player had just earned was drawn as nothing — while the price beside it (`$9 → $11`)
was already telling the truth. The bar and the price disagreed about whether anything had happened.

**Fixed** with a floor of ONE cell for any nonzero contribution (`cells()` in the carry panel). The
floor only ever re-adds a cell that rounding had thrown away, so a gun with room to show more still
shows more — a clean gun still fills the whole track (verified: 32 of 32 cells).

**Verified live:** `█ → ██`, `$38 → $50`, caption `NO PHOTO → PHOTO` on a filthy AK-47; a clean gun
still fills the bar. `/tmp/filthbar.mjs` 6/6.

⚠ **The probe's own trap, twice:** row 0 of the panel is the box's FRAME TITLE and carries no block
glyphs at all, so counting `█` there reported "0 → 0 cells" on a bar that had visibly gained one.
And the panel repaints on an **engine notify**, so a fixed `waitForTimeout` after a direct field
write reads the pre-photo panel — the run then looks exactly like the bug it was testing for.
Wait on the painted text (`waitForFunction` on the caption), never on the clock.

---

## 9. Photo attribution audited — clean, and one labelling gap

**Ask:** make sure the photograph is not being saved to a different gun's data.

**It is not.** The chain has one id and it is the same id at every step:

1. `nearby()` resolves the gun the player is standing at → `target.id`.
2. `openPhoto(target.id)` passes that **same** id to `setPhotoSubject(id)` (camera + table) and to
   `station.set({ id })`.
3. The shutter dispatches `{ type: 'photographGun', id: st.id }`.
4. The engine looks the gun up by `cmd.id` and **refuses if `!gun.carried`** — so a stale id fails
   rather than banking on the wrong gun.
5. `gun.photo` is best-shot-wins (`Math.max`), keyed per gun.

Two things that could have broken it and do not:

- **`st.id` cannot go stale mid-station.** The E pick-up/drop toggle sits *behind* the station block
  in `onKey`, which returns first, so the carried gun cannot be swapped while the station is open.
- **The table clears.** `setPhotoSubject(null)` re-poses every non-carried gun, so a previous
  subject is not still sitting on the table for the next shot to be graded against.

**Verified** (`/tmp/attrib.mjs`, 7/7, three runs with three different random inventories):
station id === camera subject id === the only gun that gained a photo, and every other gun stayed
`null`.

**⚠ Finding, not a bug: the PHOTO SCORE review card does not name the gun it reviewed.** The carry
box puts the name in its frame title (`┌─ MAKAROV PM ─┐`); the review card shows
`PHOTO SCORE … 58%` and no name anywhere. It reads fine in context — the player is standing at the
table looking at the gun — but the two cards disagree about what they label. **TBD:** add the name
to the review card's frame, or leave it.

---

## 10. "The dirtiness penalty may be too high" — deliberate, but the screen mislabels the cause

**Data point from a 72% photograph:** `MAKAROV PM … $12 / $350  CONDITION PHOTO`, with the STATUS
`FILTH` bar reading roughly 30%.

**The penalty is intentional and documented.** T46 raised `RUST_VALUE_LOSS` from 0.8 to 0.95 "because
the run now starts with every gun maximally fouled and no deliveries: the struggle is meant to be
selling inventory well below its ideal value." A fully-fouled gun keeping 5% is the design.
`RUST_FULL_MS = 180_000` — three game-minutes to full rust — and rusting is **paused** while a gun
is carried, handled, staged or packed, so `rust = 1.0` is the resting state of anything left on a
shelf. The arithmetic on the screenshot closes exactly: `350 × 0.05 × 0.68 ≈ $12`.

**⚠ But the player cannot see the term that is destroying the price.** The STATUS panel's `FILTH`
bar is `state.trash.length` — **room litter**, not the gun's fouling. So the screen shows a dirt
meter reading 30% beside a gun worth 3% of latent, and the two dirt quantities are unrelated. The
carry box does carry the consequence (the brown condition segment is 1 of 32 cells, which is true),
but nothing reads the gun's `rust` directly, so "is my gun filthy or is my photograph bad?" has no
answer on screen.

**Two candidate fixes, both need a ruling — neither is invented here:**

- **(a) Lower the penalty.** `RUST_VALUE_LOSS` 0.95 → something gentler, or a floor on
  `gunValue`. Changes the whole economy T46 was built around; it is a balance call, not a bug fix.
- **(b) Read the gun's fouling.** A fouling readout on the carry box or the station card, so the
  term the player is actually paying for is visible. This is the legibility half and does not touch
  balance.

The 72% photograph itself graded fine — the quality is not what is crushing the number.

### 10 RESOLVED — the sale-price term, not the photo penalty, was the catastrophe

**Ruling (2026-12-24):** *"it's the GUN'S condition that should drive the 'dirty photo' penalty NOT
the filth bar. it should have SOME penalty on the photo, but not be catastrophic on an otherwise
good photo."*

**First, the filth bar is exonerated.** Room litter (`state.trash.length`) touches neither
`gunValue` nor photo quality anywhere — it drives delirium and the stink cues only. The `FILTH` bar
was never a hidden penalty; it is a **mislabelled** one, which is the legibility half of §10 and is
still open.

**The gun's condition hits twice, and the two are very different sizes:**

| charge | term | at `rust = 1.0` |
|---|---|---|
| **the dirty-photo penalty** | `PHOTO_FOUL_LOSS * rust` | a 96% shot becomes **72%** — a nudge |
| **the sale-price tax** | `1 - RUST_VALUE_LOSS * rust` | condition **0.05** — catastrophic |

So the user's 72% photograph was a near-perfect shot that the photo penalty had already reduced.
**That half was working as designed and has been capped by an earlier ruling** (*"a full fouling
level shouldn't drop the photo's value by more than 25%"*). What sat on top of it was the value
term: `350 × 0.05 × 0.72 = $13`.

**`RUST_VALUE_LOSS` 0.95 → 0.6.** A good photo on a filthy gun was worth 4% of latent; it is now
worth 29%.

| rust | before | after |
|---|---|---|
| 1.00 | $13 (4%) | **$187 (29%)** |
| 0.45 (tier-1 clean floor) | $144 (41%) | **$342 (53%)** |
| 0.25 (tier-2 floor) | $192 (55%) | $398 (61%) |
| 0.00 | $252 (72%) | $468 (72%) |

**⚠ This overrules T46, which RAISED the constant 0.8 → 0.95.** The part of that ruling that still
holds is **the shape, not the depth**: a filthy gun is still worth well below its ideal, and cleaning
still roughly doubles it (29% → 53%). What did not survive is the depth — at 5% the review card was
functionally lying about a photograph the player had taken well.

Verified live (`/tmp/rustval.mjs` 4/4, base $650): 29 / 53 / 61 / 72%, and
`condition$ + photo$ === total` still holds at every rung.

**Test premises repaired, not relaxed:** `test-t69` asserted tier 2 lands on 76% and tier 1 below
65% — both derived from 0.95. They now assert 85% and below 80%, with a comment recording that they
TRACK the coefficient. test-t69 120/120, test-rules 267/267, `ng build` clean.

**Still open from §10:** the `FILTH` bar reads room litter beside a gun whose *own* fouling is what
costs the money. Nothing on screen reads `gun.rust` directly, so "is my gun filthy or is my photo
bad?" still has no answer.

### 10 REVERTED — I lowered the wrong term, and the screen proved it

*e467aab* lowered `RUST_VALUE_LOSS` 0.95 → 0.6. Reverted the same day on:

> *"make sure the right thing was fixed. we weren't adjusting the actual condition ramp, that seemed
> fine, we were just wanting to change how it affected the PHOTO"*

**The observable that caught it:** *"the CONDITION bar got bigger without cleaning."* Correct — and
that is precisely what lowering the coefficient does. The same `rust = 1.0` went from painting **1**
brown cell to **6**, with no scrubbing, so the bar stopped describing what cleaning does. A change
the player can see happening when they did nothing is a change to the wrong term.

`RUST_VALUE_LOSS` is back to 0.95, the `test-t69` premises back to 76% / <65%, and both files now
carry a ⚠ pointing at the other one: **`RUST_VALUE_LOSS` is the sale-price ramp; `PHOTO_FOUL_LOSS`
is how fouling costs the shot.** The next person to reach for the former to fix a photo complaint
should find the reason written on it.

**What the screenshot actually shows**, and why the two numbers do not line up the way they read:

- The review card's **70%** is the shot quality *after* `− Cleanliness` already bit. Unpacked: the
  other four terms multiplied to 0.933, and `(1 − PHOTO_FOUL_LOSS × rust)` = 0.75 took it to 0.70.
  So fouling cost **23 points of a 93% shot**. That is "some penalty, not catastrophic" — it is
  working, and the card names it.
- The carry bar's smallness is **not** the photo penalty. It is `condition = 0.05` at `rust = 1.0`,
  multiplied into the whole price. `350 × 0.05 × 0.70 = $12`.

**So the ask and the code disagree about which term is which, and that needs a ruling, not a guess.**
Three readings, and they are not the same change:

| reading | the change | what the player sees |
|---|---|---|
| **(a)** the bar should show the PHOTO more strongly | the photo's contribution stops being scaled by the full condition factor | a 70% photo fills cyan even on a filthy gun |
| **(b)** fouling should cost the shot less | `PHOTO_FOUL_LOSS` 0.25 → lower | the card scores higher; the bar barely moves |
| **(c)** the bar is right and only unreadable | nothing mechanical; label/normalise it | same numbers, clearer meaning |

**(a)** and **(c)** leave the economy alone. **(b)** contradicts the earlier cap (*"a full fouling
level shouldn't drop the photo's value by more than 25%"*) unless that ruling is reopened.

### 11 THE REAL CAUSE of "taking photos doesn't update the bar" — a weak shot was worth LESS than no shot

Traced through the real keypress route (`/tmp/barpath.mjs`: F → SPACE → ENTER, reading the bar and
the engine at every step). The shot **banked**, and the price **did not move**:

```
BEFORE      photo=null   $13 / $520
AT SHUTTER  photo=0.481  $13 / $520     <-- banked, and worth the same
```

`gunValue = base × (1 − 0.95 × rust) × (gun.photo ?? NO_PHOTO_FACTOR)`. With `NO_PHOTO_FACTOR = 0.5`,
**any shot scoring below 0.5 made the gun worth less than never photographing it at all**:
`520 × 0.05 × 0.481 = $12.51` against `$13.00` for no photo.

**This is not an edge case — it is the common case.** A player who presses SPACE at the station
without touching a control scores ~0.48. The game was taxing the *attempt* at the service.

⚠ **The intent was already written down and only half-implemented.** `PHOTO_TIER_CEIL` carries:
*"THE CAPS SIT ABOVE `NO_PHOTO_FACTOR`, deliberately. A camera that could not beat no photo at all
would make the first room unlock a downgrade."* That floors the **best** a tier can bank. Nothing
applied it to the **shot's quality**, which is the half that actually varies.

**Fixed** with `photoValueFactor(photo) = max(NO_PHOTO_FACTOR, photo ?? NO_PHOTO_FACTOR)`, in ONE
export used by both `gunValue` and `gunValueParts` — they must never disagree about the same
photograph. 13 new assertions in `test-t69` (133/133), including monotonicity and
`condition$ + photo$ === gunValue` at five photo levels.

| shot | factor | total | brown | cyan |
|---|---|---|---|---|
| none | 0.500 | $13.00 | $13.00 | $0.00 |
| 0.481 (was $12.51) | 0.500 | **$13.00** | $13.00 | $0.00 |
| 0.70 | 0.700 | $18.20 | $13.00 | $5.20 |
| 1.00 | 1.000 | $26.00 | $13.00 | $13.00 |

### 12 Retake no longer resets the camera — overruling a recorded decision

*"let's not reset the camera settings on 'retake' i think that's more frustrating than fun."*

This overrules *"a retake that carries the last settings forward is a confirmation, not a
decision."* **The part of that ruling that still holds is the worry underneath it, and the worry was
already satisfied elsewhere:** a retake cannot re-roll the SCORE, because `gun.photo` is
best-shot-wins. What the old code reset was the RIG — and resetting the rig is the frustrating
half, since focus and shutter are the two knobs the player just spent a shot learning about.
Carrying them forward also makes iteration legible: adjust one knob, retake, watch the number move.

**Reopening the station still resets**, which is a new decision rather than a retake.
`/tmp/retake.mjs` 7/7 — both knobs carry across a retake and both reset on reopen.

⚠ **Probe trap found here:** the test funded itself to LEVEL 8, and `photoRig(3).manualFocus` is
false — auto-focus holds the ring and refuses the wheel with a toast. The probe was moving a knob
that is locked by design and reading the lock as a broken carry-forward. **Focus is only manual at
tier 1–2.**

### 13 A photograph is no longer multiplied into nothing — the photo is now worth the time

**Ruling (2026-12-24):** *"ANY photo should be worth something. it should be part of the core loop.
it should also always be worth the time to take one compared to just banking the guns."* With the
example: *"this is pretty good photo, but it did not add much value at all, which means there's no
point in the user wasting their time."*

**The AR-15 in the screenshot is the whole argument.** A 72% photograph — a genuinely good shot,
`+ Focus + Exposure + Framing` — moved a fully fouled $1,300 rifle from **$33 to $46**. Thirteen
dollars for walking to another room, pressing F, working two knobs and reading a review card.

**The cause was never the shot. It was the multiplier.** `gunValue` was `base × clean × pf`, which
multiplied the photo's gain by condition too. On a fully fouled gun `clean = 0.05`, so **no amount
of skill at the minigame could outrun it** — a perfect shot was capped at 5% of latent by the state
of the gun, and the review card's score was irrelevant to what the gun fetched.

**Condition now owns the half-price baseline and the photograph ADDS on top, in dollars:**

```
condition$ = base × clean × NO_PHOTO_FACTOR      what the gun's state is worth
photo$     = base × (pf − NO_PHOTO_FACTOR)       what the photograph added
```

`gunValue` now **delegates to `gunValueParts`**, so the sale price and the bar are one expression
rather than two that every change had to be made in twice.

| gun | no photo | worst photo | 72% (t1 cap .70) | perfect |
|---|---|---|---|---|
| filthy ($1,300) | $32.50 | **$227.50** | **$292.50** | $682.50 |
| tier-1 clean | $372.12 | $567.12 | $632.12 | $1,022.12 |
| spotless | $650.00 | $845.00 | $910.00 | **$1,300.00** |

**The user's case: $32.50 → $292.50, a $260 gain where it used to be $13.** Verified live through
the real keypress route — a careless 0.48 shot on a $520 gun now reads **$13 → $91** with 6 filled
cells instead of 1, and the bar, the price and the engine agree at the shutter and after ACCEPT.

**`MIN_PHOTO_GAIN = 0.15`** — any taken shot clears the no-photo price by at least that, so "any
photo is worth something" is a floor and not a curve. It moves what the photograph is *worth*, not
what the shot *was*: the review card still reports the true quality, so the card and the bar never
tell the player their print was better than it was.

**Both services are still required for full latent, which is the part of the old design that still
holds:** clean + perfect = `0.5b + 0.5b = b`, and cleaning alone (0.5b) still beats a photograph
alone on a filthy gun (0.225b). What changed is that the photograph's contribution no longer
collapses with the gun it was taken of.

**Test premises repaired, not relaxed:** the floor assertion read `photoValueFactor(0.481) ===
NO_PHOTO_FACTOR`; a taken shot now floors *above* it, so it asserts the new floor. And
"a weak photograph never LOSES value" was strengthened to "**BEATS** no photograph, not merely ties
it" — the old assertion would have passed on a photo worth exactly nothing.

test-t69 133/133, test-rules 267/267, test-delirium 60/60, test-bills 76/76, `ng build` clean.

### 14 The 65/35 split — condition owns the larger half

**Ruling (2026-12-24):** *"that feels a little better. make sure condition outweighs the photo
overall. probably a 65/35 split."*

**Two additive shares of latent, neither multiplied by the other:**

```
condition$ = base × clean × CONDITION_SHARE            0.65 of latent, spotless
photo$     = base × (gun.photo ?? 0) × PHOTO_SHARE    0.35 of latent, tier-3 perfect
```

Spotless + perfect is `0.65b + 0.35b = b` **exactly**, so full latent still needs both services and
the shares are ceilings rather than a ratio applied to any one gun.

| $1,300 gun | no photo | 0.70 | perfect |
|---|---|---|---|
| filthy | $42.25 | **$360.75** | $497.25 |
| tier-1 clean | $483.76 | $802.26 | $938.76 |
| spotless | $845.00 | $1,163.50 | **$1,300.00** |

**`NO_PHOTO_FACTOR = 0.5`, `photoValueFactor()` and `MIN_PHOTO_GAIN` are all DELETED.** They had one
job between them and the split does it better:

- *"staged without a photo sells at half price"* **stopped being true** — a spotless gun with no
  photograph is now worth 65% of latent. A comment claiming otherwise would be a label that lies.
- The 0.65 floor I had put on a weak shot was a **patch over a cliff**. The cliff is gone: there is
  no longer a threshold to fall below, so the worst shot the clamp allows (0.15) simply adds
  `0.35 × 0.15 = 5.25%` of latent. *"Any photo is worth something"* is now structural rather than
  something a floor had to guarantee.
- `types.ts` carried the old product as a documented contract on `Gun.rust`; it now documents the
  split.

**⚠ Flagged consequence, not an oversight:** on a FILTHY gun the photograph is the larger of the two,
because condition is near nothing there. Concretely, on a $1,300 gun:

| | value |
|---|---|
| filthy + **perfect** print | $497.25 |
| tier-1 cleaned (rust 0.45), **no** print | $483.76 |
| **spotless**, no print | $845.00 |

So a perfect print on a *filthy* gun barely edges out a tier-1-cleaned gun with no print at all —
the two services are close to interchangeable in the middle of the ladder. **Cleaning is still not
skippable:** a spotless unphotographed gun ($845) clearly beats a filthy photographed one ($497), and
full latent still requires both. That is the intended reading of "part of the core loop", and it is
the thing to revisit if cleaning starts to feel pointless.

**18 assertions replace the 13 floor ones** (test-t69 **141/141**), including: the shares are 65/35;
condition outweighs photo; spotless+perfect hits latent exactly; no photograph contributes zero;
**every** quality from 0.15 to 1.0 adds value; a better print never pays less; and **the photograph
adds the same dollars on a filthy gun as on a clean one** — which is the property the old multiplier
destroyed. test-rules 267/267, test-delirium 60/60, test-bills 76/76, test-t68 40/40,
test-positions 44/44, test-partial 27/27, `ng build` clean.

Live on the real keypress route: a careless 0.49 shot on a $520 gun reads **$17 → $106**, six
filled cells, and the bar, the price and the engine agree at the shutter and after ACCEPT.

### 15 Two rulings landed — 3b (cleaning feeds the multiplier) and 7 (settlement jitter)

**3b — "make it a 5% max gain per item cleaned."** `MULT_TRASH_FILL = 0.05`, fed through
`advanceMultBar` so the cap, the re-arm and the level-up toast stay the one copy of that rule.

> ⚠ **FLAGGED WITH ARITHMETIC, not silently tuned around.** The bar drains 1.0 per `MULT_BAR_MS`
> (15 s) after a `MULT_HOLD_MS` (3 s) grace, so at 0.05 a fill only *survives* if the next fill
> lands under **3.75 s** later. Walking to the next piece of litter across ~477 m² is not 3.75 s, so
> cleaning at a stroll can only ever LOWER the bar — it banks progress only as a **sweep**, when
> pieces are close enough to collect back to back. That may be the intent, but it is the same
> unreachability that took `STAGE_MULT_FILL` from one fifth to two, and 0.05 is far smaller than
> either. First number to raise if cleaning turns out not to feed the multiplier.

**7 — "that's reasonable. we still don't need to advertise that to the user, but let's record sales
in the ledger with the settled values (probably grouped as one daily line item, summarized, not each
gun). Just update the advertised sale price in the warehouse ui to indicate ABOUT {VAL}, like
~$1,300."**

- `SETTLE_JITTER = 0.03`, **rolled per gun inside `settleAuction`**. Per gun rather than once for the
  batch because §4.2 says a *gun's* value jitters, and a batch draw would make a big consignment
  systematically less interesting than a small one.
- The roll is applied **at settlement and nowhere else** — `gunValue` stays the estimate the carry bar
  and station card read, so nothing on screen jitters while the player watches it. 40 consecutive
  reads of the same gun return one value.
- **The ledger already did the grouped-line half.** `settleAuction` writes ONE row —
  `Auction settlement — N guns` — carrying the batch total, not one row per gun. It now carries the
  *settled* total, since the roll lands before the `tx()`. Nothing to build; worth recording so the
  next session doesn't rebuild it.
- **The disclosure is a tilde on the current figure:** `~$139 / $520`. LATENT stays exact — it is
  `baseValue`, a content-file number, not a quote. The range is deliberately NOT shown: §4.2 has the
  roll hidden until the day closes.

**11 new assertions** (test-t69 **152/152**): the 5% fill lands exactly and re-arms the grace, a miss
changes nothing, the cap does not overflow; `SETTLE_JITTER` is ±3%, two-sided and centred; and
`gunValue` never jitters. test-rules 267/267, test-delirium 60/60, test-bills 76/76, test-t68 40/40,
test-positions 44/44, test-partial 27/27, `ng build` clean. `/tmp/filthbar.mjs` 6/6 with the new
`~$139 / $520` reading.

## 16. Item 4 — the clip does not reproduce; the loaded box reads EMPTY instead

Reproduced with 10 guns staged through the real `stageGun` command (5 long, 5 pistol) and checked
two ways, because the ticket's own rule is to eyeball geometry rather than read it.

**Numeric:** every staged group is `visible=true`, at its slot, `scale 1.60`, `rot z = 1.57`
(standing). Nothing is outside the box.

**Visual:** from the doorway the gaylords read as **blank boxes** — no gun visible at all. Looking
down over the rim from 1.4 m shows the interior and ONE gun, and the rest sit below the rim.

So the reported clip is not happening in this build. What IS happening is the failure of the reason
T68 stood them up at all — the code says *"the muzzle points at +Y so the barrel leans out over the
rim and a loaded box reads as loaded from across the room"*, and **a loaded box does not read as
loaded from across the room.** It reads as empty.

- **The ask this generates is different from the one filed.** Not "stop guns poking out" but "make a
  loaded gaylord read as loaded": raise the ring so the barrels clear the rim, or lean them.
- ⚠ **Not built, and not guessed at** — it is a layout change to a settled T68 decision
  (`STAGE_IN.ringInset`, the standing pose), so it wants a ruling on how full the box should look.
- **My own measurement error, recorded so it is not repeated:** an ad-hoc world-bbox walk over
  `geometry.boundingBox` × `matrixWorld` reported every gun — including pistols — as spanning
  y −1.19..1.54 and 3–4 m across. That is wrong by an order of magnitude and I nearly debugged the
  placement from it. **The renderer's own `visible`/`position`/`scale` plus a screenshot agreed with
  each other and against the arithmetic**; trust the pair over a hand-rolled transform.

## 17. Item 5a — the DEL bar is alive; the tempo is what reads as frozen

Measured through the real boot with the clock actually running (`deskLive` true, calendar pushed out,
the jump landed on 22:00):

| | hour | `delirium.level` | tier | painted row |
|---|---|---|---|---|
| t0 | 22 | 0.452 | 2 | `DEL ████████░░░░░░░░░` |
| t+4 s | 22 | 0.457 | 2 | *(repainted)* |

The writer exists (`rampDelirium` is called from `tick`), the level advances, and the row repaints —
the 1 s `clockTimer` in the warehouse component redraws the whole STATUS panel. **Nothing to fix.**

**The tempo is the finding.** `INGAME_SPEED 60` makes **1 real second = 1 game MINUTE**, so a game
hour is a real minute and the night ramp spans 6 of them — **6 real minutes to cross the night.** The
bar moves ~0.0013 of level per second, which on 18 cells is **about one cell every 45 seconds.**
That is indistinguishable from a dead meter to someone standing at it, and it is exactly what the
report described.

⚠ **Probe trap that nearly produced a false bug report:** headless Chrome reports the page
blurred/hidden and `EngineService.onVisibility` **pauses the engine clock** on that. The first run
showed the hour stuck at 22 and the bar frozen, which is what the original report looked like — from
a paused clock, not a broken HUD. `state.debug.pauseOnBlur = false` plus `engine.clock.resume()` is
required before measuring anything time-driven headlessly.

**This is the same complaint as "the delirium effects still feel a bit light"** — the ramp is not
just slow to arrive, it arrives gently. Both are one conversation about delirium tempo, and it is
next on the list.

## 18. The menu bar overflowed and ate the tail of F4 FINANCE

**Observed (screenshot):** ` JARED SIM 2.1 | F1 HELP | F2 MAIL | F3 DESK | F4 FINANC` — the last
chip ran into the right-hand block. Filed with two options: rename it `BANK`, or drop the `2.1`.

**Cause, arithmetically.** The chips reached **column 56**; the right-hand block
(` JAN 08  11:49 PM  LV. 3 `) is **27 columns**, right-aligned into `W = 80`, so it starts at 53
and is drawn **after** the chips — it paints over their tail. 58 + 27 = 85 against a bar of 80.

**Fixed by dropping the build number and deriving the gap.** ` JARED SIM 2.1 ` → ` JARED SIM `, and
`let x = 15` → `let x = title.length + 1`.

- The **literal 15 was the actual defect.** It carried a comment explaining at length why it was 15
  and not 14 — a comment describing a relationship the code could not maintain. A literal cannot
  follow its title when the title changes; that is how the bar overflowed. Deriving it means the
  next edit to the title cannot re-break the row.
- **The version went rather than the app's name**, because a player cannot act on `2.1` and because
  renaming FINANCE to BANK means renaming the help screen's title and the two "STAYING ON FINANCE"
  strings with it, or one screen ends up with two names. **`BANK` is still on the table** if the bar
  tightens again — noted in the code so the next person does not have to rediscover the cost.

**Verified:** ` JARED SIM   F1 HELP   F2 MAIL   F3 DESK   F4 FINANCE   JAN 05  12:00 PM  LV. 8 ` —
the full label with a gap before the date. `ng build` clean.

⚠ **Probe premise worth recording:** DESK and FINANCE are gated on engine getters
(`seedClaimed`, `financeOpen`), and locked tabs are INVISIBLE by design. A bar probe that never
earns either flag measures a bar with two chips missing and reports the missing chips as clipping.
Both flags are set directly here — the same fields the real unlock writes.

## 19. Item 6 — rats really did sit; they roam now

The complaint was literally true. `RAT_SPAWN` plus ±2 m of jitter was written **once at spawn and
never touched again**, and `syncRatProps` only ever ADDED a prop or pruned a dead one — so nothing
downstream could have moved a rat either. Two halves to the fix, because the motion belongs in
different places.

**Engine (`wanderRats`) owns the motion.** A dart, a pause, a dart — the pause is what makes it read
as a rat rather than a sliding sprite, so a rat that reaches its target stops instead of turning on
the spot.

- ⚠ **The engine, not the renderer.** `consumeRat` is aimed with `nearby()`, which ranks a rat by
  its `state` position and line of sight; a renderer-side jitter would leave the player pressing F
  at an empty patch of floor. Presentation follows the simulation, the same as the door leaf.
- **Two roam rects, and a rat gets ONE home.** `DOCK_INNER` and `WORK_INNER` — the engine cannot
  import `ROOMS`, which lives in the renderer and imports *from* the engine. Free roaming was
  rejected on purpose: it needs doorway pathing or the rat walks through walls, and a rat clipping
  a wall reads as a bug no matter how good the motion is. The upper rooms are a one-line addition
  to the array once their rects are engine-side.
- **The sale floor stays excluded**, which is the constraint `RAT_SPAWN` was originally chosen for.
- Rats now **spawn spread over both rects** rather than bunched in one corner — six rats in one
  corner read as one rat repeated, which was the other half of "not sit in the dock".
- Four new OPTIONAL fields on `Rat` (`home`, `tx`, `tz`, `waitMs`), so **no save migration** — a
  loaded rat without them picks a home and target on its first tick.

**Renderer follows.** `syncRatProps` now has a job beyond adding and pruning: it writes each rat's
position every sync and yaws it to face travel (the GLB's muzzle is local +X, and a rotation of θ
about Y sends +X to `(cos θ, 0, −sin θ)`, so matching the step gives `atan2(−dz, dx)`). Below a hair
of movement the heading is left alone, or a parked rat spins.

**⚠ FLAGGED CONSEQUENCE:** a moving rat is a moving TARGET. Eating one now means leading it — a
real change to a mechanic that was a standing shot. If it reads as fiddly the lever is
`RAT_SPEED_M_PER_S`, not the interaction range.

**⚠ Speed measured in the probe is NOT the speed a player gets.** The engine clock caps
`dt` at `GameClock.MAX_DT = 250`, so under swiftshader a slow frame advances the sim slower than
wall clock. The probe saw ~0.06 m/s where the constant says 1.1 m/s; that gap is the harness, and
the machine is in swap on top of it. Do not "fix" the constant from a headless measurement.

**Verified live:** 5 rats, homes spread across both rects, 3/5 moved within 4 s (the other two were
mid-pause), none on the sale floor, and a screenshot with the `[F] CONSUME RAT` prompt on one at its
simulated position. All seven suites green.

## 20. The clean bench is mouse-driven now — and the hand is still behind the card

**The ask:** *"the gun should basically float in front of the player and they shouldn't be able to
move. the mouse should hold scrubbing supplies equivalent to the current tier and follow their
movement to polish. we should basically animate a 'spray' of whatever chemical they currently have,
then let them polish."*

**What changed.** The bench was a FIXTURE: the gun sat in the hands and A/D yawed it while W/S
pitched it, so most of the minigame was re-aiming a table, and the scrub itself was a keypress.

- **Movement is locked** — `WarehouseRenderer.movementLocked`, read by `movePlayer` every frame.
  (**Renamed `moveLocked` in T71, and look came back** — the gun is on the bench now rather than
  welded to the camera, which was the entire reason look was locked as well. See T71 §3.)
  A query, not a flag pushed from an effect, because the renderer owns the key set on its own
  listener: the component eating the keydown is not enough, which is the two-drivers trap `busy`
  already documents.
- **`cleanTiltFromKeys` is deleted**, along with the off-face multiplier that hung off the yaw.
  With the gun fixed there is no facing to be wrong about, and a multiplier with no subject is
  just a slower minigame. The rig's `TILT_*` exports stay (pure functions, still tested) but
  nothing in the view calls them.
- **The mouse is the hand.** `setCleanAim` / `setCleanSupply` put a supply prop in the player's
  hand on the overlay layer with the carried gun, coloured per rung off one keyed table —
  paper towels + water (pale, fine mist), brake cleaner + rags (amber, heavier), solvents +
  patches (dark, widest cone). **Boxes and cylinders only**; the nozzle is a cylinder, the mist a
  pool of small boxes, because cones are banned project-wide.
- **⚠ Pointer lock means there is no cursor position to read.** `clientX/Y` sits wherever the lock
  took it and never moves, so the hand follows the mouse by **integrating the deltas**, clamped to
  a small travel around its rest. That is what "follow their movement" has to mean under a lock.
- **Holding LMB puts the spray down** — a pooled, allocation-free mist that thickens with the
  scrub rate, cleared before the next press. Spraying and polishing are the same gesture: move.
- **The key row was advertising a dead key.** It read `WASD TURN GUN`; WASD no longer turns
  anything. It now reads `HOLD LMB SPRAY  MOUSE POLISH  ENTER STOP`.
  (**Superseded in T71**: one button did both jobs there. It is `HOLD F SPRAY  HOLD LMB POLISH`
  now — the fluid and the rag are two hands.)

**Verified:** the bench opens on the real F route, fouling goes **90% → 18%** from mouse travel
alone, and the spray is in frame in the screenshot.

### ⚠ OPEN, and the next thing to do — **CLOSED by T71 §6** (the hand was measured at y 507 px,
inside a card spanning 433..705, and now rests at the crosshair instead). Kept as written because
the measurement is the reason; do not go looking for this bug in the code.

**The supply prop and the floating gun both sit BEHIND the clean card.** The spray motes are
visible only because they drift upward out from under it. At rest the hand is at
`(aim.x*0.22, aim.y*0.16 - 0.1, -0.55)` in camera space — below centre, which is exactly where the
card is drawn. So the feature works and **cannot be seen**, which is the same failure as a loaded
gaylord reading as empty (§16).

Two ways out, and it is a ruling rather than a tweak because they are different games:
1. **Raise the hand** above the card and shrink the card, or
2. **Shrink the card to a strip** while the bench is open — the FOULING bar is the only row that
   has to be readable mid-scrub, and the card is currently ~40% of the screen.

Do not "fix" this by moving the spray: the motes are only visible by accident of their drift.
