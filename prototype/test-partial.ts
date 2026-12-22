/**
 * Partial fill on the desk, with margin LOCKED.
 *
 * The margin lock (progression.json `marginThreshold: 0`) turned borrowing into a PERMISSION.
 * The T60 rule is that a permission refuses and a SIZE clamps — but `buyCap()` was still
 * computing its ceiling with the borrowing leg included, so an order too big for the account's
 * cash skipped the clamp entirely and then died at the borrowing gate with a *permission*
 * refusal. The player asked for 20, could have been handed 10, and got nothing plus a message
 * about a feature they were never asking for.
 *
 * These are invariants about what a partial order must do, not worked examples.
 */
import { GameEngine } from './src/engine/GameEngine';
import investables from './src/assets/game/investables.json';

const g = globalThis as any;
if (!g.localStorage) {
  const m = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  };
}

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (detail ? '  — ' + detail : ''));
  cond ? pass++ : fail++;
};
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

const ASSET = (investables as any[])[0];
const SYM = ASSET.symbol;

/** A fresh engine on the trading desk with one asset listed at a known price. */
function desk(cash: number, price: number) {
  const eng = new GameEngine();
  // newGame is what runs `syncSlotLadder()`: a bare `new GameEngine()` has `slots: []`, so
  // every listing is refused as "No slot 1 on your desk" and the desk never opens.
  eng.dispatch({ type: 'newGame' });
  const s = eng.state;
  s.phase = 'trading';
  s.deskOpen = true;
  // ONE line, not the old pair. This used to be `brokerage = cash; business = 0;` — two
  // buckets, one funded and one emptied. Both names collapsed to the same account, so the
  // second assignment would silently zero the fixture's whole balance.
  s.accounts.cash = cash;
  s.assets[0] = { ...ASSET, price };
  // List through the real command: `isListed` reads `state.slots`, not `state.assets`, so a
  // fixture that only pokes assets[0] leaves the desk refusing every order as "not listed".
  eng.dispatch({ type: 'listAsset', slot: 0 });
  // This file is about the CLAMP, not about onboarding, and the two share one branch: an order
  // too big for the account is sized to the cap — except on a player's very first trade, which
  // is sized to ONE share instead (see the ONBOARDING note in GameEngine's buy case). Every desk
  // below is therefore declared past its first trade, or each fixture's opening order silently
  // fills 1 and the clamp under test never runs.
  s.deskTrades = 1;
  return { eng, s };
}

console.log('\n— partial fills with margin locked —');

{
  // Cash carries 10 shares at $100; the order asks for 20. Margin is locked, so the borrowing
  // leg must NOT count toward the ceiling: the desk fills 10 and says so.
  const { eng } = desk(1000, 100);
  ok('the asset is actually listed', eng.isListed(SYM));
  ok('margin is locked on a fresh game', !eng.margin.unlocked);
  ok('buyCap is cash-only while margin is locked', eng.buyCap(SYM) === 10, `cap=${eng.buyCap(SYM)}`);
  const r = eng.dispatch({ type: 'buy', symbol: SYM, qty: 20 });
  ok('an oversized buy is filled, not refused', r.ok, r.message ?? '');
  ok('and it reports the partial fill', r.filled === 10, `filled=${r.filled}`);
  ok('the position is the clamped size', eng.state.positions[0]?.qty === 10);
  ok('cash is spent down to what it can', near(eng.state.accounts.cash, 0, 0.5),
     `cash=${eng.state.accounts.cash}`);
  ok('no margin debt was created', eng.state.marginDebt === 0);
}

{
  // An order the account cannot carry AT ALL still refuses — the clamp must not invent shares
  // out of nothing. cap 0 against qty > 0 is the unaffordable case.
  const { eng } = desk(50, 100);
  ok('buyCap is 0 when cash cannot carry one share', eng.buyCap(SYM) === 0);
  const r = eng.dispatch({ type: 'buy', symbol: SYM, qty: 1 });
  ok('an unfillable buy still refuses', !r.ok, r.message ?? '');
  ok('and it is tagged unaffordable', r.code === 'unaffordable', `code=${r.code}`);
  // The refusal must not talk about leverage to a player who cannot borrow.
  ok('and it does not blame margin', !/margin/i.test(r.message ?? ''), r.message ?? '');
  ok('nothing was bought', eng.state.positions.length === 0);
}

{
  // An order WITHIN cash must fill in full and must not be reported as partial — otherwise
  // every ordinary trade raises the clamp card.
  const { eng } = desk(1000, 100);
  const r = eng.dispatch({ type: 'buy', symbol: SYM, qty: 10 });
  ok('an affordable buy fills in full', r.ok && r.filled === undefined, `filled=${r.filled}`);
  ok('the whole order is held', eng.state.positions[0]?.qty === 10);
}

{
  // The sell side: overshooting a LONG fills what is held. Margin has nothing to do with it,
  // and this must stay true while margin is locked.
  const { eng } = desk(0, 100);
  eng.state.positions.push({ symbol: SYM, qty: 3, avgCost: 90 });
  const r = eng.dispatch({ type: 'sell', symbol: SYM, qty: 10 });
  ok('an oversized sell is filled at what is held', r.ok && r.filled === 3,
     `filled=${r.filled} msg=${r.message ?? ''}`);
  ok('the position is closed out', eng.state.positions.length === 0);
  ok('proceeds landed', near(eng.state.accounts.cash, 300, 0.5),
     `cash=${eng.state.accounts.cash}`);
}

{
  // Equity must be conserved by a clamped partial fill, same invariant as the full audit.
  const { eng, s } = desk(1000, 100);
  const before = eng.equity();
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 20 });
  ok('a partial fill conserves equity', near(eng.equity(), before, 0.5),
     `${before} -> ${eng.equity()}`);
  ok('no debt was opened on the fill', s.marginDebt === 0);
}

{
  // The other half of the change: with margin UNLOCKED the borrowing leg must come back, or
  // the leverage cap silently becomes a cash-only desk forever.
  const { eng } = desk(1000, 100);
  eng.state.accounts.savings = 0;          // rung 2 — clears the margin gate
  ok('margin unlocks once the back rent is cleared', eng.margin.unlocked);
  ok('buyCap counts the borrowing leg again', eng.buyCap(SYM) === 30, `cap=${eng.buyCap(SYM)}`);
  // 50 against a cap of 30: this is the clamp-to-leverage case. Buying 30 outright would fill
  // whole and never exercise the clamp at all.
  const r = eng.dispatch({ type: 'buy', symbol: SYM, qty: 50 });
  ok('an order past the leverage cap clamps to it', r.ok && r.filled === 30, `filled=${r.filled}`);
  ok('the shortfall became margin debt', near(eng.state.marginDebt, 2000, 0.5),
     `debt=${eng.state.marginDebt}`);
  // Equity is cash - debt + market value: 0 - 2000 + 3000. Buying swaps cash for market value,
  // so it is the PRE-trade equity that stays put.
  ok('a levered fill conserves equity', near(eng.equity(), 1000, 0.5), `eq=${eng.equity()}`);
  // The account is now fully levered, so the next share is genuinely uncarryable: that refuses
  // rather than clamps, because there is nothing to size down to.
  const over = eng.dispatch({ type: 'buy', symbol: SYM, qty: 1 });
  ok('a fully levered account refuses the next share', !over.ok, over.message ?? '');
  ok('and it blames margin this time', /margin/i.test(over.message ?? ''), over.message ?? '');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);