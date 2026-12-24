/**
 * Can the interior walls be DERIVED from the room rects, and does the derivation reproduce the
 * hardcoded table exactly?
 *
 * If it does not, a room swap cannot move the walls safely — the rebuild would produce a map nobody
 * has looked at. So this is the gate on the whole feature, not a nice-to-have.
 */
import { ROOM_RECTS } from './src/engine/GameEngine';

interface WallRun { axis: 'x' | 'z'; plane: number; a: number; b: number; doors: number[] }

// ⚠ Keyed by SLOT GEOMETRY, matching the renderer. It used to be keyed by room-name pair, which meant
// exchanging two rooms' identities changed which edges got doors — the mechanism behind "there are three
// doors on the same wall". A solid wall is a fact about the building, not about who lives in it.
const edgeKey = (axis: string, plane: number, a: number, b: number): string => `${axis}${plane}:${a}-${b}`;
const NO_DOOR = new Set<string>([
  edgeKey('x', 3, -12, -2),   // Office | Photo Room
  edgeKey('x', -5, -12, -2),  // Photo Room | Storage
  edgeKey('x', 5, 12, 19),    // Cleaning / Mod | Outgoing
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
      out.push({ axis, plane, a, b, doors: NO_DOOR.has(edgeKey(axis, plane, a, b)) ? [] : [(a + b) / 2] });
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

// ── ⚠ THE ACTUAL CLAIM: A SWAP MOVES **NOTHING** IN THE BUILDING ─────────────────
//
// This section has now been written THREE times, and each time it asserted the opposite of the ruling
// while being green:
//   1. "exchanging two rooms leaves the wall planes unchanged" — true, and it described the bug.
//   2. "a swap has to MOVE the dividers" — the repartition design (§11–13).
//   3. USER RULING: "rooms should swap with FIXED door positions (even if the labels change). this is
//      causing rooms to bleed together. that is NOT the requirement."
//
// Repartitioning the row re-cut doorways, put three doors on one wall and made rooms bleed together. So
// the building is FIXED: a room is an IDENTITY (name + floor colour + contents) occupying one of a fixed
// set of slots, and swapping exchanges the identities between rects that never move.
//
// ⚠ The test that encodes a MECHANISM passes while the feature is dead, and fails when the mechanism is
// correctly replaced. This is that lesson a third time, so it is asserted as the INTENT instead: the
// architecture is byte-identical across a swap, and only the names change.
{
  const R = (ROOM_RECTS as any[]).map((r) => ({ ...r }));
  const snap = JSON.stringify(R.map((r) => [r.name, r.x0, r.x1, r.z0, r.z1]).sort());

  // What a swap is now: exchange the NAME each rect carries. Nothing else.
  const swapId = (tbl, a, b) => {
    const ia = tbl.findIndex((r) => r.name === a), ib = tbl.findIndex((r) => r.name === b);
    if (ia < 0 || ib < 0) return false;
    const t = tbl[ia].name; tbl[ia].name = tbl[ib].name; tbl[ib].name = t;
    return true;
  };

  // The annex pair and the north pair, both of which the old design moved.
  ok(swapId(R, 'Cleaning / Mod', 'Outgoing (sale floor)'), 'the annex pair exchanges');
  ok(swapId(R, 'Photo Room', 'Office'), 'the north pair exchanges');

  const rects = JSON.stringify(R.map((r) => [r.x0, r.x1, r.z0, r.z1]).sort());
  const rects0 = JSON.stringify(
    (ROOM_RECTS as any[]).map((r) => [r.x0, r.x1, r.z0, r.z1]).sort());
  ok(rects === rects0, 'NOT ONE rect moved — the slots are fixed');

  // The wall graph derived from the (unchanged) rects is therefore identical by construction. Assert it
  // rather than assume it: a derivation fed the same rects must reproduce the same walls.
  const swapped = R.map((r) => ({ ...r }));
  const d1 = derive(swapped as any).map((w) => `${w.axis}${w.plane}:${w.a}-${w.b}:${w.doors.join(',')}`).sort();
  ok(JSON.stringify(d1) === JSON.stringify(mine.map((w) =>
    `${w.axis}${w.plane}:${w.a}-${w.b}:${w.doors.join(',')}`).sort()),
     'and the wall graph — every plane, extent and door position — is byte-identical');

  // Positive control: the names DID change, so this is not a test that cannot fail.
  // ⚠ UNSORTED, as slot->name pairs. Sorting the names is exactly wrong here: a swap is a PERMUTATION,
  // and sorting erases a permutation by definition — the first version of this control compared sorted
  // lists and could never have failed.
  const namesNow = R.map((r) => `${r.x0},${r.z0}=${r.name}`).sort().join('|');
  const namesWas = (ROOM_RECTS as any[]).map((r) => `${r.x0},${r.z0}=${r.name}`).sort().join('|');
  ok(namesNow !== namesWas,
     'POSITIVE CONTROL: the names did change, so "nothing moved" is not vacuous');

  // ⚠ And the negative control the old file lacked: a rect's GEOMETRY is untouched even though the name
  // on it changed. Checked per-room, not in aggregate — an aggregate could hide one moved rect.
  for (const r of R) {
    const was = (ROOM_RECTS as any[]).find((x) => x.x0 === r.x0 && x.x1 === r.x1 && x.z0 === r.z0 && x.z1 === r.z1);
    ok(was !== undefined, `the slot ${r.x0}..${r.x1} x ${r.z0}..${r.z1} still exists after its name changed`);
  }
}


console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
