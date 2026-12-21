# T58 — Warehouse soundtrack + door sounds

**Status:** ✅ done (2026-12-21) · **Area:** audio · **Superseded by T60** — the pad below was replaced by a three-layer system with an energy ramp and a corruption path

*"Add a dark-ambient midi-ish backing soundtrack to the warehouse view so it isn't so quiet."*
*"Add sound effects for the doors opening and closing."*

## Why

The warehouse is silent. The only audio in it is the Outside Place escalation: a two-oscillator
detuned sawtooth drone (`droneGain`) that is **silent until tier 2** of the front-door proximity
ladder, plus discordant square-wave stabs at tier 3. So for the whole normal game the room makes no
sound at all.

## Constraints

- **One AudioContext, ever.** SharedAudio exists because three live contexts on one page were
  silent in Safari while every context reported `running`. The warehouse already prefers the shared
  context and only closes it if it created it.
- Everything routes through `master`, so the debug-panel volume slider governs the new audio too.
- Must not fight the escalation drone, which owns tiers 2-3 of the front door.
- Must stop when the renderer is destroyed.

## Acceptance

- The warehouse is no longer silent.
- The soundtrack is dark-ambient and "midi-ish" — simple synthesised notes, not a sample bed.
- Doors make a sound on open and on close.
- Volume slider still governs it; leaving the warehouse stops it.

## What landed

`startAmbience()` runs at the end of `ensureAudio()`. A slow sawtooth pad (root/fifth/octave,
detuned) plus sparse notes from a **D minor pentatonic** across two octaves, through a lowpass and
a feedback delay. "Midi-ish" in the honest sense: a handful of synthesised notes on a 1.5 s timer,
not a sample bed. ~55% of ticks are RESTS — darkness is mostly silence, and a note every beat is a
metronome, not an atmosphere. Pentatonic on purpose so no two notes can grind.

Everything routes through `master`, so the debug volume slider governs it. `droneGain` is untouched:
it belongs to the Outside Place escalation and is silent until front-door tier 2.

**T58a doors.** `playDoorSound(opening)` hangs off `toggleDoor()` only — a locked door returns
before it, and the engine closing a door on a lock change is not the player's action to hear.
Direction is carried by the **filter sweep**, not volume: a bandpass rising 320 -> 1400 Hz reads as
swinging open, a hard lowpass drop 900 -> 180 Hz plus a sine falling 120 -> 48 Hz reads as shut.
Making close merely quieter would read as the same sound played timidly. One shared 1 s white-noise
buffer, built on first use.

`stopAmbience()` runs in teardown BEFORE `master` is nulled — fading through a master that is
already gone would cut the bed with a click.

## Measured, not assumed

"Nodes exist" is not "it is audible", so the master bus was tapped with an AnalyserNode (which
does not alter output): **peak RMS 0.068, mean 0.036, 130/130 frames above 1e-5 over 8 s.**
Then the bed was muted and re-measured: **peak 0.00063** — a 100x drop. That negative control is
what proves the signal measured was the ambience and not a DC offset or some other source.

⚠ **Whether it is GOOD is unjudged.** Nothing here can hear it. `AMB_LEVEL` (0.8) and the note
gain (0.1) are tuning numbers awaiting the user's ear.

Verified `/tmp/t5558.mjs` 20/20 and `/tmp/doorsfx.mjs` 5/5. Two probe traps on the way: the inbox
field is `emails`, not `inbox`; and the Storage doorway is ladder-locked at $500 savings, so
`toggleDoor()` there correctly refuses and a door test has to use an unlocked doorway.
