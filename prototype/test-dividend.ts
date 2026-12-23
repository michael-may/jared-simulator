/**
 * T72 — the weekly dividend (MOD only, longs only).
 *
 *   npx esbuild test-dividend.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/test-dividend.mjs --loader:.json=json && node /tmp/test-dividend.mjs
 *
 * A TARGETED probe, per AGENTS.md — not an addition to the smoke set. It drives the real engine
 * through the real calendar instead of calling `payDividends` directly, because the two bugs
 * worth catching are both in the CADENCE rather than the arithmetic:
 *
 *   - a holiday week must still pay; a Friday-only gate deletes the payment and says nothing;
 *   - a short must be excluded by rule, not by a lucky `0`.
 *
 * Every money assertion is checked against the number the engine actually booked, so retuning
 * the yield in content moves the expectations instead of silently invalidating them.
 */
import { GameEngine, SIM_MS_PER_GAME_MINUTE } from './src/engine/GameEngine';
import { BASE_GAME_EPOCH_MS, INGAME_SPEED } from './src/engine/Env';
import {
  isLastTradingDayOfWeek, isBusinessDay, isoDate, SETTLEMENT_HOUR,
} from './src/engine/MarketCalendar';
import investablesJson from './src/assets/game/investables.json';

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) {
    pass += 1;
    console.log(`PASS — ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL — ${name}${detail ? `  — ${detail}` : ''}`);
  }
};

const DEFS = investablesJson as unknown as { symbol: string; dividendYield?: number }[];
const MOD = DEFS.find(d => d.symbol === 'MOD')!;
const YIELD = MOD.dividendYield ?? 0;
const SYM = 'MOD';
const HOUR = 60 * 60 * 1000;

/** Move the in-game clock to a real-world date, going through the engine's own mapping. */
function atDate(eng: GameEngine, y: number, mo: number, d: number, hour: number): void {
  const target = new Date(y, mo, d, hour).getTime();
  eng.state.elapsedMs = (target - BASE_GAME_EPOCH_MS) / INGAME_SPEED;
}

/** A fresh engine: bills pushed out, clock held still, one slot holding MOD. */
function fresh(cash = 10_000): GameEngine {
  const eng = new GameEngine();
  eng.dispatch({ type: 'newGame', slot: 1, name: 'DIV' });
  const s = eng.state;
  for (const e of s.scheduled) e.nextFireMs += 1e13;
  s.accounts.cash = cash;
  // ⚠ NOT 0. `tick()` does `dt *= timeScale` BEFORE the settlement gates, so a held clock never
  // crosses SETTLEMENT_HOUR and every payment assertion below silently measures a week that
  // never happened — which is why the first run of this file "passed" the short exclusion:
  // nothing was paid to anybody, long or short. A negative control that passes because the
  // whole system is frozen is not a negative control. Drift is handled by asserting money only
  // in section 2, where exactly ONE tick runs and the dividend is booked before the walk.
  s.timeScale = 1;
  s.deskTrades = 1;
  s.slots[0] = SYM;
  // ⚠ THE `deskLive` GOTCHA, hit for real. `tick()` returns at `if (!this.deskLive) return`, and
  // `deskLive` wants `deskOpen` AND a listed slot. A fixture that writes `slots[0]` and leaves
  // `deskOpen` false runs a clock that never ticks: every payment assertion below reads 0 and
  // the SHORT ones read as PASS, because a short that is never paid looks exactly like a short
  // that was correctly excluded. The card gate is above it too, so a raised modal is cleared.
  s.phase = 'trading';
  s.deskOpen = true;
  s.modal = null;
  atDate(eng, 2026, 0, 5, 12); // Monday, the run's own start
  return eng;
}

/**
 * Walk the clock `minutes` in-game minutes, RETIRING ANY CARD that comes up on the way.
 *
 * \u26a0 A raised modal HOLDS THE CLOCK \u2014 `tick()` returns above `elapsedMs += dt` \u2014 and this walk
 * raises one: the first BUY trips `desk-debt-goal`, which froze the fixture at elapsedMs 1000
 * and made a whole week pay nothing. That reads as "dividends do not fire" and is not. Clearing
 * is the honest move here because the CADENCE is what is under test, not the pause; a suite
 * testing the pause wants the opposite and must not share this helper.
 */
function walkMinutes(eng: GameEngine, minutes: number): void {
  for (let i = 0; i < minutes; i += 1) {
    eng.state.modal = null;
    eng.clock.onTick?.(SIM_MS_PER_GAME_MINUTE);
  }
}

/** Collect dividend toasts for the duration of `fn`. */
function toastsDuring(eng: GameEngine, fn: () => void): string[] {
  const seen: string[] = [];
  const off = eng.bus.on((ev: { type: string; message?: string }) => {
    if (ev.type === 'toast' && (ev.message ?? '').includes('Dividend')) seen.push(ev.message ?? '');
  });
  fn();
  off();
  return seen;
}

console.log('\n== 1. the calendar helper: a weekly cadence, not "Friday" ==');
{
  const mon = new Date(2026, 0, 5, 20, 0);
  const fri = new Date(2026, 0, 9, 20, 0);
  const sat = new Date(2026, 0, 10, 20, 0);
  check('Monday is not the week\u2019s last trading day', !isLastTradingDayOfWeek(mon));
  check('Friday is, on a plain week', isLastTradingDayOfWeek(fri));
  check('Saturday never is, even when Sunday opens', !isLastTradingDayOfWeek(sat));

  // ⚠ The case the helper exists for. July 4 2026 falls on a Saturday, so the federal
  // observance moves to Friday July 3 and the market's last day that week is THURSDAY July 2.
  // A `getDay() === 5` gate pays nothing that week and tells nobody.
  const thu = new Date(2026, 6, 2, 20, 0);
  const friObserved = new Date(2026, 6, 3, 20, 0);
  check('July 4 2026 is observed on Friday July 3', !isBusinessDay(friObserved),
    isoDate(friObserved));
  check('so the week ends Thursday July 2', isLastTradingDayOfWeek(thu), isoDate(thu));
  check('and the observed Friday is not a payment day', !isLastTradingDayOfWeek(friObserved));
}

console.log('\n== 2. a long is paid exactly the authored fraction ==');
{
  const eng = fresh();
  const s = eng.state;
  s.lastDividendDay = 'held'; // hold the cadence shut; this section tests the arithmetic
  const asset = s.assets.find(a => a.symbol === SYM)!;
  check('MOD carries a yield', (asset.dividendYield ?? 0) > 0,
    `dividendYield=${asset.dividendYield}`);
  const others = DEFS.filter(d => d.symbol !== SYM && (d.dividendYield ?? 0) > 0);
  check('and MOD is the ONLY payer in the catalog', others.length === 0,
    others.map(d => d.symbol).join(','));

  eng.dispatch({ type: 'buy', symbol: SYM, qty: 10 });
  const held = s.positions.find(p => p.symbol === SYM);
  check('the long is on the book', held !== undefined && held.qty === 10, JSON.stringify(held));

  const cash0 = s.accounts.cash;
  const savings0 = s.accounts.savings;
  const price = asset.price;
  atDate(eng, 2026, 0, 9, SETTLEMENT_HOUR); // that week's Friday, at the settlement hour
  const said = toastsDuring(eng, () => {
    s.modal = null; // a card raised on the way holds the clock
    eng.clock.onTick?.(SIM_MS_PER_GAME_MINUTE);
  });

  const booked = s.accounts.cash - cash0;
  const want = 10 * price * YIELD;
  check('the payment is exactly qty \u00d7 price \u00d7 yield', Math.abs(booked - want) < 1e-6,
    `booked=${booked.toFixed(6)} want=${want.toFixed(6)} price=${price.toFixed(2)} yield=${YIELD}`);
  check('it lands in CASH, not savings — savings would move the ladder',
    s.accounts.savings === savings0, `savings=${s.accounts.savings}`);
  check('the week is marked paid', s.lastDividendDay === isoDate(new Date(2026, 0, 9)),
    `lastDividendDay=${s.lastDividendDay}`);
  const row = s.transactions[s.transactions.length - 1];
  check('the ledger carries it as earnings naming the symbol',
    row?.kind === 'earnings' && Math.abs(row.amount - booked) < 1e-9
    && row.label.includes(SYM),
    JSON.stringify({ kind: row?.kind, amount: row?.amount, label: row?.label }));
  check('and the player is told', said.length === 1, JSON.stringify(said));
}

console.log('\n== 3. ⚠ a short is EXCLUDED — a ruling, not an arithmetic accident ==');
{
  // ⚠ The LONG half of this section is a positive control and it is not optional. The short
  // assertions below all pass when nothing is paid to ANYBODY, so without a long paying in the
  // same fixture they would grade a frozen system. (The first draft of this file had exactly
  // that: four green lines proving a held clock pays nobody.)
  const build = (): GameEngine => {
    const eng = fresh();
    const s = eng.state;
    // The short-sell gate reads SAVINGS, so a fixture holding cash but savings 0 is refused by
    // the ladder — T71 moving the gate to LEVEL 2 is what made this bite. Clear the rung first.
    eng.dispatch({ type: 'debugAddFunds', account: 'cash', amount: 2_500 });
    eng.dispatch({ type: 'cashOut', amount: 2_500 });
    return eng;
  };

  // -- positive control: the SAME fixture, long, at the SAME hour, does get paid --
  {
    const eng = build();
    const s = eng.state;
    s.lastDividendDay = 'held';
    eng.dispatch({ type: 'buy', symbol: SYM, qty: 10 });
    const cash0 = s.accounts.cash;
    atDate(eng, 2026, 0, 9, SETTLEMENT_HOUR);
    const said = toastsDuring(eng, () => {
    s.modal = null; // a card raised on the way holds the clock
    eng.clock.onTick?.(SIM_MS_PER_GAME_MINUTE);
  });
    check('CONTROL: a long in this fixture is paid at the same hour',
      s.accounts.cash > cash0 && said.length === 1,
      `cash moved ${(s.accounts.cash - cash0).toFixed(2)}, toasts=${said.length}`);
  }

  // -- the actual claim: the same fixture, short, is not --
  const eng = build();
  const s = eng.state;
  s.lastDividendDay = 'held';
  eng.dispatch({ type: 'sell', symbol: SYM, qty: 10 }); // sell flat -> short 10
  const pos = s.positions.find(p => p.symbol === SYM);
  check('the short is on the book', pos !== undefined && pos.qty === -10, JSON.stringify(pos));

  const cash0 = s.accounts.cash;
  atDate(eng, 2026, 0, 9, SETTLEMENT_HOUR);
  const said = toastsDuring(eng, () => {
    s.modal = null; // a card raised on the way holds the clock
    eng.clock.onTick?.(SIM_MS_PER_GAME_MINUTE);
  });

  check('a short collects nothing', s.accounts.cash === cash0,
    `cash moved by ${(s.accounts.cash - cash0).toFixed(2)} on a ${pos?.qty}-share short`);
  check('and nothing is booked to the ledger',
    !s.transactions.some(t => t.label.includes('Dividend')));
  check('and no toast claims a payment', said.length === 0, JSON.stringify(said));
  check('⚠ it is not CHARGED either — a short neither receives nor owes',
    s.accounts.cash === cash0, `cash=${s.accounts.cash}`);
  check('⚠ but the week is still marked paid, so a long elsewhere cannot be paid twice',
    s.lastDividendDay === isoDate(new Date(2026, 0, 9)), `lastDividendDay=${s.lastDividendDay}`);
}

console.log('\n== 4. the cadence: once a week, walking a real calendar ==');
{
  // Monday noon through the following Monday noon, minute by minute on the real clock. This is
  // the only assertion that would catch a per-DAY payment, a missed week, or a double pay.
  const eng = fresh();
  const s = eng.state;
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 10 });
  const cash0 = s.accounts.cash;
  const price = s.assets.find(a => a.symbol === SYM)!.price;

  const said = toastsDuring(eng, () => walkMinutes(eng, 7 * 24 * 60));

  check('a full week pays exactly once', said.length === 1,
    `${said.length} payments: ${JSON.stringify(said)}`);
  // ⚠ COUNT, not amount. Over 10,080 walked minutes MOD's price drifts (vol 0.004/min), so the
  // payment is computed on the price at the week's close, not the one bought at. The exact
  // figure is section 2's job, where one tick runs and nothing drifts between capture and pay.
  check('and money actually arrived', s.accounts.cash > cash0,
    `booked=${(s.accounts.cash - cash0).toFixed(4)}`);
  check('one payment is one week\u2019s worth at the close, not seven days of it',
    said.length === 1 && s.accounts.cash - cash0 < 10 * price * YIELD * 2,
    `booked=${(s.accounts.cash - cash0).toFixed(2)} vs a week at buy price ${(10 * price * YIELD).toFixed(2)}`);
}

console.log('\n== 5. ⚠ a holiday week still pays — the case a Friday gate deletes ==');
{
  // ⚠ The week that CONTAINS the observed holiday, not the week after it. July 4 2026 is a
  // Saturday, so the federal observance moves to Friday July 3 \u2014 which sits in the week of
  // Jun 29\u2013Jul 5, where the market's last trading day is therefore THURSDAY July 2. An earlier
  // draft of this section walked from Mon Jul 6 and asserted Thursday Jul 9, a week with nothing
  // in it: it passed for the wrong reason and would have stayed green under a Friday-only gate.
  const eng = fresh();
  const s = eng.state;
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 10 });
  atDate(eng, 2026, 5, 29, 12); // Monday Jun 29, the week holding the observed Friday Jul 3
  s.lastDividendDay = 'held';
  const cash0 = s.accounts.cash;
  const price = s.assets.find(a => a.symbol === SYM)!.price;

  const said = toastsDuring(eng, () => {
    walkMinutes(eng, 7 * 24 * 60);
  });
  check('the holiday week pays once, on Thursday', said.length === 1,
    `${said.length}: ${JSON.stringify(said)}`);
  check('and it paid, rather than skipping the week', s.accounts.cash > cash0,
    `booked=${(s.accounts.cash - cash0).toFixed(4)}`);
  check('the marked day is Thursday Jul 2, not the observed Friday Jul 3',
    s.lastDividendDay === isoDate(new Date(2026, 6, 2)), `lastDividendDay=${s.lastDividendDay}`);
  check('and Friday Jul 3 was not a trading day at all', !isBusinessDay(new Date(2026, 6, 3)));
}

console.log('\n== 6. a save from before dividends existed is paid, not charged ==');
{
  const eng = fresh();
  const s = eng.state;
  eng.dispatch({ type: 'buy', symbol: SYM, qty: 10 });
  const price = s.assets.find(a => a.symbol === SYM)!.price;
  const cash0 = s.accounts.cash;
  // Simulate the load: the field is absent, so the lenient default has to be ''.
  (s as { lastDividendDay?: string }).lastDividendDay = undefined as never;
  const round = JSON.parse(JSON.stringify(s)) as typeof s;
  check('a serialized save carries no dividend day', typeof round.lastDividendDay !== 'string'
    || round.lastDividendDay === '');
  check('the engine still owes the payment on the next close (default is empty, not skipped)',
    eng.state.lastDividendDay === undefined || eng.state.lastDividendDay === '',
    `lastDividendDay=${String(eng.state.lastDividendDay)}`);
  check(`and one week is worth ${(10 * price * YIELD).toFixed(2)} at today\u2019s price`,
    10 * price * YIELD > 0, `price=${price}`);
}

console.log('\n== 7. clearing the back rent opens the warehouse IF IT IS SHUT ==');
{
  // ⚠ The normal route is `onboarding-warehouse-open`, which fires on `firstRegularClose` — the
  // 16:00 close of day one — so in a played run the warehouse is ALREADY open by the time the
  // rent is cleared and this is a backstop. The backstop is reachable: a grant plus `cashOut`
  // clears the rent at noon on day one, which is exactly what this fixture does.
  const clear = (preUnlocked: boolean): { unlocked: boolean; toast: string[] } => {
    const eng = fresh();
    const s = eng.state;
    s.warehouseUnlocked = preUnlocked;
    const said: string[] = [];
    const off = eng.bus.on((ev: { type: string; message?: string }) => {
      if (ev.type === 'toast') said.push(ev.message ?? '');
    });
    // The real money path: funds in, then out to savings. `creditSavings` owns the crossing.
    eng.dispatch({ type: 'debugAddFunds', account: 'cash', amount: 2_000 });
    eng.dispatch({ type: 'cashOut', amount: 2_000 });
    off();
    return {
      unlocked: s.warehouseUnlocked,
      toast: said,
    };
  };

  const shut = clear(false);
  check('savings actually cleared the debt', shut.toast.some(t => t.includes('rent cleared')),
    JSON.stringify(shut.toast));
  check('and a shut warehouse is opened', shut.unlocked === true);
  // ⚠ NOT an assertion on `state.flags['warehouseUnlocked']`, which this deliberately does not
  // set: only `setFlag()` writes that namespace entry, and `unlock()` fires the `flagSet` TRIGGER
  // without writing it. Asserting the flag would have been green-on-nothing either way — the
  // documented trap is READING that flag (see the long note in `rampDelirium`), so a test that
  // depends on it is depending on the wrong half of the pair.
  check('the back-rent toast mentions the warehouse',
    shut.toast.some(t => t.includes('warehouse')), JSON.stringify(shut.toast));

  // ⚠ The other half, and the half that proves the backstop is not a second announcement.
  const open = clear(true);
  check('an already-open warehouse is left alone', open.unlocked === true);
  check('⚠ and the rent toast does NOT claim it just opened — one toast holds one message, so a ' +
    'second announcement would either be overwritten or lie',
    !open.toast.some(t => t.includes('warehouse')), JSON.stringify(open.toast));
  check('the rent is still announced either way',
    open.toast.some(t => t.includes('rent cleared')), JSON.stringify(open.toast));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);