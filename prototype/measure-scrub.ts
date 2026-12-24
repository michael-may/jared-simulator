/**
 * THROWAWAY MEASUREMENT (not a suite): what does a full clean actually COST, in the
 * per-region world T77 created?
 *
 * The user's symptom is "it really just doesn't feel like it's working at all after the water
 * step". Before arguing about tuning, get the numbers: how many engine ticks a clean buys at
 * each tier, how many pixels of mouse travel that is, and how long it takes against a stated
 * hand rate and the real wetness economy.
 *
 * Run: npx esbuild measure-scrub.ts --bundle --platform=node --outfile=/tmp/ms.mjs \
 *        --loader:.json=json && node /tmp/ms.mjs
 */
import { GameEngine, CLEAN_STEP, CLEAN_FOUL_FLOOR } from './src/engine/GameEngine';
import { foulOf, FOUL_REGIONS } from './src/engine/fouling';
import {
  SCRUB_PX_PER_TICK, WET_FILL_PER_SEC, WET_DRAIN_PER_SEC, SCRUB_DRY_FACTOR,
  wetFactor, stepWet,
} from './src/app/warehouse/station-rigs';

const line = (s = '') => console.log(s);
const pad = (s: string, n: number) => s.padEnd(n);

// ── 1. TICKS TO FLOOR, measured off the engine, not derived from CLEAN_STEP ─────────────
// A derived number would pass while the engine refused somewhere; the point of this file is to
// count what the engine actually does.
function ticksToFloor(tier: number): { perRegion: number[]; total: number } {
  const e = new GameEngine();
  e.state.phase = 'warehouse';
  const floor = CLEAN_FOUL_FLOOR[tier - 1];
  // A fresh engine has NO guns (`guns: []`), so the subject is built the way test-fouling.ts
  // builds one and pushed in. Reading `guns[0]` off a bare engine is undefined, not empty.
  const gun = {
    id: 'g1', name: 'Subject', contentId: 'mossberg_500', baseValue: 400, model: 'rifle',
    rust: 1, photo: null, x: 0, y: 0, z: 0,
    foul: { muzzle: 1, action: 1, stock: 1 },
  } as unknown as import('./src/engine/types').Gun;
  // ⚠ `cleanGun` REFUSES a gun that is not carried — `if (!gun || !gun.carried)`. Pushing one in
  // un-carried made every dispatch fail, and a measurement whose subject never moves reads as
  // "zero ticks needed", which is indistinguishable from "the gun is already clean".
  gun.carried = true;
  e.state.guns.push(gun);
  // ⚠ THE FLOOR COMES FROM THE ENGINE, not from `CLEAN_FOUL_FLOOR[tier-1]` in this file. The first
  // pass indexed the table by hand and reported 30 ticks for all three tiers, because every dispatch
  // went through `this.cleanFloor` — tier 1 — and the hand-picked floor was never used. The tier is
  // a function of SAVINGS (`clean2` 8000, `clean3` 20000), so savings drives it.
  e.state.accounts.savings = tier === 3 ? 25000 : tier === 2 ? 10000 : 0;
  if (e.cleanTier !== tier) throw new Error(`cleanTier is ${e.cleanTier}, wanted ${tier}`);
  const perRegion: number[] = [];
  for (const r of FOUL_REGIONS) {
    let n = 0;
    for (;;) {
      const before = foulOf(gun)[r];
      const res = e.dispatch({ type: 'cleanGun', id: gun.id, region: r });
      if (!res.ok || foulOf(gun)[r] === before) break;
      if (++n > 500) break; // a refusal loop would hang the measurement otherwise
    }
    perRegion.push(n);
  }
  return { perRegion, total: perRegion.reduce((a, b) => a + b, 0) };
}

line('══ 1. ENGINE TICKS TO REACH THE FLOOR (measured, not derived) ══');
for (let tier = 1; tier <= 3; tier++) {
  const { perRegion, total } = ticksToFloor(tier);
  line(`${pad('tier ' + tier + ' (floor ' + (CLEAN_FOUL_FLOOR[tier - 1] * 100) + '%)', 26)}` +
    `per region ${perRegion.join('/')}   TOTAL ${total} ticks`);
}
line();
line(`⚠ station-rigs.ts:25 still says "a filthy gun (rust 1.0) needs 17 ticks". ` +
  `That was true when one tick cleaned the WHOLE gun.`);

// ── 2. PIXELS, and therefore TIME, at a stated hand rate ────────────────────────────────
// The wetness is a multiplier on the player's OWN travel, so the cost of a tick in RAW pixels is
// SCRUB_PX_PER_TICK / wetFactor. Time is that over the hand rate.
//
// ⚠ The hand rate is an ASSUMPTION and is the one number here that is not measured. Three rates
// are printed rather than one so the conclusion does not hinge on picking the right one.
const RATES = [
  { hz: 900,  label: 'gentle  ~900 px/s' },
  { hz: 1800, label: 'brisk   ~1800 px/s' },
  { hz: 3200, label: 'vigorous ~3200 px/s' },
];

function secondsFor(ticks: number, rate: number, wetSeconds: number): number {
  // Phase A: wet. Phase B: dry, at SCRUB_DRY_FACTOR.
  const wetPxPerSec = rate * wetFactor(1);
  const dryPxPerSec = rate * wetFactor(0);
  const ticksWet = Math.min(ticks, (wetSeconds * wetPxPerSec) / SCRUB_PX_PER_TICK);
  const left = ticks - ticksWet;
  return wetSeconds * (ticksWet / ticks) + left * SCRUB_PX_PER_TICK / dryPxPerSec;
}

// Soaking and drying, measured off stepWet rather than guessed from the constants.
// ⚠ `stepWet(wetness, spraying, dt)` — the first argument is the WETNESS and the third is the
// elapsed time. Two earlier passes fed it a running clock as if it were the wetness and printed the
// loop variable as if it were a duration, which is how "soak 99 s / dry 0 s" came out of constants
// that plainly say 1.1 s and 5.6 s. Elapsed time is tracked separately from the value stepped.
function secondsToWet(target: number, spraying: boolean): number {
  const dt = 1 / 60;
  let w = spraying ? 0 : 1;
  let t = 0;
  while (spraying ? w < target : w > target) {
    w = stepWet(w, spraying, dt);
    t += dt;
    if (t > 999) break;
  }
  return t;
}
const soak = secondsToWet(1, true);
const dry = secondsToWet(0, false);
line();
line('══ 2. THE WET WINDOW ══');
line(`soak from 0 to 1: ${soak.toFixed(2)} s   (fill ${WET_FILL_PER_SEC}/s)`);
line(`dry from 1 to 0:  ${dry.toFixed(2)} s   (drain ${WET_DRAIN_PER_SEC}/s)`);
line(`a tick costs ${SCRUB_PX_PER_TICK} px wet, ${(SCRUB_PX_PER_TICK / wetFactor(0)).toFixed(0)} px dry ` +
  `(${(1 / wetFactor(0)).toFixed(2)}x)`);
line();

for (let tier = 1; tier <= 3; tier++) {
  const { total } = ticksToFloor(tier);
  line(`── tier ${tier}: ${total} ticks ──`);
  for (const r of RATES) {
    // The generous reading: the player holds F for the whole soak and then works the full dry
    // window before re-spraying. Anything less is worse than these numbers.
    const s = secondsFor(total, r.hz, dry);
    line(`   ${pad(r.label, 20)} ${s.toFixed(1)} s of continuous rubbing`);
  }
}

// ── 3. WHERE THE WORK ACTUALLY HAPPENS ──────────────────────────────────────────────────
line();
line('══ 3. SHARE OF THE WORK DONE DRY ══');
for (let tier = 1; tier <= 3; tier++) {
  const { total } = ticksToFloor(tier);
  for (const r of RATES) {
    const wetPxPerSec = r.hz * wetFactor(1);
    const ticksWet = Math.min(total, (dry * wetPxPerSec) / SCRUB_PX_PER_TICK);
    const share = ((total - ticksWet) / total) * 100;
    line(`${pad('tier ' + tier, 10)}${pad(r.label, 20)} ${share.toFixed(0)}% of the ticks land DRY`);
  }
}
line();
line(`⚠ A player who HOLDS F never sees the dry penalty at all — wetness only falls when F is up.`);
line(`  So the complaint "after the water step" means they released F, and then paid ` +
  `${(1 / wetFactor(0)).toFixed(2)}x for the rest of the gun.`);
// ── 4. WHAT EACH LEVER WOULD DO ────────────────────────────────────────────────────────
// Not a recommendation — a table, so the ruling is about numbers rather than adjectives. The tick
// counts are fixed by the engine (CLEAN_STEP and the tier floors); the three levers below are all
// in station-rigs.ts and none of them touch the fouling model.
line();
line('══ 4. SENSITIVITY (brisk 1800 px/s, spray once then work until dry) ══');
const CANDS: Array<[number, number, number, string]> = [
  [600, 0.18, 0.35, 'AS BUILT'],
  [400, 0.18, 0.35, 'cheaper ticks'],
  [600, 0.09, 0.35, 'wet lasts 2x'],
  [600, 0.18, 0.60, 'dry hurts less'],
  [400, 0.09, 0.60, 'all three'],
];
line(pad('variant', 20) + pad('t1 s', 8) + pad('t3 s', 8) + pad('t1 dry%', 10) + pad('t3 dry%', 10) + 'ticks');
for (const [px, drain, dryF, label] of CANDS) {
  const wf0 = dryF + (1 - dryF) * 0;
  const dryWindow = 1 / drain;
  const row = (ticks: number) => {
    const wetPerSec = 1800 * 1;
    const tw = Math.min(ticks, (dryWindow * wetPerSec) / px);
    const secs = dryWindow * (tw / ticks) + (ticks - tw) * px / (1800 * wf0);
    return { secs, dry: ((ticks - tw) / ticks) * 100 };
  };
  const a = row(30), c = row(51);
  line(pad(label, 20) + pad(a.secs.toFixed(1), 8) + pad(c.secs.toFixed(1), 8) +
    pad(a.dry.toFixed(0) + '%', 10) + pad(c.dry.toFixed(0) + '%', 10) + '30 / 51');
}
line();
line('⚠ The table assumes ONE spray. A player who HOLDS F never goes dry at all, which is the');
line('  structural problem underneath the tuning: the fluid has no cost, so holding F is always');
line('  correct and the dry penalty only ever punishes the player who released it.');
