import { GameState } from './types';
import { levelOf } from './ladder';
import { mailKeyByTag } from './mail-content';

export interface SaveMeta {
  slot: number;
  savedAt: string;
  netWorth: number;
  elapsedMs: number;
  /** the personal-account level the save was at (ladder.ts, 0-indexed) */
  level: number;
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
  // BROKERAGE + BUSINESS collapsed into CASH. Unlike a unit change, an unmigrated account
  // record is not merely a wrong number: `cash` reads undefined and every expression that
  // touches it is NaN, so the whole screen blanks out. The money itself has one honest
  // destination — sum the two spendable buckets into the one that replaced them.
  //
  // Savings is untouched and stays negative in an old save; that is the back rent, and the
  // deficit is what arms the rent schedule, so a returning player keeps their hole.
  if (acct['cash'] === undefined && (acct['brokerage'] !== undefined || acct['business'] !== undefined)) {
    acct['cash'] = (acct['brokerage'] ?? 0) + (acct['business'] ?? 0);
    delete acct['brokerage'];
    delete acct['business'];
  }
  // marginDebt landed with margin trading; a save from before it reads undefined and
  // the netWorth sum would go NaN.
  if (state.marginDebt === undefined) state.marginDebt = 0;
  // deskTrades gates the FINANCE screen. A save from before the gate has no value at all,
  // and `undefined > 0` is false — it would lock the screen shut for a player who has
  // plainly been trading, and they would find FINANCE unreachable with no way to earn it
  // back except by trading again. Default migrated saves to "already transacted": the gate
  // exists to teach a NEW player, and a save that predates the gate is not one. Anything
  // saved under the new code keeps whatever it stored, 0 included.
  if (state.deskTrades === undefined) state.deskTrades = 1;
  // `warehouseVisited` (2026-12-30) gates the filth term out of delirium until the player's first
  // walk-in. ⚠ Backfilled FALSE, which is the OPPOSITE default from `deskTrades` above, and the
  // difference is which direction the unknown cuts. `deskTrades` gates a permission, so guessing
  // "already earned" hands something over; this gates a PROTECTION, so guessing "already visited"
  // would re-create the bug it exists to prevent — a migrating player who has not been in the room
  // would take the opening stock's 98.5% filth straight into tier 2 delirium. False costs almost
  // nothing and heals itself: the first `goToWarehouse` sets it, which any active player does at
  // once. A save that never enters simply never pays for the guess.
  if (state.warehouseVisited === undefined) state.warehouseVisited = false;
  // The multiplier is a whole object, so a save from before it has no value at all and every
  // read of `.level` would be a TypeError on the first render. Start it at 1x/empty rather
  // than guessing from realizedPnl: a returning player getting a fresh streak is a small
  // disappointment, and a returning player with a crash on the desk is not.
  if (state.multiplier === undefined || typeof state.multiplier?.level !== 'number') {
    state.multiplier = { level: 1, bar: 0, hold: 0 };
  }
  // `hold` is the grace the bar gets after an advance. A save from before it has no value,
  // and the truth is that nothing JUST advanced — the bar was earned in an earlier session —
  // so 0 is the honest backfill rather than a gift of free drain time on load.
  if (typeof state.multiplier.hold !== 'number') state.multiplier.hold = 0;
  // NOTE (2026-12-23): `bar` changed unit here — it was a STEP COUNT (0..5, one step per
  // winning close) and is now a FILL FRACTION (0..1, fed by each close's return percentage).
  // There is deliberately NO conversion for old saves: prototype saves are wiped, so a stale
  // step count would only ever arrive as a bar that reads past 100% on the first render. If
  // that ever needs fixing, the honest conversion is `bar / 5` — a value above 1 identifies an
  // old save unambiguously, since the new unit cannot exceed 1.
  // Letters froze their prose at send time, and only later did they start carrying a
  // reference (mailKey) back to mail.json. A save from before that has letters with no
  // reference, so they render their stored snapshot forever and an edit to mail.json never
  // reaches them — the letter reads as un-editable with no error anywhere. Backfill the
  // ones we can identify by tag.
  //
  // Letters with no tag stay on their snapshot: there is no stable identity to match them
  // on, and guessing from the sender or the subject could mis-link one letter to another's
  // text, which is worse than stale text.
  if (Array.isArray(state.emails)) {
    const byTag = mailKeyByTag();
    for (const e of state.emails) {
      const key = e.tag ? byTag[e.tag] : undefined;
      if (key && !e.mailKey) e.mailKey = key;
    }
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
        level: levelOf(state.accounts.savings),
      };
    } catch {
      return null;
    }
  }

  /**
   * Everything owned minus everything owed: the three accounts, plus positions at
   * market, minus margin debt. The margin-debt term is not optional — the engine's own
   * `equity()` subtracts it, and a net worth that didn't would count leveraged shares
   * as wealth twice (once as the position, once as the cash it was bought with).
   * Short positions carry negative qty, so their market value lands here negative too.
   */
  netWorth(state: GameState): number {
    const positions = state.positions.reduce((sum, p) => {
      const asset = state.assets.find(a => a.symbol === p.symbol);
      return sum + (asset ? asset.price * p.qty : 0);
    }, 0);
    return (
      state.accounts.cash -
      (state.marginDebt ?? 0) +
      state.accounts.savings +
      positions
    );
  }
}