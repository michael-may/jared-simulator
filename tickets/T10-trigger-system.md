# T10 — Trigger system (rules: `when` / `if` / `then`)

**Spec:** [docs/event-system.md](../docs/event-system.md)
**Status:** in progress — steps 1, 2, 4 (half), 5, 6, 7 landed and tested; step 3's `bill` port and
step 8 (news) open · **Depends on:** — (independent of T09; can run before or after the playtest pass)

> **Validated against the tree (2026-12-14).** Every _Done when_ box below was unticked, which made
> this ticket read as untouched substrate when in fact the rule system is built, loaded from
> `rules.json`, and covered by `test-rules.ts` §§1–5 (134 checks, all green). The boxes are now
> ticked or corrected against what is actually in the code, with the two that genuinely did **not**
> land left open and named. `tickets/README.md` had it backwards — "engine ✅, steps 5–8 open" —
> when 5, 6 and 7 are the parts that landed and 3 is the part that didn't.
>
> **One finding neither document had:** `bill`, `priceShock` and `schedule` are in
> `KNOWN_EFFECTS` (`Rules.ts:82`) but `applyEffect` has **no case for them** — they fall through to
> the `default` branch, which `console.warn`s at runtime. So content that uses them **passes load
> validation and then does nothing**. That is a third category the ticket never anticipated, between
> "unknown effect" (correctly rejected at load) and "implemented effect": it is a control the game
> advertises in its own vocabulary and refuses. `bill` is the live case, because the spec's step 3
> says to port it here. Either implement the three or drop them from `KNOWN_EFFECTS` — a validator
> that accepts an effect the dispatcher can't run is the same drift as a help screen listing an
> unbound key.

**Scope:** the **full** plumbing, not a slice. Playtesting waits for it to land; the requirements
below are persisted so nothing is lost if we pause midway.

## What

Replace the current `type` → handler dispatch with a general declarative **rule** system, and give
the engine a `raise(trigger)` API so events can chain into consequences.

Not a scripting language — see docs/event-system.md §1 for why that was rejected (commands are the
only write path; save serialization; content-as-data is load-bearing for localizable holidays).

## Build order (from the spec §11)

1. **Rule registry + catalog loader** with startup validation — fail loudly on bad content, same
   discipline as `loadCalendarEvents()` (missing id, duplicate id, unknown trigger/effect name).
2. **Dispatcher** with the cascade guard: max chain depth (16) + per-dispatch fire budget (64),
   queued-not-recursed draining, `console.warn` naming rule ids on overflow. **Never a silent
   drop** — we've been burned by an unbounded cascade before (the clock-jump bill storm).
3. **v1 effects**: `email`, `tx`, `setFlag`, `unlock`, `toast`, `priceShock`, `schedule`, `raise`.
   Port `bill` onto it as a **composite** behavior. This step is a pure refactor — **no behavior
   change**.
4. **Account targeting** (spec §6.1) — _new, found during onboarding planning._ The ledger has no
   account fields, so a money effect can't say where money goes.
   - `Transaction.account?: AccountName` (single-leg) and `Transaction.to?: AccountName` (two-leg).
   - New `TxKind: 'grant'` — money from outside the working accounts (the uncle gift). Not
     `earnings` (player did work), not `transfer` (between working accounts).
   - `tx` effect payload `{ account, amount, label }`, `amount` **signed** (in/out), matching the
     existing ledger convention.
   - `loadSlot` defaults both fields.
5. **Trigger sources**: `command`, `flagSet`, `emailOpened`. Adds `EmailItem.tag?: string` and the
   `triggers[]` save bag (`{ id, fired }`); `scheduled[]` stays untouched.
6. **Email link-actions**: parse `[[action:name:payload|label]]` tokens, render in the desk Email
   tab. `payBill` / `deferBill` / `goto` + the onboarding's `claimSeed`. Shortcuts to existing
   commands, no new write paths. Flip-phone read-only rendering is **out of scope** (phone ladder is
   a separate backlog item).
7. **Onboarding arc as content** (spec §10) — the acceptance test for steps 1–6. Uncle email →
   `emailOpened` → `claimSeed` link-action → grant to brokerage + `setFlag deskOpen` → desk
   unlocks → **clock stays paused until the first investable slot is bought**.
   - The clock gate is a **condition in `tick()`**, next to the existing `menu`/`gameover`/`credits`
     early-return — not a rule. The scheduler and market sim must not advance.
   - The seed grant amount is **tuning** and unresolved (see spec §11 open questions): a small grant
     makes the slot price gate bind, a large one makes it decorative.
8. News catalog — **not this ticket**; it rides on `priceShock` once 1–7 land.

## Save schema changes (take now, while saves are cheap)

- `GameState.triggers: { id: string, fired: boolean }[]`
- `EmailItem.tag?: string`
- `Transaction.account?: AccountName`, `Transaction.to?: AccountName`
- `loadSlot` must default all of the above (same repair pattern as `emails` / `transactions` today).

## Done when

- [ ] **NOT DONE — and it is the one real decision left in this ticket.** `events.json` is still in
      the calendar shape (`{ id, type: 'bill', schedule, effect, maxOccurrences, canDelay,
    delayPenalty }`) and bills still run on the calendar path: `SUPPORTED_EVENT_TYPES = {'bill'}`
      (`GameEngine.ts:209`) and `fireBill()` at `GameEngine.ts:353`. `rules.json` is a **second**
      catalog beside it, not a migration of it. Build step 3 ("port `bill` onto it as a composite
      behavior") therefore never happened, and the spec still asks for it
      ([docs/event-system.md](../docs/event-system.md) §6.2 and §12 step 3).
      **The fork:** bills stay a calendar event (they are the one behavior with a schedule, an
      escalation ladder, a kick waiver and a grace period — five rule-shaped concerns that the
      `bill` composite would have to reinvent) **or** they move and `events.json` goes away, leaving
      one content vocabulary. Do not leave it half: today a rule author can write
      `{ "effect": "bill" }`, the loader says yes, and nothing happens. Whatever is chosen, the
      `bill` entry in `KNOWN_EFFECTS` must start meaning something.
- [x] Old-format saves still load — `test-rules` §5 `legacy save repair` loads a version-3 state
      with none of the rule-era fields and asserts `flags`, `triggers` and `deskOpen` repair.
      (`loadSlot` at `GameEngine.ts:793` is the repair site; `SaveSystem.migrate()` handles the
      `personal`→`savings` rename on every read path.)
- [x] A rule can be triggered by `command` and gated by `if` conditions, headlessly verified with
      the fake clock — `test-rules` §3. Five trigger kinds are known (`command`, `flagSet`,
      `emailOpened`, `emailClosed`, `raise`) and seven conditions (`flag`, `flagNot`, `phase`,
      `warehouseUnlocked`, `balanceAtLeast`, `balanceBelow`, `holdsPosition`).
- [x] **Cascade test:** a rule whose effect raises its own trigger hits the depth guard, logs a
      loud warning, and does **not** hang or explode state. `test-rules` §2 — `MAX_CHAIN_DEPTH = 16`,
      `FIRE_BUDGET = 64`, queued-not-recursed draining (`Rules.ts:273`).
- [x] Reading a letter fires its rule exactly once and a reload does not re-fire it — **but not by
      the mechanism this box describes.** There is no `onOpen` on the email effect. What landed is
      the better shape: a letter carries a `tag`, reading or closing it raises
      `emailOpened`/`emailClosed` (`GameEngine.ts:1268`, `:1280`), and a rule selects on the tag with
      `once: true`. `emailOpened` fires on **first** read only, so re-opening a read message is
      silent. Corrected in the spec too — [docs/event-system.md](../docs/event-system.md) §7 sketched
      `onOpen` nested inside the effect, which is a special case the trigger already covers, and a
      spec that keeps a mechanism nobody built is an instruction to build it.
- [x] A link-action issues the right command and an unknown name renders as inert literal text —
      `test-rules` §4, plus the renderer: an unknown action prints `<raw> (unavailable)` and drops
      out of the highlight (`trading-dos.component.ts:1303`), so a typo is never a dead button. It
      answers on the status line rather than `console.warn`ing, which is the right channel for a
      player-facing typo.
- [x] Bad content fails at load with a named warning — `test-rules` §1 (`loadRules`,
      `Rules.ts:134`), same discipline as `loadCalendarEvents()`. **With the gap noted at the top of
      this ticket:** the validator's `KNOWN_EFFECTS` list is wider than the dispatcher's switch, so
      `bill`/`priceShock`/`schedule` slip through validation and do nothing at runtime.
- [~] **Half done.** The `grant` half is real: the `tx` effect writes `account`
  (`GameEngine.ts:706`) defaulting to `brokerage`, and the seed claim writes
  `'brokerage'` explicitly (`:1291`). `TxKind: 'grant'` exists (`types.ts:126`). **The transfer
  half is not** — both transfer writers still put the destination in the label string, so `to`
  has no writer anywhere in the codebase. That is [T20](T20-transfer-ledger-rows.md), which had
  this claim wrong in the other direction (see its correction).
- [x] The arc runs end to end headlessly (`test-rules` §3), with two superseded details worth
      recording rather than quietly dropping: - **The clock gate is `deskLive`, not "a slot was bought."** `tick()` returns until
      `state.deskOpen && (a slot is listed || a position is held)` (`GameEngine.ts:1436`). Slots
      are no longer bought — they unlock on savings (T14) and slot 1 exists from the outset — so
      the gate became _has the player put something on the desk_. The intent (onboarding time is
      unbounded and must not accrue rent or market time) is unchanged. - **The grant goes to `brokerage` via a rule-delivered claim, and `once: true` holds across a
      reload** — `loadSlot` restores `triggers[]`, and `flushMail()` drains `pendingMail` so a
      reload mid-intro cannot soft-lock the chain (`90a192f`, covered by `smoke-save` 25/25).
- [x] Old saves load with the ledger intact — `account`/`to` are optional on `Transaction`, so
      "defaulted" means absent, and `loadSlot` repairs the row **array** (`transactions:
    loaded.transactions ?? []`). Note what is _not_ covered: `test-rules` §5's legacy fixture has
      no transactions at all, so nothing asserts the two fields survive a round trip on rows that
      have them. T20's round-trip check is the assertion that would close that.

## Explicitly NOT in this ticket

- Any phone UI. The desk Email tab is the only client that renders link-actions here.
- Content that invents new UI (spec §7 boundary).
- The news catalog / random-shock replacement.
- `sequence` as a concept — chains use `setFlag` + `flagSet` + `schedule`.

## Notes / risks

- Step 3 is where regression risk lives (bill ladder + waiver). Do it behind a headless test
  before touching anything else.
- Step 6 is the first player-visible piece; steps 1–5 are engine-only and invisible.
- Step 4 (`grant`) has no current consumer, so it can't be regression-tested against existing
  behavior — its test is new, and it's the piece onboarding can't ship without.
- The onboarding arc deliberately exercises every load-bearing piece at once (tagged email, open
  trigger, money link-action, flag, sim gate). If it needs a special case to work, **the rule shape
  is wrong** — that's the signal we're buying, not a blocker to route around.
- `once: true` generalizes `maxOccurrences` — make sure the kick waiver's "waived bills don't
  count toward the cap" semantics survive the migration.
