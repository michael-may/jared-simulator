# T06 — Front door: "Outside Place" win route

**Spec:** DESIGN.md §4.2 (map) + §4.6 (humorous win route — settled)
**Status:** todo · **Depends on:** T01

## What
A front door on an exterior wall, **labeled "Outside Place"**:

1. **Approach escalation:** as the player nears the door, increasingly unsettling and
   chaotic visuals + sounds — staged in tiers by distance (e.g. subtle light flicker →
   color shift/vignette + low drone → heavy shake, discordant stabs, everything tilting).
   Prototype stub: 3 tiers, cheap effects (post tint, camera shake, a few audio clips or
   WebAudio oscillators — no asset pipeline needed).
2. **Going through the door → roll credits.** A credits screen framing it as *winning*:
   the player quit the rat race and walked outside. Show run stats if trivially available
   (time played, cashed out, guns sold) — optional garnish.

## Open (flag for playtest, don't spec)
- Should escalation be flavored by game state (delirium, net worth) or pure proximity?
- Does leaving count as *the* win vs. an easter-egg alternative to cash-out scoring?

## Done when
- A player who walks straight to the door and exits **beats the game in under 2 minutes**
  with the credits screen — that's the whole acceptance test.
- Escalation is noticeable but not yet painful (playtest calibration).