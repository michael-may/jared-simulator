/**
 * The bill QUEUE, checked as invariants rather than worked examples (DESIGN.md §4.5,
 * T63). Everything here must hold whatever the content numbers are, so a tuning change
 * to events.json cannot silently make a rule false.
 *
 *   1.  Spawning only ever adds.
 *   2.  A deferral touches exactly ONE bill.
 *   3.  A miss is a different, heavier path than a deferral.
 *   4.  Escalation is per-BILL and capped by maxDeferrals.
 *   5.  Autopay collects at due and never before; without it a due bill is MISSED.
 *   6.  PAY draws from CASH, and money leaves exactly once.
 *   7.  A partial payment is allowed before due and refused after.
 *   8.  The first bill of a run is never autopaid — it is the tutorial.
 *   9.  An old save keeps its debt.
 *
 * Two facts about the model this test depends on, both learned by getting them wrong
 * first:
 *   - A settled bill LEAVES `state.bills`; the queue holds outstanding bills only and the
 *     settled history lives in the ledger. There is no `status` field on a Bill, so
 *     "was it paid" is asked as "is it still in the queue".
 *   - `missBillCost()` / `deferBillCost()` are UI accessors that take NO argument and
 *     look at the nearest bill. Per-bill arithmetic is tested observably instead.
 */
import { GameEngine, loadCalendarEvents } from './src/engine/GameEngine';
import { INGAME_SPEED, BASE_GAME_EPOCH_MS } from './src/engine/Env';

// The LOADER, not the raw JSON: it is the loader that validates and drops malformed
// entries, so reading the file directly could pass against content the engine never loads.
const BILL = loadCalendarEvents().find(e => e.type === 'bill')!;
const LEAD = (BILL as { leadMs?: number }).leadMs ?? 60_000;
const MAX_DEF = (BILL as { maxDeferrals?: number }).maxDeferrals ?? 3;

type Eng = GameEngine & {
  sweepBills(): void;
  migrateBills(s: GameEngine['state']): unknown[];
};

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? `  — ${detail}` : ''}`); }
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;

/** Onboard far enough that the desk is live and the rent schedule is armed. */
function liveEngine(): Eng {
  const g = globalThis as Record<string, unknown>;
  g.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  const eng = new GameEngine() as Eng;
  eng.dispatch({ type: 'newGame' });
  const s = eng.state;
  // Savings at zero ARMS the landlord gate — a negative balance disarms the schedule, so
  // the rent would never fire and every bill test below would be vacuous.
  s.accounts.savings = 0;
  s.accounts.cash = 0;
  s.accounts.cash = 0;
  s.deskOpen = true;
  eng.dispatch({ type: 'listAsset', slot: 0 });
  return eng;
}

/** Force a spawn through the real scheduler path and return the new bill. */
function spawn(eng: Eng) {
  const before = eng.state.bills.length;
  eng.dispatch({ type: 'debugBillNow' });
  return before < eng.state.bills.length ? eng.state.bills[eng.state.bills.length - 1] : null;
}
const inQueue = (eng: Eng, id: string): boolean =>
  eng.state.bills.some(b => b.id === id);

/**
 * The shipped rent is a HARD hurdle: not deferrable, and no late fee on a miss.
 *
 * The sections below are about MECHANICS the content no longer exercises but the engine still
 * implements — a deferral that touches exactly one bill, a miss heavier than a deferral, a cap
 * that lands per-bill. The content stopped carrying them, so these sections DECLARE the
 * precondition instead of reading it off the rent. Same assertions, stated premise.
 *
 * No seam is needed: `loadCalendarEvents` pushes the def objects it was handed rather than
 * cloning them, so `BILL` is the very object the engine's `billDef()` looks up. Arming it here
 * is arming the content the engine will see.
 */
function armBillPenalties(): () => void {
  const d = BILL as {
    canDelay?: boolean;
    missPenalties?: number[];
    deferralPenalties?: number[];
    maxDeferrals?: number;
  };
  const was = {
    canDelay: d.canDelay,
    missPenalties: d.missPenalties,
    deferralPenalties: d.deferralPenalties,
    maxDeferrals: d.maxDeferrals,
  };
  d.canDelay = true;
  d.missPenalties = [0.2];
  // `deferralFee` reads `deferralPenalties`, falling back to the flat `delayPenalty`. Both are
  // gone from the rent, so a section proving the mechanic has to bring its own rate — leaving
  // it off yields a deferral that SUCCEEDS and charges nothing, which reads as a broken engine
  // rather than as content that stopped pricing deferrals.
  d.deferralPenalties = [0.03, 0.06, 0.09];
  d.maxDeferrals = 3;
  return () => {
    d.canDelay = was.canDelay;
    d.missPenalties = was.missPenalties;
    d.deferralPenalties = was.deferralPenalties;
    d.maxDeferrals = was.maxDeferrals;
  };
}

console.log('\nBILL QUEUE');

// ── 1. spawning only ever adds ───────────────────────────────────────────────────
{
  const eng = liveEngine();
  check('a fresh run starts with no bills', eng.state.bills.length === 0);
  const b = spawn(eng);
  check('debugBillNow spawns a bill', b !== null);
  check('the bill carries its content label', b?.label === BILL.label);
  check('it is not due instantly — the queue needs a lead',
    b !== null && b.dueMs >= eng.state.elapsedMs);
  spawn(eng);
  check('a second spawn adds a second bill', eng.state.bills.length === 2);
  check('nothing removed any bill', eng.state.bills.length === 2);
  check('two unpaid bills spawn at the same base amount — escalation is on PAYMENT',
    eng.state.bills[1].amount === eng.state.bills[0].amount);
  // Escalation is a consequence of paying, so earn one and watch the next spawn grow.
  const base = eng.state.billAmount;
  const a = eng.state.bills[0];
  a.amount = 10; a.dueMs = eng.state.elapsedMs - 1; a.autopay = true;
  eng.state.accounts.cash = 1000;
  eng.sweepBills();
  check('paying escalates the NEXT spawn', eng.state.billAmount > base,
    `${base} -> ${eng.state.billAmount}`);
}

// ── 1b. the shipped rent is a hard hurdle ─────────────────────────────────────────
// The design, asserted rather than assumed: a calendar due date with a month's leeway needs
// neither a deferral nor a fee stacked on top of it.
{
  check('the rent is due on the 1st of the month',
    (BILL as { schedule?: { cron?: { dayOfMonth?: number } } }).schedule?.cron?.dayOfMonth === 1);
  check('the rent is NOT deferrable', BILL.canDelay === false);
  check('the rent carries NO late fee',
    (BILL as { missPenalties?: number[] }).missPenalties === undefined);
  // The finance screen withholds `D DEFER` on this predicate, so the refusal is not a nicety —
  // if `canDefer` ever said yes here the key row would advertise a key that refuses.
  {
    const eng = liveEngine();
    const b = spawn(eng)!;
    check('the engine refuses to defer the shipped rent', eng.canDefer(b) === false);
    check('and so the screen withholds D', eng.canDeferBill() === false);
  }
}

// ── 2. a deferral touches exactly one bill ───────────────────────────────────────
{
  const restore = armBillPenalties();
  const eng = liveEngine();
  const a = spawn(eng)!;
  const b = spawn(eng)!;
  a.dueMs = eng.state.elapsedMs + LEAD;   // make `a` the NEAREST bill
  const amtA = a.amount, dueA = a.dueMs, amtB = b.amount, dueB = b.dueMs;
  const nextSpawn = eng.state.billAmount;

  const r = eng.dispatch({ type: 'deferBill' });
  check('deferring succeeds', r.ok, r.message);
  check('it took the NEAREST bill', a.deferrals === 1);
  check('that bill grew', a.amount > amtA);
  check('its own due date moved', a.dueMs > dueA);
  check('the OTHER bill is untouched', b.amount === amtB && b.dueMs === dueB);
  check('the NEXT SPAWN amount is untouched', eng.state.billAmount === nextSpawn);
  check('a deferred bill stays in the queue', inQueue(eng, a.id));
  restore();
}

// ── 3. a miss is not a deferral ──────────────────────────────────────────────────
{
  const restore = armBillPenalties();
  const eng = liveEngine();
  const a = spawn(eng)!;
  a.autopay = false;
  a.amount = 1000;
  a.dueMs = eng.state.elapsedMs + LEAD;
  eng.dispatch({ type: 'deferBill', billId: a.id });
  const deferGrowth = a.amount - 1000;

  // Now let it actually MISS, on a fresh copy of the same situation.
  const eng2 = liveEngine();
  const c = spawn(eng2)!;
  c.autopay = false;
  c.amount = 1000;
  c.dueMs = eng2.state.elapsedMs - 1;
  eng2.state.accounts.cash = 0;
  eng2.state.accounts.cash = 0;
  eng2.sweepBills();
  const missGrowth = c.amount - 1000;

  check('a deferral costs money', deferGrowth > 0);
  check('a miss costs money', missGrowth > 0);
  check('and the miss is the HEAVIER path', missGrowth > deferGrowth,
    `miss +${missGrowth.toFixed(2)} vs defer +${deferGrowth.toFixed(2)}`);
  // Was `the content carries both penalties`, asserted against the rent. The rent now carries
  // NEITHER by design, so the content claim moved to §1b and this section keeps proving the
  // mechanic with the penalty it declared for itself.
  restore();
}

// ── 4. escalation is per-bill and capped ─────────────────────────────────────────
{
  const restore = armBillPenalties();
  const eng = liveEngine();
  const a = spawn(eng)!;
  const b = spawn(eng)!;
  for (let i = 0; i < MAX_DEF; i++) eng.dispatch({ type: 'deferBill', billId: a.id });
  const over = eng.dispatch({ type: 'deferBill', billId: a.id });
  check('maxDeferrals caps the bill', !over.ok, over.message);
  check('the cap lands on THAT bill only', b.deferrals === 0);
  check('it stopped at the cap', a.deferrals === MAX_DEF);
  restore();
}

// ── 4b. clearing the back rent buys a MONTH before the first rent ─────────────────
// The rent is on a calendar schedule now, and a calendar has no memory of when you last paid.
// Without the grace, a player who ground the deficit down on the 30th would be handed a second
// rent two days later — the game punishing the exact behaviour the funnel exists to produce.
{
  const eng = new GameEngine() as Eng;
  const g = globalThis as Record<string, unknown>;
  g.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  eng.dispatch({ type: 'newGame' });
  const s = eng.state;
  const entry = s.scheduled.find(e => e.id === BILL.id)!;
  check('the rent schedule is DISARMED while the deficit stands',
    entry.nextFireMs === Infinity);

  // Bank past zero through the real command, so the arm runs on the path the game uses.
  s.accounts.savings = -100;
  s.accounts.cash = 500;
  s.deskOpen = true;
  eng.dispatch({ type: 'listAsset', slot: 0 });
  const r = eng.dispatch({ type: 'cashOut', amount: 200 });
  check('banking past zero is accepted', r.ok, r.message);
  check('and ARMS the rent schedule', Number.isFinite(entry.nextFireMs));

  const dayMs = 86_400_000 / INGAME_SPEED;
  const gap = entry.nextFireMs - s.elapsedMs;
  // ⚠ MOVED WITH THE RULING (2026-12-30): the first rent is the NEXT 1st, no month-long grace
  // stacked on top. It used to be floored 30 days out and then taken to the following 1st — 55 game
  // days, which is indistinguishable from no schedule at all. The bound that survives is "within a
  // month and not in the past", which is what "just schedule it for the next first" means.
  check('the first rent is the next 1st, within a month', gap <= 31 * dayMs && gap >= 0,
    `${(gap / dayMs).toFixed(1)} game days`);
  const at = new Date(BASE_GAME_EPOCH_MS + entry.nextFireMs * INGAME_SPEED);
  check('and it lands on the 1st', at.getDate() === 1, at.toDateString());
  check('nothing has fired yet', entry.occurrences === 0);
}

// ── 5. autopay collects at due and never before ──────────────────────────────────
{
  const eng = liveEngine();
  const a = spawn(eng)!;
  a.autopay = true;
  a.amount = 50;
  a.dueMs = eng.state.elapsedMs + LEAD;
  eng.state.accounts.cash = 1000;
  eng.sweepBills();
  check('not collected before its due date', inQueue(eng, a.id));
  check('the money is still there', near(eng.state.accounts.cash, 1000));

  a.dueMs = eng.state.elapsedMs - 1;
  eng.sweepBills();
  check('collected once due — it left the queue', !inQueue(eng, a.id));
  check('and the money went', eng.state.accounts.cash < 1000);

  // A bill WITHOUT autopay is never auto-collected; it is missed instead.
  const b = spawn(eng)!;
  b.autopay = false;
  b.amount = 50;
  b.dueMs = eng.state.elapsedMs - 1;
  eng.state.accounts.cash = 1000;
  eng.sweepBills();
  check('a non-autopay bill is not auto-collected', inQueue(eng, b.id));
  check('it was MISSED rather than silently paid', b.misses === 1);
  // Was `and a miss cost money` / `b.amount > 50`, on the premise that a miss inflates the
  // bill. The rent now carries NO late fee — the hurdle is producing the money, not a penalty
  // stacked on top of not producing it — so the honest assertion is the opposite one. This is
  // not a relaxed check: it is a stronger claim about the shipped content, and the fee mechanic
  // itself is still proven, armed, in §3.
  check('a miss takes no fee — the rent is a hard hurdle', b.amount === 50);
}

// ── 6. PAY draws from CASH, and money leaves exactly once ────────────────────────
//
// This section used to check a DRAW ORDER — brokerage first, the remainder spilling into
// business. There is one account now, so the order is gone and the question that replaces it
// is the one that matters with a single balance: does the money leave once, and does a short
// account refuse rather than dipping into savings? Savings is the progression ladder and is
// one-way; a bill paid out of it would erase a rung the player earned.
{
  const eng = liveEngine();
  const a = spawn(eng)!;
  a.amount = 100;
  a.dueMs = eng.state.elapsedMs + LEAD;
  eng.state.accounts.cash = 540;
  eng.state.accounts.savings = -2_000;
  const before = eng.state.accounts.cash + eng.state.accounts.savings;

  const r = eng.dispatch({ type: 'payBill', billId: a.id });
  check('paying succeeds', r.ok, r.message);
  check('the balance went down by exactly the bill', near(eng.state.accounts.cash, 440));
  check('savings was not touched', near(eng.state.accounts.savings, -2_000));
  check('the bill left the queue', !inQueue(eng, a.id));
  const after = eng.state.accounts.cash + eng.state.accounts.savings;
  check('money left the world exactly once', near(before - after, 100),
    `moved ${(before - after).toFixed(2)}`);
}

// ── 6b. a short CASH refuses rather than reaching into savings ───────────────────
{
  const eng = liveEngine();
  const a = spawn(eng)!;
  a.amount = 500;
  a.dueMs = eng.state.elapsedMs + LEAD;
  eng.state.accounts.cash = 40;
  eng.state.accounts.savings = -2_000;

  const r = eng.dispatch({ type: 'payBill', billId: a.id });
  check('a short account refuses', !r.ok, r.message);
  check('and the money stayed put', near(eng.state.accounts.cash, 40));
  check('and the bill is still owed', inQueue(eng, a.id));
}

// ── 7. a partial payment: yes before due, no after ───────────────────────────────
{
  const eng = liveEngine();
  const a = spawn(eng)!;
  a.amount = 200;
  a.dueMs = eng.state.elapsedMs + LEAD;
  eng.state.accounts.cash = 1000;

  const part = eng.dispatch({ type: 'payBill', billId: a.id, amount: 50 });
  check('a partial payment succeeds', part.ok, part.message);
  check('the bill SURVIVES a partial payment', inQueue(eng, a.id));
  check('the payment is recorded on the bill', a.paid === 50);
  check('the FACE amount is untouched — a penalty is a %, not a reduction',
    a.amount === 200);
  check('only the part paid left the account', near(eng.state.accounts.cash, 950));

  const over = eng.dispatch({ type: 'payBill', billId: a.id, amount: 5000 });
  check('an overpayment is CLAMPED, not refused', over.ok, over.message);
  check('clamped to the remainder', !inQueue(eng, a.id));

  const late = spawn(eng)!;
  late.amount = 200;
  late.dueMs = eng.state.elapsedMs - 1;
  late.autopay = false;
  eng.state.accounts.cash = 1000;
  const refused = eng.dispatch({ type: 'payBill', billId: late.id, amount: 50 });
  check('a payment AFTER the due date is refused', !refused.ok, refused.message);
}

// ── 8. the first bill of a run is never autopaid ─────────────────────────────────
{
  const eng = liveEngine();
  const first = spawn(eng)!;
  const second = spawn(eng)!;
  check('the content says autopay', (BILL as { autopay?: boolean }).autopay === true);
  check('but the FIRST bill is forced off — it is the tutorial', first.autopay === false);
  check('the second bill honours the content', second.autopay === true);
}

// ── 9. an old save keeps its debt ────────────────────────────────────────────────
{
  const eng = liveEngine();
  const s = eng.state;
  // A save from before the queue: a scalar amount and NO bills field at all. Setting
  // `bills = []` would take the `Array.isArray` early-out and prove nothing.
  s.billAmount = 262.5;
  delete (s as { bills?: unknown }).bills;
  const entry = s.scheduled.find(e => e.id === BILL.id) as { nextFireMs: number } | undefined;
  check('the bill is on the schedule', entry !== undefined);
  if (entry) entry.nextFireMs = s.elapsedMs + 1000;
  const migrated = eng.migrateBills(s);
  check('an old save seeds a bill from the scalar', migrated.length === 1,
    `got ${JSON.stringify(migrated)}`);
  check('the debt survives the migration',
    (migrated[0] as { amount?: number })?.amount === 262.5);
}

// ── 10. the ledger row a payment writes ──────────────────────────────────────────
//
// Money leaving an account is only half a payment. The other half is a row the player can
// read back, and the two were free to disagree: the pending row stores its amount NEGATIVE
// (money out), so `row.amount - pay` moved it AWAY from zero. Measured: a $200 bill paid
// $50 then settled landed in the ledger at **-$300**, and the pending row read -$250 against
// an owed of $150. Nothing in the suite caught it, because nothing asserted the ROW — the
// account balances were all correct.
{
  const eng = liveEngine();
  const a = spawn(eng)!;
  const row = () => eng.state.transactions.find(t => t.billId === a.id);
  check('spawning writes a pending ledger row', row() !== undefined);
  check('the pending row is negative — money out', (row()?.amount ?? 0) < 0);
  // Spawned at the content amount, BEFORE the face is restated below — the row is written
  // with the bill, not with whatever the test decides the bill costs afterwards.
  check('the pending row starts at what the bill owes', near(row()?.amount ?? 0, -a.amount));

  a.amount = 200;
  a.dueMs = eng.state.elapsedMs + LEAD;
  eng.state.accounts.cash = 1000;

  eng.dispatch({ type: 'payBill', billId: a.id, amount: 50 });
  check('a partial payment leaves the row at what is OUTSTANDING',
    near(row()?.amount ?? 0, -150), `got ${row()?.amount}`);
  check('and it is still pending — a part-paid bill is not settled',
    row()?.status === 'pending');

  eng.dispatch({ type: 'payBill', billId: a.id });
  check('settling records what was PAID, not double it',
    near(row()?.amount ?? 0, -200), `got ${row()?.amount}`);
  check('the row settles', row()?.status === 'settled');

  // The common one-shot path must be untouched by the fix above.
  const b = spawn(eng)!;
  b.amount = 300;
  b.dueMs = eng.state.elapsedMs + LEAD;
  eng.state.accounts.cash = 1000;
  const before = eng.state.transactions.find(t => t.billId === b.id)?.amount;
  eng.dispatch({ type: 'payBill', billId: b.id });
  check('a single full payment writes the same figure it always did',
    near(eng.state.transactions.find(t => t.billId === b.id)?.amount ?? 0, before ?? 0));
}

// ── 11. banking the back rent is a SPEND, not a move ─────────────────────────────
//
// `transfer` is excluded from the P&L on purpose — moving money between accounts you own
// earns and spends nothing. While savings is negative that reasoning does not hold: the
// money is paying down a debt and does not come back. Written as a transfer the payment left
// the account and wrote no readable row anywhere, so the one transaction a new player is
// working toward was invisible in the ledger they were told to open.
{
  const eng = new GameEngine();
  eng.dispatch({ type: 'newGame' });
  eng.state.deskOpen = true;
  const rows = () => eng.state.transactions.filter(t => t.label.startsWith('Back rent'));
  check('the run starts in debt', eng.debtOutstanding > 0);

  eng.state.accounts.cash = 3000;
  eng.dispatch({ type: 'cashOut', amount: 700 });
  check('banking back rent writes a ledger row', rows().length === 1,
    `got ${rows().length}`);
  check('and it is a spend the P&L counts, not a transfer it drops',
    rows()[0]?.kind === 'bill', `got ${rows()[0]?.kind}`);
  check('for the amount banked', near(rows()[0]?.amount ?? 0, -700));

  // Above water the same command is an ordinary deposit and must stay OUT of the P&L.
  // Funded first: the accounts above are spent by the two deposits, and a cashOut that is
  // refused for want of funds leaves the ledger untouched — which reads as the wrong kind
  // being written rather than as no write at all.
  eng.state.accounts.cash = 3000;
  eng.dispatch({ type: 'cashOut', amount: 2300 });
  check('the deficit is cleared', eng.debtOutstanding === 0);
  const n = rows().length;
  eng.dispatch({ type: 'cashOut', amount: 50 });
  check('a deposit above water is NOT written as back rent', rows().length === n);
  check('and it stays a transfer, so the P&L drops it',
    eng.state.transactions[eng.state.transactions.length - 1]?.kind === 'transfer',
    `got ${eng.state.transactions[eng.state.transactions.length - 1]?.kind}`);
}

// ---- supply invoices: a month after the room, $500 each, and NOT entangled with the rent -------
// 2026-12-30. Two entanglements were live before this section existed: `spawnBill` stamped EVERY
// bill with the rent's escalating `billAmount`, so a supply invoice would have cost $1,000 and
// called itself "Cleaning supplies"; and `collectBill` escalated `billAmount` by whatever the PAID
// def said, so settling supplies would have silently raised the rent.
console.log('\n§ supply invoices');
{
  const eng = liveEngine();
  const s = eng.state;
  const entry = (id: string) => s.scheduled.find(e => e.id === id);
  const GD = 86_400_000 / INGAME_SPEED;

  check('both supply events exist in content',
    !!entry('cleaning-supplies') && !!entry('photo-supplies'));
  // ⚠ The gate, not the calendar: a room that has never been entered must not bill for supplies.
  check('⚠ both start DISARMED before their room is opened',
    !Number.isFinite(entry('cleaning-supplies')!.nextFireMs) &&
    !Number.isFinite(entry('photo-supplies')!.nextFireMs));

  // Real door keys are "RoomA|RoomB", so the latch matches on the room name inside the key.
  eng.dispatch({ type: 'doorOpened', door: 'Cleaning / Mod|Main Work Room' } as any);
  check('opening Cleaning latches it', s.supplyRooms['Cleaning / Mod'] !== undefined);
  check('⚠ and arming is a MONTH later, not immediately',
    (entry('cleaning-supplies')!.nextFireMs - s.elapsedMs) >= 30 * GD,
    `${((entry('cleaning-supplies')!.nextFireMs - s.elapsedMs) / GD).toFixed(1)} days`);
  check('⚠ the OTHER room is still disarmed (the latch is per room)',
    !Number.isFinite(entry('photo-supplies')!.nextFireMs),
    `photo nextFireMs=${entry('photo-supplies')!.nextFireMs}`);

  // Force the cleaning invoice to spawn and read what it costs.
  s.elapsedMs = entry('cleaning-supplies')!.nextFireMs;
  eng['scheduler'].update(s);
  const bill = s.bills.find(b => b.defId === 'cleaning-supplies');
  check('the invoice spawns', !!bill);
  check('⚠ at $500, NOT at the rent\'s $1,000', bill?.amount === 500, `amount=${bill?.amount}`);
  check('and it is labelled as supplies', bill?.label === 'Cleaning supplies', `label=${bill?.label}`);

  // ⚠ The cross-charge: paying supplies must not move the rent.
  const rentBefore = s.billAmount;
  s.accounts.cash = 5000;
  // ⚠ read AFTER the funding, not before: this took the pre-funding balance and reported "moved
  // 5000" — the deposit itself, not the payment. A control that measures the wrong interval is
  // worse than none, because it looks like a number.
  const cashBefore = s.accounts.cash;
  // ⚠ The field is `billId`, not `id`. A wrong key does not throw — `payBill` answers
  // "No such bill" and the run continues, which is how this read "moved 0" on a build that was
  // charging correctly. Read the `case` before writing the command.
  const pay = eng.dispatch({ type: 'payBill', billId: bill!.id } as any);
  check('the payment was accepted', pay.ok, pay.message);
  check('⚠ paying supplies does NOT escalate the rent', s.billAmount === rentBefore,
    `${rentBefore} -> ${s.billAmount}`);
  check('and it took exactly $500', cashBefore - s.accounts.cash === 500,
    `moved ${cashBefore - s.accounts.cash}`);
}

console.log(`\n  ${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exitCode = 1;