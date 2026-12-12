// T02 smoke: desk interactable, broker-goal gate, goToWarehouse, Leave desk button.
// Run from prototype/: node smoke-t02.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const report = { steps: [] };
const step = (name, pass, detail = '') => {
  report.steps.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};

await page.goto('http://localhost:4321');
await sleep(1500);
await page.evaluate(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 0 });
  w.dispatch({ type: 'debugUnlockWarehouse' });
});
await sleep(800);

// 1. desk is an interactable when close
await page.evaluate(() => {
  const r = window['__warehouse'];
  r.pos.x = -11;
  r.pos.z = -9.8;
});
await sleep(300);
let target = await page.evaluate(() => window['__warehouse'].nearby(window['__engine'].state));
step('desk nearby -> computer target', target?.kind === 'computer', JSON.stringify(target));

// 2. broker-goal gate: returnToTrading fails before the goal
let gate = await page.evaluate(() => window['__engine'].dispatch({ type: 'returnToTrading' }));
step('desk gated before broker goal', gate.ok === false, gate.message ?? '');

// 3. with goal met, desk enters trading
await page.evaluate(() => {
  window['__engine'].state.brokerEarned = 99999;
});
let entered = await page.evaluate(() => window['__engine'].dispatch({ type: 'returnToTrading' }));
await sleep(400);
let phase = await page.evaluate(() => window['__engine'].state.phase);
step('desk -> trading phase', entered.ok && phase === 'trading', `phase=${phase}`);

// 4. Leave desk button visible in trading, returns to warehouse
const btn = page.locator('button', { hasText: 'Leave desk' });
step('Leave desk button visible', await btn.isVisible());
await btn.click();
await sleep(700);
phase = await page.evaluate(() => window['__engine'].state.phase);
step('Leave desk -> warehouse phase', phase === 'warehouse', `phase=${phase}`);
await page.screenshot({ path: '/tmp/t02-back-in-warehouse.png' });

// 5. desk visible from office (screenshot for eyeballs)
await page.evaluate(() => {
  const r = window['__warehouse'];
  r.pos.x = -11;
  r.pos.z = -6;
  r.yaw = Math.PI; // face north toward the desk
  r.locked = true;
});
await sleep(400);
await page.screenshot({ path: '/tmp/t02-desk-view.png' });

const failed = report.steps.filter((st) => !st.pass);
await browser.close();
process.exit(failed.length ? 1 : 0);
