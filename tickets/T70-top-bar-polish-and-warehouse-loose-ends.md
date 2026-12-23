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
- [ ] 3b. filth pickup grants productivity *(mechanic — magnitude TBD)*
- [ ] 4. long guns clipping the gaylord front face
- [ ] 5a. DEL bar not updating — probably a consequence of 5b, verify before touching the HUD
- [x] 5b. awake acceleration — now clock-driven from 8pm; `DELIRIUM_NIGHT_SPAN_H = 6`
- [ ] 6. rats confined to the dock
- [ ] 7. settlement jitter *(magnitude awaiting a ruling)*