# T67 — Delirium: first iteration, and the warehouse filth it is fed by

**Status: IN PROGRESS.** First pass — the requirements are all landed in code but the *feel* is
unjudged, and several numbers are invented. Every assumption is listed at the bottom to review
together, per the request.

The user's brief, in their words:

> Delirium shouldn't kick in until the user has first been kicked from the computer. From there it
> should ramp up slowly based on time since last sleep and the general filth level in the warehouse.
> Needs random pools of effects for each tier, up to 4x. Warehouse "SHIFT" bar should become
> "STATUS". Filth tracked internally against a max threshold but not revealed. Trash can stays when
> picked up — should be removed. Spread trash through the loading dock and main room, add empty
> boxes and rodent droppings. Pee puddles reusing the same stink effect as the guns. All cleanable
> with a simple F. Sleeping resets the delirium. Consuming a holster takes the user down half a bar.

## 1. The gate: no delirium before the first kick

`warehouseUnlocked` is the durable flag for "the player has been kicked from the computer" —
DESIGN.md §5 already lists *"first warehouse kick happened"* as a condition example, and after
`84ac3f0` the only designed routes in are `unpayableBill` and `firstRegularClose`, both of which
set it. **So delirium is inert until `warehouseUnlocked`.**

Consequence worth stating: a player who never loses can never go delirious, which is right — the
warehouse is where the filth is.

## 2. The ramp: time since sleep, plus filth

Two inputs, both already-existing facts:

- **Time since last sleep.** Measured in game hours. A sleep is `sleepAtCot`; the wake time is
  `wakeMinutes()` (the same constant the cot prompt advertises), so the clock is the one the
  player was promised.
- **Warehouse filth.** `state.trash.length` against a **maximum threshold**, which is the existing
  `dirtPct()` divisor (12). This is a *limit*, not a score — DESIGN's own comment on the panel.

## 3. Tiers: random effect pools, up to 4×

The bar is **four tiers**. Each tier owns a **pool** of effects; entering a tier draws from that
pool rather than applying all of it, so the same tier can read differently across runs.

### 3a. SUPERSEDED — the real effect spec, the user's ruling 2026-12-23

The pools in `DELIRIUM_POOLS` (`grain`/`jitter`, `whispers`/`color-drift`, `time-stutter`/
`hud-bleed`, `full-auto`/`walls-breathe`) were an **invented placeholder** — §8.3 flagged them as an
assumption. The user has now specced what the tiers actually do, and it replaces them:

> Each successive step **includes the previous level's effects** and **slightly increases their
> prevalence**.

| tier | effects |
| --- | --- |
| **0** | none |
| **1** | progressive **music corruption**; **low chance** a notification sound; **(unlocked) doors opening/closing when not looking** |
| **2** | the above, more prevalent; **progressive shrinking of the outside-place door**, starting at level 2; **low chance** visual phantoms — rats, guns, trash that disappear before you can really get close |
| **3** | the above, more prevalent; **low chance** a room pair swaps location; **low chance** a short CGA palette render mode; **low chance** helicopter noises and sirens |
| **4** | the above, more prevalent; **moderate chance** constant room location changes as the player enters/leaves; **high chance** CGA for a mid-to-long duration |

Three things in this spec are structurally different from what is built, and all three are decisions
rather than polish:

1. **Cumulative, not one-per-tier.** The engine draws ONE id from the tier just entered and drops
   the rest (`rampDelirium`). The spec says every tier carries every lower tier's effects. That is a
   change to how `effects` accumulates, not just a bigger pool.
2. **Prevalence, not presence.** "Slightly increase their prevalence" means each effect has a rate
   that rises with the tier — an effect is not simply on or off. Nothing in the engine models a rate
   today.
3. **Several are world events, not render filters.** Doors moving on their own, phantom rats/guns/
   trash that vanish, rooms swapping places, the outside door shrinking. Those are simulation
   changes with a renderer consequence, and they are aimed at things the player is meant to trust.

**CGA is now specced** (§9 listed CGA-as-a-delirium-effect as an open idea; it is now tier 3 short
and tier 4 long). `full-auto` and `walls-breathe` are **not** in the spec — they should not survive
into the new pools without the user asking for them.

## 4. What is revealed, and what is not

**Assumption, and it was revised mid-flight.** The brief first said filth should not be revealed at
all; the clarification was *the meter stays, the number goes*. So the FILTH bar remains and the
trailing integer count is deleted. Filth is still **tracked against a maximum internally** — the
delirium ramp reads it whether or not the bar is on screen.

## 5. The filth itself

- **Empty boxes** and **rodent droppings** join packing trash as kinds. Rodent droppings matter
  beyond decoration: DESIGN §4.8 already names droppings as a **health** lever via pest control,
  so this is the visual half of a mechanic that is still open.
- **Trash is spread through the loading dock AND the main room**, not stacked in one pile. The old
  single spawn point made "clean the warehouse" one trip.
- **Pee puddles** reuse the **gun stink** effect (`STINK_COLOR`, `STINK_MOTES`, `stinkMote`) — same
  cue, no new particle system.
- **Everything is cleanable with F.** The `trash` target kind already maps to `CLEAN UP` on F and
  `collectTrash` removes it, so new kinds ride the existing route rather than adding a key.

## 6. The bug: the trash can stayed when picked up

`collectTrash` was **correct** — it filtered the item out of `state.trash`. The renderer's trash
loop **created** a mesh per id and **never removed** one whose id had left the array, so the prop
stayed in the scene forever and the map entry kept it alive. Fixed by pruning ids that are no
 longer in state, mesh and map entry together.

**This is the shape to watch:** the engine said the thing was gone and the screen said it was not.
A "the pickup doesn't work" report was, in fact, a render-sync leak.

## 6a. Two more the probe caught, both worth recording

**The gate read the wrong `warehouseUnlocked`.** The engine has two things by that name:
`state.warehouseUnlocked` (the real boolean, and what `goToWarehouse` gates on) and
`state.flags['warehouseUnlocked']` (a rule-trigger namespace entry, raised only on the `flagSet`
path). The first version of the gate read the **flag**, so the debug unlock and the unpayable-bill
path — both of which write the field directly — left delirium permanently inert. AGENTS.md already
has the rule: *two ways to set the same flag must funnel through one place.* Read the one that has
a type on it.

**Tier 0 was clamped away.** The ramp computed `Math.max(1, ceil(level * 4))` on the reasoning
that the gate owns "no delirium", so tier 0 was unreachable. A player who cleaned the floor and
sleeped landed on tier 1, `tier === d.tier` short-circuited, the drop-back never ran, and the
tier-1 effect stayed on a clean, well-rested player **forever**. `ceil(0 * 4)` is already 0 — the
clamp was fighting the arithmetic it was guarding.

**And one thing that was NOT a bug.** The first browser probe reported the ramp dead at level 0
with 50 hours of wakefulness on the clock. The cause was a `desk-debt-goal` card on screen, and a
card **holds the clock** — so it holds the ramp too, which is the intended invariant. Dismissing
the card the way the player does brought the ramp straight up to 1.00/tier 4. Worth writing down:
a frozen delirium bar is not evidence of a broken ramp while a modal is up.

## 7. Sleep resets it; the holster is a consumable

- **`sleepAtCot` resets the delirium** — sleep is the release, the night after the close is the
  pressure (DESIGN already says the ramp "attaches" at `SETTLEMENT_HOUR`).
- **Consuming a holster takes the player down half a bar.** `collectHolster` exists and its toast
  already promised the payoff: *"their payoff needs the delirium system."* That system is now
  here, so the toast's promise is the spec this satisfies.

## 8. Assumptions made, to review together

These are **invented numbers**, not design decisions. Each is a candidate for a playtest.

1. **The kick gate is `warehouseUnlocked`.** Chosen because DESIGN names it as the kick condition
   and both real routes set it. If "kicked from the computer" means something narrower, the gate
   moves.
2. **Ramp rates, tier thresholds and the filth→delirium weighting are first guesses.** Nothing has
   been played.
3. **Effects are applied as tiers with drawn pools, not as a per-effect clock.** The seam
   (`statusBars` → `activeEffects`) already returns `[]`, so the shape is compatible, but whether
   a drawn effect *expires* is un-built.
4. **"Half a bar" is a literal fraction of the tier bar**, not a fixed effect count.
5. **Filth decays only by being cleaned.** No slow rot-in is implemented, so an empty warehouse
   stays clean forever — which makes cleaning permanently valuable rather than a treadmill.
6. **Pee puddles are trash items**, so they inherit `CLEAN UP` and the count. If they are meant to
   be uncleanable, they need to leave `trash`.
7. **Droppings do not yet damage health.** The prop exists; §4.8's health model is still TBD.

### 9a. FOUND WHILE WIRING THE EFFECTS — the consumables do not move the bar that sticks

**The holster's relief is erased by the next tick, and it never worked.** `collectHolster` writes
`d.level -= 0.5`, and `rampDelirium` recomputes `d.level` from `sinceSleepMs` and filth on every
single tick with no accumulator between them. Measured, not read:

```
before holster: level= 0.776 tier= 4
right after   : level= 0.276 tier= 2
next tick     : level= 0.776 tier= 4      <- the relief is gone
```

`consumeRat` is the mirror image and the same bug: its `+0.15` is overwritten too. **The test never
caught it** because `test-delirium` §5 reads the value immediately after the dispatch and no tick
intervenes — the classic shape of "a mechanic reads as working because the probe measures it in the
one instant it is true". Half a bar of relief is the holster's entire payoff (T67 made it deliberately
payout-free), so the prop has been decorative.

**Why this is not fixed here:** the fix is a design decision, not a repair. Three shapes are on the
table and they are not interchangeable —

1. **Relief pushes the wake clock back** (`sinceSleepMs -= …`). Elegant, needs no new field, and it
   means the holster is *a short sleep*. But it also reverses filth's contribution implicitly and
   it makes the holster stronger the filthier you are.
2. **A persistent `relief` accumulator** subtracted from the derived level. Explicit, but it is a
   second input to the same meter and needs its own decay or the relief is permanent.
3. **Relief suppresses effects rather than lowering the bar** — the level stays and only the
   prevalence drops. Matches the toast's wording ("the room holds still for a minute") better than
   either, and is the only one where "a minute" is expressible, but it is a different mechanic.

Flagged as TBD rather than guessed at. Until it is answered, **the holster and the rat are both
inert in play** and should not be tuned or balanced against — their numbers are meaningless.

## 9. Not done in this pass

- Effect *expiry* — a drawn effect that never lapses. **No longer applicable as stated:** effects are
  now derived from the tier (see the model commit), so a continuous effect lapses with the bar and an
  event effect was never "on". What remains unbuilt is the *duration* half — how long a CGA burst or
  a phantom lasts once it fires.
- The health/death half of §4.8.
- CGA-as-a-delirium-effect — **now specced**, see §3a (tier 3 short, tier 4 mid-to-long).
- Anything about how a tier *feels*. Judgment is the whole next step — **now answered**, see §3a.
- **The DEL bar has landed** (2026-12-23): `activeEffects()` reads `state.delirium.level` and draws
  a `DEL` row in the desk STATUS box, blank until `warehouseUnlocked`. That was the last invisible
  part of the ramp; the effects above are still entirely unbuilt.
- **Two effects are now wired** (2026-12-23): `music-corrupt` (tier 1, progressive, reaches the
  warehouse renderer) and `ding` (tier 1, the 08:00 dock bell, on the delirium notification pool so a
  phantom ding leaves the player unable to say whether a crate arrived). **Eight remain specced and
  unbuilt**, and four of them need machinery that does not exist yet — see §3a: phantoms (an entity
  that despawns on approach), the door shrink (a scale on a door leaf), room-pair relocation (a spawn
  move mid-session), and sirens/helicopter (audio that has no source). `full-auto` and
  `walls-breathe` are deleted: invented by the old pools, not in §3a.