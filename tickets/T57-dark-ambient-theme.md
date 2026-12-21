# T57 — The theme is the loss of dark-ambient music

**Status:** ✅ done (2026-12-21) · **Area:** content

*"Let's set the theme of Jared's situation to 'the loss of dark-ambient music'. Revise the
landlord's message to say something like 'I know things have been rough since the government
outlawed dark-ambient music' (the rest can stay the same). Similar for the uncle email."*

Uncle Ray: *"Jared, dark-ambient isn't coming back. We're all disappointed, but you've got to pull
it together and get back on your feet."*

Both letters live in `src/assets/game/rules.json`. Everything else in each letter stays as written.

## What landed

`src/assets/game/rules.json`, two surgical string edits inside the JSON literals — **2 lines
changed, no reformat**. (The first attempt round-tripped the file through `json.dumps` and rewrote
all 99 lines; a content change should not reformat a data file.)

**Larry:** opens *"I know things have been rough since the government outlawed dark-ambient music.
I'm not going to dress this up either: you're $2,000 behind. Two months."* — the theme is spliced
into the existing opening rather than bolted on as a paragraph, and the rest of the letter is
verbatim.

**Ray:** *"Dark-ambient isn't coming back. We're all disappointed, but you've got to pull it
together and get back on your feet."* replaces the opener; the seed offer and the `claimSeed`
action link are untouched, so the onboarding chain is unchanged.

Verified by reading the DELIVERED mail, not the file: `/tmp/t5558.mjs` closes Larry's letter (the
uncle's is gated on `emailClosed{landlord-back-rent}`) and asserts both bodies.
