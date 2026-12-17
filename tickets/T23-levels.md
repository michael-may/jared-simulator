# T23 — Define the ladder as "levels": one personal-account progression track

**Status:** todo — first consumer shipped (short-sell gate, 2026-08-14) · **Depends on:** T14
(savings-ladder machinery) · **Found:** gating short selling behind progression, 2026-08-14

## What changes

One concept, two names — and the second name is the one the player ever sees:

1. **"Levels" replaces "upgrade ladder" as the app-facing word.** The ladder concept —
   progression unlocked by growing the personal account (savings) — already governs desk slots
   (T12/T14) and locked rooms (T14), and DESIGN.md §4.4.1 has two more ladders captured (trading
   automation, rodent control). "Upgrade ladder" is the engineer's word; "levels" is the word
   that survives in UI copy, help text and mail without a paragraph of explanation. This ticket
   settles the definition once, then the vocabulary follows.
2. **Short selling is gated behind a level** — built 2026-08-14, provisional numbers. The broker
   refuses to open or extend a short until savings reach `shortSellThreshold` (currently 0 —
   clearing the back rent). Closing is never gated. This is the first feature gate on the ladder
   that is neither a slot nor a room, and it is the template for the rest.

## What is already built (do not re-decide)

- `progression.json` → `shortSellThreshold: 0`, marked ⚠ provisional tuning.
- `GameEngine.shortSell` — a `{ threshold, have, missing, unlocked }` getter, **derived on read**
  like `roomLock`, so a save can't carry a stale lock and moving the number in content can't lock
  a player out of their own save.
- The gate sits in the `sell` command's short branch (`qty > held`), **before** the margin check.
  De-risking — selling a long, buying to cover a short — never reaches the branch, so it is never
  gated (the after-hours rule, DESIGN.md §4.1.1, from a different angle).
- Refusal speaks broker and names the rung: "you are still in rent; short selling unlocks once
  your savings are clear" — or, for a non-zero threshold, "short selling unlocks at $X in savings".
- Test: `test-rules.ts` §9, 14 checks — locked on a fresh run, de-risking allowed, the refusal is
  the gate and not the margin rule, unlocks on the rung through the real money path, closing works
  from both sides. The test reads the threshold from content, not hardcoded.

## What the ticket must decide (open — do NOT guess in code)

1. **Is the level list shared with slots and rooms, or parallel?** Slots unlock at `[-2000, 0]`
   and rooms at `[500, 1500, 3000]` (provisional). Are those "level 1–2" and "rooms at level X"?
   Or is the level track a third list of named rungs that gates _features_ (shorts, automation
   tiers) while slots and rooms stay their own ladders? The short gate currently reads its own
   threshold — it knows nothing of the other ladders, which is fine until the definition says
   otherwise.
2. **Names.** If rungs get names ("Level 1 — Solvent", …), where do the names live
   (`progression.json`? a new content file?) and which surfaces print them (finance readout, help,
   mail)?
3. **Readout.** Slots and rooms have visible readouts (`SLOT 2 AT $0.00`, locked doors). Does the
   next gated feature announce itself before it is refused, or does the player learn by hitting
   the refusal? The short gate currently has no readout — refusal-only.
4. **Automation tiers as levels.** §4.4.1's three tiers (thresholds → auto trade bot →
   professional broker) are the obvious next consumers. Do tier numbers become level numbers?
   That question belongs to the §4.4.1 design pass, but this ticket's vocabulary decision must
   not paint it into a corner.
5. **The rodent-control ladder (§4.2)** is a warehouse-side candidate for the same track — but it
   may be business-money gated rather than personal-account gated. A "level" must stay definable
   as _personal account_ even if some future track reads a different account.

## How we'll know it's done

- DESIGN.md §4.4.1 (or a new subsection) carries the settled definition of **levels**: what
  unlocks them (personal account, one-way), what they gate, their relationship to slots/rooms,
  and the naming rule.
- The Decisions Log has a row for the settled definition.
- Vocabulary pass: "upgrade ladder" is gone from player-facing copy (help text, mail, UI strings)
  in favour of "levels". Engineer-facing prose in DESIGN/ARCHITECTURE may keep the old phrase
  where it cites history.
- The short-sell gate keeps its `test-rules.ts` §9 green under whatever threshold/naming the
  definition lands on.