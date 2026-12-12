import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';
const b = await chromium.launch({
  executablePath: '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell',
  args: ['--use-gl=swiftshader'],
});
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await p.goto('http://localhost:4321/');
await p.waitForTimeout(2000);

// Start a game in DOS, then reload: the menu must still be the DOS menu.
await p.keyboard.press('n');
await p.waitForTimeout(1200);
await p.reload();
await p.waitForTimeout(2500);
console.log('after reload -> dos menu:', await p.evaluate(() => !!document.querySelector('app-menu-dos')),
            ' modern menu:', await p.evaluate(() => !!document.querySelector('app-menu')));

// Load the existing slot from the DOS menu with the keyboard.
await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
console.log('Enter loads slot ->', await p.evaluate(() => window['__engine'].state.phase),
            ' dos desk:', await p.evaluate(() => !!document.querySelector('app-trading-dos')));

// Escape out of the desk into the modern view.
// Mail nests: message -> inbox -> desk app, and only then does Escape leave.
await p.keyboard.press('Escape');
await p.waitForTimeout(600);
console.log('after 1st Escape, still dos:', await p.evaluate(() => !!document.querySelector('app-trading-dos')));
await p.keyboard.press('Escape');
await p.waitForTimeout(900);
console.log('Escape -> modern desk:', await p.evaluate(() => !!document.querySelector('app-trading')),
            ' dos desk gone:', await p.evaluate(() => !document.querySelector('app-trading-dos')));
const mod = await p.evaluate(() => ({
  tabs: [...document.querySelectorAll('app-trading .tab')].map((t) => t.textContent.trim()),
  dosBtn: [...document.querySelectorAll('button')].some((x) => /DOS view/i.test(x.textContent)),
}));
console.log('modern view:', JSON.stringify(mod));

// The modern view must be current: same engine state, mail tab first.
console.log('modern tab:', await p.evaluate(() => document.querySelector('app-trading')?.getAttribute('data-tab')));
console.log('cash:', await p.evaluate(() => window['__engine'].state.accounts.personal));
await p.screenshot({ path: '/tmp/modern-after-escape.png' });
await b.close();
