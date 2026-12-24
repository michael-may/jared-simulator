/**
 * Can the interior walls be DERIVED from the room rects, and does the derivation reproduce the
 * hardcoded table exactly?
 *
 * If it does not, a room swap cannot move the walls safely — the rebuild would produce a map nobody
 * has looked at. So this is the gate on the whole feature, not a nice-to-have.
 */
import { ROOM_RECTS } from './src/engine/GameEngine';

interface WallRun { axis: 'x' | 'z'; plane: number; a: number; b: number; doors: number[] }

const NO_DOOR = new Set<string>([
  ['Office', 'Photo Room'].sort().join('|'),
  ['Photo Room', 'Storage'].sort().join('|'),
  ['Cleaning / Mod', 'Outgoing (sale floor)'].sort().join('|'),
]);

function derive(rooms: readonly { name: string; x0: number; x1: number; z0: number; z1: number }[]): WallRun[] {
  const out: WallRun[] = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const A = rooms[i], B = rooms[j];
      let axis: 'x' | 'z' | null = null, plane = 0, a = 0, b = 0;
      if (A.x1 === B.x0 || B.x1 === A.x0) {
        axis = 'x'; plane = A.x1 === B.x0 ? A.x1 : A.x0;
        a = Math.max(A.z0, B.z0); b = Math.min(A.z1, B.z1);
      } else if (A.z1 === B.z0 || B.z1 === A.z0) {
        axis = 'z'; plane = A.z1 === B.z0 ? A.z1 : A.z0;
        a = Math.max(A.x0, B.x0); b = Math.min(A.x1, B.x1);
      }
      if (!axis || b <= a) continue;
      const key = [A.name, B.name].sort().join('|');
      // Mirrors PERIMETER_HANDLES in the renderer: those two edges are part of the skin.
      if (PERIMETER_HANDLES.has(key)) continue;
      out.push({ axis, plane, a, b, doors: NO_DOOR.has(key) ? [] : [(a + b) / 2] });
    }
  }
  return out;
}

/** Edges the renderer builds as part of the perimeter skin, so the derivation must skip them. */
const PERIMETER_HANDLES = new Set<string>([
  ['Main Work Room', 'Cleaning / Mod'].sort().join('|'),
  ['Main Work Room', 'Outgoing (sale floor)'].sort().join('|'),
]);

/** The table as it stands in WarehouseRenderer.ts, transcribed. */
const ACTUAL: WallRun[] = [
  { axis: 'x', plane: -5, a: -12, b: -2, doors: [] },
  { axis: 'x', plane: 3, a: -12, b: -2, doors: [] },
  { axis: 'z', plane: -2, a: -17, b: -5, doors: [-11] },
  { axis: 'z', plane: -2, a: -5, b: 3, doors: [-1] },
  { axis: 'z', plane: -2, a: 3, b: 17, doors: [10] },
  { axis: 'x', plane: -5, a: -2, b: 12, doors: [5] },
  { axis: 'x', plane: 5, a: 12, b: 19, doors: [] },
];

let pass = 0, fail = 0;
const ok = (c: boolean, m: string): void => { c ? pass++ : fail++; console.log(`${c ? 'ok' : 'FAIL'} — ${m}`); };
const key = (w: WallRun): string => `${w.axis}${w.plane}:${w.a}..${w.b}[${w.doors.join(',')}]`;

const got = derive(ROOM_RECTS as any);
// The two work-room/annex edges live in PERIMETER_WALLS, so drop them before comparing.
const mine = got;
// ⚠ The count is asserted SEPARATELY from the set comparison, because the failure this guards is one
// the set comparison cannot see: with PERIMETER_HANDLES missing, the derivation returned NINE runs and
// the two extra ones DUPLICATED walls and door leaves that PERIMETER_WALLS already builds. Every wall
// in the set still matched, so a "does every wall reproduce" check stayed green while the building
// acquired doubled doors. Only a count catches it.
ok(got.length === 7, `the derivation returns exactly 7 runs, not 9 (${got.length}) — the perimeter edges are skipped`);

ok(mine.length === ACTUAL.length,
   `derivation produces exactly as many walls as the hardcoded table (${mine.length} vs ${ACTUAL.length})`);

const actKeys = new Set(ACTUAL.map(key));
const myKeys = new Set(mine.map(key));
const missing = [...actKeys].filter((k) => !myKeys.has(k));
const extra = [...myKeys].filter((k) => !actKeys.has(k));
ok(missing.length === 0, missing.length ? `walls the derivation MISSES: ${missing.join(', ')}` : 'every hardcoded wall is reproduced');
ok(extra.length === 0, extra.length ? `walls the derivation INVENTS: ${extra.join(', ')}` : 'the derivation invents no walls');

// Every door must sit at the centre of its shared edge — that is the claim, checked per wall.
let offCentre = 0;
for (const w of mine) {
  if (w.doors.length !== 1) continue;
  if (Math.abs(w.doors[0] - (w.a + w.b) / 2) > 1e-9) offCentre++;
}
ok(offCentre === 0, 'every derived door sits at the centre of its shared edge');

// ── ⚠ THE ACTUAL CLAIM: a swap has to MOVE the dividers ─────────────────────────
//
// The first version of this file asserted that exchanging two rooms left the wall planes and extents
// UNCHANGED, and called that the goal. It is the opposite of the goal: two rooms in a row hold the same
// set of rects however you shuffle them, so exchanging rects moves nothing at all. That test was green
// while the feature did nothing, and the playtest caught it.
function swapSlots(rooms, a, b) {
  const rs = rooms.map((r) => ({ ...r }));
  const ra = rs.find((r) => r.name === a), rb = rs.find((r) => r.name === b);
  if (!ra || !rb || ra.z0 !== rb.z0 || ra.z1 !== rb.z1) return rs;
  const row = rs.filter((r) => r.z0 === ra.z0 && r.z1 === ra.z1);
  if (row.length < 2) return rs;
  // Mirrors the renderer's bounded-swap guard: a row may only be repartitioned when everything across
  // its edges spans the whole row, or the wall graph grows.
  const rowX0 = Math.min(...row.map((r) => r.x0));
  const rowX1 = Math.max(...row.map((r) => r.x1));
  const across = rs.filter((r) => (r.z1 === ra.z0 || r.z0 === ra.z1) && !(r.z0 === ra.z0 && r.z1 === ra.z1));
  for (const n of across) {
    if (n.x0 !== rowX0 || n.x1 !== rowX1) {
      const overlaps = rs.some((q) => row.includes(q) && n.x0 < Math.max(q.x1, q.x0) && n.x1 > Math.min(q.x0, q.x1));
      if (overlaps) return rs;
    }
  }
  const order = row.slice().sort((p, q) => p.x0 - q.x0).map((r) => r.name);
  const ia = order.indexOf(a), ib = order.indexOf(b);
  [order[ia], order[ib]] = [order[ib], order[ia]];
  const widths = new Map(row.map((r) => [r.name, r.x1 - r.x0]));
  let cursor = rowX0;
  for (const name of order) {
    const r = rs.find((x) => x.name === name);
    const w = widths.get(name);
    r.x0 = cursor; r.x1 = cursor + w;
    cursor += w;
  }
  return rs;
}

{
  const R = ROOM_RECTS as any;
  // ── THE ANNEX PAIR: the row the work room spans end to end. It MOVES, and the graph is stable.
  const ann = swapSlots(R, 'Cleaning / Mod', 'Outgoing (sale floor)');
  const c = ann.find((r) => r.name === 'Cleaning / Mod');
  const o = ann.find((r) => r.name === 'Outgoing (sale floor)');
  ok(c.x0 !== (R as any[]).find((r) => r.name === 'Cleaning / Mod').x0, 'the annex divider MOVES');
  ok(c.x1 - c.x0 === 10 && o.x1 - o.x0 === 12, 'each room keeps its own width');
  // ⚠ Over ALL rooms, not the annex rows alone. `ann` is the whole table, and the main work room's own
  // extent is what sets the map's bounds — filtering to the annex would have been a comparison that
  // could not fail.
  ok(Math.min(...ann.map((r) => r.x0)) === Math.min(...(R as any[]).map((r) => r.x0)) &&
     Math.max(...ann.map((r) => r.x1)) === Math.max(...(R as any[]).map((r) => r.x1)),
     'and the building\'s outline does not move at all');
  const divBefore = mine.filter((w) => w.axis === 'x' && w.a === 12).map((w) => w.plane);
  const divAfter = derive(ann as any).filter((w) => w.axis === 'x' && w.a === 12).map((w) => w.plane);
  ok(JSON.stringify(divBefore) !== JSON.stringify(divAfter),
     `and the wall itself is at a new plane (${divBefore} -> ${divAfter})`);
}

// ── THE NORTH ROW: refused, because the wall graph would grow without bound ──────────────────
//
// ⚠ This is the finding. Repartitioning the north row moves its boundaries to x = −3 and 5, which no
// longer line up with the Dock/Work boundary at x = −5 — the dock is then partly under a different room,
// the divider splits into four segments, and each gets a door. Measured: six swaps took wallSpecs 17→19
// and the scene 379→414 objects, monotonically. A swap that grows the map every time is not a feature.
{
  const R = ROOM_RECTS as any;
  const north = swapSlots(R, 'Photo Room', 'Office');
  ok(JSON.stringify(north) === JSON.stringify((R as any).map((r) => ({ ...r }))),
     'the north row is REFUSED — nothing moves, rather than moving and corrupting the wall graph');
}

// Swapping two rooms that are NOT in the same row must be refused, not clamped.
{
  const out = swapSlots(ROOM_RECTS as any, 'Office', 'Loading Dock');
  ok(JSON.stringify(out) === JSON.stringify((ROOM_RECTS as any).map((r) => ({ ...r }))),
     'a pair in different rows is refused and nothing moves');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
