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
/**
 * ⚠ The two lists are NOT the same since T75, and that split is the whole point of this file's
 * §8/§9. The gate releases the rats out of all three; the briefing card only comes up for the two
 * rooms that are still LOCKED, because Storage came off the ladder and a first-time visitor now
 * walks into it in the first minute with nothing to have been told yet. Storage therefore arms the
 * pan and releases it at once, with no card in between.
 */
const CARD_DOORS = RAT_GATE.filter((d) => d !== 'Loading Dock|Storage');
const NO_CARD_DOOR = 'Loading Dock|Storage';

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
  const seen: string[] = [];
  e.bus.on((ev) => { if (ev.type === 'ratsReveal') seen.push(ev.type); });
  e.dispatch({ type: 'doorOpened', door });
  ok(`"${door}" latches`, s.ratsUnleashed === true);
  // Every gated room gets its pan — that is what T75 preserved when it took the card away. What
  // differs is WHEN it lands: a card door holds it until the card is down, a door that raises no
  // card has nothing to wait for. §6 and §6b are the two halves in detail; this is the split.
  if (CARD_DOORS.includes(door)) {
    ok(`"${door}" holds the reveal for its card`,
      s.ratsRevealPending === true && seen.length === 0,
      `pending=${s.ratsRevealPending} seen=${seen.length}`);
  } else {
    ok(`"${door}" releases the reveal at once`, seen.length === 1, `got ${seen.length}`);
  }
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
head('6. for a CARD door, the reveal is a ONE-SHOT released by putting the card down');
{
  // ⚠ Driven through Photo Room, not Storage. T75 took Storage off the briefing rule, so Storage
  // no longer has a card to be released BY and this section would be measuring the other branch.
  const { e, s } = fresh();
  const seen: string[] = [];
  e.bus.on((ev) => { if (ev.type === 'ratsReveal') seen.push(ev.type); });

  e.dispatch({ type: 'doorOpened', door: 'Main Work Room|Photo Room' });
  ok('the card is up before anything plays', s.modal?.id === 'warehouse-intro', `got ${s.modal?.id}`);
  ok('armed but not yet released', s.ratsRevealPending === true && seen.length === 0,
    `pending=${s.ratsRevealPending} seen=${seen.length}`);

  e.dispatch({ type: 'closeModal' });
  ok('released exactly once', seen.length === 1, `got ${seen.length}`);
  ok('the pending flag is cleared', s.ratsRevealPending !== true);

  // A second dismissal of ANY card must not replay it. This is the bug a view that closes a
  // different modal would hit: the drain is in `closeModal`, which is every card's exit.
  e.dispatch({ type: 'closeModal' });
  e.dispatch({ type: 'closeModal' });
  ok('no replay on later dismissals', seen.length === 1, `got ${seen.length}`);
}

head('6b. ⚠ a door with NO card releases the pan at once (T75)');
{
  // The failure this guards is silent in both directions. Arm-and-wait with nothing to dismiss, and
  // the rats come out of Storage while the camera never turns — the player never sees the beat at
  // all, and no error is raised. Fire it inside `doorOpened` instead, and a door that DOES raise a
  // card would play the pan over the top of the card. So both halves are asserted here.
  const { e, s } = fresh();
  const seen: string[] = [];
  e.bus.on((ev) => { if (ev.type === 'ratsReveal') seen.push(ev.type); });

  e.dispatch({ type: 'doorOpened', door: NO_CARD_DOOR });
  ok('Storage raises no card', s.modal === null, `got ${s.modal?.id}`);
  ok('but the pan still played', seen.length === 1, `got ${seen.length}`);
  ok('and nothing is left armed for a closeModal that will not come',
    s.ratsRevealPending !== true);

  // The positive control on the OTHER branch: the same dispatch on a card door must NOT have fired.
  const { e: e2, s: s2 } = fresh();
  const seen2: string[] = [];
  e2.bus.on((ev) => { if (ev.type === 'ratsReveal') seen2.push(ev.type); });
  e2.dispatch({ type: 'doorOpened', door: 'Main Work Room|Photo Room' });
  ok('a card door does NOT release early', seen2.length === 0 && s2.ratsRevealPending === true,
    `seen=${seen2.length} pending=${s2.ratsRevealPending}`);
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
  for (const door of CARD_DOORS) {
    ok(`"${door}" raises the tutorial`, cardFor(door) === 'warehouse-intro',
      `got ${cardFor(door)}`);
  }
  // ⚠ T75: Storage is gated for the RATS and off the list for the CARD.
  ok(`"${NO_CARD_DOOR}" does NOT raise it`, cardFor(NO_CARD_DOOR) === null,
    `got ${cardFor(NO_CARD_DOOR)}`);
  // ⚠ 2026-12-31, reversed on purpose. The player SPAWNS in the Office, so `Main Work Room|Office`
  // is the first doorway of the run — and the two rules above named only the Cleaning and Photo
  // doors, which a player can reach late or never. The briefing was effectively lost. This assertion
  // used to say the office door does NOT raise it; it now says it does, and it is the one door
  // every run is guaranteed to meet.
  ok('the office door DOES raise it (the spawn side of the building)',
    cardFor('Main Work Room|Office') === 'warehouse-intro',
    `got ${cardFor('Main Work Room|Office')}`);
  ok('a bare doorOpened does NOT raise it', cardFor(undefined) === null);

  // The latch and the card are two halves of one beat WHERE THEY STILL SHARE ONE. If they ever
  // disagree, one of the two arrivals is silent, and neither looks like a bug on its own.
  const { e, s } = fresh();
  e.dispatch({ type: 'doorOpened', door: 'Main Work Room|Photo Room' });
  ok('latch and card arrive together',
    s.ratsUnleashed === true && s.modal?.id === 'warehouse-intro');
}

// ═══════════════════════════════════════════════════════════════════════════════
head('9. the rule names a SUBSET of the gated rooms, and the gap is deliberate');
{
  // ⚠ THE TWO HALVES LIVE IN TWO FILES AND ARE WRITTEN IN TWO SHAPES: the engine holds room NAMES
  // and matches them with `.includes()`, the rule holds whole doorway KEYS. If a room is renamed,
  // one half keeps working and the other goes silent — the rats arrive with no card, or the card
  // arrives with no rats — and neither half looks like a bug on its own.
  //
  // ⚠ T75 BROKE THE OLD FORM OF THIS TEST, which asserted the two lists were EQUAL. They are now a
  // strict subset: Storage releases the rats and raises no card, because it is no longer locked and
  // the tutorial landing on a player's first doorway is not a beat worth spending. So the equality
  // check is replaced by the two relations that still have to hold — every key is a gated room, and
  // every gated room missing from the rule is one the engine releases without a card.
  //
  // This compares the ENGINE'S OWN exported list against the JSON, not a copy kept here. A test
  // comparing two constants it owns would pass while the product disagreed with both.
  // ⚠ T75 SPLIT THE ANY-OF RULE INTO ONE RULE PER ROOM, so the keys are collected across a SET of
  // rules rather than read off one array. A rule's `once` is per rule, and the briefing has a black
  // bar per room — one rule meant the second room's bar never came off for the whole run.
  const allRules = rulesJson as unknown as { id: string; when: { door?: string | string[] }[] }[];
  const keys = allRules
    .filter((r) => r.id.startsWith('warehouse-intro-on-'))
    .flatMap((r) => ([] as string[]).concat(r.when[0]?.door ?? []));
  ok('the briefing is three rules, one per doorway',
    allRules.filter((r) => r.id.startsWith('warehouse-intro-on-')).length === 3,
    `got ${allRules.filter((r) => r.id.startsWith('warehouse-intro-on-')).length}`);
  ok('each rule names ONE doorway, not a list',
    allRules.filter((r) => r.id.startsWith('warehouse-intro-on-'))
      .every((r) => typeof r.when[0]?.door === 'string'),
    `got ${JSON.stringify(allRules.map((r) => r.when[0]?.door))}`);

  // A rule key naming a room the engine does not gate on raises a tutorial with nothing behind it.
  // ⚠ ONE EXEMPTION, written down (2026-12-31): `Main Work Room|Office`. It raises the card and no
  // rats, which is the opposite of the failure this check guards — the card is not ONLY a rats
  // beat, and the Office is where the player spawns, so it is the first doorway of every run and
  // the only one guaranteed to be met. Without it the briefing depended on the player finding the
  // Cleaning or Photo door early, and in practice they did not.
  const CARD_ONLY = ['Main Work Room|Office'];
  for (const key of keys) {
    if (CARD_ONLY.includes(key)) {
      ok(`"${key}" is card-only, and that is recorded`, true);
      continue;
    }
    ok(`"${key}" is a gated room`, RAT_GATE_ROOMS.some((room) => key.includes(room)));
  }
  ok('the card-only exemption names a real doorway',
    CARD_ONLY.every((k) => keys.includes(k)), `keys=${keys.join(', ')}`);
  // And a gated room named by no key must still be the one exception — otherwise it is a room where
  // the rats arrive and the beat is silently dropped for a reason nobody wrote down.
  const unnamed = RAT_GATE_ROOMS.filter((room) => !keys.some((k) => k.includes(room)));
  ok('exactly one gated room raises no card', unnamed.length === 1, `got ${JSON.stringify(unnamed)}`);
  ok('and it is Storage', (unnamed[0] ?? '') === 'Storage', `got ${unnamed[0]}`);
  // §2's fixtures have to be real keys or those tests prove nothing about the gate.
  ok('the fixtures above use the real keys',
    RAT_GATE.every((k) => keys.includes(k) || k === NO_CARD_DOOR),
    `keys=${keys.join(', ')}`);
  // And the two halves share ONE card id: two cards would be two briefings that drift apart.
  ok('both rules raise the same card',
    allRules.filter((r) => r.id.startsWith('warehouse-intro-on-'))
      .every((r) => r.then[0]?.id === 'warehouse-intro'),
    `got ${JSON.stringify(allRules.filter((r) => r.id.startsWith('warehouse-intro-on-')).map((r) => r.then[0]?.id))}`);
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