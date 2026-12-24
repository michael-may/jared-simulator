# T79 — Phantoms (delirium's confusing half)

**Status:** specced, NOT built.
**Asked for:** 2026-12-29, as "phantom rats/guns/holsters/boxes/etc", with the filth exclusion added
in the same turn.

> keep going on the other effects; phantom rats/guns/holsters/boxes/etc […] (and note, they should be
> excluded from filth)

---

## 1. What a phantom is

A **real-looking entity that is not real**, which **vanishes when the player tries to deal with it**.
DESIGN §4.8 already captures the shape: *"fake bugs/rodents/packages that vanish when the player
tries to deal with them. A distraction/confusion mechanic that adds chaos rather than punishing
directly."*

The payoff is not damage. It is that the player can no longer trust what they see, which is the same
job the room movement does from the other direction.

## 2. THE FILTH EXCLUSION — ruled 2026-12-29, asked for explicitly

⚠ **A phantom contributes NOTHING to `filthDensity`.**

`filthDensity` counts every trash item, every gun and every rat outside the outgoing zone. Phantoms
are the same three kinds of thing, so **they will be counted by default the moment they share a
collection with the real ones** — the exclusion is not a feature, it is the absence of a bug that
would otherwise ship.

The consequence if it is missed: a delirious player's warehouse gets *filthier* the more they are
delirious, which feeds the ramp, which makes more phantoms, which adds more filth. That is a runaway
loop wired through the one meter that is supposed to be the pressure release, and it would read as
"the room is filthy and I can't clean it".

Concretely, every consumer that counts objects must exclude phantoms:

| consumer | what it must not count |
|---|---|
| `filthDensity` | phantoms (ruled) |
| the settlement / auction | phantom guns must not sell |
| the log book (`logbookLines`) | a phantom must not be loggable, and must not be a decoy line |
| rat population / `syncRats` | phantom rats must not breed, wander into the real cadence, or count toward caps |
| `nearby()` ranking | phantoms DO rank here — see §3, this one is deliberate |

## 3. Phantoms must be able to HIJACK a doorway, and that is intended

T76 logged that `nearby()` ranks a package, then guns, then trash **above a door**, and that loose
clutter made a doorway prompt read `[E] PICK UP CRATE` at a locked door on about a third of runs.

A phantom that ranks above a door reproduces that exactly — and for a delirious player it is the
*point*. The player walks to a door, gets `[E] PICK UP`, presses it, and nothing is there.

⚠ But it must not be able to hijack the **front door**, for the same reason T78's front door is
structural rather than checked: the front door is the win route, and a phantom sitting on it sends the
player toward credits they did not choose.

## 4. Vanishing

The phantom is removed **on the interaction attempt**, not on contact and not on a timer:

- `E`/`F` on a phantom rat → it is gone, no rat killed, no delirium cost, no toast.
- Picking up a phantom gun → nothing is carried; the prop disappears.
- A phantom the player walks past simply stays until they try it, or until the effect ends.

⚠ **A phantom must never cost the player anything.** DESIGN §4.8 rules it: *"a phantom rat that costs
you money would stop being fun."* That includes the rat's delirium cost (`RAT_DELIRIUM_COST`) —
eating a phantom must not charge delirium, or the mechanic punishes the exact behaviour it exists to
test.

## 5. Escalation

Not yet ruled. The natural shape, matching what has landed for the other effects:

| tier | phantoms |
|---|---|
| 1 | the ding only (already built). No visual phantoms |
| 2 | rare, single, and of a kind the player is already dealing with (a rat) |
| 3 | more than one; guns and crates join |
| 4 | several at once, any kind |

⚠ **Flagged as TBD, not decided.** The tiers above are a proposal written to match the cadences that
already exist, not a ruling. Decide before implementing.

## 6. What this is NOT

- **Not a damage source.** No health, no money, no fouling.
- **Not a replacement for the CGA or the doors.** Those are sensory; phantoms are informational.
- **Not visible in the DOS view.** Phantoms are things in the building; the DOS desk has no building.

## 7. Open questions

1. Do phantoms **mimic** real entities exactly, or are they subtly wrong on inspection? "Exactly" is
   crueler and cheaper; "subtly wrong" is more readable but needs an art pass.
2. Does a phantom that vanishes leave anything? A stain, a sound, nothing at all.
3. Do phantoms persist across a **sleep**? They are hallucinations, so probably not — but that is
   unasked, and `sleepAtCot` zeroes delirium, which may already answer it by accident.