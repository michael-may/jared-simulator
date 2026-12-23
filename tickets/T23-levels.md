# T23 — Define the ladder as "levels": one personal-account progression track

**Status:** in progress — numbering + the vocabulary pass landed 2026-12-16 (see below); rung
**names** (Q2), automation tiers as levels (Q4) and the rodent-control track (Q5) still open ·
**Depends on:** T14 (savings-ladder machinery) · **Found:** gating short selling behind
progression, 2026-08-14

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
   > **⚠ Superseded 2026-12-23 (user): the threshold is now `500` = LEVEL 2**, one rung above the
   > margin gate. The mechanic described here is unchanged and is still the right shape — only the
   > rung moved, which is the thing the separate key exists for. See DESIGN.md §4.1.

## What is already built (do not re-decide)

- `progression.json` → `shortSellThreshold: 0`, marked ⚠ provisional tuning.
  (**Now `500` / LEVEL 2 — see the correction above; the key and the mechanic are what this
  ticket built, and both survived the re-rung untouched.**)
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

## Shipped 2026-12-16 — numbering + the vocabulary pass

The user directive settled open question 1 and most of 3: **the level list is shared with slots and
rooms** (one track, one numbering), and **levels are 0-indexed** — a fresh run sits at level 0 (the
−$2,000 starting balance is rung 0), clearing the back rent is level 1.

- `src/engine/ladder.ts` is the single source: `ladderRungs()` merges `slotThresholds` +
  `roomThresholds`, sorted; `levelOf(savings)` floors at 0 (no level −1); `levelFor(threshold)`
  returns null for a number that is not a rung, and callers fall back to money copy — which is how
  the diverged `shortSellThreshold` / `afterHoursThreshold` keys stay safe.
- Copy scrubbed to levels: the slot readouts in both trading views ("Level 1 unlocks slot 2 at
  $0.00 saved"; DOS `LV 1 UNLOCKS SLOT 2` over `$2,000.00 TO GO` — two short lines, because the
  desk column is ~20 chars wide and the long form truncated), the warehouse door prompt and lock
  toast (`LOCKED — LEVEL 2 · $500.00 TO GO`), the broker refusals (`short selling unlocks at level
  1` — the old "you are still in rent" flavor branch went with the scrub), the help blurb, and the
  save-slot screen (`LV n` + net worth, margin debt subtracted).
- [ ] rung **names** (Q2 — numbers only today)
- [ ] automation tiers as levels (Q4)
- [ ] the rodent-control track (Q5)

  (These three were prose inside a "still open" sentence, so the ticket rendered with **zero**
  unchecked boxes and read as finished while its own status line said otherwise. Now tracked.) DESIGN.md §4.7 carries the naming rule; the Decisions Log row is
  2026-12-16.
- `test-rules.ts` §14 pins the numbering against the shipped `progression.json` plus the
  net-worth/margin-debt fix; §9's short-gate checks stayed green under the new copy.