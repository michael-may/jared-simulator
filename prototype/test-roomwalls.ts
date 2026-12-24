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

// The no-door ruling must survive being keyed by NAME, not position: exchange two rooms and the
// wall between a no-door pair still has no door, while the work-room edge follows the new centre.
{
  const swapped = ROOM_RECTS.map((r) => ({ ...r }));
  const o = swapped.find((r) => r.name === 'Office')!;
  const p = swapped.find((r) => r.name === 'Photo Room')!;
  // Exchange their RECTS (not their names): the Office moves into the Photo Room's slot.
  const rect = { x0: p.x0, x1: p.x1, z0: p.z0, z1: p.z1 };
  p.x0 = o.x0; p.x1 = o.x1; p.z0 = o.z0; p.z1 = o.z1;
  o.x0 = rect.x0; o.x1 = rect.x1; o.z0 = rect.z0; o.z1 = rect.z1;
  const after = derive(swapped as any);
  // ⚠ Planes and extents only. The DOORS are excluded deliberately, and the reason is a finding:
  // swapping rooms changes ADJACENCY, and the no-door ruling is keyed by name pair, so a wall between
  // two rooms that never touched before inherits no ruling and gets a doorway. See the assertion
  // below — this is recorded behaviour, not a bug to paper over.
  const shape = (ws: WallRun[]): string[] => ws.map((w) => `${w.axis}${w.plane}:${w.a}..${w.b}`).sort();
  ok(JSON.stringify(shape(after)) === JSON.stringify(shape(mine)),
     'exchanging two rooms in a row leaves the wall PLANES AND EXTENTS unchanged');
  const od = after.find((w) => w.axis === 'z' && w.plane === -2 && w.a >= 3);
  ok(!!od && od.doors.length === 1, 'the work-room edge still has its door after the exchange');

  // ⚠ THE FINDING, ASSERTED RATHER THAN DISCOVERED LATER: a swap can change the building's
  // CIRCULATION. Here the Office moves into the Photo Room's slot, so Storage now borders the Office
  // instead of the Photo Room; `Storage|Office` is not in NO_DOOR_EDGES, so a doorway appears where
  // there was none — a new shortcut through the north row.
  const gained = after.filter((w) => w.doors.length > 0 &&
    !mine.some((m) => key(m) === key(w))).length;
  const lostDoor = mine.some((m) => m.doors.length === 0) &&
    after.some((w) => `${w.axis}${w.plane}:${w.a}..${w.b}` === 'x-5:-12..-2' && w.doors.length > 0);
  ok(lostDoor, 'and yes — the Storage wall GAINS a door, because the no-door ruling follows names, not positions');
  ok(gained >= 1, `${gained} doorway(s) appeared or moved as a result`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
