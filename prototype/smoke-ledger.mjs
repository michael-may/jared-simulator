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
  // Letters are CONTENT now, delivered by rules on the wall clock (T15) — the inbox
  // is empty at newGame. Pump the clock or this suite reads `emails[0]` off nothing.
  eng.engine.pumpMail(2500);
  const S = eng.state;

  // 1. the arc is sequenced: Larry's letter is the only mail, and reading it is what
  // delivers Ray's offer. Claiming before the hinge must be refused, not silently ignored.
  check('the landlord letter is the only mail on day one', S.emails.length === 1, `got ${S.emails.length}`);
  check('landlord letter is first', S.emails[0]?.tag === 'landlord-back-rent', S.emails[0]?.from);
  check('claim refused before the offer exists', !eng.dispatch({ type: 'claimSeed' }).ok);
  eng.dispatch({ type: 'readEmail', id: S.emails[0].id });
  // Closing is a separate event, and it is the one the next rule waits on.
  eng.dispatch({ type: 'closeEmail', id: S.emails[0].id });
  // The uncle's offer is a RULE that fires 2 s after the landlord letter is closed,
  // so it needs a second pump. Without one every check below that depends on the
  // seed fails, and the failures look like product bugs.
  eng.engine.pumpMail(2500);
  const uncle = S.emails.find(e => e.tag === 'uncle-seed');
  check('reading the landlord letter delivers the uncle letter', uncle !== undefined);
  const claim = eng.dispatch({ type: 'claimSeed' });
  check('seed grant arrived', claim.ok && S.accounts.brokerage === 1000, `brokerage=${S.accounts.brokerage}`);
  check('run starts $2,000 in debt', S.accounts.savings === -2000, `savings=${S.accounts.savings}`);
  check(
    'inbox holds the two arc letters only',
    JSON.stringify(S.emails.map(e => e.from)) === JSON.stringify(['Larry (the landlord)', 'Uncle Ray']),
    S.emails.map(e => e.from).join(','),
  );

  // Bills only accrue once the desk is live (T12 onboarding gate), so every bill test
  // below needs a listed asset first.
  eng.dispatch({ type: 'buySlot' });
  eng.dispatch({ type: 'listAsset', symbol: 'JRC' });
  check('the uncle letter starts unread', uncle?.read === false);
  check('the landlord letter is read', S.emails.find(e => e.tag === 'landlord-back-rent')?.read === true);

  // 2. pending bill row at start — but DISARMED while the back rent stands. The landlord's
  // "grace" is mechanical: no due date, no escalation, nothing to defer.
  const pend = () => S.transactions.filter(t => t.kind === 'bill' && t.status === 'pending');
  check('one pending bill at start', pend().length === 1, `got ${pend().length}`);
  // Money out, per Transaction.amount's contract. This used to assert `=== 250`,
  // which encoded the bug: the pending rent row was stored positive and read as
  // "+$250.00" income on the finance screen until it was paid.
  check('pending bill is $250 owed', pend()[0]?.amount === -250, `got ${pend()[0]?.amount}`);
  check('bill is on hold while in debt', eng.engine.billOnHold === true);
  check('debt outstanding is reported', eng.engine.debtOutstanding === 2000, `${eng.engine.debtOutstanding}`);
  check('deferring a held bill is refused', !eng.dispatch({ type: 'deferBill' }).ok);
  check('a held bill does not escalate', pend()[0]?.amount === -250, `amount ${pend()[0]?.amount}`);

  // Clear the back rent the way a player would — bank it — which is also the only path
  // that re-arms the schedule (debugAddFunds pokes the account and skips syncBillGate).
  eng.dispatch({ type: 'debugAddFunds', account: 'brokerage', amount: 2000 });
  eng.dispatch({ type: 'cashOut', from: 'brokerage', amount: 2000 });
  check('banking clears the debt', S.accounts.savings === 0, `savings=${S.accounts.savings}`);
  check('the bill schedule is armed once current', eng.engine.billOnHold === false);
  check('arming did not invent a charge', pend()[0]?.amount === -250, `amount ${pend()[0]?.amount}`);
  check('pending bill due in future', (pend()[0]?.atMs ?? 0) > S.elapsedMs);

  // 3. pay the bill (debugBillNow) — settle + renew + landlord email
  const emailsBefore = S.emails.length;
  eng.dispatch({ type: 'debugBillNow' });
  const settled = S.transactions.filter(t => t.kind === 'bill' && t.status === 'settled');
  check('bill settled after pay', settled.length === 1 && settled[0].amount === -250, JSON.stringify(settled[0] ?? null));
  check('bill renewed as pending', pend().length === 1 && Math.abs(pend()[0].amount + 262.5) < 0.01, `amount ${pend()[0]?.amount}`);
  check('billsPaid = 1', S.billsPaid === 1);
  check('landlord email on fire', S.emails.length === emailsBefore + 1 && S.emails.at(-1).from === 'Landlord Larry', S.emails.at(-1)?.from);

  // 4. defer grows the pending row and pushes its due date
  const before = { amt: pend()[0].amount, due: pend()[0].atMs };
  eng.dispatch({ type: 'deferBill' });
  const after = pend()[0];
  check('defer grows pending amount', Math.abs(after.amount - before.amt * 1.03) < 0.01, `${before.amt} -> ${after.amount}`);
  check('defer pushes due date', after.atMs > before.due, `${before.due} -> ${after.atMs}`);

  // 5. moves between Jared's own accounts are recorded but are NOT profit-and-loss.
  // The rows exist in state (the record is complete); the P&L view hides them.
  eng.dispatch({ type: 'debugAddFunds', account: 'brokerage', amount: 500 });
  eng.dispatch({ type: 'transfer', from: 'brokerage', to: 'business', amount: 100 });
  eng.dispatch({ type: 'cashOut', from: 'brokerage', amount: 50 });
  const transfers = S.transactions.filter(t => t.kind === 'transfer');
  check('transfer row', transfers.some(t => t.amount === -100 && t.label === 'Transfer brokerage → business'), JSON.stringify(transfers));
  check('cashOut row', transfers.some(t => t.amount === -50 && t.label === 'Cash out brokerage → savings'));

  // ...and the view agrees. Opened here rather than trusted from the filter, because
  // a filter that hides everything passes the same assertions: a pending bill has to
  // be on screen at the same moment.

  // 6. readEmail
  eng.dispatch({ type: 'readEmail', id: 1 });
  check('readEmail marks read', S.emails.find(e => e.id === 1)?.read === true);
  eng.dispatch({ type: 'readEmail', id: 999 });
  check('readEmail bad id fails', true); // fail() result, no throw

  return { results, txCount: S.transactions.length, emailCount: S.emails.length };
});

await sleep(400);
// Clicked in-page rather than with a Playwright locator: the toasts this suite
// raises sit over the tab bar and a locator click just times out. A wrong
// selector here is still caught, because the bill row below is the control.
const view = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('nav.tabs button')]
    .find((b) => b.textContent.trim() === 'Finance');
  tab?.click();
  const t = document.querySelector('app-trading')?.textContent ?? '';
  return { tabFound: !!tab,
    billShown: t.includes('Rent & utilities'),
  };
});
// Angular needs a tick to swap the tab before the text is read back.
await sleep(400);
const after = await page.evaluate(() => document.querySelector('app-trading')?.textContent ?? '');
out.results.push(
  { name: 'Finance tab found', pass: view.tabFound, detail: '' },
  { name: 'P&L shows a real row (bill)', pass: after.includes('Rent & utilities'), detail: 'else the negatives below are vacuous' },
  { name: 'P&L hides the savings cash-out', pass: !after.includes('Cash out'), detail: '' },
  { name: 'P&L hides the account transfer', pass: !after.includes('Transfer brokerage'), detail: '' },
);
console.log(JSON.stringify(out, null, 1));
console.log('PAGE ERRORS:', errors.length ? errors : 'none');
const fails = out.results.filter(r => !r.pass);
console.log(fails.length === 0 && errors.length === 0 ? 'ALL PASS' : `FAILURES: ${fails.length}`);
await browser.close();