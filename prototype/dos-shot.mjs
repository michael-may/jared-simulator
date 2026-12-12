// Screenshot the MS-DOS trading view (T13). Run: node dos-shot.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';

const b = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
p.on('console', m => {
  if (m.type() === 'error' || m.type() === 'warning') errs.push(`${m.type()}: ${m.text()}`);
});
p.on('pageerror', e => errs.push(`pageerror: ${e.message}`));

await p.goto('http://localhost:4321/?dos=1');
await p.waitForTimeout(2500);

// get to a live desk: new game -> claim seed -> buy slot -> list an asset
await p.evaluate(() => {
  const e = window['__engine'];
  e.dispatch({ type: 'newGame', slot: 0 });
  e.dispatch({ type: 'claimSeed' });
  e.dispatch({ type: 'buySlot' });
  e.dispatch({ type: 'listAsset', symbol: 'JRC' });
  e.dispatch({ type: 'watchAsset', symbol: 'MEME' });
  e.dispatch({ type: 'watchAsset', symbol: 'MOD' });
});
await p.waitForTimeout(3000);

await p.screenshot({ path: '/tmp/dos-1.png' });

// let the market move a bit, then buy some shares via the keyboard
await p.evaluate(() => {
  window['__engine'].dispatch({ type: 'buy', symbol: 'JRC', qty: 8 });
});
await p.waitForTimeout(2500);
await p.screenshot({ path: '/tmp/dos-2.png' });

// press keys like a player would: switch panel, move, watch
await p.keyboard.press('Tab');
await p.keyboard.press('ArrowDown');
await p.waitForTimeout(600);
await p.screenshot({ path: '/tmp/dos-3.png' });

const info = await p.evaluate(() => {
  const pre = document.querySelector('pre.screen');
  const txt = pre ? pre.innerText : '';
  const lines = txt.split('\n');
  return {
    lines: lines.length,
    width: Math.max(...lines.map(l => l.length)),
    first: lines[0],
    hasSlots: document.body.innerText.length > 0,
    enginePhase: window['__engine'].state.phase,
    slots: window['__engine'].state.slots,
    watchlist: window['__engine'].state.watchlist,
  };
});
console.log(JSON.stringify(info, null, 2));
console.log(errs.length ? 'CONSOLE ISSUES:\n' + errs.join('\n') : 'no console errors');
await b.close();