// DOS help menu (F1). Run against `npx ng serve --port 4321`.
//
// Three invariants, in order of how badly they'd fail:
//
//   1. Help never advertises a control that refuses. A locked app is not listed,
//      and the keys it does list actually work from inside help.
//   2. Help fits. Every topic is checked against "HELP IS TOO LONG", because a
//      help screen that silently drops its own key list is worse than no help.
//   3. Help is ungated. It opens when only mail is open, which is the whole
//      point of moving it to F1: it answers "why is there no FINANCE tab".
//
// A/B notes (what breaks each assertion, verified by hand):
//   - Re-introducing a `gate` field that filters switchRows -> "hides a locked app"
//     still passes but "lists switching keys" fails. The two are paired on purpose.
//   - Setting BOTTOM in drawHelp to 99 -> every "fits" check passes for the wrong
//     reason. The real proof that the overflow guard *fires* was injecting a 30-row
//     section and watching "HELP IS TOO LONG FOR THIS SCREEN." appear; that was a
//     throwaway edit, not committed.
//   - Dropping the trailing `y += 1` bookkeeping -> the desk topic loses its
//     switching rows and "help for DESK fits" fails.

import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto('http://localhost:4321/?dos=1');
await sleep(2200);
// Audio unlock needs a gesture before the engine will run the seed chain.
await page.mouse.click(640, 400);
await sleep(300);
await page.evaluate(() => window.__engine.dispatch({ type: 'newGame', slot: 0 }));
await sleep(400);

const rows = [];
const check = (name, ok, detail = '') => {
  rows.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
};
const text = () => page.evaluate(() => document.querySelector('app-trading-dos').textContent);
const bill = () =>
  page.evaluate(() => ({
    hold: window.__engine.engine.billOnHold,
    defer: window.__engine.engine.canDeferBill(),
  }));
/** Open help from `appKey`, return the body line matching `re`, then close help. */
const helpLine = async (appKey, re) => {
  await page.keyboard.press(appKey);
  await sleep(400);
  await page.keyboard.press('F1');
  await sleep(400);
  const hit = (await text()).split('\n').find((l) => re.test(l));
  await page.keyboard.press('Escape');
  await sleep(350);
  return hit?.trim() ?? null;
};

// 1. With only mail open (finance/desk still gated on the seed being delivered).
await page.keyboard.press('F1');
await sleep(400);
let t = await text();
check('F1 opens help while only mail is open', /MAIL/.test(t));
check('help hides a locked app', !/FINANCE/.test(t) && !/DESK/.test(t), t.match(/SWITCHING[^]*?$/)?.[0]?.slice(0, 60));
// Positive control: the screen is not blank, so the two negatives above mean something.
check('positive control: the open app IS listed', /F2/.test(t));
check('help does not claim to be truncated', !/TOO LONG/.test(t));
// Help must not promise ESC-to-the-desk when there is no desk: with finance and the
// desk still gated, ESC leaves the terminal. This is the same contract as the locked
// tabs -- help describes the screen that exists, not the one that will.
check('help says ESC leaves the terminal while the desk is locked',
  (await helpLine('F2', /ESC/))?.includes('Leave the terminal'));

// 2. Unlock everything, then open help from each app.
// The inbox is empty at newGame — letters arrive by rule on the wall clock — so pump
// before reaching for emails[0].
// Section 2 needs FINANCE and DESK to be OPEN, and both are gated on the seed being
// delivered — so this walks the whole onboarding, not just the first letter. Reading
// the landlord letter is not enough: the uncle's offer is a rule that waits for the
// letter to be closed and 2 s of clock, and the apps stay shut until it is claimed.
await page.evaluate(() => window.__engine.engine.pumpMail(2500));
await sleep(300);
await page.evaluate(() => {
  const w = window['__engine'];
  const larry = w.state.emails.find((e) => e.tag === 'landlord-back-rent');
  if (!larry) return;
  w.dispatch({ type: 'readEmail', id: larry.id });
  w.dispatch({ type: 'closeEmail', id: larry.id });
});
await sleep(300);
await page.evaluate(() => window.__engine.engine.pumpMail(2500));
await sleep(300);
await page.evaluate(() => {
  const w = window['__engine'];
  const ray = w.state.emails.find((e) => e.tag === 'uncle-seed');
  if (!ray) return;
  w.dispatch({ type: 'readEmail', id: ray.id });
  w.dispatch({ type: 'claimSeed' });
});
await sleep(500);

for (const [key, name] of [['F2', 'MAIL'], ['F3', 'FINANCE'], ['F4', 'DESK']]) {
  await page.keyboard.press(key);
  await sleep(400);
  await page.keyboard.press('F1');
  await sleep(400);
  const txt = await text();
  check(`help for ${name} fits`, !/TOO LONG/.test(txt));
  check(`help for ${name} names itself`, txt.includes(`${name} — HELP`));
  check(`help for ${name} lists switching keys`, /SWITCHING APPLICATIONS/.test(txt));
}

// The transfer controls live on FINANCE and help used to omit them. An omission is the
// same drift as a promise: the player has no way to learn `,` and `.` exist.
await page.keyboard.press('F3');
await sleep(400);
await page.keyboard.press('F1');
await sleep(400);
const finTxt = await text();
check('help lists route selection', /UP \/ DN/.test(finTxt));
check('help lists the amount keys', /, \/ \./.test(finTxt));
check('help lists ENTER', /ENTER/.test(finTxt));
await page.keyboard.press('Escape');
await sleep(350);

// DESK help has to follow the picker (T18): ENTER now opens the catalog on the slot you
// are filling, and the `L LIST` row it used to print is a key that no longer exists.
// Both halves -- the promise added and the dead one removed -- because an omission from
// help is the same drift as a false promise.
await page.keyboard.press('F4');
await sleep(400);
await page.keyboard.press('F1');
await sleep(400);
const deskTxt = await text();
check('desk help lists ENTER', /ENTER/.test(deskTxt), deskTxt.slice(0, 200));
check(
  'desk help no longer advertises L LIST',
  !/L\s+LIST/.test(deskTxt),
  deskTxt.match(/.{0,40}L\s+LIST.{0,20}/)?.[0],
);
await page.keyboard.press('Escape');
await sleep(350);

// 3. The keys help advertises must work *from inside help*. A legend that names a
//    dead key is the exact failure mode this whole screen exists to avoid.
await page.keyboard.press('F3');
await sleep(400);
t = await text();
check('a key help advertises actually switches app', !/— HELP/.test(t) && /FINANCE/.test(t));

// 4. Help returns you to where you were, not to a fixed app.
await page.keyboard.press('F4');
await sleep(400);
await page.keyboard.press('F1');
await sleep(400);
await page.keyboard.press('Escape');
await sleep(400);
t = await text();
check('escape returns to the app help was opened from', /DESK/.test(t) && !/— HELP/.test(t));

// ---- help agrees with what the engine will accept ----
// Finance's D is gated on canDeferBill(), and the finance footer already honoured
// that. Help did not, so on a fresh run -- where the bill is held for the back rent
// and D is therefore refused -- help advertised a key that does nothing. These two
// states are a pair: omitting D proves nothing unless listing it is also shown.
check('the bill is on hold while the back rent stands', (await bill()).defer === false);
check('help omits D while the bill is on hold',
  (await helpLine('F3', /Defer the pending bill/)) === null);
await page.keyboard.press('F3');
await sleep(400);
check('the finance footer agrees with help', !(await text()).includes('D DEFER BILL'));

await page.evaluate(() => {
  window.__engine.dispatch({ type: 'debugAddFunds', account: 'brokerage', amount: 3000 });
  // `from` is required. This call used to omit it, which read as an unknown account,
  // failed the funds guard (amount > undefined is false), and credited savings without
  // debiting anything — so the back rent "cleared" because $3,000 was invented. The
  // suite passed for the wrong reason until cashOut started refusing.
  window.__engine.dispatch({ type: 'cashOut', from: 'brokerage', amount: 3000 });
});
await sleep(700);
check('clearing the back rent makes the bill deferrable', (await bill()).defer === true);
check('help lists D once it works again',
  ((await helpLine('F3', /Defer the pending bill/)) ?? '').includes('a fee is added'));
await page.keyboard.press('F3');
await sleep(400);
check('the finance footer lists D too', (await text()).includes('D DEFER BILL'));

check('no page errors', errors.length === 0, errors.join('|'));

const failed = rows.filter((r) => !r.ok).length;
console.log(failed ? `FAILURES: ${failed}` : 'ALL PASS');
await browser.close();
process.exit(failed ? 1 : 0);