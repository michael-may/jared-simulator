# T15 — Onboarding: the back rent

**Status:** in progress — the arc is built and walked; five items open ·
**Depends on:** T10 (rules/email), T13 (DOS view) · **Spec:** DESIGN.md §4.9, §4.7, §4.5

> **Checked against the tree (2026-12-14).** Everything in "already landed" verifies: `STARTING_DEBT`,
> `syncBillGate()`, `billOnHold`/`debtOutstanding`, `MoneyPipe`, `pendingMail`/`closeEmail`/`emailClosed`,
> `pumpMail`, `seedClaimed`, `introFor` all exist, `seedInbox()` is the documented no-op, and no
> flavour mail (Broker Bob / MemeCorp PR / Mom) is anywhere in `assets/game/` — item 4 is genuinely
> still open. What did _not_ survive: the status line still said `ready to build`, which is a month of
> work out of date and contradicts `tickets/README.md` ("✅ arc built"). Both are corrected here.
> The pass/fail counts in _Done when_ are snapshots, not current — annotated rather than rewritten.
> Item 2 was wrong about _how_ the first room is reached, which matters; see below.

## The idea

The game stops opening with a grant and starts opening with a **debt**. Jared is $2,000 behind on
rent; the first act is banking that away. This makes Uncle Ray's $1,000 a **bailout** instead of
free money, and it deletes the seed/unlock collision in DESIGN.md §4.7 rather than patching it:
banking the seed leaves you at −$1,000, so nothing unlocks.

Already landed in this ticket's first pass:

- `STARTING_DEBT = 2_000` — savings initialises negative (`freshState`).
- **The rent schedule is disarmed while savings is negative** (`syncBillGate()`), armed on the
  crossing. The landlord's "grace" is mechanical, not just prose.
- `deferBill` refuses a held bill, and `canDeferBill()` reports false so the control greys out.
  (Before this, pressing D during grace charged the 3% fee for a deferral that never happened.)
- `billOnHold` / `debtOutstanding` engine accessors, so the UI can be honest instead of printing
  `billDueInMs() === Infinity` — which rendered as **"DUE IN InfinityD"**.
- Signed money everywhere: `-$2,000.00`, never `$-2,000.00`. New `MoneyPipe` + matching logic in
  both DOS `money()` helpers. Negative balances render red in the finance panel.
- Holsters pay nothing now (the $500 pickup is gone); the toast says so rather than pretending.
- **The landlord letter, as `rules.json` content** (`onboarding-landlord-letter`, tag
  `landlord-back-rent`), carrying the arrears, the grace, and that the locked rooms stay closed.
  `seedInbox()` is now a documented no-op — the engine no longer seeds any mail at all.
- **The sequence is staggered on the wall clock, keyed on reading and closing.** The inbox starts
  empty; `onboarding-landlord-letter` carries `afterMs: 2000`, and `onboarding-uncle-letter` fires
  on `emailClosed{tag: landlord-back-rent}` with its own `afterMs: 2000`. New `pendingMail` queue,
  `closeEmail` command, `emailClosed` trigger and a wall-clock `pumpMail(dt)` that runs **above**
  `tick()`'s phase gates — a game-time delay could never fire during the intro. `loadSlot`
  flushes the queue so a reload mid-intro can't soft-lock the chain.
- **The terminal shows one app until the seed is CLAIMED** (superseding the earlier "until the
  seed is offered"). New `seedClaimed` engine accessor; `appOpen()` gates F2/F3 and the menu bar,
  and **locked tabs are hidden rather than greyed** so the mouse hit-region disappears with the
  affordance. The modern client hides the same panes for the same reason. A blocked `F3` says
  `NOT YET. Claim the seed money in your mail.` Footer hints that advertise F2/F3 drop them while
  the apps are shut.
- **Tests:** `test-rules` §6 covers the back-rent gate headlessly for the first time (it previously
  had no coverage of it at all — only ad-hoc probes). `smoke-ledger`, `smoke-t10` and `smoke-t13`
  all had to be re-walked through the new sequence, and the gate assertions were A/B-proven.

## What's left

1. **The crossing beat.** Savings reaching zero is the game's first real win condition and a toast
   is thin for it. Decide whether it deserves more (an email from Larry, a state change).
2. **Threshold numbers** — shared with T14. The first room unlock must be reachable from
   **Loading Dock deliveries**, because holsters are no longer income (they used to be the
   cheap gun source and were themselves gated behind Storage).
   _Corrected 2026-12-14 — this said "deliveries alone", which was true before T14 and is not now._
   Room and slot thresholds read `accounts.savings`, and **nothing puts money into savings except
   `cashOut`**: the 18:00 auction settles into `accounts.business` (`GameEngine.ts:1324`), and
   `transfer` refuses any route touching savings. So the real chain is _deliver → stage → auction →
   business account → **CASH OUT** → savings → room unlock_, and a player who clears five figures at
   the auction and never opens FINANCE unlocks nothing at all. The cash-out step is discoverable
   (FINANCE is the money hub and offers savings as a destination), but whether that is _obvious_ is a
   playtest question, not a tuning one — if the first room feels unreachable, the suspect is the
   hidden transfer, not the number 500. Do not "fix" this by reading thresholds off `business`.
3. **The lost broke-kick route.** With rent held during the back rent, the unpayable-bill path that
   used to deliver the warehouse kick cannot fire, so the only route to the warehouse in the opening
   act is zeroing out on bad trades. **Deliberately left alone** (DESIGN.md §4.5) — judge it after a
   playtest, not by inventing a replacement now.
4. **Flavour mail** (Broker Bob, MemeCorp PR, Mom) was cut from the opening so it cannot compete
   with the letter the player has to read. Bring it back later as noise in a running world.
5. **A desk onboarding note.** The terminal shows one app until the seed is CLAIMED, and the desk
   is one of them — a first-time player arriving at `DESK` with an empty board has no note saying
   what a slot is. Deferred deliberately: `introFor` is keyed by **app**, so this would be a
   fourth app-scoped string rather than a new mechanism. Cheap when wanted.

## Done when

- [x] A new run boots into the inbox with the landlord letter at the top (and it is the **only** mail)
- [x] The letter states the back rent, the grace, and that locked rooms stay closed
- [x] Ray's letter arrives after it; claiming it does **not** unlock anything
- [x] Trading + finance tabs are hidden until the seed is offered — hidden, not greyed, hit-regions
      included; a blocked key press answers rather than going silent
- [x] No rent fires while savings is negative; the finance panel says `BACK RENT … OWED`
- [x] `deferBill` during grace is refused and the control is visibly unavailable
- [x] No readout anywhere renders `$-` or `Infinity`
- [x] `npx ng build` clean; `test-rules` 88/88, `smoke-ledger` ALL PASS, `smoke-t10` 17/17,
      `smoke-t13` 95/95, `smoke-doors` ALL PASS
      _(These are the counts on the day this box was ticked, kept as written. The suites have all grown
      since: `test-rules` **134**, `smoke-t13` **134**, `smoke-t12` **39**, `smoke-t10` **22**.
      Recorded because a reader who runs them and sees 134 has no way to know that is an improvement
      rather than a regression — T08's ticket had the same shape of stale number.)_
- [ ] Crossing zero arms the schedule and the game says so — the arming is done and tested; the
      **beat** is still just a toast (`GameEngine.ts:979`, inside `cashOut`, which is the only place
      the crossing can happen today — so the toast is not under-implemented, it is under-_staged_)
- [x] `smoke-t12` 32/32 _(39 today)_ — it carried the same "uncle letter at `newGame`" assumption and was
      re-walked through the hinge like the others

- [x] **The intro note names the player's situation, not the game's script.** It said `The letter
from your uncle` and `$1,000 in trading money` — a note about a sender the player may not
      have opened yet, and a figure that will have changed if they traded on it. Rewritten to
      `The back rent you owe / Where it lives / What it unlocks` and shown over FINANCE, the
      screen the money is actually managed from, instead of DESK. The engine never names the note
      (`introFor`); the component decides which screen carries it.
- [x] **A letter delivered by a rule must not be losable.** `email()` now writes, through the same
      `persist()` guard `dispatch()` uses (extracted so the two cannot drift; the guard is the
      state's phase, not a caller list). Mail is a handful of letters a run, so there is no rate to
      protect. ARCHITECTURE.md §3.5 records the general form: _anything that changes what the player
      would resume into reaches the file without waiting for the next command_ — commands were the
      first case, not the only one.
      _Evidence:_ `smoke-save.mjs` **25/25**, including `a delivered letter reaches the file
immediately` and the end-to-end `the rule-delivered letter is still there` after a real reload.
      **Two assertions changed meaning rather than being relaxed:** `a fresh file has the empty inbox`
      now reads the file _before_ pumping, and `and pumping does not rewrite it` was the opposite of
      the fix — it encoded the bug — so it is replaced by `a delivered letter reaches the file
immediately`. The on-purpose-failing check this ticket left behind passes as written.

- [x] **FINANCE is now the money hub.** It had been printing `TRANSFERS NOT IN TERMINAL VIEW YET`
      on the screen you go to in order to move money; transfers are in-view now (two routes +
      selection, an amount stepper, savings as a destination only). Covered by `smoke-t13`.

## Notes

- **Two different negatives — don't conflate them.** _Broke_ = business and brokerage empty → the
  warehouse kick (§4.5), an operational state. _In debt_ = savings negative → the back rent, a
  progression state. A player can be deeply in debt and operationally fine.
- The debt goes in **savings** because business/brokerage are the only accounts read by the
  broke-kick, the bill split, and the unpayable-bill check, and all three misbehave on a negative.
  Savings is read in four places and none care about sign. Don't move the debt.
- Delirium is **designed but unbuilt** (DESIGN.md §4.8, including the settled "delirium is the ONLY
  sleep currency" consolidation). Holster-as-delirium-relief is deferred until the happy path
  works; that's why they currently pay nothing.
- **`window.__engine` is the `_EngineService` wrapper, not the `GameEngine`.** It exposes `state`
  and `dispatch` only; engine getters like `seedDelivered`, `billOnHold` and `equity()` live on
  `window.__engine.engine`. Two smoke assertions failed on exactly this and looked like engine bugs.
- **The bill gate's `Infinity` is only safe because savings is monotonic.** `syncBillGate()` sets
  `nextFireMs = Infinity` whenever savings is negative, and re-arms only when `occurrences === 0`
  (so it never resurrects a stopped bill). Savings has exactly one writer — `cashOut`, always
  positive — so nothing can put the player back into debt, and there is no state where the rent
  schedule is _held_ rather than merely never-armed. The day a mechanic spends savings, that
  silently becomes **rent stops forever** instead of rent resuming later. If that day comes the gate
  needs a held-flag, not another `syncBillGate()` call. Written down because the invariant lives in a
  different file from the code that depends on it.
- **The DOS "desk" app is the trading desk**, not the warehouse desk — `drawDesk()` is the market
  chart and order entry. The warehouse is a separate view.
