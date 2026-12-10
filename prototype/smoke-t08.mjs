// T08 smoke: Rapier physics — loose guns/crates are rigid bodies; shove works;
// pickups still work; dropped crates settle; perf ok with ~50 dynamic bodies.
// Run from prototype/: npx ng serve --port 4321, then: node smoke-t08.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE = '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
await ev(() => { window['__warehouse'].locked = true; });

// 1. physics world comes up (async RAPIER.init)
await page.waitForFunction(() => window['__warehouse'].physReady === true, null, { timeout: 10000 })
  .then(() => step('physics world initializes', true))
  .catch(() => step('physics world initializes', false, 'physReady never true'));

// 2. loose guns get rigid bodies (unpacked, uncarried, unstaged)
await sleep(500);
let gunBodies = await ev(() => {
  const r = window['__warehouse'];
  const loose = window['__engine'].state.guns.filter(g => !g.pickedUp && !g.carried && !g.staged && !g.packed);
  return { loose: loose.length, bodies: r.bodies.size };
});
step('loose guns spawn rigid bodies', gunBodies.loose > 0 && gunBodies.bodies >= gunBodies.loose,
  JSON.stringify(gunBodies));

// 3. inject a crate, walk the player through it, crate gets shoved
await ev(() => {
  const w = window['__engine'];
  w.state.packages.push({ id: 'pkg-test', x: 0, z: 5, opened: false, carried: false, count: 0 });
});
await sleep(400);
const crateBefore = await ev(() => {
  const b = window['__warehouse'].bodies.get('pkg-test');
  const t = b?.translation();
  return t ? { x: t.x, z: t.z } : null;
});
await ev(() => { const r = window['__warehouse']; r.pos.set(-1.5, r.pos.y, 5); });
await sleep(300);
// walk through the crate in small steps so the kinematic capsule actually shoves it
for (let i = 0; i < 20; i++) {
  await ev(() => { const r = window['__warehouse']; r.pos.x += 0.15; });
  await sleep(50);
}
await sleep(500);
const crateAfter = await ev(() => {
  const b = window['__warehouse'].bodies.get('pkg-test');
  const t = b?.translation();
  return t ? { x: t.x, z: t.z } : null;
});
const shoved = crateBefore && crateAfter && (crateAfter.x - crateBefore.x) > 0.1;
step('walking into a crate shoves it', !!shoved,
  `before ${JSON.stringify(crateBefore)} after ${JSON.stringify(crateAfter)}`);

// 4. gun pickup still works with physics running (interact target + carry)
await ev(() => {
  const s = window['__engine'].state;
  const g = s.guns.find(g => !g.pickedUp && !g.carried && !g.staged && !g.packed);
  const r = window['__warehouse'];
  r.pos.set(g.x + 0.8, r.pos.y, g.z);
});
await sleep(300);
const target = await ev(() => {
  const t = window['__warehouse'].nearby(window['__engine'].state);
  return t ? { kind: t.kind, id: t.id } : null;
});
step('nearby() uses physics position', target?.kind === 'gun', JSON.stringify(target));
if (target?.kind === 'gun') {
  const res = await ev(id => window['__engine'].dispatch({ type: 'pickupGun', id }), target.id);
  const post = await ev(id => {
    const g = window['__engine'].state.guns.find(g => g.id === id);
    return { carried: g?.carried, bodyGone: !window['__warehouse'].bodies.has(id) };
  }, target.id);
  step('pickupGun carries + frees the body', res.ok && post.carried && post.bodyGone, JSON.stringify(post));
}

// 5. carried crate drops as a new body and settles on the floor
await ev(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'pickupPackage', id: 'pkg-test' });
});
await sleep(300);
await ev(() => {
  const w = window['__engine'];
  const r = window['__warehouse'];
  w.dispatch({ type: 'dropPackage', x: r.pos.x + 1, z: r.pos.z });
});
const y1 = await ev(() => window['__warehouse'].bodies.get('pkg-test')?.translation().y);
await sleep(1000);
const y2 = await ev(() => window['__warehouse'].bodies.get('pkg-test')?.translation().y);
step('dropped crate respawns as body + settles', y1 !== undefined && y2 !== undefined && Math.abs(y2 - y1) < 0.02 && y2 < 0.5,
  `y ${y1} -> ${y2}`);

// 6. perf sanity: ~50 dynamic bodies, 120 physics steps
await ev(() => {
  const w = window['__engine'];
  for (let i = 0; i < 45; i++) {
    w.state.packages.push({ id: `pkg-perf-${i}`, x: 2 + (i % 9) * 1.2, z: -4 - Math.floor(i / 9) * 1.2, opened: false, carried: false, count: 0 });
  }
});
await sleep(800);
const perf = await ev(() => {
  const r = window['__warehouse'];
  const t0 = performance.now();
  for (let i = 0; i < 120; i++) r.stepPhysics(16.7);
  return { msPerStep: (performance.now() - t0) / 120, bodies: r.bodies.size };
});
step('~50 bodies keeps steps fast', perf.bodies >= 45 && perf.msPerStep < 8,
  `${perf.msPerStep.toFixed(2)} ms/step, ${perf.bodies} bodies`);

await page.screenshot({ path: '/tmp/t08-physics.png' });
await browser.close();
const failed = report.steps.filter(st => !st.pass);
console.log(failed.length ? `\n${failed.length} FAILED` : '\nALL PASS');
process.exit(failed.length ? 1 : 0);