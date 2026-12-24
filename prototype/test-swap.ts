/**
 * Does the room swap actually move contents, and does it refuse what it must?
 */
import { GameEngine, ROOM_RECTS, applyRoomSwap } from './src/engine/GameEngine';
import type { GameState } from './src/engine/types';
let pass = 0, fail = 0;
const ok = (c: boolean, m: string): void => { c ? pass++ : fail++; console.log(`${c ? 'ok' : 'FAIL'} — ${m}`); };
const st = (): GameState => {
  const e = new GameEngine();
  e.dispatch({ type: 'newGame', slot: 1 } as any);
  const s = e.state!;
  s.warehouseUnlocked = true;
  return s;
};

{
  const s = st();
  const R = ROOM_RECTS.find((r) => r.name === 'Photo Room')!;
  const S = ROOM_RECTS.find((r) => r.name === 'Storage')!;
  // one gun in each
  s.guns.push({
    id: 'g1', make: 'G', model: 'M', barrel: 'B', serial: '1',
    condition: 5, fouling: 0, price: 100, x: R.x0 + 1, z: R.z0 + 1, region: 'clean',
  } as never);
  s.guns.push({
    id: 'g2', make: 'G', model: 'M', barrel: 'B', serial: '2',
    condition: 5, fouling: 0, price: 100, x: S.x0 + 1, z: S.z0 + 1, region: 'clean',
  } as never);
  // ⚠ A fresh run SEEDS ~34 guns, so `s.guns[0]` is not the one just pushed — look them up by id.
  const g1 = s.guns.find((g: any) => g.id === 'g1')!;
  const g2 = s.guns.find((g: any) => g.id === 'g2')!;
  const before1 = { x: g1.x, z: g1.z };
  const before2 = { x: g2.x, z: g2.z };
  ok(applyRoomSwap(s, 'Photo Room', 'Storage'), 'the swap of a legal pair is accepted');
  ok(g1.x !== before1.x, 'the gun in the Photo Room MOVED');
  ok(g2.x !== before2.x, 'the gun in Storage MOVED');
  ok(g1.x >= S.x0 && g1.x <= S.x1, 'it landed inside Storage');
  ok(g2.x >= R.x0 && g2.x <= R.x1, 'and the other landed inside the Photo Room');
  applyRoomSwap(s, 'Photo Room', 'Storage');
  // ⚠ After swapping BACK the gun is in the Photo Room again, so the fraction has to be taken
  // against R — measuring it against S was measuring a different room and could not pass.
  ok(g1.x >= R.x0 && g1.x <= R.x1, 'swapping back brings it home to the Photo Room');
  const fx1 = (g1.x - R.x0) / (R.x1 - R.x0);
  const fx0 = (before1.x - R.x0) / (R.x1 - R.x0);
  ok(Math.abs(fx1 - fx0) < 0.02,
     `and to the same fraction across it (${fx0.toFixed(3)} vs ${fx1.toFixed(3)})`);
}
{
  const s = st();
  const g = { id: 'g9', make: 'G', model: 'M', barrel: 'B', serial: '9',
    condition: 5, fouling: 0, price: 100, x: -5 + 1, z: 0, region: 'clean' } as never;
  s.guns.push(g);
  const bx = g.x, bz = g.z;
  ok(!applyRoomSwap(s, 'Main Work Room', 'Storage'), 'a pair containing the Main Work Room is REFUSED');
  ok(g.x === bx && g.z === bz, 'and nothing moved when it was refused');
}
{
  const s = st();
  const g = { id: 'g8', make: 'G', model: 'M', barrel: 'B', serial: '8',
    condition: 5, fouling: 0, price: 100, x: 99, z: 99, region: 'clean' } as never;
  s.guns.push(g);
  ok(applyRoomSwap(s, 'Photo Room', 'Storage'), 'a swap still happens when nothing is in either room');
  ok(g.x === 99, 'a thing outside both rooms is untouched');
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
