# Ticket worklist — prototype → playtest

Goal: get the prototype far enough to generate real **playtest feedback** on the
two-jobs loop (trading ⇄ warehouse). Specs live in `DESIGN.md` / `ARCHITECTURE.md`;
tickets only say _what to build and how we'll know it's done_ — they don't re-decide design.

Current state: trading vertical slice is solid (market, bills, scheduler, save).
Warehouse = single 30×20 room, gun/holster pickup only. No pipeline, no map, no decay,
no deliveries, no door, no physics.

## Order & status

| #   | Ticket                                                                                       | Depends on | Status                |
| --- | -------------------------------------------------------------------------------------------- | ---------- | --------------------- |
| T01 | [Gray-box multi-room map](T01-graybox-map.md)                                                | —          | ✅ done               |
| T02 | [Trading desk 3D↔2D transition](T02-desk-transition.md)                                      | T01        | ✅ done               |
| T03 | [Gun pipeline vertical slice](T03-pipeline-slice.md) (sort→clean→photo→stage→settle)         | T01        | ✅ done               |
| T04 | [Fouling/rust decay + pause-while-handled](T04-decay.md)                                     | T03        | ✅ done               |
| T05 | [Deliveries, carryable packages, trash](T05-deliveries-trash.md)                             | T01        | ✅ done               |
| T06 | [Front door — "Outside Place" win route](T06-outside-place.md)                               | T01        | ✅ done               |
| T07 | [Cot placement + sleep stub](T07-cot-sleep-stub.md)                                          | T01        | ✅ done               |
| T08 | [Physics interactables (Rapier)](T08-physics.md)                                             | T01, T05   | ✅ done               |
| T09 | [Playtest pass + feedback capture](T09-playtest.md)                                          | T01–T07    | todo                  |
| T10 | [Trigger system (rules: when/if/then)](T10-trigger-system.md)                                | —          | in progress           |
| T12 | [Investable slots — the desk constraint](T12-investable-slots.md)                            | T10        | in progress           |
| T13 | [DOS terminal view (the baseline)](T13-dos-terminal-view.md)                                 | —          | built — baseline view |
| T11 | [Persistence rework (SaveBackend, hot/cold split, candles)](T11-persistence.md)              | —          | todo (Part B blocked) |
| T14 | [Savings ladder: slots unlock, three rooms start locked](T14-savings-ladder-locked-rooms.md) | T12, T13   | half built — slots ✅ |
| T15 | [Onboarding: the back rent](T15-onboarding-back-rent.md)                                     | T10, T13   | 🔜 next — half built  |
| T16 | [Warehouse pickup: the prompt must match the key](T16-warehouse-pickup-truth.md)             | —          | todo — half fixed     |
| T17 | [Main menu: one verb per slot, erase asks first](T17-menu-one-verb.md)                       | —          | todo                  |
| T18 | [The desk is a slot board](T18-desk-slot-board.md)                                           | T12, T14   | todo                  |
| T19 | [Mail: empty inbox + the uncle beat](T19-mail-nits.md)                                       | T15        | todo                  |

Rationale for the order: the map (T01) is the blocker for everything warehouse-side.
T02/T03 are the two things that make the warehouse _feel like a job_ rather than a
pickup sandbox. T06 is cheap and high-value for playtests (players find secret exits).
Physics (T08) is a settled direction but the riskiest/heaviest — deliberately late so
the loop is validated before dynamics land on top of it.

Several early suites (`smoke-t02`…`t07`) are **red against stale fixtures, not against the
product** — e.g. `smoke-t03` expects a loose gun at a spawn position that the crate-only start
removed. A red suite in the known-red pile stops being a signal, so the pickup fixtures are being
fixed in T16; the rest need the same triage (read the fixture against current `freshState` before
believing the failure).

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
  to outgrow the max slot count; five assets against six slots is barely a choice
