# Jared Simulator — Architecture

> Status: DRAFT PROPOSAL — design phase, no implementation yet.
> Companion to `DESIGN.md` (game design). Where the two disagree, DESIGN.md wins on game rules; this doc owns technical structure.

## 1. Guiding Constraints (from design)

- Real-time simulation: **one clock, everything ticks concurrently** (markets, rust, rodents, deliveries, cooldowns)
- **All state persists across gameplay modalities** — switching jobs never resets anything; both subsystems run while the player is elsewhere
- Mixed rendering: HTML/DOM for trading + complex UI, WebGL for the FPS warehouse
- Angular is the app wrapper: routing, screens, HUD, persistence, asset loading
- Engine core should be **framework-agnostic TypeScript** — testable headlessly, independent of Angular and Three.js

## 2. High-Level Structure

```
┌────────────────────────── Angular App ──────────────────────────┐
│  Screens/Routes:  Trading screen │ Warehouse HUD │ Menus/Settings │
│  Components subscribe to engine state via RxJS facades          │
│  Trading UI = pure DOM + charting lib                           │
│  Warehouse view  = <canvas> + Three.js renderer + DOM HUD       │
└───────────────▲──────────────────────────────▲──────────────────┘
                │ observables/snapshots        │ commands
┌───────────────┴──────────────────────────────┴──────────────────┐
│                     Engine Core (plain TS)                      │
│  GameClock │ EventBus │ GameState (accounts, subsystems)        │
│  TradingSim │ WarehouseSim │ SaveSystem                        │
│  — no Angular, no Three.js imports —                            │
└──────────────────────────────────────────────────────────────────┘
```

Proposed folders:

```
src/app/          Angular shell (routes, screens, HUD components)
src/engine/       Engine core (clock, bus, state, sims, save)
src/render/       Three.js warehouse renderer (owns the WebGL canvas)
```

## 3. Engine Core

### 3.1 GameClock
- Single `requestAnimationFrame`-driven loop at the app level (started once; runs regardless of active screen)
- Fixed simulation timestep (proposal: 10 Hz tick) + render loop decoupled for the FPS view
- All time-based mechanics (rust, rat spawns, delivery deadlines, market updates, cooldowns) register as **timers/schedules against the clock**, not raw `setTimeout` — so they can be serialized, paused, and simulated in tests
- **Confirmed: the game only functions while active** — no offline/away progress. Closing the tab freezes the world; reopening resumes from the save.
- **Confirmed: pause on focus loss** — when the window/tab loses focus, the clock pauses (no catch-up simulation on return). Rationale: protects the player from rust/rodent/market losses they can't act on. (Implementation note: pause the clock on `visibilitychange`/blur, resume on focus; a manual pause menu can reuse the same mechanism.)

### 3.2 EventBus
- Engine emits **domain events** (`TradeUpdated`, `PositionPnLChanged`, `GunRusted`, `RodentSpawned`, `ItemContaminated`, `DeliveryDue`, `HealthChanged`, `BalanceHitZero`, `GoalAchieved`…)
- Delivered to subscribers as an immutable event stream; Angular adapts it to RxJS `Observable`s
- Cross-subsystem reactions (e.g., trading balance ≤ 0 → kick to warehouse; disorder → rodent population growth) are expressed as **event handlers in the engine core**, not in UI components — the UI only ever *displays* consequences

### 3.3 GameState
- Single authoritative state object owned by the engine; views are read-only
- Proposal: state held in a small store with immutable updates + change notification (signals or RxJS `BehaviorSubject` at the Angular boundary)
- Top-level shape (proposal):

```
GameState {
  clock: { elapsedMs, day?, calendar? }        // calendar later
  accounts: {
    business: Money     // trading
    brokerage: Money    // gun broker
    personal: Money     // one-way cash-out (score)
  }
  player: { health, dirtiness?, unlocks… }
  trading: { positions[], marketPrices, realizedPnl, pendingOrders? }
  warehouse: {
    inventory: [Gun{ id, value, rustLevel, contamination, logged? }]
    rodentPopulation, dirtiness, deliveries[], shipmentSchedule
  }
  meta: { phase (trading | warehouse | …), goals, flags, unlocks }
}
```

### 3.4 Commands (the only write path)
- UI and renderer never mutate state; they issue **commands** (`BuyAsset`, `SellAsset`, `TransferFunds`, `CashOut`, `CleanItem`, `PhotographGun`, `ShipDelivery`, `CollectHolster`, `SwitchJob`…)
- Commands are validated in the engine (e.g., transfers require positive balances; sells require logged items or incur penalties) and either applied or rejected with a reason the UI can display
- This keeps rules in one place and makes the engine testable headlessly

### 3.5 SaveSystem
- **Confirmed: multiple save slots** (proposal: 3+, each with name/metadata: playtime, net worth, last-saved timestamp)
- **Confirmed: periodic autosave** — proposal: autosave the active slot every N seconds of *game* time (pauses with the clock) + on important events + on unload/blur
- Storage: **localStorage** (proposal), keyed per slot; versioned schema with migration path (the state shape will churn a lot early on)
- Since there is no offline progress, saves only need to capture world state — no elapsed-time reconciliation on load

## 4. Rendering Layers

### 4.1 Trading (HTML/DOM — no WebGL)
- Pure Angular components: portfolio tables, order entry, P&L, charts
- Charting library: proposal **TradingView lightweight-charts** (small, purpose-built, embeddable); Chart.js as fallback
- Real-time chart updates driven by `TradeUpdated`/`PriceTick` events, throttled to render sensibly

### 4.2 WebGL library evaluation: Three.js vs Babylon.js

**Requirements driving the choice:**
- Intentionally **simple graphics** for the warehouse (boxes, guns, rooms, rodents, holsters) — we should not pay for engine features we won't use
- First-person controller (pointer lock, WASD) with object interaction (pick up / move / clean / photograph)
- **Room to grow**: advanced lighting (shadows, PBR), post-effects (bloom, SSAO, DOF), later unlockable visual upgrades (lighting gear for the photo mechanic)
- Good Angular integration; must not fight the Angular shell or our RxJS facade
- Playable on modest hardware (DOM-heavy trading screen shares the page)

| Criterion | Three.js (vanilla) | Babylon.js |
|---|---|---|
| Footprint | ~150KB gz core, fully tree-shakeable ESM | ~1MB+ min; slimmer via slot system but fiddly |
| Fit for "simple graphics" | Excellent — assemble only what's needed | Batteries included whether wanted or not |
| Advanced lighting/effects headroom | Mature: PBR materials, shadow maps, `EffectComposer` (bloom, SSAO, DOF, motion blur via passes) | Excellent out of the box: DefaultRenderingPipeline (bloom, SSAO2, DOF, TAA, sharpening) with less setup |
| FPS controller | `PointerLockControls` example; hand-roll movement (trivial for this game) | Built-in `UniversalCamera`/collisions + gravity — more turnkey |
| Object interaction | `Raycaster` for picking; move/rotate is manual transforms | Built-in picking, drag behavior, collider helpers |
| Physics | None built-in — would add Rapier/Cannon **if** we ever need it (current design doesn't require rigid-body physics) | Built-in physics plugin (Havok now WASM) — big download for capability we likely won't use |
| TypeScript | Good typings; engine is JS | Written in TS; first-class typings, but its own Observable/event system partially overlaps our RxJS facade |
| Debugging | Good; editor-agnostic | **Scene Inspector** is a standout devtool for tuning lighting/scene graphs |
| Ecosystem/examples | Largest community; tons of FPS + postprocessing examples | Strong but smaller; more "engine docs" than community examples |
| Angular integration | Trivial — it's just a canvas + imperative API | Also fine, but heavier runtime and its own scene lifecycle conventions |

**Analysis:**
- The rendering bar is low *today*, but the stated headroom (shadows, PBR, post-effects, unlockable lighting) is well covered by **both**. The differentiators are footprint and overlap with the rest of the stack.
- Babylon's main wins (built-in physics, camera collisions, GUI, its own observables) mostly **duplicate what we've already assigned to Angular and the engine core** — we'd be importing a second framework to avoid writing ~a few hundred lines of controller/picking code.
- Three.js's main risk is hand-rolling a bit more (movement, picking glue), which is small, well-trodden code for a simple warehouse FPS.
- If the warehouse later grows into physics-heavy gameplay (destructibles, moving crates with real dynamics), that argument flips — and Three.js + Rapier still covers it without switching engines.

**Recommendation: Three.js (vanilla),** with post-processing via `EffectComposer` from day one (even if unused initially) so advanced lighting/effects are a config change, not a refactor. Keep the renderer isolated behind the `src/render/` facade so an eventual swap stays cheap.

**Decision: Three.js confirmed.** Start with vanilla Three.js; pivot (e.g., to Babylon, or Three.js + Rapier if physics-heavy needs emerge) only if we outgrow it. The `src/render/` isolation keeps the pivot cheap.

### 4.3 Warehouse (WebGL via Three.js)
- `src/render/` owns a Three.js scene: warehouse rooms, guns, rodents, holsters, first-person controller (pointer lock)
- Renderer subscribes to engine events/state for entity sync (spawn rodent → add mesh; contaminate gun → change material/overlay); issues commands for player actions (pick up, clean, photograph, collect holster)
- **Canvas lifecycle proposal:** create/destroy the WebGL context on warehouse enter/exit rather than keeping it alive across screens (avoids context-loss hazards and frees GPU for the DOM-heavy trading screen). Trade-off: scene re-init cost on switching — acceptable given switching will be occasional early on.
- Rendering is *presentation only* — authoritative positions/values live in engine state; renderer interpolates for smoothness
- Steadiness/sway (photo mechanic) and health/dirtiness effects are engine-computed; renderer just reflects them

### 4.4 Angular ↔ Engine bridge
- Thin facade services (`EngineService`, `TradingFacade`, `WarehouseFacade`) wrap engine events into signals for components
- One place converts engine events → notifications/toasts (later: smartphone notifications reuse this path)
- **Gotcha (hit in prototype):** engine state is mutated in place, so components must NOT read it through a `computed()` that returns the state object — the computed's `Object.is` equality check sees the same reference and never notifies consumers (UI silently freezes). Pattern used: components read state through a plain method that bumps on a `version` signal (`s() { this.engine.version(); return this.engine.state; }`). If we later move to immutable state updates, computed snapshots become safe.

## 5. Project & Tooling (proposals)

- Angular CLI (esbuild), standalone components, signals where convenient
- Engine core in the same project (not a monorepo lib) initially — split out only if/when reuse demands it
- Engine unit tests headlessly (fake clock injection makes time-based mechanics deterministic in tests)
- Proposed libs: **Three.js** (confirmed), **lightweight-charts**; nothing else until needed

## 6. Open Architectural Questions

- [ ] Timestep: fixed 10 Hz sim tick vs event-driven timers only? (proposed: hybrid — clock ticks, mechanics subscribe)
- [x] ~~Offline progress~~ — resolved: none; game only functions while active
- [x] ~~Tab backgrounding~~ — resolved: pause on focus loss (no catch-up)
- [ ] State store internals: NgSignals vs RxJS `BehaviorSubject` vs plain callbacks + facade — decide at spike time
- [ ] Warehouse multiplayer of state→scene sync: entity-ID keyed diffing (proposed) vs full-scene rebuild
- [x] ~~WebGL library~~ — resolved: Three.js (§4.2), pivot if outgrown
- [ ] Pointer-lock/desktop-only assumption for v1 (from DESIGN.md)
- [ ] Where do "manual check" gates live — UI-level (info hidden until checked) or engine-level (data not emitted until checked)? (proposed: engine-level flag, so the smartphone unlock is just flipping visibility rules)

## 7. Suggested Build Order (when we start coding)

1. Engine core skeleton: clock, event bus, state store, command dispatch + headless tests
2. Accounts + transfers + save system (slots + autosave)
3. Trading sim vertical slice: prices, buy/sell, realized/unrealized P&L, DOM screen with chart
4. Balance ≤ 0 → kick-to-warehouse flow (phase transitions)
5. Warehouse renderer spike: Three.js scene + FPS controller + canvas lifecycle
6. Warehouse sim slice: inventory, pipeline commands, rust timer
7. Rodents, dirtiness, health, game over
8. Holsters, deliveries, log book, unlocks (smartphone, photo gear, pest control)