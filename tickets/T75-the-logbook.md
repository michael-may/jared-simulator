# T75 — The Log Book

**Status:** implemented, UNPLAYTESTED.
**Asked for:** 2026-12-27, as the last feature before the bug-fix/polish pass.

A secret interaction: an open red-bound ledger on a pedestal, hidden behind a stack of boxes of
holster stock. Moving a box uncovers it and reveals a step on the warehouse briefing. From then on
every gun should be **logged in, worked, and logged out** before it sells — and the ATF counts.

---

## 1. What was asked, and what it became

> a secret warehouse interaction called "The logbook" … on a pedestal designed as an open red-bound
> ledger book … hidden BEHIND a stack of boxes containing holsters (these boxes should not count
> toward the filth level, as holsters should not as well). once the user moves one of the boxes they
> should see the book and reveal the tutorial for it.
>
> the log book is a new step which should show up on the existing tutorial panel, only to be
> revealed after uncovered. this will require the user to take their currently held gun, log it in,
> clean/photo, then log it out before selling. we should keep track of all guns NOT properly logged
> in the session even before the mechanic is revealed.
>
> Delirium should play into this, giving the player multiple options to log instead of just one,
> jittering between correct and incorrect.
>
> At the end of each month, a penalty should be assessed for the percentage of incorrect or missing
> logs. This should apply as a garnishment. a percentage taken from each positive transaction until
> the total is repaid and should be listed in the finance tab as ATF FINES.

Every clause is implemented. The design decisions each clause forced are below; the ones a
playtest is most likely to overrule are marked ⚠.

---

## 2. The log states — three, not two

A gun carries `logged` and `loggedOut`:

| `logged` | `loggedOut` | meaning | assessment |
|---|---|---|---|
| false | false | never touched the book | **MISSING** |
| true | false | checked in, never checked out | **INCORRECT** |
| — | true | in and out | **PROPER** |

`logged` is *current* state (is it on the desk right now); `loggedOut` is the historical fact that
it was ever checked out. Keeping both is what makes "checked in and walked away with it" a
*different* failure from "never knew", which is the distinction the fine is priced on.

⚠ **The work between the two loggings is NOT enforced.** The brief says "log it in, clean/photo,
then log it out", and it would be easy to read that as requiring the clean/photo *between* the two
log events. It is not enforced: a gun logged in and out and never touched is PROPER. Reason — the
fine is a **paperwork** penalty (the ATF fines you for what the book does not say), and folding gun
*quality* into it would double-count the condition/photo shares that already decide the sale price.
Making it enforced is a one-line change at the assessment and is flagged here as the first thing to
try if the mechanic reads as too easy.

## 3. Tracking starts before the reveal — and so does the fine (§7a overruled this)

Asked explicitly: track non-compliance **from the start of the session**, before the book is ever
found. Implemented — `logged`/`loggedOut` are plain optional gun fields written by nothing until
the book exists, so every gun sold in the first hour is silently MISSING and the count is already
there when the player finds the pedestal.

⚠ **This section originally ruled the opposite, and §7a overruled it.** The fine *was* assessed only
from discovery onward, on the argument that a player who has never seen the book should not be fined
for a rule they were never told — "in a building they cannot reach", because Storage was itself a
gated room. That argument was really about the **lock**, not about ignorance: once Storage came off
the ladder there was no period the player was incapable of complying, so the window became the whole
session and the ATF charges `logComplianceAll()`.

What survives: **`book.found` still gates the assessment**, for legibility rather than fairness — a
fine the player has no way to act on reads as an arbitrary number. And both windows are still
computed, because the discovery figure is the only one that says whether the player is improving.
A test asserts both numbers on one fixture, because they are the kind of pair that gets "fixed"
into one.

## 4. Delirium: decoys that swap under you

At tier 0 the book offers **one** entry and it is always the right one.

From tier 1 the book offers `1 + tier` entries (so 2 / 3 / 4 / 5 across the four tiers). Exactly
one is correct. The rest are decoys drawn from the same name pool, and — the part that was asked
for — **which one is correct re-rolls on a timer**, so reading the page and *then* pressing is not
the same act as reading and pressing together.

The roll lives in the **engine** (`state.logbook.jitterMs`, re-rolled in `tick()`), not the view.
That is the load-bearing decision: if the renderer chose, a player could read `state` and know the
answer, and the jitter would be theatre. The view is handed the option list and a *highlight*, and
the highlight is allowed to disagree with what the player saw a frame ago.

**The engine re-checks at dispatch.** `logGun { entry }` validates the entry against the *current*
correct one, not the one that was on screen. That is deliberate and it is the mechanic: the page
lies, and committing is the only thing that counts.

## 5. The monthly assessment and the garnishment

### 5.1 When it happens — a schedule, not a boundary test (2026-12-27)

The first version derived the assessment from a `monthKey` comparison inside `tick()`, so it landed
on **whatever tick happened to cross the 1st** — any day of the month in practice, and on the 1st
even when the 1st was a Saturday. That is ruled out. The audit is now a real catalog event with the
**same shape as the rent**:

```jsonc
// events.json
{ "id": "atf-audit", "type": "atf",
  "schedule": { "cron": { "dayOfMonth": 1, "businessDay": true, "time": "09:00" } } }
```

- **`businessDay` is new cron grammar** (`CalendarScheduler.cronNext`). It **ROLLS** the anchored
  date forward to the next day the market is open; it is not a filter. Filtering would mean an
  event on the 1st silently never fires in any month whose 1st is a weekend — the schedule goes
  quiet and the player is fined for a month the game never assessed, which reads as a bug and is
  one. A filing deadline that falls on a Saturday does not get met on the Saturday.
- **Armed by the engine, not the catalog**, exactly as the rent is: `syncAtfGate()` disarms until
  `state.logbookAnchorMs` is set, then arms through `armAtfSchedule()` with a floor of
  `BILL_FIRST_GRACE_DAYS` — **a month of grace from the first time the player opens STORAGE**,
  because the book hides behind the holster boxes in Storage and a deadline set before the player
  was told there is a book is not a deadline.
- The anchor is a **latch**, not a derivation over `state.doors`: a door can be shut again, and
  re-arming on every open would restart the grace each time.

Measured live (Storage opened Mon 5 Jan 2026): first audit **Mon 2 Mar 2026**, 56 days out — 1 Mar
is a Sunday, rolled to Monday. The rent still lands on **Sun 1 Feb 2026**: the flag is opt-in and
`businessDay` is not defaulted on, so the landlord's collection date did not move.

⚠ Two things this changed about the old code, both of which were only correct *because* there was
no schedule:

- The `lastAssessed === 0` **baseline branch is gone.** It existed to stop the first tick charging
  for the month still in progress. It would now actively hurt: a baseline written at discovery makes
  the next scheduled fire in that same month look already-done, skipping the audit for a player who
  finds the book mid-month. `lastAssessed` survives only as a same-month double-fire guard.
- The baseline write in `pickupPackage` went with it, for the same reason.

### 5.2 What it costs

At each assessment the engine computes, over guns handled since discovery:

```
nonCompliance = (missing + incorrect) / handled
fine          = nonCompliance * ATF_FINE_PER_GUN * handled
```

⚠ `ATF_FINE_PER_GUN` and the garnishment rate are **invented and untested** — first guesses, in
the same class as `FILTH_MAX`. They are in `GameEngine.ts` beside the other tunables and marked.

The garnishment is **not a bill**. It is a claim on money *coming in*: `ATF_GARNISH_RATE` is taken
from every positive credit until `state.atf.owed` reaches zero. Implemented as one chokepoint —
`credit()` — rather than a hook at each of the five sites that pay money, because a garnishment
that lives at the call sites is a garnishment that is wrong at whichever site someone adds next.

`credit()` returns the NET, so every caller has to decide what it does with the withheld share;
the withheld money is not destroyed, it accumulates in `atf.paid` and is what the finance tab
reconciles against `atf.owed`.

## 6. ATF FINES in the finance tab

A new `TxKind`: `'atf'`. Rows are written for both halves — the assessment (negative, the claim)
and each garnishment (negative, the collection) — so the ledger reconciles without the view doing
arithmetic. ⚠ The tab is a DOS screen and the card is width-bound like every other one.

---

## 7a. RESOLVED 2026-12-27 — Storage is off the ladder

The fairness complaint was sharper than "don't fine someone before they found the book": **the
unfairness is a period the player was INCAPABLE of using the book.** Storage sat at savings $0 —
the rung you reach by clearing the $2,000 back rent — so every game-day spent unable to bank that
was a game-day the log book was physically unreachable, and the ATF fined for it anyway.

**Storage is no longer on the ladder.** A room absent from `roomThresholds` is ungoverned and stays
open (`roomLock` returns null) — the mechanism Office / Main Work Room / Loading Dock / Outgoing have
always used — so this is **one content key and no code**. DESIGN.md §4.2 had already called Storage
"the weakest of the three locks and may not need to be a lock at all", before the book existed.

What it cost, all deliberate:

1. **The $0 rung now opens a desk slot and no room.** The first time a slot and a room have come
   apart, which `progression.json`'s own comment said must not happen without deciding it. This is
   that decision. Photo (LEVEL 2) and Cleaning / Mod (LEVEL 3) still ride their slots.
2. **No level number moved.** $0 is still a rung via `slotThresholds`, `marginThreshold` and
   `afterHoursThreshold`, so the rung list is byte-identical and every "LEVEL n" in the copy is still
   correct. Asserted in `test-rules.ts`, because a shifted rung would make all of them wrong at once.
3. ⚠ **The T74 rat beat can now fire in the player's first minute.** Storage is first in
   `RAT_GATE_ROOMS` and is walkable from frame one, so the rats and the warehouse briefing arrive
   before the player owns a gun. Left alone deliberately — the gate is on *opening a door*, not on a
   rung — but it is a pacing question for a playtest.

Measured live at the opening balance (−$2,000): `lockedRooms()` = `[Photo Room, Cleaning / Mod]`,
`roomLock('Storage')` = null, all four holster boxes on the floor, and opening Storage arms the audit
for **Mon 2 Mar 2026** — 56 days out.

### The window: CHARGE FROM SESSION START (ruled 2026-12-27, user)

With the lock gone there is no period of incapability left, so the fine window is the whole session —
`logCompliance(book.foundAtMs)` → **`logComplianceAll()`**, which is what the brief asked for from the
start ("track all guns NOT properly logged from the session start"). One call, and a test holds the
two windows apart on the same fixture so nobody collapses them back into one function.

⚠ The `book.found` **gate stays**. It is not doing fairness work any more; it is doing *legibility*
work. Assessing a run where the player never learned a book exists produces a fine and no way to act
on it, which reads as the game punishing an arbitrary number. Gate on knowledge, charge on time.

⚠ `logCompliance(sinceMs)` is kept rather than deleted, because the discovery window is still the
only figure that answers "is this player improving since they learned about the book" — a
session-start fine alone cannot tell you that. What changed is which one becomes a letter.

---

## 7b. Two follow-ups on the same room (2026-12-27, user)

Both came out of the same screenshot: the red ledger was standing **above** the box stack, visible
from the doorway, so a room that was supposed to hide a tutorial prop was teasing one.

### The pile is two crates deep

One layer of holster stock does not hide a book on a 1.04 m pedestal. A crate's collider spans
`y 0.05 .. 0.71` and the book sits at **1.16**, so from the doorway the player looked straight over
four boxes at a red ledger. The pile is now six: the same 2×2 grid on the floor plus **two more on
top of the column nearest the book**, which tops out at 1.37 and clears the sightline.

⚠ **A stack that has to stand up on load is placed by its AUTHOR, not dropped on the floor.**
`spawnPackageBody` puts every package body at floor level and lets Rapier sort the rest, which is the
right sort for the delivery zone and the wrong one for a pile the player is meant to walk up to
already stacked. So `Package.y` exists and the renderer spawns the body at `(pkg.y ?? 0) + 0.05`;
the two upper crates carry `y: 0.715`. Absent means the floor, so no migration.

⚠ The offsets are unchanged in kind: every box is still on the room's **+x/+z side** of the pedestal,
so its north and west faces stay clear. That is still load-bearing — `nearby()` ranks a loose holster
above a package, and a box placed 0.36 m from `holster-0` made the reveal unreachable. Verified after
the change: `[F] LOG IN` is live at five separate spots on the west and north sides, and the doorway
sightline shows boxes and nothing else.

The log prompt is **not** offered empty-handed — that branch is inside `if (carried)` in `nearby()`,
because `[F] LOG GUN` needs a gun in hand. A reachability probe that walks the floor with empty hands
and reports "the pedestal is unreachable" is measuring the wrong thing.

### Storage keeps the rats and loses the briefing card

The card is keyed to **locked** rooms — arriving at a door you cannot open is the moment the tutorial
has something to say. Storage has no door to arrive at any more, so it came off
`warehouse-intro-on-first-door`, which is now a two-room array. It kept the rats: `RAT_GATE_ROOMS`
and the rule were never the same list, only coupled by sharing a `doorOpened` trigger.

⚠ **The coupling is the load-bearing part.** The reveal was armed at the door and drained in
`closeModal`. A door that raises nothing has nothing to dismiss, so **the pan would never fire** —
rats loose, camera still, no error anywhere. The drain is now a branch: card up → wait, no card →
now. Safe to write because `Rules.raise` is synchronous unless it is already draining, so the engine
can ask after the fact whether a card actually came up; the `debugRatReveal` guard already used that
shape.

⚠ **`test-rats.ts` §9 asserted the two lists were EQUAL, and that assertion was the only thing that
would have caught a THIRD room quietly losing its card.** It is now a strict-subset test with exactly
one deliberate gap, and the gap is named. Six assertions in `test-rats` and three in `test-rules`
encoded the old coupling; all nine moved with the ruling rather than being deleted.

---

## 7. Things this ticket did NOT settle (open)

1. **The book is in STORAGE**, in the north-west corner, because the cover story is *holster stock*
   and holsters already live in Storage (`makeHolsters`). ~~The cost is that Storage is a **gated**
   room, so the logbook is unreachable until savings clear that rung.~~ **RESOLVED 2026-12-27 by
   §7a — Storage is off the ladder, so the room is reachable from frame one.** What is left of this
   question is only the corner: whether the book should sit somewhere the player walks past anyway.
   If playtesting says the mechanic never gets seen, moving it is ONE constant (`LOGBOOK_POS`) — and
   see §7 item 5 for the second constant that has to move with it.
   ⚠ It is **hidden, not teased**, as of §7b: the pile is two crates deep on the doorway sightline.
2. Whether cleaning/photo **should** be required between the two loggings (§2).
3. Whether the garnishment should also take from **broker** credits or only gun sales. It takes
   from every credit — the honest reading of "each positive transaction" — which means a good
   trading month pays the ATF faster and the player feels it at the desk too.
4. Whether a **properly logged** gun should be worth anything. It currently is not: the book is a
   pure cost centre. A logging *bonus* is the obvious counterweight and is not designed.
5. **If the pedestal ever moves out of Storage**, `LOGBOOK_ANCHOR_ROOM` has to move with it, or the
   grace period counts from a door that has nothing to do with the book. Two constants, one fact —
   flagged in code at both.
6. ~~A player who never opens Storage is never audited.~~ **Largely mooted by §7a** — Storage is open
   from frame one, so "never opened Storage" now means "never walked into the room the book is in",
   which is a player choice rather than a lock. Still unruled: whether that choice should cost
   nothing.