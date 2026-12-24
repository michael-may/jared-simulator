/**
 * Per-region fouling (T77).
 *
 * The bench stopped being "hold the button until one bar empties" the moment the rag became a thing
 * you aim. A single filth number could not say WHERE the rag was, so the stock of a long gun was
 * cleaned by rubbing its middle — and the gun could be finished without the player ever directing
 * attention at any part of it.
 *
 * ⚠ `rust` is now the MEAN of three regions, so every assertion here has to say which one it means.
 * An assertion on `rust` alone passes while two of the three regions sit at 100%.
 */
import { GameEngine } from './src/engine/GameEngine';
import { foulOf, syncRust, cleanAllRegions, growFoul, worstRegion, isCleanTo, FOUL_REGIONS } from './src/engine/fouling';
import type { Gun } from './src/engine/types';

let pass = 0;
const fails: string[] = [];
const ok = (name: string, cond: boolean, detail = ''): void => {
  if (cond) pass++; else fails.push(`${name}${detail ? ` — ${detail}` : ''}`);
};
const eq = (name: string, got: unknown, want: unknown): void =>
  ok(name, got === want, `got ${String(got)}, want ${String(want)}`);
const near = (name: string, got: number, want: number, tol = 1e-9): void =>
  ok(name, Math.abs(got - want) <= tol, `got ${got}, want ${want} ±${tol}`);

function gun(over: Partial<Gun> = {}): Gun {
  return {
    id: 'g1', name: 'Test', contentId: 'mossberg_500', baseValue: 400, model: 'rifle',
    rust: 0, photo: null, x: 0, y: 0, z: 0,
    ...over,
  } as unknown as Gun;
}

// ---------------------------------------------------------------------------
console.log('--- 1. rust IS the mean, and an absent map derives from it');
{
  const g = gun({ rust: 0.6 });
  ok('no map to begin with', g.foul === undefined);
  const f = foulOf(g);
  eq('reading it fills all three', FOUL_REGIONS.every(r => f[r] === 0.6), true);
  near('the mean of a uniform map is the scalar', g.rust, 0.6);
  // ⚠ The migration case: a save from before T77 has no `foul` and a `rust` that is not a nice third.
  const g2 = gun({ rust: 0.41 });
  const f2 = foulOf(g2);
  near('an odd rust fills every region with itself', f2.action, 0.41);
  eq('and the mean is unchanged', Math.round(g2.rust * 1e6) / 1e6, 0.41);
}

console.log('--- 2. one region down moves the mean by a third, not by a step');
{
  const g = gun({ rust: 1 });
  foulOf(g);
  // POSITIVE CONTROL first: the same gun cleaned UNIFORMLY does move `rust` by the whole step, which
  // is what every pre-T77 caller expects. Without this the section below would pass on a gun that
  // never changed at all.
  const uniform = gun({ rust: 1 });
  cleanAllRegions(uniform, 0.06, 0);
  near('uniform cleaning still moves rust by the full step', uniform.rust, 0.94);
  // Now the region: one third of the gun cleaned moves the MEAN by a third of the step.
  const { setFoulRegion } = require('./src/engine/fouling');
  setFoulRegion(g, 'muzzle', 0.94);
  near('one region down moves the mean by a third of the step', g.rust, 1 - 0.06 / 3, 1e-9);
  // ⚠ Compared element by element: `eq` is `===`, and two arrays holding the same numbers are never
  // equal to each other — an array comparison written this way passes nothing and fails everything.
  ok('and only that region moved',
    g.foul!.muzzle === 0.94 && g.foul!.action === 1 && g.foul!.stock === 1,
    JSON.stringify(g.foul));
}

console.log('--- 3. the engine honours a region, and refuses the one at the floor');
{
  const e = new GameEngine();
  e.dispatch({ type: 'newGame' });
  const s = e.state;
  const g = s.guns.find(x => x.contentId === 'mossberg_500') ?? s.guns[0];
  g.rust = 1; g.foul = undefined; g.carried = true; g.pickedUp = false; g.staged = false;
  const floor = e.cleanFloor;
  ok('a floor exists to argue against', floor > 0, String(floor));

  e.dispatch({ type: 'cleanGun', id: g.id, region: 'muzzle' });
  eq('the muzzle came down by a step', Math.round(g.foul!.muzzle * 1e6) / 1e6,
    Math.round((1 - 0.06) * 1e6) / 1e6);
  eq('the action did NOT', g.foul!.action, 1);
  eq('the stock did NOT', g.foul!.stock, 1);
  near('and rust followed the mean', g.rust, (0.94 + 1 + 1) / 3, 1e-9);

  // ⚠ A region at the floor must refuse ON ITS OWN ACCOUNT. Cleaning the muzzle to the floor and
  // then asking for it again must fail while the stock is still filthy — a refusal that fired on the
  // MEAN would let the player keep scrubbing a finished region for free.
  for (let i = 0; i < 40; i++) e.dispatch({ type: 'cleanGun', id: g.id, region: 'muzzle' });
  near('the muzzle sits at the floor', g.foul!.muzzle, floor, 1e-9);
  const r = e.dispatch({ type: 'cleanGun', id: g.id, region: 'muzzle' });
  ok('and is refused from there', r.ok === false, JSON.stringify(r));
  eq('while the stock is still filthy', g.foul!.stock, 1);
  const okStock = e.dispatch({ type: 'cleanGun', id: g.id, region: 'stock' });
  ok('the stock is still cleanable', okStock.ok === true, JSON.stringify(okStock));
}

console.log('--- 4. no region means the whole gun, as it always did');
{
  const e = new GameEngine();
  e.dispatch({ type: 'newGame' });
  const s = e.state;
  const g = s.guns.find(x => x.contentId === 'mossberg_500') ?? s.guns[0];
  g.rust = 1; g.foul = undefined; g.carried = true;
  const floor = e.cleanFloor;
  e.dispatch({ type: 'cleanGun', id: g.id });
  eq('every region came down by a step', FOUL_REGIONS.every(r =>
    Math.abs(g.foul![r] - (1 - 0.06)) < 1e-9), true);
  near('and rust moved by the full step', g.rust, 0.94, 1e-9);
  ok('the uniform path still floors', floor > 0);
}

console.log('--- 5. rust grows everywhere at once');
{
  const g = gun({ rust: 0 });
  foulOf(g);
  g.foul!.muzzle = 0.5; g.foul!.stock = 0.2;
  syncRust(g);
  const before = { ...g.foul! };
  growFoul(g, 1000, 100_000); // 1% of full
  ok('the dirty region grew', g.foul!.muzzle > before.muzzle);
  ok('the clean-ish region grew too', g.foul!.stock > before.stock);
  // Negatives need a positive control in the same fixture, per the standing rule: a frozen clock
  // turns "nothing grew" green.
  ok('and the gun is measurably filthier', g.rust > (before.muzzle + before.action + before.stock) / 3);
}

console.log('--- 6. worst region and the clean-to check');
{
  const g = gun({ rust: 0 });
  const f = foulOf(g);
  f.muzzle = 0.1; f.action = 0.9; f.stock = 0.4;
  syncRust(g);
  eq('the worst region is the action', worstRegion(g).region, 'action');
  near('at its own value', worstRegion(g).value, 0.9);
  ok('not clean to 0.5', !isCleanTo(g, 0.5));
  // ⚠ RE-SYNC AFTER EVERY HAND WRIT (T77). `foul` is the map and `rust` is its MEAN, computed by
  // `syncRust` — writing the map and not calling it leaves a stale scalar behind, and this section
  // spent a round asserting against a mean from three assignments ago.
  f.muzzle = 0.1; f.action = 0.1; f.stock = 0.4;
  syncRust(g);
  ok('not clean to 0.25 with the stock over it', !isCleanTo(g, 0.25));
  // ⚠ THE POINT OF THE WHOLE FILE, IN ONE ASSERTION: the mean is 0.2 — UNDER the floor — while the
  // stock sits at 0.4. A clean check written against `rust` says "done" here and the player is left
  // holding a filthy gun the price has already been computed for.
  ok('while the MEAN alone would have said clean', g.rust < 0.25, String(g.rust));
  f.stock = 0.2;
  syncRust(g);
  ok('and clean once every region is under it', isCleanTo(g, 0.25));
}

console.log(`\n${fails.length ? 'FAIL' : 'PASS'}  ${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log('  ✗', f);
process.exit(fails.length ? 1 : 0);
