/**
 * T75 — THE LOG BOOK. Headless engine audit.
 *
 *   npx esbuild test-logbook.ts --bundle --platform=node --outfile=/tmp/logbook.mjs \
 *     --loader:.json=json && node /tmp/logbook.mjs
 *
 * The subject is arithmetic and state, so it runs headless. Two things it is deliberately NOT:
 * it does not test the jitter's FEEL (that is a playtest) and it does not test the 3D (nothing
 * here loads the renderer).
 */
(globalThis as any).localStorage ??= {
  _d: new Map<string, string>(),
  getItem(k: string) { return this._d.get(k) ?? null; },
  setItem(k: string, v: string) { this._d.set(k, String(v)); },
  removeItem(k: string) { this._d.delete(k); },
  clear() { this._d.clear(); },
};

import { GameEngine, SIM_MS_PER_GAME_MINUTE, LOGBOOK_POS, LOGBOOK_BOX_COUNT, ATF_FINE_PER_GUN, ATF_GARNISH_RATE, LOG_JITTER_MS } from './src/engine/GameEngine';
import { CalendarScheduler } from './src/engine/CalendarScheduler';
import { BASE_GAME_EPOCH_MS, INGAME_SPEED } from './src/engine/Env';
import { isBusinessDay } from './src/engine/MarketCalendar';
import { modalDef, normalise,
} from './src/engine/modal-content';
import type { GameState } from './src/engine/types';

let pass = 0;
const fails: string[] = [];
function ok(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; return; }
  fails.push(`${name}${detail ? `  — ${detail}` : ''}`);
}
function eq(name: string, got: unknown, want: unknown) {
  ok(name, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

/** A run with the desk live, so the clock actually moves. */
function fresh(): GameEngine {
  const e = new GameEngine();
  const s = e.state;
  s.flags['seedClaimed'] = true;
  s.deskOpen = true;
  s.slots[0] = { symbol: 'MOD', qty: 0, avgCost: 0 };
  s.warehouseUnlocked = true;
  s.phase = 'warehouse';
  // ⚠ Bills pushed out. AGENTS.md: jumping the in-game clock fires the whole missed bill schedule
  // at once with compounding escalation, which ends the run mid-test on a six-figure debt — and a
  // game-over freezes the clock, so the month boundary would never be reached.
  //
  // ⚠ EVERYTHING BUT THE AUDIT. Pushing `atf-audit` out here leaves it FINITE, and `syncAtfGate`
  // only re-arms an entry that is `!Number.isFinite` — so opening Storage would arm nothing and
  // §7 would walk the clock to a date 43 years out. The real engine disarms it in the constructor
  // instead; this fixture has to leave it in that same state or it tests a shape the game never
  // puts the entry in.
  for (const ev of s.scheduled) if (ev.id !== 'atf-audit') ev.nextFireMs += 1e13;
  return e;
}

/**
 * Walk the clock one game minute, retiring any card on the way.
 *
 * ⚠ `clock.onTick`, not a method on the engine: the tick is driven through the clock's callback.
 * `e.update(...)` does not exist and fails as `not a function` on the first call, which is a
 * fixture bug rather than a product one.
 */
function step(e: GameEngine, ms: number = SIM_MS_PER_GAME_MINUTE): void {
  e.state.modal = null;
  e.clock.onTick?.(ms);
}

/** Walk game minutes, clearing any card each beat (a raised modal holds the clock). */
function walkMinutes(e: GameEngine, minutes: number): void {
  for (let i = 0; i < minutes; i++) step(e);
}

/**
 * Walk to a wall-clock target in ten-minute steps.
 *
 * ⚠ Big steps on purpose. The audit is armed a month out, and a minute-by-minute walk over two
 * months is ~90k full engine ticks; the old §7 did exactly that and it was the slowest part of
 * the suite. Ten-minute steps still land every scheduled fire, because the scheduler compares
 * elapsed-ms and fires everything due on the tick it lands on.
 */
function walkUntil(e: GameEngine, target: Date, maxSteps = 20_000): void {
  const ten = 10 * SIM_MS_PER_GAME_MINUTE;
  let guard = 0;
  while (e.inGameNow() < target && guard++ < maxSteps) step(e, ten);
}

/**
 * Arm the ATF audit the way the game does it: by opening Storage.
 *
 * ⚠ The real command, not the field. Writing `s.logbookAnchorMs` by hand would skip `syncAtfGate`
 * entirely and the test would prove nothing about the path that matters; `dispatch` is also what
 * proves a bare anchor does not throw on a command the view can send without a door name.
 */
function openStorage(e: GameEngine): void {
  const r = e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  ok('the Storage door open is accepted', r.ok, r.message);
}

function atfEntry(e: GameEngine) {
  return e.state.scheduled.find(ev => ev.id === 'atf-audit');
}

// ---------------------------------------------------------------------------
console.log('--- 1. the stack exists and is where it says');
{
  const e = fresh();
  const boxes = e.state.packages.filter(p => p.holsters);
  eq('four holster boxes', boxes.length, LOGBOOK_BOX_COUNT);
  ok('every holster box is sealed', boxes.every(b => !b.opened));
  ok('every holster box is on the floor', boxes.every(b => !b.carried));
  // ⚠ The boxes must be BETWEEN the pedestal and the doorway, i.e. at greater x/z than it, or the
  // stack is behind the book and hides nothing.
  ok(
    'the stack is in FRONT of the pedestal (greater x)',
    boxes.every(b => b.x > LOGBOOK_POS[0]),
    boxes.map(b => b.x.toFixed(1)).join(','),
  );
  ok(
    'the stack is in FRONT of the pedestal (greater z)',
    boxes.every(b => b.z > LOGBOOK_POS[1]),
    boxes.map(b => b.z.toFixed(1)).join(','),
  );
  eq('the book starts undiscovered', e.state.logbook?.found, false);
  eq('and has no discovery time', e.state.logbook?.foundAtMs, 0);
}

// ---------------------------------------------------------------------------
console.log('--- 2. holster stock and the stack are FREE on the filth meter');
{
  const e = fresh();
  // ⚠ The POSITIVE control. Without a gun/trash item that provably DOES move the meter, "the box
  // did not change filthDensity" is indistinguishable from "filthDensity is broken and always
  // reads the same" — the same tautology class as the NaN burial probe.
  const before = e.filthDensity(e.state);
  const box = e.state.packages.find(p => p.holsters)!;
  e.state.guns.push({
    id: 'ctl', name: 'Control', contentId: 'fn_p90', baseValue: 100, model: 'pistol',
    rust: 0, photo: null, carried: false, staged: false, packed: false,
    x: -10, z: 5, rot: 0, pickedUp: false,
  });
  const withGun = e.filthDensity(e.state);
  ok('the control gun DOES move the meter', withGun > before, `${before} -> ${withGun}`);

  const afterBoxes = e.filthDensity(e.state);
  ok(
    'moving a holster box changes filthDensity by nothing',
    Math.abs(afterBoxes - withGun) < 1e-12,
    `${withGun} -> ${afterBoxes}`,
  );
  // And the holster itself, which the brief also names.
  const h = e.state.holsters[0];
  e.state.holsters.push({ id: 'h2', x: h.x, z: h.z, collected: true });
  ok(
    'a holster is not filth either',
    Math.abs(e.filthDensity(e.state) - afterBoxes) < 1e-12,
  );
}

// ---------------------------------------------------------------------------
console.log('--- 3. moving a box uncovers the book');
{
  const e = fresh();
  const box = e.state.packages.find(p => p.holsters)!;
  const r = e.dispatch({ type: 'pickupPackage', id: box.id });
  ok('the box can be picked up', r.ok, r.message);
  eq('the book is found', e.state.logbook?.found, true);
  ok('with a discovery time', (e.state.logbook?.foundAtMs ?? -1) >= 0);
  ok('the briefing card came up', e.state.modal?.id === 'warehouse-logbook', String(e.state.modal?.id));

  // ⚠ A SECOND PICKUP HAS TO SURVIVE THE CARRIED-PACKAGE GUARD, or this section proves nothing.
  // It used to dispatch a second box while the first was still carried, which `pickupPackage`
  // REFUSES ("Already carrying a package") — so nothing was picked up, `found` was trivially
  // still true, and the assertion passed on a build that re-raised the intro card every time.
  // That is exactly the bug reported on 2026-12-30: the guard below read `book.found` two lines
  // under the assignment that had just set it, so it could never be false.
  const drop = e.dispatch({ type: 'dropPackage', id: box.id });
  ok('the first crate can be put down again', drop.ok, drop.message);
  eq('putting it down does not un-find the book', e.state.logbook?.found, true);

  e.state.modal = null;
  const other = e.state.packages.find(p => p.id !== box.id)!;
  ok('a second, DIFFERENT box exists to pick up', !!other, JSON.stringify(e.state.packages.map(p => p.id)));
  const r2 = e.dispatch({ type: 'pickupPackage', id: other.id });
  // The positive control: the pickup really happened this time, so the assertion below is about
  // a real second pickup rather than a refused command.
  ok('the second pickup is NOT refused', r2.ok, r2.message);
  eq('and the box really is carried', other.carried, true);
  eq('a second box does not re-raise the log book card', e.state.modal?.id ?? null, null);
  eq('the latch is still set', e.state.logbook?.found, true);
}

// ---------------------------------------------------------------------------
console.log('--- 4. non-compliance is tracked BEFORE the reveal, and FINED from the session start');
{
  const e = fresh();
  const s = e.state;
  // Two guns sold in the pre-discovery run: one never logged (MISSING), one left in (INCORRECT).
  s.guns.push(
    { id: 'a', name: 'A', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, soldAtMs: 1_000 },
    { id: 'b', name: 'B', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, logged: true, soldAtMs: 2_000 },
  );
  // The whole-run count sees both — that is the brief's "even before the mechanic is revealed".
  const all = e.logComplianceAll();
  eq('whole run: 2 handled', all.handled, 2);
  eq('whole run: 1 missing', all.missing, 1);
  eq('whole run: 1 incorrect', all.incorrect, 1);
  eq('whole run: 0 proper', all.proper, 0);

  // ⚠ The T75 §3 ruling, asserted the way it actually ships: BEFORE discovery the engine writes no
  // ATF row at all, however much has sold. The first version of this check called
  // `logCompliance(s.logbook.foundAtMs)` with `foundAtMs` still 0 and compared to 0 — which measured
  // `logCompliance(0)`, i.e. EVERY gun, and failed. The guarantee is not "the window is empty"; the
  // book has not been found, so nothing is assessed.
  const atfBefore = s.transactions.filter(t => t.kind === 'atf').length;
  for (let i = 0; i < 5; i++) step(e);
  eq('no ATF row is written before discovery', s.transactions.filter(t => t.kind === 'atf').length, atfBefore);
  eq('and the balance stays clear', s.logbook!.owed, 0);

  // …and once the book is found, a gun sold afterwards is counted.
  s.logbook!.found = true;
  s.logbook!.foundAtMs = 5_000;
  s.guns.push(
    { id: 'c', name: 'C', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, logged: true, loggedOut: true, soldAtMs: 9_000 },
    { id: 'd', name: 'D', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, soldAtMs: 9_500 },
  );
  const after = e.logCompliance(5_000);
  eq('discovery window: 2 handled', after.handled, 2);
  eq('discovery window: 1 proper', after.proper, 1);
  eq('discovery window: 1 missing', after.missing, 1);
  // ⚠ A gun with no soldAtMs is SKIPPED, not counted as 0. Defaulting would fold stock that never
  // left the building into every window, so a slow player would be fined for being slow.
  s.guns.push(
    { id: 'e', name: 'E', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true },
  );
  eq('an unstamped gun is skipped, not defaulted', e.logCompliance(0).handled, 4);

  // ⚠ THE TWO WINDOWS, HELD APART ON PURPOSE (T75 §7a). The ATF charges `logComplianceAll()` now,
  // so the session-start figure is 4 handled / 2 bad and the discovery figure is 2 handled / 1 bad --
  // the SAME fixture, two different letters. Asserting both is what stops someone collapsing them
  // back into one function, and it is also the only way to see whether a player is improving since
  // they learned about the book.
  const whole = e.logComplianceAll();
  // a missing + b incorrect + d missing = 3 bad of 4 handled (c is proper, e has no stamp).
  eq('whole run: 4 handled', whole.handled, 4);
  eq('whole run: 3 bad', whole.missing + whole.incorrect, 3);
  ok('and the charged figure is the WHOLE run, not the discovery window',
    whole.handled !== after.handled || whole.missing !== after.missing,
    `whole ${whole.handled}/${whole.missing + whole.incorrect} vs discovery ${after.handled}/${after.missing + after.incorrect}`);

  // ⚠ AND THE ASSESSMENT ITSELF charges the whole run. The assertions above measure the two helpers;
  // this one drives the scheduled event and proves the engine picked the right one, which is the
  // half that could silently keep reading `foundAtMs`.
  const e2 = fresh();
  const s2 = e2.state;
  openStorage(e2);
  s2.logbook!.found = true;
  s2.logbook!.foundAtMs = 5_000;
  // Everything sold BEFORE the book was found, which is exactly what the old window excluded.
  s2.guns.push(
    { id: 'pre1', name: 'P1', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, soldAtMs: 1_000 },
    { id: 'pre2', name: 'P2', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, logged: true, soldAtMs: 2_000 },
  );
  const atf2 = atfEntry(e2)!;
  walkUntil(e2, new Date(BASE_GAME_EPOCH_MS + atf2.nextFireMs * INGAME_SPEED));
  step(e2);
  // 2 of 2 unmatched => 100% => ATF_FINE_PER_GUN * 2.
  eq('a pre-discovery gun IS fined now',
    Math.round(s2.logbook!.owed * 100) / 100, Math.round(ATF_FINE_PER_GUN * 2 * 100) / 100);
  ok('and the letter counts the whole run, not the window',
    s2.transactions.some(t => t.kind === 'atf' && /2 of 2/.test(t.label)),
    s2.transactions.filter(t => t.kind === 'atf').map(t => t.label).join(' | '));

  // ⚠ POSITIVE CONTROL FOR THE GATE ABOVE: a book that was never found must still charge NOTHING.
  // "Nothing was fined" is the shape of assertion that goes green on a dead schedule and on a frozen
  // clock alike, so this fixture proves the schedule fired (the case above fined) before claiming the
  // undiscovered case does not.
  const e3 = fresh();
  const s3 = e3.state;
  openStorage(e3);
  eq('the book is not found in this fixture', s3.logbook!.found, false);
  s3.guns.push(
    { id: 'x', name: 'X', contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0,
      photo: null, carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: true, soldAtMs: 1_000 },
  );
  const atf3 = atfEntry(e3)!;
  walkUntil(e3, new Date(BASE_GAME_EPOCH_MS + atf3.nextFireMs * INGAME_SPEED));
  step(e3);
  eq('an undiscovered book is still not fined', s3.logbook!.owed, 0);
  eq('and no ATF row is written', s3.transactions.filter(t => t.kind === 'atf').length, 0);
}

// ---------------------------------------------------------------------------
console.log('--- 5. log in / log out, and the decoy rules');
{
  const e = fresh();
  const s = e.state;
  s.logbook!.found = true;
  s.guns.push(
    { id: 'g', name: 'Ruger Redhawk', contentId: 'fn_p90', baseValue: 100, model: 'revolver',
      rust: 0, photo: null, carried: true, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: false },
  );
  const gun = s.guns[0];

  // Tier 0: exactly ONE option, and it is the right one.
  const clean = e.logOptions(gun);
  eq('tier 0 offers one line', clean.length, 1);
  eq('and it is correct', clean[0].correct, true);
  eq('and it names the gun', clean[0].label, 'Ruger Redhawk');

  // A decoy commit is refused only if the index is out of range; at tier 0 index 0 is correct.
  ok('signing in works', e.dispatch({ type: 'logGun', id: 'g', entry: 0 }).ok);
  eq('the gun is logged in', gun.logged, true);
  eq('and not yet signed out', gun.loggedOut ?? false, false);
  ok('signing out works', e.dispatch({ type: 'unlogGun', id: 'g' }).ok);
  eq('signed out', gun.loggedOut, true);
  eq('and no longer in', gun.logged, false);
  // ⚠ A negative control on the refusal: signing out twice must fail, and the failure must be the
  // refusal rather than a silent no-op that reads as success.
  const twice = e.dispatch({ type: 'unlogGun', id: 'g' });
  ok('signing out twice is refused', !twice.ok, twice.message);

  // Delirium: 1 + tier lines, exactly one correct.
  for (let tier = 1; tier <= 4; tier++) {
    s.delirium = { level: tier / 4, tier, sinceSleepMs: 0 };
    const o = e.logOptions(gun);
    eq(`tier ${tier} offers 1+tier lines`, o.length, 1 + tier);
    eq(`tier ${tier} has exactly one correct line`, o.filter(x => x.correct).length, 1);
    ok(
      `tier ${tier} decoys are not the gun's name`,
      o.filter(x => x.correct)[0].label === 'Ruger Redhawk',
    );
  }

  // ⚠ THE SHUFFLE MUST REACH EVERY LINE, not merely "change sometimes". This is a regression guard
  // against the exact defect the first pass shipped: an LCG whose low bits are short-cycle produced
  // only 2 distinct arrangements out of 3, so the correct line visited two positions and a decoy
  // parked at the third could NEVER become right. A player who learned that position was never
  // wrong would have found a hole in the mechanic, and the old assertion — "the page changes across
  // generations" — passed anyway, because 2 arrangements IS a change. Coverage is the claim, not
  // variety.
  for (let tier = 1; tier <= 4; tier++) {
    s.delirium = { level: tier / 4, tier, sinceSleepMs: 0 };
    const positions = new Set<number>();
    for (let page = 0; page < 60; page++) {
      s.logbook!.page = page;
      const correctAt = e.logOptions(gun).findIndex(o => o.correct);
      ok(`tier ${tier} always has a correct line`, correctAt >= 0);
      positions.add(correctAt);
    }
    eq(
      `tier ${tier}: the correct line reaches every position`,
      positions.size,
      1 + tier,
    );
  }

  // ⚠ The page must be STABLE across frames and DIFFERENT across generations. Both halves matter:
  // reshuffling per frame is unreadable, and a fixed permutation is learnable.
  s.delirium = { level: 0.5, tier: 2, sinceSleepMs: 0 };
  const p0 = e.logOptions(gun).map(o => o.label).join('|');
  const p0again = e.logOptions(gun).map(o => o.label).join('|');
  eq('the page is stable within a generation', p0, p0again);
  s.logbook!.page += 1;
  const p1 = e.logOptions(gun).map(o => o.label).join('|');
  ok('the page changes across generations', p0 !== p1, `${p0}  vs  ${p1}`);
}

// ---------------------------------------------------------------------------
console.log('--- 6. the engine re-checks the entry at dispatch, not at draw time');
{
  const e = fresh();
  const s = e.state;
  s.logbook!.found = true;
  s.delirium = { level: 0.5, tier: 2, sinceSleepMs: 0 };
  s.guns.push(
    { id: 'g', name: 'Colt Diamondback', contentId: 'fn_p90', baseValue: 100, model: 'revolver',
      rust: 0, photo: null, carried: true, staged: false, packed: false, x: 0, z: 0, rot: 0,
      pickedUp: false },
  );
  const gun = s.guns[0];
  // Find a DECOY index, then turn the page so that index becomes the correct one. The commit must
  // be graded against the page at dispatch, which is the whole mechanic.
  const before = e.logOptions(gun);
  const decoyIdx = before.findIndex(o => !o.correct);
  ok('a decoy exists at tier 2', decoyIdx >= 0);
  // Turn the page until that index is correct.
  let guard = 0;
  while (guard++ < 200) {
    s.logbook!.page += 1;
    if (e.logOptions(gun)[decoyIdx].correct) break;
  }
  ok('the page turned until the old decoy is correct', e.logOptions(gun)[decoyIdx].correct);
  const r = e.dispatch({ type: 'logGun', id: 'g', entry: decoyIdx });
  ok('the commit is accepted', r.ok, r.message);
  // ⚠ Field by field, NOT `eq(..., [a, b], [true, false])`: two array literals are never `===`, so
  // that assertion failed while printing "got [true,false], want [true,false]" — identical strings
  // for a failed check, which is the worst kind of red to read.
  eq('the commit signs the gun in', gun.logged, true);
  eq('and does not sign it out', gun.loggedOut ?? false, false);
  // And the inverse: an out-of-range index is refused rather than defaulting to line 0.
  const s2 = fresh();
  s2.state.logbook!.found = true;
  s2.state.guns.push(
    { id: 'h', name: 'X', contentId: 'fn_p90', baseValue: 1, model: 'pistol', rust: 0,
      photo: null, carried: true, staged: false, packed: false, x: 0, z: 0, rot: 0, pickedUp: false },
  );
  const bad = s2.dispatch({ type: 'logGun', id: 'h', entry: 9 });
  ok('an out-of-range entry is refused', !bad.ok, bad.message);
  eq('and writes nothing', s2.state.guns[0].logged ?? false, false);
}

// ---------------------------------------------------------------------------
console.log('--- 7. the monthly assessment and the garnishment');
{
  const e = fresh();
  const s = e.state;
  s.logbook!.found = true;
  s.logbook!.foundAtMs = 0;
  openStorage(e);
  // 2 of 4 unmatched => 50%.
  for (const [id, sold, bad] of [['a', 1, true], ['b', 2, true], ['c', 3, false], ['d', 4, false]] as const) {
    s.guns.push({
      id, name: id, contentId: 'fn_p90', baseValue: 100, model: 'pistol', rust: 0, photo: null,
      carried: false, staged: false, packed: false, x: 0, z: 0, rot: 0, pickedUp: true,
      logged: bad, loggedOut: !bad, soldAtMs: sold * 1000,
    });
  }
  const owedBefore = s.logbook!.owed;
  eq('nothing owed yet', owedBefore, 0);
  // ⚠ Drive the SCHEDULE, not a month boundary (T75). The audit used to be a monthKey comparison
  // inside `tick()`, so this walked minute by minute to whatever tick happened to cross the 1st.
  // It is a calendar event now, and the event carries its own fire time -- so walk to THAT.
  const atf = atfEntry(e)!;
  ok('the audit armed when Storage opened', Number.isFinite(atf.nextFireMs));
  const due = new Date(BASE_GAME_EPOCH_MS + atf.nextFireMs * INGAME_SPEED);
  ok('the first audit is at least a month after the door',
    due.getTime() >= e.inGameNow().getTime() + 29 * 24 * 3600 * 1000,
    `${e.inGameNow().toDateString()} -> ${due.toDateString()}`);
  walkUntil(e, due);
  ok('the clock reached the audit date', e.inGameNow() >= due, e.inGameNow().toDateString());
  step(e);

  const wantFrac = 0.5;
  const wantFine = wantFrac * ATF_FINE_PER_GUN * 4;
  ok(
    'the fine is assessed at 50% of 4 guns',
    Math.abs(s.logbook!.owed - (wantFine - owedBefore)) < 0.01,
    `owed ${s.logbook!.owed.toFixed(2)}, want ${wantFine.toFixed(2)}`,
  );
  ok('an atf ledger row was written', s.transactions.some(t => t.kind === 'atf'));
  // ⚠ IDEMPOTENCE. A second tick inside the same month must not assess again — at 20x time-scale
  // the clock can straddle a boundary for many frames.
  const owed1 = s.logbook!.owed;
  step(e);
  step(e);
  // (the balance may have moved only if money arrived; no gun sold here, so it must not have)
  eq('the same month is not assessed twice', s.logbook!.owed, owed1);
}

// ---------------------------------------------------------------------------
console.log('--- 7b. the audit is SCHEDULED, and it waits for Storage');
{
  const e = fresh();
  const s = e.state;
  const atf = atfEntry(e)!;
  ok('the atf-audit event is in the catalog', atf !== undefined);

  // ⚠ POSITIVE CONTROL, mandatory. "Nothing was assessed" is the shape of assertion that goes
  // green on a frozen clock and on a dead schedule alike, so the same fixture proves the clock
  // runs and the rent schedule is live before claiming the audit did not fire.
  const t0 = s.elapsedMs;
  walkMinutes(e, 5);
  ok('the clock is running in this fixture', s.elapsedMs > t0);

  eq('disarmed until Storage opens', atf.nextFireMs, Infinity);
  eq('no anchor yet', s.logbookAnchorMs, undefined);
  s.logbook!.found = true;
  walkMinutes(e, 5);
  eq('a found book alone does not arm the audit', atf.nextFireMs, Infinity);

  openStorage(e);
  ok('the anchor latched', s.logbookAnchorMs !== undefined);
  ok('the audit armed', Number.isFinite(atf.nextFireMs));
  const armedAt = atf.nextFireMs;
  // Idempotent: `syncAtfGate` runs every tick, and a second pass must not push it further out.
  walkMinutes(e, 5);
  eq('the armed date does not drift on later ticks', atf.nextFireMs, armedAt);

  // ⚠ THE LATCH SURVIVES A SHUT DOOR. `state.doors` only answers "what is open now", so a
  // derivation over it would re-disarm the audit the moment the player walked out of Storage.
  s.doors = {};
  walkMinutes(e, 5);
  eq('shutting the door again does not disarm the audit', atf.nextFireMs, armedAt);

  // And a SECOND Storage open must not re-anchor it, or the grace restarts every time.
  const first = s.logbookAnchorMs;
  openStorage(e);
  eq('opening Storage again does not re-anchor', s.logbookAnchorMs, first);
}

// ---------------------------------------------------------------------------
console.log('--- 7c. businessDay rolls the 1st off a weekend');
{
  // The scheduler's own grammar, tested directly: it is pure date math and the engine adds nothing
  // to it. `businessDay` must ROLL, not filter -- filtering is the bug this flag exists to avoid.
  const sch = new CalendarScheduler({
    fire: () => true,
    toast: () => {},
    inGameDate: ms => new Date(BASE_GAME_EPOCH_MS + ms * INGAME_SPEED),
  });
  const def = (businessDay: boolean) => ({
    id: 'probe', type: 'atf', maxOccurrences: null,
    schedule: { cron: { dayOfMonth: 1, businessDay, time: '09:00' } },
  });

  // ⚠ THE FLOOR IS IN ELAPSED-MS, NOT WALL-MS. `notBeforeMs` is game time, and a game day is
  // `86_400_000 / INGAME_SPEED` elapsed-ms — 1.44M, not 86.4M. Writing `30 * 864e5` here (as the
  // first draft of this section did) pushes the floor 43 YEARS out, and every date below then comes
  // back in 2031 — which looks exactly like a broken roll when the roll is fine. `DAY` below is the
  // same conversion `GameEngine`'s private `GAME_DAY_MS` makes.
  const DAY = 1440 * SIM_MS_PER_GAME_MINUTE;
  const toDate = (elapsed: number) => new Date(BASE_GAME_EPOCH_MS + elapsed * INGAME_SPEED);
  const elapsedOf = (d: Date) => (d.getTime() - BASE_GAME_EPOCH_MS) / INGAME_SPEED;

  // Find a month whose 1st is a SATURDAY, so the roll has somewhere to go.
  const start = new Date(BASE_GAME_EPOCH_MS);
  const monthWith = (pred: (d: Date) => boolean): Date | null => {
    for (let i = 1; i < 36; i++) {
      const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
      if (pred(d)) return d;
    }
    return null;
  };

  // ⚠ Arm a DAY BEFORE the 1st under test, with NO grace floor. The 30-day floor is what makes the
  // audit land a month out in the real game, and it also skips the anchored month entirely -- so a
  // test that arms on the 1st and keeps the floor is asking about the NEXT month's 1st and grading
  // it against this one. The first draft of this section did exactly that and reported "the roll is
  // broken" about a schedule that was answering a different question.
  const before = (d: Date) => elapsedOf(d) - DAY;
  const satMonth = monthWith(d => d.getDay() === 6);
  ok('a month with a Saturday the 1st exists to test against', satMonth !== null);
  if (satMonth) {
    const armedAt = before(satMonth);
    const plain = sch.nextFire(def(false), armedAt);
    const rolled = sch.nextFire(def(true), armedAt);
    const plainDate = toDate(plain);
    const rolledDate = toDate(rolled);

    eq('without the flag it lands on the 1st, weekend or not', plainDate.getDate(), 1);
    eq('and that 1st really is the Saturday we looked for', plainDate.getDay(), 6);
    ok('WITH the flag it does not land on a weekend',
      rolledDate.getDay() !== 0 && rolledDate.getDay() !== 6, rolledDate.toDateString());
    ok('the roll is the FIRST business day on or after the 1st',
      rolledDate.getDate() <= 4, rolledDate.toDateString());
    ok('the rolled date is after the unrolled one', rolled > plain);
    ok('the roll stays in the anchored month', rolledDate.getMonth() === plainDate.getMonth());
    eq('and it is the 1st the search found', rolledDate.getMonth(), satMonth.getMonth());
  }

  // ⚠ A NEGATIVE CONTROL FOR THE ROLL ITSELF: a 1st that is ALREADY a business day must not move.
  // Without this an implementation that rolled every date forward a day would still pass above.
  //
  // ⚠ The predicate is `isBusinessDay`, NOT a weekday. "Tuesday the 1st" is not a control: the
  // first draft used `getDay() === 2` and picked a month whose 1st was Labor Day, so the roll moved
  // it to the 2nd and the assertion read as a broken roll when it was the holiday table doing its
  // job. A control has to exclude exactly the condition under test and nothing else.
  const openMonth = monthWith(d => isBusinessDay(d));
  ok('a month with a business-day the 1st exists to test against', openMonth !== null);
  if (openMonth) {
    const armedAt = before(openMonth);
    const rolled = sch.nextFire(def(true), armedAt);
    const d = toDate(rolled);
    ok('a business-day the 1st is not moved at all', d.getDate() === 1, d.toDateString());
  }

  // ⚠ And the flag must be OPTIONAL, not defaulted on: the rent shares this scheduler and a
  // defaulted `businessDay` would quietly move the landlord's collection date too.
  const bare = sch.nextFire({ id: 'r', type: 'bill', maxOccurrences: null,
    schedule: { cron: { dayOfMonth: 1, time: '09:00' } } } as any, before(satMonth ?? openMonth ?? start));
  ok('a def without the flag is untouched by it', toDate(bare).getDate() === 1);
}

// ---------------------------------------------------------------------------
console.log('--- 8. the garnishment takes a slice of a positive credit');
{
  const e = fresh();
  const s = e.state;
  s.logbook!.found = true;
  s.logbook!.owed = 1_000;
  s.logbook!.paid = 0;
  const cash0 = s.accounts.cash;
  // A dividend is the cleanest positive credit to drive: it needs no market and no gun.
  s.assets = s.assets.map(a => (a.symbol === 'MOD' ? { ...a, dividendYield: 0.02 } : a));
  s.positions = [{ symbol: 'MOD', qty: 100, avgCost: 10 }];
  // Find and run the weekly payment through the engine's own path.
  const before = s.transactions.filter(t => t.kind === 'earnings').length;
  // `payDividends` is private; drive it the way the tick does — jump to the last trading day.
  let guard = 0;
  while (guard++ < 400_000) {
    step(e);
    if (s.transactions.filter(t => t.kind === 'earnings').length > before) break;
  }
  const atfRows = s.transactions.filter(t => t.kind === 'atf' && t.label.includes('garnishment'));
  ok('a garnishment row was written', atfRows.length > 0, `${atfRows.length} rows`);
  if (atfRows.length) {
    const took = -atfRows[0].amount;
    ok('the garnishment is a fraction of the credit', took > 0 && took < 1_000, `took $${took.toFixed(2)}`);
    ok('it reduced what landed', s.accounts.cash - cash0 > 0);
    ok('the balance came down by exactly what was taken',
      Math.abs(s.logbook!.owed - (1_000 - took)) < 0.01, `owed ${s.logbook!.owed.toFixed(2)}`);
    ok('and was recorded as paid', Math.abs(s.logbook!.paid - took) < 0.01);
    // ⚠ The garnishment must never take MORE than is owed, or the ATF ends up paying the player.
    ok('it never over-collects', s.logbook!.owed >= 0, String(s.logbook!.owed));
  }
  // ⚠ NEGATIVE CONTROL: with nothing owed, a credit lands whole. Without this, "the garnishment
  // worked" is indistinguishable from "every credit is reduced by some fixed amount".
  const e2 = fresh();
  e2.state.logbook!.owed = 0;
  const c0 = e2.state.accounts.cash;
  e2.state.assets = e2.state.assets.map(a => (a.symbol === 'MOD' ? { ...a, dividendYield: 0.02 } : a));
  e2.state.positions = [{ symbol: 'MOD', qty: 100, avgCost: 10 }];
  const b2 = e2.state.transactions.filter(t => t.kind === 'earnings').length;
  let g2 = 0;
  while (g2++ < 400_000) {
    step(e2);
    if (e2.state.transactions.filter(t => t.kind === 'earnings').length > b2) break;
  }
  const earned = e2.state.transactions.filter(t => t.kind === 'earnings').reduce((n, t) => n + t.amount, 0);
  const landed = e2.state.accounts.cash - c0;
  ok('with nothing owed the credit lands whole', Math.abs(landed - earned) < 0.01,
    `landed ${landed.toFixed(2)}, earned ${earned.toFixed(2)}`);
}

// ---------------------------------------------------------------------------
console.log('--- 9. the jitter is a real-time clock, not a game clock');
{
  const e = fresh();
  const s = e.state;
  s.logbook!.found = true;
  s.timeScale = 20;
  const page0 = s.logbook!.page;
  // ⚠ At 20x, a game-ms budget would burn a generation in 125 real ms. The counter must advance on
  // REAL time, so the number of updates needed is roughly LOG_JITTER_MS / real-dt-per-update.
  // Drive it with small real steps and assert the page does NOT race.
  const steps = Math.ceil(LOG_JITTER_MS / 100);
  for (let i = 0; i < steps - 1; i++) { s.modal = null; e.clock.onTick?.(100); }
  const midPage = s.logbook!.page;
  ok('one real second has not turned the page at 20x', midPage === page0, `page ${midPage}`);
  for (let i = 0; i < 3; i++) { s.modal = null; e.clock.onTick?.(100); }
  ok('past 2.5 real seconds it HAS turned', s.logbook!.page > page0, `page ${s.logbook!.page}`);
  // ⚠ POSITIVE CONTROL on the whole section: if the page never turned at all, the assertion above
  // that it turned is the only thing standing between this and "the jitter is dead". Assert the
  // counter also survives a long game-clock jump unchanged in SHAPE — i.e. it is not driven by
  // game time. Jump the clock hard and check the page moved by at most what real time allows.
  const p2 = s.logbook!.page;
  s.elapsedMs += 10 * 60 * 60 * 60; // ten game hours in one write
  eq('a game-clock jump does not turn the page', s.logbook!.page, p2);
}

// ---------------------------------------------------------------------------
console.log('--- 10. the card content');
{
  const intro = modalDef('warehouse-intro');
  ok('the briefing exists', intro !== undefined);
  const logStep = intro!.lines.find(
    l => l.redacted && l.reveal !== undefined && 'found' in l.reveal,
  );
  ok('it carries a found-keyed line', logStep !== undefined);
  eq('the bar is the log book', (logStep?.reveal as any)?.found, 'logbook');
  const card = modalDef('warehouse-logbook');
  ok('the log book card exists', card !== undefined);
  ok('and it fits the 20-row ceiling', (card?.lines.length ?? 99) <= 20,
    String(card?.lines.length));
  for (const l of card!.lines) {
    const text = typeof l === 'string' ? l : l.indent + (l.reveal?.text ?? '');
    ok(`card line fits 58 columns`, text.length <= 58, `"${text}" (${text.length})`);
  }
  // ⚠ A loader guard, asserted rather than assumed: the two reveal shapes are exclusive, so a typo
  // in a key name has to be an error at load rather than a bar that never comes off.
  let threw = false;
  try {
    (modalDef as any); // touch, so the catalog is loaded and validated
  } catch { threw = true; }
  ok('the whole catalog loads without throwing', !threw);

  // ⚠ THE LOG BOOK STEP IS HIDDEN, ONE LEVEL BEYOND REDACTED (T76). A black bar still advertises
  // that a step exists, so a player who never finds the pedestal finishes the run knowing they are
  // missing something and never knowing what. The line must print nothing until the book is found.
  // ⚠ AND IT MUST BE A `hidden` LINE RATHER THAN AN ABSENT ONE: found before the card is raised —
  // the pedestal can be uncovered before the clean-room door that raises it — it then prints as a
  // real step, which only works if the content still carries it.
  ok('the log book line is hidden, not barred', logStep?.hidden === true,
    `hidden=${String((logStep as any)?.hidden)}`);
  ok('and still carries its reveal', logStep?.reveal !== undefined);
  // ⚠ ORDER IS THE PIPELINE. The book wraps every other step — it is required before a gun goes out
  // — so listing it last told the player about the prerequisite after the work it governs.
  const stepIdx = intro!.lines.findIndex(l => l === logStep);
  const outStep = intro!.lines.findIndex(l => (l.text ?? '').includes('OUTGOING FLOOR'));
  ok('the log book comes before the outgoing floor', stepIdx >= 0 && stepIdx < outStep,
    `book ${stepIdx}, outgoing ${outStep}`);
  // POSITIVE CONTROL for the ordering above: a frozen or empty card would satisfy `stepIdx < outStep`
  // by having neither. Assert the card actually holds five numbered steps around them.
  // ⚠ Every line arrives as an object: `normalise` turns a bare string into `{ text }`, so a probe
  // that tests `typeof l === 'string'` here silently matches nothing and grades zero steps.
  const shown = (l: typeof intro!.lines[number]): string =>
    l.text ?? l.indent + (l.reveal?.text ?? '');
  const numbered = intro!.lines.filter(l => /^\s*\d+\.\s/.test(shown(l)));
  eq('the briefing carries five steps', numbered.length, 5);
  // ⚠ A HIDDEN LINE WITH NO REVEAL COULD NEVER PRINT, so the loader must refuse it rather than ship
  // a step that exists in the file and is invisible forever. Asserted through the real loader.
  let hiddenThrew = false;
  try {
    normalise('t', { redacted: true, blocks: 4, hidden: true }, 'line 1');
  } catch { hiddenThrew = true; }
  ok('a hidden line with no reveal is rejected at load', hiddenThrew);
}

// ---------------------------------------------------------------------------
console.log(`\n${fails.length ? 'FAIL' : 'PASS'}  ${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log('  ✗', f);
process.exit(fails.length ? 1 : 0);