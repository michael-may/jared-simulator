(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
import { GameEngine } from '/Users/michaelmay/Projects/jared-simulator/prototype/src/engine/GameEngine';
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };

function boot() {
  const e = new GameEngine(); const T = e as any;
  T.dispatch({ type: 'newGame' }); T.dispatch({ type: 'debugUnlockWarehouse' });
  const st = e.state;
  st.deskOpen = true; (st.slots as any)[0] = { symbol: 'GME' };
  const events: number[] = [];
  e.bus.on((ev: any) => { if (ev.type === 'deliriumDoor') events.push(T.now ?? 0); });
  return { e, T, st, events };
}
// drive ticks and record real-time stamps of each event
function run(tier: number, secs: number) {
  const { e, T, st, events } = boot();
  let clock = 0;
  const stamps: number[] = [];
  e.bus.on((ev: any) => { if (ev.type === 'deliriumDoor') stamps.push(clock); });
  const n = Math.round(secs / 0.1);
  for (let i = 0; i < n; i++) {
    clock += 100;
    st.delirium.level = tier / 4; st.delirium.tier = tier; st.delirium.hold = tier / 4;
    T.tick(100);
  }
  return { stamps, secs };
}

console.log('\n1. TIER 0 — nothing moves');
{
  const { stamps } = run(0, 1200);
  ok(stamps.length === 0, `tier 0 fired ${stamps.length} times (want 0)`);
}

console.log('\n2. TIER 1 — rare, and it fires at all (positive control)');
{
  const { stamps } = run(1, 1200);
  ok(stamps.length >= 1, `tier 1 fired ${stamps.length}x in 1200s (want >= 1)`);
  const gaps: number[] = [];
  for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i] - stamps[i - 1]);
  const min = gaps.length ? Math.min(...gaps) : Infinity;
  ok(min >= 0.75 * 145_000, `smallest gap ${min}ms >= floor 108750 (jitter keeps the floor)`);
  const spread = gaps.length > 1 ? Math.max(...gaps) - Math.min(...gaps) : 0;
  ok(spread > 20_000, `gaps VARY by ${spread}ms (a metronome is the failure mode)`);
}

console.log('\n3. NEVER NONSTOP — the gap holds even over a long run');
{
  const { stamps } = run(4, 6000);
  const gaps: number[] = [];
  for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i] - stamps[i - 1]);
  const min = Math.min(...gaps);
  ok(gaps.length > 3, `${stamps.length} bursts at T4 (want several to grade a floor)`);
  // The floor is 0.75x the base once jittered, so 0.75 * 75000 = 56250.
  ok(min >= 0.75 * 75_000 - 500, `smallest T4 gap ${min}ms >= jittered floor 56250`);
  // the "nonstop" failure mode: two events close together
  const close = gaps.filter(g => g < 10_000).length;
  ok(close === 0, `${close} gaps under 10s (want 0 — nonstop is the failure mode)`);
  const spread4 = Math.max(...gaps) - Math.min(...gaps);
  ok(spread4 > 10_000, `T4 gaps also vary (${spread4}ms spread — not a metronome)`);
}

console.log('\n4. ESCALATION IS SLIGHT — T1 to T4 is a small factor, not an order of magnitude');
{
  const g = (tier: number) => { const { stamps } = run(tier, 6000);
    const gaps: number[] = []; for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i] - stamps[i-1]);
    return gaps.length ? gaps.reduce((a,b)=>a+b,0)/gaps.length : 0; };
  const t1 = g(1), t4 = g(4);
  ok(t1 > 0 && t4 > 0, `both rungs produced gaps (T1 ${t1}, T4 ${t4})`);
  const factor = t1 / t4;
  ok(factor < 3, `T1/T4 gap factor ${factor.toFixed(2)} < 3 (slight; the CGA is ~8)`);
  ok(factor > 1, `and T4 really is sooner (${factor.toFixed(2)} > 1)`);
}

console.log(`\n${pass} passed, ${fail} failed`);
