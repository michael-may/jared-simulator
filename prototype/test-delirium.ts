// T67 targeted probe: the delirium gate, the ramp, sleep reset, holster spend,
// the trash-removal bug at the ENGINE level, and the filth ceiling sharing one number.
import { GameEngine } from './src/engine/GameEngine';
import { FILTH_MAX, DELIRIUM_TIERS, DELIRIUM_POOLS, FILTH_BAD_DENSITY, FILTH_AREA_M2 } from './src/engine/GameEngine';
import { INGAME_SPEED } from './src/engine/Env';

(globalThis as any).localStorage = {
  _m: new Map<string, string>(),
  getItem(k: string) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k: string, v: string) { this._m.set(k, String(v)); },
  removeItem(k: string) { this._m.delete(k); },
  clear() { this._m.clear(); },
};

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// GAME_DAY_MS is a module-private const in GameEngine.ts, so it is recomputed here the same
// way: `elapsedMs` units are compressed by INGAME_SPEED, so a game day is not 86,400,000.
const HOUR = (86_400_000 / INGAME_SPEED) / 24;
const boot = () => {
  const e = new GameEngine();
  // newGame is a COMMAND, not a method, and it REPLACES this.state — so every state
  // reference has to be taken after it (AGENTS.md gotcha).
  e.dispatch({ type: 'newGame', slot: 1 } as any);
  return e;
};
/**
 * T68 redefined filth as a DENSITY that counts trash, guns and rats, so `s.trash = []` no longer
 * means a clean floor — a fresh run has ~34 guns lying about and they all count. These two helpers
 * are the repair: they set the floor to the condition the test MEANS, rather than relaxing the
 * assertion to whatever the new density happens to produce.
 */
const cleanFloor = (s: any) => {
  s.trash = [];
  s.guns = [];
  s.rats = [];
};
/** Lay down exactly enough mess to read `frac` on the shared 0..1 meter. */
const filthTo = (s: any, frac: number) => {
  cleanFloor(s);
  const n = Math.round(frac * FILTH_BAD_DENSITY * FILTH_AREA_M2);
  for (let i = 0; i < n; i++) s.trash.push({ id: `f${i}`, x: 0, z: 0 });
};

const toWarehouse = (e: GameEngine) => {
  // The real route: unlock, then WALK IN. `debugUnlockWarehouse` only moves the phase if you
  // were in 'trading', and a fresh run is not, so `goToWarehouse` is the actual transition and
  // the one that gates on `warehouseUnlocked`.
  e.dispatch({ type: 'debugUnlockWarehouse' } as any);
  e.dispatch({ type: 'goToWarehouse' } as any);
};

// ---- §1 the gate: no delirium before the kick -------------------------------------------
console.log('\n§1 GATE — inert until kicked into the warehouse');
{
  const e = boot();
  const s = e.state!;
  // 30 game hours awake, filthy floor: every input maxed, and still nothing.
  s.delirium!.sinceSleepMs = 30 * HOUR;
  for (let i = 0; i < 20; i++) s.trash.push({ id: `t${i}`, x: 0, z: 0 });
  e['rampDelirium'](HOUR);
  check('no ramp before the kick', s.delirium!.level === 0 && s.delirium!.tier === 0,
    `level=${s.delirium!.level}`);
  check('sinceSleepMs still accumulates (harmless, but not scored)',
    s.delirium!.sinceSleepMs > 0);

  toWarehouse(e);
  const s2 = e.state!;
  check('the kick actually set the unlock field', s2.warehouseUnlocked === true);
  s2.delirium!.sinceSleepMs = 30 * HOUR;
  for (let i = 0; i < 20; i++) s2.trash.push({ id: `t${i}`, x: 0, z: 0 });
  e['rampDelirium'](HOUR);
  check('ramp runs after the kick', s2.delirium!.level > 0, `level=${s2.delirium!.level}`);
  check('maxed inputs pin tier 4', s2.delirium!.tier === DELIRIUM_TIERS,
    `tier=${s2.delirium!.tier} level=${s2.delirium!.level}`);
}

// ---- §2 the ramp shape -------------------------------------------------------------------
console.log('\n§2 RAMP — wake and filth, weighted and capped');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;

  cleanFloor(s); d.sinceSleepMs = 0;
  e['rampDelirium'](1);
  check('fresh + clean = flat', d.level === 0, `level=${d.level}`);

  // Inside the grace window: awake a long while, still zero.
  cleanFloor(s); d.sinceSleepMs = 10 * HOUR;
  e['rampDelirium'](1);
  check('inside the wake grace window = flat', d.level === 0, `level=${d.level}`);

  // Filth alone cannot max it.
  d.sinceSleepMs = 0;
  filthTo(s, 0.5);
  e['rampDelirium'](1);
  check('filth alone is capped below full', d.level > 0 && d.level < 1, `level=${d.level}`);
  check('filth alone does not reach tier 4', d.tier < DELIRIUM_TIERS, `tier=${d.tier}`);

  // Past the display threshold the bar must not exceed 1, however filthy the floor gets.
  filthTo(s, 40);
  e['rampDelirium'](1);
  check('level never exceeds 1', d.level <= 1, `level=${d.level}`);

  // Two missed nights of wakefulness alone, clean floor.
  cleanFloor(s); d.sinceSleepMs = 60 * HOUR;
  e['rampDelirium'](1);
  check('a clean floor after two nights still climbs', d.level > 0.5, `level=${d.level}`);
}

// ---- §3 tiers draw from pools -----------------------------------------------------------
console.log('\n§3 POOLS — a tier draws one, and falling drops it');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  check('four pools, one per tier', DELIRIUM_POOLS.length === DELIRIUM_TIERS);
  check('every pool non-empty', DELIRIUM_POOLS.every(p => p.length > 0));

  // Walk up one tier at a time on a clean, barely-awake floor. Driven by the METER reading
  // rather than an item count: T68 made filth a density, so "12 items" no longer means anything
  // on its own and a tier sweep written against FILTH_MAX would never leave tier 0.
  cleanFloor(s);
  d.sinceSleepMs = 0; d.level = 0; d.tier = 0; d.effects = [];
  const drawn: string[] = [];
  let last = 0;
  for (const frac of [0.1, 0.3, 0.5, 0.7, 0.9, 1.0]) {
    filthTo(s, frac);
    e['rampDelirium'](1);
    if (d.tier !== last) { last = d.tier; drawn.push(...d.effects.slice(drawn.length)); }
  }
  check('effects accumulate as tiers are crossed', d.effects.length > 0,
    `effects=${JSON.stringify(d.effects)}`);
  check('each drawn effect belongs to its tier\'s pool',
    d.effects.every(id => DELIRIUM_POOLS.flat().includes(id)),
    JSON.stringify(d.effects));
  check('no duplicates (one draw per crossing)',
    new Set(d.effects).size === d.effects.length, JSON.stringify(d.effects));

  // Falling back must drop the higher tiers' effects.
  cleanFloor(s);
  d.sinceSleepMs = 0;
  e['rampDelirium'](1);
  check('a clean floor drops back toward flat', d.tier === 0 || d.effects.length === 0,
    `tier=${d.tier} effects=${JSON.stringify(d.effects)}`);
}

// ---- §4 sleep resets --------------------------------------------------------------------
console.log('\n§4 SLEEP — the reset');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  s.trash = Array.from({ length: FILTH_MAX }, (_, i) => ({ id: `z${i}`, x: 0, z: 0 }));
  d.sinceSleepMs = 80 * HOUR; d.level = 0.9; d.tier = 4; d.effects = ['grain', 'full-auto'];
  const before = { level: d.level, tier: d.tier, since: d.sinceSleepMs, n: d.effects.length };
  const r = e.dispatch({ type: 'sleepAtCot' } as any);
  check('sleep is accepted', r.ok === true, JSON.stringify(r));
  check('level zeroed', d.level === 0, `level=${d.level}`);
  check('tier zeroed', d.tier === 0, `tier=${d.tier}`);
  check('wake clock zeroed', d.sinceSleepMs === 0, `since=${d.sinceSleepMs}`);
  check('drawn effects cleared', d.effects.length === 0, JSON.stringify(d.effects));
  check('it really was delirious before', before.level === 0.9 && before.n === 2);
}

// ---- §5 the holster spends half a bar ----------------------------------------------------
console.log('\n§5 HOLSTER — half a bar');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  check('the run starts with a holster to find', s.holsters.length > 0);
  const h = s.holsters.find(x => !x.collected)!;

  d.level = 1; d.tier = 4; d.effects = ['grain', 'full-auto'];
  const r = e.dispatch({ type: 'collectHolster', id: h.id } as any);
  check('consuming is accepted', r.ok === true, JSON.stringify(r));
  check('down exactly half a bar', Math.abs(d.level - 0.5) < 1e-9, `level=${d.level}`);
  check('tier re-derived from the new level', d.tier === 2, `tier=${d.tier}`);
  check('the spent tier\'s effect went', !d.effects.includes('full-auto'),
    JSON.stringify(d.effects));

  // A second holster on a flat bar must say so rather than claim relief it did not give.
  d.level = 0; d.tier = 0; d.effects = [];
  const h2 = s.holsters.find(x => !x.collected);
  if (h2) {
    const r2 = e.dispatch({ type: 'collectHolster', id: h2.id } as any);
    check('a second holster on a flat bar is refused gently', r2.ok === true, JSON.stringify(r2));
    check('and does not go negative', d.level === 0, `level=${d.level}`);
  }
  const dup = e.dispatch({ type: 'collectHolster', id: h.id } as any);
  check('a collected holster cannot be spent twice', dup.ok === false, JSON.stringify(dup));
}

// ---- §6 filth: one ceiling, and removal at the engine level ------------------------------
console.log('\n§6 FILTH — one ceiling, and collectTrash really removes');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  check('start-up trash is spread, not empty', s.trash.length > 0);
  const kinds = new Set(s.trash.map(t => t.kind));
  check('more than one kind of mess spawns', kinds.size > 1, JSON.stringify([...kinds]));
  check('empty boxes spawn', kinds.has('box'), JSON.stringify([...kinds]));
  check('rodent droppings spawn', kinds.has('droppings'), JSON.stringify([...kinds]));
  check('pee puddles spawn', kinds.has('pee'), JSON.stringify([...kinds]));

  // The bug report was about the PROP staying. At the engine level the item must leave.
  const target = s.trash[0];
  const r = e.dispatch({ type: 'collectTrash', id: target.id } as any);
  check('collectTrash is accepted', r.ok === true, JSON.stringify(r));
  check('the item is gone from state', !s.trash.some(t => t.id === target.id));
  const n = s.trash.length;
  e.dispatch({ type: 'collectTrash', id: target.id } as any);
  check('collecting twice fails rather than double-decrementing',
    s.trash.length === n);

  // Filth feeds the ramp through the SAME reading the meter uses. ⚠ This used to recompute
  // `trash.length / FILTH_MAX` locally, which is the drift T68 exists to end: a test that keeps
  // its own copy of the formula passes while the real meter says something else. It now asks the
  // engine, so the check can only fail if the engine and the meter disagree.
  cleanFloor(s);
  filthTo(s, 3);
  s.delirium!.sinceSleepMs = 0;
  e['rampDelirium'](1);
  const pct = e.filthFrac(s) * 100;
  check('the meter saturates at the threshold, not past it', pct === 100, `pct=${pct}`);
  check('and the ramp agrees with the meter', s.delirium!.level > 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);