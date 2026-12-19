# T31 — CMMG Banshee (short) model

**Status:** ✅ done (2026-12-19) · **Family:** gun models (see T38)

## What

Low-poly GLB of the **CMMG Banshee, short-barrel variant** — an AR-pattern 9 mm blowback "pistol"
with no stock. Deliberately the shortest long gun in the set; its job in the pile is to read as
*different length* from the rifles.

## Reference

`/tmp/jared-gun-refs/banshee.jpg` (Commons, `Kopaska operator with CMMG Banshee Mk4.jpg` — a
longer handguard than the "short" build, so shorten it).

- **Very short AR-pattern receiver**, flat-top with a compact red dot on the rail.
- **Short handguard** (this ticket's "short"): a couple of M-LOK slots' worth, not the Mk4's
  quad-rail length.
- **No stock** — a pistol grip and a brace stub or bare buffer-tube end. Nothing extending back.
- **Straight-ish 9 mm magazine** ahead of the grip, longer than an AR mag is deep, hanging below.
- Charging handle at the rear, ejection port on the right (we model the shape, not the side).

## Target

- Length ≈ **0.60 m**, height ≈ **0.20 m** (with mag), width ≈ **0.06 m**.
- `cmmg_banshee.glb`, archetype id `banshee`.

## Done when

- [x] GLB exported, screenshot-checked; total length clearly shorter than `recce16` (T33).
- [x] Magazine visible below the receiver.
- [x] Builder in `references/blender-gun-model-pass.py`, `ng build` clean.

## What was built (as-built notes)

- [x] Straight 9 mm mag visible below the receiver; brace stub instead of a stock.

**As built.** The reference photo is a Mk4 with a long quad rail, so the handguard was cut to two M-LOK slots' worth and the barrel shortened to match. Landed at 0.578 m against the ticket's 0.60 estimate — closer to a real short-barrel Banshee with a brace than the estimate was.

**Rework (2026-12-19, [T41](T41-second-review-pass.md)).** Sent back with a detached buffer tube and "a hole in the back". Both were the same bug: the tube met the lower receiver over 7.5 mm of X and, at `z 0.128` against a receiver whose top edge is `0.125`, missed it in Z too — a crescent of contact with open air above the receiver between it and the brace, which is what read as the hole. The tube now spans −0.150..−0.010 at `z 0.120`: 47 mm of overlap with the lower and it reaches under the upper. Length landed at 0.549 m (was 0.578).
