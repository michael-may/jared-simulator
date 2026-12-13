// T10 smoke: onboarding arc through the real UI — uncle letter, claim link-action,
// desk unlock, clock gate. Run from prototype/: npx ng serve --port 4321, then: node smoke-t10.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const warns = [];
page.on('console', (m) => {
  if (m.type() === 'warning' || m.type() === 'error') warns.push(m.text());
});

const report = { steps: [] };
const step = (name, pass, detail = '') => {
  report.steps.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};
const ev = (fn, arg) => page.evaluate(fn, arg);

await page.goto('http://localhost:4321/?modern=1');
await sleep(2000);

// fresh run
await ev(() => window.__engine.dispatch({ type: 'newGame', slot: 1 }));
await sleep(500);

// 1. fresh run is broke and desk-closed
let st = await ev(() => {
  const s = window.__engine.state;
  return {
    brokerage: s.accounts.brokerage,
    deskOpen: s.deskOpen,
    hasLetter: s.emails.some((e) => e.tag === 'uncle-seed'),
    hasLandlord: s.emails.some((e) => e.tag === 'landlord-back-rent'),
    mailCount: s.emails.length,
    queuedLandlord: s.pendingMail.some((e) => e.tag === 'landlord-back-rent'),
  };
});
step('fresh run starts broke', st.brokerage === 0, `brokerage=${st.brokerage}`);
step('desk starts closed', st.deskOpen === false);
// The arc is sequenced on the wall clock: the player lands on an empty inbox and Larry's
// letter arrives ~2 s after the new game.
step('inbox is empty at newGame', st.mailCount === 0, `mail=${st.mailCount}`);
step('uncle letter withheld at newGame', !st.hasLetter);
step('landlord letter is queued', st.queuedLandlord === true);
await sleep(2600);
st = await ev(() => ({
  mailCount: window.__engine.state.emails.length,
  hasLandlord: window.__engine.state.emails.some((e) => e.tag === 'landlord-back-rent'),
  queued: window.__engine.state.pendingMail.length,
}));
step('landlord letter present 2 s after newGame', st.hasLandlord);
step('it is the only mail', st.mailCount === 1, `mail=${st.mailCount}`);
step('the queue drains as it lands', st.queued === 0, `queued=${st.queued}`);

// 2. clock is gated
const t0 = await ev(() => window.__engine.state.elapsedMs);
await sleep(2500);
const t1 = await ev(() => window.__engine.state.elapsedMs);
step('clock frozen before desk opens', t0 === t1, `${t0} -> ${t1}`);

// 3. open the Email tab, read Larry, CLOSE it — the close is the hinge, and Ray arrives
// 2 s later.
await page.getByRole('button', { name: /Email/ }).click();
await sleep(300);
await page.locator('.email').filter({ hasText: 'Larry' }).click();
await sleep(500);
const afterLarryRead = await ev(() => ({
  hasLetter: window.__engine.state.emails.some((e) => e.tag === 'uncle-seed'),
  seedOffered: window.__engine.engine.seedDelivered,
  closeBtn: document.querySelectorAll('.email-close').length,
}));
step('reading alone does NOT deliver the uncle letter', !afterLarryRead.hasLetter);
step('an open message offers a Close control', afterLarryRead.closeBtn === 1,
  `close buttons=${afterLarryRead.closeBtn}`);
await page.getByRole('button', { name: 'Close' }).click();
await sleep(2600);
const afterLarry = await ev(() => ({
  hasLetter: window.__engine.state.emails.some((e) => e.tag === 'uncle-seed'),
  seedOffered: window.__engine.engine.seedDelivered,
}));
step('closing the landlord letter delivers the uncle letter', afterLarry.hasLetter);
step('seed offer exists after the hinge', afterLarry.seedOffered === true);
await page.locator('.email').filter({ hasText: 'Uncle Ray' }).click();
await sleep(400);

// 4. the claim renders as a real button, not a raw token
const btnVisible = await page.getByRole('button', { name: 'Claim your $1,000' }).isVisible();
step('claim renders as a button', btnVisible);
// Every preview in the pane, not just one: with two letters in the inbox a single
// locator would either throw on strict mode or silently check the wrong letter.
const previews = await page.locator('.email-preview').allInnerTexts();
const leaked = previews.find((t) => t.includes('[['));
step(
  'no raw [[action: token leaks into the UI',
  leaked === undefined,
  leaked?.slice(0, 60) ?? `${previews.length} previews checked`,
);

// 5. clicking it grants + unlocks
await page.getByRole('button', { name: 'Claim your $1,000' }).click();
await sleep(600);
st = await ev(() => {
  const s = window.__engine.state;
  return {
    brokerage: s.accounts.brokerage,
    deskOpen: s.deskOpen,
    flag: s.flags['seedClaimed'],
    grant: s.transactions.find((t) => t.kind === 'grant'),
  };
});
step('claim grants $1,000 to brokerage', st.brokerage === 1000, `brokerage=${st.brokerage}`);
step(
  'grant ledger row records the account',
  st.grant?.account === 'brokerage',
  `account=${st.grant?.account}`,
);
step('desk unlocked', st.deskOpen === true);
step('seedClaimed flag set', st.flag === true);

// 6. the clock gate. Claiming the seed unlocks the desk, but (T12) time does not
// start until an asset is actually listed — so assert both halves rather than the
// old "deskOpen => clock" assumption, which no longer holds.
const u0 = await ev(() => window.__engine.state.elapsedMs);
await sleep(2000);
const u1 = await ev(() => window.__engine.state.elapsedMs);
step('clock still frozen with an empty desk', u1 === u0, `${u0} -> ${u1}`);

await ev(() => {
  const e = window.__engine;
  e.dispatch({ type: 'buySlot' });
  e.dispatch({ type: 'listAsset', symbol: 'JRC' });
});
await sleep(2500);
const u2 = await ev(() => window.__engine.state.elapsedMs);
step('clock runs once the first asset is listed', u2 > u1, `${u1} -> ${u2}`);

// 7. no broken buttons / loader warnings anywhere
step('no rule-loader or action warnings', warns.length === 0, warns.slice(0, 3).join(' | '));

await page.screenshot({ path: '/tmp/t10-onboarding.png' });
console.log(`\n${report.steps.filter((s) => s.pass).length}/${report.steps.length} passed`);
await browser.close();
process.exit(report.steps.every((s) => s.pass) ? 0 : 1);
