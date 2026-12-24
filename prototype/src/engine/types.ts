/**
 * Two accounts: the one you spend from, and the progression currency.
 *
 * It used to be three — BUSINESS and BROKERAGE were separate buckets with a free transfer
 * between them, on the reasoning that gun money and trading money are two jobs (DESIGN §4.1).
 * Collapsed, because the split never became a mechanic and it taxed the core loop instead:
 * gun income lands in one bucket, the trading balance is empty after the back rent is cleared,
 * and a bill paid from the default source was refused on an account that was short while the
 * player demonstrably had the money. `liquid` already summed them everywhere it mattered, and
 * the one real difference — `equity()` excluding business, so gun proceeds were not leverage —
 * was defeatable with a single free keystroke.
 *
 * SAVING IS NOT SPENDABLE, which is why it is not in a separate "spendable" type any more:
 * `cashOut` is its only writer, and it also syncs the slot ladder and fires the back-rent beat.
 * A transfer into savings would bank money without paying for the rung it earned.
 */
export type AccountName = 'cash' | 'savings';

export interface Asset {
  symbol: string;
  name: string;
  price: number;
  /** fraction of price moved per market tick (std-dev-ish) */
  volatility: number;
  /** market category (crypto / tech / …) — the event system targets categories */
  category: string;
  /**
   * Weekly dividend, as a FRACTION OF THE POSITION'S MARKET VALUE (0.01 = 1%). Absent or 0
   * means the instrument pays nothing, which is the default for every entry but MOD.
   *
   * It is the only part of an asset's return that CANNOT be shocked away. Drift is a per-minute
   * term that a crash wipes out, so the whole case for holding the safest asset rests on a walk
   * that can still lose; a dividend is paid on shares held and is not. That is what makes MOD
   * "slow and steady" a strategy rather than a consolation prize.
   *
   * ⚠ LONGS ONLY. A short position is excluded from the payment outright — it neither receives
   * one nor owes one (ruled 2026-12-27; see `payDividends`). Charging a short would be the
   * more realistic reading, but it is a second mechanic the player cannot see coming off the
   * position row.
   */
  dividendYield?: number;
}

/**
 * A tradable instrument as authored in the game content catalog
 * (src/assets/game/investables.json) — managed like models/textures:
 * data files, not code.
 */
export interface InvestableDef {
  symbol: string;
  name: string;
  category: string;
  startPrice: number;
  volatility: number;
  flavor?: string;
  /** Weekly dividend as a fraction of market value; absent means it pays nothing. */
  dividendYield?: number;
}

export interface Position {
  symbol: string;
  qty: number;
  avgCost: number;
}

export type GunModel = 'pistol' | 'shotgun' | 'rifle';

export interface Gun {
  id: string;
  name: string;
  /**
   * Which catalog entry this is (src/assets/game/guns.json) — identity, grade, MSRP,
   * material. Added in T46. ⚠ `model` below is the OLD placeholder family and stays for
   * renderer compatibility; T38 is the ticket that makes the renderer load the real GLB
   * by `contentId`. Until then `model` is derived from the catalog's `family`.
   */
  contentId: string;
  baseValue: number;
  /** visual/physical archetype — which placeholder model to draw (superseded by contentId, T38) */
  model: GunModel;
  /**
   * 0..1 fouling level (rust/contamination unified).
   *
   * Value is TWO ADDITIVE SHARES of baseValue, not one product:
   *   condition$ = baseValue * (1 - RUST_VALUE_LOSS * rust) * CONDITION_SHARE   (0.65 of latent)
   *   photo$     = baseValue * (photo ?? 0) * PHOTO_SHARE                       (0.35 of latent)
   * so fouling scales the condition share only and never multiplies the photograph away.
   */
  rust: number;
  /**
   * Fouling by region (T77). **Absent = uniform, derived from `rust` on first read**, so a save
   * written before the bench had a place to put the rag needs no migration — see `engine/fouling.ts`.
   *
   * ⚠ `rust` IS THE MEAN OF THIS MAP, NOT AN INDEPENDENT NUMBER. Write a region and the mean follows
   * through `syncRust`; write `rust` directly and the map is stale until something calls `foulOf`.
   * Nothing outside `engine/fouling.ts` should do either.
   */
  foul?: import('./fouling').FoulMap;
  /** photo quality 0..1 once photographed at the photo station; null = not yet */
  photo: number | null;
  /**
   * Sheets of film left on the instant camera (tickets/T69). **Absent or undefined = unlimited**,
   * which is what a digital camera has and what every gun is before the station is used —
   * so an existing save needs no migration and no read site has to distinguish "never shot"
   * from "no film left".
   *
   * Set to `PHOTO_SHOTS_TIER1` the first time a tier-1 station is used on this gun, and
   * counted DOWN. Tier 2 and above never write it, because a digital camera does not run out.
   */
  shotsLeft?: number;
  /** being carried by the player (one gun at a time) */
  carried: boolean;
  /** staged for auction in the outgoing zone */
  staged: boolean;
  /** still sealed inside a delivery package — not in the world yet */
  packed: boolean;
  x: number;
  /**
   * Height off the floor, metres. T68.
   *
   * Optional: every gun that is not staged sits at y 0 and the renderer already treated a missing
   * y as 0, so a save written before this needs no migration. A staged gun gets one from
   * `stageSlot()` so it lands INSIDE the gaylord rather than on the floor underneath it.
   */
  y?: number;
  z: number;
  /**
   * Yaw at spawn, radians (T46). Gun bodies are DYNAMIC with axis-aligned box colliders,
   * so without this every gun in a heap settles the same way and a pile of 34 rifles reads
   * as a rack. Purely cosmetic; pre-T46 saves have no `rot`, so readers default to 0.
   */
  rot: number;
  /** settled/sold at auction (kept for run stats + save compat) */
  pickedUp: boolean;
  /**
   * LOG BOOK (T75). `logged` is CURRENT state — is this gun checked into the book right now?
   * `loggedOut` is the historical fact that it was ever checked back out.
   *
   * Both optional, and a save written before T75 has neither, which reads as "never logged" —
   * the same no-migration rule `delirium` and `rats` follow. `?? false` at every read.
   *
   * ⚠ They are written by NOTHING until the pedestal is found, which is the point: the brief asks
   * to track non-compliance from the START of the session, before the mechanic is revealed. So a
   * gun sold in the first hour is already MISSING from the book. The FINE, by contrast, only runs
   * from `logbook.foundAtMs` — see the LogBook doc and T75 §3.
   */
  logged?: boolean;
  loggedOut?: boolean;
  /**
   * Game-ms this gun left the building (T75). Optional; absent on every gun that has not sold.
   *
   * Needed because the monthly assessment is a WINDOW, not a total: without a timestamp on the gun
   * itself, "non-compliance this month" can only mean "non-compliance ever", and the first
   * assessment would price the whole run at once. ⚠ Set at the auction settlement, which is the
   * only exit a gun has.
   */
  soldAtMs?: number;
}

/**
 * THE LOG BOOK (T75). The ATF's copy of what came through the building, and the one place
 * that knows whether the player has ever seen it.
 *
 * Optional on `GameState` for the usual reason; readers use `s.logbook`.
 */
export interface LogBook {
  /** Has the pedestal been uncovered? Latched once, never unset — like `ratsUnleashed`. */
  found: boolean;
  /**
   * Game-ms the pedestal was uncovered, or 0 if never. THE LINE between tracking and fining:
   * non-compliance is counted from the start of the run, but only guns handled AFTER this are
   * assessed, so a player cannot be fined for a rule they were never told (T75 §3).
   */
  foundAtMs: number;
  /**
   * Real-ms toward the next decoy re-roll — a SAWTOOTH, 0..LOG_JITTER_MS.
   *
   * ⚠ Do NOT seed anything off this. It resets to 0 on every re-roll, so a value derived from it
   * repeats on the same schedule forever, and because it climbs every frame a value read as an
   * integer reshuffles the page every FRAME. Use `page`.
   */
  jitterMs: number;
  /**
   * Monotonic count of decoy re-rolls (T75). THE PAGE IDENTITY.
   *
   * ⚠ Added because the first pass seeded `logOptions()` off `jitterMs` and got both failures at
   * once: the view redraws the list every frame, so an integer read of a climbing sawtooth is a
   * new shuffle per frame (unreadable noise), while the wrap back to 0 means the arrangement only
   * ever recycles through the same handful. A counter fixes both: one stable page per generation,
   * a different one each generation, forever.
   */
  page: number;
  /**
   * The ATF claim outstanding, in dollars. Garnished off every positive credit
   * (`ATF_GARNISH_RATE`) until it reaches 0.
   */
  owed: number;
  /** What has actually been collected against `owed` — the finance tab reconciles these two. */
  paid: number;
  /**
   * The month boundary the last assessment covered, as `year*12 + month`. Stops one month being
   * assessed twice if the clock crosses a boundary inside a single tick.
   */
  lastAssessed: number;
}

export interface Package {
  id: string;
  x: number;
  z: number;
  /**
   * Body height off the floor, T75. Absent means the floor — every crate in the delivery zone, and
   * any save written before this — so there is no migration.
   *
   * ⚠ The physics body spawns at this height, not at the mesh's. A crate that rides on another has
   * to be placed there by its AUTHOR (`makeHolsterBoxes`): the renderer puts every package body on
   * the floor and lets Rapier sort it out, which is the wrong sort for a pile that has to stand up
   * on load rather than after a second of settling.
   */
  y?: number;
  opened: boolean;
  /** being carried by the player (exclusive with carrying a gun) */
  carried: boolean;
  /** guns sealed inside — materialize at the opening spot */
  count: number;
  /**
   * Holster stock sealed inside, instead of guns (T75). Optional; a package with neither or with
   * `count` only is a gun shipment, so a pre-T75 save needs no migration.
   *
   * ⚠ A holster box does NOT count toward filth, and neither does a holster — but that is already
   * true structurally rather than by rule here: `filthDensity` counts `trash`, unstaged `guns` and
   * `rats`, and a package is none of those. The box stack hiding the log book is therefore free on
   * the meter, which is what lets it sit on the floor without making the place filthier. There is
   * a test asserting it rather than a comment relying on it.
   */
  holsters?: number;
}

export interface TrashItem {
  id: string;
  x: number;
  z: number;
  /**
   * What kind of mess this is. T67.
   *
   * Optional, and `undefined` means packing waste — the shape every save written before T67
   * holds. A save migration for a NEW optional field is exactly what the project does not do;
   * the readers treat a missing kind as the old kind instead of guessing.
   *
   * `pee` is the one with a side effect beyond looks: it carries the GUN stink cue, so it is
   * the only kind that smells. `droppings` is the visual half of §4.8's health lever — the
   * prop is here, the damage is not.
   */
  kind?: 'waste' | 'box' | 'droppings' | 'pee';
}

/**
 * A rat. T68 req. 5/6 (settled).
 *
 * Rats are FILTH-PRODUCING, not merely filth: they add droppings on a timer, and T68 req. 5 makes
 * that timer SHORTER as the room gets filthier, which is the propagation loop the ticket asked
 * for. They arrive after the first new door unlocks and they PERSIST — the user ruled that a
 * one-time reveal would leave a rat that does nothing, which reads as a bug.
 *
 * `bornMs` is game time, so the dropping cadence survives a save without a second clock.
 */
export interface Rat {
  id: string;
  x: number;
  z: number;
  /** game ms the rat arrived; the dropping cadence is measured from here */
  bornMs: number;
  /** game ms this rat's last dropping was laid; `undefined` = never laid one yet */
  lastDropMs?: number;
  /**
   * T70 item 6 — where this rat lives. An index into the engine's roam rects, chosen at spawn.
   * ⚠ All four fields below are OPTIONAL and were added after saves started existing, which is
   * why none of them needs a migration: a loaded rat without them simply picks a home and a
   * target on its first tick.
   */
  home?: number;
  /** the point it is making for; `undefined` = it has not picked one yet */
  tx?: number;
  tz?: number;
  /** real ms it will sit still before the next dart */
  waitMs?: number;
  /**
   * Current speed, m/s, EASED toward the dart speed rather than switched to it (T74).
   *
   * ⚠ This is the field the jitter was about. The rat GLB has **no animation clips** — 204
   * triangles, zero animations — so everything the player reads as "animation" is this position
   * stepping. A rat that went 0 → full speed → 0 in one frame each way is a teleport with a
   * pause, which is what "decimated and jittery" was describing. `undefined` on a loaded save
   * means "start at rest", which is the same thing the old code did on its first frame.
   */
  sp?: number;
  /** The heading it is travelling on, radians. Eased in the RENDERER, which owns the mesh. */
  hd?: number;
}

export interface Holster {
  id: string;
  x: number;
  z: number;
  collected: boolean;
}

/**
 * Delirium, T67. Effects are a function of the TIER, not a set that accumulates as tiers are
 * crossed: an effect that first appears at tier 1 is present at tiers 1, 2, 3 and 4, and one that
 * appears at tier 3 is present at 3 and 4 (T67 §3a, "every step includes the previous level's
 * effects"). Nothing is stored, so nothing can drift from the bar and there is no expiry to build.
 *
 * `sinceSleepMs` is the ramp's other input and it is in GAME milliseconds, because the clock is
 * the thing being measured against. `filth` is not stored — it is read off `trash.length` when
 * the ramp runs, so there is one truth about how dirty the place is rather than a copy that can
 * drift from it.
 */
export interface Delirium {
  /** 0..1 across all four tiers. The bar the warehouse STATUS panel draws. */
  level: number;
  /** Tier 1..4 derived from `level`; kept so a drawn effect can name the tier that drew it. */
  tier: number;
  /** Game ms since the last cot sleep. Resets with the rest of the struct. */
  sinceSleepMs: number;
  /**
   * The delirium system's own SLOW reading of the room, 0..1, approaching `filthFrac` with a
   * one-pole filter (`rampDelirium`). The HUD's FILTH bar is the instant figure; this is the one
   * delirium is weighted by, so standing in a filthy room builds rather than arriving.
   *
   * Optional so an unmigrated save carries none and starts at zero — which is the correct start,
   * since the filter's whole job is to begin below the room and climb.
   */
  filthExp?: number;
  /**
   * The CONSUMABLE band, in bar units: what the player has taken on (killing a rat) or bought back
   * (a holster), accumulated. Positive costs, negative relieves.
   *
   * ⚠ It exists because `level` is not the player's to write. `rampDelirium` recomputes `level`
   * from the awake term and the filth exposure every tick, so a consumable that wrote `level`
   * directly was erased on the next frame — measured, a holster took the bar 0.500 -> 0.350 and the
   * very next tick put it back to 0.000. The consumables therefore write HERE and the ramp reads
   * this, which is the only way an effect can outlive the frame that caused it.
   *
   * Optional so an unmigrated save carries none, which is the correct start: nothing spent yet.
   */
  spend?: number;
  /**
   * 0..1, the tier-1 effect made numeric: how far the music has come apart. Derived from `level`
   * every tick by `rampDelirium`, never written by anything else.
   *
   * It is stored rather than derived at the point of use because the consumer is the renderer, and
   * the renderer must not know the ramp's curve. Optional, so no save migration.
   */
  corrupt?: number;
  /**
   * Real ms left before another door may move on its own (delirium tier 1+).
   *
   * A COOLDOWN rather than a rate, and that is the design: "a door that swings by itself should
   * never happen nonstop" is a statement about the minimum spacing, which a probability cannot
   * guarantee. Counts down on real `dt` like `fx.leftMs`, for the same reason.
   */
  doorGapMs?: number;
  /**
   * The delirium room layout: `slot -> index into ROOMS` (T78). **ABSENT means the map is as
   * built** — identity is not stored as an all-zeros array, so "nothing has moved" is a missing
   * field rather than a comparison.
   *
   * ⚠ Indices, not names. The room names live in the renderer's `ROOMS` table because the geometry
   * is theirs and the engine cannot import from `src/render/`; a layout spelled in names would be a
   * second copy of eight strings that can only drift. T54 rules the layout is STATE and persists to
   * the save, chosen to minimise bugs — which is also why it is optional: no save migration.
   *
   * Nothing writes it yet. The seam exists so the permutation lands somewhere durable instead of
   * being re-derived in the renderer when T54 phase 3 gets built.
   */
  layout?: number[];
  /** T78 — ms of frame time left before the next room swap is ALLOWED. A cooldown, not a rate. */
  swapGapMs?: number;
  /** T78 — how many swaps have happened, for the test and for debugging. */
  swapCount?: number;
  /**
   * One ACTIVE timed effect, counting DOWN. Present only while something is firing.
   *
   * A countdown rather than an end timestamp because the two clocks in this game do not agree:
   * `sinceSleepMs` and the bill schedule are GAME milliseconds, the presentation runs on real
   * ones, and a burst that ends "in 12 s" would run for twelve game-minutes at INGAME_SPEED 60 or
   * not at all while the clock is held by a modal. `leftMs` is decremented by the same `dt` the
   * ramp is handed, so it stops exactly when the world stops.
   *
   * ONE slot, not a list: two effects fighting for the screen is not something §3a asks for, and
   * a list would need an expiry policy of its own on day one.
   */
  fx?: {
    id: string;
    leftMs: number;
    /**
     * For a flickering effect (`flicker` on its definition): how long the current phase has left,
     * and whether that phase is ON. Undefined for an effect that simply holds.
     *
     * In the engine rather than the presentation because it has to run on the burst's clock. A
     * strobe driven off a real-time timer keeps flashing through a pause while the world it
     * belongs to is frozen, which is the same disagreement the countdown avoids by using `dt`.
     */
    phaseLeftMs?: number;
    on?: boolean;
  };
  /**
   * Debug only: when set, `rampDelirium` uses THIS as the level instead of deriving it from hours
   * awake and filth, and leaves everything downstream alone — the tier is still computed from it,
   * effects are still drawn and dropped, the bar still draws it. Optional, so an existing save
   * needs no migration.
   *
   * An override rather than a slider that writes `level` directly, because the ramp recomputes
   * `level` every tick and would erase it before the next frame. Driving the two real inputs is
   * not a substitute either: hours awake alone tops out at 0.55, so tier 4 is unreachable without
   * also manufacturing filth.
   */
  hold?: number;
}

export type Phase = 'menu' | 'trading' | 'warehouse' | 'gameover' | 'credits';

/**
 * T76 — where the player is put when they come back in from the Outside Place.
 *
 * A step INSIDE the front door rather than on it: `FRONT_DOOR` is the point the exit prompt is
 * measured from, so standing on it after the return would put `[F] EXIT TO THE OUTSIDE PLACE`
 * under the crosshair on the very first frame, and the reversal would be one careless key from
 * undoing itself.
 */
export const REENTRY_POS: readonly [number, number] = [14.8, 4];

/**
 * Inbox message — the unified notification record (DESIGN.md §4.3.3).
 * Every system notification posts here; `from` is a required, defined field
 * (placeholder sender identities for the prototype).
 */
export interface EmailItem {
  id: number;
  from: string;
  subject: string;
  body: string;
  /** elapsed-game-ms timestamp */
  atMs: number;
  read: boolean;
  /**
   * stable selector so catalog rules can reference this message (the `emailOpened`
   * trigger selects by tag). Content-authored, unlike `id`. See docs/event-system.md §7.
   */
  tag?: string;
  /**
   * The letter this came from, so the VIEW re-resolves its prose from mail.json instead of
   * showing a snapshot. Without this, editing a letter only affects letters delivered after
   * the edit — the strings above are copied at send time and reloaded from the save as-is.
   * Absent on anything not from the catalog, and on every save made before it existed;
   * `emailText()` falls back to the stored strings in both cases.
   */
  mailKey?: string;
  /** the token values the letter was sent with ({count}, {amount}, …) */
  mailValues?: Record<string, string | number>;
  /** wins over the catalog body when the text came from somewhere else (the rent letter
   *  takes its body from the calendar event's own `text`) */
  bodyOverride?: string;
}

/** how a notification is delivered: toast + inbox, or inbox only */
export type DeliveryMode = 'normal' | 'silent';

/**
 * The sounds the simulation can ask for. Kept to a union rather than a string so a
 * misspelling fails at the emit site instead of arriving at the speaker and
 * matching nothing — which is the failure mode the command-name traps all shared.
 *
 * `ding` is the shipment landing at 08:00, and it doubles as a delirium effect
 * (T67 §3a, tier 1's "notification sound"): hearing it with no crate on the dock
 * is meant to leave the player unable to say whether anything arrived.
 */
export type SfxName = 'ding';

/**
 * An authored letter waiting out its delay. `remainingMs` counts **down in wall-clock
 * milliseconds**, not game time — the intro runs with the game clock frozen (see the
 * `deskLive` gate in `GameEngine.tick`), so a game-time delay would never fire at all.
 */
export interface PendingMail {
  from: string;
  subject: string;
  body: string;
  tag?: string;
  delivery: DeliveryMode;
  remainingMs: number;
  /** carried forward to the delivered letter so it re-resolves like any other */
  mailKey?: string;
  mailValues?: Record<string, string | number>;
}

/**
 * `grant` = money arriving from outside the two working accounts (an inheritance,
 * a gift, a rebate). Not `earnings` — the player did no work — and not `transfer`,
 * which only moves money between working accounts.
 */
export type TxKind =
  | 'bill'
  | 'earnings'
  | 'transfer'
  | 'grant'
  | 'expense'
  /**
   * ATF FINES (T75). Both halves of the claim are `atf` rows — the monthly assessment AND each
   * garnishment collected off a credit — so the ledger reconciles without the view doing
   * arithmetic. NOT a `bill`: a bill is a date you can miss, and a garnishment is a claim on
   * money that has not arrived yet.
   */
  | 'atf';
export type TxStatus = 'pending' | 'settled';

/**
 * Finance ledger row (DESIGN.md §4.3.3) — anything that settles a balance.
 * Engine fields (billAmount, accounts…) stay authoritative for gameplay;
 * the ledger is the record. Bills live here as `pending` while owed.
 */
export interface Transaction {
  id: number;
  kind: TxKind;
  status: TxStatus;
  /** signed: positive = money in, negative = money out */
  amount: number;
  label: string;
  /** elapsed-game-ms — for pending rows, when the bill is due */
  atMs: number;
  /**
   * Which bill in `state.bills` this row stands for (T63).
   *
   * The ledger used to carry exactly one pending bill row, found by
   * `transactions.find(kind === 'bill' && status === 'pending')` — a lookup that stops being
   * unique the moment a queue exists. This is how a row stays attached to its own bill across
   * a deferral or a miss, which move the amount and the due date underneath it.
   */
  billId?: string;
  /**
   * Which account this row moved — the account whose balance changed, for
   * single-leg movements (grant, bill payment, broker earnings).
   * Unsettled for legacy rows; see docs/event-system.md §6.1.
   */
  account?: AccountName;
  /** two-leg movements only (transfer, cash-out): the receiving account */
  to?: AccountName;
}

/**
 * Debug options — playtest conveniences. Persisted with the save under the
 * `debug` key (GameState.debug), so a playtester's choices survive reloads.
 */
export interface DebugOptions {
  /** pause the clock + show the pause overlay on window blur / tab hide */
  pauseOnBlur: boolean;
}

/** A rung of the savings ladder a client is standing below: what the room costs to open,
 *  what the player has, and what is missing. Rooms are the same ladder as desk slots and
 *  are derived from savings the same way — never stored (ARCHITECTURE.md §4.3). */
export interface RoomLock {
  threshold: number;
  have: number;
  missing: number;
}

export interface GameState {
  version: number;
  elapsedMs: number;
  phase: Phase;
  slot: number; // 0 = none
  accounts: Record<AccountName, number>;
  assets: Asset[];
  positions: Position[];
  realizedPnl: number;
  /**
   * How many accepted trades the player has made at the desk. FINANCE is gated on this:
   * the accounts are introduced by the first transaction rather than with the seed money
   * (DESIGN.md), and the gate has to outlive the trade — a player who buys and sells back
   * to flat has still transacted, which is why this is a counter and not a derived
   * `positions.length > 0`.
   */
  deskTrades: number;
  /**
   * The desk's performance multiplier — a reward for consistent winning, not for being
   * right once. `level` is the BANKED multiplier (MULT_LEVELS index + 1) and only a losing
   * close or the end of the trading day takes it away; `bar` is the unbanked progress toward
   * the next level as a **0..1 FRACTION**, fed by the size of each winning close's RETURN (a
   * +25% close fills a quarter of it), and it drains on real time while the player is not
   * trading — the whole bar empties over MULT_BAR_MS. `hold` is the grace after the last fill,
   * during which the bar does not drain — it is re-armed by every fill, so it measures the gap
   * since the last win rather than the gap since the last drain.
   *
   * The unit is a fraction, not the step count it used to be (0..5): a save carrying a bar
   * above 1 can only predate the change and is converted in SaveSystem.migrate.
   *
   * Every winning close pays `gain * (level - 1)` on the PROFIT portion of the sale, never
   * on the proceeds — a multiplier on proceeds would turn a large order into an economy
   * problem, and the reward is for trading well rather than for trading big.
   */
  multiplier: { level: number; bar: number; hold: number };
  guns: Gun[];
  holsters: Holster[];
  /**
   * THE LOG BOOK (T75). Absent on a pre-T75 save; readers use `s.logbook`.
   *
   * Deliberately a struct and not three loose fields: `found` / `foundAtMs` / `lastAssessed` are
   * one fact about one object, and the month-boundary guard is the field most likely to be read
   * without the rest, which is how a double assessment gets shipped.
   */
  logbook?: LogBook;
  /** daily shipments at the loading dock (T05) */
  packages: Package[];
  /** floor mess — feeds the dirtiness meter (infestation coupling is backlog) */
  trash: TrashItem[];
  /**
   * Delirium (T67). Inert until `warehouseUnlocked`, ramped by time since the last cot sleep and
   * by how filthy the warehouse is, reset by sleeping, and spent down by consuming a holster.
   * Optional so a save written before T67 loads without a migration — the readers treat a
   * missing struct as a fresh zeroed one.
   */
  delirium?: Delirium;
  /**
   * The rats in the building (T68 req. 5/6).
   *
   * Optional, and absent on a save written before T68 — the same no-migration rule as `delirium`
   * and `TrashItem.kind`. Readers use `s.rats ?? []`.
   *
   * They PERSIST once they arrive (ruled): a rat that vanished after the intro rush would be a
   * prop with no mechanic, and the mechanic — dropping filth faster in a filthier room — is the
   * point. `F CONSUME RAT` is how the player gets rid of one, and it costs delirium to do it.
   */
  rats?: Rat[];
  /**
   * Has the player opened Storage, Photo Room or Cleaning / Mod for the first time? (T74)
   *
   * The gate on rats arriving, and STORED rather than derived — a door can be shut again, so
   * `state.doors` (what is open NOW) cannot answer "has this ever been opened". Set once, in the
   * `doorOpened` case, and never reset: the rats do not leave because a door closed.
   *
   * ⚠ Defaults to false on an old save, which means a loaded run starts with NO rats and gets them
   * on its next room opening. That is the deliberate direction — the alternative is handing a
   * returning player a building that is already infested before they have seen the reveal.
   */
  ratsUnleashed?: boolean;
  /**
   * Set with `ratsUnleashed`, and CLEARED by the view once the reveal has played (T74).
   *
   * A pending flag rather than an immediate pan because the beat is: open the door → read the card
   * → put the card down → THEN watch the rats. A modal holds the clock and covers the screen, so
   * panning at the same moment spends the reveal behind an opaque panel.
   *
   * ⚠ It is transient by design and does not need to survive a save. If the player reloads with
   * this set it simply never plays, which is the correct outcome: `ratsUnleashed` is already true,
   * so the rats are there and nothing is lost but an intro that already happened.
   */
  ratsRevealPending?: boolean;
  /**
   * Index into the engine's home rects: WHICH gated room let the rats in (T74).
   *
   * The gate says a room opened; this says which one, and the first batch of rats is spawned into
   * that room so the reveal shows them coming out of it. Without it the gate named a room and the
   * rats spawned in the dock whatever door swung — a player who opened Storage saw an empty room.
   *
   * ⚠ Optional and never cleared: it is only read while `rats.length < 2`, i.e. while the reveal
   * batch is being created. An old save with no rats simply gets one on its next door opening.
   */
  ratsOriginHome?: number;
  // `ratsOriginDoor` is GONE (T75). It carried the doorway key so the briefing card could pick
  // which bar to un-redact, but it is written by the RAT gate and the card is raised by a RULE —
  // two lists that only agreed while every gated room was also a card room. Storage left the card's
  // list and joined neither disagreement is visible: the door opens, the card comes up, and the bar
  // for the room you are standing in stays black with no error anywhere. The key now rides on
  // `state.modal.door`, written by the effect that raised the card, so it cannot outlive it.
  /**
   * Elapsed-ms at which the player FIRST opened the room the log book hides in (T75). Undefined
   * until then, and the ATF audit schedule stays DISARMED while it is -- see `syncAtfGate`.
   *
   * ⚠ A latch, not a derivation, for the same reason `ratsUnleashed` is: a door can be shut again,
   * so `state.doors` only ever answers "what is open now" and cannot recover "has this ever been
   * opened". It is also what the month of grace is measured FROM, so it must survive a save.
   */
  logbookAnchorMs?: number;
  /**
   * Which doorway leaves the player has swung open (T68). Keyed by the renderer's door id —
   * `"door:z-2:-1"`, derived from the wall spec, NOT from the content key, so a rename in
   * content cannot orphan a record and a re-planned map leaves unreadable entries rather
   * than mis-opening a different doorway.
   *
   * Optional: absent on a save written before this, and every reader treats absent as "all
   * shut", which is what the layout has always done. No migration.
   *
   * **This is the renderer's fact, mirrored here — never the other way round.** The leaf
   * swings in the renderer and nothing else moves it; the engine holds the copy only so the
   * swing survives leaving the warehouse. A door the ladder re-locks is shut by the renderer
   * and the mirror follows it down, so the record is always the current truth rather than an
   * intention that outlives the permission. Reopening is the player's action, not the
   * mirror's: "nothing opens on its own" still holds after a load.
   */
  doors?: Record<string, boolean>;
  lastDeliveryDay: string;
  /** lifetime broker earnings — used for the "return to trading" goal */
  brokerEarned: number;
  // bills / fail state (bill scheduling itself lives in `scheduled` via CalendarScheduler)
  billAmount: number;
  billsPaid: number;
  /**
   * The bills that exist right now, oldest first (T63).
   *
   * Deliberately SEPARATE from `scheduled`. The scheduler holds one entry per event
   * *definition* with a single `nextFireMs`, so it answers "when does the next bill come
   * into existence" and nothing else. Making it multi-instance would mean reworking the
   * catch-up guard and `maxOccurrences` for every event type in the game to serve one
   * mechanic; the queue gets its own state and its own due-date sweep instead.
   *
   * `billAmount` stays as the amount the NEXT bill spawns at (it carries the x1.05
   * escalation per bill paid); a bill's own amount is per-instance and grows only from the
   * deferral and miss penalties applied to that bill.
   */
  bills: Bill[];
  /** calendar event scheduler state (DESIGN.md §4.3.2) */
  scheduled: import('./CalendarScheduler').ScheduledEventState[];
  gameOverReason?: string;
  /** debug: simulation speed multiplier (1 = normal) */
  timeScale: number;
  /** borrowed funds against the brokerage account (margin loan) */
  marginDebt: number;
  /** true while a margin call warning is active */
  marginCall: boolean;
  /**
   * The broker's notice that it closed the player out, if it has.
   *
   * On state rather than in a toast because a forced liquidation is the single most
   * confusing thing that can happen to the player — their positions vanish — and a
   * transient notification is exactly the wrong shape for it. The desk reads this and
   * explains the empty POSITIONS panel in place, for the rest of the day it happened on.
   */
  lastLiquidation: { reason: string; atMs: number; realized: number } | null;
  /**
   * A modal the rules raised (`effect: modal`), by content id. Engine state rather than a
   * component signal because it is *raised by content* and has to survive the tick that
   * raised it; the view owns only how an id is drawn. `null` when nothing is up.
   */
  /**
   * ⚠ `door` is the doorway key the rules raised this from, when a doorway raised it (T75). It is
   * here because a card can be authored ONCE and still have to act on the door that brought it up:
   * the warehouse briefing carries a black bar per room and only the bar for the room the player
   * just walked into comes off. The id says nothing about which door did it, and the view draws the
   * card from the id alone.
   *
   * It replaces `ratsOriginDoor`, which the card used to read — a field written by the RAT gate, on
   * a different list of rooms, so the two disagreed the moment a room was gated for one and not the
   * other, and the bar silently stayed black.
   */
  modal: { id: string; door?: string } | null;
  /**
   * Debug-only: a sustained trend armed over the market. The price model is a pure random
   * walk with no momentum, so there is no bull market to find — a debug tool has to create
   * the trend, not nudge it. `untilMs` is in sim milliseconds (see `debugMarketRegime`),
   * which is why it is stored rather than derived: the regime has to survive a reload the
   * same way `timeScale` does.
   */
  marketRegime: { kind: 'bull' | 'crash'; untilMs: number } | null;
  /** business account/UI revealed after the first warehouse kick */
  warehouseUnlocked: boolean;
  /**
   * Has the player ever stood IN the warehouse (2026-12-30, ruling: "ignore filth until the user
   * enters the warehouse for the first time").
   *
   * ⚠ NOT the same question as `warehouseUnlocked`, and the two were being used as one. Unlocking is
   * an accounting event — clearing the back rent, or the first regular session close — and it happens
   * while the player is still at the DESK. Filth is a property of a room they have not seen. Counting
   * it before that first walk-in put delirium at 0.44 (tier 2) on the tick the warehouse opened, with
   * no ramp to watch: the opening stock is 94 items and "filthy" is 95, so the meter read 98.5% before
   * the player had done anything at all.
   *
   * Set once, on the first `goToWarehouse`, and never cleared — a player who walks out and back in has
   * still been in there. Not a flag-namespace entry: `state.flags` is for content conditions, and this
   * is engine state with a type on it (the same distinction the delirium gate records).
   */
  warehouseVisited: boolean;
  /**
   * When each supply-billed room was first opened, as elapsed-ms (2026-12-30). The invoice for a
   * room starts a month AFTER the player walks into it, so a room they unlock and never enter does
   * not start billing them for supplies they cannot use yet.
   *
   * A latch, for the same reason the rat gate and the log-book anchor are: a door can be shut
   * again, so nothing derived over current state can recover "has this ever been opened". Empty on
   * a fresh run, and `{}` on a migrated save — which is the honest reading, since a save from
   * before this has no record of when those doors swung.
   */
  supplyRooms: Record<string, number>;
  /** in-game date string of the last auction settlement (one per business day, SETTLEMENT_HOUR) */
  lastSettledDay: string;
  /**
   * in-game date string of the last dividend payment. One per WEEK, not per day — see
   * `isLastTradingDayOfWeek` for what "week" means when the week has a holiday in it. Empty on
   * a fresh run and on any save from before dividends existed, which is the correct default:
   * an old save is paid at its next week's close rather than being charged a week it already
   * lived through.
   */
  lastDividendDay: string;
  /** unified notification inbox (newest appended last) */
  emails: EmailItem[];
  /**
   * Mail that is authored but not delivered yet — an `email` rule effect with `afterMs`.
   *
   * On state rather than in a closure so it survives a save: a letter still in the queue
   * at reload would otherwise be lost forever, and the onboarding chain is keyed on it
   * (`emailClosed{landlord-back-rent}` → Uncle Cornelius), so losing the landlord's letter is a
   * soft-lock, not a missed beat.
   */
  pendingMail: PendingMail[];
  /**
   * The letter the player is currently reading, or null. Engine-owned for the same reason
   * `pendingMail` is: Uncle Cornelius's letter is keyed on `emailClosed`, and the view that
   * reports that close is torn down by a page reload (or a warehouse round-trip). While
   * this lived only in the component it died with the component, the close was never
   * dispatched, and — because the rule is `once: true` — the seed offer became permanently
   * unreachable. Persisted state means the reader is still open when the run comes back.
   */
  openEmailId: number | null;
  /**
   * Which screen the DOS terminal was showing. Same reasoning as `openEmailId` above: it is
   * view state, and view state that lives only in the component is lost on reload, so the
   * player came back to the INBOX every time no matter where they had been. It is a plain
   * string rather than the view's `DosApp` union because the engine must not import the
   * screen vocabulary it does not interpret — the view validates what it reads back.
   *
   * `help` is stored too: leaving the terminal open on help is a real place to be.
   */
  dosScreen: string;
  /** finance ledger: settled rows + the pending bill */
  transactions: Transaction[];
  /** debug options (persisted; see DebugOptions) */
  debug: DebugOptions;
  /**
   * progression flags set by rule effects (`setFlag`), which fire `flagSet` triggers.
   * Plain boolean map — flags are engine state, not content.
   */
  flags: Record<string, boolean>;
  /** which rules have fired — persists `once: true` semantics across saves */
  triggers: import('./Rules').TriggerState[];
  /**
   * false until the player claims the seed money and opens the desk. Gates the
   * clock (tick) *and* the broke-kick check, so onboarding time can't bill you and
   * a $0 starting balance can't insta-kick you to the warehouse.
   */
  deskOpen: boolean;
  /**
   * Investable slots (DESIGN.md §4.8). The array length is how many slots the
   * player owns; each entry is the symbol listed there, or null when the slot is
   * owned but still empty.
   *
   * The catalog (`assets`) is the universe; slots are the constraint. An asset can
   * only be traded once it occupies a slot, and **selection is permanent**: a
   * position can go flat but the listing stays. That is why slots live here and are
   * not derived from `positions`.
   */
  slots: (string | null)[];
  /**
   * The BUY/SELL quantity each desk slot is dialled to, keyed by slot index. Absent means
   * the default (`DEFAULT_ORDER_QTY`).
   *
   * It lives here and not in the view because it is a fact about the PLAYER'S ORDER, and the
   * order survives everything the view does not. It used to be a component field seeded to
   * 10, which meant two things happened that both read as the desk forgetting you: walking to
   * the warehouse and back reset every slot to 10, and so did a reload. A quantity you set
   * deliberately — "I want 3 of this one, not the default 10" — was thrown away by leaving
   * the chair.
   *
   * PER SLOT rather than one global figure, because the slots hold different instruments at
   * different prices: a $5.60 ammo order and a $128 stock order are not the same size, and a
   * single shared quantity has to be wrong for whichever one you did not just trade.
   */
  orderQty: Record<number, number>;
  /**
   * Player-curated watchlist. Starts empty: the old always-on sidebar showed the whole
   * catalog, which made "what should I look at" somebody else's decision. Symbols here
   * are informational only — watching is not the same as listing, and an unwatched asset
   * can still be listed.
   */
  watchlist: string[];
  /**
   * Player position in the warehouse, radians-free metres (T46).
   *
   * ⚠ These live in the ENGINE STATE because the save serialises the state — the
   * WarehouseRenderer owns `pos` and mutates it every frame from input, so before this a
   * load always dropped the player back at `SPAWN`, which is the trading desk in the
   * Office. Loading a save from the middle of the Loading Dock teleported you to the desk
   * while still carrying whatever you were holding.
   *
   * Optional, not initialised by `newGame`: the dock coordinates are the renderer's, and
   * the engine has no business knowing them. The renderer falls back to its own SPAWN when
   * absent, and writes these every frame.
   */
  playerX?: number;
  playerZ?: number;

  /**
   * T76 — the walk-out cinematic is playing (front door → Outside Place → credits).
   *
   * ⚠ THIS IS A FLAG AND NOT A PHASE, and that is the whole design. `Phase` drives the `@switch`
   * in `app.html`, so a phase of `'exiting'` would be a *different* `@case` branch, which Angular
   * builds as its own embedded view: the warehouse would unmount and rebuild the entire scene —
   * every prop, every physics body — in the middle of the one animation that needs it to keep
   * running. So the phase stays `'warehouse'` for the duration and the view watches this instead.
   *
   * Set by `exitOutside`, cleared by `enterCredits`. The renderer plays the door and the walk and
   * the component dispatches, which is the same order `sleepSequence()` uses: an exit animation is
   * played before the dispatch that leaves, never by an effect that runs after the swap.
   */
  exiting?: boolean;

  /**
   * T76 — the run has been won: the player walked out the front door.
   *
   * ⚠ It SURVIVES `backToGrind`, deliberately. Coming back in is not an undo of the exit — the
   * credits screen is a record of something that happened, and a player who goes back to the grind
   * has still won once. Keeping it separate from `exiting` is what lets the two mean different
   * things: `exiting` is a moment, `won` is a fact.
   */
  won?: boolean;

  /**
   * T76 — the player has just come back IN through the front door, so the warehouse should play
   * the leaf swinging shut behind them.
   *
   * Set by `backToGrind`, cleared by `ackEntering` on the first frame the new warehouse exists.
   * A one-shot flag with an explicit acknowledgement rather than something derived from `won`,
   * because the beat has to fire exactly once: `won` is still true for the rest of the run.
   */
  entering?: boolean;
}

export type Command =
  | { type: 'newGame'; slot: number }
  | { type: 'loadSlot'; slot: number }
  | { type: 'buy'; symbol: string; qty: number }
  | { type: 'sell'; symbol: string; qty: number }
  // There is no `transfer` command any more. It moved money between BUSINESS and BROKERAGE,
  // and with those collapsed there is no legal pair left: savings is one-way, so every
  // remaining route is a `cashOut`.
  | { type: 'cashOut'; amount: number }
  | { type: 'pickupGun'; id: string }
  /**
   * One scrub tick at the clean bench.
   *
   * ⚠ `region` IS THE PART UNDER THE RAG (T77), and omitting it means "the whole gun" — which is the
   * pre-T77 clean and is what a caller that is not a pair of hands at a bench should send. The bench
   * always sends it: a single filth number could not say where the rag was, so scrubbing the stock
   * of a long gun cleaned its muzzle and the gun could be finished without the player ever looking
   * at any part of it.
   */
  | { type: 'cleanGun'; id: string; region?: import('./fouling').FoulRegion }
  | { type: 'photographGun'; id: string; quality: number }
  | { type: 'stageGun'; id: string }
  // `unstageGun` is REMOVED (T68 req. 2): a gun loaded into the gaylord stays loaded until the
  // settlement ships it. Deleting the command is what makes the prompt honest — the view can no
  // longer offer a key whose handler is gone.
  | { type: 'consumeRat'; id: string }
  | { type: 'pickupPackage'; id: string }
  | { type: 'dropPackage'; x: number; z: number }
  | { type: 'dropGun'; x: number; z: number }
  | { type: 'openPackage'; id: string; x: number; z: number }
  | { type: 'collectTrash'; id: string }
  /**
   * T76 — stands at the front door and raises `exiting`. It does NOT change phase any more: the
   * walk-out is played in the warehouse and `enterCredits` is what swaps the screen.
   */
  | { type: 'exitOutside' }
  /** T76 — the walk-out has finished; show the credits. Requires `exiting`. */
  | { type: 'enterCredits' }
  /** T76 — the reversal: back to the grind, from the credits. Sets `entering` for the shut-beat. */
  | { type: 'backToGrind' }
  /** T76 — the warehouse has played the door-shut beat; retire the one-shot. */
  | { type: 'ackEntering' }
  | { type: 'sleepAtCot' }
  | { type: 'collectHolster'; id: string }
  /**
   * THE LOG BOOK (T75). `entry` is the index into the option list the book is currently showing,
   * and it is validated against the CORRECT entry at dispatch time — not against the one that was
   * on screen. That disagreement is the delirium mechanic, not a bug (T75 §4).
   */
  | { type: 'logGun'; id: string; entry: number }
  /** Checking a logged-in gun back out. Never jitters: leaving is not a choice the page offers. */
  | { type: 'unlogGun'; id: string }
  /**
   * LOOKING AT THE BOOK (2026-12-28). ⚠ THIS REVERSES PART OF A STANDING RULING, and the ruling is
   * kept where it still holds. T75 settled "MOVING A BOX IS THE REVEAL. Not opening one, not
   * looking at the pedestal" — and that call was right about the BOX and wrong about the BOOK.
   *
   * It was written when the only way to raise the discovery was the box path, so "not looking at
   * the pedestal" read as a design choice rather than as a gap. The gap is real: the pedestal and
   * the book on it are built UNCONDITIONALLY (`makeLogbookProp` has no visibility gate), the box
   * stack is a physical obstruction rather than a hidden flag, so a player who walks around the
   * stack can SEE the book from the first minute and had no way to do anything about it. The
   * briefing's step 5 stayed black and the log-book card never came up, with the answer sitting two
   * metres away.
   *
   * So looking at it discovers it too. **The box path is unchanged** — moving a stock box still
   * uncovers the book, and that is still the intended first discovery, because the brief asked for
   * it. What changed is that walking up is no longer a dead end.
   *
   * The engine distance-checks against `LOGBOOK_POS` rather than trusting the caller, which is the
   * front-door split (T74): the renderer decides what to OFFER because it owns the camera, the
   * engine decides what to HONOUR because it owns the consequence.
   */
  | { type: 'inspectLogbook' }
  | { type: 'readEmail'; id: number }
  | { type: 'markAllRead' }
  /**
   * The player dismissed an open message. Writes nothing on its own; it exists so
   * closing a letter can raise the `emailClosed` trigger through the same channel as
   * every other state change. Rules reacting to it may write, and a component calling
   * `raise` directly would be a second write path.
   */
  | { type: 'closeEmail'; id: number }
  /** claim the rich uncle's seed money (onboarding; the `claimSeed` link-action) */
  | { type: 'claimSeed' }
  | { type: 'returnToTrading' }
  /**
   * Retired: slots are earned by banking (progression.json `slotThresholds`) and are
   * granted by the engine, so there is nothing to buy. The case is kept as a loud refusal
   * rather than deleted, so a client still wired to it hears why instead of falling
   * through to the unknown-command default.
   */
  | { type: 'buySlot' }
  /** assign a catalog asset to an empty slot. Permanent: there is no unlist */
  /**
   * `slot` is the desk row to fill. Optional so an older client (the modern view) can keep
   * letting the engine choose, but when it is given the engine honours it rather than
   * falling back: a picker that fills a different row than the one the player opened is
   * worse than a refusal, and the client must not guess an index the engine owns.
   */
  /**
   * List the asset that BELONGS to a rung. `symbol` is now optional and, when given, must match
   * the rung's own asset or the command is refused — the asset is no longer a choice, so a
   * caller naming a different one is asking for something the desk cannot do.
   */
  | { type: 'listAsset'; symbol?: string; slot?: number }
  | { type: 'watchAsset'; symbol: string }
  | { type: 'unwatchAsset'; symbol: string }
  | { type: 'goToWarehouse' }
  | { type: 'toMenu' }
  // ---- debug commands ----
  | { type: 'setTimeScale'; value: number }
  | { type: 'deferBill'; billId?: string }
  /**
   * The player clicked a scam's link. Costs a share of cash on hand (SCAM_LOSS_PCT) and nothing
   * else — no bill, no ledger line the player can act on, because the point is that there is
   * nobody to complain to.
   */
  | { type: 'scamLink' }
  /**
   * Pay a bill by id, in whole or in part (T63). `amount` omitted means the whole
   * remainder. Partial payment is refused once the bill is due — past its date the sweep
   * has already collected or missed it.
   */
  // No `from`: there is one account to pay from. Staging a bill used to mean choosing a source,
  // and choosing wrong was a refusal with the money sitting in the other bucket.
  | { type: 'payBill'; billId: string; amount?: number }
  /** Flip a bill's autopay. A player setting, not content — the content only sets the default. */
  | { type: 'toggleBillAutopay'; billId: string }
  | { type: 'debugBillNow'; count?: number }
  /**
   * Top savings up to the next rung of the ladder (T40). There is no stored level to
   * increment — `levelOf(savings)` in ladder.ts is the level — so this moves money, which
   * is also what opens the slot and the room riding that rung.
   */
  | { type: 'debugLevelUp' }
  /** Put a specific catalog gun into the world at the player's feet. `contentId` is a
   *  guns.json id; `fouling` is the rust number, 0..1. Debug only — the game itself only
   *  ever creates guns by rolling or by opening a crate. */
  | { type: 'debugDropGun'; contentId: string; fouling?: number }
  | { type: 'debugUnlockWarehouse' }
  /**
   * Open the rat gate as though a specific room's door had just swung (T74).
   *
   * The reveal is a one-shot beat gated on a doorway the player has to walk to, lock and open —
   * which is a lot of run to get through twice, and impossible at all on a save that already
   * latched `ratsUnleashed`. This dispatches the same command the door does, so it exercises the
   * real path rather than a shortcut beside it.
   *
   * ⚠ `door` defaults to the first gated room. Passing one that is NOT gated is allowed and does
   * nothing but raise the trigger, which is the honest answer: the debug control should not be able
   * to invent a fourth gated room.
   */
  | { type: 'debugRatReveal'; door?: string }
  /** Clear the latch so the reveal can be seen again on the same run (T74). */
  | { type: 'debugRatGateReset' }
  /**
   * Advance the performance bar by ONE segment without banking a level (T62). The bar and the
   * level are separate on purpose — a level is banked and only a loss or the calendar takes it
   * — so the button that steps the bar must not also step the level. Refuses at the cap, where
   * `settleMultiplier` stops filling the bar at all: a segment that goes nowhere reads as a
   * dead button rather than as the rule.
   */
  | { type: 'debugMultStep' }
  /** Reset the multiplier to 1x with an empty bar — the same end state a losing close
   *  produces, minus the toast. Debug only. */
  | { type: 'debugMultClear' }
  /** T78 — force a room swap now. `force` skips the out-of-sight gate so the mechanics can be
   *  checked without hunting for a room the player cannot see into. */
  | { type: 'debugRoomSwap'; force?: boolean }
  // Spendable accounts only — adding to SAVINGS would hand out ladder progress the player did
  // not earn, and `debugAddFunds` does not go through `creditSavings()`.
  | { type: 'debugAddFunds'; account: 'cash'; amount: number }
  /**
   * Pin the delirium level for debugging, or hand it back to the ramp with `null`. The ramp keeps
   * running either way — `sinceSleepMs` still accrues and the tier, the drawn effects and the bar
   * are all still derived — so this moves ONE input of a live system rather than replacing it.
   */
  | { type: 'debugDelirium'; level: number | null }
  /**
   * Fill the ledger with synthetic rows so a view can be tested at a length a real run
   * would never reach: paging, the abbreviating formatter and the settled/pending split
   * all need volume to show anything.
   */
  | { type: 'debugTx'; count?: number; pending?: number }
  | { type: 'debugSetOption'; option: keyof DebugOptions; value: boolean }
  /** Land the clock `minutes` game-minutes before the next regular close (default 1). */
  | { type: 'debugJumpToClose'; minutes?: number }
  /** Arm (or clear) a debug trend over the whole market for `minutes` market minutes. */
  | { type: 'debugMarketRegime'; kind: 'bull' | 'crash' | 'off'; minutes?: number }
  /**
   * The player swung a doorway open. `door` is the renderer's content key — the sorted pair
   * of rooms it joins, e.g. `"Main Work Room|Office"` — so content names a door without
   * knowing which wall it is on. Raises the `doorOpened` trigger; this is how a tutorial
   * modal or a mechanic unlock gets hung off a door.
   */
  | { type: 'doorOpened'; door: string }
  /**
   * Mirror the renderer's door leaves into the save. The renderer is the ONLY writer of a
   * door's open state — it owns the leaf and the collider — so this carries its whole map
   * rather than one door, and there is no path here that could disagree with it. Written on
   * every swing AND on every forced shut by the ladder, through one call.
   *
   * Raises no trigger: `doorOpened` answers "when did it open", this answers "is it open
   * now", and only the first is news.
   */
  | { type: 'doorStates'; open: Record<string, boolean> }
  /** Take a rules-raised modal down. The view calls this when the player dismisses it. */
  | { type: 'closeModal' }
  /**
   * Raise a modal by content id from the view. Same field the rules' `effect: modal` writes,
   * on purpose: **one fact** — `state.modal` is up or it is not — and every view and every
   * gate reads that one fact. A second "the desk is showing a card" flag beside it could only
   * disagree, and the disagreement would be a frozen clock or a card nobody draws.
   *
   * The clock is held while `state.modal` is set (see `tick()`), so this is also the pause
   * switch: a card the game raised must not charge the player for reading it.
   */
  | { type: 'raiseModal'; id: string };

/** a calendar event definition (src/assets/game/events.json) — see DESIGN.md §4.3.2 */
export interface CalendarEventDef {
  id: string;
  /** 'bill' is implemented; other types are warned-and-skipped until their handlers land */
  type: string;
  /**
   * Schedule mode (exactly one): interval { afterMs?, everyMs? },
   * one-shot { fixed: "YYYY-MM-DDTHH:mm" }, or recurring
   * { cron: { dayOfMonth?, dayOfWeek?, businessDay?, time: "HH:MM" } } — v1 cron grammar.
   *
   * `businessDay: true` rolls the anchored date FORWARD to the next day the market is open, so
   * `{ dayOfMonth: 1, businessDay: true }` means "the first business day of the month", not
   * "the 1st, except in the months where it is a Saturday and the event silently does not happen".
   * It is a roll, not a filter — see `CalendarScheduler.cronNext`.
   */
  schedule: {
    afterMs?: number;
    everyMs?: number;
    fixed?: string;
    cron?: { dayOfMonth?: number; dayOfWeek?: number; time?: string; businessDay?: boolean };
  };
  /** scheduling bound — event stops firing after this many consumed occurrences (null = unbounded) */
  maxOccurrences?: number | null;
  canDelay?: boolean;
  /**
   * fraction the bill grows per player-initiated deferral, e.g. 0.03 = +3%.
   * Superseded by `deferralPenalties` when present; kept so an old save or an un-migrated
   * content file still defers at the flat rate rather than refusing.
   */
  delayPenalty?: number;
  /**
   * Whether the landlord takes this bill automatically at its due date (T63).
   * Off means the player must PAY it themselves before `dueMs`, and letting it pass is a
   * miss. The first landlord bill is the scripted exception and is forced off in code, not
   * here — content should not have to know it is the tutorial.
   */
  autopay?: boolean;
  /** how many times one bill may be pushed by the player before deferral is refused */
  maxDeferrals?: number;
  /**
   * Deferral fees, indexed by how many times THIS bill has already been deferred; the last
   * entry repeats. Escalating, so deferring again and again eventually answers itself.
   * Falls back to `delayPenalty` when absent.
   */
  deferralPenalties?: number[];
  /**
   * Miss penalties, indexed by how many times THIS bill has already been missed; the last
   * entry repeats. Held deliberately well above the deferral fees: forgetting rent has to
   * cost more than planning to pay it late, or the distinction is decoration.
   */
  missPenalties?: number[];
  /**
   * How far ahead of the moment it spawns a bill comes due, in ms. Without a lead a spawned
   * bill is due instantly, so nothing is ever "coming due" and there is no queue to order —
   * the finance screen would have one row and no urgency. Defaults to one schedule interval.
   */
  leadMs?: number;
  /** what a bill spawned from this definition is called on the ledger and the queue */
  label?: string;
  effect: { amount?: number; escalation?: number };
  text?: string;
  /**
   * For the `newsletter` and `scam` types: mail.json keys, taken in order and cycled. The event
   * owns WHICH letters exist; mail.json owns what they say — the same split the bill def has,
   * where the def says "the rent" and the prose lives in the content file.
   */
  mailKeys?: string[];
}

/**
 * One bill that exists in the world (T63).
 *
 * A bill is an INSTANCE: it has its own amount, its own due date, and its own history of how
 * many times it has been pushed or missed. That per-instance history is the whole reason the
 * queue replaced the old scalar — the escalating deferral fee and the miss penalty are both
 * functions of what has already happened to THIS bill, which a single `billAmount` on state
 * cannot answer.
 */
export interface Bill {
  /** unique instance id, stable across a deferral or a miss */
  id: string;
  /** which events.json bill definition spawned it */
  defId: string;
  label: string;
  /** what the bill cost when spawned, grown by the deferral and miss penalties applied to it */
  amount: number;
  /**
   * What has already been paid against it (T63). Partial payments are allowed **only while the
   * bill is not yet due** — once it is due, autopay takes the remainder in full or the bill is
   * missed, and a half-paid bill sitting past its date is a decision the player already failed
   * to make.
   *
   * Kept SEPARATE from `amount` rather than by decrementing it, because the penalties are
   * percentages: a bill that has been paid down still has a face it was issued at, and folding
   * the two would make "what does deferring this cost" depend on the order of unrelated events.
   */
  paid: number;
  /** absolute elapsed-ms it comes due */
  dueMs: number;
  /** absolute elapsed-ms it was spawned */
  createdMs: number;
  /** how many times the player has pushed this bill */
  deferrals: number;
  /** how many times this bill has blown past its due date unpaid */
  misses: number;
  /** resolved at spawn from the definition; the first landlord bill is forced off */
  autopay: boolean;
}

export interface CommandResult {
  ok: boolean;
  message?: string;
  /**
   * What the PERFORMANCE MULTIPLIER paid on this close, when it paid anything. Set by `sell`
   * only, and only above 1x — the multiplier pays on the PROFIT portion of a close, so a buy,
   * an opening short and a losing close all leave it unset rather than setting a zero.
   *
   * It is reported rather than derived because the view has no way to see it: the bonus lands
   * in brokerage and in realizedPnl, and neither is on the screen the trade was placed from.
   * The status line quotes it so the multiplier is legible at the moment it pays.
   */
  bonus?: number;
  /**
   * The rate that PAID the bonus, read before the bar advanced. Not the same as
   * `state.multiplier.level` after the fact: a close that banks a level-up is paid at the old
   * rate, so a view re-deriving it from state prints the next trade's rate. One trade out,
   * every time. Also keeps `multLevel` the single definition of what a rung is worth.
   */
  bonusRate?: number;
  /**
   * WHY it was refused, for a view that has a different remedy per reason. Optional and
   * additive: `message` stays the only thing guaranteed, and a refusal with no code is still
   * a refusal a screen can print. Codes are a small closed vocabulary, not free text —
   * `unaffordable` is the one that earns a modal, because the fix (size the order down) is
   * something the player has to be told rather than guess.
   */
  code?: string;
  /**
   * The quantity actually traded when it is not the quantity asked for. Set on a successful
   * order that was sized DOWN to fit — a stale QTY readout against a smaller position or a
   * thinner account. Absent means "filled as asked", so a view can tell the two apart without
   * re-reading the book, and the confirmation it prints cannot claim a fill that did not happen.
   */
  filled?: number;
  /**
   * Set alongside `filled` when the order was sized down by the ONBOARDING rule — the player's
   * first trade, sized to one share rather than to the cap — rather than by the account simply
   * being thin.
   *
   * The two look identical from `filled` alone and are not the same event. The onboarding one
   * comes with a card that tells the player the QTY field was adjusted, so the view has to make
   * that true; the thin-account one deliberately leaves the field disagreeing with the fill,
   * because that gap is the lesson. A view that could not tell them apart would have to guess
   * which of the two behaviours to apply.
   */
  onboard?: boolean;
}

export type EngineEvent =
  | { type: 'state' }
  | { type: 'toast'; message: string; tag?: string }
  /**
   * Mail landed in the inbox. Carries the delivery mode so presentation can tell
   * the two kinds apart: the bill email is `silent` on purpose and must stay
   * unannounced, so anything that reacts to arrivals (the toast, the PC-speaker
   * chime) has to gate on this rather than beep for every mail in the world.
   */
  | { type: 'email'; from: string; delivery: DeliveryMode }
  /**
   * A sound the presentation layer owns but the simulation decides on.
   *
   * The bus exists so the engine can say a thing happened without knowing what it
   * sounds like. `sfx` is that channel: GameEngine emits when the shipment lands,
   * `EngineService` picks the note. Deliberately a NAME and not a callback, so the
   * engine stays free of anything with an AudioContext in it — the same reason
   * `email` carries `delivery` rather than a boolean.
   */
  | { type: 'sfx'; name: SfxName }
  /**
   * The rats have just been put on screen and the view should take the camera down to look
   * (T74). Emitted by `closeModal` when the reveal was armed by a qualifying door opening.
   *
   * The engine names the moment and the renderer owns the pan, for the same reason `sfx` carries a
   * name and not a callback: the engine has no camera. ⚠ It is fired from the DISMISS rather than
   * from the door opening, because a modal covers the screen and holds the clock — panning at the
   * door spends the whole beat behind an opaque panel.
   */
  | { type: 'ratsReveal' }
  /**
   * The log book's pedestal has been uncovered (T75). Emitted at the same moment the briefing card
   * is raised, so a view can react to the discovery without polling `state.logbook.found` — the
   * same split `ratsReveal` uses.
   */
  | { type: 'logbookFound' }
  /**
   * A door has just moved on its own (delirium, tier 1+). The engine decides WHEN — it owns the
   * ramp, the cooldown and the escalation — and the renderer decides WHICH and performs the swing,
   * because it owns the hinge, the collider and the ladder lock. Same split as `ratsReveal` and
   * `sfx`: the engine has no door leaves.
   *
   * The renderer reports the result back through `doorStates`, so the save mirrors the leaf rather
   * than a guess about it.
   */
  | { type: 'deliriumDoor' }
  /**
   * T78 — a room swap moved these guns. The renderer must TELEPORT their physics bodies: a gun body
   * is created once from `gun.x/gun.z` and is dynamic thereafter, so physics owns the transform and
   * writing the state position alone moves a number nothing reads.
   */
  | { type: 'deliriumRoomSwap'; ids: string[]; rooms: [string, string] };