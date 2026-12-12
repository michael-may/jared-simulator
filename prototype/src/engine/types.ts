export type AccountId = 'business' | 'brokerage';
export type AccountName = 'business' | 'brokerage' | 'personal';

export interface Asset {
  symbol: string;
  name: string;
  price: number;
  /** fraction of price moved per market tick (std-dev-ish) */
  volatility: number;
  /** market category (crypto / tech / …) — the event system targets categories */
  category: string;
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
  baseValue: number;
  /** visual/physical archetype — which placeholder model to draw */
  model: GunModel;
  /** 0..1 fouling level (rust/contamination unified) — value = baseValue * (1 - RUST_VALUE_LOSS * rust) * photoFactor */
  rust: number;
  /** photo quality 0..1 once photographed at the photo station; null = not yet */
  photo: number | null;
  /** being carried by the player (one gun at a time) */
  carried: boolean;
  /** staged for auction in the outgoing zone */
  staged: boolean;
  /** still sealed inside a delivery package — not in the world yet */
  packed: boolean;
  x: number;
  z: number;
  /** settled/sold at auction (kept for run stats + save compat) */
  pickedUp: boolean;
}

export interface Package {
  id: string;
  x: number;
  z: number;
  opened: boolean;
  /** being carried by the player (exclusive with carrying a gun) */
  carried: boolean;
  /** guns sealed inside — materialize at the opening spot */
  count: number;
}

export interface TrashItem {
  id: string;
  x: number;
  z: number;
}

export interface Holster {
  id: string;
  x: number;
  z: number;
  collected: boolean;
}

export type Phase = 'menu' | 'trading' | 'warehouse' | 'gameover' | 'credits';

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
}

/** how a notification is delivered: toast + inbox, or inbox only */
export type DeliveryMode = 'normal' | 'silent';

export type TxKind = 'bill' | 'earnings' | 'transfer';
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
}

/**
 * Debug options — playtest conveniences. Persisted with the save under the
 * `debug` key (GameState.debug), so a playtester's choices survive reloads.
 */
export interface DebugOptions {
  /** pause the clock + show the pause overlay on window blur / tab hide */
  pauseOnBlur: boolean;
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
  guns: Gun[];
  holsters: Holster[];
  /** daily shipments at the loading dock (T05) */
  packages: Package[];
  /** packing waste left on the floor — feeds the dirtiness meter (infestation coupling is backlog) */
  trash: TrashItem[];
  lastDeliveryDay: string;
  /** lifetime broker earnings — used for the "return to trading" goal */
  brokerEarned: number;
  // bills / fail state (bill scheduling itself lives in `scheduled` via CalendarScheduler)
  billAmount: number;
  billsPaid: number;
  /** calendar event scheduler state (DESIGN.md §4.3.2) */
  scheduled: import('./CalendarScheduler').ScheduledEventState[];
  gameOverReason?: string;
  /** debug: simulation speed multiplier (1 = normal) */
  timeScale: number;
  /** borrowed funds against the brokerage account (margin loan) */
  marginDebt: number;
  /** true while a margin call warning is active */
  marginCall: boolean;
  /** business account/UI revealed after the first warehouse kick */
  warehouseUnlocked: boolean;
  /** in-game date string of the last auction settlement (one per business day, 18:00) */
  lastSettledDay: string;
  /** unified notification inbox (newest appended last) */
  emails: EmailItem[];
  /** finance ledger: settled rows + the pending bill */
  transactions: Transaction[];
  /** debug options (persisted; see DebugOptions) */
  debug: DebugOptions;
}

export type Command =
  | { type: 'newGame'; slot: number }
  | { type: 'loadSlot'; slot: number }
  | { type: 'buy'; symbol: string; qty: number }
  | { type: 'sell'; symbol: string; qty: number }
  | { type: 'transfer'; from: AccountId; to: AccountId; amount: number }
  | { type: 'cashOut'; from: AccountId; amount: number }
  | { type: 'pickupGun'; id: string }
  | { type: 'cleanGun'; id: string }
  | { type: 'photographGun'; id: string; quality: number }
  | { type: 'stageGun'; id: string }
  | { type: 'unstageGun'; id: string }
  | { type: 'pickupPackage'; id: string }
  | { type: 'dropPackage'; x: number; z: number }
  | { type: 'dropGun'; x: number; z: number }
  | { type: 'openPackage'; id: string; x: number; z: number }
  | { type: 'collectTrash'; id: string }
  | { type: 'exitOutside' }
  | { type: 'sleepAtCot' }
  | { type: 'collectHolster'; id: string }
  | { type: 'readEmail'; id: number }
  | { type: 'returnToTrading' }
  | { type: 'goToWarehouse' }
  | { type: 'toMenu' }
  // ---- debug commands ----
  | { type: 'setTimeScale'; value: number }
  | { type: 'deferBill' }
  | { type: 'debugBillNow' }
  | { type: 'debugUnlockWarehouse' }
  | { type: 'debugAddFunds'; account: AccountId; amount: number }
  | { type: 'debugSetOption'; option: keyof DebugOptions; value: boolean };

/** a calendar event definition (src/assets/game/events.json) — see DESIGN.md §4.3.2 */
export interface CalendarEventDef {
  id: string;
  /** 'bill' is implemented; other types are warned-and-skipped until their handlers land */
  type: string;
  /**
   * Schedule mode (exactly one): interval { afterMs?, everyMs? },
   * one-shot { fixed: "YYYY-MM-DDTHH:mm" }, or recurring
   * { cron: { dayOfMonth?, dayOfWeek?, time: "HH:MM" } } — v1 cron grammar.
   */
  schedule: {
    afterMs?: number;
    everyMs?: number;
    fixed?: string;
    cron?: { dayOfMonth?: number; dayOfWeek?: number; time?: string };
  };
  /** scheduling bound — event stops firing after this many consumed occurrences (null = unbounded) */
  maxOccurrences?: number | null;
  canDelay?: boolean;
  /** fraction the bill grows per player-initiated deferral, e.g. 0.03 = +3% */
  delayPenalty?: number;
  effect: { amount?: number; escalation?: number };
  text?: string;
}

export interface CommandResult {
  ok: boolean;
  message?: string;
}

export type EngineEvent =
  | { type: 'state' }
  | { type: 'toast'; message: string };