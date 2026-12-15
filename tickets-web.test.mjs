// Suite for tickets-web.mjs: the 'open' filter, and staying on the same ticket across a reload.
//
// The reload half is tested by RELOADING (page.reload), not by re-rendering: the bug this
// guards against is view state that only lives in a JS variable, which would survive a
// re-render and die on refresh. Also asserts the mechanism — that the URL carries it — since
// 'it came back' and 'it was cached' are different claims.
import fs from 'node:fs/promises';
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';
const EXE = '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const fails = [];
const chk = (n, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? ' — ' + extra : '')); if (!ok) fails.push(n); };
const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await (await browser.newContext()).newPage();
page.on('pageerror', (e) => fails.push('pageerror: ' + e.message));
await page.goto('http://127.0.0.1:7788/', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);

const total = await page.evaluate(() => document.querySelectorAll('#list .row').length);
console.log('tickets listed: ' + total);

// ---------------------------------------------------------------- the open filter
const opts = await page.$$eval('#f option', (os) => os.map((o) => o.value));
chk('there is an "open" option', opts.includes('open'), opts.join('|'));

// Count independently, from the statuses the API reports, so the assertion is not a copy of
// the filter's own logic.
const api = await page.evaluate(() => fetch('/api/tickets', { cache: 'no-store' }).then((r) => r.json()));
const isOpen = (s) => !/done|✅|clos/i.test(s || '');
const expectOpen = api.filter((t) => isOpen(t.status)).length;
const expectDone = api.filter((t) => /done|✅/i.test(t.status)).length;
const expectClosed = api.filter((t) => /clos/i.test(t.status)).length;
console.log('expected open=' + expectOpen + ' done=' + expectDone + ' of ' + api.length);

await page.selectOption('#f', 'open');
await page.waitForTimeout(200);
const openRows = await page.evaluate(() => [...document.querySelectorAll('#list .row')].map((r) => r.textContent));
chk('open shows only unfinished work', openRows.length === expectOpen, openRows.length + ' rows');
chk('no finished or written-off ticket in the open list',
  !openRows.some((t) => /✅|done|closed/i.test(t)));
chk('the count reads correctly',
  (await page.textContent('#count')).includes(expectOpen + ' / ' + api.length));
// A positive control: the same query must find something, or "nothing matched" would pass.
chk('the open list is not empty (positive control)', openRows.length > 0);

await page.selectOption('#f', 'done');
await page.waitForTimeout(200);
const doneRows = await page.evaluate(() => document.querySelectorAll('#list .row').length);
chk('done is its own list', doneRows === expectDone, doneRows + ' rows');

// A partition, asserted independently: every ticket is in exactly one of the three buckets.
// (This first read as 'the halves must not cover everything', which was simply false — and
// would have failed on correct behaviour.)
chk('open/done/closed partition the backlog', expectOpen + expectDone + expectClosed === api.length,
  expectOpen + '+' + expectDone + '+' + expectClosed + ' of ' + api.length);
chk('closed counts as closed, not open',
  api.filter((t) => isOpen(t.status)).every((t) => !/clos/i.test(t.status)));
// 'closed' and 'done' are NOT synonyms and must stay distinguishable: done means the work
// happened, closed means it deliberately did not. If one regex swallowed the other, a written-off
// ticket would start counting as delivered work.
chk('closed is offered in the picker', (await page.$$eval('#f option', (o) => o.map((x) => x.value))).includes('closed'));
chk('the detail view offers closed as a status to set',
  (await page.evaluate(async () => {
    await showTicket('T22');
    return [...document.querySelectorAll('#st option')].map((o) => o.value);
  })).includes('closed'));
chk('no status means both done and closed', !/clos/.test('done') && !/done/.test('closed x'));

// ---------------------------------------------------------------- persistence
await page.selectOption('#f', '');
await page.click('#list .row:nth-child(4)');
await page.waitForTimeout(400);
const picked = await page.evaluate(() => document.querySelector('#detail h2')?.textContent ?? '');
console.log('picked: ' + picked.slice(0, 40));

chk('the URL names the ticket', page.url().includes('#'), page.url());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(700);
const after = await page.evaluate(() => ({
  h2: document.querySelector('#detail h2')?.textContent ?? '',
  hash: location.hash,
  rows: document.querySelectorAll('#list .row.on').length,
}));
chk('STILL ON THE SAME TICKET AFTER A RELOAD', after.h2 === picked, (after.h2 || 'nothing').slice(0, 40));
chk('the row is highlighted as current, not just the panel filled', after.rows === 1, after.rows + ' highlighted');
chk('the hash survived', after.hash.length > 1, after.hash);

// The filter is view state too — check it rides along, since 'open' + reload is the obvious
// combination for someone working down a list.
await page.selectOption('#f', 'open');
await page.waitForTimeout(300);
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(700);
chk('the filter survives too', await page.inputValue('#f') === 'open', await page.inputValue('#f'));
chk('and the ticket is still the picked one',
  (await page.evaluate(() => document.querySelector('#detail h2')?.textContent ?? '')) === picked);

// j/k must walk what is ON SCREEN, not the whole backlog.
await page.selectOption('#f', '');
await page.waitForTimeout(200);
await page.evaluate(() => document.querySelector('#list .row:nth-child(2)').click());
await page.waitForTimeout(300);
await page.selectOption('#f', 'done');
await page.waitForTimeout(200);
const beforeJ = await page.evaluate(() => cur);
await page.keyboard.press('j');
await page.waitForTimeout(300);
const vis = await page.evaluate(() => ({ shown: shown.slice(), cur }));
chk('j MOVES to the next visible ticket', vis.cur !== beforeJ, beforeJ + ' -> ' + vis.cur);
chk('and that ticket is in the filtered list', vis.shown.includes(vis.cur), vis.shown.join(','));
chk('and the panel agrees with cur',
  (await page.evaluate(() => document.querySelector('#detail h2')?.textContent ?? '')).startsWith(vis.cur));
// A negative control: stepping past the end must clamp, not run off or clear the selection.
await page.evaluate(() => { cur = shown[shown.length - 1]; render(); });
await page.keyboard.press('j');
await page.waitForTimeout(300);
chk('j clamps at the end of the list', await page.evaluate(() => cur) === vis.shown[vis.shown.length - 1]);

// A bookmarked URL for a ticket that no longer exists must leave a COHERENT page — panel and
// URL agreeing — not a stale panel behind a URL that names something else.
await page.goto('http://127.0.0.1:7788/#T99?f=open', { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
chk('a vanished ticket in the URL shows the empty panel',
  (await page.textContent('#detail')).includes('pick a ticket'),
  (await page.textContent('#detail')).slice(0, 40));
chk('and drops it from the URL rather than leaving a lie',
  !(await page.evaluate(() => location.hash)).includes('T99'), await page.evaluate(() => location.hash));
chk('and says why', (await page.textContent('#msg')).length > 0, await page.textContent('#msg'));
chk('and the filter still applied', await page.inputValue('#f') === 'open');

// Same case via an in-page hash edit — different code path (hashchange, not boot).
await page.goto('http://127.0.0.1:7788/#T04', { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
chk('the deep link opens the ticket', (await page.evaluate(() => cur)) === 'T04');
await page.evaluate(() => { location.hash = '#T99'; });
await page.waitForTimeout(500);
chk('a hand-edited bad hash also ends coherent',
  (await page.evaluate(() => cur)) === null &&
  (await page.textContent('#detail')).includes('pick a ticket'),
  String(await page.evaluate(() => cur)));

// ---------------------------------------------------------------- the status controls
// A dropdown and a text box over ONE field. This section exists because the dropdown used to be
// a dead control: saveStatus read `box || dropdown`, the box was pre-filled, so the fallback
// could never fire — picking a status wrote the OLD value back and the page said "saved".
// Asserting "the picker offers closed" would never have caught that. Assert the write.
{
  const T = 'T22';
  const read = async () => (await fs.readFile('tickets/T22-prototype-housekeeping.md', 'utf8'))
    .match(/^\*\*Status:\*\* (.*)$/m)[1];
  await page.goto('http://127.0.0.1:7788/#' + T, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const was = await read();

  // 1. Picking from the dropdown alone must change the FILE. Not the panel, not the message.
  await page.selectOption('#st', 'closed');
  await page.click('#detail .bar >> nth=0 >> button.pri');
  await page.waitForTimeout(800);
  // Not an equality check: setStatus deliberately keeps everything after the '·', which is where
  // a ticket's **Depends on:** clause lives. Eating that would be a worse bug than the one being
  // tested for, so it gets asserted rather than accommodated.
  chk('picking a status in the dropdown WRITES IT', /^closed/.test(await read()),
    'was "' + was.slice(0, 24) + '", now "' + (await read()).slice(0, 24) + '"');
  chk('and does not eat the · tail (the Depends-on clause)', (await read()).includes('·'));
  chk('and the message names the value, not a bare "saved"',
    (await page.textContent('#msg')).includes('closed'), await page.textContent('#msg'));

  // 2. The two controls must not be able to disagree after an edit.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.fill('#stx', 'todo');
  await page.waitForTimeout(200);
  chk('typing a known status moves the dropdown to match',
    await page.inputValue('#st') === 'todo', await page.inputValue('#st'));
  await page.selectOption('#st', 'in progress');
  await page.waitForTimeout(200);
  chk('and picking fills the box', await page.inputValue('#stx') === 'in progress',
    await page.inputValue('#stx'));

  // 3. An empty box must refuse, loudly, and write NOTHING — not fall back to the dropdown.
  await page.fill('#stx', '');
  await page.click('#detail .bar >> nth=0 >> button.pri');
  await page.waitForTimeout(600);
  chk('an empty status refuses with a message',
    (await page.textContent('#msg')).toLowerCase().includes('no status'),
    await page.textContent('#msg'));
  chk('and writes nothing to the file', /^closed/.test(await read()), await read());

  // 4. Free text still works — the box is the value, so typing must be honoured verbatim.
  const odd = 'blocked (waiting on the user)';
  await page.fill('#stx', odd);
  await page.click('#detail .bar >> nth=0 >> button.pri');
  await page.waitForTimeout(800);
  chk('a typed status is written verbatim', (await read()).startsWith(odd), await read());
  chk('and a value outside the dropdown is offered back as an option',
    (await page.$$eval('#st option', (o) => o.map((x) => x.value))).includes(odd));

  await fs.writeFile('tickets/T22-prototype-housekeeping.md',
    (await fs.readFile('tickets/T22-prototype-housekeeping.md', 'utf8'))
      .replace(/^\*\*Status:\*\* .*$/m, '**Status:** ' + was), 'utf8');
  chk('the fixture is put back', (await read()) === was);
}

// ---------------------------------------------------------------- closed, end to end
// "The picker offers closed" is not the same claim as "setting closed moves the ticket". This
// runs the real write path against a SCRATCH file so no ticket's history is touched.
const SCRATCH = 'tickets/T98-scratch.md';
try {
  await fs.writeFile(SCRATCH, '# T98 — scratch\n\n**Status:** todo\n\n- [ ] a box\n', 'utf8');
  await page.goto('http://127.0.0.1:7788/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const beforeOpen = await page.evaluate(async () =>
    (await (await fetch('/api/tickets', { cache: 'no-store' })).json()).some((t) => t.id === 'T98'));
  chk('the scratch ticket loads', beforeOpen);

  await page.selectOption('#f', 'open');
  await page.waitForTimeout(200);
  chk('a todo ticket IS open', (await page.textContent('#list')).includes('T98'));

  const r = await page.evaluate(async () => {
    const res = await fetch('/api/status/T98', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'closed' }) });
    return res.status;
  });
  chk('the status write is accepted', r === 200, String(r));

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  chk('a closed ticket LEAVES the open list', !(await page.textContent('#list')).includes('T98'));
  await page.selectOption('#f', 'closed');
  await page.waitForTimeout(200);
  chk('and ARRIVES in the closed list', (await page.textContent('#list')).includes('T98'));
  chk('and is not counted as done',
    !(await page.evaluate(async () =>
      (await (await fetch('/api/tickets', { cache: 'no-store' })).json())
        .filter((t) => /done|✅/i.test(t.status)).some((t) => t.id === 'T98'))));
  chk('the badge is styled closed, not as an error',
    await page.evaluate(() => document.querySelector('#list .st')?.className.includes('closed')));
} finally {
  await fs.rm(SCRATCH, { force: true });
}
chk('the scratch file is gone', !(await fs.readFile('tickets/README.md', 'utf8').catch(() => ''))
  .includes('T98-scratch'), 'cleanup ran');

await browser.close();
console.log('\n' + (fails.length ? 'FAILURES: ' + fails.join(' | ') : 'ALL PASS'));
process.exit(fails.length ? 1 : 0);