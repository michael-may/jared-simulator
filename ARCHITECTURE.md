# Jared Simulator — Architecture

> Status: **LOCKED** (2026-12-09) — frozen pending playtest data from the prototype.
> Changes require playtest findings or an explicit un-lock decision. Prototype-phase
> tooling notes (§5) may still be updated as discoveries happen — the _decisions_ are what's frozen.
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
│  One contiguous 3D "map" (DESIGN.md §4.2): warehouse rooms +    │
│  office/computer room; trading UI opens *at the computer*       │
│  Screens/Routes:  Map/FPS view │ Trading overlay │ Menus        │
│  Components subscribe to engine state via RxJS facades          │
│  Trading UI = pure DOM + charting lib (overlay on the map view) │
│  Map view        = <canvas> + Three.js renderer + DOM HUD       │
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
- **Two time bases, one display source.** `state.clock.elapsedMs` accumulates _real_ milliseconds; the world runs at `INGAME_SPEED` (`src/engine/Env.ts`, 60×), so in-game time is `elapsedMs × 60` and the two sit 60× apart. Anything that shows or reasons about world time — a clock readout, `session()`, the day counter, bills — goes through `engine.inGameNow()`, never by formatting raw `elapsedMs`. The DOS top bar once formatted `elapsedMs` directly and the clock crawled at 09:3x while the market opened, closed, and fired bills around it; the divergence was invisible until the desk went live (the first listing/buy is what starts the clock, §4.1.1), so it read as "the clock isn't running." The one legitimate raw-`elapsedMs` readout is a real-time stat like "minutes played."
- **Subsystems that reason about world time ride the game clock, they don't keep their own real-ms accumulator.** The market used to tick on `MARKET_TICK_MS = 2000` of real time while the clock counted game time — two timers that only _coincidentally_ agreed because 2 real s ≈ 2 game minutes. They were free to drift, and they did: prices rolled on a schedule unrelated to the hour, session, or bills the player was watching. `tick()` now compares `Math.floor(elapsedMs × INGAME_SPEED / GAME_MINUTE_MS)` against the last minute it ticked, so the market fires on the same minute boundary the top bar rolls over and the two cannot separate. `saveAcc`/`uiAcc` stay real-ms on purpose — autosave and toast throttling are housekeeping about the browser, not about the world. `test-rules.ts` §10 pins this (spy `updatePrices`, whose only call site is the market tick).
- **Re-cadencing a tick forces a review of everything that compounds _per tick_.** Market ticks went from every 2 real ms-minutes to every game minute — half as much game time each — so `MARGIN_RATE_PER_TICK` was halved (`0.0005` → `0.00025`) to hold the APR per unit of game time constant; changing it silently would have doubled margin interest. The other half is real and **not** compensated: prices now re-roll √2× more often per unit of game time, so short-horizon volatility is higher than before. Whether that is the right volatility is a tuning question, not a bug. A minute-_index_ comparison (not a loop) keeps a time-scale jump from cascading hundreds of price rolls — same "at most one" behavior the accumulator had.

### 3.2 EventBus

- Engine emits **domain events** (`TradeUpdated`, `PositionPnLChanged`, `GunRusted`, `RodentSpawned`, `ItemContaminated`, `DeliveryDue`, `HealthChanged`, `BalanceHitZero`, `GoalAchieved`…)
- Delivered to subscribers as an immutable event stream; Angular adapts it to RxJS `Observable`s
- Cross-subsystem reactions (e.g., trading balance ≤ 0 → kick to warehouse; disorder → rodent population growth) are expressed as **event handlers in the engine core**, not in UI components — the UI only ever _displays_ consequences
- **The engine's event surface is presentation-free — it never makes a sound.** Mail arrival emits `{ type: 'email', from, delivery }`; `src/app/pc-speaker.ts` (an Angular `PcSpeaker`, injected into `EngineService`) is what turns that into a beep. Two traps that come with putting audio in the app layer:
  - **An `AudioContext` only starts after a user gesture**, and mail arrives from the clock with no click near it. A context created during a gesture runs; one created later sits `suspended` and the chime is silently dropped. `PcSpeaker` therefore installs a one-time `pointerdown`/`keydown` unlock listener rather than relying on the click that happened to start the game. Early-unlocking narrows the window but does **not** close it, because `resume()` is asynchronous: the context can still be `suspended` when `chime()` runs, and the first cut returned early there, dropping the announcement forever. Now it awaits the resume and plays on wake. **The general rule: never return early on a not-ready audio device** — a sound that vanishes is worse than one that is a beat late. `PcSpeaker.stats` (`attempted/played/refusedSuspended/noAudio`, reachable as `window.__speaker`) makes the difference between "broken" and "refused" answerable, since the smoke suite can only prove a voice was _scheduled_, never that it was audible.
  - **A chime on `silent` mail is two announcements for one event** — the bill email already toasts. The gate is the mail's own `delivery` field, emitted with the event so presentation decides; the engine does not pre-filter, because "which mail is news" is a presentation question that could change (a future sound may want the bill).

### 3.3 GameState

- Single authoritative state object owned by the engine; views are read-only
- Proposal: state held in a small store with immutable updates + change notification (signals or RxJS `BehaviorSubject` at the Angular boundary)
- Top-level shape (proposal):

```
GameState {
  clock: { elapsedMs, day?, calendar? }        // calendar later
  accounts: {
    cash: Money         // the ONE spendable account: trading, bills, gun proceeds
    savings: Money      // one-way cash-out (score + progression ladder)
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
- Commands are validated in the engine (e.g., a spend requires a positive balance; sells require logged items or incur penalties) and either applied or rejected with a reason the UI can display
- This keeps rules in one place and makes the engine testable headlessly
- **A retired command stays a refusal, not a deletion.** `buySlot` still exists after slots
  stopped being purchased: it answers "Desk slots unlock on their own as your savings grow."
  Deleting it would turn a stale keybinding or an old save into a silent nothing, and a control
  that quietly does nothing is worse than one that says no. The UI has to agree — the buy button
  is gone from both views, and the key legend no longer advertises `N`.
- **Anything derived from a threshold ladder is granted at every site the input can move, and
  the grant is stored.** Slots come from `progression.json` `slotThresholds` via
  `nextSlotThreshold()`, and `syncSlotLadder()` runs on new game, cash-out and load — never on a
  timer, so a rung is never late and an older save tops itself up on load. One engine getter
  (`nextSlot` → `{ threshold, have, missing }`) serves every client, because three clients doing
  "how far to go" their own way is three ways to be wrong.
- **Savings has exactly one write path: `GameEngine.creditSavings()`.** Extracted in T40 when the
  debug menu gained a "Level +1" button. The trap it closes: `syncBillGate()` and
  `syncSlotLadder()` both hang off savings moving, so a second path that wrote `accounts.savings`
  directly became a way to *stand on a rung without arming the landlord* — the debug tool would have
  been the only way to reach a level the game itself never opens. Any future grant to savings goes
  through the helper. Two details that are easy to lose:
  - **`levelOf(savings)` is the level; there is no stored level to increment.** A "+1 level" control
    therefore has to move money, not a counter. Adding a stored `level` field would create the second
    source of truth `ladder.ts` exists to prevent (its header: "the only place the numbering lives").
  - **Toast ordering is load-bearing.** `toast()` holds *one* message, and crossing out of debt fires
    the back-rent beat, so callers emit their own note *before* `creditSavings()` and let the crossing
    overwrite it. The back-rent sentence is the `BACK_RENT_CLEARED` constant for the same reason — two
    paths reach that moment and it must not be worded twice.
  - Probe trap: `engine.toast()` is the **writer**, not a getter. Calling it with no argument to "read"
    the current toast emits a garbage toast and returns `undefined`, which looks exactly like a toast
    that never fired. Collect from `engine.bus` instead.

### 3.5 SaveSystem

- **Confirmed: multiple save slots** (proposal: 3+, each with name/metadata: playtime, net worth, last-saved timestamp)
- **Settled: save metadata carries the level, and net worth subtracts margin debt.**
  `SaveMeta.level` is the 0-indexed personal-account level at save time, computed by
  `src/engine/ladder.ts` — the single source of the app's level numbering (DESIGN §4.7), so a rung
  can never be named two ways. `netWorth()` sums the three accounts plus positions at market
  **minus `marginDebt`**, matching the engine's own `equity()`; the version that didn't subtract
  counted leveraged shares twice. `migrate()` defaults `marginDebt` to 0 so a pre-margin save reads
  a number, not NaN. And the DOS slot list must draw all `SLOT_COUNT` rows: the separator line used
  to sit on slot 6's row (`y = 10 + i` with `SLOT_COUNT = 6`) and ate it — five slots, six in the
  constant.
- **Confirmed: periodic autosave** — proposal: autosave the active slot every N seconds of _game_ time (pauses with the clock) + on important events + on unload/blur
- **Settled: every accepted command persists, and the timer is only a backstop.** The original
  split — save at `newGame`, then a 30 s autosave inside `tick()` — lost the _entire intro arc_.
  `tick()` returns at the onboarding gate (`!deskLive`) until the player lists a first asset, so
  nothing was ever written while they read letters and claimed the seed. Reloading mid-intro
  restored the `newGame` snapshot: correct net worth, unread mail, empty desk — which is exactly
  what a player reports when they say "it saved my money but not my progress". **A gate that stops
  simulation time must not also stop persistence**, and a save-on-a-subset-of-command-types is a
  list that goes stale the next command is added and forgets the one that matters. `dispatch()`
  now saves after any command that returns `ok`, placed _after_ `rules.raise()` because rules add
  state (Uncle Ray's letter). The payload is ~4 KB and commands are human-rate.
- **Settled: mail delivery persists too, not just commands.** The per-command save covered everything
  the _player_ did, but letters arrive from rules on the wall clock (`pumpMail`), which is not a
  command. The uncle's offer carries the seed grant, so closing the tab between a letter arriving and
  the next command lost the letter — and the arc it gated. `email()` now writes, through the same
  `persist()` guard as `dispatch()`; mail is a handful of letters a run, so there is no rate to
  protect. The general form: **anything that changes what the player would resume into reaches the
  file without waiting for the next command** — commands were the first case, not the only one.
- **Settled: which letter is open is engine state, not view state.** Uncle Ray's letter is queued off
  `emailClosed{landlord-back-rent}`, and the only thing that raised that trigger was the DOS mail
  reader's Escape handler. The reader held `openMailId` in a component field, so a **page reload
  with the letter open** (or any teardown — a warehouse round-trip destroys the trading component)
  discarded it without ever dispatching the close. The letter stayed read-but-never-closed, the rule
  is `once: true`, and the seed offer became **permanently unreachable** — reported as "reload with
  the first email open and the second never triggers". `pendingMail` already had this protection and
  `openEmailId` did not, which is the tell: the queue survived a reload but the *gesture that
  advances the chain* did not. `GameState.openEmailId` is now written by `readEmail`, cleared by
  `closeEmail`, restored by `loadSlot` (defaulting to null), and read by the view, which no longer
  keeps a copy. **The rule: a piece of UI state that a rule downstream depends on belongs in
  `GameState`** — if the engine has to react to it, the view cannot be its owner. Note this does
  *not* move the hinge from close to read (that's a settled design beat, DESIGN.md §4.9); it makes
  the close survivable, so the reader is still on screen when the run comes back.
- **A save file describes somewhere to resume to, so the write is guarded on the state's phase.**
  `RUNNING_PHASES` (`trading`, `warehouse`) — not a list of commands to skip. Persisting a
  `menu`/`gameover` state writes a file that loads back onto the same dead-end screen, which
  reads as the Load button doing nothing; `toMenu` sets the phase and would have done exactly
  that. Guarding the _state_ rather than the _command name_ means the next phase-changing command
  is covered for free. `toMenu` still flushes its own save **before** it mutates the phase, which
  is why leaving to the menu doesn't lose the last 30 s.
- **A money command must name the account it debits, or the type must close the set.** This one
  bit twice. Accounts used to be `{business, brokerage, savings}` and `cashOut`/`transfer` took a
  `from`/`to`, so an unknown name read as `undefined`: `amount > undefined` is `false`, the funds
  guard waved the command through, and `savings += amount` credited money that was never debited —
  minting currency on the account that IS the progression ladder. Two smoke suites had been calling
  `cashOut` with a malformed account field and **passing for the wrong reason**: they "cleared the
  back rent" by inventing $3,000. The calls were fixed, not the assertions relaxed.

  With the accounts collapsed to `{cash, savings}` (§4.1 of DESIGN.md) the guard is gone entirely —
  `isAccount()` was deleted, because `cashOut` names no account and TS closes the set at compile
  time. **The lesson is the general one, not the helper:** a runtime membership check is the price
  of a name that arrives as a string. Removing the name removed the need, and deleting the helper
  rather than leaving it around unused is what makes that legible.
- Storage: **localStorage** (proposal), keyed per slot; versioned schema with migration path (the state shape will churn a lot early on)
- Since there is no offline progress, saves only need to capture world state — no elapsed-time reconciliation on load

### 3.6 Unified notifications & finance ledger (prototype: implemented)

Design in DESIGN.md §4.3.3. Engine-side shape: `GameState.emails: EmailItem[]` ({id, from, subject, body, atMs, read}) and `GameState.transactions: Transaction[]` ({id, kind: 'bill'|'earnings'|'transfer', status: 'pending'|'settled', amount signed, label, atMs}). Single write paths: `email(from, subject, body, delivery)` (always inbox; `delivery: 'normal'|'silent'` also fires a toast) and `tx(kind, amount, label, atMs?, status?)`. Engine balance fields stay authoritative — the ledger is a record, not a source of truth, so nothing reads balances from it.

- **`amount` is signed money-in-positive, and every writer owes that.** A player reported the finance tab showing "Rent & utilities **+$250.00**" in green — the rent drawn as income. It was the data, not the renderer: the pending bill row was stored positive and negated only at payment, so the same debt read two opposite ways depending on whether it had been paid yet. Two write sites had it (creation in `renewPendingBill`, and the defer rewrite, which put the grown figure back as positive), and a third symptom showed up on screen once fixed — the desk ledger prepended its own `-` to an already-negative `toFixed`, rendering outflows as `--250`, which no positive-only row had ever exposed. Assertions in the suites had also encoded the old convention (`amount === 250`), so they were rewritten to test the contract (`-250`, and magnitude growth on defer) rather than the sign they happened to observe. **A zero row (a waived bill) renders with no sign and no colour** — "+$0" claims income that never arrived. Bill lifecycle: exactly one `pending` bill row at a time (created at newGame, follows deferrals, settles on pay/waive, renewed for the next bill); `loadSlot` migration defaults `emails`/`transactions` to `[]` and repairs a missing pending row. `readEmail` is a command (the only inbox write path from UI). Trade P&L is deliberately not ledgered (cash moves inside brokerage; only balance-settling events are).
- **The record is complete; the P&L view is narrower.** `transfer` rows (a savings cash-out — and, before the accounts collapsed, a business → brokerage shuffle) stay in `state.transactions` but are filtered out of both ledgers, because moving money between accounts Jared owns is neither earning nor spending and `cashOut` writes only its outgoing leg, so it can't reconcile. The filter is one exported predicate — `prototype/src/app/ledger.ts` `isPnl()` — imported by `trading-dos.component.ts` and `trading.component.ts`, and applied at all three render sites (the DOS finance ledger, the DOS desk mini-ledger, the modern tables). Written twice it would have drifted; the two views are supposed to say the same thing. **Smoke assertions on this need a positive control**: the obvious test (`'Cash out' not in textContent`) passes on an empty screen, so `smoke-ledger.mjs` also asserts the pending bill _is_ on screen at the same moment.

**Debug options** live under `GameState.debug` (typed `DebugOptions`, currently just `pauseOnBlur`) and serialize with the save, so playtest preferences survive reloads; `loadSlot` merges saved options over defaults. The EngineService gates its blur/visibilitychange pause handlers on this flag — disabling it lets the sim keep running while the window is unfocused (the PAUSED overlay follows the clock). Toggled from the 🛠 debug menu; written via the `debugSetOption` command.

### 3.7 Persistence & data lifecycle (design settled, not built)

**Spec: [docs/persistence.md](docs/persistence.md).** Headline decisions:

- **IndexedDB** (via the `idb` wrapper) for anything that grows; SQLite considered and deferred —
  a save is a snapshot document, not a database, and WASM SQLite would leak async into a
  synchronous, headless-testable engine. Revisit for a native build or real ad-hoc analytics.
- **Data splits by access pattern:** bounded hot snapshot (one record per slot) vs append-only cold
  logs (ledger, inbox, event log) vs candles. One DB with a `slot` discriminator.
- **Logs move out of the snapshot**, which concentrates schema churn where a version field belongs
  and shrinks the autosave `JSON.stringify`. Safe because §3.6 already makes the ledger a record,
  not the source of truth.
- **Candles:** fine (2 game-min ticks) for the **last 3 trading days**, then **daily OHLC forever**.
  Compression triggers at session close. The coarsest level _is_ the archive.
- **Not event sourcing** — the event log is a record, never a replayable source of truth.

## 4. Rendering Layers

### 4.1 Trading (HTML/DOM — no WebGL)

- Pure Angular components: portfolio tables, order entry, P&L, charts
- Charting library: proposal **TradingView lightweight-charts** (small, purpose-built, embeddable); Chart.js as fallback
- Real-time chart updates driven by `TradeUpdated`/`PriceTick` events, throttled to render sensibly

#### 4.1.1 DOS terminal view (the baseline presentation)

An 80x25 character-grid UI (`src/app/dos/`) that is **the presentation the game ships in** —
not an alternative mode. The modern UI survives only as the future smartphone unlock
(DESIGN.md §4.8b), so the terminal has to be complete on its own terms, main menu and end
screens included.

- **There is no view resolution, because there is one view.** `App.dosView`, the `?dos=1` / `?modern=1`
  flags and the stored `dosView` key are all deleted; `app/trading/` and `app/menu/` are gone and the
  warehouse's `@Input() dos` went with them, since a flag that can only ever be true is two ways to say
  one thing. This replaced a mechanism that existed to let a suite state which UI it meant — the URL
  flags were added after flipping the default silently invalidated four suites. **The lesson survives the
  mechanism**: a probe must not depend on which presentation is current. What is gone is the ability to
  *express* that, so a suite now has to be honest about testing the only view there is. Removing a
  presentation is not free either way — the topbar hosted the only Save, Menu and Leave-desk buttons,
  so those routes no longer exist for a player (§4.1.1).
- **The DOS view boots like the machine it pretends to be** (`dos/startup.component.ts`): an A:
  floppy prompt with a blinking cursor, `JAREDSIM.EXE` typed character by character — then the boot
  **waits for a keypress or click** (no on-screen prompt; the blinking cursor is the affordance),
  a dot bar sweeping across the tube while the disk is read — a real preload of the WebGL models
  (see §4.3) — then a splash and a blinking PRESS ENTER. View-level, not an
  engine phase — a reload replays it and the menu phase (and its persistence semantics) are
  unchanged. It **replaces** the menu rather than overlaying it: `menu-dos` binds `window:keydown`,
  so an overlay would let one Enter dismiss the boot and load slot 1 underneath in the same
  keystroke. The splash is a 192x108 canvas quantized to `term.ts`'s CGA 16 and upscaled
  `image-rendering: pixelated` — the first pass was CSS chrome gradients plus system calligraphy
  fonts and was rejected as too high-fidelity for the tube; the quantizer is what turns three
  grays into dithered chrome and a 20px brush face into chunky script. The boot root carries
  `.dos-crt dos-screen` — the *same* chrome classes the menu's host element uses — because the
  A:\> stage read as "too clean and sharp" next to a real text-mode screen; same classes, same
  tube. Input during the idle/typing stages is **ignored** — the animation plays out and cannot be
  clicked past (a mid-boot click read as the show being broken, not skipped). Only two inputs
  remain: the gate after `JAREDSIM.EXE` is typed, and Enter or a click on the splash. The modern
  view does not boot at all.
- **The title tune lives in a root-level `TitleMusic` service** (`src/app/title-music.ts`), so it
  survives the boot → menu handoff: the gate births the AudioContext **silently** (`unlock()` —
  the user gesture the autoplay policy demands), the disk-read dots run quiet, and the tune starts
  when the splash lands (`start()`), playing through the splash **and the menu** and stopping only
  when a game begins (`EngineService.dispatch` calls `stop()` on `newGame`/`loadSlot`). The tune
  is a terrible MIDI-ish rendition of the Tetris theme (Korobeiniki, "Type A" loop): WebAudio, no
  asset — a square-wave lead, triangle bass alternating A2/E2 every two beats, notes gated at 92%
  for chiptune staccato. The imperfection **is** the brief ("terrible MIDI-ish", then "weirder and
  more unhinged"): ±20¢ random detune per note, a tape-wobble LFO (0.7 Hz, ±7¢) on every
  oscillator, ~8% of notes lurch in pitch (×2 / ÷2 / a semitone) and ~22% slide in from off-pitch,
  over a slow double-sine tempo wander around ~130 BPM. **Elements of the Outside Place door are
  woven in as texture**: a 55/57.5 Hz saw drone bed plus a 77.78 Hz tritone saw (0.04 gain) and an
  occasional dissonant stab blip (3.5% of pump ticks, 350–1400 Hz) — the warehouse's menace
  arrives in the menu's music without the door itself changing
  (the door-approach-stab experiment was reverted; user: "I didn't want the outside place
  adjusted, I just wanted elements of that brought to the menu"). Scheduling is a **lookahead
  pump** — a 90 ms wall-clock tick queues anything due within 250 ms of *audio* time ("a tale of
  two clocks") — because the original whole-loop `setTimeout` re-arm drifted against the audio
  clock and left silent gaps between loops, and the tab's audio indicator flashed on and off. A
  one-second silent buffer looped at -80 dB keeps the render graph continuously active between
  notes, and the same tick resumes a context the browser suspended. Audio is **gesture-gated,
  Safari-style**: the gate handler calls `unlock()`, which births the AudioContext **inside the
  gesture** (Safari wants the context born in a gesture, not instantiated seconds later) but stays
  silent; `start()` — called when the splash lands — only then begins the pump. If the context
  still comes up `suspended`, a listener keeps nudging `resume()` on **every** keypress/click until
  it actually runs (Safari can refuse the first resume). Leaving the title screen before the splash
  means no music, which is fine. Fixtures: `__bootMusic` (boolean), `__titleMusic` (the service, with
  an `isRunning` getter), `__bootAudio` (the context), `__titleMusicMaster` (the master gain the
  volume slider drives).
- **Every audio system hangs off a master gain driven by one debug slider.** `AudioVolume`
  (`src/app/audio-volume.ts`, root) is the fan-out point: each system keeps its own
  `AudioContext`, so there is no single bus — the service holds the value and a `subscribe()`
  (fires immediately, so late joiners start in sync) that each system applies to its master
  gain. `TitleMusic` and `PcSpeaker` inject it; `WarehouseRenderer` takes it as a structural
  property (`audioVolume`) assigned by the warehouse component, keeping `render/` free of `app/`
  imports. The slider lives in the debug panel (double `` ` `` in any view), range 0–3×,
  session-only — a diagnostic, not a player setting.
- **One AudioContext for the whole app.** Safari goes dead silent when a page runs *multiple*
  AudioContexts — playtest evidence: a minimal single-context beep page was audible while the game
  page, with three contexts alive (speaker, tune, a throwaway test context), was silent on every
  one of them with two tab audio indicators lit. `SharedAudio` (`src/app/shared-audio.ts`) is the
  app's single context, created lazily inside the first gesture (the autoplay policy's requirement);
  `TitleMusic`, `PcSpeaker` and `WarehouseRenderer` (via a structural `audioContextProvider`
  property, assigned by the warehouse component) all hang off it, each keeping its own master gain
  for the volume slider. Teardown discipline: `stop()`/`dispose()` remove only their own nodes and
  never close the context; the renderer closes a context only when it fell back to creating its own
  (no provider, e.g. standalone test use). The sound check is now a single 440 Hz tone on the
  shared context — the old two-tone variant that spawned a throwaway second context is retired,
  because a second context on the page is exactly what Safari chokes on.
  **Diagnostic order when a sound is reported missing:** first drag the **debug volume slider**
  (double `` ` `` → panel → Volume, 0–3×): if it becomes audible at 2–3× the mix is simply too
  quiet (raise the constants, as `CHIME_VOLUME` was); if nothing is audible even at 3×, it is not
  a level problem. Then click **🔊 Sound check** (same panel): it plays a raw 440 Hz tone *direct*
  to the output — bypassing the tune, the master gain and the slider — and reports context state,
  whether the audio clock is advancing, and the tune pump's scheduled-note count (`notesScheduled`).
  A silent tone with a `running` context and an advancing clock means the browser is swallowing
  WebAudio output (per-site settings, or a delivery quirk — Firefox-works/Safari-silent is exactly
  this signature); an audible tone with a silent tune points at scheduling, and the note count says
  whether the pump is alive. Then prove the graph audible with an `OfflineAudioContext` render of the same
  nodes (this tune measures ~0.08 RMS / 0.34 peak), then check the browser's delivery side — tab
  mute, per-site auto-play setting, output device — before touching the code. Note the tab's audio
  indicator is no longer evidence of audibility: the keep-alive silent loop holds it lit even when
  the tune is inaudible. A lit tab indicator with total silence, plus the email chime silent
  at the same time, pointed at Safari's delivery side, not at either sound's code; the offline
  render is what ended the hunt. The in-page counters (`__speaker.stats`, `__bootAudio.state`)
  answer "did it fire or was it refused" from the console. The
  post-typing gate **is** the gesture the policy demands, so the music is unlocked before the
  splash ever lands — it replaced a blinking "PRESS ANY KEY FOR SOUND" hint, because a passive
  viewer who never touched the keyboard got silence and read it as a broken feature rather than
  as browser policy. The splash keeps its own contract: Enter or a click starts the game; other
  keys do nothing there.

- **Three applications, not one screen.** A row-0 menu bar (`F1 HELP  F2 MAIL  F3 FINANCE  F4 DESK`,
  inverse-video on the active app, unread-mail count, `DAY n  HH:MM  LV. n` right-aligned) sits above
  whichever app is drawn, with a status line below. `desk` (market, positions, chart, ledger,
  order entry), `mail` (inbox + reader with link-action buttons), `finance` (accounts, margin
  debt, next bill, defer, transaction ledger). The shell exists because a single-screen terminal
  would be a regression, not a trade-off: the onboarding arc _is_ an email link action
  (`[[action:claimSeed|…]]`), and email/finances live in the topbar in the modern UI, so a
  player who only ever sees the terminal could not start the game.
- **Escape nests**: message → inbox → app → exit-to-warehouse. Mail and finance deliberately do
  _not_ exit at their top level — one keystroke must never yank the player out of what they are
  doing. Only the desk's Escape emits `exitView`.
- **Settled: the bottom three rows have one job each (T27).** Rows 22–24 used to be filled
  differently by every app's branch of `drawStatusBar()`: the mail reader put its *key hints* in the
  inverse-video bar (the loudest row on screen), row 23 concatenated key hints, app navigation and
  system status into one dim sentence, `READ THE MAIL` sat in the hint row while `> READY.` owned the
  message row below it, and accounts were labelled `CASH` / `CASH EQ` / `EQUITY` depending on which
  screen you were on. Now `drawStatusBar()` computes a `BarModel`
  (`{ label, state, keys[], flags?, accounts?, msgBarBg? }`) from one switch per app and a single
  renderer paints it: **22 = identity + state, never keys** (state at a fixed col 15 so the longest
  label, ` DESK  ORDER `, cannot run into it), **23 = keys left + ambient flags right-aligned**,
  **24 = message**. Accounts are desk-only. The reason `keys` is a *list* and not a string: T24
  established that a footer must never advertise a key the engine will refuse (the picker replaces
  the desk's keys, a closed market drops `B` and `S`, locked after-hours drops `B` only). Modelling
  hints as a filtered list makes that structural — each app lists what is live — instead of a
  convention every new branch has to remember. Navigation (`F3 FINANCE`) stays in the key list,
  because it *is* a key; `navKeys()` drops the current app, since that is not somewhere you can go.
- **Clicking a save slot acts on it, it does not merely select it.** The DOS menu drew two regions per
  row on the theory that clicking the row selects and clicking the printed hint acts, so that "load"
  and "new game" would not become the same gesture. That was wrong in practice: the obvious gesture —
  click the thing you want — did half of what the keyboard did, and finishing the job meant finding a
  small hint at the right edge. Both regions now go through `start()`, so a click is exactly ENTER:
  a filled slot opens, an empty one raises the name card. **Acting on a single click is safe here
  because neither outcome is destructive** — loading is free, and an empty slot opens a card that
  Escape leaves. The two regions still exist separately (they are different pixel targets) but no
  longer re-derive "load or new game"; `start()` reads `this.sel`, so a click sets it first.
- **A gag modal is deliberately *not* engine state.** The new-game name card (`MenuDosComponent`) writes
  `JARED` whatever the player types, and the name is never stored or read again — so there is no
  `GameState` field, no save migration and nothing to keep in sync. It reuses the erase-confirm's
  contract exactly, because that contract is the load-bearing part: **the card owns every key** via an
  early return above the list's handler ("an early return here is the whole of the rule, so no new key
  can accidentally reach the list underneath"), it registers its hit region **last** so a pointer
  cannot act on what it covers, and a **click on the card counts as a keypress** — otherwise the mouse
  becomes a dead keyboard, which this screen refuses to be. Escape cancels: a gag you cannot leave is a
  trap, and the adjacent erase card already taught the screen that Escape means "never mind". Note both
  doors to a new game (`start()` on Enter and the row's `act-` click region) route through `askName()`;
  adding a third caller of `newGame()` would walk straight past the card.
- **A ladder is drawn as a fixed set of cells, not as a list of what you have earned.** The desk's
  `INVENTORY` panel used to draw only `state.slots.length` rows and then trail a floating
  "LV 1 UNLOCKS SLOT 2 / $2,000 TO GO" line under them, which read as a log nobody had written yet —
  one row, then prose, then eleven empty rows. `GameEngine.slotLadder` now returns **every** rung,
  earned and locked alike (`{ threshold, earned, missing }`, `threshold: null` for a slot the rule
  system gifted outside the ladder, which is why the length is the wider of the two), and the view
  draws a `─` rule between every cell with locked ones greyed in the same cell an earned one gets.
  The header counts `n/TOTAL SLOTS` rather than `n LISTED`. This is T14's "hiding locked slots hides
  the ladder" taken to its conclusion: the empty cells *are* the ladder. Only the rung being climbed
  toward carries a countdown — four competing `$X TO GO` lines turned the ladder into a price list;
  the rungs beyond it name the level they open at.

  The ladder now runs **five rungs long, one desk slot per catalog asset** (`investables.json` holds
  exactly five), so the panel fills without any layout invention. Rungs 3–5 share the room ladder's
  provisional thresholds, which means clearing a rung opens a slot *and* a room on the same beat —
  a shared-curve decision, and the room numbers' "invented, unplaytested" caveat covers both. **The
  shape is a content invariant, so it is asserted:** `test-rules` checks
  `slotThresholds.length === investables.length`, because a seventh investable with five rungs
  leaves an asset with nowhere to sit. When that fires, the fix is a rung in `progression.json`,
  not a change to the panel.
- **The always-visible bars carry player state, not dev state.** Two corrections from a playtest, both
  the same mistake: the top-right readout showed `x1` (the debug time-scale) where it now shows
  `LV. n` from `levelOf(savings)`, and the mail reader's footer read `LEFT/RIGHT ACTION` when the
  reader's dominant gesture is `UP/DOWN` scrolling a letter that overflows the box. Time scale is a
  playtest knob and already lives in the debug panel; the ladder level is the run's headline
  progression and belongs on the bar that is never hidden. **A persistent chrome slot is expensive
  real estate — spend it on what the player tracks, not on what the developer toggles.** The reader
  footer now reads `UP/DOWN SCROLL  ENTER GO  ESC BACK`; left/right still move the action cursor for
  a letter that _has_ links, which the hint no longer advertises (flagged as a follow-up, not
  silently accepted).

- **Framework-free terminal buffer** (`dos/term.ts`): a `Term` is just `chars: string[]` of
  length `w*h`, drawn with `px/str/bar/box/meter/area`, and `toHTML()` emits
  run-length-encoded `<span>` classes. Same shape as `Rules.ts` — a pure helper with no Angular
  import, per §3. It maps to the CGA 16-colour palette but colours are **semantic** (green money,
  red loss, cyan labels), not period-authentic.
- **The host element is the screen.** No template: the component writes `innerHTML` on its own
  `ElementRef`, which avoids an intermediate `<pre>` and the innerHTML-over-own-template trap.
- **Mail is the entry app** (`F2 MAIL  F3 FINANCE  F4 DESK`), matching the modern view's tab
  order. The onboarding arc is an email link action, so the terminal has to open where the
  letter is — see DESIGN.md §4.3.3.
- **A spent link-action renders disabled, in both views.** The
  mail reader picks its style from `engine.linkActionAvailable(name, payload)` — grey and bracketed
  (`[ Accept $1,000 ]`) when the command behind it would refuse, yellow only while it's live.
  The modern view applies the same predicate to `[disabled]` + `.spent` on the chip, so the two
  presentations can't disagree about what "used" looks like. Full rationale in
  `docs/event-system.md` §7.
- **The chart is created hidden and needs a visibility refit.** The chart pane stays in the DOM
  but is `display:none` on every tab but trade, so `createChart` runs at zero size and
  `fitContent()` computes a degenerate time scale; `autoSize: true` resizes the canvas later but
  does **not** refit. A `ResizeObserver` on the pane refits on the **0 → visible** transition
  only — refitting on every resize would discard the player's own scroll position. (An
  `afterNextRender` hook in `selectTab` does not work here: it throws NG0203 outside an
  injection context.)
- **Font scales to the viewport** with `font-size: min(1.9vw, 3.3vh)` so 80 columns actually fill
  the window the way a real text mode does. Verified no overflow at 1280x800, 1600x900 and
  1024x700.
- **No new write path.** Every action (buy/sell/watch/list/buy-slot/qty) dispatches the same
  commands as the modern UI; it reads state through the same facade. A wrong-UI change would show
  up in both views at once.
- **Deliberate loss:** a character grid cannot draw an OHLC candle body, so the chart is an area
  picture and the open/high/low/volume move to a readout line. If a real candle is wanted in text,
  the trick is two lines per candle (wick above, `█` body below).
- **The chart scale is the window, not the buffer** — `Term.area` slices the trailing window _first_
  and normalises over that slice. Scaling over the whole buffer while drawing only its tail is the
  bug that froze this chart twice: once by indexing `values[i]` (drawing the oldest samples forever
  while prices moved underneath), and once by normalising over all 241 samples so recent action was
  a flat sliver. `LO`/`HI` on the readout line use the same window, so the numbers describe the
  picture. Any reimplementation should keep "window first, then scale" as one invariant.
- **Chart colour is per data point, never per picture.** Each `█` carries the direction of _its own_
  tick (up vs the previous close); the `░` fill underneath stays neutral so the shape still reads as
  one object. The aggregate window change belongs in the `CHG%` readout only. The first build took a
  single colour from that aggregate, so the entire chart flipped green↔red as the number crossed
  zero — a summary signal masquerading as detail. `Term.area` takes an optional `colorFor`
  **callback** for this; the invariant to keep is that nothing in the plot area depends on a
  window-wide scalar.
- **Per-point data must be indexed against the window, and a callback beats an array.** The first
  per-point implementation passed a `perCol` _array_ built from the whole 241-sample buffer while
  `area` indexed it by **column** — so once the buffer outgrew the box, the newest samples' heights
  were painted with the oldest samples' directions. Same windowing bug, third appearance, and it
  survived a passing test suite because "the chart shows two colours" is true either way. `area`
  now calls `colorFor(v, prev)` with the value _and its predecessor from the full series_, which
  makes the misalignment unrepresentable rather than merely avoided.
- **Known compromise:** candle history lives in `TradingComponent`, not the engine, so the DOS view
  keeps its own close-price series seeded independently — **switching views resets the visible
  history**. If both views must be live at once, the series moves to a shared service or the engine.
- Rendering is a `requestAnimationFrame` loop rather than Angular bindings, because diffing 2,000
  character cells through change detection is exactly the cost the rest of the app avoids.
- **The CRT chrome is global, and split in two.** `src/app/dos/dos-crt.scss` is in the
  `angular.json` `styles` array, not a component `styleUrl`: component styles are injected lazily
  on first load, and the menu is the first screen a DOS player sees, so scoping the chrome to the
  desk meant the menu rendered as unstyled text until the desk happened to load first. It defines
  `.dos-crt` (the tube: black field, bezel, phosphor glow, scanlines, mono font — no layout
  opinion) and `.dos-screen` (`.dos-crt` **plus** the 80x25 cell metrics: `white-space: pre` and
  the `min(1.9vw, 3.3vh)` font size). Keeping them apart is not tidiness: dressing ordinary markup
  with `.dos-screen` ran the end screens off the right edge, because the grid metrics assume a
  `term.ts` buffer. **Every chrome rule must list both classes** — CSS does not inherit between
  them, and listing only `.dos-crt` silently stripped the palette from the terminal screens.
  The palette itself is now **unscoped** for the same reason: `fN`/`bN` are generated names
  with no other users in the app, and a container-scoped definition is one more thing to
  remember for every future host.
- **The phosphor blur is engine-dependent, so WebKit is dialed back explicitly.** The tube's
  `filter: blur(…)` glows differently per engine: WebKit (Safari, and every iOS browser) blooms
  even sub-pixel blur into a heavy phosphor haze, while Blink and Gecko render sub-1px blur as
  near-nothing — so the original `blur(0.3px)` gave a soft tube in Safari and a crisp one in
  Firefox/Chrome. No single value satisfies all three, so the default is `blur(1px)` (enough to
  bloom in Blink/Gecko) and `app.ts` tags `<html>` with `crt-webkit` when
  `navigator.vendor === 'Apple Computer, Inc.'`; a matching rule returns WebKit to the original
  `0.3px`. Only the blur varies by engine — the text-shadow stays uniform, because blur is the
  one knob the engines disagree on. (CSS alone cannot tell Safari from Chrome — they share the
  `-webkit-` prefixes — hence the one-line vendor check rather than an `@supports` query.)
- **Reaching into a component you don't own needs `!important`, and that is the only place it is
  used.** Game over and credits use default encapsulation, so Angular compiles their rules to
  `.gameover[_ngcontent-x] h1[_ngcontent-x]` — three class-level selectors, which beats anything
  reachable from the host element. Copying the generated attribute by hand is impossible, so the
  end-screen overrides in `dos-crt.scss` are scoped to `app-gameover.dos-crt` / `app-credits.dos-crt`
  and marked `!important` with that reason written down.
- **The warehouse HUD is character cells over the 3D view, not a re-skinned DOM panel.**
  `<app-warehouse [dos]>` draws into `Term` buffers using the desk's exact metrics, and the
  DOM HUD is not rendered at all in that mode — two renderings of the same state side by side
  would drift. The values come from the same signals either way, so there is one source of
  truth and two renderers. Four things this exposed:
  - **Panels are positioned by CSS, not by grid coordinates.** The first pass drew one
    80×25 buffer at the desk's width-bound font size, so on a wide window the rows stopped
    short of the bottom and the meters and key bar floated around the middle of the screen.
    Each panel is now its own buffer placed independently (status top-left, meters
    bottom-left, key bar on the floor, done bottom-right), and `width: max-content` because a
    `<pre>` is a block and would otherwise be viewport-wide — stretching each panel's
    scanline overlay across the room. The key bar is DOM, not a buffer: a buffer's column
    count is fixed by its font size, so it could never actually span the viewport.
  - **Rule order is load-bearing.** The CRT-scanline rule set `position: relative` on
    `.hud-panel`; coming after the positional rules, it won on equal specificity and silently
    un-anchored the status and carry panels. The scanline rule now sets no `position` at all.
    Related trap: padding on the container does _not_ inset absolutely positioned children —
    they resolve against the padding _edge_, not the content box.
  - **The CRT filter stays on the UI.** Scanlines were screen-wide, which made the 3D room
    look like a rendering fault; each panel carries its own now (DESIGN.md: the warehouse is
    not a display).
  - **Unpainted cells must mean transparent, not black.** `Term` initialised `bg` to index 0,
    which is opaque black, so a grid over the scene came out as a black rectangle with
    panel-shaped holes. There is now a 17th background index (`TRANSPARENT_BG`) meaning "no
    background"; the opaque screens are unaffected because they call `clear()`.
  - **Grid cells are transparent; panel interiors are not.** The container is
    `pointer-events: none` so the canvas keeps every click for pointer lock, but text drawn
    straight over a sunlit wall is unreadable, so panels fill their field with black. A real
    text-mode program does exactly this, and pretending otherwise traded legibility for a
    gimmick.
  - **The hit-span rules live in the global sheet** because the spans are produced by
    `innerHTML` and carry no `_ngcontent-*` attribute — a component-scoped
    `.dos-hud-grid [data-hit]` compiles to a selector that can never match them. Silent
    failure: the spans inherit `pointer-events: none` and every HUD control stops responding.
    Same trap as the end screens, third time meeting a variant of it.
  - `.click-to-play` is `inset: 0` over the canvas, so it outranks a `z-index: auto` sibling
    and swallows clicks meant for HUD controls; the grid needs an explicit `z-index` above it.
- **The warehouse HUD used to be re-skinned, not re-rendered.** `<app-warehouse [dos]>` adds `.dos-hud`
  and CSS restyles the existing overlay; the 3D view stays real-time. A second text renderer would
  just be a second place for the carrying/dirt/prompt state to be wrong, and that state is already
  computed by the 3D loop. One trap worth naming: `.click-to-play` is `inset: 0` **over the
  canvas**, so giving it an opaque background ships a black screen — only its inner card is
  dressed. Read-back checks are useless here (`createImageBitmap` on a WebGL canvas without
  `preserveDrawingBuffer` returns black either way); compare screenshots instead.
- **Help is a screen, and the key map is one table.** `dos/dos-help.ts` holds
  `APP_KEYS` (key, app, label) and `HELP_TOPICS` (per-app title, blurb, sections); the menu
  bar, both footers, `appNavHint()` and the help screen all render from it. The map had
  already been written out four separate ways and free to disagree with the handlers, and a
  help screen would have been a fifth copy — so the duplication was collapsed rather than
  copied again. F1 is `HELP_KEY` and the apps sit at F2–F4.
  - **Help must not be able to advertise a key that refuses.** Two things feed it: which
    apps are open (`appOpen()`, so a locked tab is never named) and a `HelpFlags` bag
    (`canDeferBill`, `deskReachable`). A row's description may be a function of those flags
    that returns `null` to drop the row, which is how finance's `D` disappears while the bill
    is on hold for the back rent. Both judgements are read from the engine at draw time;
    copying them into the data file is how the screen ends up lying.
  - **Gating lives in the data's caller, never in the data.** `switchRows(open)` and
    `helpSections(topic, flags)` take the answers as arguments, so the module cannot reach
    for state and quietly cache a stale one.
  - `helpSections` returns `ResolvedSection`, **not** `HelpSection`. The narrowed type is the
    point — re-annotating as `HelpSection` hands the renderer back a `rows` type that still
    admits the flag functions, and `strFit` rejects it (TS2345).
- **The help box's bottom bound is 20, not 21.** `t.box(0, 1, W, 21)` puts its border _on_
  row 21, so laying content out to 21 draws over the frame. Related: blank lines between
  sections cost a row each and cost the desk topic its switching keys — the yellow headings
  already separate, so they were dropped. When a topic still will not fit the screen says
  `HELP IS TOO LONG FOR THIS SCREEN.` in red rather than silently truncating; that message was
  added because truncation used to just stop drawing, which lost exactly the app-switch keys a
  help screen exists to surface.
- **Mouse in the terminal is hit regions on the character grid, not coordinates.**
  `Term.hit(x, y, w, h, id)` declares a region in _grid_ cells and `toHTML()` stamps
  `data-hit="<id>"` onto the spans it emits, so a click resolves in the DOM
  (`closest('[data-hit]')`) rather than by arithmetic. That is the point: grid cells are not
  uniform in pixels — the character advance width is not the CSS line box, and an earlier
  measurement in this project silently used the wrong one. Dividing a mouse coordinate by a
  cell size to decide what was clicked reproduces exactly that bug.
- **Regions are declared per frame and clicks are delegated to the host element.** The spans
  are discarded and rebuilt every frame, so per-element listeners are impossible; handlers are
  cleared at the start of each frame so a stale closure cannot fire against state that has
  moved on. Two consequences worth keeping: a region is declared **only when the control is
  live**, so a spent link-action has nothing to click rather than a style that can drift out of
  sync with behaviour; and hover is left to CSS, because highlighting in code means two
  re-renders and the highlight lands on a span the next frame discards.
- **Actions fire on pointerup, not on the click event.** The screens rewrite `innerHTML` every
  animation frame, so a human-paced press (100–200 ms) spans a redraw: the span that received
  mousedown is gone by mouseup, and the browser retargets the click or drops it entirely —
  verified: with a 200 ms hold, no click event reached the host at all, while same-frame
  synthetic clicks worked fine. `DosMouse` therefore captures the `data-hit` id on
  pointerdown and, on pointerup, resolves the region under the cursor via
  `document.elementFromPoint` (still the browser's hit test, no coordinate math) and fires
  only when it matches the pressed region — release outside the region cancels. The click
  listener stays, as a pure blocker: a press on a hit region must not produce a click that
  travels on to the warehouse's click-to-play overlay, which requests pointer lock. A
  fast-click-only test suite cannot see this bug class; the smoke suite now holds a press
  through a redraw.
- **A helper class must not have a lifecycle-named method.** `DosMouse` is disposed by the
  component that owns it but names the method `destroy()`: the Angular compiler infers a
  component from `ngOnDestroy` and fails the build with NG2007 when the class has no
  decorator. Cheap to hit, confusing to debug from the message alone.
- **Debug is a `model()` now, not a `signal()`.** The 🛠 button and the terminal's
  double-backquote drive one panel, and two-way binding only works if the state lives in
  `App`.
- **The warehouse is no longer excluded from the debug-panel shortcut, and the exclusion was
  solving a problem that did not exist.** It was guarded by `phase === 'warehouse'` because a
  *single* `` ` `` is the renderer's perf-overlay key. But a double press fires the perf overlay
  **twice** and returns it to where it started, so there was never a conflict — and the guard made
  the panel unreachable in exactly the view it is most useful in. A guard that looks like it
  resolves a key conflict is worth testing by pressing the key twice before believing it.
- **`PointsMaterial.size` is NOT scaled by the parent's transform; positions are.** It is a
  uniform in the point shader (`gl_PointSize = size * scale / -mvPosition.z`), so with a parent
  carrying `GUN_SCALE = 1.6` the mote positions move 1.6× and the mote size does not. `size` is
  therefore already in world metres — pre-dividing or post-multiplying it "to match" moves every
  mote by 60%. Same asymmetry will bite anywhere a scaled group holds particles.
- **A hard distance switch on an effect is only invisible if it fires where the effect is already
  invisible — and it rarely does.** The stink cloud's 10 m cull was widened to 10 m from 6 m and
  the pop got no better: at 10 m a 0.045 m mote is still ~2.3 px, and a cluster of 18 blinking out
  at once is just as visible as the additive fog the cull existed to prevent. Widening a radius
  *moves* the pop; fading it *removes* it. Distance now drives mote size and opacity continuously
  (`STINK_FADE_NEAR/FAR`) and the only remaining switch is at zero. Two things to carry forward:
  taper **opacity** as well as size, because a sub-pixel point still rasterises a dot; and keep the
  size taper shallow when `sizeAttenuation` is already on, since perspective has taken 1/d out of
  the size and a second full taper compounds (additive light goes as area, so it compounds again).
- **Absolute pixel metrics are useless in a tinted frame; prefer a differential or a direct read.**
  Measuring "how much green is in the shot" to detect the stink cloud failed twice: `drawImage`
  off a WebGL canvas without `preserveDrawingBuffer` is blank (read as "not rendering"), and once
  cropped past the DOS HUD the metric was still dominated by the CRT phosphor tint, with stink
  ON vs OFF differing by 4%. What worked was reading the property under test directly — the
  opacity of each cloud in the frame before it dropped out — which needs no threshold at all.
- **An effect's volume should not be derived from an axis that has nothing to do with it.** The
  stink cloud's rise was `span * 0.55 + height`, where `span` is the gun's longest *horizontal*
  axis, so a 2 m Mosin lying flat on the floor threw motes 1.31 m into the air and a pistol 0.31
  m. The squares being too big was the smaller half of "confetti across the room"; the column
  was the larger half. Ask what the effect physically does before choosing which dimension to
  scale it by.
- **A pixel diff cannot compare two frames of an animated scene.** An aura A/B measured 53% of
  the frame "changed" and I read it as a huge wash — it was the animated motes plus the lens
  grain, both different every frame. Zeroing the grain removed half the confound and not the
  other half. Freeze the animation, or look at the picture.
- **A geometry tool's first assertion is that its own part count matches the exporter's.** Two
  bugs in the new GLB joint audit each produced a *confident green*: `'indices' in attrs` —
  `indices` is a **sibling** of `attributes`, so the test is always false and the fallback
  walked the vertex list as if it were an index list, reporting 468 "triangles" for a part with
  264; and `COMP = 5` used as a divisor, so `round(x / 5)` bucketed every vertex into a
  5-metre cell, welded the whole gun into one island, and reported nothing loose. Both looked
  entirely plausible in the output — 3–6 islands per gun instead of 15–27 is not obviously
  wrong unless you know what to compare it against. The builder already prints
  `EXPORTED … tris N`; that line is the free oracle, and neither bug survives comparing to it.
  **When you write a checker, its first test is against a count you already know independently.**
- **Debug switches that are not game state live in `DebugFlags` (`src/app/debug-flags.ts`), not
  in the component that draws them.** The coords overlay was a private signal on the warehouse
  component, so the debug panel — a sibling under `app.html` — could not reach it; a per-component
  signal only works when one component owns every entry point. `GameState.debug` is the wrong home
  for these too: it serializes with the save, and a view toggle should not survive a reload.

### 4.2 WebGL library evaluation: Three.js vs Babylon.js

**Requirements driving the choice:**

- Intentionally **simple graphics** for the warehouse (boxes, guns, rooms, rodents, holsters) — we should not pay for engine features we won't use
- First-person controller (pointer lock, WASD) with object interaction (pick up / move / clean / photograph)
- **Room to grow**: advanced lighting (shadows, PBR), post-effects (bloom, SSAO, DOF), later unlockable visual upgrades (lighting gear for the photo mechanic)
- Good Angular integration; must not fight the Angular shell or our RxJS facade
- Playable on modest hardware (DOM-heavy trading screen shares the page)

| Criterion                          | Three.js (vanilla)                                                                                                         | Babylon.js                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Footprint                          | ~150KB gz core, fully tree-shakeable ESM                                                                                   | ~1MB+ min; slimmer via slot system but fiddly                                                              |
| Fit for "simple graphics"          | Excellent — assemble only what's needed                                                                                    | Batteries included whether wanted or not                                                                   |
| Advanced lighting/effects headroom | Mature: PBR materials, shadow maps, `EffectComposer` (bloom, SSAO, DOF, motion blur via passes)                            | Excellent out of the box: DefaultRenderingPipeline (bloom, SSAO2, DOF, TAA, sharpening) with less setup    |
| FPS controller                     | `PointerLockControls` example; hand-roll movement (trivial for this game)                                                  | Built-in `UniversalCamera`/collisions + gravity — more turnkey                                             |
| Object interaction                 | `Raycaster` for picking; move/rotate is manual transforms                                                                  | Built-in picking, drag behavior, collider helpers                                                          |
| Physics                            | None built-in — would add Rapier/Cannon if needed (**needed now:** most interactables are physics objects, DESIGN.md §4.2) | Built-in physics plugin (Havok now WASM) — big download for capability we likely won't use                 |
| TypeScript                         | Good typings; engine is JS                                                                                                 | Written in TS; first-class typings, but its own Observable/event system partially overlaps our RxJS facade |
| Debugging                          | Good; editor-agnostic                                                                                                      | **Scene Inspector** is a standout devtool for tuning lighting/scene graphs                                 |
| Ecosystem/examples                 | Largest community; tons of FPS + postprocessing examples                                                                   | Strong but smaller; more "engine docs" than community examples                                             |
| Angular integration                | Trivial — it's just a canvas + imperative API                                                                              | Also fine, but heavier runtime and its own scene lifecycle conventions                                     |

**Analysis:**

- The rendering bar is low _today_, but the stated headroom (shadows, PBR, post-effects, unlockable lighting) is well covered by **both**. The differentiators are footprint and overlap with the rest of the stack.
- Babylon's main wins (built-in physics, camera collisions, GUI, its own observables) mostly **duplicate what we've already assigned to Angular and the engine core** — we'd be importing a second framework to avoid writing ~a few hundred lines of controller/picking code.
- Three.js's main risk is hand-rolling a bit more (movement, picking glue), which is small, well-trodden code for a simple warehouse FPS.
- If the warehouse later grows into physics-heavy gameplay (destructibles, moving crates with real dynamics), that argument flips — and Three.js + Rapier still covers it without switching engines.

**Recommendation: Three.js (vanilla),** with post-processing via `EffectComposer` from day one (even if unused initially) so advanced lighting/effects are a config change, not a refactor. Keep the renderer isolated behind the `src/render/` facade so an eventual swap stays cheap.

**Decision: Three.js confirmed.** Start with vanilla Three.js; pivot (e.g., to Babylon, or Three.js + Rapier if physics-heavy needs emerge) only if we outgrow it. The `src/render/` isolation keeps the pivot cheap.

**Update (post-decision design change):** the physics-heavy trigger has **emerged** — most interactables (guns, boxes) are rigid-body physics objects (DESIGN.md §4.2). Per the analysis above this keeps Three.js and adds a physics lib — **Rapier** (`@dimforge/rapier3d-compat`) is the natural web fit.

**Resolved at prototype time (T08):** physics is **renderer-side only**, exactly as hypothesized — the engine core never imports Rapier. Division of labor: engine state stays authoritative for game-relevant facts (ownership, fouling, staged-vs-inventory, carried); Rapier owns _where loose props look_ (position + rotation of unstaged guns and delivery crates). The player is a kinematic capsule that shoves dynamic crates; dynamic bodies are removed/recreated when gameplay takes an item out of the physical set (pickup/carry/stage) or back in (drop/unstage). Interaction targeting reads physics positions when a body exists, engine coords otherwise — so staged/settled logic is untouched by jitter.

Prototype gotchas that must survive into the proper build:

- `@dimforge/rapier3d-compat` inlines its WASM as base64 in JS: initial bundle went 4.0 → 5.5 MB raw. Angular budgets raised to 3 MB warn / 6 MB error. If bundle size matters in the proper build, load Rapier lazily (dynamic `import()` on warehouse entry) or switch to `rapier3d` + a wasm loader with a separate asset file.
- Perf headroom is huge: 120 steps at 55 dynamic bodies measured **0.10 ms/step** (headless swiftshader), vs a 16.7 ms frame budget. Aggressive sleeping isn't needed at this scale; the ~50-body cap in T08 is about scene composition, not CPU.
- **Timestep units bit us once:** the render loop's `dt` is in _seconds_, and `stepPhysics` originally wrote `timestep = Math.min(dt, 50)/1000` (treating it as ms) — the sim ran 1000× slow-mo, which looked like "gravity disabled": props floated at spawn height and spun lazily when shoved. Correct form: `timestep = Math.min(dt, 0.05)` (seconds). When physics looks floaty, check timestep units before touching gravity. Bodies that spawn above the floor should visibly fall and rest at y≈0 within a second — that's the cheap regression check.
- Collider convention: body origin sits at the _mesh origin_ (prop base), collider rides above it via `setTranslation(0, halfHeight, 0)` — keeps mesh sync a direct copy of body translation/rotation with no offsets.
- **Dropped props spawn in front of the player** (`dropSpot()`, ~0.9 m along facing), never at the player's feet: a dynamic body spawned overlapping the kinematic capsule gets odd ejection/interactions on drop.
- **Visibility is not physics-owned:** carrying hides the world mesh (the carried copy rides the camera), so when a prop re-enters the physical set (drop/unstage) the sync must set `group.visible = true` again. Missing this once made every dropped gun/crate invisible — the body existed and settled fine, the mesh just stayed hidden.

### 4.3 Warehouse (WebGL via Three.js)

- **Gun identity lives in `src/assets/game/guns.json`, read through `src/engine/gun-content.ts`**
  (T46). One entry per gun carries `id`, `label`, `glb`, `family`, `grade`, `msrp`,
  `baseValue`, `material`, `fullAuto` and optionally `variants`. Grade drop weights are
  split evenly across a grade's members, so a grade's *total* weight equals the authored
  number. `rollGun()` does the two rolls (which gun, then which variant); `rnd` is
  injectable so a probe can seed it instead of hoping.
  - `render/gun-catalog.ts` is **render metadata only** — it must not grow a price or a
    grade. Two catalogs is the drift §4.3's stage grid already taught us about once.
  - ⚠ **`Gun.contentId` is new and old saves do not have it.** `loadSlot` spreads
    `...loaded`, so a pre-T46 gun loads with `contentId: undefined` and **TypeScript does
    not catch it** — the spread is typed `GameState`. It is repaired deterministically to
    the catalog entry whose `family` matches the placeholder, never randomly, so reloading
    the same save gives the same guns.
  - ⚠ **A constant that is declared and documented but never used is worse than no
    constant.** `RUST_VALUE_LOSS` sat in `GameEngine.ts` with its formula written into
    `types.ts`, while `gunValue` computed `1 - gun.rust` — so a fully fouled gun sold for
    exactly **$0** instead of the documented 20%. Nothing failed loudly; the economy was
    simply wrong. When a doc comment states a formula, grep for the constant.
- **The warehouse draws the REAL gun models (T38/T46).** `loadGunGlbs()` loads all 17
  catalog GLBs *plus* the three placeholders, keyed by `glb` stem; `makeGunProp` resolves by
  `Gun.contentId` and falls back to the placeholder family for a legacy gun or a failed
  fetch. Physics half-extents are **measured from the resolved GLB's bounding box**, not a
  table — a three-entry table cannot express 17 guns.
  - ⚠ `GLTFLoader`/`clone(true)` **shares materials**. Tinting fouling on one clone would
    tint every gun drawn from that GLB, so materials are cloned per gun instance.
  - ⚠ `done()` clears `gunMeshes` and they only return on the next `sync` — with 20 GLBs
    that window is long enough to pop.
- **Fouling appearance lives in `src/render/gun-fouling.ts`** — pure data, no Three.js, so
  it can be probed headlessly. One rust number in, a per-material look out, three stages.
  Tints are *multiply then lerp*: a multiply alone cannot produce the orange of rust, and a
  lerp alone turns a near-black polymer the same brown as everything else.
- `src/render/` owns a Three.js scene: warehouse rooms, guns, rodents, holsters, first-person controller (pointer lock)
- Renderer subscribes to engine events/state for entity sync (spawn rodent → add mesh; contaminate gun → change material/overlay); issues commands for player actions (pick up, clean, photograph, collect holster)
- **Canvas lifecycle proposal:** create/destroy the WebGL context on warehouse enter/exit rather than keeping it alive across screens (avoids context-loss hazards and frees GPU for the DOM-heavy trading screen). Trade-off: scene re-init cost on switching — acceptable given switching will be occasional early on.
- **The warehouse's GLB models are preloaded at boot, not on entry** (`src/render/glb-cache.ts`).
  The boot's loading screen fetches and parses the four GLBs (cot + three guns) into a module-level
  cache while its dot bar sweeps; `WarehouseRenderer` consumes the cache (`takeGlb`, consume-once)
  so the props are instant on entry, falling back to loading them itself on a cache miss (so
  `?modern=1`, which skips the boot, still works). The cache lives in `render/` — the boot imports
  *down* into it, honoring the no-`app`-imports rule — and the parse reuses what the renderer would
  have done, so preloading adds no work, it only moves it earlier behind a progress bar. General
  rule: **an asset a screen will certainly need is fetched while the player watches a progress
  bar, not while they wait on the screen itself.**
- Rendering is _presentation only_ — authoritative positions/values live in engine state; renderer interpolates for smoothness
- Steadiness/sway (photo mechanic) and health/dirtiness effects are engine-computed; renderer just reflects them
- **Post chain + perf overlay (prototype):** the warehouse renders through an `EffectComposer` — `RenderPass` → `SSAOPass` (contact darkening) → `RenderPass` (overlay layer: viewmodel + stink, `clear=false`) → `OutputPass` (tonemap/sRGB) → `LensGrainShader` `ShaderPass` (barrel bend + edge-weighted CA + animated coloured grain, last so it lands on the finished image). Three things that are easy to get wrong here: **(a) grain added BEFORE `OutputPass` is clipped at both ends** — a fixed linear delta can only go positive in blacks and negative in whites, so grain survives only in mid-tones and the dark corners and the fluorescent panels come out clean; it has to be added in display space. **(b) The CA must be weighted by the same curve as the distortion** or it reads as a glitch instead of glass — a uniform CA puts the same fringe in the middle of the frame as at the corner. Both terms share `w = r2*r2*4.0`, which is 0 at centre and 1 at a corner (⚠ `dot(c,c)` is 0.5 at a corner, so the normaliser is ×4, not ×16 — the first version said ×16 and claimed 0..1 while actually reaching 4, which made the corner bend 24% instead of 6% and pushed CA to ~23 px). **(c) `res` for the grain must be the DRAWING-BUFFER size, not the CSS size**, because `RES_SCALE` changes one without the other; a region measured in CSS pixels against a 640×400 buffer reads as out-of-bounds black. **(d) A barrel-distortion UV must be re-centred, or it samples one quadrant.** `c = vUv - 0.5` is
 centre-relative, so `c * (1 - fisheye * w)` is still in **[-0.5, 0.5]** and is not a valid UV.
 Every sample landed in one quadrant and `CLAMP_TO_EDGE` smeared that quadrant's edges over the
 other three. The fix is `vec2 d = c * (1.0 - fisheye * w) + 0.5;`. **This hid the grain and the
 CA for a whole review cycle, and it survived because the screenshots looked _plausible_** — a
 smeared dark warehouse reads as a dark warehouse. Verify a post pass by checking the frame still
 contains the _whole_ scene correctly placed (walls, ceiling and floor all present), not by
 checking that it looks nice.
 **(e) The canvas ratio and the scene ratio must be set separately.** Grain and CA are
 per-pixel effects, and rendering them into the half-res scene buffer means a 2x bilinear
 upscale smears them — that is the whole reason the grain looked soft. `RES_SCALE` now only
 drives `composer.setPixelRatio()`; `renderer.setPixelRatio()` is the native device ratio
 (capped at 2). The last pass therefore composites at native resolution while sampling the
 half-res scene buffer, so geometry stays crunchy and the effects stay sharp. Consequence:
 `setResScale()` now changes the SCENE only, and the grain `res` uniform is keyed to CSS
 pixels (`GRAIN_CELL_CSS`) rather than the drawing buffer, so grain does not change size
 between a 1x and a retina display. **(f) `grainScale` is NOT a strength control.** Tried as a
 way to boost grain without touching the CA; over a flat carpet the sd measured 0.0249 at
 scale 1.0, 0.0248 at 0.6, 0.0248 at 0.4 — cell size changes the grain's _character_, never
 its amplitude. Amplitude (`grain`) is the only strength lever the pass has. Related: gauss()
 is Irwin-Hall n=3 scaled to [-0.5, 0.5], so its sd is 0.167 — **`grain` x 0.167 x 255 predicts
 the measured sd in /255**, which is a cheap way to pick a value instead of guessing (0.26 ->
 8.8/255, measured 8.8).
 Two scene-side gotchas worth keeping, both found on the front door: **(i) `metalness` with
 no environment map renders nearly black.** The scene has no envMap, so the push bar at
 metalness 0.85 came out as a dark grey stick — the opposite of stainless. Capped at 0.35 with
 a light base colour; anything "metal" in this warehouse is a fake and should be lit like one.
 **(ii) Glass in front of a wall reads as a panel ON a wall**, not as a door OUT of one, so
 glazing an exterior door means cutting the wall and building an exterior. The east wall is now
 split by `addFrontWall()` instead of `addWall()`, because `addWall()` derives a swinging leaf
 and two room signs from its doors list and the exit wants neither. `addFrontWall()` pushes an
 _invisible_ collider for the gap — leaving the building stays an interaction (`exitOutside`,
 T06), and room containment stops at `ROOMS.x1`, not at the wall.
 **(iii) `scene.fog` applies to `MeshBasicMaterial` too, so an interior mood effect leaks onto an
 unlit exterior.** `applyDoorEscalation()` repaints *both* `scene.fog` and the clear colour toward
 `0x4a1010` once the player is within 5.5 m of the front door — and "unlit" only means it ignores
 *lights*, not fog. So the greenscape outside was tinted sickly red at exactly the moment the
 player stood at the door looking out of it. Every exterior material now carries `fog: false`. The
 general rule: an exterior built as flat unlit geometry is still inside the scene's fog, so any
 global atmospheric effect has to be opted out of deliberately.
 **(iv) A FLAT backdrop cannot cover an oblique sight line — the sky had to become a sphere.**
 The exterior sky was a plane, with a comment claiming "the doorway never frames its edge". That
 was true head-on and false at a slant: a plane's projected area shrinks to nothing as the view
 goes grazing, so standing 1.4 m from the door and looking mostly north (heading 014°) sent the
 ray out past the plane's edge onto the clear colour — which the escalation has just painted
 `#421417`. **That red is the bug**, reported across three review rounds as "the red is still
 there". Enlarging the plane (46x20 -> 140x44) did not fix it; it only moved the edge out. The
 sky is now `SphereGeometry(55)` with `side: BackSide`, centred (20, 0, 4): a closed surface
 covers every direction instead of a cone of them. Radius and centre are bounded two ways — the
 far inner surface must stay inside the camera's 100 m far plane from the worst corner of the room
 (40.4 + 55 = 95.4), and the sphere must *enclose* the room or the camera ends up outside it
 looking at a BackSide-invisible exterior.
 **(v) Test a backdrop hole at the pose the reporter is actually in, not at poses aimed at the
 subject.** The magenta test — force `setClearColor(0xff00ff)` and stub out the escalation, then
 count magenta pixels — returned ZERO across eight poses, and I wrote into a commit that the
 backdrop had no holes. Every one of those poses *aimed at the door*; the reported pose looks
 mostly north while standing beside it. Re-run at the reporter's exact `x/z/yaw/pitch` and the
 same test returns 457. **A debug readout of the reporter's own pose is worth more than eight
 poses of my guessing** — which is what the G overlay is for.
 A sphere also costs nothing to check for leaks: the room's ceiling, walls and floor all enclose
 the camera, so it cannot appear indoors anywhere except through the doorway.
 Two gotchas hit earlier in the prototype: (1) `SSAOPass` as the _first_ pass alone renders a black screen with no console error — an explicit `RenderPass` at the head is required (cost: the scene draws twice per frame; swap to `GTAOPass` if perf complains). (2) With a composer, `renderer.info` auto-resets per pass, so draw/tri stats read from the last fullscreen quad — set `renderer.info.autoReset = false` and `reset()` once per frame. Debug aid: the `` ` `` (Backquote) key toggles a perf overlay (fps/frame-time + sparkline, phys step EMA, body count, draw/tri counts); `debugPose()` positions the camera for headless screenshots without pointer lock.
- **The warehouse renders at half resolution, upscaled nearest-neighbor — crunchy on purpose
  (`RES_SCALE` in `WarehouseRenderer.ts`).** The scene, SSAO and the post chain all draw at this
  fraction of the CSS resolution and `#warehouse-canvas` upscales with `image-rendering: pixelated` —
  both the retro look (it matches the DOS/splash chunk) and a large perf win, because Firefox in
  particular is fill-rate bound. `antialias` is **off** for the same reason it would be useless here:
  with an EffectComposer the scene renders to non-multisampled targets and the final pass is a
  fullscreen quad, so MSAA only cost a multisampled default framebuffer. The composer's pixel ratio
  must track the renderer's (`setResScale` sets both), or SSAO/post stay at full res and the cut buys
  nothing. Tune live: `__warehouse.setResScale(0.7)`. Remaining heavy levers, deliberately untouched
  because they change the look: the 2048px soft shadow map and SSAO itself (now 4x cheaper at half res).
- **Audio (aspiration — research needed):** spatial/positioned audio for warehouse ambience and delirium phantoms (DESIGN.md §4.8) — phantom chimes should come _from_ their source device/location. Three.js provides `AudioListener`/`PositionalAudio` over the Web Audio API natively, so a baseline exists; research whether that suffices or helper libs are needed. Note the canvas-lifecycle proposal above interacts with audio: a destroyed/recreated context must also tear down/rebuild the audio graph.

**Room locks are derived, not stored.** Storage / Photography / Cleaning-Mod start locked and
open at savings thresholds (DESIGN.md §4.2). A lock is
`state.accounts.savings >= threshold` — a pure function of state the engine already owns, so
there is no second copy of progression to keep in sync and no migration when a threshold moves.
The short-sell gate (`GameEngine.shortSell`, T23) and the after-hours gate (`GameEngine.afterHours`,
T26) read the ladder the same way — a threshold in `progression.json`, derived on read — so they
join the pattern rather than extending it. Two gates on one rung stay **two keys**, not a shared
constant: they are the same ladder today, and the numbers are free to diverge after playtest.
This also resolves a question the door work left open: the renderer's door state is
renderer-local _because nothing reads it_, and a locked room looks like exactly the case that
would change that. It doesn't — the **gate** is derived from engine state while the **leaf**
stays cosmetic. Doors only move behind the engine if something has to **path around** a closed
one, which nothing does yet.

**Zone geometry the engine places things into is engine-owned; the renderer draws from the same constant.**
The auction staging patch (`OUTGOING_ZONE`) used to live in the renderer, while the engine's
stage-slot grid was typed in from an _older_ map — back when the sale floor was a zone inside the
work room. When Outgoing became its own room the two copies drifted: staged guns landed on the
typed grid (the main work room, by the dock wall — a visible teleport) while the green patch stayed
in the new room. Fix: `OUTGOING_ZONE` moves into `GameEngine.ts` beside `DELIVERY_ZONE` (the
engine must not import three.js), the stage grid is **derived** from the patch's extents
(`STAGE_COLS` / `STAGE_X0` / `STAGE_DX` / `STAGE_Z0` / `STAGE_DZ`), and the renderer imports the
patch and re-exports it so existing import paths keep working. The general rule: one world-space
rectangle, one owner, everyone else draws from it — never two copies. Regression: test-rules §13
asserts every staged gun's (x, z) falls inside the patch, asserted against the patch rather than
typed numbers.

**A nearness the player causes must be recomputed from position, not from a state event.**
The HUD's "what is in reach?" was a component signal refreshed in `onState()` — the handler the
engine calls when something changes. But walking changes nothing the engine is told about, so
the signal was whatever was in reach when it _last_ happened to fire. Picking a gun up and
dropping it fired one; walking away fired none; the stale value survived, and E then "put down"
a gun from across the room — the game kept a memory of holding something it no longer had.
Fixed by having the renderer publish nearness from its own loop (`onNearbyChange`, fired only
when the target's identity changes), so the on-screen prompt and the key handler read one answer
that tracks the camera. The general rule: **a derived value with a continuously-changing input
belongs to the thing that sees that input change**, not to the event bus.
A corollary from the E-consign clarity pass: a prompt must not _vary_ with a
continuously-changing input either. The HUD repaints on state and nearby-identity
changes, so a facing- or sub-position-dependent hint ("E consigns if your drop spot
lands on the patch") went stale between repaints and promised E what E no longer
did — turning away from the sale-floor patch still read "Press E or F — stage" while
E had reverted to drop. Prompt inputs stay identity- or room-based; the sale floor's
`stage` nearby kind is room-based for exactly this reason.

**A MODE that changes what is drawn must pose it itself; `sync()` is not a per-frame thing.**
The photo station moves the gun out of the player's hands and onto the photo table, and the pose
was written inside `WarehouseRenderer.sync()`'s gun loop. `sync()` runs on **engine state events**,
not on the render frame — and in the warehouse the clock is frozen (`tick()` is gated on
`deskLive`), so opening the station produced **no event at all**. The station opened, the viewfinder
snapped onto the table, and the table was empty: the gun stayed on the floor with its mesh
`visible = false` because it was `carried`. Fixed by extracting the per-gun transform decision into
`syncGunPose(gun, group)` and having `setPhotoSubject()` call it for the subject and the carried
gun. Same shape as the nearness rule above — **the thing that causes a visual change owns applying
it**, and an event-driven sync is a thing you must not lean on for a change you just made.

**Deriving a prop's resting height from its bounding box is done ONCE, upstream, and re-deriving it
downstream measures the wrong thing.** `makeGunProp` already snaps every gun model so its bbox
underside sits at the group's origin (`clone.position.y = -bb.min.y`, then a uniform `GUN_SCALE`),
which is the right place for it — the origin convention varies per GLB and the floor needs it too.
The photo table then measured the box *again* to "rest on the surface", but by then the group also
carried whatever else had been added to it (fouling debris), and a Mossberg's box reached **0.5 m
below its own underside** — so the gun was lifted clean off the table and hung in front of the
backdrop. The table height is just `PHOTO_TABLE_TOP`; the model's origin already IS its underside.
The rule generalises: **a normalisation applied at construction is an invariant, not a suggestion —
re-measuring it later measures everything else that moved in.**

**A hidden target is a target the player cannot learn, so make it a property of the ROOM.** The
photo station's focus ring used to hash the gun's id and hide the sweet spot inside it. That is not
a lens behaviour, it is not visible on screen, and it could only be learned by failing a shot and
being told which. Focus is now a function of the camera's **distance** to the subject — a ring that
maps 0..1 to 0.6–7 m logarithmically, graded in octaves off the measured distance — and the distance
comes from the renderer, which owns the subject's position. Two things fell out for free: the knob
is no longer blind (the lens shader draws the defocus, so the player scrolls until it snaps, exactly
as on a real camera), and it now **ties focus to WASD**, because stepping in throws the ring out.
The general rule: **a tuning target the player cannot see belongs to a system they can observe.**

**A hazard shorter than a blink is not a hazard, it is a lottery.** The photo room's failing tube
stepped every ~143 ms, which reads as a flicker and is ignorable: every dark moment is over before
the player could act on it, so the correct play is to press the shutter and hope. A second, slower
layer — a ~1.15 s cell sitting under the flutter — makes the room dim for a *stretch*, so the meter
drops and stays down and the player has a decision (slow the shutter and take the smear, or wait).
Measured over 60 s: darkest whole second 0.16, brightest 0.94. **If a random hazard cannot be
reacted to within its own duration, it is not difficulty — extend the duration or remove it.**

**A blur has to be measured in the units the player sees, or it is a second opinion about the
first.** The photo station's motion smear used to be `motionSmear(shutterIdx, tremor)` — a magnitude
built from two inputs that have nothing to do with each other, gated on `rig.sway` so a tripod
switched it off entirely. It "felt disconnected" because it was: the number could not be checked
against the picture. It is now `exposureTravelPx(pxPerSec, shutterIdx)` — **how far the image
travelled while the shutter was open, in pixels** — measured every frame off the camera's own aim
(`focal = (height/2)/tan(fov/2)`, low-passed ~170 ms) and clamped to 220 px. The mouse, the posture
settle and the hand tremor all land in that one number without the measurer knowing about any of
them, and the **grade reads the same getter the shader does**, so the preview and the score cannot
disagree. Two consequences worth keeping: the `rig.sway` gate came off (the tripod's benefit is that
the tremor stops *moving the frame*; gating on top of it also killed the smear from the player's own
pan, and a tripod does not freeze a pan), and **a camera snap is not motion** — `aimAtPhotoSubject`
now calls `resetCameraMotion()`, or the frame after the station opens measures the jump and smears
the first half-second over a camera the player never moved.

**One fact that two CSS rules depend on is one SCSS variable, and the axis has to match.** The
viewfinder mask knocks everything outside its window to pure black, and the station card is sized
and placed independently — so when the mask went back to 13%/18% and the card's clearance went to
`padding-bottom: 2vh`, **88 px of the review card was under the black**: `BEST CASE` printed and
`VALUE` did not, and the card's own border stopped mid-box. Two separate bugs in one number. The
inset is now `$vf-inset-v: 13vh` / `$vf-inset-h: 18vw`, and the clearance is
`calc($vf-inset-v + 1vh)` derived from it — and vh/vw rather than %, because `.viewfinder` is
`inset: 0` so the numbers are equal, but **a percentage `padding-bottom` resolves against WIDTH**,
which is why the old percentage would have cleared the wrong axis anyway. **A black mask is not an
overlay: anything under it is not dimmed, it is gone.** The screenshot showed it; the assertion that
keeps it fixed compares the card's bottom to the window's bottom edge.

**A stand-in that imitates a readout is a second opinion about it, and it is worse than no
stand-in.** The review print used to be a CSS gradient with `blur((1 - quality) * 6)` and a
`brightness()` on top — a fake picture standing in for a real one, plus a filter standing in for
the grade. Both are now gone and the print is `grabFrame()`, the render canvas read at the moment of
the shot. The filter was the instructive half: **the frame it was copying is already defocus-blurred
by the lens shader and already exposed by the very shutter the grade is computed from**, so the
filter blurred an already-blurred frame by a fixed amount that had nothing to do with *why* the shot
lost points. A 58% and a 90% shot got the same 6px. The general rule: **before imitating a value,
check whether the thing you are imitating is already in the picture.**

**A capture has to be cropped to the frame the player was looking through, and that frame's size
belongs to the stylesheet that draws it.** The viewfinder mask is a CSS `::before` inset, and the
photograph is a copy of pixels — two owners of one rectangle. `grabFrame()` reads `--vf-inset-v/h`
back off `.viewfinder` (the same two variables `::before` is inset by) rather than typing 13%/18% in
TypeScript, so the print cannot drift out of register with its own frame. Note the black surround is
**not** part of the room: it is over the eyepiece, and a print that included it is a picture of the
screen. Two supporting rules that cost a probe each: a key handler runs *between* frames, so reading
a WebGL canvas from one needs `preserveDrawingBuffer` or it returns blank — which is indistinguishable
from "the photo did not capture", the exact bug being fixed; and **a capture that cannot be read must
still be visibly a capture** (`.print.blank`), because an empty `<img>` collapses and the review looks
like it lost its picture with no explanation.

**A cap that reads exactly like a dead key is a defect, whichever way you resolve it.** The tier-1
film budget refused the fourth shot with a toast, which is correct behaviour and completely
indistinguishable from SPACE not working — it cost a playtest report ("space is NOT working in my
test") and two probe rounds before anyone looked at the budget. It is now suspended behind
`PHOTO_SHEETS_ENABLED = false`: a FLAG, not a deletion, because the budget is a design decision under
review (T69 Q7) and the arithmetic, the constant and the card's sheet row are all still correct.

⚠ **This supersedes the first resolution, which was a debug override** (`debugUnlimitedSheets` →
`GameState.unlimitedSheets` → a 🎞 row in the debug panel). That was the right shape for an override —
a field on the state that the simulation honours, rather than a number written behind its back — and
it was **deleted again** the same day, for the reason recorded elsewhere in this file: an override of
a branch the simulation never takes is a dead control, and a dead control in a debug panel is the one
place a tester trusts most. **A toggle whose flag has no reader is worse than no toggle**, so the
switch is the constant and the panel row comes back with it.

What is genuinely lost while the budget is off, and is written down so it can be argued with later:
the review screen's value estimate stops being a decision. `gunValue` is deterministic in `photo`, so
unlimited retakes is "re-shoot until it stops moving" with nothing to weigh against the sheets spent.

### 4.4 Test tiering — targeted before end-to-end

The warehouse smoke suites are slow because movement is `dt`-scaled under swiftshader: a
walk assertion needs 7–16 s of wall clock, and `smoke-t01` spends **41.5 s across 7 held
keys** plus ~17 s booting. Bolting new assertions onto a suite that slow makes every future
change pay for it, so the tiering rule is:

1. **Geometry and state are read, never walked.** Anything the renderer can answer from a
   database — a leaf's orientation, sign faces, collider extents, swing direction — gets a
   device fixture and an instant assertion. `blockedAt(x, z)` replaced "hold W for 9 s and see
   if you got stuck": the walk only proves the player _arrived_, while the query proves the
   wall is _there_, and it can sample the whole doorway instead of one point.
2. **Teleport, don't traverse.** `debugPose()` for setup; reserve held keys for the one
   thing only a walk proves.
3. **One end-to-end proof per mechanic, not per assertion.** `smoke-doors.mjs` carries the
   22 door assertions in ~54 s (mostly boot); `smoke-t01` keeps a single
   "walk through an open door" and dropped the other ten it had been duplicating.
4. **A fixed sleep on an animation is a flake.** Poll the fixture until it settles
   (`t === 0 || t === 1`) rather than sleeping a guessed duration — one door measurement
   came back at `t=0.68` and failed a perfectly good swing.

Two assertion-shaped traps found the hard way, both of which produced a suite that passed
while the code was broken:

- **Assert the mapping, not the multiset.** The door-plate check compared the two face
  texts as a sorted set, so reversing which face said what changed nothing and the A/B break
  still went green. Key expectations _by face_.
- **Don't re-derive an ordering the fixture already fixed.** `doorState()` returns
  `[along, across]` in the leaf's own terms; re-indexing it by `axis` in the test made five
  of six checks nonsense.
- **A negative assertion is worthless until the positive case fires.** `smoke-speaker.mjs`
  checks that `silent` mail makes no beep, and the first version passed with the gate deleted:
  the bill was held at `nextFireMs = Infinity` (the player was still in debt) and `debugBillNow`
  had refused anyway because `deskLive` needs a listed asset, not just an open desk. Nothing
  fired, so "no beeps" was true of an empty room. Any assertion of the form _this must NOT
  happen_ has to print the dispatch result and prove the event would otherwise have occurred —
  here the suite asserts the bill email really landed before asserting it was quiet.

- **A fixture is a claim about the world, so derive it or assert it.** Six suites went red at
  once after the layout rework and read like six product bugs; all six were fixtures. The
  claims they had quietly made: a loose gun exists at run start (crates are sealed until
  opened), the clock is running (`deskLive`), the desk is at a typed coordinate (it moved),
  the door in front of you is shut (`toggleDoor()` shut the open office door and the walk then
  failed on it), the nearness tiers are measured from the interact point (they are measured
  from the doorway 1.2 m past it, so "tier 2" stood in tier 1), the modern topbar is on screen
  (DOS is the default), and day 1 brings one crate (DESIGN.md settled three). Two fixes, both
  durable: **suites read geometry off the product** (`WarehouseRenderer.benchAt/photoAt/cotAt/
deskAt/doorAt/doorPropAt/doorTiers`, `GameEngine.deliveryZone`) so a moved map cannot stale
  them, and **a suite asserts the preconditions its conclusions rest on** — `smoke-t04` now
  prints "the guns under test are loose" and "the desk is live", because without those two
  lines its headline assertion ("carried gun fouling frozen", `delta=0`) was true of seven
  frozen objects and would have kept passing with the rule deleted.
- **A gate you can remove is one the player's own gesture already paid for.** Pointer lock needs transient activation, which reads like a reason to gate entry behind a click — but every route into the warehouse *is* a click or an ENTER on another screen, so the activation is still live when the view mounts and `requestPointerLock()` succeeds there. The arrival card was never teaching anything; it was a second door in front of a door. What is left is the failure case: request on mount, and if the lock has not landed after a grace period, put up the card that says what to do. The click-catcher stays (the re-request needs a target) but drops its dim when it has no card, since a dimmed screen with no card on it reads as "still loading". **This is unverifiable headlessly** — headless chrome grants no lock at all, so every probe sees the fallback path. A real browser is the only acceptance test.
- **An arrival animation needs its own easing constant.** Standing up from the desk reuses the crouch eye-height ease, which is `dt*12` — a snap, and correct for tapping C. At that rate the rise reads as a camera glitch, not a person standing. The rise gets a slow constant and **hands the fast one back once it lands** (an exponential never arrives, so it is declared over on proximity); leaving the slow rate on would silently make the crouch key mushy for the life of the visit.
- **A stub that is shaped like the thing it replaces is worse than one that fails loudly.** Three
  suites stubbed the pointer-lock gate with `window.__warehouseHud.locked = () => true`. That
  *worked* — `locked` is a public signal, the template calls `locked()`, and a plain function is
  call-compatible with one. What it also did was delete the signal: `this.locked.set(...)` became a
  `TypeError` for the rest of the page's life. Nothing noticed because headless chrome never grants
  a lock, so nothing ever called `.set`. The fixture looked like it stubbed a gate and was really
  removing a field. Use `.set(true)`, which is the same stub and keeps the object intact.

- **A pose is a claim about _ranking_, not just position.** `smoke-t14` walked a locked doorway
  and went red on roughly a third of runs with `[E] PICK UP CRATE` at a door: `nearby()` ranks a
  loose package **above** a doorway, crates spawn at random inside the delivery zone, and the
  Storage doorway sits on that zone's edge (2.0 m from it against a 2.5 m reach). Opening the
  crates does not help — the guns and trash they leave rank above the door too, and moving
  `pkg.x/z` does nothing at all, because an unopened crate is a physics body and `nearby()` reads
  `physPos`, not state. The durable shape: **the suite picks its pose by distance, reading both
  the zone (`GameEngine.deliveryZone`) and the reach (`WarehouseRenderer.interactRange`) off the
  product**, then asserts what the pose resolved to. A coin-flip fixture is worse than a wrong
  one, because it trains you to re-run instead of read.

Every new assertion here gets an A/B: break the renderer, watch it fail, restore. A
green suite that cannot fail proves nothing. Three ways an A/B has caught an assertion that
proved nothing on the spot: an assertion written against an **empty** row could not see a
newly bound key (there was no symbol to list — it had to move onto a listed row, where the
observable is the status line), "the named slot was honoured" was indistinguishable from
"the first empty slot" on a two-slot desk until a **taken** slot was asserted too, and a
migration test that called `engine.save.load(11)` and then asserted on `engine.state`.

- **`save.load()` only reads. Only the `loadSlot` command replaces `engine.state`.**
  `SaveSystem.load()` is a pure reader that returns a migrated state; the engine assigns it
  inside `case 'loadSlot'`, which is also where the per-field defaults for new fields live
  (`marketRegime ?? null`, `lastLiquidation ?? null`, …). A test that writes an old-shaped save,
  calls `save.load()`, and asserts on state therefore passes **without loading anything** — the
  assertion was checking the pre-existing field. This sat green through the whole regime arc and
  was only caught by a *new* round-trip test failing for the opposite reason. The rule for
  migration tests: dispatch `loadSlot`, and assert both that it was `ok` and that a field which
  would be `undefined` in the old save is now the default.


### 4.5 Angular ↔ Engine bridge

- Thin facade services (`EngineService`, `TradingFacade`, `WarehouseFacade`) wrap engine events into signals for components
- One place converts engine events → notifications/toasts (later: smartphone notifications reuse this path)
- **Gotcha (hit in prototype):** engine state is mutated in place, so components must NOT read it through a `computed()` that returns the state object — the computed's `Object.is` equality check sees the same reference and never notifies consumers (UI silently freezes). Pattern used: components read state through a plain method that bumps on a `version` signal (`s() { this.engine.version(); return this.engine.state; }`). If we later move to immutable state updates, computed snapshots become safe.
- **Diegetic beats a floating notice when the screen already has the context.** The engine emits `toast { message, tag? }`; the shell hides tagged toasts in the DOS view (`DOS_HANDLED_TAGS` in `app.ts`) because the desk draws the same news inside its own chrome — a broker notice in the POSITIONS panel, a red margin-call line on the bar. The rule for adding a tag: only when some screen has an in-context replacement; an unhandled tag is a floating box again. Content authors set it per effect (`"tag": "close"` in `rules.json`), so this is a content decision, not a code one.
- **An explanation must outlive the moment it is needed.** `GameState.lastLiquidation` ({ reason, atMs, realized }) exists because a toast is the wrong shape for "your positions vanished" — the player needs it while they are still confused, and across a reload. It is scoped by in-game *date*, not by a timer, so "what happened today" is answerable all session and gone by tomorrow. Note the realized figure is the liquidation's own delta, captured before/after, not `realizedPnl` (the running total).
- **Debug state is reported where debug state lives.** `marketRegime` is on `GameState` (so it survives a reload and can expire on the next price step) but is read out **only in the debug panel** — the always-visible bars carry player state, not dev state, so putting `· BULL RUN` on row 23 would break that rule. Same reasoning as the `LV. n` chrome change: a bar column is a promise that the thing shown belongs to the player.
- **A trend the simulator cannot produce has to be added as a bias, not a replacement.** `updatePrices()` is a random walk with no momentum, so a debug "bull"/"crash" adds `±REGIME_BIAS` to each tick's drift instead of overriding prices. Bias-plus-noise keeps the chart honest and makes the outcome arrive on an unpredictable minute; a scripted override would make every crash identical and every test meaningless. Note the unit: prices step once per **in-game minute**, which at `INGAME_SPEED` is also one real second, so `SIM_MS_PER_GAME_MINUTE = GAME_MINUTE_MS / INGAME_SPEED` is the same 1000 for both the deadline and the readout.
- **Derive debug clock jumps from the calendar, not from the epoch.** `debugJumpToClose` searches forward for the next business day's 16:00 rather than subtracting from `BASE_GAME_EPOCH_MS`; the epoch is a Monday morning and a run can be any number of days in, so a hardcoded offset lands on the wrong session after a weekend. Jumping still fires the bill scheduler for everything that came due in between — that is what the clock does, and it is why the button is not the way to test bills.
- **A notification channel has to be verified in every view, not just the one it was built in.** The engine announced margin calls and forced liquidations through the toast bus the whole time, and the shell rendered `.toast` only under `@if (!dosView())` — so in the DOS view, the one players use, every engine message was silently dropped. The symptom read as a missing feature ("I just lose my position") rather than a missing renderer. The DOS view now renders **no** toast at all: untagged messages go to the terminal's own status line (row 24), tagged ones already have a screen that says them in context. When adding a view, grep the shell for `!dosView()` / `dosView()` gates and check each one is still true of the new view.
- **A fact the renderer owns has to be raised as an event, not polled — `doorOpened`.** Door open/closed is `DoorLeaf.open` on the renderer; the engine's whole door vocabulary is *rooms* and their ladder thresholds, so nothing could observe a doorway being swung. `toggleDoor()` now returns whether the leaf went `closed → open` and the component dispatches `{ type: 'doorOpened', door }`, which raises `{ trigger: 'doorOpened', door }`. The trigger carries no state: **the event *is* the fact**, and "first time" is the rule's persisted fire state (`once: true`), so no per-door flag and no save-format change. Polling instead ("is the Storage door open?") would need door state in `GameState`, persisted, and would still not answer *when* it opened. The key is the doorway's two room names sorted and joined with `|` — computed once at door creation from the `roomAt()` labels either side of the wall, exposed as `WarehouseRenderer.doorKey(id)`, so content names a door without knowing wall coordinates and an unsorted hand-typed string matches nothing rather than half-matching. **Consequence worth remembering: an unrecognised door key is silent.** The door opens, no rule fires, nothing errors — so the shipped rule's key is pinned by a test that asserts `rules.json` contains it.
- **An event the engine raises must not be the thing that knows how to draw it.** `modal { id: string }` is an effect that writes `GameState.modal`; the engine never renders. `MODAL_CARDS` in the warehouse component maps id → card builder, and an **unknown id draws a named unknown-card** instead of nothing — a content typo that raises no card is indistinguishable from a rule that never fired, and the player is left staring at a door. Modals are one-at-a-time and **never restored by `loadSlot`**: a card that came back after a reload would have no idea how the player got there and, being `once`, could never be raised again to explain itself. A door opening also has to **release pointer lock**, because the click that dismisses the card would otherwise be swallowed by the lock — same trap as the gate card, one layer up.
- **`markSeen` existed and was removed.** The warehouse gate card was originally latched by `dispatch({ type: 'markSeen', flag })` — a one-shot-UI-state command, on the theory that the engine should own the memory of what the player has been told. Once `doorOpened` + `modal` landed, every caller was gone and the command survived only in its own tests, so it went with them. The lesson that survives: **a UI one-shot is a trigger-plus-rule, not a flag the view sets.** Writing `state.flags[…] = true` from a component is worse still — it bypasses the trigger vocabulary entirely and can never be observed by content.
- **A modal inside a click-catching overlay still loses the paint order to the HUD unless it says so.** The warehouse gate card lives in `.click-to-play` (`inset: 0`, the pointer-lock catcher), which sits *below* `.dos-hud-grid` (`z-index: 10`) so HUD hit regions keep taking clicks. That held until the card grew one row: centring moved its top edge up and the title slid under the STATUS panel, so the card looked like it had no title and nothing errored. Fix is a `z-index` on the card, not on the overlay — `.click-to-play` is `position: absolute` with `z-index: auto`, so it establishes **no stacking context** and the card's z-index escapes to the root. Raising the overlay instead would have blocked every HUD hit region whenever the lock is dropped. General rule: an overlay that has to stay a click catcher is no reason for its children to paint last — give the children the z-index.
- **Bind overlay content as a string signal when its host lives inside an `@if`.** The gate card is `[innerHTML]="gateCard()"`, not a painted `<pre>` behind a `ViewChild`: the overlay is re-created every time pointer lock drops, so an imperative paint has to race change detection to find the new node. `Term.toHTML()` emits only `<span class="fN bN">`, so it survives Angular's sanitizer and the palette classes are global (`dos-crt.scss`, deliberately unscoped).
- **Overlay stacking inside `.content` is DOM order, and the terminal is opaque.** A notice placed before the screen element in `app.html` paints underneath it and vanishes without an error. Anything that must sit on the glass goes after the `@switch`. (The DOS toast that prompted this rule is now gone entirely; the lesson still applies to `crt-flash`, which is an overlay in `main`.)
- **An exit animation belongs to the component that is leaving, not to a watcher on the new state.** The desk's CRT power-off is played by `TradingDosComponent` on its own host element *before* it dispatches `goToWarehouse`. A shell-level `effect()` on the phase crossing fires after Angular has already unmounted the desk, so it would animate the *arriving* screen — and with `animation-fill-mode: forwards` on a collapse-to-zero-scale that leaves the warehouse invisible. The same reasoning does **not** apply to the arrival (`crt-expand`), because the arriving screen is mounted by the time the effect runs; the two directions are asymmetric and that asymmetry is the load-bearing part.
- **A scaled element cannot host its own glow.** `scaleY(0.006)` flattens children with it, and compressing dark text vertically makes it *fainter* rather than brighter, so the bright scanline of a CRT power-off is drawn as a sibling overlay on the unscaled ancestor, driven by an `output()` from the leaving component. Same trap as CSS `filter` on a parent.
- **A phase switch REMOUNTS the screen, so a "once" latch that lives in the component is not once.** `app.html` `@switch (s().phase)` destroys `TradingDosComponent` on `goToWarehouse` and builds a fresh one on `returnToTrading`, so every component field is back at its initialiser. The end-of-day note (`trading-day-done`) was latched in a component field and keyed on a flag that stays true forever (`flags['firstRegularClose']`), so the card replayed on every return to the desk — including the one after sleeping, which put "Normal trading hours are over. Come back tomorrow." on screen at 07:30 the next morning. The field was typed `boolean | null` and its own doc comment described an **adopt-the-first-frame** contract (the same one `claimSeen` uses, for the same reason: a save loaded past the event must not replay it) — **the adoption was simply never written**, and the guard `if (this.seen) return` reads as if it were. Two rules come out of it: a latch whose whole job is "did this happen while I was watching" has to snapshot the baseline on its first frame, not just test the flag; and **a comment asserting a contract is not the contract** — check the code under it. Anything meant to fire once per event belongs on `GameState` (or in a rule with `once: true`), which survives the remount; component fields are per-mount, not per-run.

## 5. Project & Tooling (proposals)

- **The test browser's settings are part of the test environment — control for them before
  believing a perf result.** A warehouse frame-rate question came down to **Safari's
  "prefer updates near 60 Hz" setting, on by default**: with it on, rAF is pinned to ~60 no
  matter what the page does; off, the same WebGL scene runs at 120 on a ProMotion panel.
  Nothing about the page could fix or detect it from inside — there is no API that requests a
  refresh rate, and no media query reports one. A throwaway idle-rAF probe (`public/hz.html`,
  since removed) measured 60 and could not distinguish "the browser is capped" from "the probe
  was too idle to earn a higher rate"; the answer was found in Safari's own preferences. The
  durable rules: **a browser-config cause is not a code cause, so check the config before
  instrumenting**, and **state the setting when reporting a frame rate** — 60 and 120 are both
  "correct" depending on it. Consequence for tuning: at 120 Hz the frame budget is 8.3 ms, not
  16.7, so a scene that is comfortable at 60 is not automatically comfortable at 120.
- **`npx ng build` greps differently from `ng serve`.** Angular prints failures as
  `✘ [ERROR] TS2345: …`, so `grep "error TS"` matches **nothing** and a broken build reads as a
  clean one. Grep for `ERROR` (and `-a`, the output is ANSI-coloured). This bit once: a type
  error sat in the dev server for a whole probe cycle while three "PASS" lines were believed.
- **`ng serve` serves a stale bundle after an edit.** Confirm the change is actually being
  served before trusting a probe — `curl -s localhost:4321/main.js | grep -c <new-symbol>`.
  A zero means you are testing the old code and every result is meaningless. Restart with
  `pkill -f "ng serve"` if it does not pick the file up.
- Angular CLI (esbuild), standalone components, signals where convenient
- Engine core in the same project (not a monorepo lib) initially — split out only if/when reuse demands it
- Engine unit tests headlessly (fake clock injection makes time-based mechanics deterministic in tests)
- Proposed libs: **Three.js** (confirmed), **lightweight-charts**; nothing else until needed
- **3D asset pipeline (prototype):** sample assets are built in **Blender via the `mcp-for-blender` MCP server** (§5.1). Models live in `prototype/src/assets/models/` and are copied to `/models/` at build time via an angular.json assets entry — fetched at runtime, not bundled. Game-content JSON stays bundled via import; meshes are runtime-fetched.

### 5.1 Blender asset pipeline (prototype)

**Toolchain:** Blender 5.3.1 + the `mcp-for-blender` addon (`uvx mcp-for-blender install-addon` installs it; enable headlessly once with `Blender --background --python-expr "import bpy; bpy.ops.preferences.addon_enable(module='blender_mcp'); bpy.ops.wm.save_userpref()"`, then relaunch). The addon's bridge listens on **127.0.0.1:9876**; safe mode via env `BLENDER_MCP_SAFE_MODE=1`. Socket protocol is `{"type": "<handler>", "params": {...}}` with handlers `execute_code` (param `code`, `bpy` in namespace), `get_scene_info`, `get_viewport_screenshot`, etc.

**pi MCP wiring gotchas (cost real time):**

- `mcp.json` lives in three places that all need the entry: `$PI_CODING_AGENT_DIR/`, `~/.pi/agent/`, project `.pi/`. Project config is ignored unless the project is trusted.
- **`exposure` defaults to `codemode`** (script-only) — set `"direct"` for first-class tools.
- **New servers/tools only register in a fresh session.** A running pi session does not pick them up, `/reload` included (verified: the session never spawns the `uvx` child process). Restart pi.
- Fallback when MCP tools aren't exposed: talk to the 9876 socket directly from a script — same capability, no pi involvement.

**Export conventions (keep):** GLB via `bpy.ops.export_scene.gltf(filepath, use_selection=True)`; units = meters; +X = muzzle direction; one joined mesh per gun; origin at the grip/base point (FPS pickup) via cursor + `ORIGIN_CURSOR`; named Principled-BSDF materials shared across builders.

**Assets so far** (all low-poly placeholder quality, render-verified):

| File                                  | Size    | Dims (m)              | Materials / notes                            |
| ------------------------------------- | ------- | --------------------- | -------------------------------------------- |
| `models/guns/pistol_placeholder.glb`  | 39 KB   | 0.217 × 0.024 × 0.126 | Gunmetal, BluedSteel, GripRubber, BrassAccent |
| `models/guns/shotgun_placeholder.glb` | 37.6 KB | 1.033 × 0.042 × 0.123 | + GunWood                                     |
| `models/guns/ar15_placeholder.glb`    | 42.6 KB | 0.892 × 0.036 × 0.203 | + ARBlack                                     |
| `models/office/cot_placeholder.glb`   | 51 KB   | 1.93 × 0.68 × 0.42    | Cot_MetalFrame, Cot_Fabric                    |

**Real gun models (tickets T29–T37, T42–T44, 2026-12-19).** Seventeen named guns plus the Storage
holster prop, same lo-fi register, `references/blender-gun-model-pass.py`. Listed shortest-first,
matching `GUN_ARCHETYPES` in `src/render/gun-catalog.ts`:

| File                                | Size  | Dims (m) × z    | Tris | Read-at-distance trait      |
| ----------------------------------- | ----- | --------------- | ---- | --------------------------- |
| `models/guns/makarov.glb`           | 30 KB | 0.149 × 0.035   | 436  | blunt slide, exposed hammer |
| `models/guns/p365.glb`              | 28 KB | 0.154 × 0.032   | 408  | micro-compact, serrs both ends |
| `models/guns/glock19.glb`           | 27 KB | 0.190 × 0.032   | 384  | slab slide, no hammer, no rail |
| `models/guns/fn_five_seven.glb`     | 31 KB | 0.205 × 0.033   | 424  | **FDE** slide + frame, dark working parts |
| `models/guns/colt_python.glb`       | 43 KB | 0.308 × 0.049   | 652  | underlug + fluted drum      |
| `models/guns/uzi.glb`               | 40 KB | 0.334 × 0.049   | 632  | shallow box, mag from the grip floor |
| `models/guns/skorpion.glb`          | 35 KB | 0.336 × 0.046   | 500  | tall wood grip, wire stock over the top |
| `models/guns/p90.glb`               | 28 KB | 0.521 × 0.068   | 368  | pale top magazine, two holes through the body |
| `models/guns/mp5.glb`               | 42 KB | 0.720 × 0.053   | 644  | long forend, near-straight mag |
| `models/guns/cmmg_banshee.glb`      | 38 KB | 0.549 × 0.045   | 552  | no stock, brace stub        |
| `models/guns/ps90.glb`              | 29 KB | 0.671 × 0.068   | 380  | the P90 receiver, 16" barrel + scope rail |
| `models/guns/springfield_hellion.glb` | 36 KB | 0.700 × 0.065 | 500  | bullpup — mag behind grip   |
| `models/guns/ak47.glb`              | 37 KB | 0.838 × 0.071   | 540  | banana mag, wood furniture  |
| `models/guns/bcm_recce16.glb`       | 39 KB | 0.885 × 0.039   | 588  | rail handguard, no CH       |
| `models/guns/mossberg_500.glb`      | 41 KB | 1.068 × 0.043   | 600  | perforated heat shield      |
| `models/guns/fg42.glb`              | 42 KB | 1.170 × 0.142   | 604  | side magazine on the left   |
| `models/guns/mosin_nagant.glb`      | 38 KB | 1.236 × 0.091   | 592  | full wood, bolt on the right |
| `models/props/holster.glb`          | 20 KB | 0.153 × 0.050   | 260  | swooped top edge, 2 straps, **empty** |

> **These seventeen are inert.** `GunModel` is still `'pistol' | 'shotgun' | 'rifle'`, `MODEL_CYCLE`
> cycles those three, and `GUN_NAMES` is a hardcoded array — so nothing in the warehouse spawns
> them, and they are deliberately **not** in the boot's `PRELOAD_URLS` (that would add ~660 KB to
> every boot to draw nothing). The holster **is** wired: `makeHolsterProp()` clones it at
> `HOLSTER_Y` and falls back to the old grey box on a fetch failure. Getting the guns into the
> game is [T38](tickets/T38-gun-catalog-wiring.md), and it is blocked on a content decision, not
> on plumbing. `angular.json`'s asset glob is `**/*` over `src/assets/models`, so a new
> subdirectory (`models/props/`) needs no config change.

**Because they are inert, they were invisible** — built, exported and fetching with a 200, and never
looked at by a human. [T39](tickets/T39-debug-gun-viewer.md) added a turntable to the debug panel
(`src/app/debug/gun-viewer.component.ts`) over a new inventory module, `src/render/gun-catalog.ts`,
which lists the eighteen archetypes plus the three placeholders and is **deliberately not wired to the
game** — it is the inventory T38 will consume, not a second catalog. Two rules for reading GLBs
anywhere outside the warehouse:

- **Use `preloadGlb` + `.clone()`, never `takeGlb`.** `takeGlb` is consume-once; a viewer click would
  empty the entry the boot preloaded and make the warehouse re-fetch and re-parse on arrival.
- **Never `dispose()` a clone.** `clone()` shares geometry and materials with the cached scene, so
  disposing would blank every other viewer of that asset, warehouse included.

The panel also needed `max-height` + `overflow-y: auto`: it is anchored at its top edge and grows
downward, so the viewer's canvas pushed the last rows below a 720 px viewport with no way to reach them.

**Second review pass (2026-12-19) — the turntable and the player both found real defects.** After the
first pass the models were reviewed on the turntable and sent back with five faults: a detached buffer
tube on the Recce 16, a detached tube *and a hole in the back* on the Banshee, the Mosin mirrored (bolt
on the wrong side), the FG 42's magazine sticking out the disconnected **right** side, and the holster
reading as "a drinking mug" (and it should not have a gun in it). Four durable lessons came out:

- **Handedness: with +X the muzzle and +Z up, the gun's RIGHT side is −Y.** Derivation: `right =
  forward × up`, so `X × Z = −Y`. Two builders had this inverted, and the check renders could not catch
  it **because the view labels were inverted with them** — the Mosin's bolt went on the left and the
  shot labelled `right` *was* the left side, so the image looked correct and the gun was a mirror
  image. A render whose labels can be wrong is not a check. `render_check()` now defaults to both
  flanks plus a front and a **rear** three-quarter.
- **`check_floating()` — assert detachment instead of eyeballing it.** Overlapping-but-unmerged
  primitives stay separate topological islands after a join, so island *count* proves nothing. What
  does: an island whose bounding box overlaps **no other** island's is floating in empty space. One
  pass of this found the two reported tubes *plus two floaters nobody had seen* — the Mossberg's brass
  bead 10 mm past the heat shield's front edge, and the Mosin's lug 4 mm below the barrel's underside.
  It is a net, not a proof (bbox overlap is generous), but it converts the whole "detached part"
  class from a visual bug into a build-time warning. **Run it on every export.**
- **A corner clip is not a joint.** "Attached" needs overlap in *both* axes, not a bounding-box kiss.
  The Banshee's tube met the lower receiver over 7.5 mm of X and, sitting at z 0.128 against a receiver
  whose top edge is 0.125, barely touched in Z either — a crescent of contact with open air above the
  receiver between it and the brace. **That notch is the "hole in the back."** Both tubes now bury
  47–65 mm into the receiver and reach under the upper.
- **The GLB export MIRRORS Y, and the debug turntable was showing the wrong flank because of it.**
  Blender is Z-up and glTF is Y-up, and the remap is not the obvious one — it is
  **`glTF.z = −Blender.y`** (with `glTF.y = Blender.z`). Verified off the FG 42's accessor min/max
  rather than assumed: the mag sits at Blender y −0.028..+0.081 and comes out of the GLB as
  glTF z **−0.083..+0.028**, mirrored. The turntable camera sits at glTF **+Z** looking down −Z, so
  **its default pose is the gun's RIGHT flank, always**, and every left-flank feature is hidden
  behind the receiver on first load.

  This is why the FG 42's left-side magazine was reported as "still wrong" **twice while sitting
  exactly where it belongs** — the model was right both times. Two rules out of it: **never decide
  which side a part is on from a render; read the accessor min/max out of the GLB**, and **a viewer
  that cannot say which flank it is showing manufactures false bug reports.** The viewer now holds a
  pose by default (a live auto-spin makes "is it on the left?" unanswerable and any label stale
  within a second), starts at a three-quarter rather than a dead-on flank — a side-mounted part is
  foreshortened to its own face in profile, which is how a protruding magazine reads as "a block
  under the receiver" — and carries a **⇋ flip** button whose label names the flank out loud.
- **A flared vessel with a rim ring reads as a cup, whatever the material.** Three holster attempts
  kept the continuous flare to a wide open mouth and kept reading as a mug, then a pail, then a funnel.
  What broke it was **inverting the top half** — narrow toe, *widest below the middle*, narrowing again
  to the top (a leaf, not a funnel) — and making the mouth the dark segment rather than a proud rim
  torus. The gun in it was deleted on request: an empty holster is a prop, a holstered pistol is a
  *character* sprite.
- **…and the leaf was still wrong a fourth time.** Against a supplied reference photo:
  *"looks a bit like a pouch — it should be flatter and more squared to fit the style."* Two words,
  two unrelated fixes. **Flatter**: the build measured 0.078 across and almost all of that was the
  BACK PADDLE — 0.078 deep against a shell only 0.048 deep, so the widest part of the object was a
  plate on its back. Shell 0.040, paddle 0.036, total 0.048 against a 0.148 length (≈3:1, which is
  what a holster against a body is). **Squared**: every cone deleted and straight sides top to
  bottom — the leaf taper went too, it was the last round thing left — with a stepped toe and two
  straps as in the reference rather than one. `add_cone` lost its only caller and was **removed**
  rather than left defined, because an available frustum helper invites the next person to put the
  roundness back. Final 0.148 × 0.048 × 0.272, 188 tris, 15 KB.
- **A part can be on the correct side and still read as being on the wrong one.** The FG 42's
  magazine was finally legible only when it stopped hanging: at 0.175 tall and canted 32°, 9 cm of
  it ran below the receiver and the 39 mm side offset was a footnote, in the same visual language
  as the grip — which is also an angled box hanging down. Turned on its side (long along X, 0.064
  tall, protruding 53 mm proud of the flank) it reads as a side-mounted magazine at a glance.

**Third pass (T42, 2026-12-19) — four SMGs, three more pistols, and the harness that was lying.**
The FG 42's magazine went from 53 mm proud to 69 mm (it read as a bulge on the receiver, not a
magazine hanging off it), then MP5, Uzi, Škorpion vz. 61, AK-47, Glock 19, SIG P365 and Makarov PM
were built from reference photos. Four durable lessons:

- **`render_check` framed by the widest axis only, so every pistol came back cropped and the crop
  read as a modelling fault.** `ortho_scale` covers the frame's *larger* dimension; at 560×360 that
  is the horizontal, so a 0.15 m pistol 0.13 m tall was cut at muzzle and mag floor. Fit both axes
  against the render's own aspect: `span = max(max(spans) * 1.15, spans[2] * 1.15 * w / h)`. Note
  the direction — the vertical needs **w/h**, not h/w; the first attempt had it inverted and the
  next render was cropped identically. **Before reviewing a model, check that the render shows the
  whole model.**
- **Box ribs on a cylinder read as a comb of teeth.** A 0.040 box wrapped on an r 0.018 cylinder
  stands 10 mm proud at its 45° corners, so the Uzi's foregrip grew a row of fangs hanging below it.
  Ribs are thin *cylinders* (`segs=8` is plenty — 14 cost 200 tris for a detail seen at 2 m) with a
  radius just over the thing they wrap.
- **`check_floating()` misses a floater whose neighbour's bbox overlaps it.** The Makarov's hammer
  boss sat 8 mm behind the slide and the check stayed silent, because the hammer *spur* — a separate
  island — overlapped the boss's box while neither touched the gun. Same for all three pistols'
  trigger guards, which floated clear of the frame but overlapped the grip's envelope. **The net is
  only as good as the pairing; a small part attached to another small part can hide from it.** Eyeball
  the joints that matter.
- **A magazine is an arc, and guessing the sweep produced a hook.** Both the AK and the MP5 came out
  with the mag floor 12 cm below the grip because a 50° arc was used where the reference photo shows
  ~28°. Place the segments on a real arc rather than by eye: for a spine of radius `R` starting at
  `(x0, z0)`, segment *i* sits at `(x0 + R(1−cos a), z0 − R sin a)` with rotation **−a** about Y (so
  the bottom leads forward and the top trails back). Then measure the tip against the grip's floor and
  adjust `R` and the total sweep until it lands where the photo has it.

**Fourth pass (T43, 2026-12-19) — "add the characteristic swoop on the top; it still looks a
little flat from the profile on top."** The FG 42's magazine got its third adjustment: 71 mm proud →
**86 mm**, and raised so it *straddles* the receiver's flank instead of hanging beneath it. The
receiver spans z 0.091..0.169 and the mag body used to span 0.065..0.131, i.e. most of it was below
the line it was supposed to be proud of; it now spans 0.080..0.152, so it reads as a slab bolted to
the side rather than a box slung underneath. Measure protrusion off the flank (receiver half-width
0.028), not off the receiver's centreline.

That was still not enough, and the over-correction is the lesson: **"it looks double tall."** Pushing
a side-mounted part outboard for legibility had also grown its cross-section — the mag to 72 mm tall
and its housing to 80 mm, i.e. the *housing taller than the mag it houses*, so the two read as stacked
boxes and the assembly came out 84 mm against a receiver only 78 mm. The fix is to **stop scaling the
protrusion and the cross-section together**: protrusion stays at 86 mm (that is what makes it legible
at 2 m) and the slab comes down to 48 mm tall inside a 54 mm housing, so the mag sits *inside* the
housing's z span and the housing frames it instead of stacking on it. Assembly 0.093..0.159, inside
the receiver's 0.091..0.169.

The holster got a swooped top edge, and getting there cost two wrong builds worth keeping:

- **Which face a staircase lands on is decided by the axis you stack along.** Five full-width slabs
  stacked in Z read as a pile of crates: stacking in Z puts the steps on the **side** — the one face
  that was already fine. The requested swoop was in the *side profile*, so the fix had to vary the
  **top edge along X**, not the height of stacked layers.
- **Varying depth to fix the plan view corrugates the side.** Six full-height columns with different
  Y depths did give the top view an organic outline, but the depth steps ran the full length as
  vertical grooves and the shell read as corrugated sheet, not moulded leather. Columns that differ
  in their **top edge only, all one depth** get both: the side profile becomes a curve and the flanks
  stay flat, because coplanar side faces show no seam at all.
- **"Flat on top" is a complaint about an edge, not about a surface.** Read it as *the profile of the
  top edge* before reaching for taper or flare. And make the rise **ease, not ramp** — 6/8/10/13/14/12
  mm per step rather than a constant 7 — or the sweep reads as a straight slope with a lip on it.
- **A part mounted on a flank has three independent axes; "more visible" only ever needs one.** Each
  FG 42 adjustment moved two at once, so four rounds of feedback produced one part that was right in
  protrusion and wrong in every other dimension. When a side-mounted part reads as too big, change the
  *cross-section*, not the standoff — and check that no sub-part is taller than the part it contains.

**Fifth pass (T44, 2026-12-19) — FN P90 and FN PS90.** One builder, `ps90=False`, two barrel
lengths; the PS90 is the P90 receiver with a 16" barrel, a handguard around its root and a scope
rail. Three lessons, all from measuring the reference rather than recalling the gun:

- **A magazine you build from memory comes out the wrong length.** The first P90 put the mag at 30%
  of the body and it read as a pale *patch*; the reference has it at 51%, running from the tail's
  front face into the feed tower. Read the photo's part positions as **fractions of overall length**
  (tail s 0–0.33, mag 0.33–0.84, tower 0.58–0.90) and convert at the scale you already measured
  (910 px = 509 mm → 0.56 mm/px). That also gave the holes their real sizes for free.
- **The P90 is the one gun in the set with no pistol grip.** Its body is a slab with two holes
  through it and the "grip" is a hook reaching ~6 mm past the belly — a flat bottom is correct, and
  the instinct to add a grip is wrong. Model the holes as **real openings**: split the body into an
  upper rail, a lower rail and two posts, and the gaps are empty rather than painted.
- **A proud detail must not set the overall dimension.** The ribbed charging pads were 6 mm proud on
  each flank and made the gun 74 mm wide against a 62 mm spec; the barrel was centred on
  `(front+tip)/2` with its overlap depth included, which overshot the muzzle by half the overlap and
  made it 536 mm long. Both were caught only by comparing the exported `dims` against the spec —
  the renders looked fine either way.

Builders live in `references/blender-asset-builders.py` (the placeholder trio + cot) and
`references/blender-gun-model-pass.py` (the seventeen + holster, with the check-render harness).
Verification loop: run builders → look at the check renders (screenshots caught a floating
trigger guard and detached grip that code review missed; the first screenshot attempt can time
out — retry).

**Modeling gotchas (verified while building the cot):**

- **Don't set `ob.rotation_quaternion`/`rotation_euler` after creation and `transform_apply` per part** — two cot attempts with that pattern produced scrambled, scattered geometry (despite correct reported bounds). The gun builders are fine because they bake rotation **at creation time** (`primitive_*_add(rotation=...)`). For arbitrary orientations, the reliable path is **raw `bmesh.ops` (`create_cube`, `create_cone`) + `mathutils.Matrix` placement** — the verified cot builder (`build_cot`) does this; helper for a cylinder between two points: `Matrix.Translation(mid) @ d.to_track_quat('Z','Y').to_matrix().to_4x4()`.
- The MCP `look` tool's `target=` framing was unreliable (kept framing unrelated objects). Reliable verification: **temp camera + Workbench render to a PNG file, then view the image** (`scene.render.filepath` + `bpy.ops.render.render(write_still=True)`).

**More from the gun passes (2026-12-19) — all four cost real debugging time:**

- **A check render must isolate its subject.** `bpy.ops.render.render` shoots the *whole* scene, so with several guns built at the origin every check shot showed a different gun's grip stacked on the one under review. `render_check()` in `references/blender-gun-model-pass.py` hides everything else and restores it.
- **Check renders must be orthographic.** A perspective camera 2.3 m out with a 40 mm lens projects the top edge of a 1.2 m box as a *sloped* line, so an axis-aligned rifle stock read as if it had been rotated upward — and I rewrote geometry that was never wrong. Set `cam.data.type = 'ORTHO'` for silhouette checks.
- **The rotation sign rule.** `Ry(θ)` maps `(x,0,z) → (x·cosθ + z·sinθ, 0, −x·sinθ + z·cosθ)`. On a box long along **X** (a stock), `θ>0` drops the front and raises the **butt**; on a box long along **Z** (a grip), `θ>0` puts the top **forward**. Grips want `+θ`; every stock in the pass came out with its butt floating until it became an axis-aligned box simply positioned lower — which is also easier to reason about. Same trap for the FG 42's side magazine.
- **A cylinder along X has the same rectangular side silhouette as a box**, so a plain drum is invisible in profile. The Python's flutes only read once they sit *proud* of the drum surface (r 0.0215 on a 0.021 drum); buried at 0.019 they showed nothing. Related: keep black polymers off pure black (0.085–0.09 base, not 0.045) — a 0.04 value reads as a silhouette hole in check renders *and* under the warehouse's dim lighting.

**And the one that only the turntable caught (T39):** the Python's grip was a single 3.8 × 9.4 cm box
raked 17° — a flat plank hanging off the frame, on the one feature that makes a Python a Python. The
Blender check renders had framed it tight against a dark background with flat workbench shading, where
a slab reads as a plausible grip. **A check render that only ever shows the object it was tuned on is
not a check.** Fixed with five grip segments carrying a progressive rake (0→16→23→27→6°) and a
thickness that varies with it (flare, waist, butt flare), a barrel shroud halved in height (it had
been frame-height, which read as a shotgun's slab), and a new `Gun_Mahogany` — `Gun_Wood` rendered as
flat tan and the gun read as a toy. Added as a new material key rather than editing `wood`, which the
Mosin and FG 42 walnut depend on.

## 6. Open Architectural Questions

- [ ] Timestep: fixed 10 Hz sim tick vs event-driven timers only? (proposed: hybrid — clock ticks, mechanics subscribe)
- [x] ~~Offline progress~~ — resolved: none; game only functions while active
- [x] ~~Tab backgrounding~~ — resolved: pause on focus loss (no catch-up)
- [ ] State store internals: NgSignals vs RxJS `BehaviorSubject` vs plain callbacks + facade — decide at spike time
- [ ] Warehouse multiplayer of state→scene sync: entity-ID keyed diffing (proposed) vs full-scene rebuild
- [x] ~~WebGL library~~ — resolved: Three.js (§4.2), pivot if outgrown
- [ ] Pointer-lock/desktop-only assumption for v1 (from DESIGN.md)
- [ ] Where do "manual check" gates live — UI-level (info hidden until checked) or engine-level (data not emitted until checked)? (proposed: engine-level flag, so the smartphone unlock is just flipping visibility rules)
- [ ] Chart time axis for persisted candles: `elapsedMs` (gaps at closes/weekends) vs lightweight-charts business-day format (lean) vs ordinal axis — needs a spike. Blocks the candle work in [docs/persistence.md](docs/persistence.md) §4/§5.
- [ ] Seeded simulation RNG for reproducibility — does **not** complicate system-event price changes (unlike deriving history from a seed, which it does). Optional; see docs/persistence.md §5.

## 7. Suggested Build Order (when we start coding)

1. Engine core skeleton: clock, event bus, state store, command dispatch + headless tests
2. Accounts + cash-out + save system (slots + autosave)
3. Trading sim vertical slice: prices, buy/sell, realized/unrealized P&L, DOM screen with chart
4. Balance ≤ 0 → kick-to-warehouse flow (phase transitions)
5. Warehouse renderer spike: Three.js scene + FPS controller + canvas lifecycle
6. Warehouse sim slice: inventory, pipeline commands, rust timer
7. Rodents, dirtiness, health, game over
8. Holsters, deliveries, log book, unlocks (smartphone, photo gear, pest control)
