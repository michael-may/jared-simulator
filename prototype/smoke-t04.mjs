// T04 smoke: fouling decay + pause-while-handled + unstage behavior.
// Run from prototype/: node smoke-t04.mjs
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
  // Same onboarding walk smoke-t03 does: tick() is gated on deskLive, and a frozen clock
  // makes every fouling assertion below pass for the wrong reason (or fail with delta 0).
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
  window['__engine'].dispatch({ type: 'setTimeScale', value: 10 });
});
const live = await ev(() => ({
  deskLive: window.__engine.engine.deskLive,
  e: window.__engine.state.elapsedMs,
}));
step('the desk is live and the clock runs', live.deskLive && live.e > 0, JSON.stringify(live));

// A sealed crate does not foul — fouling is paused while a gun is packed. The run starts
// with every gun sealed, so the fixtures below would measure seven frozen objects. Open
// the crates first; openPackage unpauses the guns already in state, so the indices hold.
await ev(() => {
  for (const p of [...window['__engine'].state.packages]) {
    window['__engine'].dispatch({ type: 'openPackage', id: p.id });
  }
});
const loose = await ev(() => {
  const g = window['__engine'].state.guns;
  return { guns: g.length, loose: g.filter((x) => !x.packed).length };
});
// This one is not decoration: with the crates sealed, 'carried gun fouling frozen' passes
// with delta=0 for seven frozen objects — a green line measuring nothing. (Verified:
// removing the loop above turns this red and leaves the frozen assertion green.)
step('the guns under test are loose, not sealed', loose.guns > 1 && loose.loose === loose.guns, JSON.stringify(loose));

// snapshot fouling: gun-0 (to be carried), gun-1 (sitting), staged later
await ev(() => {
  window.__t04 = window['__engine'].state.guns.map((g) => g.rust);
});
await sleep(3000); // ~0.17 fouling gain at 10x (RUST_FULL_MS=180s real)

// 1. sitting gun fouled up
let delta = await ev(() => {
  const s = window['__engine'].state;
  return s.guns[1].rust - window.__t04[1];
});
step('sitting gun fouls over time', delta > 0.05, `delta=${delta.toFixed(4)}`);

// 2. pick up gun-0 — its fouling must freeze
await ev(() => {
  const w = window['__engine'];
  const r = window['__warehouse'];
  r.pos.x = -2;
  r.pos.z = 1.6;
  w.dispatch({ type: 'pickupGun', id: w.state.guns[0].id });
  window.__t04c = w.state.guns[0].rust;
});
await sleep(3000);
let cdelta = await ev(() => window['__engine'].state.guns[0].rust - window.__t04c);
step('carried gun fouling frozen', cdelta < 1e-9, `delta=${cdelta}`);

// 3. stage it — still frozen; sitting gun still fouling
await ev(() =>
  window['__engine'].dispatch({ type: 'stageGun', id: window['__engine'].state.guns[0].id }),
);
await sleep(3000);
let combo = await ev(() => {
  const s = window['__engine'].state;
  return {
    staged: s.guns[0].staged,
    cdelta: s.guns[0].rust - window.__t04c,
    sittingDelta: s.guns[1].rust - window.__t04[1],
  };
});
step(
  'staged gun fouling frozen, sitting gun keeps fouling',
  combo.staged && combo.cdelta < 1e-9 && combo.sittingDelta > 0.05,
  JSON.stringify({ ...combo, sittingDelta: combo.sittingDelta.toFixed(4) }),
);

// 4. retrieve from staging: nearby -> unstage target; command keeps fouling, resumes timer
await ev(() => {
  const g = window['__engine'].state.guns[0];
  const r = window['__warehouse'];
  r.pos.x = g.x;
  r.pos.z = g.z + 1.2;
});
await sleep(300);
let target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('staged gun nearby -> unstage target', target?.kind === 'unstage', JSON.stringify(target));
let rustBefore = await ev(() => window['__engine'].state.guns[0].rust);
let res = await ev(() =>
  window['__engine'].dispatch({ type: 'unstageGun', id: window['__engine'].state.guns[0].id }),
);
let after = await ev(() => {
  const g = window['__engine'].state.guns[0];
  return { staged: g.staged, carried: g.carried, rust: g.rust };
});
step(
  'unstage keeps fouling, resumes handling state',
  res.ok && !after.staged && after.carried && Math.abs(after.rust - rustBefore) < 1e-9,
  JSON.stringify(after),
);

// 5. retrieved (carried) gun fouling still frozen
await sleep(2000);
let fdelta = await ev(() => window['__engine'].state.guns[0].rust - window.__t04c);
step('retrieved gun still frozen while carried', fdelta < 1e-9, `delta=${fdelta}`);

await browser.close();
const failed = report.steps.filter((st) => !st.pass);
process.exit(failed.length ? 1 : 0);
