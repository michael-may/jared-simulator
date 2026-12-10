# Ticket worklist — prototype → playtest

Goal: get the prototype far enough to generate real **playtest feedback** on the
two-jobs loop (trading ⇄ warehouse). Specs live in `DESIGN.md` / `ARCHITECTURE.md`;
tickets only say *what to build and how we'll know it's done* — they don't re-decide design.

Current state: trading vertical slice is solid (market, bills, scheduler, save).
Warehouse = single 30×20 room, gun/holster pickup only. No pipeline, no map, no decay,
no deliveries, no door, no physics.

## Order & status

| # | Ticket | Depends on | Status |
|---|--------|-----------|--------|
| T01 | [Gray-box multi-room map](T01-graybox-map.md) | — | ✅ done |
| T02 | [Trading desk 3D↔2D transition](T02-desk-transition.md) | T01 | ✅ done |
| T03 | [Gun pipeline vertical slice](T03-pipeline-slice.md) (sort→clean→photo→stage→settle) | T01 | ✅ done |
| T04 | [Fouling/rust decay + pause-while-handled](T04-decay.md) | T03 | ✅ done |
| T05 | [Deliveries, carryable packages, trash](T05-deliveries-trash.md) | T01 | ✅ done |
| T06 | [Front door — "Outside Place" win route](T06-outside-place.md) | T01 | ✅ done |
| T07 | [Cot placement + sleep stub](T07-cot-sleep-stub.md) | T01 | ✅ done |
| T08 | [Physics interactables (Rapier)](T08-physics.md) | T01, T05 | ✅ done |
| T09 | [Playtest pass + feedback capture](T09-playtest.md) | T01–T07 | todo |

Rationale for the order: the map (T01) is the blocker for everything warehouse-side.
T02/T03 are the two things that make the warehouse *feel like a job* rather than a
pickup sandbox. T06 is cheap and high-value for playtests (players find secret exits).
Physics (T08) is a settled direction but the riskiest/heaviest — deliberately late so
the loop is validated before dynamics land on top of it.

## Backlog (captured in specs, NOT ticketed yet — needs design pass first)

- Rodents/infestation mechanics (DESIGN §4.2) — spawn schedule, droppings hazard model
- Log book + ATF audit debt (DESIGN §4.8) — entirely undesigned
- Smartphone/flip-phone ladder (DESIGN §4.3) — costs/unlocks TBD
- Photo gear + rodent-control upgrade ladders (DESIGN §4.4.1)
- Sleep/delirium full mechanics (DESIGN §4.8) — T07 is only a stub probe
- Options trading (DESIGN §4.1.2) — needs design pass before build
- Trading UI workspace redesign (DESIGN §7.2e) — gated on tab telemetry