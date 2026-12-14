import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

/**
 * T14 — the savings ladder, warehouse half: locked rooms.
 *
 * What a run has to prove here:
 *  1. You start in the Office at the trading computer, not dropped in a corner — the
 *     warehouse entry point is derived from the desk, so leaving and returning are the
 *     same door.
 *  2. A doorway the ladder governs is shut AND colliding below its rung; one it doesn't
 *     govern (or has cleared) is open and passable. Derived on read, so banking past a
 *     rung opens the room without the player touching the door.
 *  3. The prompt at a locked doorway tells the truth: it names the rung instead of
 *     offering OPEN it will refuse, and pressing the key answers anyway rather than
 *     silently doing nothing.
 *
 * Two things this suite cannot check, on purpose:
 *  - Whether the doors *look* right, or the swing feels right. That is a human check.
 *  - Anything reached by a real F key under pointer lock. Headless chrome will not grant
 *     pointer lock, and `.click-to-play` intercepts the click even with `{force:true}`,
 *     so the HUD gate (`locked()`) is stubbed open. That stubs the GATE only — the lock
 *     maths, the prompt painter and the key handler below are the real ones. Stubbing the
 *     logic under test would make this suite pass for the wrong reason; stubbing a browser
 *     capability the player's browser does have is not.
 *
 * Savings lives at `state.accounts.savings`. There is no top-level `state.savings`:
 * writing one creates a field nobody reads, and every assertion here then passes or fails
 * for a reason that has nothing to do with the ladder.
 */

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
};

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage();
await page.goto('http://localhost:4321/?dos=1');
await page.waitForTimeout(2500);

// Walk the onboarding to the warehouse: landlord letter, uncle's seed, claim, unlock.
await page.evaluate(() => {
  const w = window['__engine'];
  w.dispatch({ type: 'newGame', slot: 0 });
  w.engine.pumpMail(2500);
  const first = w.state.emails[0];
  if (first) {
    w.dispatch({ type: 'readEmail', id: first.id });
    w.dispatch({ type: 'closeEmail', id: first.id });
  }
  w.engine.pumpMail(2500);
  const seed = w.state.emails.find((e) => e.tag === 'uncle-seed');
  if (seed) {
    w.dispatch({ type: 'readEmail', id: seed.id });
    w.dispatch({ type: 'claimSeed' });
  }
  w.dispatch({ type: 'debugUnlockWarehouse' });
  w.dispatch({ type: 'goToWarehouse' });
});
await page.waitForTimeout(1500);

// The gate, not the logic: see the header.
await page.evaluate(() => {
  window.__warehouseHud.locked = () => true;
  window.__toasts = [];
  // EventBus.on takes ONE handler for every event, not (type, cb). Passing a type string
  // here registers a string as a handler and throws inside emit() — which looks exactly
  // like "the game never answered", and cost a debugging session.
  window.__engine.engine.bus.on((e) => {
    if (e.type === 'toast') window.__toasts.push(e.message);
  });
});

const doorIds = await page.evaluate(() =>
  window.__warehouse
    .doorSigns()
    .map((s) => s.id)
    .filter((v, i, a) => a.indexOf(v) === i),
);

// A door id is `door:<axis><plane>:<at>`, so the doorway centre is those two numbers
// swapped onto (x, z) by axis. Reading them back off the id keeps this suite honest about
// the id format rather than hardcoding six positions.
const centreOf = (id) => {
  const [, planeTok, atTok] = id.split(':');
  const plane = Number(planeTok.slice(1));
  const at = Number(atTok);
  return planeTok.startsWith('z') ? [at, plane] : [plane, at];
};

const doors = () =>
  page.evaluate(
    (centres) =>
      centres.map(({ id, c }) => ({
        id,
        open: window.__warehouse.doorOpen(id),
        lock: window.__warehouse.doorLock(id),
        blocked: window.__warehouse.blockedAt(c[0], c[1]),
      })),
    doorIds.map((id) => ({ id, c: centreOf(id) })),
  );

const prompt = () => page.evaluate(() => document.querySelector('.hud-prompt')?.innerText?.trim() ?? '');
const toasts = () => page.evaluate(() => window.__toasts);
/** What the HUD is actually offering here — the precondition every prompt check below needs. */
const nearbyKind = () => page.evaluate(() => window.__warehouse.nearby(window.__engine.state)?.kind ?? null);
/**
 * Which locked doorway to walk, and where to stand for it.
 *
 * `nearby()` ranks a loose package ABOVE a doorway, and crates spawn at random inside the
 * delivery zone. Standing at the Storage doorway (which sits on the zone's edge) reads
 * "PICK UP CRATE (3 GUNS INSIDE)" on the runs where one lands within reach — a fixture
 * coin-flip that looks exactly like a product bug. Opening the crates does not fix it: the
 * guns and the trash they leave rank above the door too.
 *
 * So this picks the locked doorway that is furthest from the delivery zone, by reading both
 * off the product rather than typing either. Cleaning / Mod wins on the current map; if the
 * map or the zone moves, the suite follows it instead of going red.
 */
const chooseDoorway = async () => {
  const zone = await page.evaluate(() => window.__engine.engine.deliveryZone);
  const reach = await page.evaluate(() => window.__warehouse.interactRange);
  const dist = (c) =>
    Math.hypot(Math.max(zone.x0 - c[0], 0, c[0] - zone.x1), Math.max(zone.z0 - c[1], 0, c[1] - zone.z1));
  const scored = locked.map((e) => ({ id: e.id, c: centreOf(e.id), d: dist(centreOf(e.id)) }));
  scored.sort((a, b) => b.d - a.d);
  const pick = scored[0];
  check(
    'the doorway under test is out of crate reach',
    pick.d > reach,
    `${pick.id} is ${pick.d.toFixed(1)}m from the delivery zone (reach ${reach})`,
  );
  // Stand 1.2 m off the leaf on the work-room side: `doorAt` is that offset, and the work
  // room is the side the room the door leads to is not on.
  const [cx, cz] = pick.c;
  const poses = [
    [cx, cz - 1.2],
    [cx, cz + 1.2],
    [cx - 1.2, cz],
    [cx + 1.2, cz],
  ];
  for (const [x, z] of poses) {
    await pose(x, z);
    if ((await nearbyKind()) === 'door') return { id: pick.id, pose: [x, z] };
  }
  // Nothing around the leaf resolves to a door: fail here rather than walk a pose that is
  // measuring something else.
  check('a pose beside the locked leaf resolves to it', false, `${pick.id} @ ${poses.map((p) => p.join(','))}`);
  return { id: pick.id, pose: poses[0] };
};
const pose = async (x, z) => {
  await page.evaluate(([x, z]) => window.__warehouse.debugPose(x, z, 0), [x, z]);
  await page.waitForTimeout(700);
};

console.log('\n=== ENTRY POINT ===');
const spawn = await page.evaluate(() => ({
  x: window.__warehouse.pos.x,
  z: window.__warehouse.pos.z,
  room: window.__warehouse.room,
  blocked: window.__warehouse.blockedAt(window.__warehouse.pos.x, window.__warehouse.pos.z),
}));
check('a warehouse visit starts in the Office', spawn.room === 'Office', `room=${spawn.room}`);
check('and not welded into geometry', spawn.blocked === false);
// DESK_INTERACT is [9, -10.6]; the spawn is derived from it, so the player is at the
// computer they can see rather than somewhere in the room.
const deskDist = Math.hypot(spawn.x - 9, spawn.z + 10.6);
check('standing at the trading computer', deskDist < 1.5, `${deskDist.toFixed(2)}m from the desk`);

console.log('\n=== THE LADDER ===');
const d = await doors();
console.log('\n  door               open  lock            collider');
for (const e of d) {
  console.log(
    `  ${e.id.padEnd(18)} ${String(e.open).padEnd(6)} ${(e.lock ? '$' + e.lock.missing : '-').padEnd(16)} ${e.blocked}`,
  );
}
const locked = d.filter((e) => e.lock);
const unlocked = d.filter((e) => !e.lock);
check('the ladder governs some doorways', locked.length > 0, `${locked.length} locked`);
check('an unlocked doorway starts OPEN', unlocked.every((e) => e.open));
check('a locked doorway starts SHUT', locked.every((e) => !e.open));
check('an unlocked doorway is passable', unlocked.every((e) => !e.blocked));
check('a locked doorway is not passable', locked.every((e) => e.blocked));
// Without this the two collider checks above could both pass on a scene with no
// colliders at all.
check(
  'the collider test is not vacuous (a wall blocks)',
  (await page.evaluate(() => window.__warehouse.blockedAt(9, -11.9))) === true,
);

console.log('\n=== THE PROMPT ===');
const walk = await chooseDoorway();
const [wx, wz] = walk.pose;
console.log(`  walking ${walk.id} at ${wx}, ${wz}`);
check(
  'the doorway pose resolves to the doorway, not a crate',
  (await nearbyKind()) === 'door',
  String(await nearbyKind()),
);
let t = await prompt();
check('a locked doorway does not offer OPEN', !/\bOPEN\b/.test(t), t);
check('it names the rung instead', /LOCKED/.test(t) && /TO GO/.test(t), t);
check(
  'with the real figure (the rung minus the debt you start on)',
  new RegExp(`\\$${(3000 + 2000).toLocaleString('en-US')}\\.00`).test(t),
  t,
);
check('and the room it leads to', /CLEANING/.test(t), t);

await page.evaluate(() => (window.__toasts.length = 0));
await page.keyboard.press('f');
await page.waitForTimeout(600);
check('pressing the key on a locked door answers', (await toasts()).length > 0, JSON.stringify(await toasts()));
check(
  'and the door stays shut',
  (await page.evaluate((id) => window.__warehouse.doorOpen(id), walk.id)) === false,
);

// Positive control for all of the above: an unlocked doorway must offer a real verb,
// or "it never says OPEN" would be satisfied by a HUD that says nothing at all.
await pose(10, -0.8); // Office | Main Work Room
t = await prompt();
check('an unlocked doorway offers its action', /\[(E|F)\]/.test(t) && !/LOCKED/.test(t), t);
check('and reads CLOSE, because it starts open', /CLOSE/.test(t), t);
await page.keyboard.press('f');
await page.waitForTimeout(600);
check('the key closes it', (await page.evaluate(() => window.__warehouse.doorOpen('door:z-2:10'))) === false);
t = await prompt();
// The leaf moving is not a nearby change, so this only passes if the prompt's identity
// includes the door's own state. Without it the prompt keeps offering CLOSE forever.
check('and the prompt flips to OPEN', /OPEN/.test(t) && !/CLOSE/.test(t), t);
await page.keyboard.press('f');
await page.waitForTimeout(600);
check('and opens again', (await page.evaluate(() => window.__warehouse.doorOpen('door:z-2:10'))) === true);

console.log('\n=== BANKING PAST A RUNG ===');
await pose(wx, wz);
check(
  'and the pose is still the doorway',
  (await nearbyKind()) === 'door',
  String(await nearbyKind()),
);
check(
  'the room is still locked before',
  (await page.evaluate((id) => window.__warehouse.doorLock(id), walk.id)) !== null,
);
// $5,000 clears the Cleaning / Mod rung ($3,000) and the Storage one ($500) with it, so
// the ladder half does not care which doorway was walked.
await page.evaluate(() => {
  window.__engine.state.accounts.savings = 5000;
});
await page.waitForTimeout(1200);
const [wcx, wcz] = centreOf(walk.id);
const after = await page.evaluate(
  ([id, x, z]) => ({
    lock: window.__warehouse.doorLock(id),
    open: window.__warehouse.doorOpen(id),
    blocked: window.__warehouse.blockedAt(x, z),
  }),
  [walk.id, wcx, wcz],
);
check('the lock lifts on its own', after.lock === null);
check('and the door opens itself', after.open === true, `open=${after.open}`);
check('and the doorway becomes passable', after.blocked === false);
t = await prompt();
check('and the prompt stops lying about it', /OPEN|CLOSE/.test(t) && !/LOCKED/.test(t), t);

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);