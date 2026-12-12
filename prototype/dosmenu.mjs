import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';
const b = await chromium.launch({
  executablePath: '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  args: ['--use-gl=swiftshader'],
});
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await p.goto('http://localhost:4321/');
await p.waitForTimeout(2500);
const txt = () => p.evaluate(() => document.querySelector('app-menu-dos').innerText);

// Licenses first (before 'n' leaves the menu).
await p.keyboard.press('l');
await p.waitForTimeout(400);
await p.screenshot({ path: '/tmp/dos-licenses.png' });
const lic = await txt();
console.log('license rows:', lic.split('\n').filter((l) => /Apache|MIT|0BSD/.test(l)).length);
await p.keyboard.press('Escape');
await p.waitForTimeout(300);
console.log('back at menu:', (await txt()).includes('SAVE SLOTS'));

// Now start a game from the keyboard and confirm we land on the DOS desk.
await p.keyboard.press('n');
await p.waitForTimeout(1500);
console.log('\nphase after N:', await p.evaluate(() => window['__engine'].state.phase));
console.log('dos desk mounted:', await p.evaluate(() => !!document.querySelector('app-trading-dos')));
console.log('modern desk mounted:', await p.evaluate(() => !!document.querySelector('app-trading')));
await p.screenshot({ path: '/tmp/dos-desk-after-newgame.png' });
console.log('\n', (await p.evaluate(() => document.querySelector('app-trading-dos').innerText)).split('\n').slice(0, 6).join('\n'));

// Reload with no params: the stored choice must keep us in DOS.
await p.reload();
await p.waitForTimeout(2500);
console.log('\nafter reload, dos desk:', await p.evaluate(() => !!document.querySelector('app-trading-dos')), 'modern:', await p.evaluate(() => !!document.querySelector('app-trading')));

// And the modern view is still reachable + still current.
await p.goto('http://localhost:4321/?modern=1');
await p.waitForTimeout(2000);
const mod = await p.evaluate(() => {
  const el = document.querySelector('app-trading');
  return { present: !!el, tabs: [...el.querySelectorAll('.tab')].map((t) => t.textContent.trim()), dosBtn: [...document.querySelectorAll('button')].some((x) => x.textContent.includes('DOS view')) };
});
console.log('\nmodern view:', JSON.stringify(mod));

await b.close();