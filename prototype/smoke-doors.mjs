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
 * Doors — the fast one. Geometry only: no walking.
 *
 * Split out of smoke-t01 because that suite is ~2 minutes of held keys under
 * swiftshader, and none of what a door needs is a walking question. A leaf's
 * orientation, its sign faces, its swing and its collider are all readable the
 * instant the scene builds, so this runs in about the time smoke-t01 spends
 * booting.
 *
 * The rule this suite follows: assert the collider with `blockedAt()` rather
 * than by walking into it. Walking proves the player arrived; querying proves
 * the wall is there — and it can be sampled across the full doorway instead of
 * at whichever point the walk happened to stop.
 *
 * Savings is pushed past the top room rung before anything is measured. Since the
 * savings ladder landed, a doorway below its threshold is locked AND shut, and a
 * locked door refuses the toggle — so a run at default savings leaves half the
 * building unmeasurable and every geometry check reading a swung-open slab. The
 * ladder itself is asserted in smoke-t14; this suite only needs the geometry, so
 * it removes the lock rather than working around it.
 */
const browser = await chromium.launch({
  executablePath: EXE,
  args: ['--use-gl=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('http://localhost:4321', { waitUntil: 'networkidle' });
await page.waitForTimeout(8000);
await page.evaluate(() => window.__engine.dispatch({ type: 'newGame', slot: 0 }));
await page.waitForTimeout(600);
await page.evaluate(() => window.__engine.dispatch({ type: 'debugUnlockWarehouse' }));
await page.waitForTimeout(300);
await page.evaluate(() => window.__engine.dispatch({ type: 'goToWarehouse' }));
await page.waitForTimeout(6000);
// Past every room rung, so no doorway is locked and every leaf answers the key.
await page.evaluate(() => {
  window.__engine.state.accounts.savings = 99999;
});
await page.waitForTimeout(2000);

const DOORS = await page.evaluate(() => window.__warehouse.doorState());

console.log('\n=== LEAVES ===');
check('a door in every doorway', DOORS.length === 6, `${DOORS.length} leaves`);
check(
  'an unlocked doorway starts OPEN — you do not open a door you are allowed through',
  DOORS.every((d) => d.open && d.t === 1),
  JSON.stringify(DOORS.filter((d) => !(d.open && d.t === 1)).map((d) => `${d.id} t=${d.t}`)),
);

// Every leaf is measured in the shut state: an open leaf's world AABB is a slab
// swung into the room, so "spans its wall" reads false on a door that is merely
// open. Close them all through the real key path first.
const TOGGLE_ALL = async () => {
  await page.evaluate(async () => {
    for (const d of window.__warehouse.doorState()) {
      // Stand 1.5 m off the wall on the low side: x/z straight from the door's own
      // axis, not from a shared "along/across" pair — mixing those up left the
      // player inside a wall for five of the six doors and the toggles no-oped.
      window.__warehouse.pos.set(
        d.axis === 'x' ? d.plane - 1.5 : d.at,
        0,
        d.axis === 'x' ? d.at : d.plane - 1.5,
      );
      await new Promise((r) => setTimeout(r, 250));
      window.__warehouse.toggleDoor();
      await new Promise((r) => setTimeout(r, 700));
    }
  });
};
await TOGGLE_ALL();
const SHUT = await page.evaluate(() => window.__warehouse.doorState());
check('and the key closes every leaf', SHUT.every((d) => !d.open && d.t === 0),
  JSON.stringify(SHUT.filter((d) => d.open).map((d) => d.id)));

// A leaf cut along the wrong axis still opens and still collides, so every walk
// test passes while the door stands through the wall. This is the only check
// that catches it. doorState() already reports [along, across] in the leaf's
// own terms, so both axes are the same pair of indices for every door — do not
// re-derive them from `axis` here (that is how this suite first got it wrong).
for (const d of SHUT) {
  const along = d.max[0] - d.min[0];
  const across = d.max[1] - d.min[1];
  check(`${d.id} spans its wall`, along > 1.5 && across < 0.3, `along ${along.toFixed(2)} across ${across.toFixed(2)}`);
}

console.log('\n=== COLLIDERS (queried, not walked) ===');
const blockShut = await page.evaluate(() =>
  window.__warehouse.doorState().map((d) => ({
    id: d.id,
    centre: window.__warehouse.blockedAt(d.axis === 'x' ? d.plane : d.at, d.axis === 'x' ? d.at : d.plane),
  })),
);
check('a closed leaf blocks the middle of its doorway', blockShut.every((d) => d.centre),
  blockShut.filter((d) => !d.centre).map((d) => d.id).join(', ') || 'none');

// Open them again, through the same real key path.
await TOGGLE_ALL();
const passable = await page.evaluate(() =>
  window.__warehouse.doorState().map((d) => {
    // Sample across the opening and find the widest contiguous clear run. Not
    // "every point clear": an open leaf's collider is the world AABB of a slab
    // swung ~99 degrees, which conservatively clips the doorway edge near the
    // hinge. What matters is that a passage wider than the player survives.
    const pts = [];
    for (let s = -0.8; s <= 0.801; s += 0.2) {
      pts.push(
        d.axis === 'x'
          ? window.__warehouse.blockedAt(d.plane, d.at + s)
          : window.__warehouse.blockedAt(d.at + s, d.plane),
      );
    }
    let run = 0;
    let best = 0;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i]) { run = 0; continue; }
      run += 0.2;
      best = Math.max(best, i === 0 ? 0.2 : run);
    }
    return { id: d.id, open: d.open, passage: +best.toFixed(2) };
  }),
);
check(
  'an open leaf leaves a passage wider than the player (0.8 m)',
  passable.every((d) => d.open && d.passage >= 0.8),
  JSON.stringify(passable.filter((d) => !d.open || d.passage < 0.8)),
);

console.log('\n=== SWING ===');
const restAll = await page.evaluate(() => window.__warehouse.doorState().map((d) => ({ id: d.id, t: d.t })));
check('doors rest at both ends', restAll.every((d) => d.t === 0 || d.t === 1), JSON.stringify(restAll));

const swing = await page.evaluate(async () => {
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  const settled = async (id) => {
    // Wait for the swing to actually finish. A fixed sleep is a flake waiting to
    // happen: under swiftshader one measurement caught the leaf at t=0.68 and
    // failed a door that was swinging perfectly.
    for (let i = 0; i < 40; i++) {
      const d = window.__warehouse.doorState().find((x) => x.id === id);
      if (!d.open || d.t === 1) return d;
      await settle(100);
    }
    return window.__warehouse.doorState().find((x) => x.id === id);
  };
  const shut = async () => {
    // The collider pass above leaves every leaf open, so shut this one first:
    // without this the first toggle below CLOSES it and both measurements read
    // a door that never moved.
    const d = window.__warehouse.doorState().find((x) => x.id === 'door:z-2:10');
    if (d.open) {
      window.__warehouse.toggleDoor();
      await settle(700);
    }
  };
  const out = [];
  for (const side of ['in', 'out']) {
    const p = side === 'in' ? [10, -0.5] : [10, -3.5];
    window.__warehouse.pos.set(p[0], 0, p[1]);
    await settle(300);
    await shut();
    window.__warehouse.toggleDoor();
    const s = await settled('door:z-2:10');
    out.push({ side, t: s.t, min: s.min, max: s.max });
    await shut();
  }
  return out;
});
// "Away" is judged by where the leaf's MIDDLE ends up, relative to the wall
// plane (z=-2), not by its extremes: the AABB of the swung slab always reaches
// back to the hinge, so max/min straddle the plane even on a clean swing. From
// z=-0.5 the leaf must land north of the wall; from z=-3.5, south of it. Never
// a swing that opens towards whoever is opening it.
const mid = (s) => (s.min[1] + s.max[1]) / 2;
check(
  'office door swings away from whoever opens it',
  swing[0].t === 1 && mid(swing[0]) < -2 && swing[1].t === 1 && mid(swing[1]) > -2,
  JSON.stringify(swing.map((s) => ({ t: s.t, mid: mid(s).toFixed(2) }))),
);

console.log('\n=== SIGNAGE ===');
const SIGNS = await page.evaluate(() => window.__warehouse.doorSigns());
check('signed on both faces', DOORS.every((d) => SIGNS.filter((s) => s.id === d.id).length === 2),
  `${SIGNS.length} plates for ${DOORS.length} doorways`);
// A plate naming the room it is mounted in tells you where you already are.
// Keyed BY FACE, not as a pair of names. Comparing the two texts as a sorted
// set cannot see a reversed pairing: swapping which face says what leaves the
// set identical, so the assertion passed while the code was broken. Side 0 is
// the low side of the doorway and must name the room on the HIGH side.
const expect = {
  'door:z-2:-11': { 0: 'Loading Dock', 1: 'Storage' },
  'door:z-2:-1': { 0: 'Main Work Room', 1: 'Photo Room' },
  'door:z-2:10': { 0: 'Main Work Room', 1: 'Office' },
  'door:x-5:5': { 0: 'Main Work Room', 1: 'Loading Dock' },
  'door:z12:0': { 0: 'Cleaning / Mod', 1: 'Main Work Room' },
  'door:z12:12': { 0: 'Outgoing (sale floor)', 1: 'Main Work Room' },
};
for (const [id, faces] of Object.entries(expect)) {
  for (const [side, want] of Object.entries(faces)) {
    const got = SIGNS.find((s) => s.id === id && s.side === +side)?.text;
    check(`${id} face ${side} names the room beyond`, got === want, `got ${got}`);
  }
}

await browser.close();
console.log('\n' + (fails === 0 ? 'ALL DOOR TESTS PASS' : `${fails} FAILURES`));
process.exit(fails ? 1 : 0);