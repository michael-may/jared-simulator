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

export interface Gun {
  id: string;
  name: string;
  baseValue: number;
  /** 0..1 — value = baseValue * (1 - RUST_VALUE_LOSS * rust) */
  rust: number;
  x: number;
  z: number;
  pickedUp: boolean;
}

export interface Holster {
  id: string;
  x: number;
  z: number;
  collected: boolean;
}

export type Phase = 'menu' | 'trading' | 'warehouse' | 'gameover';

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
}

export type Command =
  | { type: 'newGame'; slot: number }
  | { type: 'loadSlot'; slot: number }
  | { type: 'buy'; symbol: string; qty: number }
  | { type: 'sell'; symbol: string; qty: number }
  | { type: 'transfer'; from: AccountId; to: AccountId; amount: number }
  | { type: 'cashOut'; from: AccountId; amount: number }
  | { type: 'pickupGun'; id: string }
  | { type: 'collectHolster'; id: string }
  | { type: 'returnToTrading' }
  | { type: 'toMenu' }
  // ---- debug commands ----
  | { type: 'setTimeScale'; value: number }
  | { type: 'deferBill' }
  | { type: 'debugBillNow' }
  | { type: 'debugUnlockWarehouse' }
  | { type: 'debugAddFunds'; account: AccountId; amount: number };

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