import { GameState } from './types';

export interface SaveMeta {
  slot: number;
  savedAt: string;
  netWorth: number;
  elapsedMs: number;
}

const PREFIX = 'jared-sim-slot-';
export const SLOT_COUNT = 6;

/**
 * Fold a saved state forward across renames. Every read path goes through here, so a
 * rename can never leave `undefined` in a slot: without it the cash-out account reads
 * undefined, netWorth goes NaN, and the number shows up blank rather than wrong.
 *
 * Add a branch here whenever a state field is renamed. Saves are localStorage and the
 * prototype is disposable, but a slot that silently loads as NaN is worse than a slot
 * that visibly fails — and this is three lines.
 */
function migrate(state: GameState): GameState {
  const acct = state.accounts as Record<string, number>;
  // 'personal' was renamed to 'savings' — the account became the progression ladder.
  if (acct['savings'] === undefined && acct['personal'] !== undefined) {
    acct['savings'] = acct['personal'];
    delete acct['personal'];
  }
  return state;
}

export class SaveSystem {
  list(): (SaveMeta | null)[] {
    const out: (SaveMeta | null)[] = [];
    for (let i = 1; i <= SLOT_COUNT; i++) out.push(this.meta(i));
    return out;
  }

  save(slot: number, state: GameState): void {
    try {
      const payload = { savedAt: Date.now(), state };
      localStorage.setItem(PREFIX + slot, JSON.stringify(payload));
    } catch {
      // storage full/unavailable — prototype: ignore
    }
  }

  load(slot: number): GameState | null {
    const raw = localStorage.getItem(PREFIX + slot);
    if (!raw) return null;
    try {
      const payload = JSON.parse(raw);
      const state = (payload.state ?? payload) as GameState;
      if (typeof state.version !== 'number') return null;
      return migrate(state);
    } catch {
      return null;
    }
  }

  remove(slot: number): void {
    localStorage.removeItem(PREFIX + slot);
  }

  private meta(slot: number): SaveMeta | null {
    const raw = localStorage.getItem(PREFIX + slot);
    if (!raw) return null;
    try {
      const payload = JSON.parse(raw);
      const state = migrate((payload.state ?? payload) as GameState);
      if (typeof state.version !== 'number') return null;
      return {
        slot,
        savedAt: payload.savedAt ? new Date(payload.savedAt).toLocaleString() : 'unknown',
        netWorth: this.netWorth(state),
        elapsedMs: state.elapsedMs,
      };
    } catch {
      return null;
    }
  }

  netWorth(state: GameState): number {
    const positions = state.positions.reduce((sum, p) => {
      const asset = state.assets.find(a => a.symbol === p.symbol);
      return sum + (asset ? asset.price * p.qty : 0);
    }, 0);
    return state.accounts.business + state.accounts.brokerage + state.accounts.savings + positions;
  }
}