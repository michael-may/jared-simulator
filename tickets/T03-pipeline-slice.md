# T03 — Gun pipeline vertical slice

**Spec:** DESIGN.md §4.2 (stages table, settlement, payout-timing contradiction noted)
**Status:** ✅ done (2026-12-10) · **Depends on:** T01

## What

Turn pickup-only into the full loop: **sort → clean → photograph → stage → settle**.

- **Clean:** hold-interact on a gun; reduces fouling toward the tool tier's ceiling
  (baseline water/paper-towel tier only for now).
- **Photograph:** at the photography station, a minimal steadiness interaction —
  aim + arm sway, release captures; quality = steadiness score. (Full camera mechanic
  is TBD in spec; stub the feel.)
- **Stage:** carry gun to the "out" area and place it.
- **Settle:** at 18:00 close of business, staged guns auto-sell — settlement screen
  ("SOLD at auction — N guns cleared"). Use the debug menu time-scale to reach 18:00 fast.
- **Price:** simple `base × cleanQuality × photoQuality` with 100% = full value.
  No jitter, no accessories yet.

## Includes (settled contradiction fix)

- **Payout timing:** prototype currently credits Business on _pickup_; design says
  payment on shipment. Move crediting to settlement (staging = commit, not cash).

## Done when

- One gun can be run end-to-end: picked up, cleaned, photographed, staged, sold at 18:00.
- Business account credits at settlement, not pickup.
- Cleaning a fouled gun visibly raises its sale price.

## What was built (as-built notes)

- **Engine (`GameEngine.ts`, `types.ts`)**:
  - `Gun` gains `photo: number | null`, `carried: boolean`, `staged: boolean`.
  - `rust` re-documented as unified **fouling**; rust no longer ticks for carried /
    handled / staged guns (pause-while-handled groundwork for T04).
  - `pickupGun` now sets `carried` (one gun at a time) instead of crediting cash —
    **payout-timing contradiction fixed**: money lands only at settlement.
  - New commands: `cleanGun`, `photographGun {quality}`, `stageGun {id}`.
  - `gunValue = baseValue × (1 − fouling) × (photo ?? 0.5)`; no photo = half price.
  - Tuning (prototype-only): `CLEAN_CAP_BASELINE = 0.25`, `CLEAN_STEP = 0.06`,
    `NO_PHOTO_FACTOR = 0.5`, staging grid `STAGE_X0/DX/Z0/DZ` (5-per-row in the
    Outgoing zone).
  - **Settlement**: `settleAuction(dayKey)` from `tick()` — business days ≥ 18:00,
    once per day via `GameState.lastSettledDay` (save-migrated with `?? ''`).
    Sold guns → business account + `brokerEarned`; toast summarizes the haul.
- **Renderer**: cleaning bench (work room) + photo station with backdrop (photo
  room) as labeled interactables; Outgoing-zone floor patch shows a `stage` target
  while carrying; picked-up/carried guns hidden, staged guns render from `gun.x/z`;
  carried gun shows as a view-model box tinted by fouling, parented to the camera.
- **Component**: carrying HUD (name, fouling %, photo %), per-kind interact prompts,
  throttled hold-E scrubbing (250 ms), photo **steadiness minigame** — hand-tremor
  dot over a target ring, capture quality = closeness to center (rAF-driven, E/Space/click).
- Verified by `prototype/smoke-t03.mjs` (12 steps, all PASS): carry-not-sell, one-gun
  limit, HUD, bench clean floors at baseline, photo quality recorded, staging grid
  placement, 18:00 settlement sells + pays business & brokerEarned.

## Known issues

- Settlement while the tab was closed jumps multiple days at once (only settles the
  current day once) — acceptable for prototype; revisit with T04/T09.
- Business-account delta in the smoke test is smaller than the sale total because
  scheduled bills auto-pay from Business during the time jump — expected, not a bug.
- The photo minigame's tremor is pure sine layers; real hand-weight tuning is a
  playtest question, not a spec one.
