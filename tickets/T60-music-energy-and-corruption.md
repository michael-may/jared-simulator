# T60 — The soundtrack can move, and go wrong

**Status:** ✅ done (2026-12-21) · **Area:** audio · corruption is built but **undriven** — there is no delirium value in game state yet

Three asks from one playtest: the door close was too quiet, the warehouse bed could not change
energy, and the music should come apart as delirium rises. The first two are done. The third is
built but **has nothing driving it**, which is the honest headline.

## 1. Door close — louder

The complaint was that the close was too quiet while the sound itself was right, so only levels
moved: attack peak **0.16 → 0.34**, low thump **0.12 → 0.26**.

Measured in isolation with every music bus muted, sampled *across* the toggle rather than after
it (`/tmp/door4.mjs`):

```
idle 0.0040   OPEN 0.0117   CLOSE 0.2436
```

**The close is now 20× the open, which is wider than before this change.** That gap is
structural and was always there, just less visible: the open is white noise through a **Q = 6
bandpass**, so only a narrow band survives, while the close is a lowpass *plus* a sine thud that
bypasses the filter completely. Peak 0.24 is nowhere near clipping.

**Not changed, flagged:** the open at 0.0117 is quiet in absolute terms. Nobody has asked for
it, and raising it would be inventing a fix. If it reads as a whisper next to the slam, the
knob is the bandpass Q, not the gain.

## 2. Energy layers

The old bed was a pad with no pulse, which cannot "ramp" — there was nothing for a ramp to
land on. Rebuilt as three layers whose gains derive from one energy value:

| layer | what | window |
|---|---|---|
| pad | detuned saws + slow notes | always on; the baseline |
| lead | plucked notes on the beat grid | in over energy **0.2 .. 0.6** |
| drums | kick / snare / hat | in over **0.55 .. 0.95** |

So a ramp passes through a lead-only stage instead of swapping straight to full. Each window is
a smoothstep blend, because hard on/off thresholds would make the bed *switch instruments*
rather than gain energy. The pad recedes slightly as the bed gets busy (×0.7 at full), so "more
energy" reads as more, not louder.

**Drums are routed dry, straight to master.** Through the same feedback delay as the pad they
turn washy, and a washy kick is not a kick.

Scheduling is the lookahead pump `title-music.ts` already proved out — a 90 ms wall-clock tick
queueing into a 250 ms audio-time horizon. The bed's original whole-loop re-arm drifts against
the audio clock; a pad forgives that, a beat grid does not. Every drift shows as a stumble.

Two mix numbers were set by measurement rather than by ear, because nothing here can hear:

- **Lead note peak 0.07 → 0.18.** At 0.07 the lead was measurably buried: muting its bus moved
  the master peak by 1.3×, where the drums moved it 5×. The pad bed alone is three saws at 0.05,
  so a pluck has to clear roughly 0.15 to read as a part rather than a texture.

## 3. Corruption — built, undriven

`setMusicCorruption(0..1)` takes the bed off key, off tempo and unstable, on the title tune's
own vocabulary:

- **Tempo** wanders on two overlapping sines (the title tune's `sin(now/9000)` and
  `sin(now/23000)`), scaled by corruption.
- **Pitch** gets random cents of detune per note, plus an 12% chance per note of lurching an
  octave up, an octave down, or a semitone — the last being the nasty one, since the rhythm
  lands exactly on the beat with the wrong note.

Everything is scaled by corruption, so **0 is provably the clean bed and not merely a quieter
one**: at corruption 0 all 2000 sampled calls returned a ratio of exactly 1.0000.

**Nothing drives it yet.** There is no delirium value anywhere in `GameState` or the engine —
`delirium` appears only in comments, reserved for the HUD row at `warehouse.component.ts:490`.
So the two sliders in the debug panel (Music energy, Music corrupt) are currently the only way
to hear either end. Deliberately kept out of `CGA_PRESET`: they are not tone controls.

## Verified

`/tmp/los.mjs` 15/15 (T59), `/tmp/door4.mjs` 5/5, and the layer checks below.

Three measurement traps cost real time here, and all three were the probe's fault, not the
code's:

- **An average spectrum cannot see a percussive layer.** Grading the hats by mean `getByteFrequencyData`
  over 6 s averaged a 45 ms hit into nothing and reported the drums as absent — five false
  failures on a working build. Peaks for transients, RMS for the continuous bed.
- **The A/B harness contaminated itself.** It left each bus muted after its "off" run, so every
  later measurement was taken with an earlier layer silent, and it forced the pad to gain 1
  instead of its real 0.56. Save and restore the bus under test.
- **The door sampler ran after the sound.** Sleeping 1600 ms post-toggle and then sampling
  measured the silence *after* the transient and reported 0; the version before that sampled the
  *music* and read it as a door peak of 0.17. The sampler has to be running when the sound fires.

An earlier suspicion of a "stray loud signal" was also the probe's fault: muting only the pad at
energy 1.0 leaves the lead and drums audible, so the peak stayed high. Muting everything took it
from 0.1133 to 0.0126 — a 9× drop, confirming the music was the signal and nothing else was
sounding.

```
Voices over 9 s at energy 1.0: pad 1, lead 8, kick 2, snare 3, hat 11
Bus gains at full:              pad 0.56 (receded), lead 0.80, drum 0.80
A/B peaks:  drums 1.68x when muted · lead audible · pad 1000x+ on rms
Corruption: 0.0 -> 2000/2000 exactly on pitch
            0.5 -> 524 on pitch, 85 octave lurches
            1.0 -> 233 on pitch, 144 octave lurches
```

## Open

- **`AMB_LEVEL` 0.8, lead 0.18 and drum levels are all unjudged by ear.** Nothing in this
  environment can hear them; the numbers above prove the layers exist and are audible relative
  to each other, which is not the same as sounding good.
- **Delirium does not exist.** Both the energy ramp and the corruption need a driver, and the
  delirium bar is itself unbuilt (reserved HUD row). Until then this is a debug feature.
- **Whether corruption should touch the drums too.** Right now it detunes and re-times pitched
  notes; the drums only drift in tempo. A drum kit sliding off the beat while the notes stay
  locked would read differently again.