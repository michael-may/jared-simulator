// T13 — MS-DOS trading view smoke test. Run: node smoke-t13.mjs
// Requires `npx ng serve --port 4321` in prototype/.
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';

let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const b = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
// The warehouse section drags in renderer noise that has nothing to do with the terminal
// view. Listed by name rather than suppressed wholesale: a NEW warning still fails, and
// the list is a record of what is already known bad.
const KNOWN_NOISE = [
  'PCFSoftShadowMap has been removed',
  'GPU stall due to ReadPixels',
  'cot glb failed to load',
];
p.on('console', (m) => {
  if (m.type() !== 'error' && m.type() !== 'warning') return;
  const text = m.text();
  if (KNOWN_NOISE.some((n) => text.includes(n))) return;
  errs.push(`${m.type()}: ${text}`);
});
p.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));

await p.goto('http://localhost:4321/?dos=1');
await p.waitForTimeout(2500);

// the view is only reachable in the trading phase
await p.evaluate(() => {
  const e = window['__engine'];
  // Deliberately NO claimSeed here: the mail section below claims the seed through
  // the terminal UI, so the test walks the real onboarding path instead of skipping it.
  e.dispatch({ type: 'newGame', slot: 0 });
});
await p.waitForTimeout(1200);

const hitCount = (prefix) => p.locator(`[data-hit^="${prefix}"]`).count();

/** The whole UI is one text blob in the host element — read it as a character grid. */
const grid = async () =>
  (await p.evaluate(() => document.querySelector('app-trading-dos').textContent)).split('\n');

let g = await grid();

// ---- structure: it really is an 80x25 character grid ----
check('grid is 25 rows', g.length === 25, `got ${g.length}`);
check(
  'rows are 80 columns',
  g.every((r) => r.length === 80),
  `widths ${[...new Set(g.map((r) => r.length))]}`,
);
check('title bar present', g[0].includes('JARED SIM'));

// ---- boot gate: the terminal has ONE app until the seed is offered ----
// Finance and the desk are hidden rather than greyed: the menu bar doubles as the mouse
// hit-region source, so an undrawn tab removes the affordance and the click target at once.
check('starts on the mail client', g[1].includes('INBOX'), g[1]);
check('help is the leftmost menu item', /^\s*JARED SIM 2\.1 F1 HELP/.test(g[0]), g[0]);
check('menu bar marks MAIL active', /F2 MAIL/.test(g[0]), g[0]);
check('finance tab is hidden before the seed', !g[0].includes('FINANCE'), g[0]);
check('desk tab is hidden before the seed', !g[0].includes('DESK'), g[0]);
// Two, not one: help is deliberately ungated, so it keeps a region while both
// locked apps are absent. That is the point of F1 -- it answers "why no FINANCE".
check(
  'locked tabs register no click region either',
  (await hitCount('app-')) === 2,
  `regions=${await hitCount('app-')}`,
);
await p.keyboard.press('F3');
await p.waitForTimeout(400);
check('a blocked F3 says why instead of going silent', /NOT YET/.test((await grid())[24]), (await grid())[24]);
check('blocked F3 did not switch app', (await grid())[1].includes('INBOX'), (await grid())[1]);

// ---- the arc is sequenced, not dumped: Larry first, Ray on reading him ----
await p.keyboard.press('F2');
await p.waitForTimeout(400);
check('F2 opens the mail client', (await grid())[1].includes('INBOX'), (await grid())[1]);
check('menu bar marks MAIL active', (await grid())[0].includes('F2 MAIL'));
check(
  'unread count on the MAIL menu item',
  /F2 MAIL \(\d+\)/.test((await grid())[0]),
  (await grid())[0],
);
const firstSubject = await p.evaluate(() => window['__engine'].state.emails[0].subject);
check('the landlord letter is the only mail', (await grid()).some((r) => r.includes(firstSubject)), firstSubject);
check(
  'the seed offer has not arrived yet',
  await p.evaluate(() => window['__engine'].engine.seedDelivered === false),
);

await p.keyboard.press('Enter');
await p.waitForTimeout(400);
const landlord = await grid();
check('Enter opens the message', landlord.some((r) => r.includes('FROM:')), landlord[2]);
check('the landlord letter carries no claim link', !landlord.some((r) => r.includes('Claim your')), '');
check('raw action token never shown', !landlord.some((r) => r.includes('[[')), '');

// CLOSING Larry is the hinge: the emailClosed trigger queues Ray's offer, which lands 2 s
// later on the wall clock.
await p.keyboard.press('Escape');
await p.waitForTimeout(300);
check(
  'closing alone does not deliver the seed offer yet',
  await p.evaluate(() => window['__engine'].engine.seedDelivered === false),
);
await p.waitForTimeout(2400);
check(
  'closing the landlord letter delivered the seed offer',
  await p.evaluate(() => window['__engine'].engine.seedDelivered === true),
);
// The offer being IN THE INBOX is not enough to open the terminal: the tabs wait for the
// claim, not for the letter. Positive control in the next section proves they do appear.
const offered = (await grid())[0];
check('finance tab is still hidden before the claim', !offered.includes('FINANCE'), offered);
check('desk tab is still hidden before the claim', !offered.includes('DESK'), offered);
check('F2 MAIL is still the only app on the menu bar', /F2 MAIL/.test(offered), offered);

await p.keyboard.press('ArrowUp');
await p.waitForTimeout(300);
await p.keyboard.press('Enter');
await p.waitForTimeout(400);
const reader = await grid();
check('the uncle letter opens', reader.some((r) => r.includes('Uncle Ray')), reader[1]);
check(
  'link action rendered with its label',
  reader.some((r) => r.includes('Claim your')),
  reader[19],
);
const cashBefore = await p.evaluate(() => window['__engine'].state.accounts.brokerage);
// A spent link-action must stop looking pressable. term.ts palette: C.yellow === 14,
// C.dgrey === 8. Before the claim the control is yellow (selected = inverse video).
const linkStyle = () =>
  p.evaluate(() => {
    const el = document.querySelector('app-trading-dos');
    for (const sp of el.querySelectorAll('span')) {
      const t = sp.textContent || '';
      if (t.includes('Claim your')) return { cls: sp.className || '', text: t };
    }
    return null;
  });
const liveStyle = await linkStyle();
check(
  'live link-action is yellow',
  /f14|b14/.test(liveStyle?.cls ?? ''),
  JSON.stringify(liveStyle),
);

await p.keyboard.press('Enter');
await p.waitForTimeout(600);
const cashAfter = await p.evaluate(() => window['__engine'].state.accounts.brokerage);
check('ENTER activates the link action', cashAfter > cashBefore, `${cashBefore} -> ${cashAfter}`);
check('status line reports the result', (await grid())[24].startsWith('>'), (await grid())[24]);

// Claiming is what unlocks the terminal. This is the positive control for the two
// "still hidden before the claim" checks above: same screen, same tab bar, one changed.
check(
  'the seed is now claimed',
  await p.evaluate(() => window['__engine'].engine.seedClaimed === true),
);
const claimed = (await grid())[0];
check('finance tab appears once the seed is claimed', claimed.includes('FINANCE'), claimed);
check('desk tab appears once the seed is claimed', claimed.includes('DESK'), claimed);
check(
  'mail is still the leftmost menu item',
  claimed.indexOf('MAIL') < claimed.indexOf('FINANCE') &&
    claimed.indexOf('FINANCE') < claimed.indexOf('DESK'),
  claimed,
);

// Claiming takes the player out of the letter and onto the screen the money just landed
// on, with the onboarding note over it. That navigation is the beat the note exists for,
// so it gets asserted here rather than assumed — and it is why the letter checks below
// have to go back to mail first.
const afterClaim = await grid();
check(
  'the claim moves the player to FINANCE',
  afterClaim[1].includes('FINANCE — ACCOUNTS'),
  afterClaim[1],
);
check(
  'the onboarding note is up over the finance screen',
  afterClaim.some((r) => r.includes('YOUR MONEY')),
  afterClaim[5],
);

// ...and now that it is spent, it greys out instead of staying live yellow. The letter
// is still open in the model, so F2 has to return to the *reader*, not dump the player
// in the inbox — otherwise these two checks would run against the wrong screen and pass
// or fail for a reason that has nothing to do with the link.
await p.keyboard.press('F2');
await p.waitForTimeout(400);
const backInMail = await grid();
check('F2 returns to the letter that is still open', backInMail[22].includes('READING'), backInMail[22]);
check('the note is retired once the player leaves finance', !backInMail.some((r) => r.includes('YOUR MONEY')));
const spentStyle = await linkStyle();
check(
  'spent link-action turns grey',
  spentStyle !== null && /\bf8\b/.test(spentStyle.cls) && !/f14|b14/.test(spentStyle.cls),
  JSON.stringify(spentStyle),
);
check(
  'spent link-action is marked inert',
  /\[ Claim your/.test(spentStyle?.text ?? ''),
  JSON.stringify(spentStyle),
);
// The grey state must correspond to a real refusal, not just a colour change.
const cashSpent = await p.evaluate(() => window['__engine'].state.accounts.brokerage);
await p.keyboard.press('Enter');
await p.waitForTimeout(500);
const cashAfterSpent = await p.evaluate(() => window['__engine'].state.accounts.brokerage);
check(
  'pressing the spent link grants nothing',
  cashAfterSpent === cashSpent,
  `${cashSpent} -> ${cashAfterSpent}`,
);

await p.keyboard.press('Escape');
await p.waitForTimeout(400);
check('Escape returns to the inbox', (await grid())[1].includes('INBOX'));

// ---- TAB cycles the inbox; the arrows clamp at the ends ----
// The selection is read off the status bar (`N/M  subject`), so these assert what the
// player can see rather than an internal index.
const which = async () => (await grid())[22].match(/(\d)\/(\d)/)?.[0];
check('two letters to cycle between', (await which()) === '1/2', String(await which()));
await p.keyboard.press('Tab');
await p.waitForTimeout(300);
check('TAB steps to the next letter', (await which()) === '2/2', String(await which()));
await p.keyboard.press('Tab');
await p.waitForTimeout(300);
check('TAB wraps past the last letter', (await which()) === '1/2', String(await which()));
await p.keyboard.press('Shift+Tab');
await p.waitForTimeout(300);
check('SHIFT+TAB wraps backwards', (await which()) === '2/2', String(await which()));
// The arrows must NOT wrap — that is the only difference between them and TAB, so it is
// the half of this that would silently disappear if the two were ever merged.
await p.keyboard.press('ArrowUp');
await p.keyboard.press('ArrowUp');
await p.waitForTimeout(300);
check('the arrows clamp instead of wrapping', (await which()) === '1/2', String(await which()));

// ---- the desk: reachable only now that the seed has been claimed ----
await p.keyboard.press('F4');
await p.waitForTimeout(500);
g = await grid();
check('F4 opens the desk', /─ DESK ─/.test(g[1]), g[1]);
check(
  'three panel headers',
  /─ DESK ─/.test(g[1]) && g[1].includes('CHART') && g[1].includes('POSITIONS'),
);
// The catalog is no longer a panel under the desk (T18): it is a picker opened from the
// slot you want to fill. Asserting its absence here is what keeps a second, slot-blind
// path to `listAsset` from creeping back.
check('the catalog is not parked under the desk', !g[1].includes('MARKET'), g[1]);
check('key legend present', g[23].includes('ENTER LIST'), g[23]);
check('status line present', g[24].startsWith('>'));

// ---- palette + layout constraints actually applied ----
const css = await p.evaluate(() => {
  const el = document.querySelector('app-trading-dos');
  const cs = getComputedStyle(el);
  const yellow = el.querySelector('span.f14');
  return {
    whiteSpace: cs.whiteSpace,
    fontFamily: cs.fontFamily,
    yellow: yellow ? getComputedStyle(yellow).color : null,
  };
});
check('white-space: pre (newlines preserved)', css.whiteSpace === 'pre', css.whiteSpace);
check('monospace font', /Mono|Consolas|monospace/i.test(css.fontFamily), css.fontFamily);
check('CGA yellow applied to price cells', css.yellow === 'rgb(252, 252, 84)', css.yellow);

// ---- modern chrome is hidden so the DOS screen owns the viewport ----
check('modern top bar hidden in DOS mode', (await p.locator('.topbar').count()) === 0);

// ---- content reflects engine state ----
g = await grid();
// The catalog used to be a panel here. It is in the picker now (T18), so what the desk
// shows is what you own -- and on a fresh run that is one empty row, not five tickers.
// `JRC` is the negative control: it is in the catalog and must not be on this screen.
check(
  'the desk shows your slots, not the catalog',
  g.some((r) => r.includes('1 PRESS ENTER')) && !g.some((r) => r.includes('JRC')),
  g.find((r) => r.includes('1 PRESS ENTER')) ?? g[4],
);
// Slots are earned on savings now, so the desk is never slot-less onboarding and never
// offers one for sale. What it does show is the rung the player is working toward.
check(
  'the desk opens with a slot',
  (await p.evaluate(() => window['__engine'].state.slots.length)) === 1,
  JSON.stringify(await p.evaluate(() => window['__engine'].state.slots)),
);
check(
  'the next rung is a readout, not a price',
  g.some((r) => /SLOT 2 AT \$/.test(r)) && !g.some((r) => r.includes('BUY SLOT')),
  g.find((r) => r.includes('SLOT')) ?? g[9],
);
check(
  'the readout says how far to go',
  g.some((r) => /TO GO/.test(r)),
  g.find((r) => r.includes('TO GO')),
);


// ---- finance ----
await p.keyboard.press('F3');
await p.waitForTimeout(500);
const fin = await grid();
check(
  'F3 opens finance',
  fin.some((r) => r.includes('ACCOUNTS')),
  fin[1],
);
check(
  'accounts listed',
  fin.some((r) => r.includes('BROKERAGE')) && fin.some((r) => r.includes('EQUITY')),
);
const bill = await p.evaluate(() => window['__engine'].state.billAmount);
check(
  'next bill shown',
  fin.some((r) => r.includes(`$${bill.toFixed(2)}`)),
  String(bill),
);
check(
  'ledger rows shown',
  // 'Desk slot' used to be an expected row: slots are earned on savings now, so the
  // grant is the only row onboarding writes.
  fin.some((r) => r.includes('Seed money')),
  fin.join(' / '),
);
// This assertion used to read `fin[23].includes('TRANSFERS NOT')` — finance used to say
// out loud that transfers were not built. They are, so the claim is gone and what is
// checked instead is that the screen advertises the controls it now has, and that the
// amount readout responds to the key it advertises. Readout only: sending money here
// would move the savings ladder under the slot assertions below.
check('finance no longer claims transfers are missing', !/NOT IN TERMINAL VIEW/.test(fin[23]), fin[23]);
check(
  'finance advertises the transfer controls',
  fin.some((r) => r.includes('TRANSFERS')) && /UP\/DN ROUTE/.test(fin[23]),
  fin[23],
);
const readAmount = async () => {
  const row = (await grid()).find((r) => r.includes('AMOUNT $'));
  return row?.match(/AMOUNT \$([\d,\.]+)/)?.[1];
};
const amount0 = await readAmount();
await p.keyboard.press('.');
await p.waitForTimeout(300);
const amount1 = await readAmount();
check('the amount readout steps with the advertised key', amount0 !== amount1, `${amount0} -> ${amount1}`);
await p.keyboard.press(',');
await p.waitForTimeout(300);
check('and steps back down', (await readAmount()) === amount0, amount0);
check(
  'savings is offered as a destination, never a source',
  (await grid()).some((r) => r.includes('→ SAVINGS')) &&
    !(await grid()).some((r) => /SAVINGS →/.test(r)),
);

await p.keyboard.press('Escape');
await p.waitForTimeout(400);
check('Escape in finance returns to the desk', /─ DESK ─/.test((await grid())[1]));

// ---- keyboard drives real commands (no new write path) ----
// N bought a slot once; slots are earned on savings now, so the key is gone and the
// next rung is a readout. Both halves are checked: the key does nothing, the ladder
// says where it is.
const slotsBeforeN = await p.evaluate(() => window['__engine'].state.slots.length);
await p.keyboard.press('n');
await p.waitForTimeout(400);
g = await grid();
check(
  'N no longer buys a slot',
  (await p.evaluate(() => window['__engine'].state.slots.length)) === slotsBeforeN,
  `${slotsBeforeN} -> ${await p.evaluate(() => window['__engine'].state.slots.length)}`,
);
check(
  'the desk shows the next savings rung',
  g.some((r) => /SLOT \d+ AT \$/.test(r)),
  g.find((r) => r.includes('SLOT')),
);

// ---- the picker: the slot travels with the listing (T18) ----
// The desk has one slot on a fresh run and it is empty, so ENTER opens straight onto it.
// The picker is the only way left to choose an asset, so this block also proves the old
// one is gone. That proof is at the END of the block, on a LISTED row: `l` pressed against
// an empty row is silent whether or not anything is bound, so it pins nothing.
const slotsBefore = await p.evaluate(() => window['__engine'].state.slots.length);

g = await grid();
// The whole label, not just its tail: a right-aligned hint painted over the last glyph
// (`1 -- EMPTPRESS ENTER`) still contains "PRESS ENTER".
check('the empty slot says how to fill it', g.some((r) => r.includes('1 PRESS ENTER')));
await p.keyboard.press('Enter');
await p.waitForTimeout(400);
g = await grid();
check('ENTER opens the picker', g.some((r) => r.includes(' LIST INTO SLOT 1 ')), g[8]);
check('the picker names its own keys', g[23].includes('ESC CANCEL'), g[23]);
// Positive control for "the desk is not the catalog": the symbols the desk refused to
// show are the ones the picker lists.
check(
  'the picker lists the catalog',
  g.some((r) => r.includes('JRC')) && g.some((r) => r.includes('MEME')),
  g.slice(9, 16),
);
// Arrow down past the first catalog row, so the listing proves the picker's cursor was
// read rather than a default.
const firstSym = await p.evaluate(() => window['__engine'].state.assets[0].symbol);
await p.keyboard.press('ArrowDown');
await p.waitForTimeout(300);
await p.keyboard.press('Enter');
await p.waitForTimeout(400);
const listed = await p.evaluate(() => window['__engine'].state.slots);
check(
  'ENTER listed the picker cursor into slot 1',
  listed[0] !== null && listed[0] !== firstSym && listed.length === slotsBefore,
  JSON.stringify(listed),
);
g = await grid();
check('the picker shut behind the listing', !g.some((r) => r.includes(' LIST INTO SLOT ')));
check(
  'the listed asset became the desk selection',
  g.some((r) => r.startsWith('│') && r.slice(3, 7).trim() === listed[0]),
  g[5],
);

// `l` against a LISTED row. Bound, it would answer with the engine's "already listed"
// refusal; unbound, the desk's default branch says nothing at all -- so the status line is
// the observable, not the slot list (which cannot change either way).
const msgBeforeL = (await grid())[24];
await p.keyboard.press('l');
await p.waitForTimeout(300);
check('L is no longer bound', (await grid())[24] === msgBeforeL, `${msgBeforeL} -> ${(await grid())[24]}`);

// A taken row refuses, in the picker's own words -- and Escape cancels without leaving
// the terminal, which is the other half of "a modal answers only its own keys".
await p.keyboard.press('Enter');
await p.waitForTimeout(400);
g = await grid();
check(
  'ENTER on a listed slot refuses',
  g[24].includes('LISTINGS ARE PERMANENT') && !g.some((r) => r.includes(' LIST INTO SLOT ')),
  g[24],
);
// Cancelling needs an EMPTY row to cancel out of, and a fresh run has none once slot 1
// is filled -- bank the next rung so there is a second slot to open the picker on.
await p.evaluate(() => {
  window['__engine'].dispatch({ type: 'debugAddFunds', account: 'brokerage', amount: 3000 });
  window['__engine'].dispatch({ type: 'cashOut', from: 'brokerage', amount: 3000 });
});
await p.waitForTimeout(400);
check(
  'banking the rung earned a second slot',
  (await p.evaluate(() => window['__engine'].state.slots.length)) === slotsBefore + 1,
);
await p.keyboard.press('ArrowDown'); // -> the empty slot
await p.waitForTimeout(200);
await p.keyboard.press('Enter');
await p.waitForTimeout(300);
g = await grid();
check('the picker names the slot it is filling', g.some((r) => r.includes(' LIST INTO SLOT 2 ')), g[8]);
await p.keyboard.press('Escape');
await p.waitForTimeout(300);
g = await grid();
check('ESC cancels the picker, not the terminal', g[24].includes('SLOT LEFT EMPTY'), g[24]);
check('still on the desk after cancelling', /─ DESK ─/.test(g[1]), g[1]);
await p.keyboard.press('ArrowUp'); // back onto the listed row -- B/S/W act on the cursor
await p.waitForTimeout(200);

await p.keyboard.press('.'); // qty up
await p.keyboard.press('b'); // buy
await p.waitForTimeout(400);
const positions = await p.evaluate(() => window['__engine'].state.positions);
check('B opened a position', positions.length === 1, JSON.stringify(positions));

// ---- the top-bar clock shows GAME time and runs at ~60x ----
// Regression: the bar formatted raw `elapsedMs` as if it were game time, so it ran 60x too
// slow and read as FROZEN the moment the desk went live (the desk is what starts the clock,
// once a slot is listed and a position is open). It must track `engine.inGameNow()`. The
// delta check is over a known window so a minute-boundary tick between the two reads can't
// make it flaky; the sync check is the stronger one (a frozen bar drifts away from the game).
const topClockMin = async () => {
  const m = /DAY (\d+)\s+(\d{2}):(\d{2})/.exec((await grid())[0]);
  return m ? +m[2] * 60 + +m[3] : null;
};
const gameClockMin = () =>
  p.evaluate(() => {
    const d = window['__engine'].engine.inGameNow();
    return d.getHours() * 60 + d.getMinutes();
  });
const clkA = await topClockMin();
const gnA = await gameClockMin();
check(
  'top bar shows the engine game clock, not real-ms',
  clkA !== null && Math.abs(clkA - gnA) <= 1,
  `bar ${clkA} vs game ${gnA}`,
);
await p.waitForTimeout(2000);
const clkB = await topClockMin();
check(
  'top bar clock runs at ~60x (≈2 min in 2 s)',
  clkA !== null && clkB !== null && clkB - clkA >= 1 && clkB - clkA <= 4,
  `${clkA} -> ${clkB}`,
);

g = await grid();
check(
  'position shown in right panel',
  g.some((r) => r.includes('AVG')),
);
check(
  'chart drew an area (block chars)',
  g.some((r) => /[█░]/.test(r)),
);
check(
  'P&L rendered',
  g.some((r) => /[+-]\$?\d+\.\d\d/.test(r)),
);

// watch toggle — the desk row is the selection the `W` tag reports on
await p.keyboard.press('w');
await p.waitForTimeout(400);
const watched = await p.evaluate(() => window['__engine'].state.watchlist);
check('W added to watchlist', watched.length === 1, JSON.stringify(watched));
g = await grid();
// Rows carry the panel border, so match inside the left panel rather than on trim().
const leftCol = (row) => row.slice(1, 21);
// The WATCH panel is gone -- it repeated symbols the market already listed, so the
// row's `W` tag is now the only visible feedback for the key.
//
// Read the tag by COLUMN, not by substring. The first cut of this assertion asked
// whether any left-panel line contained both the symbol and a "W", and it passed with
// the tag suppressed -- because the status line "> JRC ADDED TO WATCHLIST." contains
// both. A toast is not a panel. Panel rows start with the border char, the symbol sits
// at column 3, and the tag field is columns 7-9.
const panelRow = (row) => row.startsWith('│');
const symAt = (row) => row.slice(3, 7).trim();
const tagAt = (row) => row.slice(7, 10);
check(
  'the symbol is still listed in a panel row (positive control)',
  g.some((r) => panelRow(r) && symAt(r) === watched[0]),
  g.find((r) => panelRow(r) && symAt(r) === watched[0]),
);
check(
  'its row carries the W tag in the tag column',
  g.some((r) => panelRow(r) && symAt(r) === watched[0] && tagAt(r).includes('W')),
  g.find((r) => panelRow(r) && symAt(r) === watched[0]),
);

// ---- the chart must actually move ----
// Regression: `Term.area` indexed `values[i]` once the series outgrew the box, so it drew
// the OLDEST samples forever. Prices moved in the MARKET panel while the chart stayed
// byte-identical. It also normalised over the whole buffer while drawing only the tail,
// squashing recent action into a flat sliver.
const chartRows = () =>
  p.evaluate(() => {
    const lines = (document.querySelector('app-trading-dos').innerText || '').split('\n');
    return lines.filter((l) => /[█▁▂▃▄▅▆▇░]/.test(l) && l.includes('│') && l.length > 60);
  });

const readout = () =>
  p.evaluate(() => {
    const lines = (document.querySelector('app-trading-dos').innerText || '').split('\n');
    const l = lines.find((x) => /LO \d/.test(x) && /HI \d/.test(x));
    if (!l) return null;
    const lo = parseFloat(/LO (\d+\.?\d*)/.exec(l)[1]);
    const hi = parseFloat(/HI (\d+\.?\d*)/.exec(l)[1]);
    return { lo, hi };
  });

const priceNow = () =>
  p.evaluate(() => {
    const s = window['__engine'].state;
    const sym = s.slots.find(Boolean);
    return sym ? s.assets.find((a) => a.symbol === sym).price : null;
  });

const c0 = await chartRows();
const p0 = await priceNow();
const r0 = await readout();
// Market ticks every 2s of real time; wait long enough for several.
await p.waitForTimeout(9000);
const c1 = await chartRows();
const p1 = await priceNow();
const r1 = await readout();

check(
  'market prices moved during the wait',
  p0 !== null && p1 !== null && p0 !== p1,
  `${p0} -> ${p1}`,
);
check(
  'chart picture changes over time',
  JSON.stringify(c0) !== JSON.stringify(c1),
  JSON.stringify(c0),
);
check(
  'chart uses the vertical range',
  c1.some((l) => /█/.test(l)),
  JSON.stringify(c1),
);
// LO/HI *may* legitimately stay put when new samples fall inside an existing range, so
// diffing two idle frames is flaky. Drive the price instead: the readout must pick up a
// sample the picture is showing, which is what "window-based, not whole-buffer" means.
const spiked = await p.evaluate(() => {
  const s = window['__engine'].state;
  const sym = s.slots.find(Boolean);
  const a = s.assets.find((x) => x.symbol === sym);
  if (!a) return null;
  a.price = 999;
  return sym;
});
await p.waitForTimeout(900);
const rSpike = await readout();
check(
  'LO/HI readout tracks the drawn window',
  spiked !== null && rSpike !== null && rSpike.hi >= 999,
  `spiked ${spiked} -> ${JSON.stringify(rSpike)}`,
);

// ---- chart colour is per data point, not one colour for the whole picture ----
// The line used to take a single colour from the aggregate window change, so the entire
// chart flipped green<->red as that number crossed zero. Each block should now carry its
// own tick's direction; the summary belongs in the CHG% readout.
// '█' blocks appear only in the chart, so ledger/P&L text can't pollute the count.
const blockColours = await p.evaluate(() => {
  const el = document.querySelector('app-trading-dos');
  const seen = new Set();
  el.querySelectorAll('span').forEach((sp) => {
    const cls = sp.className || '';
    if (!/f\d/.test(cls)) return;
    const blocks = (sp.textContent || '').match(/█/g);
    if (!blocks) return;
    const m = /\bf(\d+)\b/.exec(cls);
    if (m) seen.add(m[1]);
  });
  return [...seen];
});
check(
  'chart colours each data point separately',
  blockColours.length >= 2,
  `colours seen: ${JSON.stringify(blockColours)}`,
);

// Palette indices come from term.ts: C.lgreen === 10, C.lred === 12.
// ALIGNMENT — the property the colour tests above cannot see. The chart draws the newest
// `BW-2` samples but the buffer holds up to 241, so a per-column *array* of colours
// (indexed by column) silently pairs the oldest samples' directions with the newest
// samples' heights. Checking the RIGHTMOST block (grid column 53) is where that is
// unmissable: it is the newest sample, so it must match the newest tick.
const ALIGN = `// ALIGNMENT, which is the property the colour tests above cannot see. The chart draws the
// newest \`BW-2\` samples but the buffer holds up to 241, so a per-column *array* of colours
// (indexed by column) silently pairs the oldest samples' directions with the newest
// samples' heights. The rightmost block (grid column 53) is the newest sample, so checking
// it against a forced move is where misalignment is unmissable.`;

// Price and rendered block are read in ONE evaluate on purpose. Read them separately and a
// market tick landing in between makes the newest sample something other than the value we
// just forced — which failed this assertion intermittently until it was merged.
const newestBlockAndPrice = () =>
  p.evaluate(() => {
    const host = document.querySelector('app-trading-dos');
    const hr = host.getBoundingClientRect();
    // Calibrate the cell from a one-character span. Dividing the host width by 80 is WRONG:
    // the cell is the font's advance width, not contentWidth/80, and the host has padding —
    // an earlier version landed a couple of columns off and silently found nothing, which is
    // worse than failing loudly.
    const one = [...host.querySelectorAll('span')].find(
      (sp) => (sp.textContent || '').length === 1,
    );
    const st = window['__engine'].state;
    const sym = st.slots.find(Boolean);
    let blk = null;
    if (one) {
      const cw = one.getBoundingClientRect().width;
      const pad = parseFloat(getComputedStyle(host).paddingLeft) || 0;
      host.querySelectorAll('span').forEach((sp) => {
        const t = sp.textContent || '';
        const k = t.indexOf('\u2588'); // toHTML merges same-style runs, so a span may hold several cells
        if (k < 0) return;
        const m = /\bf(\d+)\b/.exec(sp.className || '');
        if (!m) return;
        const col = Math.round((sp.getBoundingClientRect().left - hr.left - pad) / cw) + k;
        if (blk === null || col > blk.col) blk = { col, fg: +m[1] };
      });
    }
    return { blk, price: sym ? st.assets.find((a) => a.symbol === sym).price : null };
  });

// `syncCloses` pushes a sample on ANY price change, so the direction can be forced outright
// instead of waited for. A 2x move dwarfs a 5%-volatility tick. If a tick lands anyway, the
// price won't match what we set and the attempt is retried rather than guessed at.
const forceDir = async (factor) => {
  for (let i = 0; i < 8; i++) {
    const target = await p.evaluate((f) => {
      const s = window['__engine'].state;
      const sym = s.slots.find(Boolean);
      const a = s.assets.find((x) => x.symbol === sym);
      a.price = Math.max(0.01, a.price * f);
      return a.price;
    }, factor);
    await p.waitForTimeout(150); // one rAF frame is enough; no tick required
    const r = await newestBlockAndPrice();
    if (r.blk && r.price === target) return r.blk;
  }
  return null;
};
const downBlk = await forceDir(0.5);
const upBlk = await forceDir(2.0);
check(
  'a forced drop paints the newest block red',
  downBlk !== null && downBlk.col === 53 && downBlk.fg === 12,
  JSON.stringify(downBlk),
);
check(
  'a forced rise paints the newest block green',
  upBlk !== null && upBlk.col === 53 && upBlk.fg === 10,
  JSON.stringify(upBlk),
);

const countBlocks = (idx) =>
  p.evaluate((i) => {
    const el = document.querySelector('app-trading-dos');
    let n = 0;
    el.querySelectorAll('span').forEach((sp) => {
      if (!new RegExp(`\\bf${i}\\b`).test(sp.className || '')) return;
      n += (sp.textContent || '').match(/█/g)?.length ?? 0;
    });
    return n;
  }, idx);

// Deterministic half of the above, and the one that actually pins the behaviour down:
// drive a SUSTAINED decline and demand that green blocks still appear. A whole-chart colour
// taken from the aggregate change would paint this window entirely red — the presence of
// green inside a net-down window is only possible if each block carries its own tick.
const installDrift = (factor) =>
  p.evaluate((f) => {
    const s = window['__engine'].state;
    const sym = s.slots.find(Boolean);
    window.__drift = setInterval(() => {
      const a = s.assets.find((x) => x.symbol === sym);
      if (a) a.price = Math.max(0.01, a.price * f);
    }, 250);
  }, factor);
const clearDrift = () => p.evaluate(() => clearInterval(window.__drift));
const sym = await p.evaluate(() => window['__engine'].state.slots.find(Boolean));

await installDrift(0.985); // sustained fall
await p.waitForTimeout(6000);
const greenDuringFall = await countBlocks(10);
await clearDrift();

await installDrift(1.015); // sustained rise
await p.waitForTimeout(6000);
const redDuringRise = await countBlocks(12);
await clearDrift();

check(
  `a net-DOWN window still shows green ticks (${sym})`,
  greenDuringFall > 0,
  `green blocks during fall: ${greenDuringFall}`,
);
check(
  `a net-UP window still shows red ticks (${sym})`,
  redDuringRise > 0,
  `red blocks during rise: ${redDuringRise}`,
);

// ---- mouse: the terminal is usable without a keyboard ----
// A player who does reach for a mouse should not be stuck. Regions are declared by
// term.hit() and stamped onto the emitted spans, so this asserts the plumbing end to
// end: a click on a span reaches the engine.

// Four regions for three apps: help is always drawn, so it is always clickable.
check('every open menu bar tab is clickable', (await hitCount('app-')) === 4, `regions=${await hitCount('app-')}`);
check(
  'regions show the pointer cursor',
  await p.evaluate(() => {
    const el = document.querySelector('[data-hit]');
    return !!el && getComputedStyle(el).cursor === 'pointer';
  }),
);
await p.evaluate(() => {
  const el = document.querySelector('[data-hit="app-desk"]');
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
{
  const box = await p.evaluate(() => {
    const el = document.querySelector('[data-hit="app-mail"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await p.mouse.click(box.x, box.y);
  await p.waitForTimeout(500);
  check(
    'clicking a menu bar tab switches app',
    (await p.evaluate(() => document.querySelector('app-trading-dos').innerText)).includes('INBOX'),
  );
  await p.keyboard.press('F4');
  await p.waitForTimeout(400);
}

// A human-paced press, not a same-frame synthetic one. The screens rewrite innerHTML
// every frame, so a 100-200 ms press spans a redraw: the pressed span is gone by release
// and the browser retargets or drops the click. Actions therefore fire on pointerup,
// resolved through elementFromPoint against the pointerdown region. A fast-click-only
// suite cannot see this bug — verified: the hold below failed before the fix.
{
  const box = await p.evaluate(() => {
    const el = document.querySelector('[data-hit="app-finance"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await p.mouse.move(box.x, box.y);
  await p.mouse.down();
  await p.waitForTimeout(200); // ~12 frames of redraw inside the press
  await p.mouse.up();
  await p.waitForTimeout(500);
  check(
    'a human-paced click (held through a redraw) still switches app',
    (await grid())[1].includes('FINANCE'),
    (await grid())[1],
  );
  await p.keyboard.press('F4');
  await p.waitForTimeout(400);
}

// A spent link-action must not merely look spent — it has to stop being clickable.
check(
  'spent link-action has no hit region',
  (await hitCount('link-')) === 0,
  `regions: ${await hitCount('link-')}`,
);

// ---- debug panel: double backquote ----
// The 🛠 button lives in the modern top bar, which this view hides. Without a keyboard
// shortcut the tuning tools would be unreachable in the default presentation.
await p.keyboard.press('`');
await p.waitForTimeout(150);
check('single backquote does not open debug', (await p.locator('.debug-panel').count()) === 0);
await p.keyboard.press('`');
await p.waitForTimeout(400);
check('double backquote opens debug', (await p.locator('.debug-panel').count()) === 1);
await p.keyboard.press('`');
await p.waitForTimeout(150);
await p.keyboard.press('`');
await p.waitForTimeout(400);
check('double backquote closes debug', (await p.locator('.debug-panel').count()) === 0);

// ---- warehouse HUD: the same machine, over the 3D view ----
// The HUD is a character grid drawn on top of the live scene, so the things worth
// asserting are the ones that would silently regress: that the cells are actually
// transparent to clicks, that the panels are opaque enough to read, and that state
// still reaches it.
await p.evaluate(() => {
  const e = window['__engine'];
  e.dispatch({ type: 'debugUnlockWarehouse' });
  e.dispatch({ type: 'goToWarehouse' });
});
await p.waitForTimeout(2500);
check('warehouse mounts in DOS mode', (await p.locator('.warehouse.dos-hud').count()) === 1);
check('HUD is a character grid', (await p.locator('.dos-hud-grid').count()) === 1);
check('the DOM HUD is gone (not duplicated)', (await p.locator('.warehouse .hud').count()) === 0);
check(
  'grid cells let clicks through to the scene',
  await p.evaluate(() => {
    const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return !el?.closest('.dos-hud-grid');
  }),
);
const hudText = await p.evaluate(() => document.querySelector('.dos-hud-grid').innerText);
check('HUD shows the accounts', /BUSINESS/.test(hudText) && /BROKERAGE/.test(hudText));
// Asserted against the renderer's own answer rather than a hardcoded room name: a
// run starts in the Office now (the entry point is derived from the trading desk), and
// a suite that pins a name passes or fails on wherever the spawn happens to be.
const hudRoom = await p.evaluate(() => window.__warehouse.room);
check('HUD shows the room you are in', hudText.toUpperCase().includes(hudRoom.toUpperCase()),
  `renderer says "${hudRoom}", HUD says ${JSON.stringify(hudText.slice(0, 60))}`);
check('HUD shows the key legend', /WASD MOVE/.test(hudText));
check(
  'panels are opaque (text is readable over a lit room)',
  await p.evaluate(() => {
    const span = document.querySelector('.dos-hud-grid .f8.b0, .dos-hud-grid .b0');
    return !!span && getComputedStyle(span).backgroundColor === 'rgb(0, 0, 0)';
  }),
);
// The overlay used to be one screen-sized buffer of mostly-unpainted cells. Panels are
// shrink-wrapped now, so what matters is that nothing paints the room: the container has
// no background, no panel spans the viewport, and the screen-wide scanline is gone.
check(
  'the overlay container paints nothing over the room',
  await p.evaluate(() => {
    const el = document.querySelector('.dos-hud-grid');
    if (!el) return false;
    const c = getComputedStyle(el);
    return c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.backgroundImage === 'none';
  }),
);
check(
  'panels shrink-wrap instead of spanning the viewport',
  await p.evaluate(() => {
    const panels = [...document.querySelectorAll('.dos-hud-grid .hud-panel')];
    return panels.length > 0 && panels.every((el) => el.getBoundingClientRect().width < innerWidth);
  }),
);
check(
  'no screen-wide CRT scanline over the 3D view',
  await p.evaluate(() => {
    const host = document.querySelector('.warehouse.dos-hud');
    const bg = host ? getComputedStyle(host, '::after').backgroundImage : 'none';
    return bg === 'none';
  }),
);

// goal met -> a clickable way back out. The region is only declared while it is drawn,
// so this also proves hit regions do not outlive their control.
check(
  'no hit region before the goal is met',
  (await p.locator('[data-hit="return"]').count()) === 0,
);
await p.evaluate(() => {
  window['__engine'].state.brokerEarned = window['__engine'].state.brokerEarned + 1e7;
  window['__engine'].engine.bus.emit({ type: 'state' });
});
await p.waitForTimeout(500);
const retBox = await p.evaluate(() => {
  const el = document.querySelector('[data-hit="return"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
check('goal met draws a clickable way back', !!retBox);
if (retBox) {
  await p.mouse.click(retBox.x, retBox.y);
  await p.waitForTimeout(900);
  check('clicking it returns to the desk', (await p.locator('app-trading-dos').count()) === 1);
}
check(
  'the region is gone once the HUD is gone',
  (await p.locator('[data-hit="return"]').count()) === 0,
);

// ---- Escape returns to the modern view ----
// Two presses, deliberately. Coming back from the warehouse the desk is a fresh
// component, which opens on MAIL — and Escape there means "back out of mail", not
// "leave the terminal". Asserted as two steps so the nesting is written down rather
// than hidden behind a retry loop. (Flagged as a papercut: a player who never asked
// to be in mail has to press Escape twice to get out.)
await p.keyboard.press('Escape');
await p.waitForTimeout(400);
check('Escape backs out of mail first', (await p.locator('app-trading-dos').count()) === 1);
await p.keyboard.press('Escape');
await p.waitForTimeout(600);
check(
  'Escape leaves the DOS view',
  (await p.locator('app-trading-dos').count()) === 0,
  `phase=${await p.evaluate(() => window['__engine'].state.phase)} dos=${await p.locator('app-trading-dos').count()} modern=${await p.locator('app-trading').count()}`,
);
check('modern top bar returns', (await p.locator('.topbar').count()) === 1);
check('DOS toggle button present', await p.locator('button.dos-toggle').isVisible());

// ---- toggling back keeps engine state (view swap is not a state reset) ----
const before = await p.evaluate(() => window['__engine'].state.positions.length);
await p.locator('button.dos-toggle').click();
await p.waitForTimeout(700);
check('DOS view returns via the button', (await p.locator('app-trading-dos').count()) === 1);
const after = await p.evaluate(() => window['__engine'].state.positions.length);
check('switching views preserves positions', before === after, `${before} -> ${after}`);

// ---- T24: the banner says the market is shut ----
// Last of the stateful sections and before the fresh run below, because it moves the clock
// by hours. Nothing here reads a hardcoded hour: the target session is *searched for*
// through the engine's own `session()`, so a MarketCalendar change moves this test with it.
// The colour is read off the emitted span classes, not the text — text alone would pass a
// banner that shouts "MARKET CLOSED" in blue, which is the bug this guards.
const banner = () =>
  p.evaluate(() => {
    const root = document.querySelector('app-trading-dos');
    const row = root.innerHTML.split('\n')[22] ?? '';
    return {
      text: root.textContent.split('\n')[22] ?? '',
      bgs: [...new Set(row.match(/\bb\d+\b/g) || [])],
    };
  });
// Walk the clock in 30-game-minute steps until the engine reports the session we want.
// Each step adds gameDelta/INGAME_SPEED to elapsedMs, which advances the clock without
// feeding tick() a dt — so no bill, rust or settlement fires from the jump itself. The
// schedule is still pushed out: elapsedMs outrunning nextFireMs is what fires everything.
const findSession = async (want) => {
  for (let i = 0; i < 96; i++) {
    const s = await p.evaluate(() => {
      const e = window['__engine'].engine;
      for (const x of e.state.scheduled) x.nextFireMs += 1e13;
      const now = e.inGameNow().getTime();
      e.state.elapsedMs += (now + 30 * 60 * 1000 - now) / 60;
      return e.session();
    });
    if (s === want) return true;
  }
  return false;
};

await p.keyboard.press('F4'); // the DOS view reopens on mail; the market lives on the desk
await p.waitForTimeout(500);

check('a closed hour is reachable (the search is not vacuous)', await findSession('closed'));
await p.waitForTimeout(400);
let bn = await banner();
check('the desk banner goes red when the market is closed', bn.bgs.includes('b4'), JSON.stringify(bn.bgs));
check('and says so in words', /MARKET CLOSED/.test(bn.text), bn.text);
check('it stops quoting a buy the engine will refuse', !/BUY \d/.test(bn.text), bn.text);
const deskFooter = (await grid())[23];
check('the key hints drop the keys the engine refuses', !/B BUY/.test(deskFooter), deskFooter);

// The colour means "you cannot trade" — so it belongs where trading happens. On the inbox
// there is nothing on screen about the market, and red with no referent reads as an alarm.
await p.keyboard.press('F2');
await p.waitForTimeout(400);
bn = await banner();
check(
  'the inbox stays blue at the same closed hour',
  !bn.bgs.includes('b4') && bn.bgs.includes('b1'),
  JSON.stringify(bn.bgs),
);

// After-hours (T26): the market is OPEN and the bar stays blue — what changed is permission.
// Asserted against the gate's own state rather than a savings number, so moving
// `afterHoursThreshold` in content moves the expectation with it instead of reddening this
// suite. Both halves are checked because the two states differ in the footer as well.
check('an after-hours window is reachable', await findSession('after-hours'));
await p.keyboard.press('F4');
await p.waitForTimeout(400);
// Both states, not whichever the run happens to be in: by this point the suite has used the
// debug panel, so savings is usually past the rung and an unconditional check would only
// ever paint the unlocked half. Savings is moved for the duration and put back.
const savingsNow = await p.evaluate(() => window['__engine'].state.accounts.savings);
const rung = await p.evaluate(() => window['__engine'].engine.afterHours.threshold);
const renderAfterHours = async () => {
  await p.keyboard.press('F4');
  await p.waitForTimeout(400);
  return { banner: await banner(), footer: (await grid())[23] };
};

await p.evaluate((r) => { window['__engine'].state.accounts.savings = r - 1; }, rung);
let ah = await renderAfterHours();
check('after-hours keeps the blue bar — open market, not an emergency',
  !ah.banner.bgs.includes('b4') && ah.banner.bgs.includes('b1'),
  JSON.stringify(ah.banner.bgs));
check('locked after-hours says buys unlock with savings', /UNLOCK/i.test(ah.banner.text), ah.banner.text);
check('locked after-hours drops B BUY but keeps S SELL',
  !/B BUY/.test(ah.footer) && /S SELL/.test(ah.footer),
  ah.footer);

await p.evaluate((v) => { window['__engine'].state.accounts.savings = v; }, savingsNow);
ah = await renderAfterHours();
check('unlocked after-hours names the cap instead', /CAPPED/.test(ah.banner.text), ah.banner.text);
check('unlocked after-hours keeps the buy key', /B BUY/.test(ah.footer), ah.footer);

check('and an open hour is reachable too', await findSession('regular'));
await p.keyboard.press('F4');
await p.waitForTimeout(400);
bn = await banner();
check('the desk banner is blue again when the market reopens', bn.bgs.includes('b1'), JSON.stringify(bn.bgs));
check('the buy keys come back with it', /B BUY/.test((await grid())[23]), (await grid())[23]);

// Leave the terminal where it was found — on mail. The section below starts a fresh run on
// this same component (a view swap is not a reset), so it inherits whichever app is open;
// parked on the desk it reads the desk grid and every inbox assertion silently measures
// the wrong screen.
await p.keyboard.press('F2');
await p.waitForTimeout(300);

// ---- T19: the empty inbox says nothing, and the next letter is a second away ----
// Last, because it starts a fresh run. Both halves read the rendered grid, and the
// timing is measured on the real clock: no pumpMail, because the beat is wall-clock and
// a pumped harness would pass at any delay.
await p.evaluate(() => window['__engine'].dispatch({ type: 'newGame', slot: 0 }));
await p.waitForTimeout(500);
let fresh = (await grid()).join('\n');
check('a fresh run opens on an empty inbox', /INBOX/.test(fresh) && /No mail\./.test(fresh));
// The negative above only means something if mail does render when there is mail — the
// arrival check below is that positive control.
check('the empty inbox does not point at the market', !/market opens/i.test(fresh));

await p.waitForTimeout(2400);
fresh = (await grid()).join('\n');
check('the landlord letter arrives on the wall clock', /1\/1/.test(fresh), (await grid())[22]);

// Closing is the event the next rule waits on; the dispatch is the same call the reader
// makes. What is under test is the delay, so the clock stays real.
await p.evaluate(() => {
  const w = window['__engine'];
  const larry = w.state.emails.find((e) => e.tag === 'landlord-back-rent');
  w.dispatch({ type: 'readEmail', id: larry.id });
  w.dispatch({ type: 'closeEmail', id: larry.id });
});
await p.waitForTimeout(850);
fresh = (await grid()).join('\n');
check('the next letter has not arrived at 850 ms', !/Uncle Ray/.test(fresh));
await p.waitForTimeout(500);
fresh = (await grid()).join('\n');
check('and has by 1350 ms — a beat, not a pause', /Uncle Ray/.test(fresh));

// ---- a locked desk is not a back destination ----
// The fresh run above has no claimed seed, so the menu bar hides DESK. Escape on the
// inbox used to setApp('desk') unconditionally — walking the player into an app the UI
// says isn't there. With nowhere back to, Escape means what it means everywhere else:
// leave the terminal. (The claimed-seed nesting is asserted earlier: message -> inbox
// -> desk -> exit.)
check(
  'the menu bar still hides DESK before the claim',
  !(await grid())[0].includes('DESK'),
  (await grid())[0],
);
await p.keyboard.press('Escape');
await p.waitForTimeout(600);
check(
  'Escape on a locked inbox leaves the DOS view',
  (await p.locator('app-trading-dos').count()) === 0,
  `dos=${await p.locator('app-trading-dos').count()}`,
);

check('no console warnings/errors', errs.length === 0, errs.join(' | '));

console.log(`\n${pass}/${pass + fail} passing`);
await p.screenshot({ path: '/tmp/dos-final.png' });
await b.close();
process.exit(fail ? 1 : 0);
