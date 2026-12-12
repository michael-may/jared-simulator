# T06 — Front door: "Outside Place" win route

**Spec:** DESIGN.md §4.2 (map) + §4.6 (humorous win route — settled)
**Status:** ✅ done (2026-12-10) · **Depends on:** T01

## What

A front door on an exterior wall, **labeled "Outside Place"**:

1. **Approach escalation:** as the player nears the door, increasingly unsettling and
   chaotic visuals + sounds — staged in tiers by distance (e.g. subtle light flicker →
   color shift/vignette + low drone → heavy shake, discordant stabs, everything tilting).
   Prototype stub: 3 tiers, cheap effects (post tint, camera shake, a few audio clips or
   WebAudio oscillators — no asset pipeline needed).
2. **Going through the door → roll credits.** A credits screen framing it as _winning_:
   the player quit the rat race and walked outside. Show run stats if trivially available
   (time played, cashed out, guns sold) — optional garnish.

## Open (flag for playtest, don't spec)

- Should escalation be flavored by game state (delirium, net worth) or pure proximity?
- Does leaving count as _the_ win vs. an easter-egg alternative to cash-out scoring?

## Done when

- A player who walks straight to the door and exits **beats the game in under 2 minutes**
  with the credits screen — that's the whole acceptance test.
- Escalation is noticeable but not yet painful (playtest calibration).

## What was built (as-built notes)

- **Engine**: `'credits'` phase + `exitOutside` command (no gate — quitting is the
  win). `tick()` early-returns in credits so the sim freezes.
- **Renderer**: door interact point `[12, 10.6]`; the door target wins whenever the
  player is within range. Escalation runs every frame off distance-to-door, 3 tiers:
  - **Tier 1 (<10 m)**: hemisphere-light flicker (gated sine beats → irregular stutter).
  - **Tier 2 (<5.5 m)**: background + fog lerp toward sickly red; WebAudio drone
    (55 + 57.5 Hz detuned saws through a gain, tau 0.4 s ramp).
  - **Tier 3 (<3 m)**: camera shake + roll, discordant square-wave stabs (~every 0.9 s).
  - AudioContext is created lazily on the pointer-lock click (user gesture);
    effects decay back to baseline when the player walks away.
- **Credits screen** (`app/credits/`): "YOU WON — You walked into Outside Place",
  rat-race flavor text + run stats (game hours, guns sold, broker sales, cashed-out
  abandoned, bills paid), Main Menu button. Topbar hidden in credits.
- Verified by `prototype/smoke-t06.mjs` (8 steps, all PASS): calm baseline, tier-1
  flicker samples, tier-2 red shift + drone ramp, tier-3 door target, credits phase,
  frozen clock, menu return. The whole route is walkable in well under 2 minutes.

## Known issues

- Tier thresholds/intensities are first-guess calibration — T09 playtest question
  (escalation painful? flavored by game state? win vs easter egg?) stays open.
