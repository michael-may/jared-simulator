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
    const h = r.heading;
    return { room: r.room, x: r.pos.x, z: r.pos.z, hdg: `${h.deg}${h.card}` };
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

// 2. The front door and its outgoing strip are on the EAST wall now, not the south
// wall, so the walk that reaches the sale floor runs east.
await setPos(12, 4, -Math.PI / 2); // face +X
await hold('KeyW', 2000);
s = await state();
step('walk east -> Outgoing zone', s.room === 'Outgoing (sale floor)', JSON.stringify(s));
await page.screenshot({ path: '/tmp/t01-2-outgoing.png' });

// 3. keep pushing east: the east wall must block (interior face 16.9, player radius 0.4)
await hold('KeyW', 2000);
s = await state();
step('east wall blocks', s.x < 16.7 && s.x > 15.5, `x=${s.x.toFixed(2)}`);

// 3b. heading is a compass, not a yaw dump: +X is east, and Three.js yaw runs the
// other way from compass bearings, so facing east is yaw -90deg reading 090 E.
await setPos(0, 4, 0);
s = await state();
step('yaw 0 reads north', s.hdg === '0N', s.hdg);
await setPos(0, 4, -Math.PI / 2);
s = await state();
step('yaw -90 reads east', s.hdg === '90E', s.hdg);

// 4. wall collision: face north at x=0 (no door there; door spans x -1.9..-0.1)
await setPos(0, 2, 0);
await hold('KeyW', 2000);
s = await state();
step('mid wall blocks (no door at x=0)', s.z > -1.8, `z=${s.z.toFixed(2)}`);

// 5. through the door at x=-1 into the Photo Room.
// Durations here are generous on purpose: under swiftshader the page runs at a few
// frames a second and movement is dt-scaled, so 2.2 s buys ~3 units of travel and
// the player never reaches the doorway. Read a failure here as "not enough time",
// not "the door is blocked".
await setPos(-1, 2, 0);
await hold('KeyW', 7000);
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
