# T68 — Warehouse loop rework: productivity multiplier, palettes, unbounded filth, rats

**Status: IN PROGRESS.** Captured from the user while they reviewed T67, then **all five blocking
decisions answered** (§Resolved below). Their words on arrival:
*"they may contradict previous design decisions, but they feel like good improvements for our
warehouse loop."* So contradictions were expected and are flagged below rather than argued away —
but they are no longer open questions.

Six requirements. Three collided with things already settled in DESIGN.md, and one required a
number that did not exist. Every collision now has a ruling.

---

## 1. MULTIPLIER becomes a measure of PRODUCTIVITY

> "MULTIPLIER should be (internally) a measure of productivity. Staging guns for shipment should
> award 1/5 productivity bar each time."

**⚠ CONTRADICTS §4.1a, settled 2026-12-21**, which reads: *"Every **winning close** fills one of
five bar segments."* Under the new rule the bar is filled by **staging**, not by trading — which
moves the multiplier from *trading well* to *shipping volume*.

Consequences that have to be decided, not assumed:

- **Does the trading-side fill go away entirely, or do both feed it?** If both feed one bar, a
  player can level the multiplier without trading, and the "reward for trading well" rationale
  in the Decisions Log is no longer true and must be rewritten.
- **What does a losing close do?** §4.1a says a loss wipes level *and* bar. A productivity bar
  that a bad trade can erase is incoherent — shipping is not a loss. **Proposed: the loss wipe
  comes off the staging-fed bar**, which leaves the wipe needing a new home or going away.
- **The real-time drain** (§4.1a: one segment per 3 s of real time) now drains a bar the player
  fills by walking around a warehouse. Worth asking whether that drain survives.
- The bar is **1/5 per gun**, so five guns level it. Opening a crate yields ~5–8 guns, so one
  crate is roughly a full segment. **Prototype number, unplaytested.**

Helpfully, the box it lives in is **already titled STATUS** with reserved rows (MUL, DEL, DEX,
LIQ, REAL) — that title was chosen precisely because more than one mechanic was coming.

---

## 2. The staging area becomes a palette + gaylord, and staging becomes IRREVERSIBLE

> "At LV. 0, we should have one wooden palette with an open gaylord shipping box on top. This
> should accept up to 10 guns. The guns can no longer be removed when staged."

This replaces the 2D stage-slot grid. Today the grid is `STAGE_COLS = 5` with the row count
unbounded, laid out as `gun.x = STAGE_X0 + (n % 5) * STAGE_DX`,
`gun.z = STAGE_Z0 + Math.floor(n / 5) * STAGE_DZ`.

**✅ This fixes the one remaining `test-rules.ts` failure.** That failure is the stage-grid
overflow: `OUTGOING_ZONE` holds only four rows of `STAGE_DZ = 1.3`, so guns 21–33 continue at
z 19.5, 20.8, 22.1, 23.4 — **off the sale floor** — with opening stock ~33 guns. Palettes of 10
give the layout a real ceiling and a physical reason for one. The known-bad coordinates
`(7.8,14.3)` … `(13.6,23.4)` should disappear.

**⚠ CONTRADICTS a shipped interaction.** `nearby()` has an `unstage` target kind whose prompt is
`RETRIEVE`, and T58-ish work (`a5fd653`, "a card up survives the resume") was about the staged
state persisting. Removing retrieval means:

- The `unstage` target kind, its prompt branch, and the `RETRIEVE` verb all go.
- **A staged gun is committed.** A mis-stage is permanent for the day. That is a real design
  change and it needs saying out loud to the player somewhere, or it reads as a bug — the same
  argument that killed the silent holster pickup. **Where does that warning live?** Open.
- Anything that assumed you can un-stage (order sizing, mis-click recovery) needs re-reading.

**Open: does the palette fill front-to-back, and does a gun slide in, or does it appear?** The
brief says the box is *open* on top; an animation is implied but not specified.

---

## 3. Palettes unlock with level — and LEVEL 6 DOES NOT EXIST

> "Level 3 should deliver a second palette and gaylord allowing the player to ship up to 20 guns
> per day. If there's room based on standard geometry of these things, we can stage a third one at
> level 6."

**⚠ HARD CONTRADICTION: the ladder has five rungs, so the highest level is 4.**
`progression.json` `slotThresholds: [-2000, 0, 500, 1500, 3000]` → LV 0…LV 4. There is no level 6.

| Requirement | Ladder | Verdict |
|---|---|---|
| LV 0 — one palette | `slotThresholds[0] = -2000` | ✅ exists |
| LV 3 — second palette | `slotThresholds[3] = 1500` | ✅ exists |
| LV 6 — third palette | — | ❌ **does not exist** |

Three ways out, **none chosen**:

1. **Third palette at LV 4** (`3000`) — no content change, just a different number.
2. **Extend the ladder** with a sixth rung (e.g. `6000`). This is a *structural* change to
   `progression.json` and every rung is also a room-lock and slot threshold, so it moves the
   whole ladder, not just staging.
3. **Drop the third palette.**

Capacity therefore reads **10 / 20 / 30** against the current ~33 opening stock, which means the
first day cannot ship the opening inventory even at three palettes. That may be intended (it
makes the warehouse a multi-day job) but it should be a decision, not a side effect.

*"If there's room based on standard geometry"* — the geometry check is mine to do: three
palettes plus their gaylords must fit the sale floor with the front door, the desk and the walk
lanes clear. **Not yet measured.**

---

## 4. FILTH becomes unbounded, and WEAPONS count

> "The Filth number should be an unbounded function of magnitude and clutter. How many things and
> how nasty they are + the distribution. More items per square meter on average across the map
> should raise the clutter level. Sale floor should be excluded. Weapons SHOULD count. Holsters
> are excluded. Do NOT explain this to the player, this is internal."

**⚠ CONTRADICTS what landed in T67 an hour ago.** I committed `FILTH_MAX = 12` as a bounded
ceiling read by both the meter and the ramp. This requirement makes the underlying number
**unbounded** and multi-factor:

- **magnitude** — how nasty each item is (a pee puddle is worse than a box),
- **count**, and
- **distribution / density** — items per square metre *averaged across the map*, so litter spread
  thin over the whole floor reads worse than the same litter in one pile.

Questions this raises, none answered yet:

- **The meter.** The user previously said *"you can show the filth METER just not a numeric
  indicator."* A bar cannot honestly show an unbounded quantity. Options: normalise the bar
  against a soft cap for display while the internal value keeps climbing, or let the bar peg.
  **Needs a decision.**
- **Weapons counting is the surprising half.** A warehouse full of unsold inventory is *filthy*.
  That means accumulating stock degrades the room you work in, which is a real pressure — and it
  inverts the usual reading of "filth" as neglect rather than business.
- **✅ A tension that resolves itself:** the sale floor is excluded, and the staging area *is* the
  sale floor (`OUTGOING_ZONE` derives from `SALE_FLOOR`). So **staged guns stop counting**, which
  means shipping is also how you clean the room. That is elegant and probably intended — but it
  should be confirmed, because it makes requirements 1 and 4 reinforce each other.
- **Holsters excluded** — already the case; they are a separate array.
- **Internal only.** Nothing in this may reach the HUD. The FILTH bar stays a bar and says nothing.

---

## 5. Filth feeds forward: faster rot and faster delirium

> "The higher the filth level the higher the propagation of new filth should be and the faster the
> delirium should build. This will mean rats show up faster once they are introduced."

So filth becomes a **positive feedback loop** rather than a static reading: more filth → more
filth appears, and delirium climbs faster.

- The T67 ramp currently weights filth at `DELIRIUM_FILTH_WEIGHT = 0.45` of a **0..1** level.
  An unbounded filth needs a re-based mapping — the weight can no longer assume a capped input.
- **Propagation rate is a new number and it is invented.** Also: does propagation *respect* the
  sale floor exclusion, i.e. does filth spawn there? Presumably not, since it is excluded from the
  measure. **Unconfirmed.**
- This is the first mechanic in the game that gets *worse* the more you ignore it, on a timer
  rather than on a bill. Worth checking it does not bury the debt funnel, which is the actual
  game.

---

## 6. Rats, after the first door unlock, rushing out of the room

> "Introduce rats after the user unlocks their first new door (storage/photo/cleaning). This
> should feature an animation of rats rushing out of the room."

- **Gate: the first newly-unlocked door.** The candidate rooms are Storage, Photo Room and
  Cleaning/Mod. **The lock thresholds are not yet read** — `RoomLock { threshold, have, missing }`
  exists and the doors are keyed off the ladder, so which of the three opens first has to be
  checked before the gate can be written. **Not done.**
- **An animation of rats rushing out.** This is the first *moving* creature in the warehouse;
  everything else is static. It needs a path out of the room, and per the standing constraint
  **boxes only — no cones**. Also unasked: do rats persist afterwards, or is the rush a one-time
  reveal?
- Requirement 5 says rats arrive **faster** as filth rises, so the rat is the visible end of the
  feedback loop and this gate interacts with it.
- DESIGN §4.8 already ties droppings to a **health** lever and rodents to pest control, and lists
  rodent fouling of guns as an open question. T67 put the droppings prop in; **the health half is
  still unbuilt** and rats are the natural carrier for it.

---

## Resolved — the user's rulings, 2026-12-22

**1. Extend the ladder.** *"Extend the ladder, we're going to rework it."* So a rung exists at
level 6 for the third palette, and the ladder is expected to change again later — build against
the rung's INDEX, not a hardcoded level number, so the next rework does not orphan the palettes.

**2. The bar keeps its trading behaviour; staging is a SECONDARY PATH.** *"The bar should work the
same in the trade interface, we're just adding a secondary path. It should not wipe from the
warehouse (unless the user is liquidated in the background)."* So:
- §4.1a's winning-close fill **stays**. Nothing replaces it.
- Staging **adds** fills to the same bar. One bar, two ways in.
- **The warehouse never wipes the bar.** The loss wipe survives on the trading side, and the only
  warehouse-adjacent wipe is a **background liquidation** — which is not a warehouse action at all,
  so the wipe belongs to the trading rule, untouched.
- This *resolves* the §4.1a contradiction rather than breaking it: the bar measures productivity,
  and both trading well and shipping count as productive.

**3. Pick an arbitrary "bad" scale.** *"Agreed it can't show unbounded. We'll need to pick an
arbitrary 'bad' scale even if the number extends past the top internally."* So the internal value
is unbounded and the **bar pegs** at a chosen threshold. The threshold is a display number and is
labelled as such; it is not a cap the simulation respects.

**4. Remove unstaging entirely.** *"Remove references to unstaging. The prompt to load into the
gaylord should just be 'stage for sale' and we can leave it at that."* Note what this settles: the
irreversibility is **not** warned about — the prompt simply stops offering the other direction.
`STAGE FOR SALE` promises a load, not a retrieval, and nothing advertises a key that is gone.

**5. Rats persist, and eating one is a trade.** *"Yes, they persist. Let's allow the user to
'F CONSUME RAT' to reduce them. This should increase delirium but reduce filth."* This is the
first item in the game where the player **deliberately spends delirium to buy cleanliness** — the
holster goes the other way (spends delirium for relief), so the two consumables are mirror images
and the direction has to be legible or one of them reads as a bug.

## Landed so far

**`2d36516` — the engine rules.** `PALETTE_CAPACITY = 10` and `PALETTE_RUNGS = [0, 3, 6]`, read as
rung INDICES against `levelOf(savings)` rather than as typed levels, so the third palette arrives on
its own when the reworked ladder has an index 6. `unstageGun` deleted with its prompt and its
`TargetKind` — a staged gun is simply not a target, which settles the irreversibility question by
not warning about it. Staging feeds the same bar via `STAGE_MULT_FILL = 0.2`. Filth is a density over
`FILTH_AREA_M2`, derived from the three room rects the engine already owns; `filthFrac()` is the one
reading the HUD and the ramp share. Rats arrive once a ladder room is open (derived from
`lockedRooms()`, not latched), persist, lay droppings on a cadence that shortens with filth, and are
removed by `consumeRat`, which costs `RAT_DELIRIUM_COST`.

**`b25ebbf` — the assets.** `references/blender-t68-builders.py` builds the palette, the gaylord and
the rat; the renderer draws furniture keyed by palette INDEX and rats keyed by id, both pruned
mesh-and-entry together.

### Two things the work turned up that were not in the ticket

**`dispatch` crashed on any unmatched command.** `apply()` is an exhaustive switch with **no
`default`**, so TypeScript proved every member returns a result and proved nothing at runtime: a
command matching no case fell off the end as `undefined`, and `dispatch` dereferenced it. Deleting
`unstageGun` walked straight into it. A stale command type now refuses in words instead of taking
the page down.

**The first filth threshold put a fresh run at MAXIMUM filth.** `FILTH_BAD_DENSITY` started at 0.09;
a fresh run holds 34 guns and 14 trash, and since guns now count that is 0.1006 over 477 m² — over
the peg before the player takes a step. Delirium would have opened maxed and T67's whole arc would
have run backwards. Set to **0.20**, derived from the measured opening (0.50) and the spotless floor
(0.00), which pegs at ~95 items.

**`test-rules` is 265/265 for the first time.** The long-parked stage-grid overflow — rows continuing
at z 19.5, 20.8, 22.1, 23.4, off the sale floor — is now structurally impossible, because only ten
guns can stage and ten guns occupy two rows. Requirement 2 fixed a bug the ticket did not know it
owned. Its "every gun stages" premise became "one palette, then refuse", which is a **stronger**
claim than the one it replaces.

`test-delirium`'s filth driver was rebuilt on the meter rather than an item count: it used to
recompute `trash.length / FILTH_MAX` locally, which is the drift this ticket exists to end — a test
keeping its own copy of the formula passes while the real meter says something else.

## Not done

1. **The rush-out animation (req. 6).** Rats exist, persist and are consumable, but they arrive
   silently — there is no animation of them pouring out of the newly opened room. This is the last
   unimplemented requirement.
2. **The ladder rework.** `PALETTE_RUNGS` names index 6 and today's ladder tops out at index 4, so
   the third palette is unreachable until the user reworks `progression.json`. The engine side is
   already written for it; only the content is missing.
3. **Nothing here is playtested.** `RAT_MAX`, `RAT_DROP_MS`, `RAT_DELIRIUM_COST` and
   `FILTH_BAD_DENSITY` are invented numbers, and the filth density being **one number for the whole
   building** means the player cannot fix one room and watch the bar move much. That is the user's
   wording, recorded as a choice — but it is the first thing to revisit if cleaning stops feeling
   like it does anything.
4. **Rats have no movement.** They stand where they spawn. The rush animation and any idle wandering
   are the same missing piece of work.
5. **Pee reads as plastic, and neither wet nor dry filth has particles.** The user's note, 2026-12-23,
   after playing the staging row: make the **pee less shiny, less thick, more transparent**, and
   **add particles to both the pee and the droppings**. Two separate complaints about the same
   props — the puddle's material is wrong (it looks like a resin decal rather than a wet patch) and
   neither filth kind has any mote/particle work, so both read as flat painted shapes at a distance.
   Note the precedent: the stink motes already exist for fouling (T48) and there is an open item to
   extract that builder so the puddle can carry motes too. That extraction is most of item 5's second
   half, and it should be done rather than written twice.
Blender was confirmed open and ready before work started.