# T28 — "First door open" is not a thing the game can hang an event on

**Status:** 🔲 open · **Blocked on:** a design decision (what triggers, and where door state lives) · **Found:** doors-stay-shut pass, 2026-12-18

> **The half that shipped:** doors no longer open themselves. `applyRoomLocks()` used to set
> `d.open = true` the moment the ladder took a doorway off its lock list, snapped rather than
> swung ("so the building reads as entered rather than as doors opening by themselves"). It now
> stops at `d.locked = false` and leaves the leaf shut — **unlocking is not opening**. Verified:
> all six doorways are `open=false t=0.00` on entry and stay shut after savings crosses every
> rung; locked doors still refuse `toggleDoor()` (`null`) and unlocked ones still open
> (`false→true`). The `snap` parameter and the `locksApplied` first-pass flag are gone with it —
> they existed only to serve the snap-open.
>
> **The half that did not:** this pass was asked for because "we'll want to trigger things on
> first door open sometimes." That trigger does not exist and cannot be built without a design
> decision first. This ticket is that decision, not the plumbing.

## What is actually in the way

**Door open/closed is renderer state. It is not in `GameState`, not saved, and not an event.**

`DoorLeaf.open` lives on `WarehouseRenderer.doors[]` (a private array of leaf records). The
engine has no idea a door exists: `GameEngine` knows *rooms* and their ladder thresholds
(`roomLock()`, `roomThresholds()` — `Storage: 500`, `Photo Room: 1500`, `Cleaning / Mod: 3000`),
and that is the whole of its door vocabulary. `toggleDoor()` is a renderer method that returns a
room label. Nothing is dispatched, nothing is emitted on the bus, and no rule can see it.

So "trigger on first door open" has three missing pieces, in increasing order of cost:

1. **An event.** The renderer has to tell *something* that a leaf was opened. The bus is the
   obvious channel — the engine already emits `toast`, `flagSet`, and the session-change beat
   (`firstRegularClose`, `GameEngine` ~line 1695) is the precedent for "a moment happened, rules
   may react."
2. **Memory.** "First" implies a latch, and a latch has to outlive the renderer. Door open/closed
   is **not persisted**, so every reload starts with the whole building shut — which means
   *first open this session* and *first open ever* are different facts, and today the game can
   only observe the first one. If the intent is "the first time they open the Storage door, ever,"
   the flag belongs in `GameState.flags` (the `markSeen` command added for the warehouse gate card
   is the existing shape for exactly this).
3. **A target.** Which doors? All six? Only ladder doors? Only the first time a *newly unlocked*
   room is entered? The six doorways are not six equal moments: three are ladder gates with a
   price attached, and three (Work room ×2, Dock, Outgoing) are free from minute one.

## The question that has to be answered first

**What is a first door open *for*?** The candidates pull in different directions and they are not
interchangeable:

- **As an onboarding beat** ("this is a door, F opens it") — then it should fire on the *first*
  doorway of any kind, and the office door is the natural one, because the player starts in the
  Office and has to open it to reach the Dock where the first crate is.
- **As a reveal** (the room behind it is the point) — then it should fire per-ladder-door, and it
  wants to know *which* room, which the renderer already computes (`doorTarget().label`, and the
  door signs are read off `roomAt()` either side so the labels cannot drift).
- **As a scheduled consequence** (opening a door commits you somewhere) — then it needs to be
  *irreversible* and probably persisted per-door, which is piece 2 above and a save-format change.

Until that is chosen, any of the three implementations is a guess, and a guessed trigger is worse
than no trigger: it fires at a moment nobody designed and cannot be tuned.

## A consequence of the shipped half worth knowing

The player now has to open **two doors** (Office → Work room → Dock) before the first crate, and
the warehouse gate card that ships with this says `1. OPEN THE CRATE` as step one. That is not
necessarily wrong — it teaches the door verb before the job — but it is a change to the first
thirty seconds of the second job, and nobody has playtested it. **Flagging rather than assuming.**
If it reads as friction, the cheap fixes are a line on the gate card or an on-door prompt, not
reverting the shut-doors behaviour.

## Open questions

1. Which of the three purposes above is it? (This is the blocker.)
2. Does "first" mean per-doorway, per-room, or globally once?
3. Does it survive a save? If yes, the flag goes in `GameState.flags` and the save format needs a
   look — `migrate()` defaults new fields, so a new flag is cheap, but *door* state is a different
   thing from a flag and would need its own decision.
4. Should opening a door be **observable in the engine at all**, or is a fire-and-forget bus event
   enough? If rules ever need to know "is the Storage door open right now," that is state, not an
   event, and it changes the answer to 3.