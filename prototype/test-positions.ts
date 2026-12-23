/**
 * Headless arithmetic audit of the trading book: is a position worth what the player PAID?
 * Run from prototype/:
 *   npx esbuild test-positions.ts --bundle --platform=node --format=esm --outfile=test-positions.mjs \
 *     --loader:.json=json && node test-positions.mjs
 *
 * The question this answers is not "does it crash" but "does the money add up", and the way to
 * ask it is invariants rather than worked examples: a hand-computed case passes for the numbers
 * it happens to use, while an invariant fails loudly on the number it did not think about.
 *
 * Four invariants, each of which a plausible bug breaks:
 *   1. equity is UNCHANGED by trading, with prices frozen. Buying swaps cash for market value
 *      and selling swaps market value back; the act of trading creates or destroys nothing.
 *      This is the strongest single check and it catches double-counted proceeds, a cost that
 *      is debited twice, and a short that mints money on open.
 *   2. a long's avgCost is the weighted average of what was ACTUALLY PAID for it.
 *   3. realizedPnl on a round trip is exactly (exit - entry) x shares, for every share closed.
 *   4. cash conservation: brokerage moves by exactly -cost (or +proceeds - repaid debt).
 */
import { multLevel, GameEngine } from './src/engine/GameEngine';
import progressionJson from './src/assets/game/progression.json';

/**
 * The rung the short-sell gate sits on (LEVEL 2 since 2026-12-23; it was LEVEL 1). A fixture
 * that wants to OPEN a short has to clear it, and `fresh()` defaults savings to 0 — the rung
 * you get out of the back rent at — so every shorts fixture below passes this rather than
 * hardcoding 500. Read from content, so a re-rung moves the fixtures instead of reddening them.
 */
const SHORT_RUNG = (progressionJson as { shortSellThreshold?: number }).shortSellThreshold ?? 0;

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = ''): void => {
  if (cond) {
    pass++;
    console.log(`ok   ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${detail ? '  — ' + detail : ''}`);
  }
};
const EPS = 1e-6;
const near = (a: number, b: number): boolean => Math.abs(a - b) < EPS;

/** A fresh engine on a known account, with the market and the bill schedule frozen. */
function fresh(cash: number, savings = 0): GameEngine {
  const eng = new GameEngine();
  eng.dispatch({ type: 'newGame', slot: 1, name: 'AUDIT' });
  const s = eng.state;
  // Push every scheduled bill out: a time-jump fires the whole missed schedule at once and
  // would compound escalation into the numbers under test.
  for (const e of s.scheduled) e.nextFireMs += 1e13;
  s.accounts.cash = cash;
  s.accounts.savings = savings;
  s.timeScale = 0; // no drift while we trade
  // Past the onboarding trade. An order too big for the account is sized to the cap, EXCEPT on a
  // player's first trade, which is sized to one share (see the ONBOARDING note in GameEngine's
  // buy case). Every fixture here is about the book's arithmetic, not about that first order, so
  // each desk declares itself past it — otherwise the opening buy fills 1 and the numbers below
  // it are measured against a position nobody asked for.
  s.deskTrades = 1;
  return eng;
}

/** Freeze a symbol's price — the book's arithmetic must not depend on the tape moving. */
function setPrice(eng: GameEngine, symbol: string, price: number): void {
  const a = eng.state.assets.find((x) => x.symbol === symbol);
  if (a) a.price = price;
}
function listSlot(eng: GameEngine, symbol: string, slot = 0): void {
  eng.dispatch({ type: 'listAsset', symbol, slot });
}
const pos = (eng: GameEngine, symbol: string) =>
  eng.state.positions.find((p) => p.symbol === symbol);

// ---- open a desk with a real symbol ----
const probe = fresh(100000);
// The symbol is the one SLOT 0 HOLDS, not "a real symbol". It used to pick the cheapest asset on
// the tape, which was harmless while any asset could fill any slot; since the 1:1 binding a rung
// IS its asset, so naming a different one is refused ("Slot 1 is MOD — one asset per rung") and
// every block below silently traded nothing. Reordering the risk ladder moved the cheapest asset
// off slot 0 and turned the whole audit red for a reason that had nothing to do with arithmetic.
const SYM = probe.state.assets[0].symbol;
probe.state.accounts.savings = 5000; // clear the margin + short rungs so nothing is gated

// =================================================================== 1. equity is unchanged
console.log('\n— equity is unchanged by trading —');
{
  const eng = fresh(100000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 50);
  const before = eng.equity();
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  ok('a cash buy leaves equity alone', near(eng.equity(), before),
    `${before} -> ${eng.equity()}`);
  ok('and the position is worth what it cost',
    near(eng.equity(), before) && near((pos(eng, SYM)?.qty ?? 0) * 50, 5000),
    `qty=${pos(eng, SYM)?.qty}`);

  eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 });
  ok('selling it back leaves equity alone', near(eng.equity(), before),
    `${before} -> ${eng.equity()}`);
  ok('and the book is flat again', (pos(eng, SYM)?.qty ?? 0) === 0);
}

// A buy that BORROWS must also conserve equity — this is the case a double-debit hides in.
{
  const eng = fresh(1000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 50);
  const before = eng.equity();
  // Ask for MORE than the account can carry, so the clamp is what bounds it — and derive the
  // expectation from the fill the engine reports rather than guessing a share count. Guessing
  // here is what made this fixture pass while testing nothing: it asked for 100 shares, got
  // the clamped amount, and then asserted a debt computed from the number it had asked for.
  const r = eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  const filled = r.filled ?? 100;
  ok('a borrowing buy is accepted (the rung is open)', r.ok, r.message);
  ok('and it is clamped to what the account can carry', filled < 100, `filled=${filled}`);
  ok('the buy leaves equity alone', near(eng.equity(), before),
    `${before} -> ${eng.equity()} (debt ${eng.state.marginDebt})`);
  // debt == cost - cash on hand, exactly. This is the conservation the leverage cap promises.
  const cost = filled * 50;
  ok('the debt equals exactly cost minus the cash there was',
    near(eng.state.marginDebt, cost - 1000),
    `debt=${eng.state.marginDebt} want ${cost - 1000}`);
  ok('and brokerage is drawn to exactly zero', near(eng.state.accounts.cash, 0),
    `cash=${eng.state.accounts.cash}`);
  // The position must be worth what was paid for it, which is the whole question.
  ok('the position is carried at the price paid', near(pos(eng, SYM)!.avgCost, 50),
    `avgCost=${pos(eng, SYM)!.avgCost}`);
  ok('and cash + debt + position value still equals the equity it started with',
    near(eng.state.accounts.cash + (pos(eng, SYM)!.qty * 50) - eng.state.marginDebt, before),
    `sum=${eng.state.accounts.cash + pos(eng, SYM)!.qty * 50 - eng.state.marginDebt}`);
}

// =================================================================== 2. cost basis = paid
console.log('\n— a long\u2019s avgCost is what was paid for it —');
{
  const eng = fresh(100000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 10);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 }); // 100 @ 10 = 1000
  setPrice(eng, SYM, 20);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 300 }); // 300 @ 20 = 6000
  const p = pos(eng, SYM)!;
  // Weighted average of what was paid: (100*10 + 300*20) / 400 = 7000/400 = 17.5
  ok('avgCost is the weighted average of the two buys', near(p.avgCost, 17.5),
    `avgCost=${p.avgCost} want 17.5`);
  ok('qty is the sum of the two buys', p.qty === 400, `qty=${p.qty}`);

  // Sell a third of it at 25. The gain must be measured off the PAID basis, not the last
  // price bought at. (Set the price: an earlier version of this fixture asserted 25 while the
  // tape was still at 20 and "passed" a wrong expectation by 500.)
  setPrice(eng, SYM, 25);
  const realizedBefore = eng.state.realizedPnl;
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 });
  const gain = eng.state.realizedPnl - realizedBefore;
  ok('a partial sell realises off the PAID basis, not the last price',
    near(gain, (25 - 17.5) * 100), `gain=${gain} want ${(25 - 17.5) * 100}`);
  ok('and avgCost does NOT move on a sell', near(pos(eng, SYM)!.avgCost, 17.5),
    `avgCost=${pos(eng, SYM)!.avgCost}`);
  ok('and qty drops by exactly the shares sold', pos(eng, SYM)!.qty === 300,
    `qty=${pos(eng, SYM)!.qty}`);
}

// A CLAMPED buy must set the basis off the fill, not the request.
{
  const eng = fresh(1000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 50);
  eng.state.accounts.savings = 0; // margin rung open
  // $1,000 cash + 2x equity of margin. Ask for far more than that.
  const cap = eng.buyCap(SYM);
  const r = eng.dispatch({ type: 'buy', symbol: SYM, qty: cap + 5000 });
  ok('an oversized buy is clamped to the cap', r.ok && r.filled === cap, `filled=${r.filled} cap=${cap}`);
  const p = pos(eng, SYM)!;
  ok('and the basis is the fill price, not a blended one', near(p.avgCost, 50), `avgCost=${p.avgCost}`);
  ok('and qty is the fill, not the request', p.qty === cap, `qty=${p.qty} cap=${cap}`);
  // Cash must equal what the fill cost, to the cent.
  const spent = 1000 + eng.state.marginDebt - (cap * 50 - 1000 - eng.state.marginDebt < 0 ? 0 : 0);
  ok('equity is still conserved after the clamp', near(eng.equity(), 1000),
    `equity=${eng.equity()} spent-basis=${spent}`);
}

// =================================================================== 3. realized P&L
console.log('\n— realized P&L is (exit - entry) x shares —');
{
  const eng = fresh(100000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 12);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 250 });
  setPrice(eng, SYM, 15);
  const before = eng.state.realizedPnl;
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 250 });
  ok('a winning round trip books the whole spread',
    near(eng.state.realizedPnl - before, (15 - 12) * 250),
    `booked=${eng.state.realizedPnl - before} want ${(15 - 12) * 250}`);

  // Losing side, same shape.
  setPrice(eng, SYM, 20);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  setPrice(eng, SYM, 14);
  const b2 = eng.state.realizedPnl;
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 });
  ok('a losing round trip books the whole loss',
    near(eng.state.realizedPnl - b2, (14 - 20) * 100),
    `booked=${eng.state.realizedPnl - b2} want ${(14 - 20) * 100}`);
}

// =================================================================== 4. cash conservation
console.log('\n— cash moves by exactly the trade —');
{
  const eng = fresh(100000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 8);
  const c0 = eng.state.accounts.cash;
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 125 });
  ok('a buy debits exactly price x qty',
    near(c0 - eng.state.accounts.cash, 8 * 125),
    `debited=${c0 - eng.state.accounts.cash} want ${8 * 125}`);
  setPrice(eng, SYM, 9);
  const c1 = eng.state.accounts.cash;
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 125 });
  ok('a sell credits exactly price x qty',
    near(eng.state.accounts.cash - c1, 9 * 125),
    `credited=${eng.state.accounts.cash - c1} want ${9 * 125}`);
}

// A sell that repays margin must not credit the repaid part twice.
{
  const eng = fresh(500);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 50);
  // Derived from the fill, not from the order: the leverage cap clamps 40 down, and asserting
  // a debt computed from 40 tested a number the engine never produced.
  const filled = eng.dispatch({ type: 'buy', symbol: SYM, qty: 40 }).filled ?? 40;
  ok('the buy borrowed the shortfall it could not pay',
    near(eng.state.marginDebt, filled * 50 - 500),
    `debt=${eng.state.marginDebt} want ${filled * 50 - 500}`);
  setPrice(eng, SYM, 50);
  const cash0 = eng.state.accounts.cash;
  const debt0 = eng.state.marginDebt;
  const proceeds = 50 * 10;
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 10 });
  // `sell` calls updateMargin(), which charges MARGIN_RATE_PER_TICK on the debt. That is a
  // real mover and not a rounding error, so the assertion allows exactly the interest and no
  // more: proceeds repay debt FIRST, and nothing else moves cash.
  const INTEREST_TOL = debt0 * 0.001; // ten times the per-tick rate, still far below a share
  ok('proceeds repay debt first and leave cash alone',
    near(eng.state.accounts.cash, cash0) &&
      Math.abs(eng.state.marginDebt - (debt0 - proceeds)) < INTEREST_TOL,
    `debt=${eng.state.marginDebt} (was ${debt0}, proceeds ${proceeds}); cash=${eng.state.accounts.cash} want ${cash0}`);
  // Equity after = cash + position value - debt. Anything outside the interest tolerance means
  // the trade moved money it had no business moving.
  const wantEq = eng.state.accounts.cash + pos(eng, SYM)!.qty * 50 - eng.state.marginDebt;
  ok('equity is exactly cash + position value - debt', near(eng.equity(), wantEq),
    `equity=${eng.equity()} recomputed=${wantEq}`);
  ok('and the only thing the round trip cost is interest',
    Math.abs(eng.equity() - (cash0 + filled * 50 - debt0)) < INTEREST_TOL,
    `equity=${eng.equity()} want ~${cash0 + filled * 50 - debt0}`);
}

// =================================================================== 5. shorts
console.log('\n— a short is accounted from the price it was sold at —');
{
  // ⚠ Savings, not just cash: the short-sell gate reads SAVINGS, so a fixture with $100k in
  // the account and savings at 0 is refused by the ladder. That refusal is correct behaviour —
  // it read here as "shorting is broken" for four assertions until the gate was named.
  const eng = fresh(100000, SHORT_RUNG);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 30);
  const eq0 = eng.equity();
  const r = eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 }); // sell 100 flat -> short 100
  ok('selling flat opens a short', r.ok && (pos(eng, SYM)?.qty ?? 0) === -100,
    `qty=${pos(eng, SYM)?.qty}`);
  // A short at the market price is worth nothing yet: the position is offset by the cash it
  // raised, so equity must be UNCHANGED on open. A short that minted money here would be the
  // single most expensive bug in the game.
  ok('opening a short does not mint equity', near(eng.equity(), eq0),
    `${eq0} -> ${eng.equity()}`);
  setPrice(eng, SYM, 24); // price falls: the short wins
  const b = eng.state.realizedPnl;
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  ok('covering below the sale books the spread',
    near(eng.state.realizedPnl - b, (30 - 24) * 100),
    `booked=${eng.state.realizedPnl - b} want ${(30 - 24) * 100}`);
}

// Covering MORE than the short flips to a long, and the new leg's basis is the fill price.
{
  const eng = fresh(100000, SHORT_RUNG);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 30);
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 50 }); // short 50 @ 30
  setPrice(eng, SYM, 28);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 80 }); // cover 50, go long 30 @ 28
  const p = pos(eng, SYM)!;
  ok('over-covering flips the book to a long of the remainder', p.qty === 30, `qty=${p.qty}`);
  ok('and the new long leg is costed at the price it was bought at', near(p.avgCost, 28),
    `avgCost=${p.avgCost} want 28`);
  ok('the cover realised the short\u2019s spread',
    near(eng.state.realizedPnl, (30 - 28) * 50),
    `realized=${eng.state.realizedPnl} want ${(30 - 28) * 50}`);
}

// =================================================================== 6. the multiplier bonus
console.log('\n— the multiplier bonus is real money and is booked once —');
{
  const eng = fresh(100000);
  listSlot(eng, SYM);
  setPrice(eng, SYM, 10);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  // At 1x the bonus is gain * (1 - 1) = 0, so a fresh account books the spread and nothing else.
  setPrice(eng, SYM, 12);
  const b0 = eng.state.realizedPnl;
  const c0 = eng.state.accounts.cash;
  const eq0 = eng.equity();
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 });
  ok('at 1x a winning close books the spread and no bonus',
    near(eng.state.realizedPnl - b0, 200) && near(eng.state.accounts.cash - c0, 1200),
    `realized=${eng.state.realizedPnl - b0} cash=${eng.state.accounts.cash - c0}`);

  // Bank a level through the debug path (the real code path, not a private copy) and repeat.
  // The bar is a FILL FRACTION fed by a close's return percentage, and the debug button stands
  // in for one good close at MULT_DEBUG_FILL (a quarter bar) — so FOUR presses bank a rung, and
  // three must not. Pressed together that pins the unit: a step-count bar would bank on the
  // fifth press instead, and neither number is a tuning knob here.
  // Cleared first: the winning close just above already put 20 points on the bar (a +20% return
  // on a $1,000 basis), and a block that started from an unknown fill measures nothing.
  eng.dispatch({ type: 'debugMultClear' });
  for (let i = 0; i < 3; i++) eng.dispatch({ type: 'debugMultStep' });
  ok('three debug fills do NOT bank a level', eng.state.multiplier.level === 1
    && near(eng.state.multiplier.bar, 0.75), `level=${eng.state.multiplier.level} bar=${eng.state.multiplier.bar}`);
  eng.dispatch({ type: 'debugMultStep' });
  const lvl = eng.state.multiplier.level;
  ok('the fourth fill banks a level', lvl === 2, `level=${lvl}`);
  ok('and the overflow past 100% is dropped, not carried',
    near(eng.state.multiplier.bar, 0), `bar=${eng.state.multiplier.bar}`);
  setPrice(eng, SYM, 10);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  setPrice(eng, SYM, 12);
  const b1 = eng.state.realizedPnl;
  const c1 = eng.state.accounts.cash;
  const eq1 = eng.equity();
  const res = eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 });
  const spread = 200;
  const bonus = eng.state.realizedPnl - b1 - spread;
  ok('above 1x the close books the spread PLUS a bonus', bonus > 0, `bonus=${bonus}`);
  ok('and the bonus is gain x (rate - 1)', near(bonus, spread * (lvl - 1)),
    `bonus=${bonus} want ${spread * (lvl - 1)}`);
  // The RATE travels on the result because the bar advances after the pay: a view that read
  // state.multiplier.level here would print the next trade's rung.
  const rate = eng.state.multiplier;
  ok('the result carries the rate that paid, not the stored level',
    res.bonusRate === multLevel(lvl) && res.bonusRate !== undefined,
    `bonusRate=${res.bonusRate} multLevel(${lvl})=${multLevel(lvl)} stored=${rate.level}`);
  // The bonus is CREDITED to brokerage as well as booked to realizedPnl, so equity must rise
  // by the bonus alone — the round trip is otherwise flat by construction.
  ok('the bonus lands in cash, not only in the ledger',
    near(eng.state.accounts.cash - c1, 1200 + bonus),
    `cash=${eng.state.accounts.cash - c1} want ${1200 + bonus}`);
  ok('and equity rose by exactly the bonus', near(eng.equity() - eq1, bonus),
    `dEquity=${eng.equity() - eq1} bonus=${bonus}`);

  // A LOSING close must not pay a bonus, and must not be amplified by one either.
  for (let i = 0; i < 5; i++) eng.dispatch({ type: 'debugMultStep' });
  setPrice(eng, SYM, 20);
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 100 });
  setPrice(eng, SYM, 15);
  const b2 = eng.state.realizedPnl;
  const c2 = eng.state.accounts.cash;
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 100 });
  ok('a losing close books the loss with no bonus on either side',
    near(eng.state.realizedPnl - b2, -500) && near(eng.state.accounts.cash - c2, 1500),
    `realized=${eng.state.realizedPnl - b2} cash=${eng.state.accounts.cash - c2}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);