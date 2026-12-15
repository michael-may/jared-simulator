# Event System — triggers, conditions, effects

**Status:** confirmed design, **not yet implemented** (ticket [T10](../tickets/T10-trigger-system.md)).
**Supersedes:** the "gameplay event system" sketch in DESIGN.md §4.3 and the event-scheduling
parts of §4.3.2. Where this doc and DESIGN.md disagree, **this doc wins**. DESIGN.md keeps the
original rationale and the calendar/holiday infrastructure decisions, which stay there.

---

## 1. What this is

A **declarative rule system** for everything the game does _to_ the player: bills, news,
onboarding reveals, delivery deadlines, rat plagues, ATF audits, follow-up nag emails.

One shape, three parts:

```
when  [triggers]   →  what happened
if    [conditions] →  is it eligible right now
then  [effects]    →  what the game does about it
```

A rule is **content**, like investables and holidays: a JSON catalog loaded and validated at
startup, editable without touching engine code.

### Why not a scripting language

Considered and rejected. Recorded so we don't re-litigate it:

- **Commands are the only write path** (ARCHITECTURE.md §3.4). A script that mutates
  `GameState` directly bypasses validation, save repair, and notifications. To stay legal it
  needs an effect API handed to it — so the effect vocabulary gets written either way, and the
  script only replaces the composition layer.
- **Saves.** The current scheduler's biggest win is that per-event state is three plain
  serializable fields. A running script has locals and a program counter; persisting that means
  a custom VM checkpoint story.
- **Content-as-data is load-bearing elsewhere.** Packaging holidays as localizable data
  (DESIGN.md §4.3.2) only works because content is data. JSON is diffable, localizable, and
  assertable in headless tests.
- **Cost.** A safe script subset needs validation, error handling, a sandbox, and save
  serialization — more engine code than the declarative system at our content scale (dozens of
  beats, not thousands).

**Escape hatch:** the effect registry is an open _code_ extension point. If the declarative
ceiling actually bites during playtesting, script support gets added behind that registry — not
as a rewrite. Don't build it before it's needed.

---

## 2. Rule shape

```jsonc
{
  "id": "landlord-nag", // unique, stable across saves
  "when": [
    // one or more trigger specs (OR-ed)
    { "trigger": "emailOpened", "tag": "bill-due" },
  ],
  "if": [
    // all must pass (AND-ed); empty = always eligible
    { "cond": "flagNot", "flag": "kickedToWarehouse" },
    { "cond": "phase", "phase": "trading" },
  ],
  "then": [
    // applied in order; short-circuits on a rejected effect
    {
      "effect": "email",
      "from": "Landlord Larry",
      "tag": "bill-nag",
      "subject": "Re: Re: RENT",
      "body": "…",
      "delivery": "silent",
    },
  ],
  "once": true, // fires at most once per save; default false
}
```

`when` entries are **OR**-ed (any trigger fires the rule); `if` entries are **AND**-ed; `then`
applies in order.

---

## 3. Trigger sources (v1)

| Trigger       | Fires when                         | Notes                                                                                  |
| ------------- | ---------------------------------- | -------------------------------------------------------------------------------------- |
| `calendar`    | the scheduler says so              | Sugar: a top-level `schedule` block desugars into this. See §6.                        |
| `command`     | a specific command is issued       | `{ "trigger": "command", "command": "payBill" }`. Fires **after** the command applies. |
| `emailOpened` | an email is marked read            | Selects by `tag` or numeric `id`. See §5.                                              |
| `emailClosed` | the reader dismisses an email      | Same selectors. Fires on **every** close, so pair it with `once: true`. See §5.        |
| `flagSet`     | a flag transitions to true         | `{ "trigger": "flagSet", "flag": "kickedToWarehouse" }`. This is how sequences work.   |
| `raise`       | engine code or an effect raises it | Internal — not authored in the catalog. See §4.                                        |

**Calendar is not special.** It's just a trigger source that raises on a schedule. Rules are
pure consumers; nothing in the rule system knows about `CalendarScheduler`.

---

## 4. Dispatch semantics — and the cascade guard

`raise(trigger)` is an **engine API**, callable from engine code _and_ from effects. This is what
lets events chain: a rule's `then` may raise another trigger, which may fire another rule.

Chains are how we express consequences without a sequence language:

```
unpayable bill → raise {kickPlayer} → flagSet:kickedToWarehouse
                                     → reveal warehouse
                                     → waive bill + schedule grace period
```

### Bounded dispatch (required)

An unbounded `raise → effect → raise` loop is the same bug class that already cost us real
debugging time (jumping the in-game clock fired the whole missed bill schedule at once — six
figures of bills in under a second). So the dispatcher enforces:

- **Max chain depth** (proposal: 16) — a raise at max depth is refused.
- **Per-dispatch fire budget** (proposal: 64 rules) — exceeded = dispatch aborted.
- **Loud `console.warn` on either overflow**, naming the rule ids involved. Never a silent drop:
  a silently-swallowed chain is invisible in playtest and miserable to debug.
- Dispatch is **synchronous** and re-entrant-safe: rules raised during a dispatch are queued and
  drained, not recursed into, so a rule can't observe half-applied state from its own trigger.

Both numbers are prototype tuning values, not design decisions.

---

## 5. Conditions (v1)

Deliberately minimal — add predicates when a rule actually needs one.

| Cond                              | Payload                                |
| --------------------------------- | -------------------------------------- |
| `flag` / `flagNot`                | `flag: string`                         |
| `phase`                           | `phase: 'trading' \| 'warehouse' \| …` |
| `warehouseUnlocked`               | —                                      |
| `balanceAtLeast` / `balanceBelow` | `account`, `amount`                    |
| `holdsPosition`                   | `symbol`                               |

Conditions are **read-only** and never mutate state. A failing condition drops the rule silently
— that's normal, not an error (unlike §4's overflow).

---

## 6. Effects (v1 — placeholder vocabulary)

Confirmed as a **placeholder**: this list exists to prove the shape, and will grow.

| Effect       | What it does                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `email`      | posts an inbox message; optional `delivery: 'normal' \| 'silent'` (DESIGN.md §4.3.3) and optional `afterMs` to delay it |
| `tx`         | appends a finance-ledger row (and moves the balance it claims to settle)                                                |
| `setFlag`    | sets a progression flag (fires `flagSet` triggers)                                                                      |
| `unlock`     | progression unlock (warehouse, phone tiers, upgrades…)                                                                  |
| `toast`      | transient UI message                                                                                                    |
| `priceShock` | market/category/asset price modifier — the news system's payload                                                        |
| `schedule`   | registers a follow-up fire on the calendar (chains into the future)                                                     |
| `raise`      | raises a trigger now (§4)                                                                                               |

**`afterMs` is wall-clock time, and that is not an obvious call.** A delay in a simulation invites
you to count it in simulation time, and here that would be a silent no-op: `tick()` returns at the
closed-desk gate for the entire intro, so a game-time countdown would never reach zero and the
second letter would never arrive. Delayed mail therefore lives in a `pendingMail` queue drained by
a countdown that runs **above** the phase gates. Two consequences worth keeping:

- **The queue has to survive a reload.** It is part of the save, and on load everything queued is
  delivered immediately — a player who reloads mid-intro gets the letter rather than a chain that
  can never fire.
- **Clients with no game loop still have to be able to advance it.** The pump is a public engine
  method for exactly this reason; a headless test suite that never calls `tick()` would otherwise
  hang on a delay it cannot wait out.

### Composite behaviors

Some effects are **composites** implemented as engine functions that orchestrate the atomic
effects above. `bill` is one: it creates the pending ledger row, posts the notification, and
hooks the fail ladder / waiver logic. Composites live in the same `then[]` vocabulary — the
registry doesn't distinguish atomic from composite, only that resolution is by name.

**Migration from the current catalog:** `CalendarEventDef.type` becomes the first entry of
`then[]`. `{ "type": "bill", "effect": { "amount": 250 } }` → `{ "then": [{ "effect": "bill",
"amount": 250 }] }`. `canDelay` / `delayPenalty` / `maxOccurrences` become payload / `once`
fields respectively. `schedule` moves into `when` (or stays as sugar that desugars — §3).

### 6.1 Money effects need account targeting (gap found during onboarding)

The `tx` row above says "moves the balance it claims to settle" — but **the ledger has no account
fields**. `Transaction` is `{ id, kind, status, amount, label, atMs }`; nothing records _which_
account moved. That is fine while the only movements are a bill (always the same account) and
broker earnings, but it breaks the moment content needs to say "credit **brokerage** with the seed
money" — which is exactly what onboarding needs (see §10).

Two-account model in play (DESIGN.md §4.7): **brokerage** (trading), **business** (gun broker),
plus **savings** as the one-way cash-out destination. So a money effect must name its target.

**Required additions**

- `Transaction.account?: AccountName` — the account whose balance this row moved, for **single-leg**
  movements (a grant, a bill payment, broker earnings).
- `Transaction.to?: AccountName` — for **two-leg** movements (transfer, cash-out). Single-leg rows
  leave it unset; two-leg rows set both `from`-side semantics via `kind` and `to` as the target.
- Old saves default both fields (same repair pattern as `emails` / `transactions`).

**`tx` effect payload** becomes `{ account, amount, label }` with `amount` **signed** (positive =
money in, negative = money out), matching the existing ledger convention.

**New `TxKind`: `grant`.** Money arriving from outside the two working accounts — an inheritance,
a gift, a rebate. It is not `earnings` (which means the player did work) and not `transfer`
(between working accounts). The rich-uncle seed money is the first consumer, and it is the reason
this is needed now rather than later.

**Unresolved (flag, don't guess):** which account a **bill** debits today, and whether a bill can
name its own source account as content. Left as-is until observed; noted here so the field
addition doesn't silently bake in a wrong assumption.

---

## 7. Email link-actions, and the notification clients

Notifications are engine-owned records (`GameState.emails`); **clients** are presentation tiers
over them. Confirmed direction:

| Client         | Where                | Capabilities                                                                |
| -------------- | -------------------- | --------------------------------------------------------------------------- |
| **Desk**       | trading UI Email tab | full — renders link-actions                                                 |
| **Flip phone** | warehouse-side       | **limited / read-only** — notifications only, no interaction beyond reading |
| **Smartphone** | warehouse-side       | **full client** — email, bill pay, light trade alerts                       |

This matches the tier ladder already in DESIGN.md §4.3; the new part is that **link-action
rendering is gated by client**, so the same email record renders differently per tier.

### The actions (option "a")

Content-defined actions on **existing** UI, not new UI. A small fixed vocabulary embedded as a
token in the email body (not HTML):

```
body: "You're past due. [[action:payBill:bill-001|Pay now]] or [[action:deferBill:bill-001|defer — it'll get worse]]"
```

| Action      | Notes                                                        |
| ----------- | ------------------------------------------------------------ |
| `payBill`   | settles the pending bill (same command the Finance tab uses) |
| `deferBill` | defers with `delayPenalty` escalation                        |
| `goto`      | phase switch (e.g. `[[action:goto:warehouse                  | Go to the shop]]`) |

Scope boundary: these are shortcuts to **existing commands**, so they add no new write paths.
A link whose action the client doesn't support (flip phone) simply doesn't render.

### A link-action has three render states, not two

| State       | Meaning                                                  | Render                                  |
| ----------- | -------------------------------------------------------- | --------------------------------------- |
| **live**    | known action, and the command behind it would succeed    | the active style (yellow / accent chip) |
| **spent**   | known action, but the command would refuse right now     | disabled — grey, marked inert           |
| **unknown** | the action name isn't in the vocabulary (a content typo) | inert literal text, never a control     |

Spent is the state that was missing: the uncle's `claimSeed` link stayed bright yellow after the
money had been collected, inviting a click that could only earn a refusal.

**Spent is derived, never recorded.** The engine exposes `linkActionAvailable(name, payload)`, which
asks the same question the command would ask (`!flags.seedClaimed`, `canDeferBill()`, …). No
"this button was clicked" list is stored, because such a list can only ever drift from reality and
would need a save-schema field. Deriving it also makes the state _informative_: `deferBill` greys out
when a deferral isn't actually permitted, which a click history could not express.

Consequence for authoring: **an action that can be repeated must not be written as a one-time
offer.** The grey state is a claim about the command's preconditions, so if the precondition is
"once per run", the command must enforce it (and does).

**Explicitly out of scope:** content that _invents_ new UI. That's a content-driven UI layer and
a much bigger ask — flagged here so the boundary is written down, not silently assumed.

---

## 8. Save schema

Two additions, both small, taken now while saves are still cheap:

1. **`triggers[]`** — consumption bag for once-only rules:
   `{ id: string, fired: boolean }`. Rules without `once` need no entry.
2. **`EmailItem.tag?: string`** — a stable selector so catalog rules can reference an email that
   an effect created at runtime (numeric ids aren't knowable at authoring time).

`scheduled[]` (CalendarScheduler state) is **unchanged**.

### `onOpen` sugar

When an _effect_ creates an email, the author wants "and when this gets opened, do X" in one
place rather than cross-referencing tags across files. So the `email` effect accepts:

```jsonc
{
  "effect": "email",
  "from": "Landlord Larry",
  "tag": "bill-due",
  "subject": "RENT",
  "body": "…",
  "onOpen": [{ "effect": "payBill", "id": "bill-001" }],
}
```

The engine registers `onOpen` as a **generated rule** (`<effectId>.onOpen`) with
`when: [{trigger: 'emailOpened', tag}]` and `once: true`. Authored co-locally, stored in the
general registry — one mechanism, not a second system. This is what keeps notification
sub-triggers from becoming "too much": they're a trigger source plus syntax.

> **⚠ Not built — superseded by the plain trigger (2026-12-14).** `onOpen` does not exist in
> `RuleEffectSpec`, and `applyEffect` has no case for it. What shipped is the generated rule it
> described, written by hand in `rules.json`: a letter carries a `tag`, reading or closing it raises
> `emailOpened`/`emailClosed`, and a separate rule selects on the tag with `once: true`. That is the
> same mechanism one level out, and it composes with everything else a rule can do — an authored
> `onOpen` block could only ever dispatch effects, while the trigger form can raise, schedule, set a
> flag or gate on a condition. The generated-rule idea also needs an id namespace and a place to
> store rules that were never authored, for a saving of one cross-reference.
>
> What survives of the argument above is the real point: notification sub-triggers are a **trigger
> source plus syntax**, not a special case. `emailClosed{tag}` is what chains the onboarding letters
> today (Larry → Uncle Ray, T15), which is the use case this section was written for.

---

## 9. Sequences

No `sequence` concept. Chains are expressed with the three primitives already above:

`setFlag` → `flagSet` trigger → next rule → `schedule` for the delayed step.

Enough for onboarding reveals, tax season → audit → fine, and shipment deadlines. If a real
content need outruns that, revisit — don't build it speculatively.

---

## 10. First consumer: the onboarding arc

Onboarding is the first real content built on this system, and it is the reason to build the
plumbing _before_ the onboarding rather than hardcoding a tutorial. Shape (settled in DESIGN.md):

```
new game → empty inbox
         → +2 s wall clock            [email effect afterMs]
         → landlord letter arrives
         → player closes it           [emailClosed:tag=landlord-back-rent]
         → +2 s wall clock → uncle email in inbox (desk not yet open)
         → clicks [[action:claimSeed|Claim the seed money]]
         → grant $N to brokerage + setFlag seedClaimed   [link-action]
         → desk unlocks; clock still paused
         → player buys first investable slot (§4.8)
         → clock starts               [first-slot gate]
```

**Why this validates the spec rather than just using it:** the arc needs every load-bearing piece
at once — a tagged `email` effect, an `emailOpened` trigger, a link-action that is _also_ a money
movement with an account target (§6.1), a flag, and a condition gating the sim on it. If the rule
shape can't express onboarding without a special case, the shape is wrong and we want to learn that
here, in the prototype, not after the news catalog depends on it.

**The clock gate is a condition, not a rule.** Ticking stops while `deskOpen` is unset (or, once
slots land, while no slot is filled). It is enforced in `tick()`, next to the existing
`menu`/`gameover`/`credits` early-return — the scheduler and market sim must not advance. Making it
a _rule_ would mean a rule that fires to start a clock, which is a worse shape than a plain gate.

**Consequence for progression:** the first slot purchase is a money sink (DESIGN.md §4.8), so the
gate is "can you afford it," and the seed grant is what makes that affordable. Amount is tuning.

---

## 11. Open questions

- **Does a read-only client (flip phone) fire `emailOpened`?** Current lean: **yes** — any client
  that displays the message marks it read, so the trigger fires regardless of tier. If tier-gated
  reachability turns out to matter for content, add a `client` condition predicate then. Not
  settled.
- **Phone tier gating of link-actions** — settled in principle (flip = read-only), but tier costs
  and unlocks are part of the undesigned phone ladder (DESIGN.md §4.3, backlog).
- **Are actionable emails available before any phone exists?** The desk inbox exists from the
  start in the prototype, so link-actions are reachable at the desk regardless — but whether
  _content_ should assume that is a design-pass question.
- **Effect payload schemas** — v1 shapes are sketches; a real schema/validation pass is pending.
- **News catalog** (market/category/asset targets, ±, magnitude & duration as data) rides on
  `priceShock` + this framework. Its design questions are still open in DESIGN.md §4.3.
- **Which account a bill debits**, and whether bill content should name its own source account
  (§6.1). Not settled; the ledger field addition shouldn't bake in an assumption.
- **Seed grant amount** — the onboarding gift. Tuning, but it sets the early-game economy: a small
  grant makes the investable-slot price gate actually bind, a large one makes it decorative.

---

## 12. Build order

1. Rule registry + catalog loader with validation (fail loudly on bad content, like
   `loadCalendarEvents` does today).
2. Dispatcher with the bounded-depth/fire-budget guard (§4).
3. v1 effects; port `bill` onto it as a composite. **No behavior change** — this is a refactor
   with a headless test proving the bill ladder still works.
   **⚠ Not done, and now a decision rather than a step (2026-12-14).** `bill` is listed in
   `KNOWN_EFFECTS` but `applyEffect` has no case for it, so a rule saying `{ "effect": "bill" }`
   passes validation and does nothing but `console.warn`. Bills still run entirely on the calendar
   path (`SUPPORTED_EVENT_TYPES = {'bill'}`, `fireBill()`). Either implement the composite — which
   means giving a rule schedule, escalation, the fail ladder, the kick waiver and the grace period —
   or remove `bill`/`priceShock`/`schedule` from `KNOWN_EFFECTS` until they exist, and record that
   the calendar catalog stays. `priceShock` and `schedule` are in the same state, and step 8 (news)
   is blocked on `priceShock` meaning something.
4. **Account targeting** (§6.1): ledger fields, `grant` kind, signed `tx` payload.
5. Trigger sources: `command`, `flagSet`, `emailOpened`, `emailClosed` (+ `EmailItem.tag`).
6. Email link-action token parsing + desk rendering.
7. **Onboarding arc as content** (§10) — the acceptance test for everything above.
8. Only then: the news catalog.

Steps 1–5 are engine-only and headless-testable. Steps 6–7 are the first UI-visible pieces.

**Scope decision:** build the full plumbing, not a slice. Testing waits for it to land, but the
requirements and tickets are persisted first so nothing is lost if we stop midway.
