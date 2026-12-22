# Ticket worklist — prototype → playtest

> **Manage them in a browser:** `node tickets-web.mjs` from the repo root →
> <http://127.0.0.1:7788>. It reads and writes these files directly — no database, because the
> markdown in git _is_ the record — so a status change, a checkbox tick or a dated note all land
> as an ordinary diff. Zero dependencies; binds localhost only. The **open** filter shows anything
> neither done nor closed (**10** of 26 today: T09, T10, T11, T15, T18, T20, T21, T22, T23, T25); where you are and
> which filter is set live in the URL hash (`#T10?f=open`), so a reload keeps you on the same ticket
> and a link can too.

> **Statuses are `todo` · `in progress` · `blocked` · `closed` · `✅ done`.** `closed` and `✅ done`
> are both _not outstanding_, which is why they share the **open** filter — but they are not the
> same claim, and the tracker keeps them apart: **done means the work happened; closed means it
> deliberately did not** (doesn't apply, or decided against). Every status line should _lead_ with
> one of those words: the filter reads free text, so a status that opens with prose — T13 read
> `built. This is now the baseline…` — counted as open work long after it was built.

Goal: get the prototype far enough to generate real **playtest feedback** on the
two-jobs loop (trading ⇄ warehouse). Specs live in `DESIGN.md` / `ARCHITECTURE.md`;
tickets only say _what to build and how we'll know it's done_ — they don't re-decide design.

**Current state (2026-12-14).** The trading vertical slice is solid: market sim, bills, scheduler,
persistence, and a rule system (`rules.json`) that the onboarding arc is now built out of. The
warehouse is **not** the pickup sandbox this paragraph used to describe — it is a multi-room building
with the sort→clean→photo→stage→settle pipeline, rust decay, daily deliveries, carryable crates and
trash, three savings-gated rooms with doors derived from the walls, Rapier physics, a cot, and the
"Outside Place" win route. That whole list is T01–T08, all done.

The presentation baseline is the **DOS terminal** (T13); the modern UI survives only as the future
smartphone unlock, reachable at `?modern=1`.

## Order & status

| #   | Ticket                                                                                       | Depends on | Status                                             |
| --- | -------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------- |
| T01 | [Gray-box multi-room map](T01-graybox-map.md)                                                | —          | ✅ done                                            |
| T02 | [Trading desk 3D↔2D transition](T02-desk-transition.md)                                      | T01        | ✅ done                                            |
| T03 | [Gun pipeline vertical slice](T03-pipeline-slice.md) (sort→clean→photo→stage→settle)         | T01        | ✅ done                                            |
| T04 | [Fouling/rust decay + pause-while-handled](T04-decay.md)                                     | T03        | ✅ done                                            |
| T05 | [Deliveries, carryable packages, trash](T05-deliveries-trash.md)                             | T01        | ✅ done                                            |
| T06 | [Front door — "Outside Place" win route](T06-outside-place.md)                               | T01        | ✅ done                                            |
| T07 | [Cot placement + sleep stub](T07-cot-sleep-stub.md)                                          | T01        | ✅ done                                            |
| T08 | [Physics interactables (Rapier)](T08-physics.md)                                             | T01, T05   | ✅ done                                            |
| T09 | [Playtest pass + feedback capture](T09-playtest.md)                                          | T01–T08    | todo — unblocked; script needs a refresh           |
| T10 | [Trigger system (rules: when/if/then)](T10-trigger-system.md)                                | —          | in progress — steps 1,2,5,6,7 ✅; `bill` port open |
| T12 | [Investable slots — the desk constraint](T12-investable-slots.md)                            | T10        | ✅ slots on savings (see T14)                      |
| T13 | [DOS terminal view (the baseline)](T13-dos-terminal-view.md)                                 | —          | ✅ built — baseline view                           |
| T11 | [Persistence rework (SaveBackend, hot/cold split, candles)](T11-persistence.md)              | —          | todo (Part B blocked on the axis spike)            |
| T14 | [Savings ladder: slots unlock, three rooms start locked](T14-savings-ladder-locked-rooms.md) | T12, T13   | ✅ done                                            |
| T15 | [Onboarding: the back rent](T15-onboarding-back-rent.md)                                     | T10, T13   | in progress — arc built; 5 items open (see ticket) |
| T16 | [Warehouse pickup: the prompt must match the key](T16-warehouse-pickup-truth.md)             | —          | ✅ done — reach question parked                    |
| T17 | [Main menu: one verb per slot, erase asks first](T17-menu-one-verb.md)                       | —          | ✅ done                                            |
| T18 | [The desk is a slot board](T18-desk-slot-board.md)                                           | T12, T14   | in progress — picker ✅; item 4 open (fork)        |
| T19 | [Mail: empty inbox + the uncle beat](T19-mail-nits.md)                                       | T15        | ✅ done                                            |
| T20 | [A transfer's ledger row carries no account](T20-transfer-ledger-rows.md)                    | —          | todo — narrowed; `account` is not dead, `to` is    |
| T21 | [Help does not cover the warehouse](T21-warehouse-help.md)                                   | T13        | todo — gap real, two claims corrected              |
| T22 | [Prototype housekeeping (bundles, scaffolding, dead content)](T22-prototype-housekeeping.md) | —          | todo                                               |
| T23 | [Levels: define the personal-account ladder](T23-levels.md)                                  | T14        | todo — short-sell gate shipped as first consumer  |
| T24 | [The DOS view never says the market is closed](T24-dos-market-close.md)                      | T13        | ✅ done — desk-only red, after-hours moved to T26  |
| T25 | [The chart's history is view-local: view swaps re-roll the past](T25-chart-history-is-view-local.md) | —          | todo — symptom measured, cause found              |
| T26 | [After-hours trading is gated on the ladder (buys only)](T26-after-hours-ladder.md)          | T23, T24   | ✅ done — provisional rung, window cost recorded   |
| T27 | [The DOS bottom three rows have no contract](T27-dos-chrome-rows.md)            | T13, T24   | ✅ done — display only, as scoped                 |
| T28 | ["First door open" has no event to hang on](T28-first-door-open.md)             | T14        | ✅ shipped — via the `doorOpened` trigger channel |
| T29 | [FN Five-seven MRD model](T29-fn-five-seven-mrd.md)                             | —          | ✅ done — not spawned; see T38                    |
| T30 | [Colt Python model](T30-colt-python.md)                                         | —          | ✅ done — not spawned; see T38                    |
| T31 | [CMMG Banshee (short) model](T31-cmmg-banshee-short.md)                         | —          | ✅ done — not spawned; see T38                    |
| T32 | [Mossberg 500 model](T32-mossberg-500.md)                                       | —          | ✅ done — not spawned; see T38                    |
| T33 | [BCM Recce 16 model](T33-bcm-recce-16.md)                                       | —          | ✅ done — not spawned; see T38                    |
| T34 | [Springfield Hellion model](T34-springfield-hellion.md)                         | —          | ✅ done — not spawned; see T38                    |
| T35 | [Mosin-Nagant model](T35-mosin-nagant.md)                                       | —          | ✅ done — not spawned; see T38                    |
| T36 | [FG 42 model](T36-fg42.md)                                                      | —          | ✅ done — not spawned; see T38                    |
| T37 | [Holster prop: replace the box](T37-holster-prop-model.md)                      | —          | ✅ done — wired + preloaded; not seen in-game yet |
| T38 | [Wiring the real gun models into the warehouse](T38-gun-catalog-wiring.md)      | T29–T36    | blocked — needs a content decision (3 options)   |
| T39 | [Debug turntable for the GLB assets](T39-debug-gun-viewer.md)                      | T29–T37    | ✅ done — found and fixed the Python grip (T30) |
| T40 | [Debug menu: "Level +1" replaces "Bill due now"](T40-level-up-debug-button.md)     | —          | ✅ done — credits savings; level IS savings     |
| T41 | [Second review pass on the guns + holster](T41-second-review-pass.md)              | T29–T37    | ✅ done — 5 faults; +2 floaters the check found |
| T42 | [FG 42 mag, four SMGs, three more pistols](T42-smgs-and-pistols.md)                | T29–T37, T39 | ✅ done — 7 new GLBs; render_check was cropping every pistol |
| T43 | [Fourth review pass: FG 42 mag, holster swoop](T43-fourth-review-pass.md)          | T42          | ✅ done — fg42 86 mm proud; holster's top edge swept |
| T44 | [FN P90 and FN PS90](T44-p90-ps90.md)                                              | —            | ✅ done — one builder, two barrel lengths; catalog now 18 |
| T45 | [FN Five-seven in FDE](T45-fde-five-seven.md)                                     | —            | ✅ done — first non-black polymer in the set |
| T46 | [Gun economy retool](T46-gun-economy-retool.md)                                         | —            | ✅ done — economy, filthy opening, real models, fouling visuals |
| T47 | [Fouling that reads as dirty](T47-fouling-reads-as-dirty.md)                             | —            | ✅ done — rust nodules, stink layer, SSAO compositing fix |
| T48 | [Stink motes: smaller squares, wider cull](T48-stink-mote-tuning.md)                     | T47          | ✅ done — motes 0.045 m, cull 10 m, and the cloud was rising 1.3 m off a Mosin |
| T49 | [Place a gun model into the world; the joint audit](T49-debug-place-a-gun.md)             | —            | 🔨 half — drop action built; the audit parser is still broken |
| T50 | [Warehouse HUD cleanup](T50-warehouse-hud-cleanup.md)                                  | —            | ✅ done — grey top bar, fixed thirds, CSS rule (not a Term row), blue bottom bar; compass and broker goal now off the DOS HUD |
| T51 | [CGA render mode](T51-cga-render-mode.md)                                             | — | ✅ done (first cut) — debug-panel toggle, nearest of the Term's 16; colour crushes, grain turns to noise |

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
- **Revise ALL modal copy before alpha.** (launch gate, not a design pass) Ten cards in
  `modals.json`, written at ten different moments and never read back as a set. Specifically:
  the margin story is now told **twice** (`desk-margin` on the LIQ bar's first appearance,
  `desk-liquidation` on the close-out) and the second is supposed to *refer back* rather than
  re-explain — check that it actually reads that way in play; `desk-unaffordable` used to
  promise "ANY KEY" and its prose still assumes the `,` key is reachable *through* the card
  when it is now reachable *after* it; every card's `prompt` is a promise about keys and must
  match what the views actually accept (ENTER/ESCAPE only). Also unresolved: whether the
  liquidation card should fire on the margin **call** as well as the liquidation, and whether
  `desk-seed` earns its place now the desk unlocks itself.
- Catalog growth for the slot constraint (DESIGN §4.8) — slots-with-choice needs the catalog
  to outgrow the max slot count. **It does not today: 5 assets against 5 slots**, so every
  rung of the ladder fills with no choice at all. DESIGN.md §4.4 has the worked answer (a
  `drift`/`trend` field on `InvestableDef` + retuning volatility down ~10×, validated by
  simulating 180 sessions) — it needs a yes/no, not a design pass.

## Baseline (2026-12-14)

Every ticket was re-read against the code on 2026-12-14 so this list can be trusted as a starting
point rather than a set of memories. **The suite is green** — `npx ng serve --port 4321`, then:

| suite             | result    |     | suite           | result                                 |
| ----------------- | --------- | --- | --------------- | -------------------------------------- |
| `smoke-t01`…`t08` | all green |     | `smoke-help`    | 29/29                                  |
| `smoke-t10`       | 22/22     |     | `smoke-ledger`  | ALL PASS                               |
| `smoke-t12`       | 39/39     |     | `smoke-menu`    | 33/33                                  |
| `smoke-t13`       | 134/134   |     | `smoke-pickup`  | 20/20                                  |
| `smoke-t14`       | 28/28     |     | `smoke-save`    | 25/25                                  |
| `smoke-doors`     | ALL PASS  |     | `smoke-speaker` | 14/14                                  |
| `test-rules`      | 134/134   |     | `npx ng build`  | clean (2 budget warnings — T22 item 1) |

**What the sweep changed.** Not the code — the paperwork. Six tickets were wrong about their own
state, in both directions:

- **T10** had all ten _Done when_ boxes unticked while the rule system was built, loaded and tested
  (`test-rules` §§1–5). Its README row was wrong the other way ("steps 5–8 open") — 5, 6 and 7 are
  the parts that landed, and step 3's `bill` port is the part that didn't.
- **T16** was claimed "✅ done" in the README against a ticket with four unticked boxes; the work
  was there, the ticks were not.
- **T20**'s headline claim ("no code ever sets `account`/`to`") is false — two writers set `account`.
  `to` genuinely has none. The defect is narrower than filed.
- **T21**'s supporting claims were false: the warehouse HUD prints no `F1` (so there is no false
  promise in pixels, only a gap) and `smoke-help` has no warehouse assertion at all.
- **T09** told the reader to open the debug menu with 🛠, which lives in the modern topbar; the
  baseline view has no topbar. It is double-`` ` ``.
- **T15**, **T18**, **T14**, **T17** and **T19** had no `**Status:**` line and rendered as `?` in
  the tracker.

**T11 is the one ticket whose claims all survived** — worth knowing, because it is also the one
nothing has touched.

**One genuine finding came out of it**, which neither a ticket nor the spec had: `bill`,
`priceShock` and `schedule` are in `KNOWN_EFFECTS` but `applyEffect` has no case for them, so
content using them **passes load validation and then does nothing**. A validator wider than the
dispatcher is the same drift as a help screen listing an unbound key. T10 records it, and the choice
it forces (implement the composite, or drop the three names and keep the calendar catalog) is a
decision rather than a fix.

## Waiting on a decision (no build work until answered)

Filed here rather than in tickets because each one blocks its own ticket:

| Question                                                                    | Blocks                      | Where it's written |
| --------------------------------------------------------------------------- | --------------------------- | ------------------ |
| Does listing an asset buy a share, and what if the player can't afford one? | T18 item 4                  | T18                |
| Catalog ordering once the catalog outgrows the slot count                   | T12                         | DESIGN §4.8        |
| The economic ladder (drift + volatility retune)                             | catalog growth, T11 Part B  | DESIGN §4.4        |
| T16's reach question — does the engine check distance, or trust its caller? | any client but the renderer | DESIGN §4.2        |
| Is the back-rent crossing a beat, or is a toast enough?                     | T15                         | T15                |
| How is the smartphone granted, and what does the ladder cost?               | the modern view's purpose   | DESIGN §4.3        |
| T47 — does "cleaning sheds nodules from the tail" _read_ as cleaning? | the cleaning payoff beat  | T47               |
