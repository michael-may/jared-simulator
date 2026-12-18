// T12 — investable slots + the market browser. ng serve --port 4321, then node smoke-t12.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';
const b = await chromium.launch({
  executablePath:
    '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  args: ['--use-gl=swiftshader'],
});
const p = await b.newPage();
const warns = [];
p.on('console', (m) => {
  if (m.type() === 'warning' || m.type() === 'error') warns.push(m.text());
});
await p.goto('http://localhost:4321/?modern=1');
await p.waitForTimeout(1500);
const R = [];
const ck = (n, c, x = '') => R.push([c, n, x]);
await p.evaluate(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 1 });
  // Letters are CONTENT now, delivered by rules on the wall clock (T15) — the inbox
  // is empty at newGame. Pump the clock or this suite reads `emails[0]` off nothing.
  w.engine.pumpMail(2500);
  // The arc is sequenced: reading the landlord's letter is what delivers Ray's offer, so
  // the claim has nothing to work with until that hinge is walked.
  const Larry = w.state.emails.find((e) => e.tag === 'landlord-back-rent');
  w.dispatch({ type: 'readEmail', id: Larry.id });
  w.dispatch({ type: 'closeEmail', id: Larry.id });
  // The uncle's offer is a rule that fires after the landlord letter is CLOSED, so it
  // needs a second pump; without it `L` is undefined and the suite crashes here.
  w.engine.pumpMail(2500);
  const L = w.state.emails.find((e) => e.tag === 'uncle-seed');
  w.dispatch({ type: 'readEmail', id: L.id });
  w.dispatch({ type: 'claimSeed' });
});
await p.waitForTimeout(500);
// The preview renders only for a READ, OPEN letter, so the row has to be clicked before
// anything inside it can be checked. Dispatching readEmail alone leaves the pane shut.
await p.locator('.email').filter({ hasText: 'Uncle' }).click();
await p.waitForTimeout(400);
ck(
  'watchlist starts empty',
  (await p.evaluate(() => window['__engine'].state.watchlist)).length === 0,
);

// A spent link-action must stop looking pressable here too — the DOS view greys it out,
// and the two presentations shouldn't disagree about what "used" means.
const btn = p.locator('.email-preview button.link-action').first();
ck('spent link-action is disabled', await btn.isDisabled(), await btn.innerText());
ck(
  'spent link-action carries the spent class',
  ((await btn.getAttribute('class')) || '').includes('spent'),
  await btn.getAttribute('class'),
);

// The modern view opens on the **email** tab (the onboarding letter is the entry point),
// and the left panel only exists on the trade tab — so get there first.
// The email tab carries an unread-count badge, so match the label, not the whole text.
const activeTab = async () => (await p.locator('.tabs button.on').innerText()).trim().toLowerCase();
const firstTab = async () =>
  (await p.locator('.tabs button').first().innerText()).trim().toLowerCase();
ck('opens on the email tab', (await activeTab()).startsWith('email'), await activeTab());
ck('email is the first tab', (await firstTab()).startsWith('email'), await firstTab());
await p.locator('.tabs button', { hasText: 'Trade' }).click();
await p.waitForTimeout(300);

// Regression: the chart pane is display:none on non-trade tabs, so the chart is created at
// zero size and `fitContent()` produced a degenerate time scale that never recovered —
// candles piled against the right edge. Since the view now opens on email, that is the
// default path, so assert the fit actually happened.
//
// Measuring candle pixels only. Two traps this avoids: axis labels also span the full
// width, and the dotted last-price line spans it too — an earlier version matched that
// line and reported 100% fit on a chart that was visibly crammed. A candle is a tall
// vertical run, so only count columns with a substantial run of candle colour.
const candleSpread = await p.evaluate(async () => {
  await new Promise((r) => setTimeout(r, 400));
  const c = document.querySelector('#price-chart canvas');
  if (!c) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const isCandle = (i) => {
    const r = d[i],
      g = d[i + 1],
      b = d[i + 2];
    if (d[i + 3] < 100) return false;
    const up = Math.abs(r - 38) < 45 && Math.abs(g - 166) < 45 && Math.abs(b - 154) < 45;
    const dn = Math.abs(r - 239) < 45 && Math.abs(g - 83) < 45 && Math.abs(b - 80) < 45;
    return up || dn;
  };
  let minx = c.width,
    maxx = -1,
    tallCols = 0;
  for (let x = 0; x < c.width; x++) {
    let run = 0;
    for (let y = 0; y < c.height; y++) if (isCandle((y * c.width + x) * 4)) run++;
    if (run >= 6) {
      tallCols++;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
    }
  }
  if (maxx < 0) return null;
  return { pct: Math.round(((maxx - minx) / c.width) * 100), tallCols, w: c.width };
});
ck(
  'chart fits its content on first view (not crammed at the edge)',
  candleSpread !== null && candleSpread.pct > 50,
  JSON.stringify(candleSpread),
);

ck('side tabs present', (await p.locator('.side-tabs').count()) === 1);
ck(
  'desk tab default',
  (await p.locator('.side-tabs button.on').innerText()).toLowerCase().includes('desk'),
);
ck('no permanent watchlist sidebar', (await p.locator('.watchlist table').count()) === 0);
// Slots are earned on savings, not bought (T14). The desk opens with its first slot and
// the locked row is a readout: it names the rung and how far off it is, and clicking it
// does nothing because there is nothing to click.
ck('the desk opens with a slot', (await p.evaluate(() => window['__engine'].state.slots)).length === 1);
ck('the locked slot is a readout, not a button', (await p.locator('button.slot.locked').count()) === 0);
const rung = (await p.locator('.slot.locked').innerText()).replace(/\s+/g, ' ');
ck('the readout names the next rung by level', rung.includes('Level 1 unlocks slot 2 at $0.00'), rung);
ck('the readout says how far to go', rung.includes('$2,000.00 to go'), rung);
await p.locator('.slot.empty').click();
await p.waitForTimeout(400);
ck('browser modal opens', (await p.locator('.browser').count()) === 1);
ck('browser lists all 5 catalog assets', (await p.locator('.browser-row').count()) === 5);
ck('browser shows flavor text', (await p.locator('.browser-row').first().innerText()).length > 40);
ck(
  'browser notes which slot is filling',
  (await p.locator('.browser-sub').innerText()).includes('slot 1'),
);
ck(
  'warns listings permanent',
  (await p.locator('.browser-note').innerText()).toLowerCase().includes('permanent'),
);
// watch from the browser
await p.locator('.browser-row', { hasText: 'MOD' }).locator('.act.watch').click();
await p.waitForTimeout(300);
ck('watch added', (await p.evaluate(() => window['__engine'].state.watchlist)).includes('MOD'));
ck(
  'watch button became unwatch',
  (await p.locator('.browser-row', { hasText: 'MOD' }).locator('.act.unwatch').count()) === 1,
);
ck('browser still open after watching', (await p.locator('.browser').count()) === 1);
// list on desk
await p.locator('.browser-row', { hasText: 'GUN' }).locator('.act.list').click();
await p.waitForTimeout(400);
ck('listed on desk', (await p.evaluate(() => window['__engine'].state.slots))[0] === 'GUN');
ck('browser closed after listing', (await p.locator('.browser').count()) === 0);
ck(
  'switched to desk tab',
  (await p.locator('.side-tabs button.on').innerText()).toLowerCase().includes('desk'),
);
ck('desk shows GUN', (await p.locator('.slot.filled').innerText()).includes('GUN'));
// watch tab
await p.locator('.side-tabs button', { hasText: 'Watch' }).click();
await p.waitForTimeout(300);
ck('watch tab shows MOD', (await p.locator('.watchlist').innerText()).includes('MOD'));
ck('watch badge shows count', (await p.locator('.side-tabs .badge').innerText()) === '1');
await p.locator('.watchlist .slot-x').click();
await p.waitForTimeout(300);
ck(
  'unwatch removes from watchlist',
  (await p.evaluate(() => window['__engine'].state.watchlist)).length === 0,
);
ck(
  'empty watchlist shows guidance',
  (await p.locator('.side-note').innerText()).toLowerCase().includes('browse'),
);
// browse from watch tab
await p.locator('.watchlist .slot.empty').click();
await p.waitForTimeout(300);
ck('browse from watch tab opens browser', (await p.locator('.browser').count()) === 1);
ck('no slot-filling header when browsing', (await p.locator('.browser-sub').count()) === 0);
ck('list button disabled with no empty slot', await p.locator('.act.list').first().isDisabled());
await p.keyboard.press('Escape').catch(() => {});
await p.locator('.browser-x').click();
await p.waitForTimeout(200);
ck('browser closes', (await p.locator('.browser').count()) === 0);

// ---- a named slot is honoured, refused, or answered -- never reinterpreted (T18) ----
// The DOS picker sends `slot` because the picker knows which row it opened. An engine that
// ignored the name and took the first empty row would pass every other test here and still
// fill the wrong desk row, so the two refusals below are the assertions that pin it.
const named = async (cmd) => p.evaluate((c) => window['__engine'].dispatch(c), cmd);
await p.evaluate(() => {
  window['__engine'].dispatch({ type: 'debugAddFunds', account: 'brokerage', amount: 3000 });
  window['__engine'].dispatch({ type: 'cashOut', from: 'brokerage', amount: 3000 });
});
await p.waitForTimeout(300);
ck(
  'banking the rung earned a second slot',
  (await p.evaluate(() => window['__engine'].state.slots)).length === 2,
);
ck(
  'a taken slot refuses',
  (await named({ type: 'listAsset', symbol: 'AMMO', slot: 0 })).ok === false,
);
ck(
  'and the refusal did not spill into the empty slot',
  !(await p.evaluate(() => window['__engine'].state.slots)).includes('AMMO'),
  JSON.stringify(await p.evaluate(() => window['__engine'].state.slots)),
);
ck(
  'a slot number that does not exist refuses',
  (await named({ type: 'listAsset', symbol: 'AMMO', slot: 9 })).ok === false,
);
ck(
  'naming the empty slot lists into it',
  (await named({ type: 'listAsset', symbol: 'AMMO', slot: 1 })).ok === true &&
    (await p.evaluate(() => window['__engine'].state.slots))[1] === 'AMMO',
  JSON.stringify(await p.evaluate(() => window['__engine'].state.slots)),
);
ck('no console warnings/errors', warns.length === 0, warns.join(' | '));
await p.screenshot({ path: '/tmp/browser.png' });
await b.close();
let f = 0;
for (const [c, n, x] of R) {
  if (!c) f++;
  console.log(`${c ? 'PASS' : 'FAIL'} — ${n}${x ? ` (${x})` : ''}`);
}
console.log(`\n${R.length - f}/${R.length} passing`);
process.exit(f ? 1 : 0);
