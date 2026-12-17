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
  // tick() is gated on deskLive: time does not start until the player commits to a first
  // time does not start until the player commits to a first asset (the onboarding rule).
  // This suite predates that gate and was silently measuring a frozen clock — settlement
  // never fired and fouling never moved. So it walks the onboarding the way a player does
  // (both letters, claim the seed) and then lists and buys, which is what makes a desk
  // live. Buying before the seed is refused for lack of funds, not for lack of a slot.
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
// The suite is worthless if the clock is frozen, so prove the precondition rather than
// assuming it: a frozen clock made three steps below fail for a reason nobody read.
await sleep(1200);
const live = await ev(() => ({ deskLive: window.__engine.engine.deskLive, e: window.__engine.state.elapsedMs }));
step('the desk is live and the clock runs', live.deskLive && live.e > 0, JSON.stringify(live));
await sleep(600);
await ev(() => {
  window['__warehouse'].locked = true;
});

// 1. pickup = carry, not sale.
// The run starts with SEALED crates and no loose guns — a gun materialises where a crate is
// opened (openPackage) — so this fixture opens one before looking for a target. It used to
// teleport to (-2, 1.6) expecting a gun at (-2, 1), a world that stopped existing when the
// crate-only start landed; the step then failed for a fixture reason, not a product one, and
// sat in the "known red" pile until it stopped being a signal (T16).
const crate = await ev(() => {
  const p = window['__engine'].state.packages.find((p) => !p.opened);
  return { id: p.id, x: p.x, z: p.z };
});
await ev((c) => {
  window['__warehouse'].debugPose(c.x, c.z + 1.2, 0);
  window['__engine'].dispatch({ type: 'pickupPackage', id: c.id });
  window['__engine'].dispatch({ type: 'openPackage', id: c.id, x: c.x, z: c.z });
}, crate);
await sleep(400);
await ev(() => {
  const g = window['__engine'].state.guns.find((g) => !g.packed);
  window.__warehouse.debugPose(g.x, g.z, 0);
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
// Poses come off the renderer's own interact points, not hardcoded coordinates: the
// bench moved in the room rework and this suite had been red for it (T16).
await ev(() => {
  const r = window['__warehouse'];
  r.pos.x = r.benchAt[0];
  r.pos.z = r.benchAt[1] + 0.8;
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('bench nearby while carrying', target?.kind === 'bench', JSON.stringify(target));
// Spawn fouling is `Math.random() * 0.3`, so a fresh gun can start *below* the cleaning
// baseline (CLEAN_CAP_BASELINE) and cleaning would then legitimately refuse. The step is
// about the floor, so it needs a gun that starts dirty — the suite used to get one by
// accident, from a spawn table where every gun was rusty.
await ev(() => {
  window['__engine'].state.guns.find((g) => g.id === window.__t03gun).rust = 0.9;
});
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
  r.pos.x = r.photoAt[0];
  r.pos.z = r.photoAt[1] + 0.8;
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
  const oz = r.outgoingZone;
  r.pos.x = (oz.x0 + oz.x1) / 2;
  r.pos.z = (oz.z0 + oz.z1) / 2;
});
await sleep(300);
target = await ev(() => window['__warehouse'].nearby(window['__engine'].state));
step('outgoing zone -> stage target', target?.kind === 'stage', JSON.stringify(target));
await ev(() => {
  window.__t03res = window['__engine'].dispatch({ type: 'stageGun', id: window.__t03gun });
});
let staged = await ev(() => {
  const gun = window['__engine'].state.guns.find((g) => g.id === window.__t03gun);
  const oz = window['__warehouse'].outgoingZone;
  return { staged: gun.staged, carried: gun.carried, x: gun.x, z: gun.z, oz };
});
// against the patch, not typed numbers: the grid is derived from it (ARCH §4.3),
// and the old typed grid was the stage-teleport bug
step(
  'stageGun moves gun onto the sale-floor patch',
  staged.staged &&
    !staged.carried &&
    staged.x >= staged.oz.x0 &&
    staged.x <= staged.oz.x1 &&
    staged.z >= staged.oz.z0 &&
    staged.z <= staged.oz.z1,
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
