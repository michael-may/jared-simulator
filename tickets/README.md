# Ticket worklist — prototype → playtest

> **Manage them in a browser:** `node tickets-web.mjs` from the repo root →
> <http://127.0.0.1:7788>. It reads and writes these files directly — no database, because the
> markdown in git _is_ the record — so a status change, a checkbox tick or a dated note all land
> as an ordinary diff. Zero dependencies; binds localhost only.

Goal: get the prototype far enough to generate real **playtest feedback** on the
two-jobs loop (trading ⇄ warehouse). Specs live in `DESIGN.md` / `ARCHITECTURE.md`;
tickets only say _what to build and how we'll know it's done_ — they don't re-decide design.

Current state: trading vertical slice is solid (market, bills, scheduler, save).
Warehouse = single 30×20 room, gun/holster pickup only. No pipeline, no map, no decay,
no deliveries, no door, no physics.

## Order & status

| #   | Ticket                                                                                       | Depends on | Status                                                     |
| --- | -------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------- |
| T01 | [Gray-box multi-room map](T01-graybox-map.md)                                                | —          | ✅ done                                                    |
| T02 | [Trading desk 3D↔2D transition](T02-desk-transition.md)                                      | T01        | ✅ done                                                    |
| T03 | [Gun pipeline vertical slice](T03-pipeline-slice.md) (sort→clean→photo→stage→settle)         | T01        | ✅ done                                                    |
| T04 | [Fouling/rust decay + pause-while-handled](T04-decay.md)                                     | T03        | ✅ done                                                    |
| T05 | [Deliveries, carryable packages, trash](T05-deliveries-trash.md)                             | T01        | ✅ done                                                    |
| T06 | [Front door — "Outside Place" win route](T06-outside-place.md)                               | T01        | ✅ done                                                    |
| T07 | [Cot placement + sleep stub](T07-cot-sleep-stub.md)                                          | T01        | ✅ done                                                    |
| T08 | [Physics interactables (Rapier)](T08-physics.md)                                             | T01, T05   | ✅ done                                                    |
| T09 | [Playtest pass + feedback capture](T09-playtest.md)                                          | T01–T07    | todo                                                       |
| T10 | [Trigger system (rules: when/if/then)](T10-trigger-system.md)                                | —          | in progress — engine ✅, steps 5–8 open                    |
| T12 | [Investable slots — the desk constraint](T12-investable-slots.md)                            | T10        | ✅ slots on savings (see T14)                              |
| T13 | [DOS terminal view (the baseline)](T13-dos-terminal-view.md)                                 | —          | ✅ built — baseline view                                   |
| T11 | [Persistence rework (SaveBackend, hot/cold split, candles)](T11-persistence.md)              | —          | todo (Part B blocked on the axis spike)                    |
| T14 | [Savings ladder: slots unlock, three rooms start locked](T14-savings-ladder-locked-rooms.md) | T12, T13   | ✅ done                                                    |
| T15 | [Onboarding: the back rent](T15-onboarding-back-rent.md)                                     | T10, T13   | ✅ arc built — crossing beat, flavour mail, desk note open |
| T16 | [Warehouse pickup: the prompt must match the key](T16-warehouse-pickup-truth.md)             | —          | ✅ done — reach question parked                            |
| T17 | [Main menu: one verb per slot, erase asks first](T17-menu-one-verb.md)                       | —          | ✅ done                                                    |
| T18 | [The desk is a slot board](T18-desk-slot-board.md)                                           | T12, T14   | ✅ done — item 4 open (affordability fork)                 |
| T19 | [Mail: empty inbox + the uncle beat](T19-mail-nits.md)                                       | T15        | ✅ done                                                    |
| T20 | [A transfer's ledger row carries no account](T20-transfer-ledger-rows.md)                    | —          | todo                                                       |
| T21 | [Help does not cover the warehouse](T21-warehouse-help.md)                                   | T13        | todo                                                       |
| T22 | [Prototype housekeeping (bundles, scaffolding, dead content)](T22-prototype-housekeeping.md) | —          | todo                                                       |

Rationale for the order: the map (T01) is the blocker for everything warehouse-side.
T02/T03 are the two things that make the warehouse _feel like a job_ rather than a
pickup sandbox. T06 is cheap and high-value for playtests (players find secret exits).
Physics (T08) is a settled direction but the riskiest/heaviest — deliberately late so
the loop is validated before dynamics land on top of it.

The early suite failures were **fixtures, not product** — `smoke-t03` expected a loose gun at a
spawn position the crate-only start removed. That pile is triaged: t01–t07 are all green as of
`f357b44`, and the durable fixes are in ARCHITECTURE.md §4.4 (derive fixtures off the product's
own constants; assert the preconditions a suite depends on). See T22 §4 for the remaining sweep.

T10 is engine-only and independent — it's the substrate for bills-as-content, news, and
onboarding reveals (spec: [docs/event-system.md](../docs/event-system.md)). It doesn't compete for
player attention, so it can land before or after T09; doing the engine steps first means the
playtest observes a system rather than a hardcoded onboarding script.

## Backlog (captured in specs, NOT ticketed yet — needs design pass first)

- Rodents/infestation mechanics (DESIGN §4.2) — spawn schedule, droppings hazard model
- Log book + ATF audit debt (DESIGN §4.8) — entirely undesigned
- Smartphone/flip-phone ladder (DESIGN §4.3) — costs/unlocks TBD
- Photo gear + rodent-control upgrade ladders (DESIGN §4.4.1)
- Sleep/delirium full mechanics (DESIGN §4.8) — T07 is only a stub probe
- Options trading (DESIGN §4.1.2) — needs design pass before build
- Trading UI workspace redesign (DESIGN §7.2e) — gated on tab telemetry
- Catalog growth for the slot constraint (DESIGN §4.8) — slots-with-choice needs the catalog
  to outgrow the max slot count. **It does not today: 5 assets against 5 slots**, so every
  rung of the ladder fills with no choice at all. DESIGN.md §4.4 has the worked answer (a
  `drift`/`trend` field on `InvestableDef` + retuning volatility down ~10×, validated by
  simulating 180 sessions) — it needs a yes/no, not a design pass.

## Waiting on a decision (no build work until answered)

Filed here rather than in tickets because each one blocks its own ticket:

| Question                                                                    | Blocks                     | Where it's written |
| --------------------------------------------------------------------------- | -------------------------- | ------------------ |
| Does listing an asset buy a share, and what if the player can't afford one? | T18 item 4                 | T18                |
| Catalog ordering once the catalog outgrows the slot count                   | T12                        | DESIGN §4.8        |
| The economic ladder (drift + volatility retune)                             | catalog growth, T11 Part B | DESIGN §4.4        |
| T16's reach question                                                        | T16 close-out              | DESIGN §4.2        |
| Is the back-rent crossing a beat, or is a toast enough?                     | T15                        | T15                |
| How is the smartphone granted, and what does the ladder cost?               | the modern view's purpose  | DESIGN §4.3        |
