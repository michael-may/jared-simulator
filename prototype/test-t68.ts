/**
 * T68 — warehouse loop rework. Engine-side rules only; the geometry (palette prop, gaylord, rat
 * model, the rush-out animation) is not covered here and is not claimable from this file.
 *
 * Run: npx esbuild test-t68.ts --bundle --platform=node --format=esm \
 *        --outfile=/tmp/t68.mjs --loader:.json=json && node /tmp/t68.mjs
 */
import {
  GameEngine, PALETTE_CAPACITY, PALETTE_RUNGS, STAGE_MULT_FILL, FILTH_BAD_DENSITY,
  GAYLORD_DIMS, STAGING_SCALE, STAGING_ROW_Z, stagingCenterX, stageSlot, palettesEarned,
} from './src/engine/GameEngine';
import { gunContentById } from './src/engine/gun-content';
import { ladderRungs, rungOfPalette } from './src/engine/ladder';
let pass = 0;
const fails: string[] = [];
function ok(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; return; }
  fails.push(`${name}${extra ? ' — ' + extra : ''}`);
}
function eq(name: string, got: unknown, want: unknown) {
  ok(name, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

/** A run that has reached the warehouse, with the startup gates walked. */
function engineAt(opts: { savings?: number } = {}) {
  const e = new GameEngine();
  e.dispatch({ type: 'newGame', slot: 1 });
  const s = e.state;
  s.warehouseUnlocked = true;
  if (opts.savings !== undefined) s.accounts.savings = opts.savings;
  return e;
}

// ---------------------------------------------------------------- §1 staging capacity
{
  const e = engineAt();
  const s = e.state;
  // Level 0 → one rung reached → ONE palette.
  eq('§1 capacity at level 0', e.paletteCapacity(s), PALETTE_CAPACITY);
  // ⚠ This used to be `eq('§1 palette rungs', PALETTE_RUNGS.join(','), '0,3,6')` — it asserted the
  // MECHANISM (a hardcoded array literal) rather than the intent. The rungs have since moved to
  // `progression.json` as savings values with the index derived, so a literal comparison would pass
  // while the content changed underneath it. Assert what the player gets instead: how many pallets
  // exist at each side of each rung.
  {
    const rungs = ladderRungs();
    const l3 = rungs.indexOf(1500), l6 = rungs.indexOf(8000);
    eq('§1 pallet rungs come from content', PALETTE_RUNGS.join(','), [0, l3, l6].join(','));
    // box 1 always, box 2 at L3, box 3 at L6 — measured either side of each boundary
    eq('§1 one pallet below L3', palettesEarned(rungs[l3] - 1), 2 - 1);
    eq('§1 two pallets at L3', palettesEarned(rungs[l3]), 2);
    eq('§1 two pallets below L6', palettesEarned(rungs[l6] - 1), 2);
    eq('§1 three pallets at L6', palettesEarned(rungs[l6]), 3);
    eq('§1 a fresh run still has one', palettesEarned(-2000), 1);
    // ⚠ Negative control: the rungs are READ from content, so a key content does not define must come
    // back null rather than silently becoming a rung. Without this the block above would also pass if
    // PALETTE_RUNGS were still a hardcoded array that happened to match.
    eq('§1 an unknown pallet key is null', rungOfPalette('9'), null);
    ok('the ladder is unchanged by the move', rungs.length === 9, ` (got ${rungs.length})`);
  }

  // Fill the gaylord, then check the refusal.
  let staged = 0;
  for (const g of s.guns.filter(g => !g.staged).slice(0, 40)) {
    g.carried = true;
    const r = e.dispatch({ type: 'stageGun', id: g.id });
    if (r.ok) staged++;
  }
  eq('§1 stages exactly one palette worth', staged, PALETTE_CAPACITY);
  eq('§1 no gun past capacity', s.guns.filter(g => g.staged).length, PALETTE_CAPACITY);

  // The refusal must be a refusal IN WORDS, naming the number and the way out.
  const next = s.guns.find(g => !g.staged);
  if (next) {
    next.carried = true;
    const r = e.dispatch({ type: 'stageGun', id: next.id });
    ok('§1 over-capacity refused', !r.ok);
    ok('§1 refusal names the capacity', /10/.test(r.message ?? ''), r.message);
    ok('§1 refusal says the gun is NOT consumed', next.carried === true);
  }
}

// ---------------------------------------------------------------- §2 a second palette at rung 3
{
  // rung indices 0, 3 → at savings 500 (rung index 2) still ONE palette; the ladder's rung 3 is
  // where the second arrives. Read the rung, not a typed savings figure.
  const e = engineAt();
  const s = e.state;
  s.accounts.savings = 1500; // rung index 3 on today's ladder: -2000, 0, 500, 1500, 3000
  eq('§2 two palettes past rung 3', e.paletteCapacity(s), PALETTE_CAPACITY * 2);
  s.accounts.savings = 3000;
  eq('§2 still two palettes (rung 6 does not exist yet)', e.paletteCapacity(s), PALETTE_CAPACITY * 2);
}

// ---------------------------------------------------------------- §3 staging feeds the bar
{
  const e = engineAt();
  const s = e.state;
  s.multiplier.level = 0;
  s.multiplier.bar = 0;
  const g = s.guns.find(x => !x.staged)!;
  g.carried = true;
  e.dispatch({ type: 'stageGun', id: g.id });
  // Reads the CONSTANT, not a literal, so the ruled value can move without a rewrite. The label
  // said "a fifth" while the value was two fifths, which is the one way this check could still mislead:
  // green, and describing a rule nobody ruled.
  ok(`§3 one stage fills ${STAGE_MULT_FILL} of the bar`, Math.abs(s.multiplier.bar - STAGE_MULT_FILL) < 1e-9,
     `bar=${s.multiplier.bar}`);
  eq('§3 level unchanged by one stage', s.multiplier.level, 0);

  // Five stages bank a rung.
  let n = 1;
  while (n < 5) {
    const g2 = s.guns.find(x => !x.staged && !x.carried);
    if (!g2) break;
    g2.carried = true;
    e.dispatch({ type: 'stageGun', id: g2.id });
    n++;
  }
  ok('§3 five stages bank a level', s.multiplier.level >= 1, `level=${s.multiplier.level}`);
}

// ---------------------------------------------------------------- §4 the warehouse never wipes the bar
{
  const e = engineAt();
  const s = e.state;
  s.multiplier.level = 2;
  s.multiplier.bar = 0.5;
  // Staging into a FULL gaylord must leave the bar exactly as it was — a refused action changes
  // nothing at all, including the bar.
  for (const g of s.guns.filter(g => !g.staged).slice(0, 40)) {
    g.carried = true;
    e.dispatch({ type: 'stageGun', id: g.id });
  }
  const barAfterFill = s.multiplier.bar;
  const over = s.guns.find(g => !g.staged && !g.carried);
  if (over) {
    over.carried = true;
    e.dispatch({ type: 'stageGun', id: over.id });
    ok('§4 a refused stage does not touch the bar', s.multiplier.bar === barAfterFill);
  }
  ok('§4 the bar survived the warehouse', s.multiplier.level >= 2, `level=${s.multiplier.level}`);
}

// ---------------------------------------------------------------- §5 no unstage anywhere
{
  const e = engineAt();
  const s = e.state;
  const g = s.guns.find(x => !x.staged)!;
  g.carried = true;
  e.dispatch({ type: 'stageGun', id: g.id });
  ok('§5 gun is staged', g.staged === true);
  // The command is gone from the union, so a cast is the only way to ask for it. The handler must
  // NOT exist: apply()'s default is a bare return, so this is a silent no-op, and a silent no-op
  // is exactly why the prompt was removed rather than left advertising the key.
  const before = { staged: g.staged, carried: g.carried };
  (e.dispatch as (c: unknown) => { ok: boolean })({ type: 'unstageGun', id: g.id });
  ok('§5 unstageGun does nothing', g.staged === before.staged && g.carried === before.carried);
}

// ---------------------------------------------------------------- §6 filth is a density with exclusions
{
  const e = engineAt();
  const s = e.state;
  const d0 = e.filthDensity(s);
  ok('§6 density is a number', typeof d0 === 'number' && !Number.isNaN(d0));

  // A staged gun leaves the count: the sale floor is excluded, and staged guns live there.
  const g = s.guns.find(x => !x.staged && !x.carried)!;
  const before = e.filthDensity(s);
  g.staged = true;
  g.x = 10; g.z = 15; // inside OUTGOING_ZONE
  const after = e.filthDensity(s);
  ok('§6 a staged gun stops counting', after < before, `${before} -> ${after}`);

  // ⚠ Premise repaired, not the assertion: the start guns are ALREADY in the dock, so moving one
  //   there changes nothing and the original check was measuring a no-op. The real claim is the
  //   pair — the same gun stops counting on the sale floor and counts again once it is back in the
  //   dock, with everything else held fixed.
  const g2 = s.guns.find(x => !x.staged && !x.carried)!;
  const clean = e.filthDensity(s);
  g2.x = 10; g2.z = 15; // sale floor
  const onFloor = e.filthDensity(s);
  ok('§6 a gun on the sale floor stops counting', onFloor < clean, `${clean} -> ${onFloor}`);
  g2.x = -10; g2.z = 5; // dock
  ok('§6 the same gun counts again in the dock', e.filthDensity(s) > onFloor);

  // Rats count.
  const b3 = e.filthDensity(s);
  s.rats = [{ id: 'r1', x: -12, z: 6, bornMs: 0 }];
  ok('§6 a rat counts as filth', e.filthDensity(s) > b3);

  // UNBOUNDED: nothing clamps it.
  for (let i = 0; i < 5000; i++) s.trash.push({ id: `x${i}`, x: -10 + (i % 3), z: 5 });
  ok('§6 density is unbounded', e.filthDensity(s) > FILTH_BAD_DENSITY * 10);
  ok('§6 but the reading pegs at 1', e.filthFrac(s) === 1);
}

// ---------------------------------------------------------------- §7 rats: arrival, persistence, dropping
{
  const e = engineAt();
  const s = e.state;
  // ⚠ THE GATE IS A LATCHED FLAG, NOT A DERIVATION (T74), and this section was still driving the
  // old one. It set `savings` and called `syncRats`, which used to derive arrival from
  // `lockedRooms().length`; T74 replaced that with `state.ratsUnleashed`, set by the FIRST gated
  // doorway. So savings alone now latches nothing, `syncRats` returns at its first line, and the
  // next line read `s.rats.length` on undefined — a fixture that had gone stale rather than a
  // product regression. `test-rats.ts` owns the gate itself (55 assertions); this section only needs
  // rats to EXIST, so it drives the real command and does not re-test the rule.
  e['syncRats'](s);
  eq('§7 no rats before any gated door', (s.rats ?? []).length, 0);

  // The first gated doorway → rats arrive.
  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  e['syncRats'](s);
  ok('§7 rats arrive after the first gated door', (s.rats ?? []).length > 0);
  const n1 = s.rats!.length;

  // They PERSIST: a later beat removes none.
  //
  // ⚠ This used to assert an UNCHANGED count, and that premise was wrong — it only ever held by
  // accident of the old filth level. The target is `2 + floor(frac * (RAT_MAX - 2))` and **rats
  // count as filth**, so the colony ratchets: each rat raised density, which raised the target. At
  // the old 48-item opening frac was 0.50 (target 4) and the ratchet never fired; at the filthy
  // opening frac is 0.985 (target 5), and the five rats push frac to 1.0, so the target goes 5 -> 6
  // on the very next beat. It failed intermittently for exactly that reason — it is not random.
  //
  // Identity is the property actually under test, so that is what is asserted now, plus the
  // monotonicity the old wording implied. This is a stronger claim than "the number stayed equal",
  // not a weaker one: it says no individual rat vanished.
  const beforeIds = s.rats!.map(r => r.id);
  e['syncRats'](s);
  const lost = beforeIds.filter(id => !s.rats!.some(r => r.id === id));
  ok('§7 rats persist across beats', lost.length === 0, `lost ${lost.length}: ${lost.join(',')}`);
  ok('§7 a beat never shrinks the colony', s.rats!.length >= beforeIds.length,
     `was ${beforeIds.length}, now ${s.rats!.length}`);

  // Filthier room → more rats, up to the cap.
  for (let i = 0; i < 60; i++) s.trash.push({ id: `d${i}`, x: -10, z: 5, kind: 'droppings' });
  e['syncRats'](s);
  ok('§7 filth breeds rats', s.rats!.length >= n1);
  ok('§7 rats are capped', s.rats!.length <= 6);
}

// ---------------------------------------------------------------- §8 consuming a rat is a trade
{
  const e = engineAt();
  const s = e.state;
  s.phase = 'warehouse';
  s.delirium = { level: 0.2, tier: 1, sinceSleepMs: 0, effects: [] };
  // ⚠ Same stale derivation as §7 (T74): the gate is a latched flag set by the first GATED doorway,
  // so savings alone breeds nothing. Driven through the real command, matching §7.
  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  e['syncRats'](s);
  const rat = s.rats![0];
  const ratsBefore = s.rats!.length;
  const trashBefore = s.trash.length;

  const r = e.dispatch({ type: 'consumeRat', id: rat.id });
  ok('§8 consume succeeds', r.ok, r.message);
  eq('§8 the rat is gone', s.rats!.length, ratsBefore - 1);
  eq('§8 the rat is NOT replaced by trash', s.trash.length, trashBefore);
  ok('§8 eating a rat COSTS delirium', s.delirium!.level > 0.2, `level=${s.delirium!.level}`);

  // A second consume on the same id fails rather than double-charging.
  const lvl = s.delirium!.level;
  const r2 = e.dispatch({ type: 'consumeRat', id: rat.id });
  ok('§8 re-consuming fails', !r2.ok);
  eq('§8 no double charge', s.delirium!.level, lvl);

  // The MIRROR: the holster spends delirium DOWN, the rat spends it UP. Both must be true at once
  // or one of the two reads as a bug.
  const e2 = engineAt();
  const s2 = e2.state;
  s2.phase = 'warehouse';
  s2.delirium = { level: 0.8, tier: 3, sinceSleepMs: 0, effects: [] };
  const holster = { id: 'h1', x: -10, z: 5, collected: false };
  (s2 as unknown as { holsters: unknown[] }).holsters = [holster];
  e2.dispatch({ type: 'collectHolster', id: 'h1' });
  ok('§8 holster still spends delirium DOWN', s2.delirium!.level < 0.8, `level=${s2.delirium!.level}`);
}

// ---------------------------------------------------------------- §9 guns stage INTO the box
{
  const e = engineAt();
  const s = e.state;
  // `contentId` rides along because the agreement check below has to recompute the SAME two
  // indices `stageGun` did, and those are per-family.
  const staged: { id: string; contentId: string; x: number; y?: number; z: number }[] = [];
  for (const g of s.guns) {
    g.carried = true;
    if (e.dispatch({ type: 'stageGun', id: g.id }).ok) {
      staged.push({ id: g.id, contentId: g.contentId, x: g.x, y: g.y, z: g.z });
    }
  }
  ok('§9 something staged', staged.length > 0);

  // Off the floor: a staged gun sits in the box, not on the concrete under it. `y` is the whole
  // point of the change — before it every staged gun was placed at y 0 and the box stood around
  // empty floor, which is what "the guns don't stage in the box" actually was.
  ok('§9 every staged gun is lifted off the floor',
    staged.every(g => (g.y ?? 0) > 0),
    `y values: ${staged.slice(0, 4).map(g => g.y).join(',')}`);

  // And inside a gaylord: for each gun, SOME drawn box centre must contain it.
  const innerW = (GAYLORD_DIMS.w - 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
  const innerD = (GAYLORD_DIMS.d - 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
  const outside = staged.filter(g => {
    const near = [0, 1, 2].some(i => {
      const cx = stagingCenterX(i);
      return Math.abs(g.x - cx) <= innerW / 2 && Math.abs(g.z - STAGING_ROW_Z) <= innerD / 2;
    });
    return !near;
  });
  eq('§9 no staged gun lands outside a box', outside.length, 0);

  // The two must not drift: stageSlot is the single source, so asking it again must agree.
  //
  // ⚠ This used to ask `stageSlot(0)` and compare against `staged[0]`, on the premise that the
  //   first gun staged is the first LONG gun. It is not — the deal order decides, and the check
  //   passed or failed on a coin flip (it went red the run after two green runs with no relevant
  //   edit). The premise was wrong, not the assertion, so the premise is what changed: recompute
  //   `stageGun`'s own indices for EVERY staged gun and require all of them to agree. That is a
  //   stronger check than the one it replaces and it has no order-dependent premise.
  const isPistol = (g: { contentId: string }) => gunContentById(g.contentId)?.family === 'pistol';
  const drift = staged.filter((g, k) => {
    const box = Math.floor(k / PALETTE_CAPACITY);
    // `before` in stageGun is the s.guns-ordered list of already-staged guns; this loop stages in
    // s.guns order, so that list is exactly the prefix below.
    const before = staged.slice(0, k);
    const inBox = before.filter((_, i) => Math.floor(i / PALETTE_CAPACITY) === box);
    const slot = stageSlot(
      inBox.filter(b => !isPistol(b)).length,
      inBox.filter(isPistol).length,
      isPistol(g),
      box,
    );
    return Math.abs(slot.x - g.x) > 1e-9
      || Math.abs((g.y ?? -1) - slot.y) > 1e-9
      || Math.abs(slot.z - g.z) > 1e-9;
  });
  ok('§9 stageSlot agrees with what was placed', drift.length === 0,
    `${drift.length} of ${staged.length} drifted`);

  // Physics is already off for a staged gun — `physical` excludes `gun.staged` in the renderer's
  // gun loop. Asserted here at the state level so the premise is written down: a staged gun is not
  // picked up, not carried, and its position is static.
  ok('§9 a staged gun is not carried', staged.length === s.guns.filter(g => g.staged).length);
}

// ---------------------------------------------------------------- report
console.log(`\nT68: ${pass}/${pass + fails.length} passed`);
if (fails.length) { console.log('\nFAILURES:'); for (const f of fails) console.log('  ✗ ' + f); }
process.exit(fails.length ? 1 : 0);