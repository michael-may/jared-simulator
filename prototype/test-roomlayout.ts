(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
import {
  swapRoomPair, layoutIsIdentity, pickRoomPair, roomsMayExchange, IMMUTABLE_ROOM_NAME,
  RoomLayout, RoomFootprint,
} from './src/app/warehouse/station-rigs';
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const N = 8; // ROOMS.length

console.log('\n1. IDENTITY — absent means unmoved, and that is not the same as zeros');
{
  ok(layoutIsIdentity(undefined, N), 'undefined is identity');
  ok(!layoutIsIdentity(new Array(N).fill(0), N), 'an all-zeros array is NOT identity (it is a pile-up)');
  ok(layoutIsIdentity([0,1,2,3,4,5,6,7], N), 'the explicit identity permutation reads as identity');
}

console.log('\n2. AN EXCHANGE, NOT A MOVE — contents can never be dropped');
{
  const l = swapRoomPair(undefined, N, 1, 4);
  ok(l.length === N, `length preserved (${l.length})`);
  ok(l.filter(x => x === 1).length === 1 && l.filter(x => x === 4).length === 1,
     'both rooms still present exactly once — a permutation, not an overwrite');
  ok(new Set(l).size === N, 'still a permutation: no duplicates, no gaps');
}

console.log('\n3. IT IS AN INVOLUTION — swapping back restores the map');
{
  const a = swapRoomPair(undefined, N, 2, 6);
  const b = swapRoomPair(a, N, 2, 6);
  ok(layoutIsIdentity(b, N), 'swap twice returns identity (so "sleep restores the map" is one call)');
}

console.log('\n4. DOES NOT MUTATE — the old layout survives for an undo');
{
  const orig: RoomLayout = [0,1,2,3,4,5,6,7];
  const next = swapRoomPair(orig, N, 0, 7);
  ok(orig[0] === 0 && orig[7] === 7, 'the input array is untouched');
  ok(next !== orig, 'and a NEW array came back');
}

console.log('\n5. REFUSES THE WRONG THINGS rather than clamping');
{
  let threw = 0;
  try { swapRoomPair(undefined, N, 3, 3); } catch { threw++; }
  ok(threw === 1, 'a === b pair is refused (a pair needs two rooms)');
  threw = 0;
  try { swapRoomPair(undefined, N, 0, 99); } catch { threw++; }
  ok(threw === 1, 'an out-of-range slot is refused, not clamped to the last room');
  threw = 0;
  try { swapRoomPair(undefined, N, 1.5, 3); } catch { threw++; }
  ok(threw === 1, 'a non-integer is refused');
}

console.log('\n6. A REAL SWAP IS DETECTABLE — the test for "did the map change"');
{
  const moved = swapRoomPair(undefined, N, 1, 4);
  ok(!layoutIsIdentity(moved, N), 'a swapped layout does not read as identity');
  ok(layoutIsIdentity(undefined, N) !== layoutIsIdentity(moved, N), 'and the two are distinguishable');
}


(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

// THE REAL TABLE, measured off ROOMS in WarehouseRenderer.ts
const names = ['Office','Photo Room','Storage','Loading Dock','Main Work Room','Cleaning / Mod','Outgoing (sale floor)'];
const fp: RoomFootprint[] = [
  { width: 14, depth: 10 }, { width: 8, depth: 10 }, { width: 12, depth: 10 },
  { width: 12, depth: 14 }, { width: 22, depth: 14 }, { width: 10, depth: 7 }, { width: 10, depth: 7 },
];
ok(names.length === 7, `SEVEN rooms, not the eight T54 and 4.8c claim (${names.length})`);
ok(new Set(fp.map(f => `${f.width}x${f.depth}`)).size === 6, 'the footprints are almost all distinct');

console.log('\n1. THE PAIRING RULE — only rooms sharing a dimension');
{
  ok(roomsMayExchange({width:12,depth:10},{width:12,depth:14}), '12x10 and 12x14 share a width');
  ok(roomsMayExchange({width:14,depth:10},{width:8,depth:10}), '14x10 and 8x10 share a depth');
  ok(!roomsMayExchange({width:14,depth:10},{width:8,depth:7}), 'no shared dimension is refused');
}

console.log('\n2. AGAINST THE REAL TABLE — how many pairs are even legal?');
{
  const seen = new Set<string>();
  const legal: string[] = [];
  for (let i=0;i<names.length;i++) for (let j=i+1;j<names.length;j++) {
    if (names[i]===IMMUTABLE_ROOM_NAME || names[j]===IMMUTABLE_ROOM_NAME) continue;
    if (roomsMayExchange(fp[i],fp[j])) legal.push(`${names[i]} <-> ${names[j]}`);
  }
  console.log('       legal pairs: ' + (legal.join(', ') || '(none)'));
  ok(legal.length > 0, `the current floor plan admits ${legal.length} pair(s) at all`);
  ok(legal.every(s => !s.includes(IMMUTABLE_ROOM_NAME)), 'never the work room');
}

console.log('\n3. THE EXEMPT ROOM IS EXCLUDED FROM BOTH SIDES');
{
  const p = pickRoomPair(names, fp, [], () => 0);
  ok(p !== null && names[p[0]] !== IMMUTABLE_ROOM_NAME && names[p[1]] !== IMMUTABLE_ROOM_NAME,
     `picked ${p ? names[p[0]] + ' <-> ' + names[p[1]] : 'null'} — neither is the work room`);
}

console.log('\n4. THE VISIBILITY GATE IS CONTINUOUS, NOT A DOORWAY EVENT');
{
  // block every room the rule could use and it must refuse rather than pick anyway
  const p = pickRoomPair(names, fp, names, () => 0);
  ok(p === null, 'with every room visible it returns null (refuses, does not guess)');
  const one = pickRoomPair(names, fp, ['Office'], () => 0);
  ok(one === null || (names[one[0]] !== 'Office' && names[one[1]] !== 'Office'),
     'a visible room never appears in the chosen pair');
}

console.log('\n5. A REFUSAL IS NOT AN ERROR — no legal pair means null');
{
  const tiny = ['A','B'];
  // 5x5 and 9x7 share NOTHING, so the rule refuses them. (The first fixture here was 9x5, which
  // shares a depth of 5 — the rule was right and the test was wrong.)
  const tfp: RoomFootprint[] = [{width:5,depth:5},{width:9,depth:7}];
  ok(pickRoomPair(tiny, tfp, []) === null, 'two rooms that cannot exchange give null');
  ok(pickRoomPair(['A','B'], tfp, ['A','B']) === null, 'and so does a fully visible map');
}

console.log('\n6. MISMATCHED INPUT IS REFUSED');
{
  ok(pickRoomPair(names, fp.slice(0, 3), []) === null, 'names/footprints of different lengths give null');
}

console.log('\n7. A PICKED PAIR ACTUALLY SWAPS — the two halves compose');
{
  const p = pickRoomPair(names, fp, [], () => 0.5)!;
  const l = swapRoomPair(undefined, names.length, p[0], p[1]);
  ok(!layoutIsIdentity(l, names.length), 'the picked pair produces a moved layout');
  ok(l[p[0]] === p[1] && l[p[1]] === p[0], 'and the two rooms really exchanged');
  const back = swapRoomPair(l, names.length, p[0], p[1]);
  ok(layoutIsIdentity(back, names.length), 'swapping back restores it');
}

console.log(`\n${pass} passed, ${fail} failed`);
