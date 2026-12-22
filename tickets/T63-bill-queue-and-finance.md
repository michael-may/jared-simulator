# T63 — The bill queue, and FINANCE as the place you manage it

**Status:** ✅ done (raised and closed 2026-12-22) · **Area:** engine (bills), DOS finance screen

Two things at once: the DOS finance screen becomes two columns, and getting there needs the bill
system to become a **queue** — because the screen the user asked for does not exist in the data.

## Why this is not just a layout change

Three measurements, taken before any of this was proposed:

1. **There is one bill.** `events.json` holds a single `monthly-bill`, and
   `BILL_EVENT = EVENTS.find(e => e.type === 'bill')` resolves to it. `s.billAmount` is a
   **scalar on state**, not a per-bill record.
2. **Deferring reorders nothing.** `deferBill` pushes that one bill's `nextFireMs` out by an
   interval and grows `billAmount` by a flat 3% *in place*. "Ordered nearest → farthest, and
   deferring drops it down the pile" described a queue that was not there.
3. **The bill already autopays.** `fireBill()` takes the money at due time — brokerage first,
   overflow from business. So "configure autopay" had no off-state to turn on.

And the reason the layout was worth doing regardless: `room = 20 - top`, so the settled ledger
gets **8 rows before the warehouse unlocks and 4 after** — the progression reward halves the
player's transaction history without saying so.

## Settled

### 1. Bills become a queue — **A**, chosen over "one bill, labelled DUE"

`billAmount` (scalar) → `state.bills: Bill[]`. Each interval **spawns** a bill rather than
renewing one, so a backlog can exist and compound. This is the only version where the ordering,
the pay-which-one decision, and the "pile" are all real.

**Architecture note — the queue does NOT go in `CalendarScheduler`.** Its `ScheduledEventState`
is one entry per event *definition* with a single `nextFireMs`, and `update()` walks
`scheduled` by id. Making it multi-instance would mean reworking the catch-up guard,
`maxOccurrences` and `defer` for every event type in the game to serve one mechanic.

Instead: **the scheduler keeps its job** — it fires on the interval and the handler *spawns* a
`Bill` onto `state.bills` — and the queue is new engine state with its own due-date sweep. The
scheduler stays dumb and shared; the bills get their own rules.

### 2. Autopay takes it on the due date

For bills that support it. A bill definition carries the flag; the sweep collects at due time
the same way `fireBill` does today (brokerage first, overflow from business).

**The first landlord bill is the scripted special case: no autopay.** It is the moment the
player learns that rent exists and that it costs money — autopaying the very first one would
hide the mechanic inside the one bill designed to teach it. From the second onward it is
automatic, and the player can switch it off.

### 3. A deferral is not a missed payment

The distinction the user asked for, and the reason the queue earns its screen:

| | **Deferred** | **Missed** |
|---|---|---|
| who | the player, **before** due | the due date passes unpaid |
| cost | **escalating** — the fee grows with how many times *this* bill has been pushed | **heavier, flat** |
| due date | pushed out one interval | rescheduled one interval |
| reads as | a planned push you chose | a failure you didn't |

Prototype numbers, tuning-only until the design pass says otherwise:

- deferral fee: **3% base, +3% per prior deferral of the same bill** (3 → 6 → 9 …), replacing
  today's flat `delayPenalty`.
- missed penalty: **20%**, against a deferral that starts at 3%. The gap is the whole point —
  forgetting rent must cost more than planning to pay it late.

Both grow the bill's own amount; neither touches the amount the *next* bill spawns at, which
keeps the existing ×1.05 escalation per bill paid.

### 4. The screen

Two columns in the existing 80×21 box, DOS view only.

```
┌─ FINANCE ─────────────────────────────────────┬──────────────────────────────────────┐
│ BROKERAGE                        $2,500.00    │  DUE                  [A] AUTOPAY ON │
│ BUSINESS                          $0.00       │                                       │
│ SAVINGS                       -$2,000.00      │  ▸ RENT & UTILITIES   $250.00   2D 4H│
│ EQUITY                         $2,500.00      │    RENT (deferred)    $288.75   9D   │
│                                              │    RENT               $250.00  21D   │
│  TRANSFERS                                   │                                       │
│   ▸ BUSINESS → BROKERAGE                    │  [ENTER] PAY    [D] DEFER            │
│     AVAILABLE $2,500.00                     │                                       │
│     AMOUNT   $500.00                        │  SETTLED                            │
│                                             │  12/21 09:40  Auction set   +$1,900 │
│  BACK RENT $2,000 OWED — bank it to pay     │  12/20 16:02  Rent paid       -$250 │
└─────────────────────────────────────────────┴──────────────────────────────────────┘
```

- **Left — everything actionable.** The bill queue (sorted nearest-due first), PAY, DEFER, the
  autopay toggle, and the transfers that fund it. One space to manage.
- **Right — the settled ledger,** read-only, **scrollable**. `UP/DN` when it has focus and a
  `…N more` row when it does not; today's `for (i < room)` silently drops everything past the
  room, and a pane called "settled" that hides history is the same lie in a nicer frame.
- Row format has to compress: `txTime` renders `Dec 21, 9:40 AM` (15 chars) and real labels run
  to 27 (`Auction settlement — 3 guns`). At ~38 columns the date shortens to `12/21 09:40` and
  labels truncate to ~18 with `…`.

## Open — RESOLVED before the sweep shipped

**What ends the run.** Today an unpayable bill *is* the fail state: first collapse waives the
bill and kicks the player to the warehouse, any later one is game over (§4.5). But a **miss
that carries a penalty** implies misses are survivable — otherwise the penalty never lands.

Proposed, to preserve §4.5 unchanged:

- **A miss with the money available** = penalty only. You forgot, or autopay is off. The bill
  reschedules, the fee lands, the landlord writes again.
- **A miss with liquid below the bill** = the existing fail state, verbatim: waiver + warehouse
  kick the first time, game over after. *"Unpayable is death"* stays true.

That keeps a miss a *cost* and keeps bankruptcy the *end*, and it means the queue's death
spiral is visible — each miss makes the next one harder — without inventing a new loss
condition. **Not settled; flagged rather than assumed.**

## Also open — RESOLVED

- **Modern view.** Out of scope by decision — DOS only. The modern view already splits
  Pending/Transactions but **stacks vertically**, so it will diverge. Treated as *frozen, not
  deleted*: it may come back as a limited phone interface, and that may be cut instead. Not
  speced until it is.
- **Autopay as a per-bill or global setting.** Per-definition in content is the cheaper start;
  a global player toggle is the one that reads as "configure".
- **Does deferring have a limit?** Escalating fees eventually answer this on their own, but a
  hard cap may still be wanted.
- **Migration.** An old save carries `billAmount` and one pending `bill` transaction. Per the
  standing rule the default for an old save is the **lenient** one: seed `state.bills` from the
  existing scalar rather than dropping the debt.

## Verification plan

Headless invariants, not worked examples (per `test-positions.ts`):

- a spawn adds a bill and never removes one; the queue never reorders itself except by due date.
- a deferral grows **that** bill by the escalating fee and pushes **its** due date; it leaves
  every other bill and the next spawn amount alone.
- a miss applies the heavier penalty and reschedules; it is not the same code path as a deferral.
- autopay collects at due and only at due; a bill with autopay off is never auto-collected.
- PAY draws brokerage first then business, and the money leaves exactly once.
- equity is conserved by a payment (the §4.5 fail-state money still balances).
---

## Closure — why this is done

Shipped in two commits: `be52adc` (engine) and `68d9a54` (screen), specced in DESIGN.md
**§4.5a** with two Decisions Log rows.

**Every question above was answered by building it, not by deciding it in the abstract:**

- **What ends the run** — proposed split taken verbatim: a miss with the money is a **cost**
  (flat 20%, rescheduled, still owed), an **unpayable** bill runs the §4.5 collapse unchanged.
  The penalty only means anything if missing is survivable, and the collapse only stays honest
  if it is still the end.
- **Autopay, per-bill or global** — **per-bill**, and the first bill of a run is forced off **in
  code rather than in content**. A global toggle reads as "configure" but hides the one bill
  whose whole job is to be paid by hand once.
- **Does deferring have a limit** — yes, `maxDeferrals`, on top of the escalating fee. The
  escalation answers "how expensive", the cap answers "how long".
- **Migration** — lenient, per the standing rule: `bills` absent seeds one bill from the
  `billAmount` scalar. A save that had already cleared the back rent migrates to **no** bill,
  because the landlord gate disarms the schedule for exactly that state.

**Two things the ticket did not predict, both found by the probes:**

- The shared amount field defaulted to **$100**, so selecting a $250 bill and pressing PAY paid
  $100 and quietly left the rest owed. The field is shared with transfers, and a transfer-sized
  default on a bill is the common case being wrong. `0` now means **FULL**; a partial payment is
  something you dial into.
- The screen carried **two** control lists — the panel's own key row and the bottom bar — and
  they had already drifted, the bar still advertising `D DEFER BILL / UP/DN ROUTE / ENTER SEND`.
  The panel copy is deleted; the bottom bar is the one list.

**Verification.** `prototype/test-bills.ts` — 48 invariants. `/tmp/finqueue.mjs` — 28 driven
through the real keys, including the PGUP/PGDN paging, which is advertised on the control list
and would otherwise be a dead key. `test-positions.ts` 42/42 and `test-partial.ts` 27/27 still
green.

**Left open deliberately:** the modern view (frozen, not deleted — not speced until decided),
and whether a **missed** bill should also raise the liquidation card.
