# T61 — The door speaks, and the room closes in

**Status:** ✅ done (2026-12-21) · **Area:** audio, render

Four changes from one playtest pass: a squeak on the hinges, door levels raised over the music,
the bed fading toward the Outside Place door, and the frame darkening at its edges as you close
on it.

## 1. Hinge squeak

`playHingeSqueak()` — stick-slip resonance rather than a beep. The tone on its own reads as a
small synthetic alarm; what makes it a hinge is:

- a **high-Q bandpass sweeping with the pitch**, which excites one narrow resonance the way a
  loaded hinge does;
- a **second oscillator connected to the first one's frequency**, so the pitch never sits still;
- **two or three amplitude humps** rather than one swell — a squeak stutters as the hinge catches
  and releases, and a single envelope reads as a tone merely sliding in pitch;
- **pitch varied per trigger**, because a squeak is a property of one hinge and the same door
  squeaking identically every time is what makes a sound read as a sample.

Timed to `DOOR_SPEED`'s ~0.3 s swing rather than to the door sound's envelope, so it runs *while*
the leaf moves. Rising on the open, falling on the close.

## 2. Levels over the bed

The complaint was that the door was hard to hear under music that was itself at a reasonable
volume — so the music stayed and the door moved. Measured against the bed at full energy:

| voice | before | after |
|---|---|---|
| close swoosh | 0.34 | **0.80** |
| close thump | 0.26 | **0.62** |
| open swoosh | 0.10 | **0.28** |
| squeak | — | **0.34 / 0.17** |

**The open swoosh was raised too, which was not asked for.** At 0.1 it peaked at 0.011 against a
bed of 0.28 — an opening door was a squeak with an inaudible swing under it, which is the same
complaint. Flagged in case it should not have moved.

Two numbers were set by measurement rather than ear, because nothing here can hear:

- **Bandpass Q 14 → 10.** Narrower is more metallic in principle, but the flutter swings the pitch
  clean across the resonance and the level falls out of the sound with it — a squeak that stutters
  in *volume* as well as pitch reads as a broken sample.
- **LFO depth 7% → 5%** of the base frequency, for the same reason.
- **Hump valley 0.25 → 0.45.** A deep valley between two squeaks reads as two separate events
  rather than one stuttering one.

## 3. The bed fades toward the Outside Place door

Full until `DOOR_TIER_1` (10 m), gone by `DOOR_TIER_3` (3 m), smoothstepped — so the door is
reached in silence and the Outside Place's own drone is the only thing left, which is the same
handover T06 already performs on the lights, fog and background, extended to the music.

Continuous rather than stepped on the tiers: a bed that snaps off at 3 m reads as a bug, not as a
door. Applied to all three layers so they fade together rather than the drums dropping out first
and leaving a lead behind.

## 4. The edges darken

A circular vignette in the lens pass, driven by the same proximity check.

- **Aspect-corrected.** `c` is `vUv - 0.5`, which on a wide frame is a rectangle, so an uncorrected
  radius darkens into an *ellipse*. `res.x / res.y` keeps it a circle.
- **Applied BEFORE the CGA snap.** That block is documented as last "so nothing is added after
  this"; a vignette after it would push corner pixels off the palette and break the 16-colour
  guarantee the mode exists to demonstrate. Before, the darkened edges quantise to darker palette
  entries — what a real 16-colour machine would do.
- **`VIGNETTE_DEPTH` 0.62 → 0.78**, raised at the user's request once the curve was in. A corner
  sits at 22% of its brightness at full. It is the one knob here whose answer is "does it feel
  like the room is closing in", and no probe can tell.

**Two beats, not one.** The music starts thinning at tier 1 (10 m); the frame does not begin
darkening until tier 2 (5.5 m). At 4.8 m the bed is down to 0.164 while the vignette is only
0.055 — the room goes quiet first, then narrows.

## Verified

`/tmp/door-vig.mjs` — 22 checks, all passing.

```
bed (music alone)   0.3057  [buses 0.56, 0.80, 0.80]
squeak  OPEN        0.1711        squeak  CLOSE  0.0766
swoosh  OPEN alone  0.0451        all     CLOSE  0.5769
fade:  11.8m 1.000 · 7.8m 0.766 · 4.8m 0.164 · 1.3m 0
vig:   11.8m 0    · 7.8m 0    · 4.8m 0.055 · 2.3m 0.722 · 0.8m 0.995
shader: col *= 1.0 - vignette * 0.78 * vw;
```

Both effects reverse when you walk away, which is asserted rather than assumed — a one-way fade
is a bug, not a feature.

**Four probe bugs came before any code bug**, and all four are the same shape: the probe asserted
something the code was never given a chance to do.

- All three music buses forced to gain 1.0 to measure "the bed", inflating it to 0.28 against a
  real 0.15 and failing three checks on a working build. Buses are now saved and written back
  verbatim, never assigned a guessed level.
- **Both** door methods stubbed before the squeak measurement, so it read the noise floor as
  "the squeak is inaudible".
- The door's direction **assumed rather than read**. It alternates, so every label was off by one
  and the opening swoosh was reported as the close thud. Each measurement now returns the
  direction the door actually took.
- `vigs[1].musicFade < 0.99` where the field was named `fade` — `undefined < 0.99` is **false**,
  so a check whose printed values satisfied it still failed.

Plus one that is not a probe bug: an earlier suspicion of a "stray loud signal" on the master bus
was the **ambience delay tail**. `wet.connect(out)` feeds master directly, so muting the three
buses does not silence it; it decays to exactly 0 once settled, and reading the floor too early
reads the tail as signal.

## Open

- **`VIGNETTE_DEPTH` is unjudged past "raise it a bit."** The curve and the spans are measured;
  whether 0.78 is right at the door is an eye question.
- **The door levels are measured, not heard.** The close now clears the bed's peak by ~1.9×, which
  is a number, not a judgement.
- **The vignette has no debug switch.** It is unreachable except by walking to the front door, so
  judging it costs a walk. Fine for a value driven by one distance; not fine if a third effect
  joins it.