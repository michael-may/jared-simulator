import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE = '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';

let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  PASS  ' : '  FAIL  ') + m); };

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:4321/?dos=1');
await page.waitForTimeout(4000);

// Start a run and get into the warehouse. Pointer lock cannot be granted in headless
// chrome, so the gate is stubbed — the HUD only draws when the player is looking, and the
// alternative is testing nothing. The logic under test is left alone.
await page.evaluate(() => window.__engine.dispatch({ type: 'newGame', slot: 0 }));
await page.waitForTimeout(600);
await page.evaluate(() => window.__engine.dispatch({ type: 'debugUnlockWarehouse' }));
await page.waitForTimeout(300);
await page.evaluate(() => window.__engine.dispatch({ type: 'goToWarehouse' }));
await page.waitForTimeout(6000);
// Pointer lock cannot be granted in headless chrome, so the gate is stubbed — the HUD
// only draws while the player is looking, and without this the suite measures nothing.
// The logic under test (nearness, the verb chain) is left alone.
await page.evaluate(() => { window.__warehouseHud.locked = () => true; });
await page.waitForTimeout(500);

const prompt = () => page.evaluate(() => (document.querySelector('.hud-prompt')?.textContent ?? '').trim());
const guns = () => page.evaluate(() => window.__engine.state.guns.map(g => ({ id: g.id, name: g.name, x: g.x, z: g.z, carried: g.carried, packed: g.packed, pickedUp: g.pickedUp })));
const pkgs = () => page.evaluate(() => window.__engine.state.packages.map(p => ({ id: p.id, x: p.x, z: p.z, opened: p.opened, count: p.count })));
const pose = (x, z) => page.evaluate(([x, z]) => window.__warehouse.debugPose(x, z, 0), [x, z]);

// ------------------------------------------------------------------ GET GUNS INTO THE WORLD
// The run starts with SEALED crates and no loose guns: a gun exists only where a crate has
// been opened. Any suite that teleports to a hardcoded gun position is measuring a world
// that never existed (that is why smoke-t03 was red).
{
  const p0 = await pkgs();
  ok(p0.length >= 2, `the run starts with crates (${p0.length})`);
  ok((await guns()).every(g => g.packed), 'no loose gun exists at run start — they are all packed');

  // Open two crates so there are two guns on the floor, in two different places.
  // Spawn order is random and crates can land close together; the "different
  // crates" classifier below (nearest crate within 2.5 m) needs the pair farther
  // apart than that, or it reads every gun as coming from one crate and the
  // suite crashes on a missing gunB. Take the farthest pair, not the first two.
  let iA = 0;
  let iB = 1;
  let pairD = -1;
  for (let i = 0; i < p0.length; i++)
    for (let j = i + 1; j < p0.length; j++) {
      const d = Math.hypot(p0[i].x - p0[j].x, p0[i].z - p0[j].z);
      if (d > pairD) {
        pairD = d;
        iA = i;
        iB = j;
      }
    }
  ok(pairD > 2.5, `the two crates are far enough apart to be told apart (${pairD.toFixed(1)} m)`);
  const opened = [];
  for (const p of [p0[iA], p0[iB]]) {
    await pose(p.x, p.z + 1.2);
    await page.evaluate((id) => window.__engine.dispatch({ type: 'pickupPackage', id }), p.id);
    const at = [p.x, p.z];
    await page.evaluate(([id, at]) => window.__engine.dispatch({ type: 'openPackage', id, x: at[0], z: at[1] }), [p.id, at]);
    opened.push(at);
  }
  await page.waitForTimeout(400);
  const g = await guns();
  const loose = g.filter(x => !x.packed);
  // A crate holds several guns, all landing within a metre of where it was opened — so
  // "two guns" has to mean two from *different* crates or they are not two targets.
  ok(loose.length >= 4, `opening two crates made loose guns (${loose.length})`);
  ok(new Set(loose.map(x => x.id)).size === loose.length, 'every loose gun is a distinct object');
}

// Two guns from different crates: the nearness range is 2.5 m, and guns from one crate all
// land inside it, so a same-crate pair would not prove the prompt tracks the camera.
const looseAll = (await guns()).filter(g => !g.packed);
const pk = await pkgs();
const fromCrate = (g) => pk.findIndex((p) => Math.hypot(g.x - p.x, g.z - p.z) < 2.5);
const gunA = looseAll[0];
const gunB = looseAll.find(g => fromCrate(g) !== fromCrate(gunA));
{
  const dist = Math.hypot(gunA.x - gunB.x, gunA.z - gunB.z);
  ok(dist > 2.5, `the two guns are far enough apart to be separately reachable (${dist.toFixed(1)} m)`);
}

// ------------------------------------------------------------------ CARRYING: THE PROMPT LIES LESS
{
  // Pick A up, then stand next to B. E is the drop key; the prompt used to promise
  // `PICK UP <B>` here.
  await pose(gunA.x, gunA.z);
  await page.evaluate((id) => window.__engine.dispatch({ type: 'pickupGun', id }), gunA.id);
  await page.waitForTimeout(300);
  ok((await guns()).find(g => g.id === gunA.id).carried, `${gunA.name} is in hand`);

  await pose(gunB.x, gunB.z);
  await page.waitForTimeout(400);
  const p = await prompt();
  ok(/DROP/.test(p), `while carrying, the prompt says DROP (${p})`);
  ok(p.includes(gunA.name.toUpperCase()), `and names the gun it will drop, not the one in reach (${p})`);
  ok(!/PICK UP/.test(p), `the prompt no longer promises PICK UP (${p})`);
  ok(!p.includes(gunB.name.toUpperCase()), `the nearby gun's name is not the object of the promise (${p})`);

  // ...and pressing E performs what it said.
  await page.keyboard.press('e');
  await page.waitForTimeout(400);
  const after = await guns();
  ok(!after.find(g => g.id === gunA.id).carried, `E dropped the gun in hand (${gunA.name} carried: ${after.find(g => g.id === gunA.id).carried})`);
  ok(after.filter(g => g.carried).length === 0, 'nothing is in hand afterwards');
  ok(after.find(g => g.id === gunB.id).pickedUp !== true, 'E did NOT pick up the gun that was in reach');
}

// ------------------------------------------------------------------ POSITIVE CONTROL: EMPTY-HANDED
{
  const p = await prompt();
  ok(/PICK UP/.test(p), `empty-handed next to a gun still reads PICK UP (${p})`);
  ok(p.includes(gunB.name.toUpperCase()), `and names the gun in reach (${p})`);
  await page.keyboard.press('e');
  await page.waitForTimeout(400);
  ok((await guns()).find(g => g.id === gunB.id).carried, 'and E picks it up');
}

// ------------------------------------------------------------------ THE F PATH IS UNTOUCHED
// Carrying a crate makes the renderer target `openpkg` (F opens it), not a pickup — so the
// drop branch must not have swallowed the crate-in-hand prompt.
{
  await page.evaluate(() => {
    const g = window.__engine.state.guns.find(x => x.carried);
    if (g) window.__engine.dispatch({ type: 'dropGun', x: g.x, z: g.z });
  });
  await page.waitForTimeout(300);
  const sealed = (await pkgs()).find(p => !p.opened);
  ok(sealed !== undefined, `a sealed crate is left to pick up (${(await pkgs()).filter(p => !p.opened).length})`);
  await pose(sealed.x, sealed.z);
  await page.evaluate((id) => window.__engine.dispatch({ type: 'pickupPackage', id }), sealed.id);
  await page.waitForTimeout(400);
  const p = await prompt();
  ok(/OPEN/.test(p), `with a crate in hand the prompt offers OPEN, not a drop (${p})`);
  ok(!/DROP/.test(p), `and does not promise a drop (${p})`);
}

ok(errors.filter(e => !/WebGL|deprecat/i.test(e)).length === 0,
   `no console errors (${errors.filter(e => !/WebGL|deprecat/i.test(e)).join(' | ')})`);

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);