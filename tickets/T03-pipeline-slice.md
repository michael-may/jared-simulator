# T03 — Gun pipeline vertical slice

**Spec:** DESIGN.md §4.2 (stages table, settlement, payout-timing contradiction noted)
**Status:** todo · **Depends on:** T01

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
- **Payout timing:** prototype currently credits Business on *pickup*; design says
  payment on shipment. Move crediting to settlement (staging = commit, not cash).

## Done when
- One gun can be run end-to-end: picked up, cleaned, photographed, staged, sold at 18:00.
- Business account credits at settlement, not pickup.
- Cleaning a fouled gun visibly raises its sale price.