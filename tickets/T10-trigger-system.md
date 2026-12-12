# T10 — Trigger system (rules: `when` / `if` / `then`)

**Spec:** [docs/event-system.md](../docs/event-system.md)
**Status:** in progress · **Depends on:** — (independent of T09; can run before or after the playtest pass)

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

- [ ] `events.json` entries migrated to the rule shape; `bill` still works **identically** —
      headless test proves the fail ladder + kick waiver + grace period are unchanged.
- [ ] Old-format saves still load (migration test).
- [ ] A rule can be triggered by `command` and gated by `if` conditions, headlessly verified with
      the fake clock.
- [ ] **Cascade test:** a rule whose effect raises its own trigger hits the depth guard, logs a
      loud warning, and does **not** hang or explode state. (Non-negotiable — this is the bug
      class that already cost a debugging session.)
- [ ] An `email` effect with `onOpen` registers a generated once-only rule; opening the email fires
      it exactly once, and a reload doesn't re-fire it.
- [ ] A link-action in a desk email issues the right command; an unknown action name warns and
      renders as plain text (never a broken button).
- [ ] Bad content (unknown effect, missing `when`) fails at load with a named warning, not at
      runtime mid-save.
- [ ] **Account targeting:** a `grant` effect credits the named account and writes a ledger row that
      records it; a transfer row records both legs. Headless test asserts the account, not just the
      balance.
- [ ] **Onboarding arc end-to-end, headlessly:** fresh game → clock is paused → opening the uncle
      email alone does nothing → claiming grants to **brokerage** and sets `deskOpen` → the clock
      still doesn't run → buying the first slot starts it. Reloading a save mid-arc doesn't
      double-grant (the `once` path holds).
- [ ] Old saves still load with the new ledger fields defaulted.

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
