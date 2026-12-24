/**
 * T74 — the "Outside Place" exit: close enough, and looking at it.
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
  ok('and rolls the credits', e.state.phase === 'credits', `phase=${e.state.phase}`);
}

head('2. one stride out is still close enough');
{
  // The player cannot reach the interaction point exactly — it floats 1.2 m inside the wall at
  // x 17. A range that only accepted the exact point would be unreachable in play, so the boundary
  // has to sit outside where a body can actually stand.
  const e = at(FRONT_DOOR.x + 0.9, FRONT_DOOR.z);
  const r = e.dispatch({ type: 'exitOutside' });
  ok('0.9 m out (where the wall lets you stand) wins', r.ok, r.message);
  ok('and rolls the credits', e.state.phase === 'credits');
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
    ok(`${label} does NOT roll credits`, e.state.phase === 'warehouse', `phase=${e.state.phase}`);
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
  ok('and stays in the warehouse', eOut.state.phase === 'warehouse');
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
  ok('no position does NOT roll credits', e.state.phase === 'warehouse', `phase=${e.state.phase}`);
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

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);