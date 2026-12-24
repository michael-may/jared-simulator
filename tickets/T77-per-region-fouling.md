# T77 — Per-region fouling

**Status:** engine + bench done, verified. Bench framing still open (§5).
**Ask:** "go for the full per region fouling" — the ruling that ended the scrub debate.

## 1. What was actually wrong

The Mossberg was "impossible to scrub", reported as an aiming problem. It was not. The rag never
missed the gun: it sits at the crosshair and sweeps ±0.22 world units, and the gun is posed dead
centre. The problem is that **one filth number cannot say where the rag is**. Scrubbing the stock of
a 1.07 m shotgun cleaned its muzzle, and the gun could be finished without the player ever directing
attention at any part of it. A minigame with no information about *where* you are working is not a
minigame, it is a button.

A second, independent defect fell out of the same measurement: the rag's travel was a **constant**
against a subject that ranges from a 0.12 m pistol to a 1.07 m Mossberg. The same 0.22 sent the rag
clean off a pistol and left it barely past the middle of a shotgun.

## 2. The ruling

`gun.rust` becomes the **mean** of three regions — muzzle, action, stock — along the gun's longest
axis. Everything that reads fouling today keeps working untouched: `gunValue`, `foulingStage`'s tint
breaks, the debug drop. `gun.foul` is optional and derives from `rust` on first read, so a save from
before this needs no migration.

**Regions are a bench concept, not a property of value.** Rust grows uniformly across all three and
price reads the mean; only cleaning discriminates, because only cleaning is something a player does
with their hands in a particular place. A gun cleaned region by region to the same mean is worth the
same as one cleaned uniformly — the work was the same work.

The rag's travel is now **the gun's own projected span**, so aim −1..1 reaches both ends whatever the
gun is. `cleanGun { region }` cleans that third; omitting it is the pre-T77 uniform clean, which is
what a caller that is not a pair of hands at a bench should send.

## 3. What it cost to get right

- **`rust` is a mean, so every assertion has to say which one it means.** An assertion on `rust`
  alone passes while two of three regions sit at 100%.
- **The box's ends, not the group's position ± half.** `makeGunProp` snaps every model so its bbox
  *underside* sits at the group origin, so the origin is not the gun's middle. `position ± half`
  invented ends at ∓0.535 for a Mossberg whose box runs 0..1.07 — the middle of the gun, reported as
  its muzzle.
- **And not `setFromObject(group)` at all.** That came back 1.97 × 1.20 × 0.10 m for a gun lying
  *flat* — nearly two metres long and over a metre tall. The pose code already warns in as many words
  that "whatever else rides in the group" lands in that measurement. `gunColliders`, which
  `makeGunProp` measures off the real GLB once, is the gun alone.
- **The box is cached; the projection is not.** The eye eases to its working height after the bench
  opens, and a span cached from mid-ease was wrong by a quarter of the frame — the rag ended up a
  quarter-screen from the part the card named.
- **The rag tracks the mouse; the region tracks the gun.** Those are the same line only when the
  muzzle projects right. `lo`/`hi` are positions; the region's `t` is gun-relative with +1 always at
  the muzzle. Feeding `t` into the position inverted the rag for every gun whose muzzle projects left
  — half the room, since screen-right is world −X for a camera looking north.
- **A hidden line must not animate an un-redaction it never had** (briefing card, same pass).

## 4. Verified

- `test-fouling.ts`, 29 assertions: the mean derivation, one region moving the mean by a third, the
  engine refusing a region at the floor **while another is still filthy**, the uniform path unchanged,
  uniform rust growth, and the case the whole file exists for — a mean under the floor with a region
  over it.
- Browser: the rag's NDC equals the muzzle's NDC exactly at aim −1 and the stock's at aim +1, with
  the card naming the matching region.

## 5. Open

- ⚠ **The gun projects to (640, 696) and the CLEAN BENCH card covers it.** Measured at
  `BENCH_INTERACT = [0, 17.5]` with the camera pitched −0.49 rather than the −0.98 that
  `aimAtWorldPoint(BENCH_SUBJECT)` would set. This is the framing question T76 left open — it
  **reverses last turn's ruling** that 17.5 was right — and per-region fouling makes it sharper,
  because the card now carries the information the player needs from the gun itself.
- Tuning: `CLEAN_STEP` is now per region, so a full clean costs three times the ticks. Not yet
  played.
