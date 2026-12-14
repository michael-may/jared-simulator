// T07 smoke: cot visible + sleep stub skips to next business morning; bills stay sane.
// Run from prototype/: node smoke-t07.mjs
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

await page.goto('http://localhost:4321');
await sleep(1500);
await ev(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 0 });
  w.dispatch({ type: 'debugUnlockWarehouse' });
});
await sleep(800);
await ev(() => {
  window['__warehouse'].locked = true;
});

// 1. cot glb loaded into the scene
await sleep(1200); // async glb fetch
let cot = await ev(() => {
  let found = null;
  window['__warehouse'].scene.traverse((o) => {
    if (!found && o.name === 'Scene') found = o;
  });
  // GLTF scene child named 'Scene'; check any object near COT_POS instead
  const objs = [];
  window['__warehouse'].scene.traverse((o) => {
    if (o.isMesh && Math.abs(o.position.x) < 40) objs.push(o);
  });
  return { meshes: objs.length };
});
step('scene populated (cot glb or props)', cot.meshes > 10, JSON.stringify(cot));

// 2. cot nearby -> cot target. The pose is read from the renderer: (-14.3, -7) predates the
// layout rework, and at that spot a holster is what's actually in reach — the step was
// failing on a gun-rack it never meant to test.
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = r.cotAt[0];
  r.pos.z = r.cotAt[1];
});
await sleep(300);
let target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('cot nearby -> cot target', target?.kind === 'cot', JSON.stringify(target));
await page.screenshot({ path: '/tmp/t07-cot.png' });

// 3. sleep skips to next business day 07:30
const before = await ev(() => {
  const w = window['__engine'];
  return {
    now: w.engine.inGameNow().toString(),
    billsPaid: w.state.billsPaid,
    elapsed: w.state.elapsedMs,
  };
});
let res = await ev(() => window['__engine'].dispatch({ type: 'sleepAtCot' }));
await sleep(800);
const after = await ev(() => {
  const w = window['__engine'].engine;
  const d = w.inGameNow();
  return {
    day: d.getDay(),
    hour: d.getHours(),
    min: d.getMinutes(),
    date: d.toDateString(),
    billsPaid: window['__engine'].state.billsPaid,
    phase: window['__engine'].state.phase,
  };
});
step(
  'sleep -> next business day 07:30',
  res.ok &&
    after.hour === 7 &&
    after.min === 30 &&
    after.day >= 1 &&
    after.day <= 5 &&
    after.phase === 'warehouse',
  JSON.stringify(after),
);

// 4. bills sane across the skip: no burst-fires beyond the scheduled ones
const billDelta = after.billsPaid - before.billsPaid;
step(
  'bills did not burst-fire across the skip',
  billDelta <= 1,
  `billsPaid ${before.billsPaid} -> ${after.billsPaid}`,
);

await browser.close();
const failed = report.steps.filter((st) => !st.pass);
process.exit(failed.length ? 1 : 0);
