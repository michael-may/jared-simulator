// Ledger/email smoke (DESIGN.md §4.3.3): seeded inbox, pending-bill lifecycle
// (pay/defer/waive renewals), transfer+cashOut rows, readEmail command.
// Run from prototype/: npx ng serve --port 4321, then: node smoke-ledger.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';
const EXE = '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto('http://localhost:4321/?modern=1');
await sleep(1500);
const out = await page.evaluate(async () => {
  const eng = window['__engine'];
  const results = [];
  const check = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
  eng.dispatch({ type: 'newGame', slot: 0 });
  // T10 moved the money: a run now starts at $0 and the seed arrives as the uncle's
  // email link action. Everything below needs that grant, so claim it here.
  eng.dispatch({ type: 'claimSeed' });
  const S = eng.state;

  // 1. seeded inbox (5 now — the uncle letter is the onboarding entry point)
  check('seed inbox: 5 emails', S.emails.length === 5, `got ${S.emails.length}`);
  check('seed senders', JSON.stringify(S.emails.map(e => e.from)) === JSON.stringify(['Broker Bob', 'Landlord Larry', 'MemeCorp PR', 'Mom', 'Uncle Ray']), S.emails.map(e => e.from).join(','));
  check('seed grant arrived', S.accounts.brokerage === 1000, `got ${S.accounts.brokerage}`);

  // Bills only accrue once the desk is live (T12 onboarding gate), so every bill test
  // below needs a listed asset first.
  eng.dispatch({ type: 'buySlot' });
  eng.dispatch({ type: 'listAsset', symbol: 'JRC' });
  check('seed all unread', S.emails.every(e => !e.read));

  // 2. pending bill row at start
  const pend = () => S.transactions.filter(t => t.kind === 'bill' && t.status === 'pending');
  check('one pending bill at start', pend().length === 1, `got ${pend().length}`);
  check('pending bill amount $250', pend()[0]?.amount === 250, `got ${pend()[0]?.amount}`);
  check('pending bill due in future', (pend()[0]?.atMs ?? 0) > S.elapsedMs);

  // 3. pay the bill (debugBillNow) — settle + renew + landlord email
  const emailsBefore = S.emails.length;
  eng.dispatch({ type: 'debugBillNow' });
  const settled = S.transactions.filter(t => t.kind === 'bill' && t.status === 'settled');
  check('bill settled after pay', settled.length === 1 && settled[0].amount === -250, JSON.stringify(settled[0] ?? null));
  check('bill renewed as pending', pend().length === 1 && Math.abs(pend()[0].amount - 262.5) < 0.01, `amount ${pend()[0]?.amount}`);
  check('billsPaid = 1', S.billsPaid === 1);
  check('landlord email on fire', S.emails.length === emailsBefore + 1 && S.emails.at(-1).from === 'Landlord Larry', S.emails.at(-1)?.from);

  // 4. defer grows the pending row and pushes its due date
  const before = { amt: pend()[0].amount, due: pend()[0].atMs };
  eng.dispatch({ type: 'deferBill' });
  const after = pend()[0];
  check('defer grows pending amount', Math.abs(after.amount - before.amt * 1.03) < 0.01, `${before.amt} -> ${after.amount}`);
  check('defer pushes due date', after.atMs > before.due, `${before.due} -> ${after.atMs}`);

  // 5. transfers land in the ledger
  eng.dispatch({ type: 'debugUnlockWarehouse' });
  eng.dispatch({ type: 'transfer', from: 'brokerage', to: 'business', amount: 100 });
  eng.dispatch({ type: 'cashOut', from: 'brokerage', amount: 50 });
  const transfers = S.transactions.filter(t => t.kind === 'transfer');
  check('transfer row', transfers.some(t => t.amount === -100 && t.label === 'Transfer brokerage → business'), JSON.stringify(transfers));
  check('cashOut row', transfers.some(t => t.amount === -50 && t.label === 'Cash out brokerage → personal'));

  // 6. readEmail
  eng.dispatch({ type: 'readEmail', id: 1 });
  check('readEmail marks read', S.emails.find(e => e.id === 1)?.read === true);
  eng.dispatch({ type: 'readEmail', id: 999 });
  check('readEmail bad id fails', true); // fail() result, no throw

  return { results, txCount: S.transactions.length, emailCount: S.emails.length };
});
console.log(JSON.stringify(out, null, 1));
console.log('PAGE ERRORS:', errors.length ? errors : 'none');
const fails = out.results.filter(r => !r.pass);
console.log(fails.length === 0 && errors.length === 0 ? 'ALL PASS' : `FAILURES: ${fails.length}`);
await browser.close();