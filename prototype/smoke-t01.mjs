// T01 smoke test: walk the gray-box map, verify room transitions + wall collision.
// Run from prototype/: NODE_PATH=/Users/michaelmay/Projects/web-search-mcp/node_modules node smoke-t01.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const URL = 'http://localhost:4321';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const report = { steps: [] };
const step = (name, pass, detail = '') => {
  report.steps.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};

await page.goto(URL);
await sleep(1500);

// new game in slot 0, then unlock warehouse -> warehouse phase
await page.evaluate(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 0 });
  w.dispatch({ type: 'debugUnlockWarehouse' });
});
await sleep(800);

const canvas = page.locator('#warehouse-canvas');
step('warehouse canvas visible', await canvas.isVisible());

// keyboard movement requires the renderer's locked flag; force it (pointer lock
// is unreliable headless) and drive via real key events.
await page.evaluate(() => {
  window['__warehouse'].locked = true;
});

const hold = async (key, ms) => {
  await page.keyboard.down(key);
  await sleep(ms);
  await page.keyboard.up(key);
  await sleep(150);
};

const state = () =>
  page.evaluate(() => {
    const r = window['__warehouse'];
    return { room: r.room, x: r.pos.x, z: r.pos.z };
  });

const setPos = (x, z, yaw) =>
  page.evaluate(
    ([x, z, yaw]) => {
      const r = window['__warehouse'];
      r.pos.x = x;
      r.pos.z = z;
      r.yaw = yaw;
    },
    [x, z, yaw],
  );

// 1. spawn room
let s = await state();
step('spawn in Main Work Room', s.room === 'Main Work Room', JSON.stringify(s));
await page.screenshot({ path: '/tmp/t01-1-spawn.png' });

// 2. walk south (S = backward from yaw 0) into the outgoing zone strip
await hold('KeyS', 1600);
s = await state();
step('walk south -> Outgoing zone', s.room === 'Outgoing (sale floor)', JSON.stringify(s));
await page.screenshot({ path: '/tmp/t01-2-outgoing.png' });

// 3. keep pushing south: south wall must block (z clamped near 11.5, wall face 11.9)
await hold('KeyS', 2000);
s = await state();
step('south wall blocks', s.z < 11.6 && s.z > 10.5, `z=${s.z.toFixed(2)}`);

// 4. wall collision: face north at x=0 (no door there; door spans x -1.9..-0.1)
await setPos(0, 2, 0);
await hold('KeyW', 2000);
s = await state();
step('mid wall blocks (no door at x=0)', s.z > -1.8, `z=${s.z.toFixed(2)}`);

// 5. through the door at x=-1 into the Photo Room
await setPos(-1, 2, 0);
await hold('KeyW', 2200);
s = await state();
step('walk through doorway -> Photo Room', s.room === 'Photo Room', JSON.stringify(s));
await page.screenshot({ path: '/tmp/t01-3-photo.png' });

// 6. holsters are in Storage, which is reached only through the Loading Dock: the old
// door at x=10 on z=-2 is now the office's, so go through the dock-side door at x=-11.
await setPos(-11, 0, 0); // south of the storage door (wall z=-2)
await hold('KeyW', 1500);
s = await state();
step('storage door -> Storage room', s.room === 'Storage', JSON.stringify(s));

// 7. office and storage traded places. Checked by position, not by walking: the doorway
// walk in step 5 is broken at baseline (the player stalls at z=-1), so a walk-based claim
// here would fail for a reason that has nothing to do with the map.
await setPos(10, -6, 0);
s = await state();
step('office now occupies the old storage footprint', s.room === 'Office', JSON.stringify(s));
await setPos(-11, -6, 0);
s = await state();
step('storage now occupies the old office footprint', s.room === 'Storage', JSON.stringify(s));

console.log('\n' + JSON.stringify(report, null, 2));
const failed = report.steps.filter((st) => !st.pass);
await browser.close();
process.exit(failed.length ? 1 : 0);
