/**
 * Does the room swap actually move contents, and does it refuse what it must?
 */
import { GameEngine, ROOM_RECTS, applyRoomSwap, rollRoomSwap, DELIRIUM_SWAP_GAP_MS } from './src/engine/GameEngine';
import type { GameState } from './src/engine/types';
let pass = 0, fail = 0;
const ok = (c: boolean, m: string): void => { c ? pass++ : fail++; console.log(`${c ? 'ok' : 'FAIL'} — ${m}`); };
const st = (): GameState => {
  const e = new GameEngine();
  e.dispatch({ type: 'newGame', slot: 1 } as any);
  const s = e.state!;
  s.warehouseUnlocked = true;
  // The whole delirium block is undefined on a fresh run and every gate below reads it.
  s.delirium = { level: 0.85 } as any;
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
// ── the visibility gate ─────────────────────────────────────────────────────────
{
  const s = st();
  s.delirium!.level = 0.85; // T4, the only tier with a non-zero gap
  ok(!rollRoomSwap(s, DELIRIUM_SWAP_GAP_MS[4] + 1, 4, () => true),
     'POSITIVE CONTROL: with every room visible, nothing swaps');
  ok((s.delirium!.swapCount ?? 0) === 0, 'and the counter stayed at zero');
  ok(rollRoomSwap(s, DELIRIUM_SWAP_GAP_MS[4] + 1, 4, () => false),
     'POSITIVE CONTROL: with nothing in view, the same call DOES swap');
  ok(s.delirium!.swapCount === 1, 'so the two calls differ only in the predicate — the gate is what blocked it');
}
{
  const s = st();
  ok(!rollRoomSwap(s, 1e6, 1, () => false), 'T1 never swaps at all, however long it waits');
  ok(!rollRoomSwap(s, 1e6, 2, () => false), 'nor does T2');
}
{
  const s = st();
  s.delirium!.level = 0.85;
  // A refusal must re-arm SOON, not wait out the gap — otherwise the tier stops meaning anything.
  // ⚠ `dt` has to be big enough to ELAPSE the gap; with dt=1 the cooldown is still running and the
  // function returns before it ever reaches the refusal path, which reads as a broken retry.
  rollRoomSwap(s, DELIRIUM_SWAP_GAP_MS[4] + 1, 4, () => true);
  ok(s.delirium!.swapGapMs! < DELIRIUM_SWAP_GAP_MS[4] / 2,
     `a refusal re-arms for a retry, not the full gap (${Math.round(s.delirium!.swapGapMs!)} ms)`);
}
{
  const s = st();
  s.delirium!.level = 0.85;
  // ⚠ A seeded gun is NOT known to be in the Main Work Room, so pinning one there explicitly is the
  // only way this assertion can mean what it says. Forty swaps, every room in view empty.
  const M = ROOM_RECTS.find((r) => r.name === 'Main Work Room')!;
  const pinned = { id: 'pin', make: 'G', model: 'M', barrel: 'B', serial: 'p',
    condition: 5, fouling: 0, price: 1, x: (M.x0 + M.x1) / 2, z: (M.z0 + M.z1) / 2, region: 'clean' } as any;
  s.guns.push(pinned);
  const px = pinned.x, pz = pinned.z;
  let swaps = 0;
  for (let i = 0; i < 40; i++) if (rollRoomSwap(s, 1e6, 4, () => false)) swaps++;
  ok(swaps > 0, `the loop really did swap something (${swaps} swaps) — otherwise this proves nothing`);
  ok(pinned.x === px && pinned.z === pz, 'and the gun pinned in the Main Work Room never moved');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
