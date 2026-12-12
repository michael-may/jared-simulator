// T03 smoke: pipeline slice — pick up (carry) → clean at bench → photo station →
// stage in outgoing zone → 18:00 auction settlement pays the business account.
// Run from prototype/: node smoke-t03.mjs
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
const ev = (fn, arg) => page.evaluate(fn, arg);

// ?modern=1: these test gameplay, not presentation, and they assert on DOM HUD
// elements that the terminal view replaces with a character grid.
await page.goto('http://localhost:4321/?modern=1');
await sleep(1500);
await ev(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 0 });
  w.dispatch({ type: 'debugUnlockWarehouse' });
});
await sleep(600);
await ev(() => {
  window['__warehouse'].locked = true;
});

// 1. pickup = carry, not sale. First gun sits at (-2, 1) in the work room.
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = -2;
  r.pos.z = 1.6;
});
await sleep(300);
let target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('gun nearby -> gun target', target?.kind === 'gun', JSON.stringify(target));
const gunId = target?.id;
await ev((gid) => {
  window.__t03gun = gid;
  window.__t03res = window['__engine'].dispatch({ type: 'pickupGun', id: gid });
}, gunId);
let g = await ev((gid) => {
  const s = window['__engine'].state;
  const gun = s.guns.find((x) => x.id === gid);
  return { carried: gun.carried, pickedUp: gun.pickedUp, business: s.accounts.business };
}, gunId);
step(
  'pickup sets carried (not sold)',
  g.carried === true && g.pickedUp === false,
  JSON.stringify(g),
);

// second pickup while carrying must fail
let second = await ev(() => {
  const s = window['__engine'].state;
  const other = s.guns.find((x) => x.id !== window.__t03gun && !x.pickedUp);
  return window['__engine'].dispatch({ type: 'pickupGun', id: other.id });
});
step('one gun at a time', second.ok === false, second.message ?? '');

// carrying HUD shows in the DOM
const hud = await page.locator('.carrying').textContent();
step('carrying HUD visible', /Carrying:/.test(hud ?? ''), (hud ?? '').slice(0, 60));

// 2. bench: clean lowers fouling, capped at baseline 0.25
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = -3.2;
  r.pos.z = 7.9;
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('bench nearby while carrying', target?.kind === 'bench', JSON.stringify(target));
await ev(() => {
  for (let i = 0; i < 20; i++)
    window['__engine'].dispatch({ type: 'cleanGun', id: window.__t03gun });
});
let rust = await ev(() => window['__engine'].state.guns.find((g) => g.id === window.__t03gun).rust);
step('cleaning floors at baseline', Math.abs(rust - 0.25) < 1e-9, `rust=${rust}`);
await page.screenshot({ path: '/tmp/t03-bench.png' });

// 3. photo station: photographGun records quality
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = -1;
  r.pos.z = -9.8;
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('photo station nearby while carrying', target?.kind === 'photo', JSON.stringify(target));
await ev(() => {
  window.__t03res = window['__engine'].dispatch({
    type: 'photographGun',
    id: window.__t03gun,
    quality: 0.9,
  });
});
let photo = await ev(
  () => window['__engine'].state.guns.find((g) => g.id === window.__t03gun).photo,
);
step('photo quality recorded', Math.abs(photo - 0.9) < 1e-9, `photo=${photo}`);

// 4. stage in the outgoing zone -> gun moves to the staging grid
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = 2;
  r.pos.z = 9.5;
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('outgoing zone -> stage target', target?.kind === 'stage', JSON.stringify(target));
await ev(() => {
  window.__t03res = window['__engine'].dispatch({ type: 'stageGun', id: window.__t03gun });
});
let staged = await ev(() => {
  const gun = window['__engine'].state.guns.find((g) => g.id === window.__t03gun);
  return { staged: gun.staged, carried: gun.carried, x: gun.x, z: gun.z };
});
step(
  'stageGun moves gun to staging grid',
  staged.staged && !staged.carried && staged.x === -2.5 && staged.z === 9,
  JSON.stringify(staged),
);

// 5. auction settlement: jump the clock to 18:30 on the next business day
await ev(() => {
  const w = window['__engine'].engine;
  const s = window['__engine'].state;
  // derive INGAME_SPEED from two samples of (elapsedMs, inGameNow)
  const e0 = s.elapsedMs,
    t0 = w.inGameNow().getTime();
  s.elapsedMs += 1000;
  const speed = (w.inGameNow().getTime() - t0) / 1000;
  s.elapsedMs = e0;
  // walk forward to the next business day at 18:30 local
  let t = w.inGameNow();
  for (let i = 0; i < 10; i++) {
    t = new Date(t.getTime());
    t.setDate(t.getDate() + 1);
    t.setHours(18, 30, 0, 0);
    // business day = weekday; good enough for the smoke test
    if (t.getDay() >= 1 && t.getDay() <= 5) break;
  }
  s.elapsedMs = e0 + (t.getTime() - t0) / speed;
  window.__t03target = t.toString();
});
await sleep(800);
let settle = await ev(() => {
  const s = window['__engine'].state;
  const gun = s.guns.find((g) => g.id === window.__t03gun);
  return {
    settledDay: s.lastSettledDay,
    sold: gun.pickedUp,
    staged: gun.staged,
    business: s.accounts.business,
    earned: s.brokerEarned,
  };
});
step(
  '18:00 settlement sells staged gun',
  settle.settledDay !== '' && settle.sold && !settle.staged,
  JSON.stringify(settle),
);
step(
  'settlement paid business + brokerEarned',
  settle.business > 0 && settle.earned > 0,
  `business=${settle.business.toFixed(2)} earned=${settle.earned.toFixed(2)}`,
);

await page.screenshot({ path: '/tmp/t03-after-settle.png' });

await browser.close();
const failed = report.steps.filter((st) => !st.pass);
process.exit(failed.length ? 1 : 0);
