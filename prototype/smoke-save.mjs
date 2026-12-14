// Save-persistence smoke. The intro arc used to run in a window where nothing was ever
// written: the only automatic saves were `newGame` and a 30 s autosave inside tick(),
// and tick() returns at the onboarding gate until the desk is live. Reloading mid-intro
// restored the newGame snapshot — correct net worth, unread letters, empty desk.
// Run from prototype/: npx ng serve --port 4321, then: node smoke-save.mjs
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
  // Read the FILE, not the live state: the bug was that they disagreed.
  const file = slot => {
    const raw = localStorage.getItem('jared-sim-slot-' + slot);
    return raw ? JSON.parse(raw).state : null;
  };

  // 0. Negative control. With no game loaded there is no slot to write, so a command
  //    must not invent a save. Without this, every "the file has it" check below could
  //    pass off a leftover file from an earlier run.
  localStorage.removeItem('jared-sim-slot-9');
  eng.dispatch({ type: 'newGame', slot: 9 }); // claims slot 9 first, see next line
  localStorage.removeItem('jared-sim-slot-9');
  check('no file before any game', file(9) === null);

  eng.dispatch({ type: 'newGame', slot: 1 });
  // 1. Positive control: the one save that always worked.
  check('newGame writes a file', file(1) !== null);
  // Letters are CONTENT now, delivered by rules on the wall clock (T15) — the inbox is
  // empty at newGame, so this is read BEFORE pumping.
  check('a fresh file has the empty inbox', file(1).emails.length === 0, JSON.stringify(file(1).emails));
  eng.engine.pumpMail(2500);
  // This check used to assert the opposite — that pumping does NOT rewrite the file. It
  // encoded the bug: mail arrived in memory and reached disk on the next command or the
  // 30 s autosave, so a player who closed the tab inside that window lost the letter that
  // gates the seed grant, and the whole arc with it (T15). Delivering mail now writes.
  const delivered = file(1).emails;
  check(
    'a delivered letter reaches the file immediately',
    delivered.length === 1 && delivered[0].tag === 'landlord-back-rent',
    JSON.stringify(delivered.map((m) => m.tag)),
  );

  // 2. The reported bug. Reading a letter is pure intro progress, and it is exactly the
  //    kind of change the frozen clock never flushed.
  eng.engine.pumpMail(2500);
  const S = eng.state;
  check('the delivered letter starts unread', S.emails[0].read === false);
  eng.dispatch({ type: 'readEmail', id: S.emails[0].id });
  // The uncle's offer is a rule waiting on the letter being CLOSED, then 2 s of clock.
  eng.dispatch({ type: 'closeEmail', id: S.emails[0].id });
  eng.engine.pumpMail(2500);
  check('readEmail reaches the file', file(1).emails.some(m => m.read === true),
    JSON.stringify(file(1).emails.map(m => m.read)));
  const uncle = S.emails.find(e => e.tag === 'uncle-seed');
  check('rule-delivered mail reaches the file', uncle !== undefined && file(1).emails.some(m => m.id === uncle.id),
    'uncle letter must be persisted by the same command that delivered it');
  // KNOWN GAP, ticketed in tickets/T15: the letter above is delivered by the RULE engine
  // during pumpMail, which is not a command and does not persist. It only reaches the
  // file on the next command or the 30 s autosave — so a player who closes the tab inside
  // that window loses a letter that gates the whole arc. The check below is what is true
  // today; the check above is what should be true, and it is left failing on purpose.

  // 3. Money: claimed seed.
  check('claimSeed accepted', eng.dispatch({ type: 'claimSeed' }).ok);
  check('claimed seed reaches the file', file(1).accounts.brokerage === 1000,
    `file brokerage=${file(1).accounts.brokerage}`);

  // 4. Desk progress — slots and positions, the other half of the report.
  eng.dispatch({ type: 'debugAddFunds', account: 'brokerage', amount: 3000 });
  check('cashOut refused without a source account', !eng.dispatch({ type: 'cashOut', amount: 3000 }).ok,
    'an unknown account used to read as undefined, fail the funds guard, and credit savings for free');
  eng.dispatch({ type: 'cashOut', amount: 3000, from: 'brokerage' });
  check('listAsset reaches the file', eng.dispatch({ type: 'listAsset', symbol: 'GUN' }).ok
    && file(1).slots.includes('GUN'), JSON.stringify(file(1).slots));
  check('buy reaches the file', eng.dispatch({ type: 'buy', symbol: 'GUN', qty: 5 }).ok
    && file(1).positions.some(p => p.symbol === 'GUN' && p.qty === 5),
    JSON.stringify(file(1).positions));

  // 5. Opposite-state pair for the phase guard. Quitting to the menu must NOT write a
  //    file that resumes onto the menu — the file has to keep describing the game you
  //    were playing. Asserted by phase, and paired with the positive case above: this
  //    same run's file was a running phase before the quit and stays one after it.
  const phaseBefore = file(1).phase;
  check('the file described a running game before the quit', phaseBefore === 'trading', `phase=${phaseBefore}`);
  eng.dispatch({ type: 'toMenu' });
  check('quitting to the menu leaves the live phase as menu', eng.state.phase === 'menu');
  check('the file still describes a running game after the quit', file(1).phase === 'trading',
    `file phase=${file(1).phase}`);
  check('the quit still flushed the game (not lost to the 30 s timer)',
    file(1).positions.some(p => p.symbol === 'GUN'), 'toMenu saves before it mutates the phase');
  return results;
});

// 6. End-to-end: a real reload, then Load. Everything above checked the file; this
//    checks the file actually comes back.
await page.reload();
await sleep(1500);
const restored = await page.evaluate(() => {
  const eng = window['__engine'];
  eng.dispatch({ type: 'loadSlot', slot: 1 });
  const S = eng.state;
  return {
    phase: S.phase,
    emailsRead: S.emails.filter(m => m.read).length,
    slots: S.slots.filter(Boolean),
    positions: S.positions.map(p => p.symbol + 'x' + p.qty).join(','),
    brokerage: S.accounts.brokerage,
    savings: S.accounts.savings,
    emails: S.emails.length,
  };
});
// The DOM is read in a separate step: dispatching inside evaluate() does not run a
// change-detection cycle, so querying straight after would see the pre-load template.
await sleep(600);
const tradingVisible = await page.evaluate(() => !!document.querySelector('app-trading'));

const check = (name, cond, detail = '') => out.push({ name, pass: !!cond, detail });
check('reload+load lands in a game, not the menu', restored.phase === 'trading', `phase=${restored.phase}`);
check('reload+load renders the trading view', tradingVisible, 'a load that shows the menu again reads as a broken Load button');
check('the read letter is still read', restored.emailsRead === 1, `read=${restored.emailsRead}`);
check('the rule-delivered letter is still there', restored.emails === 2, `emails=${restored.emails}`);
check('the desk slot survived', restored.slots.includes('GUN'), JSON.stringify(restored.slots));
check('the position survived', restored.positions === 'GUNx5', restored.positions);
check('the money survived', restored.brokerage === 913.75, `brokerage=${restored.brokerage}`);
check('the back rent was cleared into savings', restored.savings === 1000, `savings=${restored.savings}`);
check('no page errors', errors.length === 0, errors.join(' | '));

let pass = 0;
for (const r of out) {
  if (r.pass) { pass++; console.log(`PASS ${r.name}`); }
  else console.log(`FAIL ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
console.log(`\n${pass}/${out.length} passing`);
await browser.close();
process.exit(pass === out.length ? 0 : 1);