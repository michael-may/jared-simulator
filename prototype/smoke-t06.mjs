// T06 smoke: "Outside Place" — approach escalation tiers, door interact, credits screen.
// Run from prototype/: node smoke-t06.mjs
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath: EXE,
  // audio: the drone needs an AudioContext; headless has no click for the gesture path
  args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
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
});
await sleep(800);
await ev(() => {
  window['__warehouse'].locked = true;
});

const doorState = async () =>
  ev(() => {
    const r = window['__warehouse'];
    return {
      hemi: r.hemi.intensity,
      bg: r.scene.background.getHex(),
      drone: r.droneGain ? r.droneGain.gain.value : null,
      near: r.nearby(window['__engine'].state),
    };
  });

// Poses are midpoints BETWEEN the tier radii, measured from the doorway itself
// (`doorPropAt`) — the tiers are measured from there, not from the interact point 1.2 m
// west of it. Posing off doorAt put "tier 2" at 5.7 m, i.e. tier 1, and the drone step
// read a correctly-silent drone. The front door also moved from the south wall to the east
// wall in the layout rework; every hardcoded coordinate this suite had predates that.
const poseTier = (i) =>
  ev(([tier]) => {
    const r = window['__warehouse'];
    const [t1, t2, t3] = r.doorTiers;
    // tier 0 = far, 1 = between t1 and t2, 2 = between t2 and t3, 3 = inside t3
    const d = tier === 0 ? t1 + 12 : tier === 1 ? (t1 + t2) / 2 : tier === 2 ? (t2 + t3) / 2 : t3 / 2;
    r.pos.x = r.doorPropAt[0] - d;
    r.pos.z = r.doorPropAt[1];
  }, [i]);

// 1. far from the door: calm baseline
await poseTier(0);
await sleep(400);
let far = await doorState();
step(
  'far: calm baseline',
  Math.abs(far.hemi - 1.0) < 0.01 && far.bg === 0x1a1d24,
  JSON.stringify({ hemi: far.hemi, bg: far.bg.toString(16) }),
);

// 2. tier 1 (<10m): flicker — hemi intensity varies over a couple of samples
await poseTier(1);
let tiers = [];
for (let i = 0; i < 8; i++) {
  tiers.push((await doorState()).hemi);
  await sleep(120);
}
const tier1Flickers = Math.max(...tiers) !== Math.min(...tiers);
step('tier 1: light flicker', tier1Flickers, `samples=${tiers.map((t) => t.toFixed(2)).join(',')}`);

// 3. tier 2 (<5.5m): red shift + drone ramping up
// (real players get the AudioContext from the pointer-lock click; here we call it directly)
await ev(() => window['__warehouse'].ensureAudio());
await poseTier(2);
await sleep(1500); // drone ramps with setTargetAtTime tau=0.4
let mid = await doorState();
step(
  'tier 2: red shift + drone',
  mid.bg !== 0x1a1d24 && mid.drone !== null && mid.drone > 0.02,
  `bg=${mid.bg.toString(16)} drone=${mid.drone?.toFixed(3)}`,
);
await page.screenshot({ path: '/tmp/t06-tier2.png' });

// 4. tier 3 (<3m): door becomes the interact target
await poseTier(3);
await sleep(400);
let close = await doorState();
step('tier 3: door interact target', close.near?.kind === 'outside', JSON.stringify(close.near));
await page.screenshot({ path: '/tmp/t06-tier3.png' });

// 5. walking through beats the game -> credits screen (engine command is the E-press path)
await ev(() => window['__engine'].dispatch({ type: 'exitOutside' }));
await sleep(600);
let phase = await ev(() => window['__engine'].state.phase);
step('exitOutside -> credits phase', phase === 'credits', `phase=${phase}`);
const h1 = await page.locator('app-credits h1').textContent();
step('credits screen: YOU WON', /YOU WON/.test(h1 ?? ''), (h1 ?? '').trim());
await page.screenshot({ path: '/tmp/t06-credits.png' });

// 6. simulation frozen in credits (tick early-return)
const e0 = await ev(() => window['__engine'].state.elapsedMs);
await sleep(600);
const e1 = await ev(() => window['__engine'].state.elapsedMs);
step('clock frozen in credits', e0 === e1, `delta=${e1 - e0}`);

// 7. back to menu works
await page.locator('app-credits button').click();
await sleep(400);
phase = await ev(() => window['__engine'].state.phase);
step('credits -> menu', phase === 'menu', `phase=${phase}`);

await browser.close();
const failed = report.steps.filter((st) => !st.pass);
process.exit(failed.length ? 1 : 0);
