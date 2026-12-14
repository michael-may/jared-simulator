// T05 smoke: daily delivery crate, carry/open anywhere, trash + dirtiness meter.
// Run from prototype/: node smoke-t05.mjs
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
  // tick() is gated on deskLive, and the day-2 delivery below is dispatched from tick().
  // Without a live desk the suite measures a frozen clock and the delivery never comes.
  const e = w.engine;
  e.pumpMail(3000);
  const landlord = w.state.emails.find((m) => m.tag === 'landlord-back-rent');
  if (landlord) {
    w.dispatch({ type: 'readEmail', id: landlord.id });
    w.dispatch({ type: 'closeEmail', id: landlord.id });
  }
  e.pumpMail(3000);
  const uncle = w.state.emails.find((m) => m.tag === 'uncle-seed');
  if (uncle) w.dispatch({ type: 'readEmail', id: uncle.id });
  w.dispatch({ type: 'claimSeed' });
  w.dispatch({ type: 'listAsset', symbol: 'MEME' });
  w.dispatch({ type: 'buy', symbol: 'MEME', qty: 1 });
});
await sleep(800);
await ev(() => {
  window['__warehouse'].locked = true;
});
const live = await ev(() => ({
  deskLive: window.__engine.engine.deskLive,
  e: window.__engine.state.elapsedMs,
}));
step('the desk is live and the clock runs', live.deskLive && live.e > 0, JSON.stringify(live));

// 1. day-1 shipment already at the dock
let start = await ev(() => {
  const s = window['__engine'].state;
  const p = s.packages[0];
  const guns = s.guns.filter((g) => g.packed);
  return {
    pkgs: s.packages.length,
    guns: s.guns.length,
    packed: guns.length,
    inDock:
      p &&
      p.x >= window['__engine'].engine.deliveryZone.x0 &&
      p.x <= window['__engine'].engine.deliveryZone.x1 &&
      p.z >= window['__engine'].engine.deliveryZone.z0 &&
      p.z <= window['__engine'].engine.deliveryZone.z1,
  };
});
// Three day-1 crates, not one: DESIGN.md's Decisions Log settled "initial inventory is
// sealed delivery crates (×3 day-1) at the loading dock". The zone is read from the engine
// rather than typed, so moving the dock does not turn this red for a reason nobody read.
step(
  // 'a run starts with zero loose guns' (DESIGN.md) is the contract, so the check is
  // every gun sealed — not one crate's count against a global packed total.
  'day-1 shipment at the loading dock',
  start.pkgs === 3 && start.packed === start.guns && start.inDock,
  JSON.stringify(start),
);

// 2. carry it (nearby -> package target), exclusive with guns
await ev(() => {
  const p = window['__engine'].state.packages[0];
  const r = window['__warehouse'];
  r.pos.x = p.x;
  r.pos.z = p.z + 1.2;
});
await sleep(300);
let target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('crate nearby -> package target', target?.kind === 'package', JSON.stringify(target));
let res = await ev(() =>
  window['__engine'].dispatch({
    type: 'pickupPackage',
    id: window['__engine'].state.packages[0].id,
  }),
);
let gunPick = await ev(() =>
  window['__engine'].dispatch({ type: 'pickupGun', id: window['__engine'].state.guns[0].id }),
);
step('pickup + gun/pack exclusivity', res.ok && gunPick.ok === false, gunPick.message ?? '');

// 3. carrying a crate: openpkg target anywhere; open in the work room
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = 5;
  r.pos.z = 5; // Main Work Room
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('carrying crate -> openpkg target', target?.kind === 'openpkg', JSON.stringify(target));
await ev(() => {
  const r = window['__warehouse'];
  window.__t05open = { x: r.pos.x, z: r.pos.z };
  window.__t05res = window['__engine'].dispatch({
    type: 'openPackage',
    id: window['__engine'].state.packages[0].id,
    x: r.pos.x,
    z: r.pos.z,
  });
});
let opened = await ev(() => {
  const s = window['__engine'].state;
  const p = s.packages[0];
  const fresh = s.guns.filter((g) => g.id.startsWith('pkg') && !g.packed);
  return {
    opened: p.opened,
    carried: p.carried,
    unpacked: fresh.length,
    expected: p.count,
    atSpot: fresh.every(
      (g) =>
        Math.abs(g.x - window.__t05open.x) < 1.5 && Math.abs(g.z - window.__t05open.z - 0.9) < 0.01,
    ),
    trash: s.trash.length,
  };
});
step(
  'open unpacks guns at the spot + leaves trash',
  opened.opened &&
    !opened.carried &&
    opened.unpacked === opened.expected &&
    opened.atSpot &&
    opened.trash === 1,
  JSON.stringify(opened),
);

// 4. dirtiness HUD shows the mess
let dirt = await page.locator('.dirt').textContent();
step('dirtiness meter counts trash', /Dirt: 1/.test(dirt ?? ''), (dirt ?? '').trim().slice(0, 30));

// 5. clean up the trash
await ev(() => {
  const t = window['__engine'].state.trash[0];
  const r = window['__warehouse'];
  // approach from the front — the unpacked gun row sits 0.9 m behind the trash
  r.pos.x = t.x;
  r.pos.z = t.z - 1;
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('trash nearby -> trash target', target?.kind === 'trash', JSON.stringify(target));
await ev(() =>
  window['__engine'].dispatch({ type: 'collectTrash', id: window['__engine'].state.trash[0].id }),
);
let cleaned = await ev(() => window['__engine'].state.trash.length);
step('trash cleaned -> meter drops', cleaned === 0, `trash=${cleaned}`);

// 6. Q-drop: pick the crate back up? (opened) — instead verify dropPackage gating
let dropFail = await ev(() => window['__engine'].dispatch({ type: 'dropPackage', x: 0, z: 0 }));
step('drop without carrying fails', dropFail.ok === false, dropFail.message ?? '');

// 7. next business day brings a new crate
await ev(() => {
  const w = window['__engine'].engine;
  const s = window['__engine'].state;
  const e0 = s.elapsedMs,
    t0 = w.inGameNow().getTime();
  s.elapsedMs += 1000;
  const speed = (w.inGameNow().getTime() - t0) / 1000;
  s.elapsedMs = e0;
  let t = w.inGameNow();
  for (let i = 0; i < 10; i++) {
    t = new Date(t.getTime());
    t.setDate(t.getDate() + 1);
    t.setHours(9, 0, 0, 0);
    if (t.getDay() >= 1 && t.getDay() <= 5) break;
  }
  s.elapsedMs = e0 + (t.getTime() - t0) / speed;
});
await sleep(800);
let nextDay = await ev(() => {
  const s = window['__engine'].state;
  const p = s.packages[s.packages.length - 1];
  return { pkgs: s.packages.length, opened: p.opened, carried: p.carried };
});
step(
  'next business day delivers a new crate',
  nextDay.pkgs === 4 && !nextDay.opened && !nextDay.carried,
  JSON.stringify(nextDay),
);

await page.screenshot({ path: '/tmp/t05-dock.png' });
await browser.close();
const failed = report.steps.filter((st) => !st.pass);
process.exit(failed.length ? 1 : 0);
