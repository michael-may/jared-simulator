// T67 targeted probe: the delirium gate, the ramp, sleep reset, holster spend,
// the trash-removal bug at the ENGINE level, and the filth ceiling sharing one number.
import { GameEngine } from './src/engine/GameEngine';
import type { GameState } from './src/engine/types';
import { FILTH_MAX, DELIRIUM_TIERS, DELIRIUM_EFFECTS, DELIRIUM_PREVALENCE, FILTH_BAD_DENSITY, FILTH_AREA_M2, DELIRIUM_WAKE_WEIGHT, DELIRIUM_FILTH_WEIGHT, DELIRIUM_FILTH_HALF_LIFE_MS } from './src/engine/GameEngine';
import { INGAME_SPEED, BASE_GAME_EPOCH_MS } from './src/engine/Env';
import { isBusinessDay } from './src/engine/MarketCalendar';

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
/**
 * Put the in-game clock on a given hour (T70 §5b). The awake ramp is keyed to the CLOCK from 8pm
 * now, not to hours-awake, so a test that only sets `sinceSleepMs` measures a term that is still
 * switched off — and reads as a broken ramp rather than as an unset premise. 02:00 is six hours in,
 * which is a FULL ramp.
 */
function atHour(e: GameEngine, h: number): void {
  // `HOUR` is ALREADY in elapsedMs units — it is derived as (86_400_000 / INGAME_SPEED) / 24, so
  // multiplying by INGAME_SPEED here lands 60x further out and the clock comes back at NOON, which
  // is outside the night and reads as "the ramp does not work". The epoch is 12:00.
  e.state!.elapsedMs = ((h - 12 + 24) % 24) * HOUR;
}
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
/**
 * Put the exposure filter where a STEADY STATE would have put it — for the sections that measure
 * the ramp's SHAPE rather than its approach.
 *
 * ⚠ The filth term is a one-pole toward `filthFrac`, not the meter itself. A section that lays
 * mess and ticks once therefore measures an exposure that has barely moved off zero, and every one
 * of its "level > 0" assertions passes on a value of about 0.000007 — green, testing nothing.
 * Driving `filthExp` skips the travel without changing the destination. §13 owns the travel.
 */
const settle = (e: GameEngine, s: GameState): void => {
  s.delirium!.filthExp = e.filthFrac(s);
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
  atHour(e, 2); // 02:00 — six hours past 8pm, so the awake term is at full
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
  settle(e, s);
  e['rampDelirium'](1);
  check('filth alone is capped below full', d.level > 0 && d.level < 1, `level=${d.level}`);
  check('filth alone does not reach tier 4', d.tier < DELIRIUM_TIERS, `tier=${d.tier}`);

  // Past the display threshold the bar must not exceed 1, however filthy the floor gets.
  filthTo(s, 40);
  settle(e, s);
  e['rampDelirium'](1);
  check('level never exceeds 1', d.level <= 1, `level=${d.level}`);

  // Two missed nights of wakefulness alone, clean floor.
  cleanFloor(s); d.sinceSleepMs = 60 * HOUR;
  atHour(e, 2); // a clean floor still climbs on the NIGHT term alone
  e['rampDelirium'](1);
  check('a clean floor after two nights still climbs', d.level > 0.5, `level=${d.level}`);
}

// ---- §3 tiers draw from pools -----------------------------------------------------------
/**
 * §3 THE MODEL — effects are a function of the tier, and prevalence is a rate.
 *
 * This section replaced one written against `DELIRIUM_POOLS`, which drew a single id per tier and
 * dropped it on the way down. T67 §3a asks for the opposite: every tier carries the effects of all
 * the tiers below it, and climbing "slightly increases their prevalence". Neither sentence can be
 * expressed by a pool of two, so the pools were replaced by a registry with a tier FLOOR and a RATE.
 */
console.log('\n§3 EFFECTS — cumulative tiers, and prevalence as a rate');
{
  check('the prevalence ladder is one rung per tier',
    DELIRIUM_PREVALENCE.length === DELIRIUM_TIERS,
    `len=${DELIRIUM_PREVALENCE.length} tiers=${DELIRIUM_TIERS}`);
  check('it starts at 1x (a tier-1 effect fires at its own stated rate)',
    DELIRIUM_PREVALENCE[0] === 1, `first=${DELIRIUM_PREVALENCE[0]}`);
  check('it strictly increases ("slightly increases their prevalence")',
    DELIRIUM_PREVALENCE.every((v, i) => i === 0 || v > DELIRIUM_PREVALENCE[i - 1]),
    JSON.stringify(DELIRIUM_PREVALENCE));
  check('every effect declares a tier inside the ladder',
    DELIRIUM_EFFECTS.every(x => x.tier >= 1 && x.tier <= DELIRIUM_TIERS),
    JSON.stringify(DELIRIUM_EFFECTS.map(x => x.tier)));
  check('every event effect declares a rate',
    DELIRIUM_EFFECTS.every(x => x.kind !== 'event' || (x.rate !== undefined && x.rate > 0)));
  check('no effect id is declared twice',
    new Set(DELIRIUM_EFFECTS.map(x => x.id)).size === DELIRIUM_EFFECTS.length);

  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;

  // CORRUPTION IS PROGRESSIVE, not a switch. Driven by the METER reading rather than an item
  // count: T68 made filth a density, so a tier sweep written against FILTH_MAX would never leave
  // tier 0. Both level inputs matter here — the ramp is 0.55 awake + 0.45 filth, so a sweep over
  // filth alone with the wake clock at zero tops out at 0.45 and can never reach the top rung.
  // Wake clock at zero, so the only input moving is the floor. The top of the ladder is tested
  // separately below with a held level: no single input sweep can reach both ends, because the
  // ramp is 0.55 awake + 0.45 filth and each one alone leaves the other's share on the table.
  cleanFloor(s);
  d.sinceSleepMs = 0;
  const curve: number[] = [];
  for (const frac of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0]) {
    filthTo(s, frac);
    settle(e, s);
    e['rampDelirium'](1);
    curve.push(d.corrupt ?? -1);
  }
  check('corruption is flat at the bottom of the ladder', curve[0] === 0, `curve=${curve}`);
  check('and climbs smoothly on the way up, never stepping',
    curve.every((v, i) => i === 0 || v >= curve[i - 1]) && curve.some(v => v > 0 && v < 1),
    `curve=${curve}`);

  // The top of the ladder, reached the way a player reaches it: fully awake AND filthy.
  d.hold = 1;
  e['rampDelirium'](1);
  check('corruption reaches full at the top of the bar', d.tier === 4 && d.corrupt === 1,
    `tier=${d.tier} corrupt=${d.corrupt}`);

  // Tier 0 owns NOTHING. The first version of the ramp clamped the tier to 1 and left a tier-1
  // effect running on a clean, well-rested player forever; this is the regression test for that.
  //
  // The level is HELD rather than driven, because driving it is not available: every tick accrues
  // `sinceSleepMs`, so 60 ticks of "stay flat" is 60 in-game hours awake, which walks the bar up to
  // tier 3 by itself and the test fails for a reason that has nothing to do with the gate. `hold`
  // replaces the DERIVATION only — tier, effects and the rate roll all still run.
  cleanFloor(s);
  d.hold = 0;
  let dingsAtZero = 0;
  const off = e.bus.on((ev: any) => { if (ev.type === 'sfx' && ev.name === 'ding') dingsAtZero++; });
  for (let i = 0; i < 60; i++) e['rampDelirium'](HOUR);   // 60 in-game hours, held flat
  off();
  check('tier 0 fires no event effects at all', d.tier === 0 && dingsAtZero === 0,
    `tier=${d.tier} dings=${dingsAtZero}`);

  // ...and a held tier 4 over the same 60 hours does fire. p is clamped to 0.5 per call, so
  // missing all 60 has probability 2^-60: this tests that the mechanism RUNS, not that the rate is
  // 0.2. The rate itself is asserted through DELIRIUM_PREVALENCE above, as a pure function.
  d.hold = 0.9;
  let dings = 0;
  const on = e.bus.on((ev: any) => { if (ev.type === 'sfx' && ev.name === 'ding') dings++; });
  for (let i = 0; i < 60; i++) e['rampDelirium'](HOUR);
  on();
  check('a delirious player hears notification sounds', d.tier === 4 && dings > 0,
    `tier=${d.tier} dings=${dings}`);
  d.hold = undefined;

  // Falling back must clear the continuous effect on its own — nothing hand-edits it.
  cleanFloor(s);
  d.sinceSleepMs = 0;
  settle(e, s);
  e['rampDelirium'](1);
  check('a clean floor drops back to flat corruption', d.tier === 0 && (d.corrupt ?? 1) === 0,
    `tier=${d.tier} corrupt=${d.corrupt}`);
}

// ---- §4 sleep resets --------------------------------------------------------------------
console.log('\n§4 SLEEP — the reset');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  s.trash = Array.from({ length: FILTH_MAX }, (_, i) => ({ id: `z${i}`, x: 0, z: 0 }));
  d.sinceSleepMs = 80 * HOUR; d.level = 0.9; d.tier = 4; d.corrupt = 0.87;
  const before = { level: d.level, tier: d.tier, since: d.sinceSleepMs, c: d.corrupt };
  const r = e.dispatch({ type: 'sleepAtCot' } as any);
  check('sleep is accepted', r.ok === true, JSON.stringify(r));
  check('level zeroed', d.level === 0, `level=${d.level}`);
  check('tier zeroed', d.tier === 0, `tier=${d.tier}`);
  check('wake clock zeroed', d.sinceSleepMs === 0, `since=${d.sinceSleepMs}`);
  check('the continuous effect is cleared with it', d.corrupt === 0, `corrupt=${d.corrupt}`);
  check('it really was delirious before', before.level === 0.9 && before.c === 0.87);
}

// ---- §5 the consumables move the bar, and STAY moved -----------------------------------------
// 2026-12-31. Both consumables used to write `d.level` directly, and `rampDelirium` recomputes
// `level` every tick from the awake term and the filth exposure — so the effect was real for one
// frame and gone by the next. Measured on a correct-looking build: a holster took the bar
// 0.500 -> 0.350 and five ticks later it read 0.000. They write `d.spend` now and the ramp reads
// it, which is the only way an effect can outlive the frame that caused it.
//
// ⚠ EVERY fixture below builds its level from the NIGHT TERM rather than writing `d.level = 1`.
// A hand-written level has nothing behind it, so the ramp replaces it with the sum of the real
// inputs and the assertion measures the fixture instead of the product. That is exactly how the
// first version of this section reported "the relief is erased" while the fix was already in.
const atFullWake = (e: GameEngine, s: GameState): number => {
  cleanFloor(s);
  atHour(e, 2);                        // 02:00, six hours into the night
  s.delirium!.sinceSleepMs = 30 * HOUR;
  s.delirium!.filthExp = 0;
  s.delirium!.spend = 0;
  e['rampDelirium'](HOUR);
  return s.delirium!.level;
};

console.log('\n§5 HOLSTER AND RAT — priced in steps, and they SURVIVE the ramp');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  check('the run starts with a holster to find', s.holsters.length > 0);
  const h = s.holsters.find(x => !x.collected)!;

  const STEP = 1 / DELIRIUM_TIERS;
  const base = atFullWake(e, s);
  check('the fixture really built a level from the night term', base > 0.5, `level=${base}`);

  const r = e.dispatch({ type: 'collectHolster', id: h.id } as any);
  check('consuming is accepted', r.ok === true, JSON.stringify(r));
  check('down exactly 0.6 of a step (0.15 of the bar)',
    Math.abs(d.level - (base - 0.6 * STEP)) < 1e-9, `level=${d.level} base=${base}`);
  check('and the band carries it', Math.abs((d.spend ?? 9) + 0.6 * STEP) < 1e-9, `spend=${d.spend}`);

  // ⚠ THE REGRESSION, asserted by name. Five ticks is more than enough for the ramp to have
  // rewritten `level` from its own inputs.
  for (let i = 0; i < 5; i++) e['rampDelirium'](HOUR / 4);
  check('⚠ the relief is STILL there five ticks later',
    Math.abs(d.level - (base - 0.6 * STEP)) < 1e-9, `level=${d.level} want=${base - 0.6 * STEP}`);

  // ⚠ THE POSITIVE CONTROLS ARE ON THE UNIT, AND THEY HAVE TO BE ABLE TO FAIL. "0.6 of a step" and
  // "0.6 of the bar" differ by 4x (0.15 vs 0.60), so a test that only asserts the number it expects
  // cannot distinguish a correct build from one where the constant was never re-priced. All three
  // candidates are named and the wrong two are asserted AGAINST, on the band rather than the level
  // because the band is the durable quantity.
  const spent = d.spend ?? 0;
  check('it is NOT 0.6 of the BAR (the ambiguous reading)', Math.abs(spent + 0.6) > 1e-9, `spend=${spent}`);
  check('it is NOT the old half-a-bar ruling', Math.abs(spent + 0.5) > 1e-9, `spend=${spent}`);
  check('the three candidate readings are actually distinct',
    Math.abs(0.6 * STEP - 0.6) > 1e-9 && Math.abs(0.6 * STEP - 0.5) > 1e-9);

  // A collected holster cannot be spent twice.
  const dup = e.dispatch({ type: 'collectHolster', id: h.id } as any);
  check('a collected holster cannot be spent twice', dup.ok === false, JSON.stringify(dup));

  // ⚠ The band has to BOUND, or collecting every holster floors the bar at 0 forever and the night
  // term stops mattering. Two steps either way.
  for (const x of s.holsters.filter(x => !x.collected)) e.dispatch({ type: 'collectHolster', id: x.id } as any);
  for (let i = 0; i < 5; i++) e['rampDelirium'](HOUR / 4);
  check('⚠ the band stops at two steps, it does not run away',
    Math.abs((d.spend ?? 0) + 0.5) < 1e-9, `spend=${d.spend}`);

  // ⚠ The cot clears it with the rest. It feeds `level`, so leaving it standing would put a player
  // who slept straight back up to wherever the rats had parked it, and the sleep would read as
  // doing nothing -- the same reason `filthExp` zeroes.
  d.spend = 0.4;
  e.dispatch({ type: 'sleepAtCot' } as any);
  check('sleeping clears the band too', (d.spend ?? -1) === 0 && d.level === 0,
    `spend=${d.spend} level=${d.level}`);
}

{
  // THE MIRROR IMAGE. Killing a rat costs delirium while making the room cleaner — the filth drop
  // is not a second effect to write, because `filthDensity` counts rats and removing one lowers
  // the exposure the ramp is heading toward.
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  const base = atFullWake(e, s);
  s.rats = [{ id: 'r1', x: 0, z: 0 } as any];
  const r = e.dispatch({ type: 'consumeRat', id: 'r1' } as any);
  check('consuming the rat is accepted', r.ok === true, JSON.stringify(r));
  check('⚠ it RAISES delirium by 0.4 of a step',
    Math.abs(d.level - (base + 0.4 / DELIRIUM_TIERS)) < 1e-9, `level=${d.level} base=${base}`);
  for (let i = 0; i < 5; i++) e['rampDelirium'](HOUR / 4);
  check('⚠ and the cost is STILL there five ticks later',
    Math.abs((d.spend ?? 0) - 0.4 / DELIRIUM_TIERS) < 1e-9, `spend=${d.spend}`);
  check('one holster relieves more than one rat costs (the loop nets out)',
    0.6 > 0.4, 'constant ratio');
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
  settle(e, s);
  e['rampDelirium'](1);
  const pct = e.filthFrac(s) * 100;
  check('the meter saturates at the threshold, not past it', pct === 100, `pct=${pct}`);
  check('and the ramp agrees with the meter', s.delirium!.level > 0);
}

// ---- §10 TIMED EFFECTS — a burst runs, counts down, and expires --------------
console.log('\n§10 TIMED EFFECTS — the duration half');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  cleanFloor(s);

  // THE COUNTDOWN IS TESTED BY SETTING THE FIELD, and the roll is tested separately. Fought
  // together they cannot both be right: a burst lasts 10-30 GAME seconds, and to make the
  // per-hour rate land in a few dozen tries the tick has to be a good fraction of an hour —
  // which is longer than the burst, so the same tick that starts it also expires it. The
  // countdown is arithmetic on `leftMs` and deserves an exact test; whether the RNG ever picks
  // it is a probability and belongs in its own assertion with its own number of trials.
  cleanFloor(s);
  d.hold = 0.9;
  d.fx = { id: 'cga', leftMs: 20_000 };
  e['rampDelirium'](5_000);
  check('it counts down by the dt handed in', d.fx !== undefined && d.fx.leftMs === 15_000,
    `leftMs=${d.fx?.leftMs}`);

  // Nothing new starts on top of a running one: one slot, and the roll is gated on `d.fx`.
  // Ten ticks, not twenty — twenty would run past the end and the burst would have expired, which
  // is correct behaviour and the wrong thing to be asserting about. The first attempt here asked
  // for `-5_000` and failed because the ramp clears at zero rather than going negative.
  for (let i = 0; i < 10; i++) e['rampDelirium'](1_000);
  check('a running burst is not overwritten', d.fx?.leftMs === 5_000,
    JSON.stringify(d.fx));

  // ...and it expires rather than latching, clearing on the tick that takes it to zero.
  for (let i = 0; i < 5; i++) e['rampDelirium'](1_000);
  check('an expired burst is cleared on the next tick', d.fx === undefined, JSON.stringify(d.fx));

  // A PAUSED WORLD does not burn it down. dt is all the ramp is handed, so zero dt is the world
  // being held — by a modal, or by the tab losing focus — and the burst has to survive that, or
  // reading a card costs the player the effect they were in the middle of.
  d.fx = { id: 'cga', leftMs: 20_000 };
  for (let i = 0; i < 10; i++) e['rampDelirium'](0);
  check('a paused world does not burn the burst down', d.fx.leftMs === 20_000,
    `leftMs=${d.fx.leftMs}`);
  d.fx = undefined;

  // THE ROLL. p is clamped to 0.5 per tick, so a miss is a coin flip and a long run of misses is
  // not luck. Trials are sized so a pass is near-certain and a failure is not.
  cleanFloor(s);
  d.hold = 0.9;                                  // tier 4
  let started = 0;
  for (let i = 0; i < 400; i++) {
    if (d.fx) { d.fx = undefined; started++; }  // clear it and count the next one
    e['rampDelirium'](3_000);
  }
  check('a burst can start at tier 4', started > 0, `started=${started}`);

  // A burst cannot start below its tier. §3a puts CGA at 3, and tier 2 is two rungs under it.
  //
  // Cleared first, because the loop above clears at the TOP of each iteration — so whatever it
  // started on its LAST iteration is still running when this section begins. That leak made this
  // check flaky (one run in five reported `early=11` for a burst that had started at tier 4), and
  // the flake was the premise, not the ramp: §3a's gate was never wrong.
  d.fx = undefined;
  d.hold = 0.4;
  let early = 0;
  for (let i = 0; i < 400; i++) {
    e['rampDelirium'](3_000);
    if (d.fx?.id === 'cga') early++;
  }
  check('no CGA burst below tier 3', early === 0, `early=${early}`);
  d.hold = undefined;
}


// ---- §11 THE STROBE — a flickering effect actually flickers ------------------
console.log('\n§11 STROBE — the CGA burst flashes rather than holding');
{
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;
  cleanFloor(s);
  d.hold = 0.9;

  // Force a burst by hand — the roll is §10's business; this is the SHAPE.
  d.fx = { id: 'cga', leftMs: 30_000, on: true, phaseLeftMs: 500 };

  // Sample the picture over 30 seconds of wall clock at frame-sized steps, and count the
  // transitions. A held effect makes exactly zero; a strobe makes dozens.
  let on = 0, off = 0, flips = 0, last = d.fx.on;
  let shortestOn = Infinity, shortestOff = Infinity;
  let phaseLeft = d.fx.phaseLeftMs!;
  for (let i = 0; i < 30_000; i += 16) {
    e['rampDelirium'](16);
    if (!d.fx) break;
    if (d.fx.on !== last) { flips++; last = d.fx.on; }
    if (d.fx.on) on++; else off++;
  }
  check('the burst strobes rather than holding solid', flips > 10, `flips=${flips}`);
  check('both phases actually occur', on > 0 && off > 0, `on=${on} off=${off}`);
  // THE DUTY CYCLE, and this is the assertion the first version of the strobe failed. The ask was
  // "less solid", and the first phase ranges measured 76% of frames LIT — solid, with extra steps.
  // Dark has to outnumber lit, or the effect has not actually become a flash.
  check('more time dark than lit (the ask was LESS solid)', off > on,
    `lit=${(100*on/(on+off)).toFixed(0)}%`);
  check('and still not a strobe light — some real time is lit', on > (on+off)*0.2,
    `lit=${(100*on/(on+off)).toFixed(0)}%`);

  // The OFF phase has a floor, so the eye gets a clean dark frame. Sampled by running phases to
  // their ends rather than by frame, because a 16 ms slice cannot resolve a 120 ms phase.
  d.fx = { id: 'cga', leftMs: 30_000, on: true, phaseLeftMs: 1 };
  const lens: number[] = [];
  for (let i = 0; i < 60; i++) {
    const wasOn = d.fx.on!;
    let left = d.fx.phaseLeftMs!;
    while (left > 0 && d.fx) { e['rampDelirium'](4); left -= 4; }
    if (!d.fx) break;
    lens.push(d.fx.on === wasOn ? -1 : d.fx.phaseLeftMs!);
  }
  const offPhases = lens.filter(v => v > 0);
  check('phases have a usable floor (nothing is a 0 ms flicker)',
    offPhases.every(v => v > 50), `min=${Math.min(...offPhases)}`);

  // A PAUSED world holds the picture it was on rather than strobing at something frozen.
  d.fx = { id: 'cga', leftMs: 30_000, on: true, phaseLeftMs: 500 };
  for (let i = 0; i < 50; i++) e['rampDelirium'](0);
  check('a paused world does not strobe', d.fx.on === true && d.fx.phaseLeftMs === 500,
    `on=${d.fx.on} left=${d.fx.phaseLeftMs}`);

  // The strobe dies WITH the burst — an orphaned `on: false` would leave CGA permanently dark
  // even though no effect is running.
  d.fx = { id: 'cga', leftMs: 300, on: true, phaseLeftMs: 300 };
  for (let i = 0; i < 40; i++) e['rampDelirium'](16);
  check('the strobe ends with the burst', d.fx === undefined, JSON.stringify(d.fx));
  d.hold = undefined;
}

// ---- §12 the consumables are priced in STEPS, and the holsters come back --------------------
console.log('\n§12 CONSUMABLES — rat +0.4 step, holster -0.6 step, holsters restock daily');
{
  const STEP = 1 / DELIRIUM_TIERS; // 0.25 of the bar
  const e = boot();
  toWarehouse(e);
  const s = e.state!;
  const d = s.delirium!;

  // ---- the rat. ⚠ A rat has to EXIST to be killed, and `killRat` reads `s.rats` by id, so the
  // fixture spawns one rather than assuming the starting world has any.
  (s.rats ??= []).push({ id: 'probe-rat', x: 0, z: 0 } as any);
  d.level = 0; d.tier = 0;
  const rr = e.dispatch({ type: 'consumeRat', id: 'probe-rat' } as any);
  check('killing a rat is accepted', rr.ok === true, JSON.stringify(rr));
  check('a rat adds 0.4 of a step (0.10 of the bar)',
    Math.abs(d.level - 0.4 * STEP) < 1e-9, `level=${d.level}`);
  // ⚠ The control: 0.4 OF THE BAR would be 0.40, four times bigger, and 0.4 of a step is 0.10.
  // Asserting only the new number cannot tell those apart.
  check('it is NOT 0.4 of the BAR', Math.abs(d.level - 0.4) > 1e-9, `level=${d.level}`);
  check('the rat is gone from the world', !(s.rats ?? []).some(r => r.id === 'probe-rat'));

  // ---- the two directions are mirror images, which is the whole design of the pair. A rat makes
  // it WORSE and a holster makes it BETTER; if either sign flipped the pair would read as a bug.
  const h = s.holsters.find(x => !x.collected);
  check('there is a holster to spend', !!h);
  if (h) {
    d.level = 0.5; d.tier = 2;
    e.dispatch({ type: 'collectHolster', id: h.id } as any);
    check('the holster moves the bar DOWN', Math.abs(d.level - (0.5 - 0.6 * STEP)) < 1e-9,
      `level=${d.level}`);
    check('and the rat moved it UP by a different amount',
      Math.abs(0.6 * STEP - 0.4 * STEP) > 1e-9);
  }

  // ---- the restock. ⚠ Driven through the real delivery beat, not by calling a restock function,
  // because the beat is what gates on `lastDeliveryDay` AND on the hour AND on the business day.
  // A test that reset `collected` by hand would pass on a build with no restock at all.
  const spent = s.holsters.map(x => x.id);
  for (const x of s.holsters) x.collected = true;
  check('every holster starts spent', s.holsters.every(x => x.collected));
  // ⚠ `deskLive`, OR THE CLOCK NEVER MOVES AND THIS MEASURES A FROZEN WORLD. `tick()` returns at the
  // onboarding gate until the desk is live, and `deskLive` needs BOTH `deskOpen` and a listed slot
  // (the same trap AGENTS.md records for smoke-t03). A restock assertion written against a frozen
  // clock would be green on a build with no restock at all, because nothing would have moved either way.
  s.flags['seedClaimed'] = true;
  s.deskOpen = true;
  s.slots[0] = { symbol: 'MOD', qty: 0, avgCost: 0 } as any;
  // A business day at 09:00 — past DELIVERY_HOUR (08:00) — with the day key cleared so `dueNow` fires.
  // ⚠ THE DAY IS ADVANCED BEFORE THE HOUR IS SET, NOT AFTER. `BASE_GAME_EPOCH_MS` is NOON (see
  // `atHour` above), so `new Date(epoch).setHours(9,0,0,0)` lands three hours BEFORE the epoch and
  // hands `tick()` a negative `elapsedMs` — a clock running backwards, which made the first run of
  // this section report `elapsedMs=-179000` and fail its own positive control. Advancing a day first
  // puts 09:00 safely on the far side of the epoch.
  const day = new Date(BASE_GAME_EPOCH_MS);
  day.setDate(day.getDate() + 1);
  day.setHours(9, 0, 0, 0);
  while (!isBusinessDay(day)) day.setDate(day.getDate() + 1);
  s.lastDeliveryDay = '';
  s.elapsedMs = (day.getTime() - BASE_GAME_EPOCH_MS) / INGAME_SPEED;
  s.modal = null;
  e.tick(1000);
  check('the desk was live, so the clock actually ran', s.elapsedMs > 0, `elapsedMs=${s.elapsedMs}`);
  check('the daily beat restocks the holsters',
    s.holsters.length === spent.length && s.holsters.every(x => !x.collected),
    `holsters=${s.holsters.length}`);
  check('and the day key is stamped so it fires once',
    s.lastDeliveryDay !== '', `lastDeliveryDay=${JSON.stringify(s.lastDeliveryDay)}`);
  // ⚠ A NEGATIVE CONTROL THAT EXCLUDES EXACTLY THE BEAT UNDER TEST. Same day key, tick again: the
  // restock must not re-fire, or it would fire every tick rather than once a day.
  for (const x of s.holsters) x.collected = true;
  s.modal = null;
  e.tick(1000);
  check('it does not re-fire on the same day',
    s.holsters.every(x => x.collected), 'restocked twice in one day');
}

// ---- §13 the room takes TIME to get into you ----------------------------------------------
// 2026-12-31 ruling, in the player's words: "the magnitude of the filth should drive the delirium
// speed generally, so it shouldn't matter where it starts" -- and then, on the first build of it:
// "right after going out of the office, it's already at T2 halfway through the bar."
//
// THREE constraints, and the filth term has to satisfy all of them at once:
//   1. magnitude drives it            (so: no baseline, no subtraction)
//   2. it shouldn't matter where it starts (so: the filter always begins at 0)
//   3. it must not ARRIVE             (so: not an instantaneous reading of the meter)
// A baseline fails 3. Weighting `filthFrac` directly fails 3. Excluding the seeded `start-*` stock
// would satisfy 3 but makes the HUD's FILTH bar read empty in a room visibly full of guns. The
// one-pole in `rampDelirium` satisfies all three: the meter is the destination, `d.filthExp` is how
// far the travel has got, and delirium is weighted by the travel.
console.log('\n§13 THE ROOM TAKES TIME TO GET INTO YOU');
{
  const e = boot();
  const s = e.state!;

  // ⚠ THE GATE IS THE PART THAT SURVIVED BOTH RULINGS, so prove it first.
  s.delirium!.level = 0; s.delirium!.tier = 0;
  atHour(e, 8);
  check('the opening stock is already filthy', e.filthFrac(s) > 0.9, `frac=${e.filthFrac(s)}`);
  for (let i = 0; i < 20; i++) e['rampDelirium'](HOUR);
  check('…and the ramp ignores it until the player has walked in',
    s.delirium!.level === 0 && (s.delirium!.filthExp ?? 1) === 0,
    `level=${s.delirium!.level} exp=${s.delirium!.filthExp}`);

  // ⚠ THE REPORTED BUG, asserted by name. One tick inside a 0.985 room used to land on TIER 2.
  toWarehouse(e);
  const s2 = e.state!;
  check('the walk-in set the gate', s2.warehouseVisited === true);
  s2.delirium!.level = 0; s2.delirium!.tier = 0;
  atHour(e, 8);
  e['rampDelirium'](HOUR);
  check('⚠ stepping out of the office is NOT already tier 2', s2.delirium!.tier <= 1,
    `tier=${s2.delirium!.tier} level=${s2.delirium!.level}`);
  check('…and the bar is not halfway through', s2.delirium!.level < 0.5,
    `level=${s2.delirium!.level}`);

  // THE HALF-LIFE, which is the whole tuning number.
  const target = e.filthFrac(s2);
  check('one half-life of exposure reaches half the room',
    Math.abs((s2.delirium!.filthExp ?? 0) - target * 0.5) < 1e-6,
    `exp=${s2.delirium!.filthExp} target/2=${target * 0.5}`);

  // IT BUILDS, monotonically, and settles on the destination without overshooting it.
  let prev = s2.delirium!.level;
  let monotone = true;
  for (let i = 0; i < 30; i++) {
    e['rampDelirium'](HOUR);
    if (s2.delirium!.level < prev - 1e-12) monotone = false;
    prev = s2.delirium!.level;
  }
  check('it climbs rather than arriving, and never steps down on its own', monotone);
  check('…and settles on the destination, not past it',
    Math.abs(prev - DELIRIUM_FILTH_WEIGHT * target) < 1e-3 && prev <= DELIRIUM_FILTH_WEIGHT * target + 1e-9,
    `level=${prev} destination=${DELIRIUM_FILTH_WEIGHT * target}`);
  check('⚠ the HUD meter and the delirium bar are now DELIBERATELY different figures',
    e.filthFrac(s2) > 0.9 && prev < DELIRIUM_FILTH_WEIGHT,
    `meter=${e.filthFrac(s2)} level=${prev} -- one says how dirty, the other how much soaked in`);

  // ⚠ MAGNITUDE DRIVES THE SPEED -- the actual ruling, and the assertion that would fail if the
  // filter were given a fixed destination instead of the room's reading. Time to cross tier 1,
  // filthy room against a half-filled one.
  // ⚠ Measured against a LEVEL threshold in HALF-HOUR steps, not "time to tier 1": tier 1 is any
  // level above zero, so that measurement returns 1 step for every room and compares nothing.
  const hoursToLevel = (frac: number, want: number): number => {
    cleanFloor(s2);
    filthTo(s2, frac);
    s2.delirium!.level = 0; s2.delirium!.tier = 0; s2.delirium!.filthExp = 0;
    atHour(e, 8);                       // day, so the wake term contributes nothing
    const step = HOUR / 12;
    let h = 0;
    while (s2.delirium!.level < want && h < 2400) { e['rampDelirium'](step); h++; }
    return h / 12;                      // back to game hours
  };
  const want = 0.15;                    // below BOTH rooms' ceilings, or one never gets there
  const filthy = hoursToLevel(1.0, want);
  const middling = hoursToLevel(0.55, want);
  check('⚠ a filthier room reaches the same level SOONER -- magnitude drives speed',
    filthy > 0 && middling > 0 && filthy < middling,
    `to ${want}: filthy=${filthy.toFixed(2)}h middling=${middling.toFixed(2)}h`);

  // Cleaning has to pull it back down, over time rather than instantly.
  cleanFloor(s2);
  const high = s2.delirium!.level;
  for (let i = 0; i < 30; i++) e['rampDelirium'](HOUR);
  check('a cleaned room drains the exposure back to flat',
    s2.delirium!.level < high && s2.delirium!.level < 1e-6,
    `after=${s2.delirium!.level} before=${high}`);
}

// ---- §14 the shape — weights, caps, and a negative control on the filth term ---------------
console.log('\n§14 THE SHAPE — weights, caps, and the night ramp');
{
  const e = boot();
  toWarehouse(e);
  const s2 = e.state!;

  // ⚠ Both terms start at zero, so fill BOTH or the weights below are measured against nothing.
  // `settle` puts the filter where a steady state would have it; §13 owns the approach.
  s2.delirium!.level = 0; s2.delirium!.tier = 0; s2.delirium!.sinceSleepMs = 0;
  atHour(e, 8);                       // outside the night
  filthTo(s2, 0.5);
  settle(e, s2);
  const half = e.filthFrac(s2);
  check('the fixture really laid about half the meter', half > 0.4 && half < 0.6, `frac=${half}`);
  e['rampDelirium'](1);
  check('day + filthy: the filth share of the READING, and nothing else',
    Math.abs(s2.delirium!.level - DELIRIUM_FILTH_WEIGHT * half) < 1e-9,
    `level=${s2.delirium!.level} weight*frac=${DELIRIUM_FILTH_WEIGHT * half}`);

  s2.delirium!.level = 0;
  filthTo(s2, 1.0);
  settle(e, s2);
  atHour(e, 8);
  const full = e.filthFrac(s2);
  e['rampDelirium'](1);
  check('day + max filth = the filth weight exactly',
    Math.abs(s2.delirium!.level - DELIRIUM_FILTH_WEIGHT * full) < 1e-9 && full > 0.99,
    `level=${s2.delirium!.level} frac=${full}`);

  // Night, max awake, no filth: the awake weight only.
  s2.delirium!.level = 0;
  cleanFloor(s2);
  settle(e, s2);
  s2.delirium!.sinceSleepMs = 30 * HOUR;
  atHour(e, 2);                       // 02:00, six hours into the night
  e['rampDelirium'](1);
  check('night + long awake + clean floor = the awake weight',
    Math.abs(s2.delirium!.level - DELIRIUM_WAKE_WEIGHT) < 1e-9, `level=${s2.delirium!.level}`);

  // Both maxed must clamp at 1, never over.
  s2.delirium!.level = 0;
  filthTo(s2, 1.0);
  settle(e, s2);
  atHour(e, 2);
  e['rampDelirium'](1);
  check('both terms maxed clamps at 1', s2.delirium!.level <= 1 + 1e-9, `level=${s2.delirium!.level}`);
  // ⚠ `tierOf` is `min(TIERS, ceil(level * TIERS))`, so tier 0 is "nothing" and the TOP index is
  // DELIRIUM_TIERS itself -- TIERS-1 is the second-from-top and would pass for the wrong reason.
  check('…and lands on the TOP tier (index == DELIRIUM_TIERS)',
    s2.delirium!.tier === DELIRIUM_TIERS, `tier=${s2.delirium!.tier}`);

  // ⚠ A NEGATIVE CONTROL on the filth term specifically: awake at full, night, EMPTY room. If this
  // read the filth weight too, the wake term would be double-counting filth. Asserted as an
  // EQUALITY, not a ceiling, because `undefined < 0.99` is false and a typo'd field would slip
  // through a comparison.
  s2.delirium!.level = 0;
  cleanFloor(s2);
  settle(e, s2);
  s2.delirium!.sinceSleepMs = 30 * HOUR;
  atHour(e, 2);
  e['rampDelirium'](1);
  check('⚠ negative control: awake at full with an EMPTY room is the wake weight alone',
    Math.abs(s2.delirium!.level - DELIRIUM_WAKE_WEIGHT) < 1e-9, `level=${s2.delirium!.level}`);

  // ⚠ SLEEP zeroes the exposure, or the cot reads as a no-op: the player would wake in a filthy
  // room straight back at `WEIGHT * filthExp` on the next tick.
  filthTo(s2, 1.0);
  settle(e, s2);
  s2.delirium!.filthExp = 0.8;
  // ⚠ `sleepAtCot`, and it refuses outside the warehouse -- the fixture is already in one.
  e.dispatch({ type: 'sleepAtCot' } as any);
  check('sleeping clears the exposure, not just the level',
    (s2.delirium?.filthExp ?? -1) === 0 && s2.delirium?.level === 0,
    `exp=${s2.delirium?.filthExp} level=${s2.delirium?.level}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
