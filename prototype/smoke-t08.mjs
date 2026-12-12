// T08 smoke: Rapier physics — loose guns/crates are rigid bodies; shove works;
// pickups still work; dropped crates settle; perf ok with ~50 dynamic bodies.
// Run from prototype/: npx ng serve --port 4321, then: node smoke-t08.mjs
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

await page.goto('http://localhost:4321/?modern=1');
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

// 1. physics world comes up (async RAPIER.init)
await page
  .waitForFunction(() => window['__warehouse'].physReady === true, null, { timeout: 10000 })
  .then(() => step('physics world initializes', true))
  .catch(() => step('physics world initializes', false, 'physReady never true'));

// 2. fresh run starts with sealed crates only — no loose guns anywhere;
//    each crate gets a rigid body, and bodies rest on the floor (gravity works)
await sleep(500);
let startState = await ev(() => {
  const r = window['__warehouse'];
  const s = window['__engine'].state;
  const ys = [...r.bodies.values()].map((b) => +b.translation().y.toFixed(3));
  return {
    looseGuns: s.guns.filter((g) => !g.packed).length,
    sealedGuns: s.guns.filter((g) => g.packed).length,
    packages: s.packages.length,
    bodies: r.bodies.size,
    maxY: ys.length ? Math.max(...ys) : null,
  };
});
step(
  'fresh run = sealed crates only, no loose guns',
  startState.looseGuns === 0 &&
    startState.sealedGuns > 0 &&
    startState.packages >= 1 &&
    startState.bodies >= startState.packages,
  JSON.stringify(startState),
);
await sleep(1200); // let gravity settle anything that spawned above the floor
startState = await ev(() => {
  const ys = [...window['__warehouse'].bodies.values()].map((b) => +b.translation().y.toFixed(3));
  return { maxY: ys.length ? Math.max(...ys) : null };
});
step(
  'bodies fall to the floor (gravity not slow-mo)',
  startState.maxY !== null && startState.maxY < 0.08,
  `max body y ${startState.maxY}`,
);

// 3. inject a crate, walk the player through it, crate gets shoved
await ev(() => {
  const w = window['__engine'];
  w.state.packages.push({ id: 'pkg-test', x: 0, z: 5, opened: false, carried: false, count: 0 });
  // Pushing to the array directly fires no engine event, and since T12 the clock only
  // ticks with a listed asset — so drive the sync explicitly instead of waiting on one.
  window['__warehouse'].sync(w.state);
});
await sleep(400);
const crateBefore = await ev(() => {
  const b = window['__warehouse'].bodies.get('pkg-test');
  const t = b?.translation();
  return t ? { x: t.x, z: t.z } : null;
});
await ev(() => {
  const r = window['__warehouse'];
  r.pos.set(-1.5, r.pos.y, 5);
});
await sleep(300);
// walk through the crate in small steps so the kinematic capsule actually shoves it
for (let i = 0; i < 20; i++) {
  await ev(() => {
    const r = window['__warehouse'];
    r.pos.x += 0.15;
  });
  await sleep(50);
}
await sleep(500);
const crateAfter = await ev(() => {
  const b = window['__warehouse'].bodies.get('pkg-test');
  const t = b?.translation();
  return t ? { x: t.x, z: t.z } : null;
});
const shoved = crateBefore && crateAfter && crateAfter.x - crateBefore.x > 0.1;
step(
  'walking into a crate shoves it',
  !!shoved,
  `before ${JSON.stringify(crateBefore)} after ${JSON.stringify(crateAfter)}`,
);

// 4. open a crate IN PLACE (no carrying) → guns materialize beside it + trash;
//    gun pickup still works with physics running
const beforeOpen = await ev(() => ({
  guns: window['__engine'].state.guns.filter((g) => !g.packed).length,
  trash: window['__engine'].state.trash.length,
}));
await ev(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'openPackage', id: w.state.packages[0].id, x: 0, z: 0 });
});
await sleep(400);
const afterOpen = await ev(() => {
  const w = window['__engine'];
  const p = w.state.packages[0];
  const loose = w.state.guns.filter((g) => !g.packed);
  return {
    loose: loose.length,
    trash: w.state.trash.length,
    nearCrate: loose.every((g) => Math.hypot(g.x - p.x, g.z - p.z) < 3),
    carried: p.carried,
  };
});
step(
  'open-in-place materializes guns beside the crate + trash',
  afterOpen.loose > beforeOpen.guns &&
    afterOpen.trash > beforeOpen.trash &&
    afterOpen.nearCrate &&
    !afterOpen.carried,
  `${JSON.stringify(beforeOpen)} -> ${JSON.stringify(afterOpen)}`,
);
await ev(() => {
  const s = window['__engine'].state;
  const g = s.guns.find((g) => !g.pickedUp && !g.carried && !g.staged && !g.packed);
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
  const res = await ev((id) => window['__engine'].dispatch({ type: 'pickupGun', id }), target.id);
  const post = await ev((id) => {
    const g = window['__engine'].state.guns.find((g) => g.id === id);
    return { carried: g?.carried, bodyGone: !window['__warehouse'].bodies.has(id) };
  }, target.id);
  step(
    'pickupGun carries + frees the body',
    res.ok && post.carried && post.bodyGone,
    JSON.stringify(post),
  );
}

// 5. put the carried gun down (E toggle's other half) — body + mesh must come back
const gunId = await ev(() => window['__engine'].state.guns.find((g) => g.carried)?.id);
await ev(() => {
  const w = window['__engine'];
  const r = window['__warehouse'];
  w.dispatch({ type: 'dropGun', x: r.pos.x, z: r.pos.z });
});
await sleep(600);
const gunBack = await ev((id) => {
  const r = window['__warehouse'];
  const g = window['__engine'].state.guns.find((g) => g.id === id);
  const mesh = r.gunMeshes.get(id);
  return { carried: g?.carried, body: r.bodies.has(id), visible: mesh?.visible === true };
}, gunId);
step(
  'putting a gun down restores body + mesh',
  !gunBack.carried && gunBack.body && gunBack.visible,
  JSON.stringify(gunBack),
);

// 6. carried crate drops as a new body and settles on the floor
await ev(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'pickupPackage', id: 'pkg-test' });
});
await sleep(300);
await ev(() => {
  const w = window['__engine'];
  const r = window['__warehouse'];
  w.dispatch({ type: 'dropPackage', x: r.pos.x, z: r.pos.z }); // at the feet, like the E toggle
});
await sleep(1000);
const drop = await ev(() => {
  const r = window['__warehouse'];
  const b = r.bodies.get('pkg-test');
  const mesh = r.packageMeshes.get('pkg-test');
  const t = b?.translation();
  return {
    y: t ? +t.y.toFixed(3) : null,
    x: t ? +t.x.toFixed(2) : null,
    z: t ? +t.z.toFixed(2) : null,
    px: +r.pos.x.toFixed(2),
    pz: +r.pos.z.toFixed(2),
    visible: mesh?.visible === true,
  };
});
const nearPlayer = drop.x !== null && Math.hypot(drop.x - drop.px, drop.z - drop.pz) < 3;
step(
  'dropped crate reappears, stays put, settles on floor',
  drop.visible && drop.y !== null && drop.y < 0.5 && nearPlayer,
  JSON.stringify(drop),
);

// 6. perf sanity: ~50 dynamic bodies, 120 physics steps
await ev(() => {
  const w = window['__engine'];
  for (let i = 0; i < 45; i++) {
    w.state.packages.push({
      id: `pkg-perf-${i}`,
      x: 2 + (i % 9) * 1.2,
      z: -4 - Math.floor(i / 9) * 1.2,
      opened: false,
      carried: false,
      count: 0,
    });
  }
  window['__warehouse'].sync(w.state);
});
await sleep(800);
const perf = await ev(() => {
  const r = window['__warehouse'];
  const t0 = performance.now();
  for (let i = 0; i < 120; i++) r.stepPhysics(16.7);
  return { msPerStep: (performance.now() - t0) / 120, bodies: r.bodies.size };
});
step(
  '~50 bodies keeps steps fast',
  perf.bodies >= 45 && perf.msPerStep < 8,
  `${perf.msPerStep.toFixed(2)} ms/step, ${perf.bodies} bodies`,
);

await page.screenshot({ path: '/tmp/t08-physics.png' });
await browser.close();
const failed = report.steps.filter((st) => !st.pass);
console.log(failed.length ? `\n${failed.length} FAILED` : '\nALL PASS');
process.exit(failed.length ? 1 : 0);
