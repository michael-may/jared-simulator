import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';
const b = await chromium.launch({
  executablePath: '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  args: ['--use-gl=swiftshader'],
});
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await p.goto('http://localhost:4321/');
await p.waitForTimeout(2000);
await p.keyboard.press('n');            // new game -> DOS desk
await p.waitForTimeout(1200);
// straight to the warehouse, in DOS mode
await p.evaluate(() => window['__engine'].dispatch({ type: 'debugUnlockWarehouse' }));
await p.evaluate(() => window['__engine'].dispatch({ type: 'goToWarehouse' }));
await p.waitForTimeout(2500);
console.log('phase:', await p.evaluate(() => window['__engine'].state.phase));
console.log('dos class on root:', await p.evaluate(() => document.querySelector('.warehouse')?.className));
console.log('topbar hidden:', await p.evaluate(() => !document.querySelector('.topbar')));
await p.screenshot({ path: '/tmp/dos-warehouse.png' });
// pointer-lock the canvas so the HUD's in-play state shows
await p.evaluate(() => window['__warehouse'].requestLock?.());
await p.waitForTimeout(1200);
await p.screenshot({ path: '/tmp/dos-warehouse-locked.png' });
console.log('locked:', await p.evaluate(() => !!document.querySelector('.crosshair')));
await b.close();
