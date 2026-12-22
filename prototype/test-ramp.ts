/**
 * Ramp audit: does climbing the slot ladder actually buy more money at more risk?
 * Run from prototype/:
 *   npx esbuild test-ramp.ts --bundle --platform=node --format=esm --outfile=test-ramp.mjs \
 *     --loader:.json=json && node test-ramp.mjs
 *
 * This is a MEASUREMENT, not a pass/fail suite — it prints what the shipped price walk
 * actually does per asset, driven through the real engine (`clock.onTick`, not a copy of
 * `updatePrices`), because the authored `volatility` numbers are only a fraction of the
 * risk an asset carries: a flat shock term applies to all five regardless of volatility.
 *
 * The design intent being checked (user, 2026-12-22): higher rungs should pay more AND
 * risk more. Two things can defeat that —
 *   1. a zero-drift walk, where a higher-volatility asset pays nothing extra on average
 *      and in fact bleeds faster geometrically;
 *   2. a shock term not scaled by volatility, which flattens the risk ladder the content
 *      file claims to draw.
 */
import { GameEngine } from './src/engine/GameEngine';
import investables from './src/assets/game/investables.json';
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};

interface Row {
  sym: string;
  n: number;
  mean: number;
  std: number;
  logMean: number;
  p05: number;
  worst: number;
  drag: number;
}

/** One long run of the shipped walk. Returns per-asset statistics. */
function run(minutes: number): Map<string, Row> {
  const eng = new GameEngine();
  const s = eng.state;
  // Bills would fire through a 50-game-day run and kick the player out mid-measurement.
  for (const e of s.scheduled) e.nextFireMs += 1e13;
  s.accounts.brokerage = 1_000_000;
  // tick() returns above the simulation for menu/gameover/credits, and a fresh engine is
  // in 'menu' — so without this the clock never advances and nothing is measured at all.
  s.phase = 'trading';
  s.deskOpen = true;
  s.slots[0] = s.assets[0].symbol; // deskLive needs a listed asset or the clock is frozen

  const start = new Map(s.assets.map((a) => [a.symbol, a.price]));
  const seen = new Map<string, { prev: number; rets: number[] }>();
  for (const a of s.assets) seen.set(a.symbol, { prev: a.price, rets: [] });

  // One market minute per 1,000 ms of elapsed time at timeScale 1 (GAME_MINUTE_MS /
  // INGAME_SPEED), and `updatePrices` runs once per minute boundary while the session
  // is open — so most of these minutes correctly produce no move at all.
  for (let i = 0; i < minutes; i++) {
    eng.clock.onTick?.(1000);
    for (const a of s.assets) {
      const r = seen.get(a.symbol)!;
      if (a.price !== r.prev) {
        r.rets.push(a.price / r.prev - 1);
        r.prev = a.price;
      }
    }
  }

  const out = new Map<string, Row>();
  for (const a of s.assets) {
    const { rets } = seen.get(a.symbol)!;
    const n = rets.length;
    const mean = rets.reduce((x, y) => x + y, 0) / n;
    const sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / n);
    const logMean = rets.reduce((x, y) => x + Math.log(1 + y), 0) / n;
    const sorted = [...rets].sort((x, y) => x - y);
    out.set(a.symbol, {
      sym: a.symbol,
      n,
      mean,
      std: sd,
      logMean,
      p05: sorted[Math.floor(n * 0.05)],
      worst: sorted[0],
      drag: a.price / (start.get(a.symbol) as number) - 1,
    });
  }
  return out;
}

// Horizon matters: the walk is multiplicative with negative geometric drift, so a very long
// run drives every asset to the 0.01 floor and the statistics start measuring the clamp
// rather than the market. A trading day is ~390 minutes; a week of sessions ~3,000.
const MINUTES = Number(process.argv[2] ?? 3_000);
const rows = run(MINUTES);
const order = [...rows.values()];

const pct = (x: number) => `${(x * 100).toFixed(3)}%`;
console.log(`\nShipped price walk over ${MINUTES} market minutes (real engine, untraded)\n`);
console.log(
  'SYM    moves   mean/tick    std/tick   log-drift/tick   worst tick   price drift',
);
for (const r of order) {
  console.log(
    `${r.sym.padEnd(6)} ${String(r.n).padStart(6)}   ${pct(r.mean).padStart(9)}  ` +
      `${pct(r.std).padStart(9)}   ${pct(r.logMean).padStart(14)}   ` +
      `${pct(r.worst).padStart(10)}   ${pct(r.drag).padStart(10)}`,
  );
}

// Authored volatility, for the comparison line below.
const authored = new Map(
  (investables as unknown as { symbol: string; volatility: number }[]).map((d) => [
    d.symbol,
    d.volatility,
  ]),
);

console.log('\nAuthored volatility vs the risk the walk actually delivers:');
for (const r of order) {
  const v = authored.get(r.sym) ?? 0;
  // The vol term alone would give std = v/sqrt(3) for a uniform[-v,v] draw; anything above
  // that is the shock term, which is NOT scaled by volatility.
  const volOnly = v / Math.sqrt(3);
  const shockShare = r.std > volOnly ? 1 - (volOnly * volOnly) / (r.std * r.std) : 0;
  console.log(
    `${r.sym.padEnd(6)} authored ${v.toFixed(2)}   own-vol std ${pct(volOnly)}   ` +
      `actual std ${pct(r.std)}   shock is ${(shockShare * 100).toFixed(0)}% of the variance`,
  );
}
/**
 * Can the player actually make money? Buys one share of each asset at the open of a session
 * and holds it for N market minutes, repeated, reporting the MEDIAN outcome. Median over mean
 * because the walk is multiplicative: the mean is dragged by the few runs that ride a shock up,
 * and the median is what a typical player sees.
 */
function hold(minutes: number, reps: number): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (let r = 0; r < reps; r++) {
    const eng = new GameEngine();
    const s = eng.state;
    for (const e of s.scheduled) e.nextFireMs += 1e13;
    s.phase = 'trading';
    s.deskOpen = true;
    s.slots[0] = s.assets[0].symbol;
    const start = new Map(s.assets.map((a) => [a.symbol, a.price]));
    for (let i = 0; i < minutes; i++) eng.clock.onTick?.(1000);
    for (const a of s.assets) {
      const pct = (a.price / (start.get(a.symbol) as number) - 1) * 100;
      const arr = out.get(a.symbol) ?? [];
      arr.push(pct);
      out.set(a.symbol, arr);
    }
  }
  return out;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const q = (xs: number[], f: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * f))];
};

/**
 * The design intent is a MIX, not a line (user, 2026-12-22): the riskier rung has the highest
 * POSSIBLE return, the safest has the highest LIKELIHOOD of a return. So the median alone cannot
 * grade it — this reports the hit rate (how often you come out ahead at all) against the tails
 * (how big the best and worst cases get).
 */
console.log('\nBuy-and-hold one share, 600 runs — hit rate against the tails:');
for (const days of [1, 5]) {
  const res = hold(630 * days, 600);
  console.log(`  after ${days} session-day${days > 1 ? 's' : ''}`);
  console.log('    SYM      hit%    p10     median    p90     best');
  for (const [k, v] of res) {
    const hit = (v.filter((x) => x > 0).length / v.length) * 100;
    console.log(
      `    ${k.padEnd(6)} ${hit.toFixed(0).padStart(4)}%  ` +
        `${q(v, 0.1).toFixed(1).padStart(6)}%  ${median(v).toFixed(1).padStart(6)}%  ` +
        `${q(v, 0.9).toFixed(1).padStart(6)}%  ${Math.max(...v).toFixed(0).padStart(6)}%`,
    );
  }
}

/**
 * Can the player climb out of the back rent? Savings starts at -STARTING_DEBT ($2,000) and
 * `cashOut` is its only writer, so rung 2 needs 3x the $1,000 seed: $3,000 liquid. This holds
 * the rung-1 asset and reports how many sessions until a majority of runs get there — the
 * progression gate the whole first act is built on.
 */
function timeToTarget(target: number, reps: number): string {
  const parts: string[] = [];
  for (const days of [5, 10, 20, 35]) {
    const res = hold(630 * days, reps);
    const [sym, v] = [...res.entries()][0];
    const hit = (v.filter((x) => x >= (target - 1) * 100).length / v.length) * 100;
    parts.push(`${days}d ${hit.toFixed(0)}%`);
  }
  return parts.join('   ');
}
console.log('\nRung 1 (MOD) holding, fraction of runs that reach 3x the seed:');
console.log('  ' + timeToTarget(3, 400));
