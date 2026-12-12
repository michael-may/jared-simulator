# Jared Simulator — Design Document

> Status: **LOCKED** (2026-12-09) — frozen pending playtest data from the prototype.
> Changes require playtest findings or an explicit un-lock decision; see `tickets/` for
> the build plan these specs describe. (Previously: DRAFT — design phase.)

## 1. Vision

The game simulates **"being Jared"** — a life/simulation game about maintaining two jobs and keeping your finances alive.

- **Genre:** Satirical life-sim / management, event-driven
- **Tone:** Humorous, absurdist (guns + finance grindset)
- **Structure:** Interconnected gameplay loops driven by **real-time events, timeouts, and cooldowns**, with randomized events
- **Target session length:** TBD

### 1.1 Core systems

1. **Trading Simulator — "Day Trader" job (2D, HTML/DOM)**
   - Player starts with an allotment of money; buys and sells various assets
   - 2D presentation with HTML-rendered graphs and charts
   - **A full game in its own right, NOT a mini-game** — deserves its own deep spec (Section 4.1)
   - **The game starts here.**

2. **Gun Broker Warehouse — first-person 3D (WebGL)**
   - A warehouse environment with gun inventory to process. Tasks:
     - **Sort** inventory from a "pile" (one room)
     - **Clean** it up
     - **Move** it to another room
     - **Photograph** it
     - **Send it out for shipping**
   - **Rust:** gun value drops on a timer — inventory decays the longer it sits
   - **Infestation:** rats and mice periodically appear and urinate/defecate on inventory or in the world
     - Contaminated items lose value until re-cleaned
     - Environment dirtiness/trash feeds the **infestation level**; direct interaction with rodents/droppings is the candidate **health hazard** (§4.2, refinement open)
     - Several mechanics + **unlockable upgrades** to deal with the infestation (later spec — Section 4.2)
   - Collect placed **"holsters"** to **restore budget when the player runs out of money** (safety valve between jobs)

3. **Jobs & Progression ladder**
   - Player holds two jobs: **Day Trader** and **Gun Broker**, which **compete for attention** — ramped up gradually:
     1. Start in trading
     2. On first "loss" (balance sheet hits zero/negative) → kicked out into the 3D gun broker job
     3. Complete a goal in the gun broker job → released back to trading
     4. Later: business/trading hours based on a **calendar**
     5. Eventually: full juggling of all tasks and cooldowns — trading hours, shipment dates, rust timers, infestations

### 1.2 Economy sketch

```
start: trading (balance > 0, real-time markets)
   │
   ▼ balance hits $0 / negative
KICKED INTO: gun broker warehouse (3D FPS)
   │  earn by sorting/cleaning/moving/photographing/shipping guns
   │  (value decays: rust timer + rat damage until cleaned)
   │  holsters restore budget if money runs out mid-run
   ▼ achieve gun broker goal
BACK TO: trading (attention competition ramps from here)
```

### 1.3 Accounts & money flow

Each subsystem maintains its **own persistent state across all gameplay modalities** (switching jobs never resets anything). Money moves between accounts:

```
[Brokerage account]  ← THE TRADING BUCKET: buy/sell stocks & crypto only here
        ⇄ free transfer (positive $) ⇄  [Business account]  ← gun-broker earnings, holster restores
        │                                  │
        └──────── cash out (ONE-WAY) ─────┘
                       ▼
                [Personal account]  ← the scoring account
```

- **Money stays in its "own" bucket until the user initiates a transfer** — no implicit cross-bucket spending:
  - Stocks/crypto purchases debit the **brokerage** only; sale proceeds credit the **brokerage** only
  - Gun sales and holster restores credit the **business** account
  - Need trading funds? Player transfers business → brokerage manually
- Player can **freely move positive dollars between the two accounts** (both directions)
- **Both accounts can cash out to the personal account — one-way.** This is the scoring account and likely replaces a formal win condition.
- "Broke" (kick to warehouse) = **both** business and brokerage at ≤ 0 — holdings you can still sell don't count as broke

**Discovery / information hiding (prototype decision):**

- Player starts with a small trading-only bankroll (**$1,000** in brokerage). The business account, its balance, and any business → brokerage transfers are **hidden** until the player is kicked to the warehouse for the first time — the kick is the reveal that Jared has a second job.
- Rationale: a big starting bankroll lets players "hold and pray" their way deep into the run without ever discovering the warehouse half of the game. Small bankroll + escalating bills forces the loss (or the grind) quickly, and the warehouse reveal lands as a moment rather than a menu option.

**Open questions:**

- [ ] **Win condition: UNRESOLVED.** Personal-account total as high score is the leading candidate. Decide once the rest is fleshed out.
- [ ] What exactly is the gun broker "goal" that returns the player to trading? (Early game, before free switching opens up.)
- [ ] Transfer fees/limits? Any reason not to cash out everything immediately?
- [ ] What assets are traded? (fictional tickers? Jared-themed? crypto-parody?)
- [ ] Trading style: real-time price drift on timeouts, or discrete "market days/turns"?
- [ ] Single-player only (assumed yes for now)?

## 2. Technical Architecture (decisions so far)

### 2.1 Confirmed

- **WebGL rendering** — all 3D (and possibly 2D canvas) graphics render via WebGL.
- **Angular as the application wrapper** — Angular owns the app shell: routing, menus, HUD, settings, persistence, asset loading.
- **Mixed 2D/3D gameplay** — some segments/elements rendered in 3D, others in 2D.
- **HTML rendering for complex UI elements** — anything too complex for canvas/WebGL (dialogs, inventories, stat panels, rich text) is rendered with regular DOM/HTML overlaid on the game view.

### 2.2 Rendering strategy (proposal)

- **3D FPS world:** WebGL canvas (first-person environment, holsters as collectible objects).
- **Trading simulator: 2D + HTML.** DOM/HTML rendering suits it well — charts (e.g., a charting library inside an Angular component), order forms, portfolio tables are all naturally HTML. _This means trading may need little or no WebGL — which is fine given the mixed-model design._
- **Angular component tree overlaid** (absolutely positioned above the canvas) for HUD/menus; HTML doubles as the trading view.
- Candidate WebGL stack (to discuss):
  - **Three.js** — fastest path to mixed 2D/3D (orthographic scenes for 2D, perspective for 3D), mature, Angular-friendly.
  - Babylon.js — more "batteries included," heavier.
  - Raw WebGL / regl — maximum control, much more work. Not recommended to start.
- **Renderer-to-Angular bridge**: a thin service that owns the canvas and game loop; Angular components communicate via RxJS observables/services, never by touching the renderer directly.

**Open questions:**

- [ ] Three.js vs Babylon.js for the FPS segment? (Three.js still proposed.)
- [ ] Charting library for the trading view (e.g., TradingView lightweight-charts, Chart.js, or hand-rolled SVG)?
- [ ] Canvas lifecycle: keep the WebGL context alive across mode switches, or tear down/recreate when entering/leaving the FPS world? (Context loss is a real hazard — tearing down between segments may be simpler.)
- [ ] State sync: does Angular UI need live game state every frame, or event-driven updates? (Event-driven likely sufficient: trading is turn/timeout based; FPS only needs HUD budget readout.)

## 3. Project Structure (proposal)

- Angular app with the game engine isolated in a standalone module/service (not Angular-managed lifecycle) so it could later be reused or tested headlessly.
- Suggested top-level split:
  - `src/app/` — Angular shell (routes, screens, HUD components)
  - `src/game/` — engine-agnostic game core (state machine, rules, save data)
  - `src/game/render/` — WebGL/Three.js layer

**Open questions:**

- [ ] Monorepo (libs for game core + shell) or single app?
- [ ] Build tooling: Angular CLI defaults (esbuild) fine?

## 4. Game Design

### 4.1 Trading Simulator (Day Trader job) — FULL GAME, not a mini-game

- Starting capital: TBD amount
- Assets: **data-driven game content** — the investable catalog lives in `src/assets/game/investables.json` (symbol, name, **category**, startPrice, volatility, flavor text) and is managed like models/textures, not hardcoded in the engine. Loaded + validated at startup (`loadInvestables()`); bad entries are skipped with warnings, an empty catalog is a hard error. Categories exist because the event system (§4.3) targets them. **Planned addition:** a performance _characterization_ (e.g. `drift`) so the chart's initial history can be **generated deterministically** per asset instead of fabricated randomly — the backstory must stay consistent with the asset's real volatility/drift model, or players learn to read charts that don't match the live tape (see [docs/persistence.md](docs/persistence.md) §5). Prototype note: the JSON is **bundled** at build time — a runtime fetch (edit content without rebuilding) is a likely future step, along with the same treatment for guns/holsters.
- Price movement model: TBD — real-time drift with randomized events (see 4.3)
- Player actions: buy, sell, **short sell**, (hold); limit orders later; **automation upgrade ladder** — simple thresholds → auto trade bot → professional broker for commission (§4.4.1 — tier numbers TBD)
- **P&L tracking: realized and unrealized gains/losses** (positions carry unrealized P&L vs current price; selling realizes it) — feeds the portfolio UI and likely the balance sheet / death trigger

#### 4.1.1 Short selling, margin & margin calls (v1 — implemented in prototype)

- **Short selling:** selling more than you hold opens (or extends) a short position at the current price. Shorts lose as price rises, win as it falls; covering is a buy that realizes P&L. No borrow limits in v1 — the margin system is the discipline.
- **Margin (brokerage leverage):** purchases pay cash first; any shortfall is borrowed (`marginDebt`) up to a cap of **2× account equity**. Buying swaps cash for market value, so it doesn't change equity — the cap is checked against pre-trade equity. Sale proceeds **auto-repay debt first** (standard broker behavior; same bucket, so no bucket-purity issue).
- **Equity** = brokerage cash − margin debt + net position market value (shorts count negative).
- **Margin call ladder** (checked every market tick, riding on price moves):
  - Equity < **25%** of gross exposure → **margin call warning** (toast + UI banner); deposit funds (business → brokerage transfer) to clear it
  - Equity < **10%** of gross exposure → **forced liquidation**: broker closes everything at market, realizes all P&L, settles against debt. Can leave negative cash (debt to the broker) and can trigger the warehouse kick via the broke check.
  - **Session rule (settled):** the ladder _warns_ in every session and interest accrues 24/7, but **forced liquidation executes only during the regular session**. An after-hours/open breach holds the call — "the broker closes you out at the next market open" — so overnight gaps and warehouse shifts are dread, not cheap deaths, and recovering before the open genuinely saves you. (Rationale: real brokers act at the open after an overnight gap; the warehouse is exactly when the player _can't_ respond.)
  - Margin debt accrues small interest every market tick.
- **Broker rejects unsound shorts:** opening a short that would breach the maintenance threshold immediately is refused at order entry (with a message), not opened-and-instantly-liquidated.
- Prototype tuning (all constants exported in `GameEngine.ts`): leverage 2×, maintenance 25%, liquidation 10%, interest 0.05%/tick. **Open:** whether leverage/ratios should improve with progression (better broker relationship), and short borrow fees. (The margin-call grace window is settled — see the session rule above.)

#### 4.1.2 Options (design sketch — NOT yet implemented; needs a design pass)

- Contract-based derivatives on a subset of assets: calls and puts with a strike near current price and a game-time expiration; premium paid upfront from brokerage; cash-settled at expiry against the underlying's price.
- The point in-game: **leveraged, expiring bets** — a different risk instrument than shorts/margin (total premium loss vs. uncapped short loss).
- **Deliberately unresolved (would be inventing mechanics to guess):** pricing model (prototype-suitable simplification vs. Black-Scholes-ish), which assets get options, strike/expiration menu, position sizing, whether options unlock via progression, and how they interact with margin calls.
- Until the design pass: flagged, not built.
- UI: portfolio, price graph(s), order entry, P&L display — all HTML in Angular
- **This subsystem needs its own dedicated design pass later.** Treat it as a standalone game that happens to live inside Jared Simulator.

### 4.2 Gun Broker Warehouse (first-person 3D)

**Setting:** multi-room warehouse — **one contiguous "map" (settled)**, walked rather than menu-switched. Rooms:

| Room                       | Holds                | Notes                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Office / computer room** | Trading              | The trading view happens _here_, at the computer — the two jobs share one physical space. **Transition (settled):** walk into the 3D scene at the computer → transition _into_ the 2D trading interface; leaving transitions back out to the 3D view. An engineering challenge, accepted for immersion. **Has a cot (§4.8)** — the sleep action lives here. |
| **Loading dock**           | Deliveries in        | Where the daily shipment (§4.2 deliveries) arrives; packages can be carried from here anywhere (§4.2 trash)                                                                                                                                                                                                                                                 |
| **Storage room**           | Holsters             | Holster pickups live here                                                                                                                                                                                                                                                                                                                                   |
| **Main work room**         | Sort + clean         | The pipeline's bulk: sorting from the pile, cleaning benches                                                                                                                                                                                                                                                                                                |
| **Photography room**       | Photos               | Photography station(s)                                                                                                                                                                                                                                                                                                                                      |
| **Outgoing / "out" area**  | Staged-for-sale guns | **Open choice:** a dedicated room, or just a designated zone in the work room — decide during level layout                                                                                                                                                                                                                                                  |
| **Front door**             | —                    | Labeled **"Outside Place"** — the escape/humorous-win route (§4.6); approach escalation lives here physically                                                                                                                                                                                                                                               |

**Controls (settled):** **E = pick up / put down** — one toggle button: grabs a loose gun or crate, and while carrying, sets it back down **in front of you** (never inside your own collision volume — dropped props landing inside the player caused odd ejection). **F = interact** — everything else: benches, photo station, staging, **opening a crate (in place or carried — picking it up is optional)**, trading computer, cot, trash, the door. Rationale: handling things is one continuous verb (grab → carry → set down on the same key); stations are a separate verb. (Key letters are prototype tuning; the _split_ is the decision.)

Tasks form a pipeline:

| Stage | Action                       | Room                           | Notes                                                                                                |
| ----- | ---------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 1     | Sort inventory from a "pile" | Main work room                 | Which guns are what? value/appeal TBD                                                                |
| 2     | Clean                        | Main work room                 | Rust/contamination removal; supply tier affects speed + quality (§4.4.1)                             |
| 3     | Photograph                   | Photography room               | Camera mechanic TBD (aim? framing?); quality feeds sale price (below)                                |
| 4     | Stage for sale ("out")       | Outgoing area / work-room zone | Auto-sells at close of business (below); decay paused once staged; unstaging = bring it back (below) |

(Note: staging and photography were previously listed in the opposite order; with the map settled, photo-then-stage is the natural reading — the player photographs, then commits to "out". Revisit if playtests disagree.)

**3D↔2D transition (settled):** entering/leaving the trading desk is a **transition between the 3D-rendered view and the 2D trading interface** — the ideal is a smooth hand-off (approach the computer in 3D → the UI takes over the screen; exit → back to the room), not a hard screen swap. Accepted as an engineering challenge for immersion's sake; exact transition treatment (fade? camera-to-monitor push-in? DOM overlay scaling?) is a prototype-time decision.

**Gun condition = one unified fouling bar (settled):** every gun carries a **single fouling level** — a "health bar" — that unifies rust, contamination, and rodent fouling into one measure of quality. There is no separate rust stat and grime stat; decay _raises_ fouling, cleaning _lowers_ it. This is also the subtractive side of the sale-price formula (below).

**Cleaning-supply upgrades:** the clean stage's supplies are a **consumable** tier ladder — paper towels + water (baseline, **always in stock**) → brake cleaner + rags → professional solvents + patches. **Cleaning reduces fouling to whatever degree the tools allow** — a baseline water-and-paper-towel wipe can only get so deep; professional solvents reach near-full clean. Higher tiers mix **speed and quality** improvements, and quality **leads to better sale prices**. Numbers TBD — see §4.4.1.

**Photography mechanic:**

- Photo **quality affects sale price** — confirmed
- Early game: player fights against a **swaying-arm** simulation (steadiness) to get a crisp image
- **Photo unlockables** (specifics later): basic table (start) → seamless background → better camera → lighting → tripod (stabilizes sway)

**Sale price formula (settled direction):** price considers **both clean quality and photo quality**, and doing both well brings the gun to its **"100%" value** — i.e. the two quality tracks _jointly_ determine price, so neither can be ignored and they don't trivially double-dip.

- **100% jitters (settled):** the "100%" value is not an exact number — it carries a **few percent of random jitter**, so 100% is really a random _range_ around the gun's worth. **The roll happens at settlement**, unknown until the day closes — the player can't plan or time around it. It's deliberately a **fun random bonus**, not an optimization surface; any "stage-and-hope for a better roll" temptation is accepted at a few percent and naturally taxed by inventory crowding/rodent pressure.
- **Flavor candidate (leaning yes):** present the base/sticker price as _below_ full value, so a perfectly cleaned + perfectly photographed gun lands at 100% — framed as a **bonus/premium for doing the job right**, as extra incentive rather than the boring default.
- The subtractive side is the **unified fouling bar** (above): a fouled gun sells below its clean-quality potential.
- **Accessory boost (requirement captured):** packaging compatible accessories with/on a gun **boosts the sale price** (see Accessories below) — a third input alongside clean and photo quality.
- Open: exact curve (multiplicative vs. weighted sum), whether 100% is a hard cap or beatable, the jitter magnitude, and how the accessory boost stacks/interacts.

**Close-of-business settlement (settled):** whatever is staged in the "out" area **auto-sells at close of business each day** — a straight settlement, no player action required. The daily task becomes "maximize what ships today." Consequences:

- The "out" area is **not an indefinite freeze** — staging holds the price (decay paused) but the batch must clear by 18:00.
- **"Auction" is flavor only, not a mechanic** — it explains, in-world, why inventory simply gets _sold_; the jitter above is the auction-shaped wrinkle (every day's close lands a little differently).
- The settlement screen can wear the auction flavor ("SOLD at auction — N guns cleared").

**Deliveries — the "in" side (settled):** deliveries are **incoming** shipments, not outbound ones: a **new shipment arrives each business day**, feeding the sort/manage pipeline. Difficulty lever: deliveries **ramp up and/or randomize over time** (more frequent, larger, more varied loads). The daily out-settlement above is the pressure release; the daily delivery is the pressure.

- **Opening packages generates trash (requirement captured):** opened shipment packages leave **trash on the floor**, which the player must clean up — trash **doesn't damage health directly; it feeds the infestation level** (§4.2). Unpacking is work, not just loot.
- **Packages are carryable (settled):** the player can **take packages from the loading dock and stack/sort/open them wherever they want** — which means the **trash situation is player-managed, for better or worse**: open packages at the dock and the mess stays there; open them in the main work room and the sorting/cleaning area gets filthy. Good management vs. mismanagement is the player's choice.
- **Crates open in place too (playtest-prep):** F near an unopened crate opens it where it stands — picking it up is optional, not a prerequisite. Guns + packaging waste appear at the crate's spot either way.

**Accessories (requirement captured):** deliveries will increasingly include **gun accessories to manage** — scopes, extended magazines, grips, etc. The player **packages them with or on compatible guns** to **boost the sale price**.

- **Compatibility model (settled): rails, rail slots, and accessory classes.** Tone rule: **goofy, not nonsensical** — enough structure to make interesting choices, explicitly _not_ a full attachment simulator.
  - Accessories come in **size classes**: **optics** (small), **scopes** (large), and **accessories** (lights, lasers, etc.). Class is a property of the item, distinct from rail type.
  - Each gun defines a number of **rails**, and each rail has a **slot limit**.
  - Rails come in **types** with different capability ceilings over those classes: e.g. a **shotgun-style dovetail rail supports only basic optics**; a handgun's **lower Picatinny rail may support only accessories (lights/lasers), not optics** — while some handguns also carry a **scope-compatible rail on top**; a full **Picatinny/M-LOK system supports basically anything** — always up to that rail's slot limit. (Multi-rail guns are the norm, not the exception: a handgun can pair an accessory-only lower rail with a top optic/scope rail.)
  - An accessory fits where the rail type supports its class and slots remain; the slot limit is the capacity constraint.
- Open questions (do NOT invent — design pass needed): the concrete rail-type × class matrix and gun catalog; whether accessories stack multiple per gun (slot limits suggest yes); are accessories **consumed** on sale (lost from inventory) or returned; do unmatched accessories have any fallback value (sold standalone?); does accessory stock compete for shelf/sort attention with guns.

**Decay systems (both real-time timers):**

- **Decay pause for active handling (settled):** a gun **stops deteriorating while it is actively being worked on** — actively held, being photographed, or moved to the **"out" area** staged for sale. Decay applies only to guns left sitting in inventory. Rationale: punishing a player mid-task for the very task they're performing would be frustrating, not fun; the timer's job is to penalize _abandonment_, not effort.
- **Unstaging (settled):** a staged gun can be **unstaged at any time before the close-of-business settlement** — change of mind, strategy change, whatever. When placed back down in the warehouse, its **fouling interval is restored** (decay timer reset to full), so pulling a gun back is never punished by a nearly-expired clock — but the gun **keeps whatever fouling level it ended at**: unstaging buys time, it never cleans. Known edge: the stage→unstage→stage cycle could in principle keep resetting the decay _clock_; accepted for now — the fouling level persists regardless, the cycle still costs attention daily, and the gun keeps feeding the infestation level while it sits (§4.2 infestation). Cap or penalize the reset only if playtests show abuse.
- **Rust:** raises the gun's fouling level on a timer while in inventory (subject to the pause above). Creates urgency to run the pipeline fast.
- **Infestation:** rats/mice spawn periodically
  - Urinate/defecate on inventory items → fouling level jumps until re-cleaned
  - Urinate/defecate in the environment → **dirtiness/trash rises → feeds the infestation level** (not a direct health hit)
  - **Health hazard (candidate, up for refinement): direct interaction** — contact with rodents themselves or with rodent droppings is what drains player health, not ambient filth per se
  - **Unaddressed inventory contributes to the infestation level** — "infestation level" = the **rodent population** (disorder/attractants draw more rats and mice); leaving guns sitting grows the population (compounds with rust: stale inventory is doubly punishing)
  - **Counter-mechanics + unlockable upgrades (requirement captured):** an **rodent-control upgrade ladder** — e.g. pesticides, **cats**, an **exterminator subscription**, etc. (candidate examples, ordering TBD — §4.4). Note the subscription echoes the consumables pattern (§4.4.1): recurring business expense vs. one-time purchase is a design-pass question.

**Log book (compliance mechanic — now an explicit part of the loop):**

- The player logs guns **coming in AND going out** — both ends of the pipeline, not just the sale. (Earlier framing — "log before selling to avoid penalties" — overlooked the intake side.)
- **Logging remains optional**, but unlogged activity accumulates **ATF audit debt** — a captured-but-undesigned mechanic (§4.8): the compliance pressure is deferred consequence, not instant penalty. Its shape (audit trigger? fines? scaled to debt?) needs a design pass.
- To be fleshed out later: what "properly" means (data entry? photos? item matching?), the logging UX, and the audit-debt mechanic itself.

**Holsters:** placed in the environment; collected to restore budget when money runs out (safety valve during a warehouse run).

**Role of this game:** primarily a way to **restore budget**, but it also drives the **player health / death state** via the pest-control aspect — direct interaction with rodents/droppings drains health (candidate model above; refinement open), and health hitting zero is a death state (consequences TBD). _A second health lever exists: wakefulness / sleep debt → delirium, with DXM as the chemical trade-off (direction captured, mechanics TBD — §4.8)._

**Still TBD:** environment layout/size (room _list_ settled above; metrics/connections open), outgoing-area room-vs-zone choice, gun value model (sale-price _shape_ settled above; numbers open), payout per shipped gun, **payout timing (prototype contradiction: prototype credits Business instantly on pickup, design implies payment on shipment — pickup should probably become "stage the gun")**, delivery load design (contents/size curve incl. accessory mix), **accessory compatibility + packaging mechanics**, trash spawn/cleanup mechanics, **trash→infestation coupling numbers**, steadiness/sway tuning, rat spawn schedule, inventory→infestation coupling, rodent-control ladder details, log book mechanics + **ATF audit debt (§4.8)**, health thresholds + regen (incl. whether droppings-contact or rodent-contact is the hazard), upgrade catalog (§4.4.1 covers cleaning supplies; the rest open), holsters respawn policy.

**Interactables are physics objects (settled direction):** most interactables — **mostly guns and boxes** — are real rigid-body physics objects, not kinematic props. Knocking things over, shoving crates, and stacking boxes are emergent behaviors of the sim rather than scripted interactions. This flips the earlier "no rigid-body physics needed" assumption in ARCHITECTURE.md §4.2 (which had flagged exactly this scenario as the trigger for adding Rapier to the Three.js stack). Open: physics library choice, performance budget (how many simultaneous bodies), and which items get full physics vs. simplified/sleeping bodies — prototype-time decisions.

**Warehouse visual language (settled styling pass):** the building is styled as a **shabby office interior**, not a bare warehouse shell:

- **Drop ceiling** (acoustic tiles, 3 m / 10 ft commercial standard) with **fluorescent tube fixtures** as the lighting source — emissive tubes plus one shadowless point light per fixture. The ceiling casts the shadow that blocks the sun indoors, so interiors read as fluorescents-lit, not daylight.
- **Flooring split by room:** bold 70s-pattern carpet ("Shining"-style diamond lattice) in the main work room; **shiny linoleum tiles** everywhere else.
- **Walls:** eggshell-colored **sheet rock** with subtle speckle texture, matte.
- **Prop scale:** placeholder guns render at **1.3× real-world size** (the Blender GLBs are true-scale and read small on the floor at FPS height); colliders scale with them.
- **Carpet uses `MeshPhysicalMaterial` sheen** (broad grazing-angle fiber glow) + a soft pile normal map — the physical-pipeline fabric terms are what de-gameify it. **No roughnessMap**: isolated live, a roughnessMap on the carpet speckled glitter under the point-light grid; removing only that map cleaned it. ACES tone mapping is on for filmic highlight rolloff.
- All finishes are procedural canvas textures in the prototype — this is the styling language, not final art direction; final look TBD.

### 4.3 Time & Events — REAL-TIME

- **Confirmed: the game runs in real time**, with randomized events.
- **Confirmed: time keeps running everywhere while the player is in the other job.** Markets move, rust ticks, rats breed — all concurrently.
- Propose a central **game clock / event bus** (game-agnostic core in `src/game/`):
  - Single ticking clock; timers/cooldowns registered against it (rust timers, rat spawns, market updates, holster cooldowns, random events)
  - Events bus notifies Angular UI (RxJS) and the renderer independently
  - Since both subsystems run concurrently, state must live in the engine core, not in either view
- **Information access (early vs late game):**
  - Early: player must **manually go check** on things (walk to a market terminal / return to a room) to see trades, rust, infestations
  - Later: unlock a **smartphone** providing **notifications** — trade alerts, world news, (and possibly rat/shipment alerts)
  - This is an attention-economy lever: the smartphone reduces the cost of managing concurrency
  - **Smartphone as progression item (captured — needs fleshing out):** the smartphone is an **upgrade** whose main benefit is **time-management flexibility**: it carries the interfaces players would otherwise have to walk to the computer for — **email and bill pay**, plus **light trade notifications**. Access is **tiered by upgrade**:
    - **Tier ladder (captured):** the phone itself upgrades —
      1. **Flip phone** — text-message-style **notifications only** (light trade alerts; possibly delivery/rat alerts). No interaction beyond reading.
      2. **Smartphone** — email + bill pay + light trade alerts become interactive from anywhere in the warehouse.
      3. **Top tier** — **basic trading buttons** become available — but **historical charts never are**; the chart stays at the computer. Quick buys/sells against a ticker, yes; analysis, no.
    - Rationale: the phone removes _friction_ (time-management), not _capability_ — deep trading still requires the desk, preserving the office/computer room's gravity. The flip-phone-first ladder also means early "awareness" is passive (you get told things) before it becomes active (you can act on them).
  - Open: what each phone tier costs/unlocks exactly, whether alerts pair with the tier-1 trading thresholds (§4.4.1 — a price-threshold alert on the phone is the natural on-ramp), purchase path, and how bill-pay-on-phone interacts with the Finance tab's defer option.

#### Event system (general framework)

> **Spec moved:** the rule model (`when` triggers / `if` conditions / `then` effects) now lives in
> **[docs/event-system.md](docs/event-system.md)**. The notes below are the original rationale and
> stay for context; where they disagree with that doc, **the doc wins**.

- **Two layers, kept separate:**
  - **Engine event bus** (already built, `src/engine/EventBus.ts`) — pure transport for UI notifications (`state:changed`, `ui:toast`, …). Not a gameplay concept.
  - **Gameplay event system** — a new engine-core module that _generates_ and _applies_ events. Framework-agnostic, driven by the game clock, serialized in saves where relevant (active modifiers, cooldowns).
- Each gameplay system registers an **event catalog**: entries with an id, **conditions** (phase, progression flags, state predicates — e.g., "player holds a crypto position", "first warehouse kick happened"), a **weight**, and **effects** expressed in a shared effect vocabulary the engine applies to `GameState`.
- Catalogs are **per game state/phase** — trading and warehouse each own theirs, but the scheduling/applying machinery is shared. The same event can in principle target either system (e.g., a regulation bill hits trading; a rat plague hits the warehouse).
- Events are **scheduled against the single game clock** (interval + weighted random pick from eligible entries), never raw timers — so they're pausable, serializable, and testable with a fake clock like everything else.

#### Trading events — news reports

- Trading-flavored events present as **news reports** (breaking-news flash / ticker in the trading UI) — the player learns to _read the news for alpha_. That reading skill is the point.
- An event targets one of three scopes:
  1. **The whole market** (e.g., "Fed signals rate hike")
  2. **An asset category** (crypto / stocks / …) — e.g., **"Leaked draft of new crypto regulation bill" → significant negative hit to the current value of all crypto-category assets**
  3. **A single asset** (e.g., "AmmoRUs recall")
- Direction is either **positive or negative**; magnitude and duration are data on the catalog entry, not code.
- **Interaction with the price model:** the prototype currently has undirected random shocks in `updatePrices()` (3% chance per tick). The event system should **generalize/replace** that — shocks become designed, attributable news with flavor text instead of invisible noise.
- **Open design questions (deliberately unresolved):**
  - Instant shock vs. drift-over-time effects, and any decay curve
  - Frequency / scheduling (fixed cadence vs. eligible-weighted random)
  - How legible the effect is: does the headline imply the magnitude, or is the chart the only tell? (Leaning: flavor now, numbers learned by play.)
  - Whether events can target the player's positions directly (margin calls, halts) — probably out of scope for v1
  - Whether news is visible only via the smartphone unlock, or a basic ticker exists from the start
  - **Trading limbo / onboarding stall (flagged for playtest T09, decision deferred):** the player can reach a state with nothing actionable on the trading screen — market closed (evening close ≈ 13 real min of waiting at INGAME_SPEED 60; Fri→Mon ≈ 72 min) or a dry bankroll too small to buy yet not "broke" (no warehouse kick), while the first bill is still ~24 min out and the cot-sleep escape is warehouse-only. Options on the table (none chosen):
    - **A (lean):** idle-state affordance — detect "nothing actionable" (market closed / cash below cheapest lot w/ nothing to sell) and offer a themed skip (_"sleep until the market opens"_) that ratchets time-scale (e.g. 20×) until the next session open or bill fires, then restores; sim stays honest (prices/bills happen visibly). Sub-decisions open: fast-forward vs instant jump; "skip to market open" only vs also "skip to bill".
    - **B:** raise INGAME_SPEED (day ≈ 6–8 min) — blunt; re-tunes bill cadence, rust intervals, delivery rhythm.
    - **C:** pacing guarantee — first bill earlier (~4 in-game h) and/or warehouse reveal at first "can't trade" moment instead of bill failure; changes the scripted onboarding reveal.
- Warehouse event catalog (rat plagues, shipment deadlines, boss demands…) — TBD, same framework

#### 4.3.1 Calendar & trading/business hours (implemented in prototype)

- **In-game calendar, accelerated:** the game runs on its own calendar derived from elapsed game time (**1 real second = 1 game minute**, so a game day ≈ 24 real minutes; debug time-scale speeds this further).
- **Start date/time is a build env (`JARED_START`)** — format `YYYY-MM-DDTHH:mm`, parsed as local time; default `2026-01-05T09:30` — **design guarantee: new games start at the regular trading open on a non-holiday Monday**, so the first thing a player meets is a live market; an override that isn't a non-holiday Monday 9:30 logs a loud startup warning (never snapped — tests may want odd starts). Resolution: `import.meta.env.JARED_START` (Angular builds, via esbuild `--define`) → `process.env.JARED_START` (headless tests) → default; garbage falls back with a warning. All calendar math derives from this t=0 (`src/engine/Env.ts`).
  - **Design decision & rationale:** the calendar follows the _American_ schedule (weekends + federal holidays, NYSE-style observed days) but is **not** tied to the player's real-world clock — a real-time game locked to the real calendar would be unplayable on weekends and at 3 AM. If the intent is instead a real-world calendar sync, revisit; the engine isolates this behind `inGameNow()`/`session()` so either mapping is a one-function change.
- **Trading sessions:** regular **9:30–16:00**; **after-hours 4:00–9:30 and 16:00–20:00 — limited**: per-order notional cap ($1,000 prototype), **buys only** — selling to reduce risk is never capped, or the panic-sell is disabled exactly when panic strikes; otherwise **closed** (orders rejected, prices frozen). Margin machinery (interest, calls) still runs while closed, but **forced liquidation waits for the next regular session** (§4.1.1).
- **Warehouse business hours:** 8:00–18:00 on business days; gun pickups and holster collections rejected outside them. Bills still tick on schedule regardless — the landlord ignores the calendar.
- Holidays are **computed from the federal rulebook**, not a typed list: fixed dates + nth/last-weekday rules with Saturday→Friday / Sunday→Monday observance — correct for any start year (verified against the former 2026–27 list and spot-checked into 2030).
- **Open questions:** after-hours limitation flavor (notional cap chosen; alternatives: fewer tradable assets, wider spreads); whether warehouse-out-of-hours should eject the player or just block interactions (v1: block); market gaps over weekends/holidays (do prices jump at the open?); holiday-specific event flavor.

#### 4.3.2 Calendar event system — bills, scripted news, and everything scheduled

> **Note:** the calendar scheduler stays here (it's clock infrastructure). The _rule_ shape that
> consumes it — triggers, conditions, effects — is specced in
> **[docs/event-system.md](docs/event-system.md)**.

- **Direction (confirmed):** bills stop being bespoke engine logic and become **calendar events** in a general, content-driven system. Bills, scripted news sequences, deliveries, tax season, etc. are all the same shape: _something happens on the calendar, with configurable scheduling and effects_.
- **Events are game content assets**, like investables: a JSON catalog (e.g., `src/assets/game/events.json`) loaded and validated at startup. Designers edit content without touching engine code.
- **Two schedule families** (the shared scheduler supports both):
  1. **Deterministic calendar schedules** — `fixed` (a specific in-game date/time, or an offset from game start) and `cron`-style recurrence against the in-game calendar (e.g., "the 1st of each month", "every Monday 9:00"). This is what bills and scripted news use.
  2. **Condition + weight random** (the §4.3 framework above) — eligible-entry weighted picks. Random news shocks live here.
     Both schedule against the single game clock; next-fire times and occurrence counters serialize in saves.
- **Event entry sketch** (fields are proposals — schema pass pending):
  ```jsonc
  {
    "id": "monthly-bill",
    "type": "bill", // bill | news | delivery | …
    "schedule": { "mode": "cron", "cron": "0 9 L * *" }, // or { "mode": "fixed", "at": "..." }
    "maxOccurrences": 5, // null = unbounded
    "canDelay": true, // may be postponed instead of failing
    "delayPenalty": 0.03, // e.g., bill grows 3% per delay
    "effect": { "amount": 250, "escalation": 1.05 }, // type-specific payload
    "text": "Rent is due.", // player-facing flavor/notification
  }
  ```
- **Effects use the shared effect vocabulary** from §4.3 (the engine applies `GameState` deltas); the `type` picks which effect handler + UI presentation runs. `bill` = debit liquid accounts; `news` = market modifier + headline.
- **Bills as calendar events subsume the current fail-state ladder** (§4.5 becomes configuration, not code): base amount, escalation, interval are all data.
- **Delay semantics (confirmed):** bills **auto-pay by default**. The only ways a bill isn't simply paid: the player **actively delays it** ("defer" action, bill grows by `delayPenalty`) or **can't pay it** (the fail ladder runs). Delay is a player choice, not an automatic fallback.
- **`maxOccurrences` (confirmed):** a _scheduling_ bound — "this is 3 payments total" — the event simply stops firing when exhausted. It is not a fail condition.
- **Warehouse kick (confirmed):** the first kick stays as described in §4.5 (first unpayable bill → kick + reveal); after the warehouse is unlocked the player moves between jobs freely anyway. (Related, to be specced separately: the **trading interface needs a tabbed redesign** — positions, personal finances, email — so bill deferral and financial tools have a proper home; see §7.)
- **Scripted news sequences:** `fixed`-schedule entries can pin news to dates in the in-game calendar year (tax season in Feb, regulatory hearings…) or recur annually ("every March: brackets update"). Anchoring rule (calendar-year date vs. offset-from-start) is an open question; annual recurrence favors calendar-year anchoring, which the federal-holiday machinery already computes.
- **Holidays: NOT bill/calendar _events_, but packaged like content (confirmed).** They stay calendar infrastructure mechanically — session logic must know holidays _before_ any event fires — but their **definitions become packaged data**, modifiable at build time or supplied as different **packages for localization** (the US federal rulebook is just the default package; another locale ships its own). The calendar can **emit observance entries** into the event system for flavor ("July 4: markets closed all day — parades!"); holiday flavor news = normal entries with a holiday condition. One source of truth for dates, localizable, event system never owns mechanics.
- **Prototype sequencing:** scheduler + catalog loading built with the `bill` type first; `news` next for scripted sequences; random-shock replacement (§4.3) rides on the same scheduler.
- **Scheduler implemented (prototype):** `CalendarScheduler` supports all three v1 schedule modes — interval (`afterMs`/`everyMs`, drift-free rescheduling from the scheduled time), one-shot `fixed` in-game date/time, and cron-lite (`dayOfMonth` and/or `dayOfWeek` + `time`, v1 grammar per §4.3.2). Fires run on the single game clock with catch-up guards; schedule state (`scheduled[]`: id, occurrences, nextFireMs) serializes in saves. `maxOccurrences` stops firing when reached (not a fail state). Handler vocabulary: type → effect handler returning "consumed"; handlers may override rescheduling (used by the kick waiver). Headless-verified: all three modes, catch-up, occurrence caps, defer/force, save round-trip.
- **Kick waiver, resolved:** the first unpayable bill triggers the warehouse kick _and is genuinely waived_ — the bill is forgiven, the amount resets to the catalog base, and the next bill is a full grace period (`afterMs`) out, giving the player time to learn the warehouse. Waived bills don't count toward `maxOccurrences`.
- **Cron grammar scope (confirmed):** v1 supports "day-of-month + time" and "weekday + time" only — full cron is overkill.
- **Annual recurrence anchoring (confirmed):** calendar-year dates (the holiday machinery already computes them), not days-since-start.
- **Open questions:**
  - Does a manually delayed bill still escalate on its own cadence too, or does deferral replace the next scheduled escalation?
  - Holiday package format: encode the nth/last-weekday rule grammar as data, or ship per-locale compiled date lists?

#### 4.3.3 Unified notifications (email) & the finance ledger (confirmed)

- **All system notifications live under "email."** The inbox is engine-owned state (`GameState.emails`), so it is save-compatible, visible from any phase, and writable by any subsystem. Every message has a **defined `from` field** (required, typed) — placeholder sender identities for the prototype (Landlord Larry, Broker Bob, Auction House, Shipping & Receiving, Mom…); real sender design is TBD.
- **Delivery modes:** every notification posts an inbox message _and_ declares how loud it is — `normal` (toast + inbox) or `silent` (inbox only). Bills and deliveries are silent (the existing toasts already carry the moment; the inbox keeps the record); auction settlement statements are normal. **Player-initiated confirmations stay toast-only** — the inbox is for things the game does to you.
- **Bills, earnings, and transfers unify into a transaction ledger** (`GameState.transactions`): `{ kind: bill | earnings | transfer, status: pending | settled, amount (signed: + in / − out), label, atMs }`. Scope rule: **anything that settles a balance** — trades/P&L are deliberately out (they move cash inside the brokerage, they don't settle anything). Engine fields (`billAmount`, `accounts…`) stay authoritative for gameplay; the ledger is the record, not the source of truth.
- **Bills live in a "pending transactions" table while owed.** Exactly one pending row exists at a time (the bill currently owed): created at newGame with the first due date, follows deferrals (grown amount, pushed due date), settles on payment (−paid) or waiver (amount 0, "waived" label), and a fresh pending row is renewed for the next bill. Saves that predate the ledger get a repaired pending row on load.
- **UI home:** the Finance tab renders the pending table + settled history (newest first, in-game timestamps); the Email tab renders the engine inbox with an unread badge. The old static component-local inbox is gone — flavor messages are seeded into the engine inbox at newGame instead.
- **The inbox is the entry point, in both trading views.** Email is the **first tab** and the view the player lands on; the DOS terminal opens on `F1 MAIL` rather than the desk. The reason is the onboarding arc itself: the game opens with an unread letter from Uncle Ray whose link action is the seed grant, so a player who lands on an empty trade ticket or an empty desk has to go hunting for the only thing that moves the game forward. Landing them in the inbox means the first thing they see is the thing they must do. (This also makes the two presentations agree on ordering — email, finance, trade.)
- **Event-system hook (future):** calendar event defs may carry their own `notify: { from, subject, delivery }` so content authors decide loudness; the `email()` helper is the single write path.

### 4.4 Progression & Attention Competition

**Ramp order (confirmed):**

1. Trading only → 2. Kicked to gun broker at first $0 → 3. Gun broker goal → back to trading → 4. Calendar-based business/trading hours → 5. Full juggling of tasks, cooldowns, trading hours, shipment dates

- **Confirmed: each game maintains its own state across all modalities** — nothing resets on job switch
- **Confirmed: once the game opens up, the player switches freely** between broker and trading (no gating)
- Unlock ladder candidates (to order later): **trading automation (§4.4.1)** → smartphone notifications → photo gear (tripod/lighting/etc.) → **cleaning-supply tiers (§4.4.1)** → **rodent-control ladder (pesticides / cats / exterminator subscription — §4.2)** → **investable slots (§4.8 — captured, undesigned)** → calendar/schedules
- Money flow between accounts per Section 1.3; **personal-account cash-out is the leading scoring mechanism**
- **Open questions:**
  - [ ] Purchase restrictions per account: what can each account buy? (domain-locked spending proposed)
  - [ ] Death-state polish: game over confirmed as v1 behavior; future tweaks TBD

**Measured finding — the price model has no expected return at all (T10 playtesting, 2026-08).**
`GameEngine.ts` applies drift as `(Math.random() - 0.5) * 2 * volatility`, a **zero-mean symmetric random walk in price space**. Two consequences that were not known:

1. **The walk has no trend.** Buying an asset and doing nothing has _no_ expected return, so the choice of what to buy is strategically inert — a coin flip either way.
2. **Volatility alone makes expected wealth negative**, via the −σ²/2 variance drag on log returns. Simulating the current catalog over a game year: JRC ends around −0.05%, MOD around +4%, AMMO and MEME around −0.06% to −0.10% — and MEME routinely loses two-thirds of its value _within a single trading day_.

So the catalog today is five coins with different noise, and the cheapest, noisiest one is the worst. **A price tier that also carries a return tier is a design change, not a content tweak**: it needs a `drift` (or `trend`) field on `InvestableDef`, and retuning volatility down by roughly an order of magnitude, because the drag scales with volatility _squared_ while any plausible return grows linearly in it. Proposed ladder (validated by simulation, median outcome over 180 sessions):

| Asset      | Price   | Volatility/day | Expected return/day | Median outcome                        |
| ---------- | ------- | -------------- | ------------------- | ------------------------------------- |
| AMMO       | $5.60   | 3.0%           | −6%                 | **−8.4%** (trap)                      |
| MEME       | $0.95   | 5.0%           | −2%                 | **−10.1%** (worst — noise eats it)    |
| GUN        | $17.25  | 2.5%           | +5%                 | +3.0%                                 |
| JRC        | $42.00  | 2.0%           | +11%                | +10.3%                                |
| MOD        | $128.50 | 1.5%           | +18%                | +19.0%                                |
| BLUE (new) | $1,450  | 1.0%           | +26%                | +29.2% (**unaffordable from $1,000**) |

Three things this surfaces, all still open:

- **Volatility drop is a feel change.** Going from 18%/tick chaos to 5%/day calm changes what the chart _looks_ like. The current chaos may be part of what the satire runs on. User's call.
- **Long-session runaways.** A +18%/day drift compounds absurdly over a simulated year (one setting ran +5230%), and §4.8 / `docs/persistence.md` §5 keep daily bars forever. Needs a ceiling or mean reversion.
- **Cheap = trap may be too harsh.** The user's pushback: a player who buys the trap and watches it grind down **can still cut it loose**, so it's a slow bleed they may exit, not a catastrophic gotcha. It may work as a _lesson_ rather than a penalty — but "you bought the bad one and lost money" is a bad first session if it reads as unfair rather than instructive.

**And a real tension with the pre-purchase indication:** if charts are backfilled from these parameters, the chart _shows_ the drift, which turns a strategic choice into a lookup. The indication may need to convey **risk** (volatility, drawdown) rather than return — or show a short noisy window that can't be extrapolated from.

#### 4.4.1 Upgrade systems (requirement captured — needs a design pass)

Both jobs get an **upgrade track**; progression is a sense-of-growth spine across both sides. (A third warehouse track — the **rodent-control ladder** — is captured in §4.2; folded in here when its design pass happens.)

**Trading: automation ladder (multi-tier)**

- Requirement: automation is a **ladder of tiers**, not a single upgrade:
  1. **Simple thresholds** — the player sets trigger levels per investable.
  2. **Auto trade bot** — a higher tier trades the thresholds automatically.
  3. **Professional broker** — top tier: the broker trades for you, taking a **commission**.
- **Refinement (user, 2026-08): once the player reaches the tier where an asset manager acts for them, they should be able to hire/fire whichever broker they want.** Not one named broker to rent forever — a choice, with replacement. This makes the top tier a _relationship_ rather than a purchase, which is where the satire is: you interview and employ a person, and they take a cut.
  - Open, to settle with the commission design: does firing cost anything (severance, a performance period, being locked out of a broker for a while), or is it instant and free? Does each broker have a character/fee/performance profile, so hiring becomes a decision rather than a formality? And does a fired broker remember it — a `setFlag` on the trigger system would make a grudge email cheap to author.
  - **Undesigned** — captured here so the ladder's design pass doesn't have to reinvent it.
- **Threshold semantics (settled): absolute price-level triggers, per asset** — the closest thing to limit orders players already know.
- Settled carry-overs:
  - Bot/proxy orders **must respect the after-hours buy cap and margin rules** — a bot that bypasses the panic cap is an exploit.
  - Tension to resolve in the design pass: automation lowers attention demand, which cuts against the trading game being "a full game in its own right" (§4.1) — it must buy back attention elsewhere, not just remove it. (The professional-broker commission is a candidate answer: it converts attention into a _choice_ — pay the broker, or trade yourself and keep the margin.)
- Open questions (do NOT invent — design pass needed):
  - What exactly tier 1 does when a threshold is hit — notification + one-click confirm, or silent auto-execution at a lower tier of power?
  - The professional broker's commission shape (per-trade %, % of profit, retainer?) and whether its decisions are rule-based on the player's thresholds or its own strategy.
  - Unlock/purchase: cash cost, which account pays, progression gate, or broker-relationship perk?
  - Flavor: what are these in-fiction — a trading-bot subscription? A better monitor setup? A wealth manager who wants a slice?

**Warehouse: gun-cleaning supplies (consumable tier ladder)**

- Requirement: upgradeable cleaning supplies, tiered ladder (captured example): **paper towels + water → brake cleaner + rags → professional gun-cleaning solvents + patches**.
- **Tier effects (settled direction): a mix of speed and quality** — one or both improve up the ladder, and quality **leads to better sale prices**.
- **Consumable (settled):** supplies are consumed by use and repurchased. **Baseline tier — water and paper towels — is always "in stock"** (free/never runs out), so the player can always clean, just slowly and poorly; upgrades buy _better_ consumables, not the ability to clean.
- Open questions: exact per-tier numbers (speed multiplier, quality/value delta, cost per use); purchase with business cash (leading assumption); in-world presence (supply shelf/cabinet in the warehouse); whether tiers also apply to re-cleaning after rodent fouling (§4.2 infestation).
- Ties into the existing cleaning stage (§4.2 pipeline, stage 2 — mechanics still TBD) and the unlock-ladder candidates above.

### 4.5 Bills — the trading fail state

- **Bills are onboarded over time, not imposed at start.** No bills during the first in-game day — the early game's fail gates are margin calls (self-inflicted, feels earned) and the trading-hours close (activity gate). After the grace day, the first bill arrives with an explanatory toast.
- **Periodic bill** due every ~60s of game time thereafter (prototype tuning: $250 base, ×1.05 each bill)
- Paid automatically from liquid accounts (brokerage first, overflow from business)
- **First unpayable bill → not death: the warehouse kick.** If liquid can't cover the bill and the warehouse hasn't been unlocked yet, the bill is waived, a full grace interval resets, and the player is kicked to the warehouse (business side revealed). This is the canonical onboarding fail — escalating bills jump over $0, so a hard "≤ 0 → kick" rule alone would let players die without ever meeting the warehouse.
- **Any unpayable bill after the warehouse is unlocked → game over** ("hold and pray" on unrealized losses is no longer viable)
- Bills tick in **every** phase (including the warehouse) — the landlord doesn't care where you are
- Open tuning questions: grace-period length (v1: one in-game day), bill amount/interval/escalation curve, warning lead time before due, whether bills should scale with progression or net worth
- **Playtest finding (RESOLVED):** the original kick only _delayed_ the bill — the same unpayable bill returned one interval later and instantly triggered game over (a passive playtest died ~2 game-minutes after the reveal). Fixed with the scheduler build-out: the kick now genuinely waives the bill (reset to base amount, full grace period out — see §4.3.2).
- **Open question:** a scripted warehouse reveal (scheduled event/phone call) is the likely eventual onboarding path — margin calls + close-of-hours forcing may be enough without it; revisit after playtests

### 4.6 Win/Lose — UNRESOLVED

- Whether there is a win condition at all is **explicitly undecided**. Leading candidate: **no win state; score = money cashed out to the personal account** (one-way transfer, so it can't be undone). Revisit once the rest is fleshed out. The **front door "Outside Place"** below is a confirmed _humorous_ win route, but whether it is _the_ win condition or an easter-egg alternative alongside the cash-out score is still open.
- **Front door — "Outside Place" (settled: humorous win route):** the warehouse has a front door **labeled "Outside Place"**. Walking up to it produces **increasingly unsettling, chaotic visuals and sounds** — the world reacting to the mere approach of leaving. Going through the door **rolls the credits**: a humorous way to "win" the game for a player brave (or fed up) enough to just quit the rat race and walk outside. Open: the escalation curve and its inputs (always-on with proximity? flavored by delirium, net worth, time of day?), whether credits carry run stats, and whether exiting counts toward scoring.
- Known "lose-ish" moment: balance sheet ≤ 0 (and no sellable positions) triggers the kick to the warehouse (not game over).
- **Bill fail state** (§4.5): first unpaid bill → warehouse kick + reveal; unpaid bills after that → game over screen with run stats (time survived, cashed-out score, bills paid, broker sales, realized P&L).
- **Player health death state:** health hits zero in the warehouse → **game over** (starting point; to be polished later — e.g., restart, penalties, or continue options). Shares the game over screen.

### 4.7 Accounts (v1 rules)

- Two working accounts: **brokerage** (trading — buys/sells) and **business** (gun-broker earnings, holster restores)
- Free two-way transfers of positive dollars between them
- One-way cash-out from either to **personal** — the score

### 4.8a The desk in the warehouse

The trading desk is built in Three.js (`WarehouseRenderer.buildDesk`), not Blender, so it
is dressable from code. It carries the terminal presentation into the 3D world:

- **A deep CRT** — a chunky body with a tapered back, a recessed glass face, and a
  phosphor screen that shows scanlines and a glow rather than a flat rectangle.
- **A yellowed tower** on the floor beside the desk, in aged beige, with two floppy
  drives, a power button and a red activity light. The beige is deliberate: 1980s cases
  yellowed, and it reads as "old" without needing a texture.
- **A keyboard, and no mouse.** There is deliberately no pointing device in the scene. The
  player types commands; that matches the terminal and it saves the payoff of a touch
  device later meaning something (§4.8b).
- **Collision**, so the player cannot walk through the tower or the desk.

### 4.8b Terminal presentation (the baseline; the smartphone is the unlock)

The DOS-style 80x25 presentation (`prototype/src/app/dos/`) **is the presentation the game
ships in**. It is not a mode you opt into: a player who loads the game sees the terminal, and
the modern UI is reached only by an explicit swap (the `DOS view` button, or `?modern=1`).
The modern UI is kept working and kept in step — see the two-view commitment below — but it
is no longer the default anything.

Why it is a design question and not just a style: an 80x25 grid forces **one screen, keyboard-first,
no scrolling, no mouse**. That is a genuinely different attention economy from the current panel UI,
and attention competition (§4.4) is the core tension of the game — so the question worth testing is
whether the terminal version makes the juggling feel _sharper_ (everything visible at once, nothing
to hunt for) or merely retro. Implementation details live in ARCHITECTURE.md §4.1.1.

**Decision — this is the baseline presentation, and the modern UI is the unlock.**
Jared starts in the DOS terminal. The modern interface is not a second option to toggle
between; it is the **smartphone**, a later acquisition and a deliberate payoff. The player
earns their way off the terminal.

That reframes what the terminal view is _for_. It is not a stylistic alternative that has
to justify itself against a nicer UI — it is the floor of the game, and the comparison the
player experiences is **Jared's own progression**: cramped 1980s text on a yellowed tower
at the start, a glowing modern phone screen later. Anything the terminal does badly is a
question of character rather than polish, and anything the phone adds is legible as an
upgrade rather than a menu option.

Consequences:

- **The terminal must be complete on its own terms.** Every application Jared has must be
  reachable from it, including the ones that in the modern UI live in a topbar. A player
  who has never seen the modern view cannot be missing a feature.
- **The 80×25 constraint stays load-bearing**, and now for a second reason: it is also the
  phone's constraint story. The phone can afford a chart; the terminal cannot. That is a
  designed difference, not a limitation to work around.
- **The warehouse desk is dressed to match** (§4.8a): a deep CRT, a yellowed tower, a
  keyboard, and pointedly **no mouse**. The absence of a mouse is content — it says this
  is a command-line world, and it makes the later arrival of a touch device mean
  something.
- **The terminal is the whole game, not just the desk.** The main menu, the warehouse HUD
  and the end screens are all text-mode too. The baseline has to hold for the entire run,
  or the first thing a player does is fall out of it. This is also why the **menu is
  keyboard-only**: a save-slot list you can only click contradicts the no-mouse premise
  the desk prop establishes.

**Mouse works, keyboard still leads.** The terminal accepts a mouse where it is unambiguous,
because a player who reaches for one should not be stuck. Regions are declared on the
character grid and stamped into the rendered output; a click resolves to whatever region
covers it. The mouse adds routes, it never replaces keys — every clickable thing has its key
too. Keyboard stays the lead input because the warehouse desk ships without a mouse, so the
premise has to hold somewhere.

**The warehouse is the same machine, not a themed skin on a modern HUD.** Its HUD is drawn
over the live 3D view in character cells: box-drawing frames, block meters, an inverse
key legend along the very bottom of the screen, and a prompt that is the one live thing on
screen. The 3D view stays real-time and the room stays visible — panels are opaque only
where text needs a black field to be readable over a sunlit wall. That is the one place the
terminal metaphor bends, and it bends toward legibility rather than purity.

**Two consequences of "the warehouse is not a display":**

- **The CRT filter belongs to the UI, not to the room.** Scanlines across the whole screen
  made the 3D view look like a rendering fault rather than a machine. Each HUD panel carries
  its own; the warehouse itself gets none. (The desk screens are displays and keep theirs.)
- **Panels are laid out by position, not by a grid.** A single 80×25 buffer at the desk's
  fixed font size is width-bound, so on a wide window the rows stopped short of the bottom
  and the meters and key bar floated around the middle of the screen. Panels are now placed
  independently — meters pinned bottom-left, key bar on the floor — so they hold their
  corners at any window shape. Nothing here is grid-locked; the _look_ is a grid, the layout
  is not.

**Debug stays reachable in the terminal.** Tuning tools are the reason several of these
screens exist, so they may not live only in chrome the view hides. Opened by doubling
`` ` ``, the shape the warehouse renderer already uses for its perf overlay, and suppressed
there because `` ` `` is taken.

**Commitment — both views stay in step.** Because the terminal is the default and the modern
UI is the future payoff, anything built into one has to exist in the other, or the swap
becomes a downgrade rather than an upgrade. The two views share no presentation code — they
share the engine, which is what makes the duplication survivable: the terminal draws from the
same state the modern UI binds to, so they cannot disagree about what is true, only about how
it looks. **This is a real ongoing cost, not a one-off**, and it is the main argument for
keeping the modern UI thin until the phone is designed.

**Still open: what the swap is _narratively_.** Decided that the terminal is the floor and the
phone is the ceiling; not decided how the player crosses over, or whether the crossing is a
single unlock or a graded change. See the open question below.

**Still open: how the smartphone is granted.** Whether it is bought with money, earned
through progression, or delivered by an event; and how much of the modern UI carries over
as-is versus being re-cut for a phone. A design decision, not yet made.

### 4.8 Still TBD

- Levels / worlds: TBD
- **ATF audit debt (captured, undesigned):** skipped log-book entries (in _and_ out) accumulate audit debt — a deferred-consequence compliance mechanic (§4.2). Entirely undesigned: audit trigger, penalty shape, whether audits interact with bills/game-over, and how delirium might cause _accidental_ mis-logging.
- **Investable slots (captured, undesigned):** the player starts with **one** listed instrument and **buys additional slots**, choosing which asset fills each from a list. Turns the watchlist from a fixed fixture into progression + choice — and makes `investables.json` the full _universe_ while `state.assets` becomes the player's listed _subset_, which is the split [docs/persistence.md](docs/persistence.md) §6.4 wants anyway (and shrinks candle scope to listed assets).
  - **Central tension — resolve deliberately:** every other unlock (§4.4) _removes_ friction; more assets _adds_ attention burden, which is this game's core tension. The reading that works: the broker upsells you more instruments and now you have more ways to lose money (on-theme), but it must land as **opportunity first** with the burden as the satirical sting. If it reads as a downgrade, nobody buys slots and the mechanic dies.
  - **Synergies:** single-category early exposure makes category-targeted news (§4.3) land hard; compounds with the automation ladder (§4.4.1), so **ordering matters** — slots before automation could drown players; and a Broker Bob upsell email is a natural `goto` link-action under the trigger system ([docs/event-system.md](docs/event-system.md) §7).
  - **The starting asset is a pacing statement, not just flavor:** starting on the most volatile instrument (MEME) with $1,000 means enormous early variance. Alternative: start boring and make MEME the unlock — temptation as progression.
  - **Slots-with-choice is settled** (not individual asset unlocks): the catalog is the universe, slots are the constraint, the player picks what fills each. This makes `state.assets` the listed _subset_ and `investables.json` the universe — the split persistence already wants.
  - **Selection is permanent** (for now). No delisting, no swapping, no re-picking a slot; a position can go flat but the listing stays. Permanence is what makes pre-purchase performance information worth having.
  - **Implemented in the prototype (T12, 2026-08)** — see [tickets/T12-investable-slots.md](tickets/T12-investable-slots.md). Shape that landed: `slots: (symbol|null)[]` where array length is slots owned; `buySlot` charges from a `progression.json` cost list; `listAsset` fills the first empty slot and there is **no unlist**; `isListed` gates buying. Slots are deliberately **not derived from positions**, because permanence means a flat position still occupies its listing.
  - **The clock gate moved with it.** Claiming the seed unlocks the desk, but time starts only when the player **lists their first asset** (`deskLive`, not `deskOpen`). Onboarding is unbounded by nature and the first listing is the actual commitment — gating on "claimed the money" would start the market clock while the player is still reading the picker.
  - **The watchlist is no longer a permanent fixture.** It started as an always-on sidebar showing the whole catalog, which made "what should I look at" somebody else's decision. It is now a **player-curated tab** beside the desk, starting empty, and both tabs open the same **market browser**: a terminal-style modal to browse the catalog, read each asset's flavor text and volatility, and either **list it on the desk** (permanent) or **watch it** (reversible). Watching is deliberately not the same as listing — an unwatched asset can still be listed, and a watched one can be traded only once listed.
  - **Money does not currently constrain the choice, and that is worth stating plainly.** After the first slot the player has ~$900 against a catalog spanning $0.95–$128.50, so **every asset is affordable** and the price gate never binds (§4.4 ladder). The real constraint is **slot count**: one slot means one asset. Tightening the choice therefore means either more/cheaper slots or a wider price range — the latter is the unsettled economic-ladder decision, not something to slip into a UI pass.
  - **Unlisted assets aren't fully simulated but show real performance — one price model at two resolutions.** Unlisted catalog assets advance on a coarse cadence (daily / session-close) and keep **daily bars only**; putting one in a slot starts tick-by-tick simulation with fine bars. This falls out along the retention line already drawn in `docs/persistence.md` §5 (what's on the desk gets fine bars, what isn't gets daily). **No fabricated indication:** an indication generated differently from the simulation would teach the player a lie they then buy into — the same trap as §5 of that doc.
  - **A price gate can't do the gating work today.** "Can't fill a slot until you can afford one share" never binds: assets span $0.95 (MEME) – $128.50 (MOD) against $1,000 seed money, so everything is affordable on day one. Scarcity has to come from slot count, which _raises_ the stakes of the money-sink-vs-progression question rather than letting price absorb it. (It would only bite if the catalog's price range widened by an order of magnitude.)
  - **Unresolved forks (why this is still captured, not specced):**
    - **Price gate — eligibility threshold or forced position?** Filling a slot could merely _require_ affordability (then the player chooses their own entry), or could **include buying one share at market** (broker opens the position). The latter is a forced trade: no chosen entry price, and it competes directly with trading capital. Leaning threshold-only, to keep the listing decision separate from the trade decision.
    - **Money sink vs progression unlock** — buying a slot competes directly with trading capital, so a cheap or free first slot may be needed to avoid a strictly-bad purchase. And since the price gate doesn't bind (§4.4 ladder progression / real slot fee / no gate at all, scarcity purely from slot count).
    - **Possible reframing that dissolves the above:** no slot fee at all — the cost is the capital committed by holding shares. A listing you never trade then costs nothing, which removes the strictly-bad-purchase failure mode.
  - **Hidden cost:** if slots outgrow a 5-asset catalog, the catalog must grow substantially — **content authoring**, and probably the real budget item. Now a hard requirement rather than a risk: with 5 assets and 5 slots there is no choice to make at all.
- **Sleep / wakefulness (direction captured — design pass still required):** the second health lever — how long the player stays awake continuously. Fits the two-jobs-forever fantasy (trading hours + warehouse shift + bills tick 24/7). Settled direction:
  - **Cot in the computer room** (§4.2) — sleeping at the desk is the on-theme sleep action; exact mechanics (does time skip? partial recovery?) TBD.
  - **Sleep debt feeds delirium, not hard penalties:** high sleep debt spawns **phantoms** — fake bugs/rodents/packages that **vanish when the player tries to deal with them**. A distraction/confusion mechanic that adds chaos rather than punishing directly. (Phantoms should presumably _never_ damage anything real — a phantom rat that costs you money would stop being fun; refinement open.)
  - **Auditory hallucinations (captured — ladder undesigned):** delirium should also hit the ears, on a ladder from subtle to absurd — phantom **notification/doorbell-delivery sounds** at the quiet end, up through **helicopters and sirens** at the loud end. The ladder's tiers, thresholds, and whether sounds carry fake information (a delivery chime that never arrives) need a design pass.
  - **Delirium copies the player's current device (settled):** phantom notification sounds mimic whatever the player currently carries/hears from — **speaker sounds from the office computer, chimes from the flip phone, full alerts/buzzes from the smartphone** (§4.3 phone ladder). The hallucination is personal: it weaponizes the exact sounds the game has been training the player to trust. (Phone-tier progression therefore also changes the _flavor_ of delirium.)
  - **Sound palette requirement:** every device tier's sounds (office speakers, flip-phone chime, smartphone alerts) must exist in the palette **at all times**, not just the player's current tier — stage-3 lies about _unowned_ devices are only convincing if those sounds are available.
  - **Spatial audio (aspiration — research needed):** phantom sounds should ideally be **positioned in 3D space** (a chime coming _from_ the loading dock, a siren outside a particular window). Web tech may make this awkward; research helper libraries before committing. (Note: Three.js ships `AudioListener`/`PositionalAudio` on the Web Audio API natively, so a baseline may already be covered by the renderer we have.)
  - **Extreme sounds are device-independent; the very top lies about the device too:** the loud end of the ladder (helicopters, sirens, etc.) is **device-independent** — those sounds belong to the world, not to any gadget. And at the **highest delirium levels**, phantom sounds may come from devices the player _doesn't own_ — a flip-phone chime while carrying a smartphone, office-speaker alerts while nowhere near the computer. The deception deepens with the ladder: first it mimics what you trust, then it invents devices you don't have.
  - **DXM as a stimulant lever:** the player can take DXM to raise health or "trading performance" **at the cost of sleep debt/delirium** — a chemical trade of present performance for future chaos. Where DXM comes from (purchased? delivered? stockpiled?), its exact effects, and dose/stacking rules are all TBD.
  - **Consolidation (settled): delirium is the ONLY sleep currency.** Sleep debt expresses itself exclusively as delirium — no separate health drain or performance penalty from being awake. One meter, one consequence, one knob (DXM feeds the same meter). Keeps the sleep system legible and keeps its punishment in the confusion channel, not the attrition channel.
  - Still undesigned: wakefulness accumulation rate, recovery model, whether delirium also distorts the _real_ scene visually, phantom spawn rules.
- Progression / scoring: TBD (net worth? "Jared level"? high score?)
- Art style: TBD
- Audio: TBD
- Input: keyboard/mouse (WASD + mouse look for FPS; mouse for trading). Touch/gamepad? Save/persistence: localStorage proposed.

**Open questions:**

- [ ] Transition UX into the warehouse: cinematic "you're fired/kicked out" sequence? Auto-trigger at $0 (current assumption)?
- [ ] Pointer lock for FPS on browsers — assume desktop-only for v1?

## 5. Non-Goals (for now)

- Native mobile builds (web-first)
- Multiplayer — **placeholder for later exploration** (very low priority): not in scope for v1, but the architecture may support it with adjustments — single authoritative GameEngine + command-pattern write path + EventBus are plausible seams (command queue → server relay would be the obvious adaptation). Explore only after the single-player loop is solid; likely needs balance changes to play well with more than one player.
- Server-side anything (unless we decide otherwise) — note: a multiplayer experiment would force this decision

## 6. Decisions Log

| Date | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Rationale                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| —    | WebGL for rendering                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Requirement                                                            |
| —    | Angular as app wrapper                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Requirement                                                            |
| —    | HTML/DOM for complex UI elements                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Requirement                                                            |
| —    | Mixed 2D/3D gameplay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Requirement                                                            |
| —    | Game starts in trading; kicked to 3D warehouse at first balance ≤ 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Onboarding ladder                                                      |
| —    | Start with $1,000 (brokerage only); business account hidden until first warehouse kick                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed                                                              |
| —    | First unpayable bill = warehouse kick + waived bill + grace; later unpayable bills = game over                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Confirmed                                                              |
| —    | Bills onboarded over time: no bills in the first in-game day (grace), then periodic; early gates = margin calls + market close                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Confirmed (scripted reveal still TBD)                                  |
| —    | Debug menu: time-scale, bill-due-now, unlock warehouse, add funds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Confirmed (dev tool)                                                   |
| —    | Short selling + margin leverage (2×) + margin call ladder (warn 25% / liquidate 10%); broker rejects unsound shorts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Confirmed v1                                                           |
| —    | Options: wanted, but design pass required before building (pricing model etc. undecided)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Deferred                                                               |
| —    | Accelerated in-game US calendar; regular/after-hours/closed sessions w/ after-hours notional cap; the calendar gates logistics only, never warehouse work (see weekend-work row)                                                                                                                                                                                                                                                                                                                                                                                                                               | Confirmed v1                                                           |
| —    | After-hours notional cap limits **buys only** (risk-reducing sells never capped); forced liquidation executes only in the regular session — after-hours/open breaches hold the call to the next open                                                                                                                                                                                                                                                                                                                                                                                                           | Confirmed (headless-tested)                                            |
| —    | Trading automation is a tier ladder: simple thresholds → auto trade bot → professional broker (commission). Thresholds = absolute price levels, per asset. Bot orders respect after-hours cap + margin rules                                                                                                                                                                                                                                                                                                                                                                                                   |
| —    | Cleaning supplies are consumables: water/paper-towel baseline always in stock; upgrades mix speed + quality; quality → better sale prices                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Confirmed direction (§4.4.1) — numbers TBD                             |
| —    | Gun sale price considers clean quality **and** photo quality jointly; both done well → "100%" value, flavored as a bonus/premium for doing the job right                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Confirmed direction (§4.2) — curve/cap TBD                             |
| —    | Guns stop deteriorating while actively handled (held / being photographed / in the "out" sale area); decay only punishes abandonment                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Confirmed (§4.2)                                                       |
| —    | "Out" area auto-sells at close of business daily (straight settlement; "auction" = flavor only); the 100% value jitters a few percent, **rolled at settlement** so it can't be optimized — a fun random bonus                                                                                                                                                                                                                                                                                                                                                                                                  | Confirmed (§4.2)                                                       |
| —    | Deliveries are the "in" side: new shipment each business day drives sort/manage; ramping/randomization applies to incoming loads                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Confirmed (§4.2)                                                       |
| —    | Staged guns can be unstaged any time before the close settlement; placing a gun back in the warehouse restores its fouling interval (decay timer reset) — but the gun keeps its fouling _level_: unstaging buys time, never cleans                                                                                                                                                                                                                                                                                                                                                                             | Confirmed (§4.2)                                                       |
| —    | Gun condition is a single unified fouling bar ("health bar"): rust + contamination + rodent fouling in one measure; cleaning reduces fouling per tool tier                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Confirmed (§4.2)                                                       |
| —    | Play area is one contiguous map: office/computer room (trading), loading dock (deliveries in), storage room (holsters), main work room (sort/clean), photography room, outgoing/"out" area. **Room footprints swapped in the prototype** — the office holds the old storage footprint and vice versa, so the cot is off the traffic line and the desk sits under its own lights. **Door graph: the two top rooms connect only to the work room and the dock; there is no passage between storage, photo room and office.** No floating room labels — a room is read from its flooring, its props and its light | Confirmed (§4.2) — layout metrics TBD                                  | Confirmed (§4.2) — layout metrics TBD; front-door wall open |
| —    | Trash doesn't damage health directly — it feeds the infestation level; candidate health hazard is **direct interaction** with rodents/droppings (refinement open)                                                                                                                                                                                                                                                                                                                                                                                                                                              | Direction confirmed (§4.2)                                             |
| —    | Sleep/wakefulness second health lever: cot in the computer room; sleep debt → **delirium** (phantom bugs/rodents/packages that vanish on contact — chaos, not hard penalty); **DXM** raises health/trading performance at the cost of sleep debt                                                                                                                                                                                                                                                                                                                                                               | Direction captured (§4.8) — mechanics TBD                              |
| —    | Office/computer room contains a cot (sleep at the desk)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Confirmed (§4.2)                                                       |
| —    | Log book is an explicit loop part: log guns **in and out**; optional, but skips accumulate **ATF audit debt** (undesigned mechanic)                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Direction captured (§4.2, §4.8)                                        |
| —    | Delirium includes an **auditory hallucination ladder** (phantom notification/doorbell sounds → helicopters/sirens); phantoms **copy the player's current device sounds** (office speakers / flip-phone chimes / smartphone alerts); extreme sounds (helicopters/sirens) are device-independent; at the highest levels phantoms may use **devices the player doesn't own**                                                                                                                                                                                                                                      | Captured (§4.8) — ladder TBD                                           |
| —    | Delirium sound palette must include **all device tiers at all times** (stage-3 lies reference unowned devices); **spatial audio** targeted for phantom sounds — web-tech research needed (§4.8, §7)                                                                                                                                                                                                                                                                                                                                                                                                            | Confirmed (§4.8)                                                       |
| —    | **Delirium is the only sleep currency** — sleep debt expresses solely as delirium; no separate health/performance drain from wakefulness; DXM feeds the same meter                                                                                                                                                                                                                                                                                                                                                                                                                                             | Confirmed (§4.8)                                                       |
| —    | Phone ladder: **flip phone** (text-style notifications only) → **smartphone** (email + bill pay + light alerts, interactive) → **basic trading buttons**; historical charts never leave the desk                                                                                                                                                                                                                                                                                                                                                                                                               | Direction captured (§4.3) — costs/unlocks TBD                          |
| —    | Trading desk is a smooth 3D↔2D transition (approach computer → 2D trading UI; exit → back to 3D room), not a hard screen swap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Confirmed (§4.2) — transition treatment TBD                            |
| —    | Rodent-control upgrade ladder (pesticides / cats / exterminator subscription, etc.); opening delivery packages generates floor trash that must be cleaned; packages are carryable — open them wherever, so trash placement is player-managed (for better or worse)                                                                                                                                                                                                                                                                                                                                             | Requirements captured (§4.2) — mechanics TBD                           |
| —    | Accessory deliveries (scopes, extended mags, grips…) packaged with/on compatible guns to boost sale price; compatibility = **rails + rail slots + accessory classes** (optics=small / scopes=large / accessories=lights-lasers); rail types cap classes (dovetail: basic optics only; handgun _lower_ Picatinny: accessories only, no optics — some handguns add a scope rail on top; full Picatinny/M-LOK: anything); slot limit = capacity; tone: goofy, not a full attachment sim                                                                                                                           | Compatibility settled (§4.2) — catalog/stacking/consumption TBD        |
| —    | **Most interactables are physics objects** (mostly guns and boxes) — rigid-body props, not kinematic; flips the "no physics needed" assumption (ARCHITECTURE §4.2 → Three.js + Rapier direction)                                                                                                                                                                                                                                                                                                                                                                                                               | Direction confirmed (§4.2) — library/perf/TBD                          |
| —    | **Crates belong to the Loading Dock only** — loose guns lie directly on the floor, not on decorative crates (crates read as delivery packages; a box-strewn work room confused playtest prep). Delivery zone stays dock-only                                                                                                                                                                                                                                                                                                                                                                                   | Confirmed (playtest-prep polish)                                       |
| —    | **Warehouse controls split by verb:** E = pick up / put down (toggle), F = interact (stations/targets); handling is one continuous verb, stations are another. Drops land in front of the player; crates open in place or carried-and-open                                                                                                                                                                                                                                                                                                                                                                     | Confirmed (playtest-prep polish)                                       |
| —    | **A run starts with zero loose guns** — the work room begins empty; initial inventory is sealed delivery crates (×3 day-1) at the loading dock. Guns enter the world _only_ by opening a crate (carry → open → guns + packaging waste at the opening spot). Fresh save = Mon Jan 5 2026 08:00                                                                                                                                                                                                                                                                                                                  | Confirmed (playtest-prep polish)                                       |
| —    | **Warehouse work is never time-gated** — the player can always act in the warehouse (pick up, clean, photograph, stage, open crates), weekends/nights/holidays included. The business calendar gates only **logistics**: new deliveries (in) and settlement of staged guns (out — the buyer "pickup") run on business days, settling at the business-day close. **No HUD announcement** of hours or capabilities — players discover the schedule by playing (the dock-schedule banner was debug scaffolding, removed)                                                                                          | Confirmed (clarified by user; supersedes the earlier 8–18 window idea) |
| —    | **Movement verbs: Shift = sprint (×1.75), C = crouch** (eye 1.7 → 0.95 m, speed ×0.5); office gets a lounge corner (couch + coffee table) with collision-only blockers. What crouch is _for_ (hide from rodents? peer under benches? pure flavor?) is **TBD**                                                                                                                                                                                                                                                                                                                                                  | Confirmed (playtest-prep polish); crouch purpose TBD                   |
| —    | **Front door labeled "Outside Place":** approach produces increasingly unsettling/chaotic visuals + sounds; going through **rolls credits** — the humorous win for players who leave                                                                                                                                                                                                                                                                                                                                                                                                                           | Confirmed (§4.2, §4.6) — escalation curve/scoring TBD                  |
| —    | Investables are game content assets (JSON catalog w/ categories), not engine code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Confirmed v1                                                           |
| —    | General event system: per-phase event catalogs, shared scheduling; trading events = news affecting market/category/asset, ±, magnitude & duration as data                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Confirmed (catalog details TBD)                                        |
| —    | Bills become calendar events in a general content-driven event system (JSON catalog, fixed/cron schedules, maxOccurrences, canDelay + delayPenalty); holidays stay calendar infrastructure, not events                                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed direction (§4.3.2; schema TBD)                               |
| —    | Bills auto-pay unless actively delayed (player choice, delayPenalty) or unpayable (fail ladder); maxOccurrences = scheduling bound only; first kick stays scripted                                                                                                                                                                                                                                                                                                                                                                                                                                             | Confirmed                                                              |
| —    | Holiday definitions become packaged content (build-time modifiable, localizable packages); federal rules = default package                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Confirmed                                                              |
| —    | Trading UI tabbed redesign (positions / personal finances / email)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Needs its own spec pass                                                |
| —    | CalendarScheduler built: interval/fixed/cron-lite modes, occurrence caps, serialized schedule state; kick genuinely waives the bill (reset + full grace)                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Confirmed (headless-tested)                                            |
| —    | Trading is a full game, not a mini-game                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Needs its own deep spec                                                |
| —    | Real-time clock with randomized events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed                                                              |
| —    | Win condition deliberately unresolved; high score is a candidate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Defer until systems are fleshed out                                    |
| —    | Jobs compete for attention, ramped gradually (calendar/schedules later)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Confirmed                                                              |
| —    | Rust timers + rat infestation as gun-broker decay systems                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Confirmed                                                              |
| —    | Time runs everywhere concurrently; free switching once unlocked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Confirmed                                                              |
| —    | Manual checking early; smartphone notifications as unlockable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Confirmed                                                              |
| —    | Separate persistent accounts; one-way cash-out to personal account = candidate scoring                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed direction                                                    |
| —    | Photo quality affects price; steadiness/sway mechanic + photo gear unlocks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Confirmed                                                              |
| —    | Health zero in warehouse → game over (polish later)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Confirmed v1                                                           |
| —    | Free two-way $ transfers business ⇄ brokerage; one-way cash-out to personal from either                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Confirmed                                                              |
| —    | Bucket discipline: brokerage = trading only (buys debit, sells credit); business = gun-broker earnings/holsters; transfers are the only bridge                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Confirmed                                                              |
| —    | No offline progress — game only functions while active                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed                                                              |
| —    | Pause on focus loss (no catch-up simulation); debug option to disable the pause (playtest convenience), persisted with the save under the `debug` key                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Confirmed                                                              |
| —    | Save system: multiple slots + periodic autosave                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Confirmed                                                              |
| —    | WebGL layer: Three.js (vanilla); pivot only if outgrown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Confirmed                                                              |
| —    | Trading fail state: periodic escalating bill; can't cover → game over                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Confirmed                                                              |
| —    | Warehouse visual language: drop ceiling + fluorescents, 70s carpet (main room) / linoleum (rest), eggshell sheet rock; guns at 1.3× scale                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Confirmed (styling pass)                                               |
| —    | Unified notifications under engine-owned email (defined `from` field; normal/silent delivery modes); bills+earnings+transfers unify into a finance ledger with a pending-bills table; trades/P&L out of scope                                                                                                                                                                                                                                                                                                                                                                                                  | Confirmed (§4.3.3)                                                     |
| —    | No TradingView watermark in the chart (official `attributionLogo: false`; Apache-2.0 doesn’t require attribution); “View licenses” menu item lists bundled libraries — links stand in for license texts until the proper build                                                                                                                                                                                                                                                                                                                                                                                 | Confirmed                                                              |
| —    | Trading tab order: Email, Finance, Trade, Positions — notifications and money lead; Trade stays the default landing tab                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Confirmed                                                              |
| —    | Gameplay event system is a declarative **rule** system (`when` triggers / `if` conditions / `then` effects), **not a scripting language**; calendar becomes just one trigger source                                                                                                                                                                                                                                                                                                                                                                                                                            | Confirmed (rationale in docs/event-system.md §1)                       |
| —    | Trigger sources v1: `calendar` (schedule sugar), `command`, `emailOpened`, `flagSet`, internal `raise`; `raise()` is an engine **and** effect API, so events can chain into consequences                                                                                                                                                                                                                                                                                                                                                                                                                       | Confirmed                                                              |
| —    | Bounded trigger dispatch (max chain depth + per-dispatch fire budget) with a loud overflow warning — cascade guard, never a silent drop                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Confirmed                                                              |
| —    | Effects v1 is a **placeholder** vocabulary (email, tx, setFlag, unlock, toast, priceShock, schedule, raise) over an open code-extension registry; `bill` becomes a composite behavior                                                                                                                                                                                                                                                                                                                                                                                                                          | Confirmed as placeholder                                               |
| —    | No `sequence` concept — chains via `setFlag` → `flagSet` trigger → `schedule`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Confirmed                                                              |
| —    | Notification link-actions: content-defined actions on **existing** UI (`payBill` / `deferBill` / `goto`), gated by client tier; content that invents new UI is out of scope                                                                                                                                                                                                                                                                                                                                                                                                                                    | Confirmed direction                                                    |
| —    | Notification **clients**: desk = full, flip phone = limited/read-only, smartphone = full client (email + bill pay + light alerts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Confirmed (tier costs TBD w/ ladder)                                   |
| —    | Event-system spec split into `docs/event-system.md` (index at `docs/README.md`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Confirmed                                                              |
| —    | Persistence: **IndexedDB** for anything that grows (SQLite deferred — a save is a snapshot, not a database); hot snapshot split from append-only logs                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Confirmed (docs/persistence.md)                                        |
| —    | Candle lifecycle: fine 2-game-min ticks for the **last 3 trading days**, then **daily OHLC forever**; compress at session close; the coarsest level is the archive                                                                                                                                                                                                                                                                                                                                                                                                                                             | Confirmed (numbers are tuning)                                         |
| —    | Chart history is **generated from asset characterization**, not fabricated randomly or derived from a seed; must stay consistent with real price dynamics                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Confirmed                                                              |
| —    | **Not event sourcing** — the event log is a record, never a replayable source of truth                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed                                                              |
| —    | Trading automation thresholds evaluate on **live ticks, not bars** — retention must not change bot behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Confirmed                                                              |
| —    | **Onboarding arc**: rich-uncle email → open it → claim seed money → desk unlocks → buy first investable slot → clock starts. Built as _content on the trigger system_, not a hardcoded tutorial (docs/event-system.md §10)                                                                                                                                                                                                                                                                                                                                                                                     | Confirmed                                                              |
| —    | **The seed grant replaces the `START_CAPITAL` grant at newGame** — the run starts at $0 and the money arrives by claiming. Supersedes "Start with $1,000 (brokerage only)"                                                                                                                                                                                                                                                                                                                                                                                                                                     | Confirmed                                                              |
| —    | **Seed grant is $1,000.** Settled as the starting number: enough for a couple of assets but not the best one. Tuning until the price ladder lands — it is exactly what makes the slot price gate bind or decorative                                                                                                                                                                                                                                                                                                                                                                                            | Confirmed (tuning)                                                     |
| —    | **Locked UI is invisible; locked slots are visible.** Tabs the player hasn't unlocked are hidden entirely; unfilled investable slots render as **dashed `+` placeholders showing the cost** — the player sees what they're working toward instead of a disabled screen                                                                                                                                                                                                                                                                                                                                         | Confirmed                                                              |
| —    | **The clock is paused until the player buys their first slot/asset.** Onboarding time is unbounded by nature (a reader reads slowly), so billing and market time must not run against it. Enforced as a gate in `tick()`, not a rule                                                                                                                                                                                                                                                                                                                                                                           | Confirmed                                                              |
| —    | The price model has **no expected return**: drift is a zero-mean symmetric walk in price space, so the −σ²/2 drag makes expected wealth _negative_ and buying a high-priced asset is strategically inert. Making a price tier also carry a return tier is a design change (`drift` field + volatility retuned down ~10×), not a content tweak                                                                                                                                                                                                                                                                  | Captured (§4.4)                                                        |
| —    | At the asset-manager tier the player **hires/fires whichever broker they want** — the top automation tier becomes a relationship, not a purchase                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Captured, undesigned (§4.4.1)                                          |
| —    | Asset economic ladder (AMMO/MEME as bleeders → GUN/JRC/MOD → a BLUE-class above the seed grant) proposed and simulated but **not accepted**. Open: the volatility drop is a feel change, long-session runaways need a ceiling, and "cheap = trap" may be too harsh since the player can cut a bleeding position loose                                                                                                                                                                                                                                                                                          | Flagged, user's call                                                   |
| —    | **Ledger rows must record which account moved** — `Transaction` currently has no account fields, so a money effect can't say where money goes. Adds `account` / `to`, a signed `tx` payload, and a new `grant` kind for money from outside the working accounts (docs/event-system.md §6.1)                                                                                                                                                                                                                                                                                                                    | Confirmed (gap found in onboarding planning)                           |
| —    | Investable slots: **slots cost money** — the dashed `+` placeholder shows a price, so the first slot is a money sink (resolves the earlier "money sink vs progression unlock" fork toward sink). Cost curve undesigned → tuning                                                                                                                                                                                                                                                                                                                                                                                | Confirmed (curve TBD)                                                  |
| —    | Investable slots **built in the prototype** (T12): slots own the constraint, listings are permanent, and the clock starts on the **first listing** rather than on claiming money                                                                                                                                                                                                                                                                                                                                                                                                                               | Confirmed                                                              |
| —    | The **watchlist is player-curated and starts empty**, moved from a permanent sidebar to a tab beside the desk; both tabs open one **market browser** modal offering _list on desk_ (permanent) or _watch_ (reversible)                                                                                                                                                                                                                                                                                                                                                                                         | Confirmed                                                              |

| — | **Money does not constrain asset choice today** — ~$900 after slot one against a $0.95–$128.50 catalog makes everything affordable. The binding constraint is **slot count**, so tightening the choice means more slots or a wider price range (the latter is the unsettled ladder decision) | Captured |
| — | Investable slots: **slots-with-choice** settled (catalog = universe, slots = constraint, player picks what fills each); catalog must outgrow max slot count or there is no choice | Confirmed |
| — | Investable slots: **selection is permanent** for now — no delist/swap; a position can go flat but the listing stays | Confirmed |
| — | Investable slots: unlisted assets show **real** performance via **one price model at two resolutions** (coarse daily cadence + daily-only bars unlisted; tick simulation + fine bars once listed). No fabricated indication — it would teach a lie the player buys into | Confirmed |
| — | Investable slots: the **price gate doesn't bind** at the current catalog ($0.95–$128.50 vs $1,000 seed), so scarcity must come from slot count — which raises the stakes of the still-open money-sink-vs-progression-unlock fork | Confirmed (fork open) |
| — | **The inbox is the entry point in both trading views** — email is the first tab and the DOS terminal opens on `F1 MAIL`, because the onboarding arc is an email link action and a player landing on an empty desk has to hunt for the one thing that moves the game | Confirmed |
| — | **The DOS terminal is the baseline presentation; the modern UI becomes the smartphone unlock.** Not a toggle — the player earns their way off the terminal, so the phone is a payoff rather than a menu option | Confirmed |
| — | The terminal carries **three apps** (desk / mail / finance) behind a menu bar, because a single screen would strand the onboarding arc, which is itself an email link action | Confirmed |
| — | The warehouse desk is dressed as a 1980s workstation: deep CRT, yellowed tower, keyboard, and **no mouse** — the missing pointing device is content, and it makes a future touch device mean something | Confirmed |

## 7. Next Steps

1. Design the central real-time clock / event bus + account/state model (the backbone all loops hang off; all state persists across modalities).
2. Dedicated design pass: **Trading Simulator** (full game in its own right).
   2b. Build the gameplay event system per **[docs/event-system.md](docs/event-system.md)** — rule registry, bounded dispatcher, v1 effects, then port `bill` onto it (T10). The trading news catalog (market/category/asset targets) replacing the prototype's random shocks rides on `priceShock` afterwards; warehouse catalog TBD.
   2c. Options design pass (pricing model, menus, progression gating) before any implementation — see §4.1.2.
   2c-bis. **Upgrade systems design pass** (§4.4.1): settled — threshold semantics (price levels, per asset), tier ladder shape, consumable cleaning with free baseline. Remaining: tier-1 hit behavior (notify vs. auto-execute), broker commission shape, unlock/purchase model, per-tier numbers.
   2c-ter. Multiplayer: placeholder only (very low priority) — explore after the single-player loop is solid; see §5.
   2c-quater. Research **spatial audio** options for the warehouse/delirium sounds (§4.8): Three.js `PositionalAudio` baseline vs. Web Audio API helpers vs. dedicated libs.
   2d. Build the calendar event system prototype: `events.json` catalog + minimal scheduler; port bills onto it (§4.3.2).
   2f. Persistence rework per **[docs/persistence.md](docs/persistence.md)**: `SaveBackend` port, hot/cold split, candle engine state + 3-day/daily lifecycle, `InvestableDef` characterization. Blocked on the chart time-axis spike (§7 of that doc).
   2e. Spec pass: **trading UI workspace redesign** — full-screen tabs vs. sidebar tabs, and the **VS Code-style customizable workspace** idea (drag panes side by side / stack multiple in one view). Notes:
   - On-theme: the workspace _is_ the attention-economy lever for the trading job (cf. smartphone unlock, §4.4); pane layouts are candidate **progression unlocks** ("second monitor").
   - Caution: a general drag/drop/split layout engine is product-scale UI work. Cheap 80% alternative: fixed **snap layouts** cycled by a button — validate multi-pane demand in playtests before building any layout engine.
   - Preset-name flavor potential: _The Degenerate_ (six charts, no ticket), _The Degen-lite_ (defaults), _Mom's Facebook Page_ (email full screen).
   - **Current prototype model (settled)**: full-width **tab bar across the top of the trading view** — Trade (watchlist | chart | ticket | P&L/treasury strip; bill + defer live in the Finance tab, _not_ the global top bar), Positions, Finance, Email; each non-trade tab owns the whole area below the tab bar. **No layout toggle** — the sidebar↔split snap experiment was dropped: rearranging the _within-trade_ view didn't feel like a real split (and glyph-only buttons weren't understood). The idea that survives: splitting **two tabs** side by side (e.g. Trade | Email) — deferred until telemetry says players context-switch enough to want it.
   - **Playtest gating**: tab telemetry (`prototype/src/app/telemetry.service.ts`, readout in the debug menu) records opens + dwell per tab. If Positions/Finance/Email dwell ≈ 0, the spec shrinks to "maybe one full-screen email pane, unlocked as progression". Open questions: does tab-per-screen break trading flow (checking Email means leaving the chart)? How often do players context-switch mid-run?
3. Detail the gun broker pipeline: stage-by-stage mechanics, gun value model, rust/infestation tuning, photography/steadiness tuning.
4. Define the gun broker "goal" that returns the player to trading.
5. Later: infestation mechanics + upgrade catalog; photo gear unlocks; smartphone; calendar/trading-hours juggling.
6. Eventually resolve: win condition vs cash-out high score; death-state polish.
7. Pick libraries: Three.js (FPS) + charting lib (trading).
8. Throwaway tech spike: Angular shell + Three.js canvas + DOM trading view + event bus.
9. **3D asset family pass**: wire the sample GLBs (pistol / shotgun / AR-15 — pipeline in ARCHITECTURE.md §5.1, builders in `references/blender-asset-builders.py`) into the warehouse renderer as pickup-able meshes; extend the gun catalog to real meshes (8 guns); prop family (cleaning bench, camera, holsters, delivery packages).
