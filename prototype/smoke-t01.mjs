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

// 1. spawn: at the trading desk, not in a room by name. DESIGN.md settled "you spawn at
// the computer you came from" — the desk moved into the office in the layout rework, and
// this step was asserting a room name the design no longer promises.
let s = await state();
const atDesk = await page.evaluate(() => {
  const r = window['__warehouse'];
  return {
    near: r.nearby(window.__engine.engine.state)?.kind ?? null,
    deskRoom: r.roomAt(r.deskAt[0], r.deskAt[1]),
  };
});
step(
  'spawn is at the trading desk',
  atDesk.near === 'computer' && s.room === atDesk.deskRoom,
  JSON.stringify({ ...s, ...atDesk }),
);
await page.screenshot({ path: '/tmp/t01-1-spawn.png' });

// The ladder gates the Photo Room ($1,500) and Storage ($2,500) behind savings. The walks
// below are about the MAP; the ladder is smoke-doors' and smoke-t14's business. A run
// starts at −$2,000, so without this the walks are refused at a locked door and read as
// "the door is blocked".
await page.evaluate(() => {
  window.__engine.state.accounts.savings = 5000;
});
await sleep(600);

/** The door in the doorway the player stands in, and whether it is open. */
const doorHere = () =>
  page.evaluate(() => {
    const r = window['__warehouse'];
    const t = r.doorTarget();
    if (!t) return null;
    return {
      id: t.door.id,
      label: t.label,
      open: r.doorOpen(t.door.id),
      locked: !!r.doorLock(t.door.id),
    };
  });
/** Put the door here in the state the walk needs. Asking before toggling matters: blindly
 *  toggling SHUT the office door, which the layout leaves open, and the walk then failed on
 *  a door this suite had closed itself. */
const setDoor = async (open) => {
  const d = await doorHere();
  if (!d || d.locked || d.open === open) return d;
  await page.evaluate(() => window['__warehouse'].toggleDoor());
  await sleep(900); // let the swing finish before walking through the gap
  return { ...d, open };
};

// 1b. Doors are covered by smoke-doors.mjs, which asserts leaf orientation, both sign
// faces, swing direction and the colliders in about the time this suite spends booting.
// Doing it here as well cost this suite ~30 s of holds for nothing. All that is left is
// the setup the walks below need: the door in front of you has to be open.
/** Open the leaf in the doorway you're standing in, through the real code path (pose,
 *  toggle) rather than by poking door state. Returns the destination it names. */
// 1c. One end-to-end proof that a door works on foot, which a collider query cannot give:
// the player really walks from the work room into the office through the opened gap.
await setPos(10, 0.2, 0);
await setDoor(true);
await setPos(10, 1, 0);
await hold('KeyW', 9000);
s = await state();
step('walk through an open door', s.room === 'Office', JSON.stringify(s));
// shut it again so the rest of the suite measures the map, not a half-open world
await setPos(10, 0.2, 0);
await setDoor(false);

// 2. The sale floor is a room now, hung off the work room's south wall behind a door
// at x=12. Facing +Z is yaw PI: forward is (-sin yaw, -cos yaw).
await setPos(12, 10.4, Math.PI); // in range of the annex door, on the work-room side
const annexTo = await doorHere();
step('annex door names the sale floor', annexTo?.label === 'Outgoing (sale floor)', String(annexTo?.label));
await setDoor(true);
await setPos(12, 8, Math.PI);
await hold('KeyW', 7000);
s = await state();
step(
  'walk south through the door -> Outgoing',
  s.room === 'Outgoing (sale floor)',
  JSON.stringify(s),
);
await page.screenshot({ path: '/tmp/t01-2-outgoing.png' });
// Shut the annex door again, then pose for the next step: leaving it open, or leaving the
// player facing the way it came in, would make the wall test below walk into a doorway.
await setPos(12, 13.6, 0);
await setDoor(false);

// 3. keep pushing south: the annex outer wall must block (face 18.9, radius 0.4)
await setPos(12, 15.5, Math.PI); // deep in the sale floor, facing +Z
await hold('KeyW', 5000);
s = await state();
step('annex south wall blocks', s.z < 18.7 && s.z > 17.5, `z=${s.z.toFixed(2)}`);

// 3a. The annex rooms do not connect to each other — the x=5 divider has no door, so
// walking west out of the sale floor must not put you in the clean/mod room. Checked by
// position rather than by walking across the divider, since the walk would have to find
// the door first and there isn't one.
await setPos(6, 15.5, 0);
s = await state();
step('divider has no passage', s.room === 'Outgoing (sale floor)', JSON.stringify(s));
await setPos(4, 15.5, 0);
s = await state();
step('clean/mod room is a real room', s.room === 'Cleaning / Mod', JSON.stringify(s));

// 3b. The cleaning bench moved out of the work room into the clean/mod room; the prompt
// is how the player finds it, so assert the prompt rather than the prop's coordinates.
// Reuse a real gun rather than inventing one: nearby() reads the whole Gun shape, and a
// hand-rolled literal would pass for the wrong reason if a field were missing.
const gunId = await page.evaluate(() => {
  const st = window.__engine.engine.state;
  const g = st.guns[0];
  if (!g) return null;
  g.carried = true;
  g.pickedUp = false;
  return g.id;
});
// Pose BEFORE the state event: nearby() is computed from the player's position at the
// moment the event is handled, so emitting first reads the prompt for wherever the
// player happened to be standing.
await page.evaluate(() => window.__warehouse.debugPose(0, 16.5, 0));
await page.waitForTimeout(400);
s = await page.evaluate(() => {
  window.__engine.engine.bus.emit({ type: 'state' });
  return null;
});
await page.waitForTimeout(400);
s = await page.evaluate(() => window.__warehouseHud.nearby()?.label ?? '');
step('bench prompt lives in the clean/mod room', /clean /.test(s), s);
await page.evaluate((id) => {
  const g = window.__engine.engine.state.guns.find((x) => x.id === id);
  if (g) g.carried = false;
  window.__engine.engine.bus.emit({ type: 'state' });
}, gunId);

// 3c. The front door is still on the east wall, and it still blocks.
await setPos(12, 4, -Math.PI / 2); // face +X
await hold('KeyW', 6000);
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

// 4. wall collision on a stretch with no doorway anywhere near it. This used to probe
// x=0; with leaves in every gap the closed door at x=-1 blocks there too (its collider is
// widened by the player radius), so the test would pass without ever touching the wall.
// x=5 sits clear of every leaf's widened span (-2.3..0.3, 8.7..11.3) and of every gap.
await setPos(5, 2, 0);
await hold('KeyW', 6000);
s = await state();
step('solid wall blocks (no doorway at x=5)', s.z > -1.8, `z=${s.z.toFixed(2)}`);

// 5. through the door at x=-1 into the Photo Room.
// Durations here are generous on purpose: under swiftshader the page runs at a few
// frames a second and movement is dt-scaled, so 2.2 s buys ~3 units of travel and
// the player never reaches the doorway. Read a failure here as "not enough time",
// not "the door is blocked".
await setPos(-1, 0.2, 0); // in range of the photo-room door
await setDoor(true);
await setPos(-1, 2, 0);
await hold('KeyW', 7000);
s = await state();
step('walk through doorway -> Photo Room', s.room === 'Photo Room', JSON.stringify(s));
await page.screenshot({ path: '/tmp/t01-3-photo.png' });

// 6. holsters are in Storage, which is reached only through the Loading Dock: the old
// door at x=10 on z=-2 is now the office's, so go through the dock-side door at x=-11.
await setPos(-11, 0, 0); // south of the storage door (wall z=-2), and in range of it
await setDoor(true);
await hold('KeyW', 1500);
s = await state();
step('storage door -> Storage room', s.room === 'Storage', JSON.stringify(s));

// 7. office and storage traded places. Checked by position, not by walking: a walk here
// would re-test step 6 rather than the footprint swap.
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
