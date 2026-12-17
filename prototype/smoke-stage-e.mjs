import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
let fails = 0;
function check(label, cond, detail = '') {
  if (!cond) { fails++; console.log('FAIL — ' + label + (detail ? ' (' + detail + ')' : '')); }
  else console.log('  ok  ' + label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Staging with E — the settled clarity pass (DESIGN §4.2 controls).
 *
 * The sale floor is the one place E's put-down verb IS the auction verb: while a
 * gun is in hand and the sale floor is underfoot, E consigns it (same effect as
 * F-staging), because a gun lying on the sale floor that silently never sold at
 * settlement was a trap — it looked consigned. Everywhere else E drops as always.
 * The rule is room-based, not facing-based: the HUD repaints on state and
 * nearby-identity changes, so a facing-dependent hint would go stale between
 * repaints (ARCHITECTURE §4.3). The prompt offers both keys for exactly as long
 * as the rule is live.
 *
 * The pointer-lock gate is stubbed (headless chrome cannot grant it) — the gate
 * only. The key handler, the drop-spot math, the prompt and the engine dispatch
 * all run for real. F-staging itself is asserted in smoke-t03; this suite owns
 * the E path and the positional prompt.
 */
const browser = await chromium.launch({
  executablePath: EXE,
  args: ['--use-gl=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('http://localhost:4321/?modern=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(6000);
await page.evaluate(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 0 });
  w.dispatch({ type: 'debugUnlockWarehouse' });
  w.dispatch({ type: 'goToWarehouse' });
});

// the daily delivery spawns on the clock; poll for it rather than guessing a delay
let pkgs = [];
for (let i = 0; i < 40 && pkgs.length === 0; i++) {
  await sleep(300);
  pkgs = await page.evaluate(() => window['__engine'].state.packages);
}
check('the daily delivery arrived', pkgs.length > 0, `${pkgs.length} crates`);
await page.evaluate(() => {
  window['__warehouseHud'].locked = () => true; // stub the pointer-lock gate only
});

const setup = await page.evaluate(() => {
  const w = window['__engine'];
  const pkg = w.state.packages[0];
  w.dispatch({ type: 'openPackage', id: pkg.id, x: pkg.x, z: pkg.z });
  const gun = w.state.guns.find((g) => !g.packed);
  const pick = w.dispatch({ type: 'pickupGun', id: gun.id });
  return { pick: pick.ok, id: gun.id, oz: window['__warehouse'].outgoingZone };
});
check('a gun is in hand', setup.pick, JSON.stringify(setup));

const inPatch = (x, z, oz) => x >= oz.x0 && x <= oz.x1 && z >= oz.z0 && z <= oz.z1;

// ---- E on the patch consigns ----
// stand at the patch's north edge facing into it: the drop spot (0.9 m ahead)
// lands on the green, so E's put-down is consigning.
await page.evaluate(() => window.__warehouse.debugPose(11.7, 13.0, Math.PI, 0));
await sleep(400);
const onPatch = await page.evaluate(() => ({
  spot: window.__warehouse.dropSpot(),
  oz: window['__warehouse'].outgoingZone,
  prompt: document.querySelector('.prompt')?.innerText ?? '',
}));
check('the drop spot lands on the patch', inPatch(onPatch.spot[0], onPatch.spot[1], onPatch.oz), JSON.stringify(onPatch.spot));
check('the prompt offers both keys while on the patch', /E.*or.*F/i.test(onPatch.prompt), onPatch.prompt);
await page.keyboard.press('KeyE');
await sleep(500);
const staged = await page.evaluate((id) => {
  const g = window['__engine'].state.guns.find((x) => x.id === id);
  return { staged: g.staged, carried: g.carried, x: g.x, z: g.z, oz: window['__warehouse'].outgoingZone };
}, setup.id);
check('E on the patch staged the gun', staged.staged && !staged.carried, JSON.stringify(staged));
check('the staged gun sits on the patch', inPatch(staged.x, staged.z, staged.oz), `(${staged.x}, ${staged.z})`);

// ---- E off the patch but still on the sale floor still consigns ----
// (room rule, not facing: standing at the room's north edge, the drop spot is
// off the green, yet E must still stage — and the prompt must still say so)
await page.evaluate((id) => window['__engine'].dispatch({ type: 'unstageGun', id }), setup.id);
await page.evaluate(() => window.__warehouse.debugPose(11.7, 14.2, 0, 0));
await sleep(400);
const offPatch = await page.evaluate(() => ({
  spot: window.__warehouse.dropSpot(),
  oz: window['__warehouse'].outgoingZone,
  prompt: document.querySelector('.prompt')?.innerText ?? '',
}));
check('the drop spot is off the patch', !inPatch(offPatch.spot[0], offPatch.spot[1], offPatch.oz), JSON.stringify(offPatch.spot));
check('the prompt still offers both keys on the sale floor', /press E or F/i.test(offPatch.prompt), offPatch.prompt);
await page.keyboard.press('KeyE');
await sleep(500);
const staged2 = await page.evaluate((id) => {
  const g = window['__engine'].state.guns.find((x) => x.id === id);
  return { staged: g.staged, carried: g.carried, x: g.x, z: g.z, oz: window['__warehouse'].outgoingZone };
}, setup.id);
check('E consigns anywhere on the sale floor', staged2.staged && !staged2.carried, JSON.stringify(staged2));
check('the re-staged gun sits on the patch', inPatch(staged2.x, staged2.z, staged2.oz), `(${staged2.x}, ${staged2.z})`);

// ---- E outside the sale floor still drops ----
await page.evaluate((id) => window['__engine'].dispatch({ type: 'unstageGun', id }), setup.id);
await page.evaluate(() => window.__warehouse.debugPose(10, 10, 0, 0));
await sleep(400);
await page.keyboard.press('KeyE');
await sleep(500);
const dropped = await page.evaluate((id) => {
  const g = window['__engine'].state.guns.find((x) => x.id === id);
  return { carried: g.carried, staged: g.staged, x: g.x, z: g.z, oz: window['__warehouse'].outgoingZone };
}, setup.id);
check('E outside the sale floor dropped, not staged', dropped.carried === false && dropped.staged === false, JSON.stringify(dropped));
check('the dropped gun lies off the patch', !inPatch(dropped.x, dropped.z, dropped.oz), `(${dropped.x}, ${dropped.z})`);

const after = await page.evaluate(() => document.querySelector('.prompt')?.innerText ?? '');
check('the dropped gun is pickable again', /pick up/i.test(after), after);

await browser.close();
console.log('\n' + (fails === 0 ? 'ALL STAGE-E TESTS PASS' : `${fails} FAILURES`));
process.exit(fails ? 1 : 0);