/**
 * T74 — the "Outside Place" exit: close enough, and looking at it.
 *
 * ⚠ T76 AMENDED the contract these assertions used to check. `exitOutside` no longer moves the phase
 * to `credits`; it sets `exiting`, and a separate `enterCredits` command — which the walk-out
 * cutscene dispatches when the fade finishes — makes the credits real. So "the door wins" is now
 * `exiting === true` while the phase is still `warehouse`, and the two assertions that said
 * `phase === 'credits'` right after the dispatch were red on a working build. They moved with the
 * ruling rather than being deleted: §1/§2 now check the moment AND the consequence, and §8 covers
 * the reversal, which had no coverage at all because it did not exist.
 *
 * Run: npx esbuild test-frontdoor.ts --bundle --platform=node --outfile=/tmp/frontdoor.mjs \
 *        --loader:.json=json && node /tmp/frontdoor.mjs
 *
 * ⚠ This file can only test HALF the gate. The engine refuses on DISTANCE; the LOOK condition
 * lives in the renderer, which needs three.js and a DOM, so `nearby()` is not reachable headlessly.
 * Everything below is the consequence-side guard. The view-side half has to be checked in a
 * browser — and a green run here is NOT evidence the prompt is right.
 *
 * ⚠ And the position gate is only testable at all because `playerX`/`playerZ` exist on state. A
 * fixture that never sets them is testing the refusal path, which passes for the wrong reason:
 * "not at the door" is the answer for a player who IS at the door but whose position was never
 * reported. §4 pins that separately.
 */
import { FRONT_DOOR, GameEngine } from './src/engine/GameEngine';
import { REENTRY_POS } from './src/engine/types';

(globalThis as Record<string, unknown>).localStorage = {
  _d: new Map<string, string>(),
  getItem(k: string) { return this._d.get(k) ?? null; },
  setItem(k: string, v: string) { this._d.set(k, v); },
  removeItem(k: string) { this._d.delete(k); },
  clear() { this._d.clear(); },
  key: () => null, length: 0,
};

let pass = 0, fail = 0;
function ok(name: string, cond: boolean, extra = ''): void {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
}
function head(t: string): void { console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 58 - t.length))}`); }

/** In the warehouse, standing at (x, z). */
function at(x: number | undefined, z: number | undefined): GameEngine {
  const e = new GameEngine();
  e.dispatch({ type: 'newGame' });
  e.state.phase = 'warehouse';
  e.state.warehouseUnlocked = true;
  if (x !== undefined && z !== undefined) { e.state.playerX = x; e.state.playerZ = z; }
  return e;
}

/** XZ distance from the door's interaction point. */
const dFrom = (x: number, z: number): number => Math.hypot(x - FRONT_DOOR.x, z - FRONT_DOOR.z);

// ═══════════════════════════════════════════════════════════════════════════════
head('1. the positive control — at the door, it works');
{
  // Without this every refusal below is unfalsifiable: a gate that always refused would be green.
  const e = at(FRONT_DOOR.x, FRONT_DOOR.z);
  const r = e.dispatch({ type: 'exitOutside' });
  ok('standing on the interaction point wins', r.ok, r.message);
  ok('and opens the door — `exiting`, not yet credits', e.state.exiting === true,
    `exiting=${e.state.exiting}`);
  ok('the phase is still the warehouse (the cutscene owns the transition)',
    e.state.phase === 'warehouse', `phase=${e.state.phase}`);
  ok('enterCredits then makes it real', e.dispatch({ type: 'enterCredits' }).ok);
  ok('the credits phase is reached', e.state.phase === 'credits', `phase=${e.state.phase}`);
  ok('`exiting` is consumed', e.state.exiting === false);
  ok('and `won` is a fact that outlives it', e.state.won === true);
}

head('2. one stride out is still close enough');
{
  // The player cannot reach the interaction point exactly — it floats 1.2 m inside the wall at
  // x 17. A range that only accepted the exact point would be unreachable in play, so the boundary
  // has to sit outside where a body can actually stand.
  const e = at(FRONT_DOOR.x + 0.9, FRONT_DOOR.z);
  const r = e.dispatch({ type: 'exitOutside' });
  ok('0.9 m out (where the wall lets you stand) wins', r.ok, r.message);
  ok('and opens the door', e.state.exiting === true, `exiting=${e.state.exiting}`);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('2b. ⚠ the door cannot be opened twice, and the credits cannot be reached twice');
{
  // A second `exitOutside` while the cutscene is playing would restart the walk from wherever the
  // player had got to, and an `enterCredits` without an `exiting` would let any caller — a save,
  // a debug command, a stale dispatch — land on the win screen having never been outside.
  const e = at(FRONT_DOOR.x, FRONT_DOOR.z);
  ok('first open wins', e.dispatch({ type: 'exitOutside' }).ok);
  const again = e.dispatch({ type: 'exitOutside' });
  ok('a second open is refused', !again.ok, again.message);
  ok('`exiting` survives the refusal', e.state.exiting === true);

  const fresh = at(FRONT_DOOR.x, FRONT_DOOR.z);
  const noExit = fresh.dispatch({ type: 'enterCredits' });
  ok('credits without exiting is refused', !noExit.ok, noExit.message);
  ok('and does not fabricate a win', fresh.state.phase === 'warehouse' && fresh.state.won !== true);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('3. across the room, it is refused');
{
  const cases: [number, number, string][] = [
    [FRONT_DOOR.x - 2.0, FRONT_DOOR.z, '2.0 m back'],
    [FRONT_DOOR.x - 5.0, FRONT_DOOR.z, '5.0 m back'],
    [FRONT_DOOR.x - 20.0, 0, 'across the work room'],
    [FRONT_DOOR.x, FRONT_DOOR.z + 15.0, 'down the building'],
  ];
  for (const [x, z, label] of cases) {
    const e = at(x, z);
    const r = e.dispatch({ type: 'exitOutside' });
    ok(`${label} is refused`, !r.ok, r.message);
    // ⚠ `phase === 'warehouse'` alone is a WEAK negative now that `exitOutside` stops moving the
    // phase at all — it would be true even if the door opened. `exiting` is the thing that must not
    // be set, so that is what is asserted.
    ok(`${label} does NOT open the door`, e.state.exiting !== true, `exiting=${e.state.exiting}`);
  }
}

head('4. ⚠ just outside the range, and just inside — the boundary is real');
{
  // A range read off a constant rather than measured: if FRONT_DOOR.range ever changes, these two
  // move with it and the fixture still says something. A hardcoded 1.5/1.7 pair would go on
  // passing while the product's radius changed under it.
  const inside = FRONT_DOOR.range - 0.05;
  const outside = FRONT_DOOR.range + 0.05;
  const eIn = at(FRONT_DOOR.x - inside, FRONT_DOOR.z);
  ok(`inside the range (${inside.toFixed(2)} m) wins`, eIn.dispatch({ type: 'exitOutside' }).ok);
  const eOut = at(FRONT_DOOR.x - outside, FRONT_DOOR.z);
  const rOut = eOut.dispatch({ type: 'exitOutside' });
  ok(`outside the range (${outside.toFixed(2)} m) is refused`, !rOut.ok, rOut.message);
  ok('and does not open the door', eOut.state.exiting !== true);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('5. ⚠ an unreported position REFUSES — it does not default to "at the door"');
{
  // The failure this guards is silent in the wrong direction: a command that ends the game when
  // nobody has said where the player is would fire for every dispatch from a save that never
  // visited the warehouse.
  const e = at(undefined, undefined);
  const r = e.dispatch({ type: 'exitOutside' });
  ok('no position is refused', !r.ok, r.message);
  ok('no position does NOT open the door', e.state.exiting !== true, `exiting=${e.state.exiting}`);
}

head('6. the phase gate still comes first');
{
  // Standing at the door but not in the warehouse: the old failure was a credit roll off the
  // trading desk, which is a screen the exit has no business reaching.
  const e = at(FRONT_DOOR.x, FRONT_DOOR.z);
  e.state.phase = 'trading';
  const r = e.dispatch({ type: 'exitOutside' });
  ok('refused outside the warehouse', !r.ok, r.message);
  ok('phase is untouched', e.state.phase === 'trading');
}

head('7. a refusal leaves the run intact');
{
  // `fail()` must not half-apply. Checked on state rather than on the message: a refusal that had
  // already written `phase` would still report !ok and read as clean.
  const e = at(FRONT_DOOR.x - 8, FRONT_DOOR.z);
  const before = e.state.phase;
  e.dispatch({ type: 'exitOutside' });
  ok('phase unchanged', e.state.phase === before, `phase=${e.state.phase}`);
  ok('the message names the door', /front door/i.test(
    e.dispatch({ type: 'exitOutside' }).message ?? ''), 'message missing');
}

// ═══════════════════════════════════════════════════════════════════════════════
head('8. ⚠ T76 — the reversal: the credits are not the end of the run');
{
  const e = at(FRONT_DOOR.x, FRONT_DOOR.z);
  e.dispatch({ type: 'exitOutside' });
  e.dispatch({ type: 'enterCredits' });
  ok('precondition: at the credits screen', e.state.phase === 'credits');

  const back = e.dispatch({ type: 'backToGrind' });
  ok('going back in is accepted', back.ok, back.message);
  ok('the player is back in the warehouse', e.state.phase === 'warehouse', `phase=${e.state.phase}`);
  ok('standing just inside the front door',
    e.state.playerX === REENTRY_POS[0] && e.state.playerZ === REENTRY_POS[1],
    `pos=${e.state.playerX},${e.state.playerZ}`);
  ok('`entering` is raised for the arrival animation', e.state.entering === true);
  ok('⚠ and `won` is NOT cleared — the run was won, the door is not', e.state.won === true);

  ok('ackEntering clears the one-shot', e.dispatch({ type: 'ackEntering' }).ok);
  ok('`entering` is gone', e.state.entering === false);

  // The whole point of the ticket: the player can go back OUT again, and win again.
  const out2 = e.dispatch({ type: 'exitOutside' });
  ok('the door opens a second time in the same run', out2.ok, out2.message);
  ok('and the credits are reachable again',
    e.dispatch({ type: 'enterCredits' }).ok && e.state.phase === 'credits');
}

head('8b. ⚠ `backToGrind` is gated on the credits screen, not on `won`');
{
  // `won` stays true for the rest of the run, so a command gated on it would be reachable from the
  // warehouse forever — every dispatch of it would teleport a working player to the front door.
  const e = at(FRONT_DOOR.x - 8, FRONT_DOOR.z);
  e.state.won = true;
  const r = e.dispatch({ type: 'backToGrind' });
  ok('won but not at the credits: refused', !r.ok, r.message);
  ok('the player is not teleported',
    e.state.playerX === FRONT_DOOR.x - 8 && e.state.phase === 'warehouse');
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);