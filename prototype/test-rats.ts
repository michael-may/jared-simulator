/**
 * T74 — the rats' arrival gate, the tutorial rule that rides it, and the heading the renderer
 * eases toward.
 *
 * Run: npx esbuild test-rats.ts --bundle --platform=node --outfile=/tmp/rats.mjs \
 *        --loader:.json=json && node /tmp/rats.mjs
 *
 * ⚠ THE GATE IS A PAST-TENSE FACT, and every test here is written against that. `state.doors`
 * answers "what is open NOW"; the gate asks "has this EVER been opened". A fixture that opens a
 * door and then closes it and asserts no rats is asserting the wrong thing — and one that checks
 * `state.flags['warehouseUnlocked']`-style namespace entries is reading a field `unlock()` never
 * writes (the rampDelirium trap). Both fields under test here are plain booleans on state.
 *
 * ⚠ AND A FROZEN CLOCK MEANS NO RATS EVER SPAWN, so every arrival assertion below has to get the
 * clock moving first. `deskLive` needs a listed asset; without one, `walkMinutes` returns with
 * `elapsedMs` still 0 and `spawnRats` never runs — which reads exactly like a broken gate.
 */
import rulesJson from './src/assets/game/rules.json';
import { GameEngine, RAT_GATE_ROOMS } from './src/engine/GameEngine';
import type { GameState } from './src/engine/types';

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

const RAT_GATE = ['Loading Dock|Storage', 'Main Work Room|Photo Room', 'Cleaning / Mod|Main Work Room'];

/** A run with the desk live, so `tick()` actually advances `elapsedMs` and rats can spawn. */
function fresh(): { e: GameEngine; s: GameState; walk: (mins: number) => void } {
  const e = new GameEngine();
  e.state.phase = 'warehouse';
  // `deskLive` = deskOpen AND a listed slot. Both, or the clock is frozen and nothing spawns.
  e.state.flags['seedClaimed'] = true;
  e.state.deskOpen = true;
  e.state.slots[0] = { symbol: 'MOD', qty: 0, avgCost: 0 };
  const s = e.state;
  const walk = (mins: number): void => {
    for (let i = 0; i < mins; i++) { s.modal = null; e.tick(1000); }
  };
  return { e, s, walk };
}

// ═══════════════════════════════════════════════════════════════════════════════
head('1. the gate holds until a qualifying door opens');
{
  const { e, s, walk } = fresh();
  // A lot of game time. If the gate were still the old "a room unlocked" check, this would be
  // where the rats turned up — savings is past the first rung and the door count is non-zero.
  e.state.accounts.savings = 5_000;
  walk(600);
  ok('no rats before any door opens', (s.rats ?? []).length === 0, `got ${(s.rats ?? []).length}`);
  ok('the latch is false', s.ratsUnleashed !== true);
  ok('the clock actually ran', s.elapsedMs > 0, `elapsedMs=${s.elapsedMs}`);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('2. the three gated rooms each latch it');
for (const door of RAT_GATE) {
  const { e, s } = fresh();
  e.dispatch({ type: 'doorOpened', door });
  ok(`"${door}" latches`, s.ratsUnleashed === true);
  ok(`"${door}" arms the reveal`, s.ratsRevealPending === true);
}

head('3. a door that is NOT one of the three does not');
{
  const { e, s } = fresh();
  e.dispatch({ type: 'doorOpened', door: 'Main Work Room|Office' });
  ok('the office door leaves the latch false', s.ratsUnleashed !== true);
  ok('the office door arms nothing', s.ratsRevealPending !== true);
  e.dispatch({ type: 'doorOpened', door: 'Dock|Main Work Room' });
  ok('the dock-to-work-room door does not either', s.ratsUnleashed !== true);
}

head('4. ⚠ a NEGATIVE control — the gate does eventually let them in');
{
  // Without this, §1's "no rats" is unfalsifiable: it would stay green if rats could never spawn
  // at all (frozen clock, RAT_MAX 0, a spawn routine that throws). Same fixture, same hour, the
  // case that works.
  const { e, s, walk } = fresh();
  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  walk(600);
  ok('rats arrive once the gate is open', (s.rats ?? []).length > 0, `got ${(s.rats ?? []).length}`);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('5. the latch survives the door being shut again');
{
  const { e, s, walk } = fresh();
  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  walk(30);
  s.doors = [];                       // shut everything: `state.doors` is what is open NOW
  walk(30);
  ok('the latch is still set', s.ratsUnleashed === true);
  ok('rats are not recalled by a closed door', (s.rats ?? []).length > 0);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('6. the reveal is a ONE-SHOT released by putting the card down');
{
  const { e, s } = fresh();
  const seen: string[] = [];
  e.bus.on((ev) => { if (ev.type === 'ratsReveal') seen.push(ev.type); });

  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  ok('armed but not yet released', s.ratsRevealPending === true && seen.length === 0);

  e.dispatch({ type: 'closeModal' });
  ok('released exactly once', seen.length === 1, `got ${seen.length}`);
  ok('the pending flag is cleared', s.ratsRevealPending !== true);

  // A second dismissal of ANY card must not replay it. This is the bug a view that closes a
  // different modal would hit: the drain is in `closeModal`, which is every card's exit.
  e.dispatch({ type: 'closeModal' });
  e.dispatch({ type: 'closeModal' });
  ok('no replay on later dismissals', seen.length === 1, `got ${seen.length}`);
}

head('7. opening a SECOND gated door does not re-arm it');
{
  const { e, s } = fresh();
  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  e.dispatch({ type: 'closeModal' });
  e.dispatch({ type: 'doorOpened', door: 'Main Work Room|Photo Room' });
  ok('no second reveal', s.ratsRevealPending !== true);
  ok('the latch stayed set', s.ratsUnleashed === true);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('8. the tutorial rule is ANY-OF, and fires once');
{
  // ⚠ DRIVEN THROUGH THE ENGINE, not through a bare RuleDispatcher. The dispatcher needs a host to
  // apply effects into, and the thing worth pinning is the card the PLAYER sees: a matcher that
  // fires a rule whose effect then goes nowhere would pass a dispatcher-level test.
  //
  // ⚠ AND A FRESH ENGINE PER DOOR, because `once: true` marks the rule fired in persisted state.
  // One engine would fire on the first door and report "fired" for all three — green, testing
  // nothing.
  const cardFor = (door: string | undefined): string | null => {
    const { e } = fresh();
    e.dispatch(door === undefined ? { type: 'doorOpened' } : { type: 'doorOpened', door });
    return e.state.modal?.id ?? null;
  };
  for (const door of RAT_GATE) {
    ok(`"${door}" raises the tutorial`, cardFor(door) === 'warehouse-intro',
      `got ${cardFor(door)}`);
  }
  ok('the office door does NOT raise it', cardFor('Main Work Room|Office') === null);
  ok('a bare doorOpened does NOT raise it', cardFor(undefined) === null);

  // The latch and the card are two halves of one beat. If they ever disagree, one of the two
  // arrivals is silent, and neither looks like a bug on its own.
  const { e, s } = fresh();
  e.dispatch({ type: 'doorOpened', door: 'Loading Dock|Storage' });
  ok('latch and card arrive together',
    s.ratsUnleashed === true && s.modal?.id === 'warehouse-intro');
}

// ═══════════════════════════════════════════════════════════════════════════════
head('9. the engine gate and the rule name the SAME three doors');
{
  // ⚠ THE TWO HALVES LIVE IN TWO FILES AND ARE WRITTEN IN TWO SHAPES: the engine holds room NAMES
  // and matches them with `.includes()`, the rule holds whole doorway KEYS. If a room is renamed,
  // one half keeps working and the other goes silent — the rats arrive with no card, or the card
  // arrives with no rats — and neither half looks like a bug on its own.
  //
  // This compares the ENGINE'S OWN exported list against the JSON, not a copy kept here. A test
  // comparing two constants it owns would pass while the product disagreed with both.
  const rule = (rulesJson as unknown as { id: string; when: { door?: string | string[] }[] }[])
    .find((r) => r.id === 'warehouse-intro-on-first-door');
  const doors = rule?.when[0]?.door;
  ok('the rule names an array of doors', Array.isArray(doors), `got ${JSON.stringify(doors)}`);
  const keys = Array.isArray(doors) ? doors : [];

  // Every room the engine gates on must be named by at least one rule key, or a door opens and no
  // card comes up with the rats.
  for (const room of RAT_GATE_ROOMS) {
    ok(`the rule names ${room}`, keys.some((k) => k.includes(room)), `keys=${keys.join(', ')}`);
  }
  // And the other direction: a rule key naming a room the engine does not gate on raises a tutorial
  // with nothing behind it.
  for (const key of keys) {
    ok(`"${key}" is a gated room`, RAT_GATE_ROOMS.some((room) => key.includes(room)));
  }
  // §2's fixtures have to be the same three doors or those tests prove nothing about the gate.
  ok('the fixtures above use the real keys',
    keys.length === RAT_GATE.length && keys.every((k) => RAT_GATE.includes(k)),
    `keys=${keys.join(', ')}`);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('10. the rats come out of the room whose door opened');
{
  // ⚠ The gate named a room and the rats ignored it: everything spawned at random across the dock
  // and the work room, so a player who opened Storage and watched the camera pan down saw an empty
  // room. Each gated room now has to put its own rats in its own rect.
  const rects: Record<string, { x0: number; x1: number; z0: number; z1: number }> = {
    'Loading Dock|Storage': { x0: -16.3, x1: -5.7, z0: -11.3, z1: -2.7 },      // Storage
    'Main Work Room|Photo Room': { x0: -4.3, x1: 2.3, z0: -11.3, z1: -2.7 },   // Photo Room
    'Cleaning / Mod|Main Work Room': { x0: -4.3, x1: 4.3, z0: 12.7, z1: 18.3 }, // Cleaning / Mod
  };
  for (const [door, rect] of Object.entries(rects)) {
    const { e, s, walk } = fresh();
    e.dispatch({ type: 'doorOpened', door });
    walk(120);
    const rats = s.rats ?? [];
    ok(`"${door}" records an origin home`, s.ratsOriginHome !== undefined,
      `got ${s.ratsOriginHome}`);
    ok(`"${door}" spawns rats`, rats.length > 0);
    // Every rat of the reveal batch (the first two) must be inside that room's rect.
    const batch = rats.slice(0, 2);
    const inside = batch.every((r) =>
      r.x >= rect.x0 && r.x <= rect.x1 && r.z >= rect.z0 && r.z <= rect.z1);
    ok(`"${door}"'s rats are IN that room`, inside,
      batch.map((r) => `(${r.x.toFixed(1)},${r.z.toFixed(1)})`).join(' '));
  }
}

head('11. ⚠ the three rooms are three DIFFERENT rects');
{
  // A single shared origin would pass §10 for whichever room happened to be checked first. The
  // three origin homes have to be distinct, or "the room it came out of" is a coincidence.
  const homes = new Set<number>();
  for (const door of RAT_GATE) {
    const { e, s } = fresh();
    e.dispatch({ type: 'doorOpened', door });
    homes.add(s.ratsOriginHome as number);
  }
  ok('three doors, three distinct homes', homes.size === 3, `got ${[...homes].join(',')}`);
}

// ═══════════════════════════════════════════════════════════════════════════════
head('12. the debug triggers drive the real door path');
{
  const { e, s, walk } = fresh();
  e.state.phase = 'warehouse';
  const r = e.dispatch({ type: 'debugRatReveal', door: 'Main Work Room|Photo Room' });
  ok('the trigger is accepted', r.ok, r.message);
  ok('it latched the gate', s.ratsUnleashed === true);
  ok('it named the room', s.ratsOriginHome !== undefined);
  ok('it raised the tutorial card', s.modal?.id === 'warehouse-intro',
    `modal=${JSON.stringify(s.modal)}`);
  walk(60);
  ok('and the rats are in the photo room', (s.rats ?? []).length > 0);

  // Reset has to clear the rats too: the origin room is only read while fewer than two are alive,
  // so a reset that left them in place would make the next reveal spawn nowhere.
  e.dispatch({ type: 'debugRatGateReset' });
  ok('reset clears the latch', s.ratsUnleashed !== true);
  ok('reset clears the rats', (s.rats ?? []).length === 0);
  ok('reset clears the origin', s.ratsOriginHome === undefined);
}

head('13. the reveal trigger refuses outside the warehouse');
{
  const { e, s } = fresh();
  e.state.phase = 'trading';
  const r = e.dispatch({ type: 'debugRatReveal' });
  ok('refused on the desk', !r.ok, r.message);
  ok('nothing latched', s.ratsUnleashed !== true);
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);