/**
 * Headless test for the trigger/rule system + the onboarding arc (T10).
 * Run from prototype/:
 *   npx esbuild test-rules.ts --bundle --platform=node --format=esm --outfile=test-rules.mjs \
 *     --loader:.json=json && node test-rules.mjs
 */
import { GameEngine, SEED_GRANT, STARTING_DEBT, OUTGOING_ZONE, PALETTE_CAPACITY, SIM_MS_PER_GAME_MINUTE } from './src/engine/GameEngine';
import eventsJson from './src/assets/game/events.json';
import rulesJson from './src/assets/game/rules.json';
import { RuleDispatcher, loadRules, parseEmailBody, ConditionSpec, EffectSpec } from './src/engine/Rules';
import progressionJson from './src/assets/game/progression.json';
import investablesJson from './src/assets/game/investables.json';
import { levelOf, levelFor, ladderRungs } from './src/engine/ladder';
import { INGAME_SPEED, BASE_GAME_EPOCH_MS } from './src/engine/Env';

// ---- minimal localStorage shim (SaveSystem touches it at module scope) ----
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};

/**
 * The shipped rent is NOT deferrable and carries no late fee — a calendar due date with a
 * month's leeway is a hard hurdle. `test-bills.ts` owns the deferral MECHANIC and arms the
 * content there; the two sections below only use a deferral as a way to watch the ledger row
 * move, so they declare the same precondition rather than asserting against content that no
 * longer offers it.
 *
 * No seam needed: `loadCalendarEvents` pushes the def objects it was handed instead of cloning,
 * so mutating the imported JSON is mutating what the engine looks up.
 */
function armRentDeferral(): () => void {
  const d = (eventsJson as Record<string, unknown>[]).find(e => e.type === 'bill')! as {
    canDelay?: boolean;
    deferralPenalties?: number[];
    maxDeferrals?: number;
  };
  const was = { ...d };
  d.canDelay = true;
  d.deferralPenalties = [0.03, 0.06, 0.09];
  d.maxDeferrals = 3;
  return () => Object.assign(d, was);
}

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass++;
    console.log(`PASS — ${name}`);
  } else {
    fail++;
    console.log(`FAIL — ${name}${detail ? ` (${detail})` : ''}`);
  }
}

/** capture console.warn so "fails loudly" is actually asserted, not assumed */
function captureWarns(fn: () => void): string[] {
  const orig = console.warn;
  const out: string[] = [];
  console.warn = (...a: unknown[]) => out.push(a.map(String).join(' '));
  try {
    fn();
  } finally {
    console.warn = orig;
  }
  return out;
}

// ---------------------------------------------------------------------------
console.log('\n== 1. loader validation (bad content fails loudly at load) ==');
{
  const warns = captureWarns(() => {
    const bad = loadRules([
      { id: 'no-when', then: [{ effect: 'toast' }] },
      { id: 'no-then', when: [{ trigger: 'command', command: 'buy' }] },
      { id: 'bad-trigger', when: [{ trigger: 'telepathy' }], then: [{ effect: 'toast' }] },
      { id: 'bad-effect', when: [{ trigger: 'command', command: 'buy' }], then: [{ effect: 'rainbow' }] },
      { id: 'bad-cond', when: [{ trigger: 'command', command: 'buy' }], if: [{ cond: 'vibes' }], then: [{ effect: 'toast' }] },
      { id: 'missing-cmd-field', when: [{ trigger: 'command' }], then: [{ effect: 'toast' }] },
    ] as never);
    var out = bad;
    return out;
  });
  const kept = loadRules([
    { id: 'dup-a', when: [{ trigger: 'command', command: 'buy' }], then: [{ effect: 'toast' }] },
    { id: 'dup-a', when: [{ trigger: 'command', command: 'sell' }], then: [{ effect: 'toast' }] },
  ] as never);
  check('rejects every malformed rule with a named warning', warns.length >= 6, `warns=${warns.length}`);
  check('warning names the offending rule id', warns.some(w => w.includes('bad-effect')));
  check('duplicate ids collapse to one rule', kept.length === 1, `kept=${kept.length}`);
  check('a bare emailOpened (no tag/id) is legal', loadRules([{ id: 'ok', when: [{ trigger: 'emailOpened' }], then: [{ effect: 'toast' }] }] as never).length === 1);
}

// ---------------------------------------------------------------------------
console.log('\n== 2. cascade guard (the bug class that cost a debugging session) ==');
{
  // self-raising rule: fires, applies, raises its own trigger again — forever
  let fires = 0;
  const host = {
    rules: () => [
      {
        id: 'loop',
        when: [{ trigger: 'raise', name: 'self' }],
        then: [{ effect: 'raise', name: 'self' }] as EffectSpec[],
      },
    ],
    fired: () => false,
    markFired: () => {},
    check: () => true,
    apply: () => {
      fires++;
      d.raise({ trigger: 'raise', name: 'self' });
    },
  };
  const d = new RuleDispatcher(host);
  const warns = captureWarns(() => d.raise({ trigger: 'raise', name: 'self' }));
  check('self-raising chain terminates (no hang)', fires < 10_000, `fires=${fires}`);
  check('overflow warns loudly rather than dropping silently', warns.length > 0);
  check('warning names the budget/depth that tripped', warns.some(w => /depth|budget/i.test(w)), warns[0]);
}
{
  // once-only rules fire exactly once even when the trigger repeats
  let fires = 0;
  const firedSet = new Set<string>();
  const d = new RuleDispatcher({
    rules: () => [{ id: 'once', when: [{ trigger: 'command', command: 'buy' }], then: [{ effect: 'toast' }], once: true }],
    fired: id => firedSet.has(id),
    markFired: id => firedSet.add(id),
    check: () => true,
    apply: () => fires++,
  });
  d.raise({ trigger: 'command', command: 'buy' });
  d.raise({ trigger: 'command', command: 'buy' });
  d.raise({ trigger: 'command', command: 'buy' });
  check('once:true fires exactly once across repeated triggers', fires === 1, `fires=${fires}`);
}

// ---------------------------------------------------------------------------
console.log('\n== 3. onboarding arc, end to end ==');
// The first rung, read from content rather than hardcoded — if the ladder moves, this
// test should move with it and fail loudly if it does.
const SLOT_1_THRESHOLD = (progressionJson as { slotThresholds: number[] }).slotThresholds[0];
{
  const engine = new GameEngine();
  const s = () => engine.state;

  engine.dispatch({ type: 'newGame', slot: 1 });
  check('fresh run starts broke', s().accounts.cash === 0, `cash=${s().accounts.cash}`);
  check('desk starts closed', s().deskOpen === false);
  // The arc is sequenced, not dumped, and sequenced on the WALL clock: the player lands on
  // an empty inbox, Larry's letter arrives 2 s later, and Ray's arrives 1 s after the
  // landlord letter is CLOSED (emailClosed -> onboarding-uncle-letter). The two delays
  // differ on purpose: the first letter is a wait, the second is a beat (T19).
  //
  // It cannot be game time. `tick()` returns at the desk gate before the seed is claimed,
  // so a game-time delay here would never fire — the same trap that used to break the
  // autosave during the intro.
  check('inbox is empty at newGame', s().emails.length === 0, `emails=${s().emails.length}`);
  check('uncle letter has NOT arrived yet', s().emails.every(e => e.tag !== 'uncle-seed'));
  check('seed is not yet offered', engine.seedDelivered === false);

  const landlordQ = s().pendingMail.find(e => e.tag === 'landlord-back-rent');
  check('landlord letter is queued, not delivered', landlordQ !== undefined);
  check('it is queued 2 s out', landlordQ?.remainingMs === 2000, `remaining=${landlordQ?.remainingMs}`);
  // pumpMail is public so a headless client with no rAF loop can advance the delay.
  engine.pumpMail(1999);
  check('not delivered 1 ms early', s().emails.length === 0, `emails=${s().emails.length}`);
  check('it is still queued', s().pendingMail.length === 1);
  engine.pumpMail(1);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  check('delivered at 2 s', landlord !== undefined);
  check('the queue empties as it lands', s().pendingMail.length === 0);
  check('landlord letter states the arrears', landlord?.body.includes('$2,000') === true,
    landlord?.body.slice(0, 60));

  // the clock gate: tick() must be a no-op before the desk opens
  const before = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  check('clock does not run while the desk is closed', s().elapsedMs === before, `${before} -> ${s().elapsedMs}`);
  check('no bill fired during closed-desk time', s().transactions.filter(t => t.kind === 'bill').every(t => t.status === 'pending'));

  // Reading is the hinge for the flag, but CLOSING is the hinge for the next letter:
  // reading alone must not start the second delay.
  engine.dispatch({ type: 'readEmail', id: landlord!.id });
  check('reading marks it read', landlord!.read === true);
  // The reader is engine state, not view state: a reload or a warehouse round-trip tears
  // the view down, and the `emailClosed` beat below is stranded if the close never happens.
  check('reading opens the letter in engine state', s().openEmailId === landlord!.id,
    `openEmailId=${s().openEmailId}`);
  check('reading alone does NOT deliver the uncle letter',
    s().emails.every(e => e.tag !== 'uncle-seed'), `emails=${s().emails.length}`);
  check('the next letter is not queued yet',
    s().pendingMail.every(e => e.tag !== 'uncle-seed'));

  // Closing it is what queues Ray's letter, 1 s out.
  const closed = engine.dispatch({ type: 'closeEmail', id: landlord!.id });
  check('close succeeds', closed.ok, closed.message);
  check('closing clears the open letter', s().openEmailId === null,
    `openEmailId=${s().openEmailId}`);
  check('closing queues the uncle letter',
    s().pendingMail.some(e => e.tag === 'uncle-seed'), `pending=${s().pendingMail.length}`);
  check('it is queued 1 s out',
    s().pendingMail.find(e => e.tag === 'uncle-seed')?.remainingMs === 1000);
  check('it does not arrive before the delay', s().emails.every(e => e.tag !== 'uncle-seed'));
  engine.pumpMail(2000);
  const letter = s().emails.find(e => e.tag === 'uncle-seed');
  check('the uncle letter arrives 1 s after the close', letter !== undefined);
  check('seed offer now exists', engine.seedDelivered === true);
  check('letter carries the claim link-action', letter?.body.includes('[[action:claimSeed|') === true);
  check('letter body quotes the real grant amount', letter?.body.includes(`$${SEED_GRANT.toLocaleString()}`) === true,
    `SEED_GRANT=${SEED_GRANT}`);

  // closing an unknown id is refused, and refuses loudly rather than raising the trigger
  const ghost = engine.dispatch({ type: 'closeEmail', id: 9999 });
  check('closing an unknown message is refused', !ghost.ok, ghost.message);

  // reading alone changes nothing
  engine.dispatch({ type: 'readEmail', id: letter!.id });
  check('reading the letter does not grant money', s().accounts.cash === 0);
  check('desk still closed after reading', s().deskOpen === false);

  // claiming does the work
  const claim = engine.dispatch({ type: 'claimSeed' });
  check('claim succeeds', claim.ok, claim.message);
  check('grant lands in cash', s().accounts.cash === SEED_GRANT, `cash=${s().accounts.cash}`);
  const grantRow = s().transactions.find(t => t.kind === 'grant');
  check('grant writes a ledger row', grantRow !== undefined);
  check('grant row records the destination account', grantRow?.account === 'cash', `account=${grantRow?.account}`);
  check('claim sets the seedClaimed flag', s().flags['seedClaimed'] === true);
  check('desk unlocked by the flagSet rule', s().deskOpen === true);

  // once-only: a second claim is refused and does not double-grant
  const again = engine.dispatch({ type: 'claimSeed' });
  check('second claim is refused', !again.ok, again.message);
  check('no double grant', s().accounts.cash === SEED_GRANT, `cash=${s().accounts.cash}`);

  // --- slots: earned on savings, never bought ---
  // Rung 1 is -$2,000 and a new run starts exactly there, so the desk opens with its
  // slot already paid for. Nothing is charged and the buy command only refuses.
  check('the desk opens with a slot', s().slots.length === 1 && s().slots[0] === null,
    `slots=${JSON.stringify(s().slots)}`);
  check('no slot is charged for', !s().transactions.some(t => t.kind === 'expense'),
    s().transactions.map(t => t.label).join(', '));
  check('buying a slot is refused', !engine.dispatch({ type: 'buySlot' }).ok);
  check('nothing changed when it was refused', s().slots.length === 1);

  // Claiming unlocks the desk, but time only starts when the player commits to an asset:
  // a free slot on the desk is not a live one.
  const tClaimed = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  check('clock still frozen with an empty desk', s().elapsedMs === tClaimed, `${tClaimed} -> ${s().elapsedMs}`);
  check('unlisted asset cannot be bought', !engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 }).ok);

  // The rung decides the instrument, so this names the SLOT and lets the ladder pick the
  // asset. It used to say `symbol: 'JRC'`, which rung 1 does not hold — a refusal, an empty
  // slot, and every assertion below it failing on an engine that never listed anything.
  const list = engine.dispatch({ type: 'listAsset', slot: 0 });
  check('listing an asset succeeds', list.ok, list.message);
  check('asset occupies the slot', s().slots[0] === s().assets[0]?.symbol, JSON.stringify(s().slots));
  check('listed asset can now be bought',
    engine.dispatch({ type: 'buy', symbol: s().assets[0]!.symbol, qty: 1 }).ok);

  // With the ladder's only rung spent, the desk is full — and "no empty slots" is still
  // a real refusal, now reachable without a debug command. Deliberately an UNLISTED symbol:
  // naming MOD again could pass on "already listed" and prove nothing about the slots.
  const full = engine.dispatch({ type: 'listAsset', symbol: 'JRC' });
  check('a full desk refuses another listing', !full.ok, full.message);

  // now — and only now — does the clock run
  const t0 = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  check('clock runs once the first asset is listed', s().elapsedMs > t0, `${t0} -> ${s().elapsedMs}`);
  check('no warehouse kick from a fresh run', s().phase === 'trading', `phase=${s().phase}`);

  // listings are permanent. The TAKEN SLOT is the honest route to this refusal: with the
  // desk full, any listing dies on "no empty slots" first and never reaches the question of
  // whether the asset is already there.
  check('a taken slot refuses another listing',
    !engine.dispatch({ type: 'listAsset', slot: 0 }).ok);

  // the arc survives a reload. Save explicitly: relying on autosave here would make the
  // assertion ride on a side-effect, which is exactly how this test used to pass for the
  // wrong reason.
  const cashBefore = s().accounts.cash;
  engine.save.save(1, engine.state);
  engine.dispatch({ type: 'loadSlot', slot: 1 });
  check('balance survives a reload', s().accounts.cash === cashBefore,
    `was ${cashBefore}, now ${s().accounts.cash}`);
  check('deskOpen survives a reload', s().deskOpen === true);
  check('slots survive a reload', s().slots.length === 1 && s().slots[0] === s().assets[0]?.symbol,
    JSON.stringify(s().slots));
  const afterReload = engine.dispatch({ type: 'claimSeed' });
  check('claim still refused after reload', !afterReload.ok);
  check('reload did not double-grant', s().accounts.cash === cashBefore);
}

// ---------------------------------------------------------------------------
console.log('\n== 4. link-action parsing ==');
{
  const segs = parseEmailBody('Hello [[action:claimSeed|Claim your $1,000]] bye');
  check('splits text and action', segs.length === 3 && segs[0].kind === 'text' && segs[1].kind === 'action');
  const a = segs[1] as { kind: 'action'; action: { name: string; label: string; payload?: string } };
  check('parses name + label', a.action.name === 'claimSeed' && a.action.label === 'Claim your $1,000');
  check('payload optional', a.action.payload === undefined);

  const withPayload = parseEmailBody('[[action:payBill:bill-001|Pay now]]')[0] as { kind: 'action'; action: { name: string; payload?: string } };
  check('parses name:payload', withPayload.action.name === 'payBill' && withPayload.action.payload === 'bill-001');

  const noLabel = parseEmailBody('[[action:deferBill]]')[0] as { kind: 'action'; action: { label: string } };
  check('missing label falls back to the name', noLabel.action.label === 'deferBill');

  check('token with no name degrades to text', parseEmailBody('[[action:|Nope]]')[0].kind === 'text');
  check('plain body is one text segment', parseEmailBody('just words').length === 1);
  check('malformed token stays literal text', parseEmailBody('[[action]] and [[nope:]]')[0].kind === 'text');

  const engine = new GameEngine();
  check('claimSeed is a known action', engine.isKnownLinkAction('claimSeed'));
  check('unknown action is not known', !engine.isKnownLinkAction('teleport'));
  check('goto maps to a real command', engine.linkActionCommand('goto', 'warehouse')?.type === 'goToWarehouse');
  check('goto rejects a bogus destination', engine.linkActionCommand('goto', 'moonrise') === null);
}

// ---------------------------------------------------------------------------
console.log('\n== 5. legacy save repair ==');
{
  const legacy = {
    version: 3,
    elapsedMs: 1000,
    phase: 'trading',
    slot: 2,
    accounts: { cash: 500, savings: 0 },
    assets: [],
    positions: [],
    realizedPnl: 0,
    guns: [],
    holsters: [],
    billAmount: 0,
    billsPaid: 0,
    brokerEarned: 0,
  };
  store.set('jared-sim-slot-2', JSON.stringify({ savedAt: Date.now(), state: legacy }));
  const engine = new GameEngine();
  const r = engine.dispatch({ type: 'loadSlot', slot: 2 });
  check('pre-rule save loads', r.ok, r.message);
  check('flags defaulted', engine.state.flags !== undefined);
  check('triggers defaulted', Array.isArray(engine.state.triggers));
  // a legacy save has no uncle letter — it must NOT be frozen waiting for a claim
  check('legacy save gets deskOpen=true (clock not frozen forever)', engine.state.deskOpen === true);
}

// ---------------------------------------------------------------------------
console.log('\n== 6. the back-rent gate (rent is disarmed until the debt is cleared) ==');
// The landlord's "grace" is mechanical, not narrative: while savings is negative the
// bill entry is disarmed (nextFireMs = Infinity) so it can never fire, escalate, or eat
// the one free waiver. Covered here as well as in smoke-ledger because it is pure engine
// logic and this suite is the fast one.
{
  const engine = new GameEngine();
  const s = () => engine.state;
  const entry = () => s().scheduled.find(e => e.id === 'monthly-bill');
  const bill = (
    eventsJson as {
      type: string;
      schedule: { afterMs?: number; cron?: { dayOfMonth?: number } };
    }[]
  ).find(e => e.type === 'bill')!;

  engine.dispatch({ type: 'newGame', slot: 1 });
  check('a run starts in debt', s().accounts.savings === -STARTING_DEBT, `savings=${s().accounts.savings}`);
  check('debtOutstanding reports the arrears', engine.debtOutstanding === STARTING_DEBT,
    `${engine.debtOutstanding}`);
  check('the bill is on hold', engine.billOnHold === true);
  check('the schedule is disarmed', entry()?.nextFireMs === Infinity, `nextFireMs=${entry()?.nextFireMs}`);

  // A held bill must survive a long stretch of game time untouched.
  const amountBefore = s().billAmount;
  const atBefore = s().transactions.find(t => t.kind === 'bill')?.atMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  (engine as unknown as { tick(dt: number): void }).tick(3_600_000);
  check('time passing does not fire a held bill', s().transactions.every(t => t.kind !== 'bill' || t.status === 'pending'));
  check('a held bill does not escalate', s().billAmount === amountBefore, `${amountBefore} -> ${s().billAmount}`);
  // (atMs lives on the pending ledger row, not on the scheduler entry — the entry only
  // carries nextFireMs, which the disarmed check above already pins to Infinity.)
  check('a held bill keeps its due row', s().transactions.find(t => t.kind === 'bill')?.atMs === atBefore,
    `${atBefore} -> ${s().transactions.find(t => t.kind === 'bill')?.atMs}`);

  // Deferring is refused BEFORE the 3% escalation — a fee charged for changing nothing
  // would be worse than a dead button.
  const defer = engine.dispatch({ type: 'deferBill' });
  check('deferring a held bill is refused', !defer.ok, defer.message ?? '');
  check('a refused defer charges nothing', s().billAmount === amountBefore, `billAmount=${s().billAmount}`);
  check('canDeferBill is false while held', engine.canDeferBill() === false);

  // Banking is the only crossing that arms the schedule. Fund first: this run never
  // claimed the seed, so brokerage is empty and a cashOut would fail for want of money
  // rather than testing the gate at all.
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: 500 });
  engine.dispatch({ type: 'cashOut', amount: 500 });
  check('banking against the debt leaves it short', s().accounts.savings === -STARTING_DEBT + 500,
    `savings=${s().accounts.savings}`);
  check('still on hold while short', engine.billOnHold === true);
  check('still disarmed while short', entry()?.nextFireMs === Infinity, `nextFireMs=${entry()?.nextFireMs}`);

  // The remainder, not the whole debt again: $500 is already banked, so re-funding
  // STARTING_DEBT would overshoot to a positive balance and the crossing would be
  // proven by a number that never was zero.
  const remaining = STARTING_DEBT - 500;
  const top = engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: remaining });
  check('debug funds land', top.ok);
  const out = engine.dispatch({ type: 'cashOut', amount: remaining });
  check('banking the rest clears the debt', out.ok && s().accounts.savings === 0, `savings=${s().accounts.savings}`);
  check('clearing the debt lifts the hold', engine.billOnHold === false);
  check('debtOutstanding is zero once clear', engine.debtOutstanding === 0, `${engine.debtOutstanding}`);
  // Was `nextFireMs === bill.schedule.afterMs`. The rent is a CALENDAR schedule now, so arming
  // does not produce "now plus an interval" — `afterMs` is undefined and the equality could
  // never hold. What arming owes the player is a DATE.
  //
  // ⚠ MOVED WITH THE RULING (2026-12-30). This used to assert `armGapDays >= 30`: the first fire
  // was floored a month out (`BILL_FIRST_GRACE_DAYS`) and THEN taken to the next 1st, which stacked
  // into 55 game days — about half a day of real play — before the landlord collected anything, and
  // the finance row could only ever have read "54D 21H". The ruling is "just schedule it for the
  // next first ... it should show up immediately", so the grace is gone from the RENT path (the ATF
  // keeps its own, for a reason recorded in `armBillSchedule`). The invariant that survives is the
  // one the old comment was reaching for: the date is a real 1st, and it is within a month.
  const armedAt = entry()?.nextFireMs ?? NaN;
  const armGapDays = (armedAt - s().elapsedMs) / (86_400_000 / INGAME_SPEED);
  check('the schedule arms on clearing', Number.isFinite(armedAt), `nextFireMs=${armedAt}`);
  check('the first rent is within a month, not a month-plus-a-month', armGapDays <= 31,
    `${armGapDays.toFixed(1)} days`);
  check('and it is not in the past', armGapDays >= 0, `${armGapDays.toFixed(1)} days`);
  check(
    'and it lands on the 1st',
    new Date(BASE_GAME_EPOCH_MS + armedAt * INGAME_SPEED).getDate() === 1,
    new Date(BASE_GAME_EPOCH_MS + armedAt * INGAME_SPEED).toDateString(),
  );
  check('arming does not invent a charge', s().billAmount === amountBefore, `${amountBefore} -> ${s().billAmount}`);

  // From here the ordinary schedule runs: deferring is allowed and costs 3%.
  //
  // But deferring needs a bill in the QUEUE, and the queue is filled by the scheduler
  // inside tick() — which returns early unless deskLive. This section never opened the
  // desk, so arming the schedule armed nothing and the four assertions below were
  // measuring an engine that had never been handed a bill to defer. Open the desk the
  // honest way, then let the armed schedule fire.
  engine.pumpMail(2000);
  const rentLetter = s().emails.find(m => m.tag === 'landlord-back-rent');
  if (rentLetter) {
    engine.dispatch({ type: 'readEmail', id: rentLetter.id });
    engine.dispatch({ type: 'closeEmail', id: rentLetter.id });
  }
  engine.pumpMail(2000);
  check('the seed offer is in the inbox', engine.seedDelivered === true);
  check('the seed is claimed', engine.dispatch({ type: 'claimSeed' }).ok);
  // claimSeed raises the welcome card, and a card is another early-return in tick().
  if (s().modal) engine.dispatch({ type: 'closeModal' });
  check('the desk opens on its own rung', engine.dispatch({ type: 'listAsset', slot: 0 }).ok);
  check('the desk is live so tick() runs', engine.deskLive === true);
  entry()!.nextFireMs = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(1000);
  check('the armed schedule spawns a bill', engine.nearestBill() !== null,
    `queue=${s().bills.length}`);

  const restoreDefer = armRentDeferral();
  check('canDeferBill is true once current', engine.canDeferBill() === true);
  // A deferral grows the BILL IN THE QUEUE and pushes ITS due date. It touches neither
  // `state.billAmount` — the base for the NEXT bill, escalated only when one is PAID — nor the
  // schedule entry's `nextFireMs`. Reading either of those measured two things this command
  // never claims to change, so both read 250 and 60000 forever and the pair sat red.
  const liveBill = () => engine.nearestBill()!;
  const queuedBefore = liveBill().amount;
  const dueBefore = liveBill().dueMs;
  const deferNow = engine.dispatch({ type: 'deferBill' });
  check('deferring works once the rent is live', deferNow.ok, deferNow.message ?? '');
  check('a live defer grows the bill', Math.abs(liveBill().amount - queuedBefore * 1.03) < 0.01,
    `${queuedBefore} -> ${liveBill().amount}`);
  check('a live defer pushes the due date', liveBill().dueMs > dueBefore,
    `${dueBefore} -> ${liveBill().dueMs}`);
  restoreDefer();
}

// ---------------------------------------------------------------------------
console.log('\n== 7. the ledger sign contract (a bill is money out, always) ==');
// Transaction.amount is documented as signed: positive in, negative out. The pending
// rent row used to be stored POSITIVE and negated only at payment, so the finance
// ledger read "Rent & utilities +$250.00" in green — the same debt drawn as income
// until the instant it was paid. Reported by a player, reproduced on screen.
{
  const engine = new GameEngine();
  const s = () => engine.state;
  // There is deliberately no `billRow()` helper here. It used to be
  // `transactions.find(t => t.kind === 'bill')`, which stopped being unique the moment
  // banking the back rent also wrote one — a settled -$2,000 row. Every assertion in this
  // section was reading the BACK RENT and comparing it against the $250 rent. Rows are keyed
  // on `billId` from here down (T63 added the field for exactly this).
  const entry = () => s().scheduled.find(e => e.id === 'monthly-bill')!;
  const tick = (dt: number) => (engine as unknown as { tick(dt: number): void }).tick(dt);

  engine.dispatch({ type: 'newGame', slot: 1 });

  // Fire it for real: force the due time and let tick() run. tick() is gated on
  // deskLive, so the desk has to be opened the honest way first or nothing fires and
  // the "no sign flip" check below passes on a row that never changed at all.
  // The intro letters are wall-clock delayed, so pump the queue rather than waiting on a
  // clock this headless harness doesn't have.
  engine.pumpMail(2000);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  check('the landlord letter is in the inbox to read', landlord !== undefined);
  if (landlord) {
    engine.dispatch({ type: 'readEmail', id: landlord.id });
    engine.dispatch({ type: 'closeEmail', id: landlord.id });
  }
  engine.pumpMail(2000);
  check('the uncle letter is in the inbox to read',
    s().emails.some(e => e.tag === 'uncle-seed'), `emails=${s().emails.length}`);
  check('seed claimed for the setup', engine.dispatch({ type: 'claimSeed' }).ok);
  // NOT `symbol: 'MEME'`. Since the one-asset-per-rung rework the rung decides the
  // instrument, and rung 1 is MOD — naming MEME is a refusal (`Slot 1 is MOD — one asset
  // per rung`), the slot stays empty, `deskLive` stays false and every tick() below is a
  // no-op. The suite then passes on an engine that never fired a bill at all.
  check('the rung lists its own asset', engine.dispatch({ type: 'listAsset', slot: 0 }).ok);
  check('desk is live so tick() runs', engine.deskLive === true);
  // Clear the debt or the schedule stays disarmed and the bill never fires.
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: STARTING_DEBT });
  engine.dispatch({ type: 'cashOut', amount: STARTING_DEBT });
  check('the rent is live', engine.billOnHold === false);

  // Fire the armed schedule. What it spawns is due `leadMs` (60 s) OUT, not instantly —
  // deliberate, so the queue has a "coming due" rather than being a receipt printer. So this
  // produces a PENDING row; it settles nothing. The old version forced `nextFireMs` into the
  // past and expected that one tick to both spawn AND settle, which the engine cannot do.
  entry().nextFireMs = s().elapsedMs;
  tick(1000);
  const live = engine.nearestBill();
  check('the schedule spawned a bill', live !== null, `queue=${s().bills.length}`);

  const rentRow = () => s().transactions.find(t => t.kind === 'bill' && t.billId === live?.id);
  // Captured here rather than next to newGame: a run starts in debt, the back-rent gate
  // holds the schedule, and the pending row is only written once the schedule ARMS and
  // fires. Reading it before that made `owed` undefined and `owed.amount` threw a
  // TypeError that killed the process here — which is why nothing below ever ran.
  const owed = rentRow();
  check('a pending bill exists', owed !== undefined);
  check('a pending bill is money out', owed !== undefined && owed.amount < 0, `amount=${owed?.amount}`);
  check('the pending amount matches the bill',
    owed !== undefined && live !== null && owed.amount === -live.amount,
    `row=${owed?.amount} bill=${live?.amount}`);

  // Capture the sign BEFORE paying: the row is one object mutated in place, so
  // re-reading it afterwards cannot show whether payment flipped anything.
  const signBefore = Math.sign(owed?.amount ?? 0);
  const pay = engine.dispatch({ type: 'payBill', billId: live?.id });
  check('the bill pays', pay.ok, pay.message ?? '');
  const settled = rentRow();
  check('the bill settles', settled?.status === 'settled', settled?.status);
  check('a settled bill stays money out', settled !== undefined && settled.amount < 0,
    `amount=${settled?.amount}`);
  check('payment does not flip the sign',
    settled !== undefined && Math.sign(settled.amount) === signBefore,
    `${signBefore} -> ${settled?.amount}`);
  // ⚠ Read the AMOUNT from the bill that was paid, not a literal. This asserted -250 and went red
  // the moment the content file said 1000 — a test that re-states the content proves the content
  // equals itself, and it cannot tell a retune from a regression.
  const paidAmount = Math.abs(settled?.amount ?? NaN);
  check('the settled row records what was paid', settled?.amount === -paidAmount && paidAmount > 0,
    `amount=${settled?.amount}`);
  // ⚠ No check here against events.json. `billAmount` is the NEXT bill and has already taken the
  // 1.05 escalation (1000 paid, 1050 next), so comparing the two needs the escalation factor and
  // asserting that factor is the same trap run backwards. What the ledger owes is the money that
  // actually left, which is the two checks below.
  check('the rent left the account', s().accounts.cash < STARTING_DEBT - paidAmount + 0.01,
    `cash=${s().accounts.cash}`);

  // The next bill is renewed on the same contract, so the bug cannot come back a
  // cycle later. Keyed on its own billId, not "the last bill row in the ledger".
  entry().nextFireMs = s().elapsedMs;
  tick(1000);
  const nextBill = engine.nearestBill();
  const next = s().transactions.find(t => t.kind === 'bill' && t.billId === nextBill?.id);
  check('the renewed bill is also money out', next !== undefined && next.amount < 0, `amount=${next?.amount}`);
  check('the renewed bill is pending', next?.status === 'pending', next?.status);

  // Deferring rewrites that same row with the grown figure, and it used to write the
  // bare positive number — a second path back to "+$270.38" income.
  const grown = nextBill?.amount ?? 0;
  const restoreDefer2 = armRentDeferral();
  const defer2 = engine.dispatch({ type: 'deferBill', billId: nextBill?.id });
  check('deferring works', defer2.ok, defer2.message ?? '');
  check('the deferred row stays money out', next !== undefined && next.amount < 0, `amount=${next?.amount}`);
  check('the deferred row grows in magnitude', next !== undefined && Math.abs(next.amount) > grown,
    `${grown} -> ${next?.amount}`);
  check('the deferred figure matches the bill',
    next !== undefined && nextBill !== null && next.amount === -engine.nearestBill()!.amount,
    `row=${next?.amount} bill=${engine.nearestBill()?.amount}`);
  restoreDefer2();
}

// ---------------------------------------------------------------------------
console.log('\n== 8. the slot ladder (slots are earned on savings, not bought) ==');
{
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' }); // a command, not a method
  const s = () => engine.state;

  // Rung 1 is -$2,000 and a new run starts exactly on it, so the first slot is already
  // paid for the moment the desk opens. Nothing was purchased and nothing was charged.
  check('rung 1 is the back rent', SLOT_1_THRESHOLD === -STARTING_DEBT,
    `rung=${SLOT_1_THRESHOLD} debt=${STARTING_DEBT}`);
  check('the desk opens with slot 1', s().slots.length === 1, JSON.stringify(s().slots));
  check('no slot purchase was charged', !s().transactions.some(t => t.kind === 'expense'),
    s().transactions.map(t => `${t.kind}:${t.label}`).join(', '));

  // The whole ladder draws, earned and locked alike, so the desk reads as fixed *slots*
  // rather than a log that has not been written yet. Locked cells carry the countdown.
  const ladder = engine.slotLadder;
  const SLOT_RUNGS = (progressionJson as { slotThresholds: number[] }).slotThresholds.length;
  check('the ladder preloads every rung, not just the earned ones', ladder.length === SLOT_RUNGS,
    JSON.stringify(ladder));
  check('rung 1 is earned and rung 2 is not',
    ladder[0]?.earned === true && ladder[1]?.earned === false, JSON.stringify(ladder));
  check('a locked rung carries what is missing',
    ladder[1]?.missing === STARTING_DEBT && ladder[1]?.threshold === 0,
    JSON.stringify(ladder[1]));
  check('an earned rung has nothing left to missing', ladder[0]?.missing === 0,
    JSON.stringify(ladder[0]));

  // The next rung is visible with a figure attached, not a button: this is the readout.
  const rung = engine.nextSlot;
  check('the next rung is visible', rung !== null && rung.threshold === 0, JSON.stringify(rung));
  check('the readout counts down what is missing', rung !== null && rung.missing === STARTING_DEBT,
    `missing=${rung?.missing}`);

  // Banking moves the readout but does NOT grant early — the rung is a gate, not a hint.
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: 500 });
  engine.dispatch({ type: 'cashOut', amount: 500 });
  check('half-banked does not open slot 2', s().slots.length === 1, JSON.stringify(s().slots));
  check('the readout still counts down', engine.nextSlot?.missing === 1500,
    `missing=${engine.nextSlot?.missing}`);

  // Bank the rest. Exactly on the threshold is enough (>=, not >).
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: 1500 });
  engine.dispatch({ type: 'cashOut', amount: 1500 });
  check('clearing the debt opens slot 2', s().slots.length === 2, JSON.stringify(s().slots));
  check('savings sits exactly on the rung', s().accounts.savings === 0, `savings=${s().accounts.savings}`);
  // Two rungs is no longer the top: the desk carries one slot per catalog asset.
  check('the ladder is NOT spent at rung 2 — rungs remain',
    engine.nextSlot !== null && engine.nextSlot.threshold === 500,
    JSON.stringify(engine.nextSlot));

  // One desk slot per catalog asset is the shape of the whole ladder, and it is a content
  // invariant: a seventh investable with five rungs would leave an asset with nowhere to sit.
  check('one desk slot per catalog asset',
    SLOT_RUNGS === (investablesJson as unknown[]).length,
    `rungs=${SLOT_RUNGS} assets=${(investablesJson as unknown[]).length}`);

  // Climb the rest of the ladder. Each rung is one threshold, so banking to the top opens
  // every slot rather than one per command.
  const top = (progressionJson as { slotThresholds: number[] }).slotThresholds[SLOT_RUNGS - 1];
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: top });
  engine.dispatch({ type: 'cashOut', amount: top });
  check('banking to the top rung opens every slot', s().slots.length === SLOT_RUNGS,
    `${s().slots.length} of ${SLOT_RUNGS}`);
  check('every rung reads earned at the top',
    engine.slotLadder.every((r) => r.earned), JSON.stringify(engine.slotLadder));
  check('the ladder is spent at the top', engine.nextSlot === null,
    JSON.stringify(engine.nextSlot));

  // Banking past the top must not keep minting slots off a null rung.
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: 10_000 });
  engine.dispatch({ type: 'cashOut', amount: 10_000 });
  check('banking past the top grants nothing further', s().slots.length === SLOT_RUNGS,
    JSON.stringify(s().slots));

  // The command is retired, not deleted: it still refuses, loudly and without effect.
  const buy = engine.dispatch({ type: 'buySlot' });
  check('buySlot is refused', !buy.ok, buy.message ?? '');
  check('a refused slot purchase changes nothing', s().slots.length === SLOT_RUNGS);

  // An older save predates the ladder. Loading it must top up rather than leave the
  // player one slot short of what their savings have already earned (a rename without a
  // migration is a bug class this repo has already paid for once).
  const old = new GameEngine();
  old.dispatch({ type: 'newGame' });
  const saved = JSON.parse(JSON.stringify(old.state)) as typeof old.state;
  saved.slots = ['JRC'];
  saved.accounts.savings = 0;
  old.save.save(2, saved);
  const fresh = new GameEngine();
  fresh.dispatch({ type: 'loadSlot', slot: 2 });
  check('an old save is topped up on load', fresh.state.slots.length === 2,
    JSON.stringify(fresh.state.slots));
}

console.log('\n== 9. the short-sell gate (personal-account ladder, T23) ==');
{
  const SHORT_GATE = (progressionJson as { shortSellThreshold?: number }).shortSellThreshold ?? 0;
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;

  // A fresh run starts in debt, gate locked, countdown shown. ⚠ It is NOT "exactly on the
  // rung": the gate moved to LEVEL 2 (savings 500) on 2026-12-23 while the back rent clears
  // at LEVEL 1 (0), so a fresh run now sits one rung BELOW the gate. That is the point of the
  // gate — but it means every assertion below that used to treat "rent cleared" as "rung
  // reached" has to walk the rest of the way, and does so from SHORT_GATE rather than
  // retyping 500.
  check('the gate is locked on a fresh run', engine.shortSell.unlocked === false,
    JSON.stringify(engine.shortSell));
  check('the gate counts down to the rung', engine.shortSell.missing === SHORT_GATE - s().accounts.savings,
    JSON.stringify(engine.shortSell));

  // Walk the real onboarding arc to get a position — commands only, no engine shortcuts.
  engine.pumpMail(2000);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  engine.dispatch({ type: 'readEmail', id: landlord!.id });
  engine.dispatch({ type: 'closeEmail', id: landlord!.id });
  engine.pumpMail(1000);
  const letter = s().emails.find(e => e.tag === 'uncle-seed');
  engine.dispatch({ type: 'readEmail', id: letter!.id });
  engine.dispatch({ type: 'claimSeed' });
  engine.dispatch({ type: 'listAsset', symbol: 'MOD' });
  check('bought one share to hold', engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 }).ok);

  // De-risking is never gated: selling the whole long is allowed while in debt.
  const deRisk = engine.dispatch({ type: 'sell', symbol: 'MOD', qty: 1 });
  check('selling the whole long is allowed while in debt', deRisk.ok, deRisk.message ?? '');
  check('the position is gone', !s().positions.some(p => p.symbol === 'MOD'));

  // Opening a short in debt is refused — by the gate, not by the margin rule.
  const short = engine.dispatch({ type: 'sell', symbol: 'MOD', qty: 2 });
  check('opening a short while in debt is refused', !short.ok, short.message ?? '');
  check('the refusal is the gate, not the margin rule',
    (short.message ?? '').includes('short selling unlocks'), short.message ?? '');
  check('nothing was opened', !s().positions.some(p => p.symbol === 'MOD'));

  // Walk to the gate's rung through the real money path: clear the rent AND the difference
  // from the rung it now sits on. Sized from SHORT_GATE, not from 2000, so a future re-rung
  // moves the fixture rather than reddening it.
  const toRung = SHORT_GATE + 2000;
  engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount: toRung });
  engine.dispatch({ type: 'cashOut', amount: toRung });
  check('savings sits on the rung', s().accounts.savings === SHORT_GATE, `savings=${s().accounts.savings}`);
  // The invariant that matters is the LEVEL, not the dollar figure: `levelOf` is the ladder's
  // own numbering (ladder.ts), so this reddens if the rung moves under the gate rather than
  // quietly following it. Restated from the money above because "savings === SHORT_GATE"
  // passes for any SHORT_GATE, including one someone re-typed back to 0.
  check('the short-sell gate is LEVEL 2 on the ladder', levelOf(s().accounts.savings) === 2,
    `savings=${s().accounts.savings} level=${levelOf(s().accounts.savings)}`);
  check('the gate unlocks on the rung', engine.shortSell.unlocked === true,
    JSON.stringify(engine.shortSell));

  const opened = engine.dispatch({ type: 'sell', symbol: 'MOD', qty: 2 });
  check('the same short is accepted once unlocked', opened.ok, opened.message ?? '');
  const pos = s().positions.find(p => p.symbol === 'MOD');
  check('the short is on the book', pos !== undefined && pos.qty === -2, JSON.stringify(pos));

  // Closing a short is never gated either — de-risking works from both sides.
  const close = engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 2 });
  check('buying to close a short works', close.ok, close.message ?? '');
  check('the book is flat again', !s().positions.some(p => p.symbol === 'MOD' && p.qty !== 0),
    JSON.stringify(s().positions));
}

console.log('\n== 10. the market runs on the game clock ==');
{
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;

  const priv = engine as unknown as { tick(dt: number): void; lastMarketMinute: number };
  // `updatePrices` has exactly one call site — the market tick — so counting its calls
  // counts market ticks and nothing else.
  const realUpdate = (engine as unknown as { updatePrices: () => void }).updatePrices;
  let ticks = 0;
  (engine as unknown as { updatePrices: () => void }).updatePrices = () => { ticks++; };

  const MIN = 60_000;
  const gameMinuteOf = () => Math.floor((s().elapsedMs * INGAME_SPEED) / MIN);
  // The top bar's clock and the market tick are both a function of game time, so the
  // in-game wall clock's minutes-since-epoch is the other half of the comparison.
  const clockMinuteOf = () => Math.floor((engine.inGameNow().getTime() - BASE_GAME_EPOCH_MS) / MIN);

  ticks = 0;
  priv.tick(100);
  check('the market is frozen while the desk is not live', ticks === 0,
    `${ticks} tick(s)`);

  check('the game epoch already sits on a minute boundary',
    BASE_GAME_EPOCH_MS % MIN === 0,
    `${BASE_GAME_EPOCH_MS} % ${MIN}`);

  // The market block sits behind the deskLive gate, so walk the real onboarding arc
  // before measuring anything — commands only, no engine shortcuts.
  engine.pumpMail(2000);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  engine.dispatch({ type: 'readEmail', id: landlord!.id });
  engine.dispatch({ type: 'closeEmail', id: landlord!.id });
  engine.pumpMail(1000);
  const letter = s().emails.find(e => e.tag === 'uncle-seed');
  engine.dispatch({ type: 'readEmail', id: letter!.id });
  engine.dispatch({ type: 'claimSeed' });
  engine.dispatch({ type: 'listAsset', symbol: 'MOD' });
  engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 });

  ticks = 0;
  priv.tick(1000);
  const afterFirst = ticks;
  check('the first game minute ticks the market', afterFirst === 1,
    `${afterFirst} tick(s)`);
  check('market minute and displayed clock minute agree',
    gameMinuteOf() === clockMinuteOf(),
    `market=${gameMinuteOf()} clock=${clockMinuteOf()}`);

  const before = ticks;
  priv.tick(500);
  priv.tick(400);
  check('sub-minute time does not move the market', ticks === before,
    `${ticks - before} tick(s) inside minute ${gameMinuteOf()}`);

  priv.tick(100);
  check('crossing into the next minute ticks exactly once',
    ticks === before + 1,
    `${ticks - before} tick(s)`);
  check('the market is still on the clock minute after the crossing',
    gameMinuteOf() === clockMinuteOf(),
    `market=${gameMinuteOf()} clock=${clockMinuteOf()}`);

  // The old real-ms accumulator also fired at most once for a jump; so does the
  // minute-index comparison. A time-scale jump must not roll a thousand price updates.
  const beforeJump = ticks;
  priv.tick(6000);
  check('a multi-minute jump ticks at most once, not once per minute',
    ticks <= beforeJump + 1,
    `${ticks - beforeJump} tick(s) for a 6-minute jump`);

  const beforeRun = ticks;
  for (let i = 0; i < 5; i++) priv.tick(1000);
  check('five game minutes tick the market five times',
    ticks === beforeRun + 5,
    `${ticks - beforeRun} tick(s)`);
  check('market and clock still agree after a run',
    gameMinuteOf() === clockMinuteOf(),
    `market=${gameMinuteOf()} clock=${clockMinuteOf()}`);

  (engine as unknown as { updatePrices: () => void }).updatePrices = realUpdate;
}

console.log('\n== 11. sessions gate new risk, never risk reduction (T26) ==');
{
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;

  // Same arc as §10 — `buy` needs a listed asset, and the ladder reads savings, so the
  // onboarding has to be real before any of these checks mean anything.
  engine.pumpMail(2000);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  engine.dispatch({ type: 'readEmail', id: landlord!.id });
  engine.dispatch({ type: 'closeEmail', id: landlord!.id });
  engine.pumpMail(1000);
  const letter = s().emails.find(e => e.tag === 'uncle-seed');
  engine.dispatch({ type: 'readEmail', id: letter!.id });
  engine.dispatch({ type: 'claimSeed' });
  engine.dispatch({ type: 'listAsset', symbol: 'MOD' });

  // The hour is aimed at, never assumed: elapsedMs is derived from the target wall clock so
  // the assertions follow MarketCalendar rather than hardcoding a time that could move.
  // 2026-01-05 is DEFAULT_START's own Monday, so it is a business day by construction.
  // LOCAL setters, not UTC: MarketCalendar reads getHours(), so the session follows the
  // machine's timezone. A UTC target here lands in a different hour and every assertion
  // below silently tests a different session than the one it names.
  const at = (h: number, m: number) => {
    const target = new Date(BASE_GAME_EPOCH_MS);
    target.setHours(h, m, 0, 0);
    s().elapsedMs = (target.getTime() - BASE_GAME_EPOCH_MS) / INGAME_SPEED;
    // A jump this size would otherwise fire the whole missed bill schedule at once.
    for (const e of s().scheduled) e.nextFireMs += 1e13;
    return engine.session();
  };
  const savings = (n: number) => {
    s().accounts.savings = n;
  };

  const AH_THRESHOLD = (progressionJson as { afterHoursThreshold?: number }).afterHoursThreshold ?? 0;
  check('the after-hours rung is read from content, not hardcoded',
    typeof (progressionJson as { afterHoursThreshold?: unknown }).afterHoursThreshold === 'number',
    JSON.stringify(AH_THRESHOLD));

  // --- regular session: the ladder must NOT bind here ---
  check('noon on the start date is the regular session', at(12, 0) === 'regular');
  savings(AH_THRESHOLD - 1);
  const regBuy = engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 });
  check('in hours, a broke player may still buy', regBuy.ok,
    regBuy.ok ? '' : String(regBuy.message));

  // --- after-hours, locked ---
  check('17:00 is after-hours', at(17, 0) === 'after-hours');
  savings(AH_THRESHOLD - 1);
  check('the gate reports locked below the rung', engine.afterHours.unlocked === false);
  const lockedBuy = engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 });
  check('a locked player is refused out of hours', !lockedBuy.ok);
  check('and the refusal names the ladder, not the clock',
    /unlock/i.test(String(lockedBuy.message)),
    JSON.stringify(lockedBuy.message));

  // The fork with teeth: sells stay open. Blocking them would disable the panic-sell exactly
  // when panic strikes, which is the rule the after-hours cap was built on.
  const heldQty = s().positions.find(p => p.symbol === 'MOD')?.qty ?? 0;
  check('the regular-session buy left a position to sell', heldQty > 0, `${heldQty}`);
  const lockedSell = engine.dispatch({ type: 'sell', symbol: 'MOD', qty: 1 });
  check('a locked player may still SELL out of hours (de-risking is never gated)',
    lockedSell.ok,
    lockedSell.ok ? '' : String(lockedSell.message));

  // --- after-hours, unlocked ---
  savings(AH_THRESHOLD);
  check('the gate reports unlocked at the rung', engine.afterHours.unlocked === true);
  const small = engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 });
  check('an unlocked player may buy out of hours', small.ok,
    small.ok ? '' : String(small.message));

  // Gate in FRONT of the cap, not instead of it: past the rung the $1,000 cap still binds,
  // or AFTER_HOURS_MAX_NOTIONAL would be dead code for everyone who passed the gate.
  const big = engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1000 });
  check('the cap still binds past the rung', !big.ok);
  check('and says "capped", not "unlocks" — a different refusal',
    /cap/i.test(String(big.message)) &&
      !/unlock/i.test(String(big.message)),
    JSON.stringify(big.message));

  // Derived on read, so no save can carry a stale lock — the same promise `shortSell` makes.
  savings(AH_THRESHOLD - 1);
  const fellBack = engine.afterHours.unlocked === false;
  savings(AH_THRESHOLD + 5000);
  const lifted = engine.afterHours.unlocked === true;
  check('the gate is derived on read, not stored', fellBack && lifted);
  check('`have` tracks savings and `missing` never goes negative',
    engine.afterHours.have === AH_THRESHOLD + 5000 && engine.afterHours.missing === 0,
    JSON.stringify(engine.afterHours));

  // --- closed ---
  check('23:00 is closed', at(23, 0) === 'closed');
  savings(AH_THRESHOLD + 5000);
  const nightBuy = engine.dispatch({ type: 'buy', symbol: 'MOD', qty: 1 });
  check('nobody buys while closed, rung or no rung', !nightBuy.ok);
  check('the closed refusal is about the market, not the ladder',
    /closed/i.test(String(nightBuy.message)) &&
      !/unlock/i.test(String(nightBuy.message)),
    JSON.stringify(nightBuy.message));
}

console.log('\n== 12. first-regular-close tracking (onboarding) ==');
// The desk's "clock in at the warehouse" note keys off `flags.firstRegularClose`, so the
// flag has to mean exactly one thing: the REGULAR session has ended at least once in
// this run (16:00 on day one — not the 20:00 `closed`, because a new player does not
// know after-hours exists yet). Tracked in the engine because no trigger fires on
// session change; rules.json `onboarding-warehouse-open` hooks the flagSet to unlock the
// warehouse, which is what makes the note's ENTER an honest trip.
{
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;
  const tick = (dt: number) => (engine as unknown as { tick(dt: number): void }).tick(dt);

  // Same real onboarding arc as §11 — tick() is gated on deskLive, so a suite that
  // never claims the seed and lists an asset measures a frozen clock (AGENTS.md gotcha).
  engine.pumpMail(2000);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  engine.dispatch({ type: 'readEmail', id: landlord!.id });
  engine.dispatch({ type: 'closeEmail', id: landlord!.id });
  engine.pumpMail(1000);
  const letter = s().emails.find(e => e.tag === 'uncle-seed');
  engine.dispatch({ type: 'readEmail', id: letter!.id });
  engine.dispatch({ type: 'claimSeed' });
  engine.dispatch({ type: 'listAsset', symbol: 'MOD' });
  check('desk is live so tick() runs', engine.deskLive === true);
  check('the run starts in the regular session, no flag yet',
    engine.session() === 'regular' && s().flags['firstRegularClose'] !== true,
    `session=${engine.session()}`);
  check('the warehouse is locked going in', s().warehouseUnlocked === false);

  // Walk to 15:59 on the start date: 239 game-minutes from the NOON start. At
  // INGAME_SPEED 60 one game minute is 1_000 elapsed ms (a real second is a game
  // minute), so 239 game-minutes = 239_000 elapsed ms. The flag must NOT be set while
  // the regular session is still running — a flag that fires early would push the note
  // mid-session.
  //
  // This walk is spelled from DEFAULT_START, not hardcoded to the open: the start moved to
  // noon to halve the first day, and a suite that walked 389 minutes would land at 18:29 —
  // after hours — and fail for a reason that has nothing to do with what it tests.
  tick(239_000);
  check('15:59 is still the regular session', engine.session() === 'regular', engine.session());
  check('no first-regular-close flag while the market is open',
    s().flags['firstRegularClose'] !== true);

  // Two more minutes crosses 16:00 — the end of the REGULAR session (after-hours
  // begins; the market is not `closed`, and the flag does not wait for that).
  // tick() observes the session on the minute grid, so this is the crossing the same
  // way a live run would see it (not an elapsedMs jump that could skip the boundary).
  tick(2_000); // -> 16:01
  check('16:01 is after-hours — the regular session has ended',
    engine.session() === 'after-hours', engine.session());
  check('the first regular-close sets the flag', s().flags['firstRegularClose'] === true);

  // The rule that rides the flag: warehouse unlocked, and the note's ENTER (a plain
  // goToWarehouse) is now an honest trip rather than a refusal at a locked door.
  check('the close unlocked the warehouse', s().warehouseUnlocked === true);
  check('and the warehouse accepts the player', engine.dispatch({ type: 'goToWarehouse' }).ok);

  // It is a record, not an event: later time must not disturb it (tick() runs in every
  // phase except menu/gameover/credits, so the warehouse trip above changes nothing).
  tick(60_000);
  check('the flag stays set through later time', s().flags['firstRegularClose'] === true);
}

console.log('\n== 13. the stage grid lands on the sale floor ==');
// Regression: the stage-slot grid was typed coordinates from the old layout (sale floor
// as a zone in the work room), so staging teleported guns into the main work room
// against the dock wall. The grid now derives from OUTGOING_ZONE — the same patch the
// renderer paints green — so assert against the patch, not against typed numbers.
{
  const engine = new GameEngine();
  const s = () => engine.state;
  const tick = (dt: number) => (engine as unknown as { tick(dt: number): void }).tick(dt);

  engine.dispatch({ type: 'newGame', slot: 1 });
  engine.pumpMail(3000);
  const landlord = s().emails.find(e => e.tag === 'landlord-back-rent');
  if (landlord) {
    engine.dispatch({ type: 'readEmail', id: landlord.id });
    engine.dispatch({ type: 'closeEmail', id: landlord.id });
  }
  engine.pumpMail(3000);
  const uncle = s().emails.find(e => e.tag === 'uncle-seed');
  if (uncle) engine.dispatch({ type: 'readEmail', id: uncle.id });
  engine.dispatch({ type: 'claimSeed' });
  engine.dispatch({ type: 'listAsset', symbol: 'MOD' });
  engine.dispatch({ type: 'debugUnlockWarehouse' });
  engine.dispatch({ type: 'goToWarehouse' });

  // Deliveries TRICKLE while the opening stock is on the floor (T46): one crate every
  // TRICKLE_DAYS, and only on a day where `dayIndex % TRICKLE_DAYS === 0`. A fresh run starts
  // with stock, so one tick on day one lands nothing. This used to be `tick(60_000)` against
  // a daily cadence that no longer exists; `pkg` came back undefined and `pkg!.id` threw, which
  // killed the process here and hid every assertion below it. Walk the real scheduler day by
  // day rather than calling spawnDelivery directly — the cadence IS what is under test.
  // ⚠ THIS LOOP DEPENDS ON THE DELIVERY HOUR BEING EARLIER IN THE DAY THAN THE NOON START.
  // The run opens at 12:00, so a full `tick(DAY_MS)` lands at noon every day — which is past
  // DELIVERY_HOUR (08:00), so the gate is open and a crate arrives. Move DELIVERY_HOUR later
  // than noon and this section stops delivering: it spins all eight days and fails on its own
  // premise rather than on the trickle cadence it means to test. That failure mode is not
  // hypothetical — it is what happened when the delivery hour was briefly 20:00, and it reads
  // as "the delivery is broken" rather than "the test's clock never reaches the window".
  // If this section ever starts reporting no delivery, check the hour before the mechanic.
  const DAY_MS = 86_400_000 / INGAME_SPEED; // real ms of dt that buys one game day
  let pkg = s().packages[0];
  for (let d = 0; !pkg && d < 8; d++) {
    tick(DAY_MS);
    // A bill going due raises a card, and a card is another early-return in tick().
    if (s().modal) engine.dispatch({ type: 'closeModal' });
    pkg = s().packages[0];
  }
  check('the daily delivery landed', pkg !== undefined, `packages=${s().packages.length}`);
  if (!pkg) throw new Error('section 13 needs a delivery to stage guns into');
  const open = engine.dispatch({ type: 'openPackage', id: pkg.id, x: pkg.x, z: pkg.z });
  check('the crate opens', open.ok, open.message ?? '');

  const guns = s().guns.filter(g => !g.packed);
  check('opening materialized guns', guns.length > 0, `${guns.length}`);
  // stage every gun the crate held, one at a time (one carried gun at a time)
  let staged = 0;
  for (const g of guns) {
    if (!engine.dispatch({ type: 'pickupGun', id: g.id }).ok) continue;
    if (engine.dispatch({ type: 'stageGun', id: g.id }).ok) staged++;
  }
  // ⚠ Premise repaired for T68 req. 2, assertion NOT relaxed: staging used to be unbounded, so
  //   this demanded every gun in the crate go in. The gaylord now holds PALETTE_CAPACITY, so the
  //   true claim is "exactly one palette's worth goes in and the rest are REFUSED" — a stronger
  //   statement than the old one, which only ever checked a count.
  check('the guns stage up to one palette, then refuse',
    staged === PALETTE_CAPACITY && staged < guns.length,
    `${staged}/${guns.length}, capacity ${PALETTE_CAPACITY}`);
  const onPatch = (g: { x: number; z: number }) =>
    g.x >= OUTGOING_ZONE.x0 && g.x <= OUTGOING_ZONE.x1 &&
    g.z >= OUTGOING_ZONE.z0 && g.z <= OUTGOING_ZONE.z1;
  check('every staged gun lands on the green patch (the sale floor), not the work room',
    s().guns.filter(g => g.staged).every(onPatch),
    s().guns.filter(g => g.staged).map(g => `(${g.x.toFixed(1)},${g.z.toFixed(1)})`).join(' '));
}

console.log('\n== 14. ladder levels + save net worth ==');
// Level numbers are 0-indexed and computed in ladder.ts — the save menu, the slot
// strips, the door prompts and the broker refusals all read from there instead of
// retyping a number. And net worth subtracts margin debt (the engine's own equity()
// does), so leveraged shares are not counted as wealth twice on the slot screen.
{
  // Pure ladder math against the shipped progression.json.
  // PREMISE CHANGED twice. T69 grew the ladder from five rungs to nine when the clean bench and
  // the photo station each became a tier ladder. Then the room ORDER was ruled on (2026-12-23):
  // Storage L1, Photo L2, Cleaning L3 — three consecutive rungs, so the rooms are the first
  // thing the ladder is for, and they land ON the thresholds desk slots 2/3/4 already use.
  // The gear rungs did not move (L5..L8), so the rung LIST below is unchanged by that ruling —
  // which is exactly why the room mapping needs its own assertion: nothing here would have
  // noticed the rooms moving. Asserted exactly rather than "length >= 5" — the old assertion
  // was not wrong, it was describing a ladder that no longer ships.
  check('rungs are slot + room + gear thresholds, sorted and deduped',
    JSON.stringify(ladderRungs()) ===
    JSON.stringify([-2000, 0, 500, 1500, 3000, 5000, 8000, 13000, 20000]),
    ladderRungs().join(','));
  check('a fresh run (savings -$2,000) is level 0 — there is no level -1',
    levelOf(-STARTING_DEBT) === 0 && levelOf(-99999) === 0);
  check('rent 1, photo 2, mod 3, slot 5 alone at 4, then gear rungs 5..8; the top holds',
    levelOf(0) === 1 && levelOf(499) === 1 && levelOf(500) === 2 &&
    levelOf(1500) === 3 && levelOf(3000) === 4 &&
    levelOf(4999) === 4 && levelOf(5000) === 5 && levelOf(8000) === 6 &&
    levelOf(13000) === 7 && levelOf(19999) === 7 && levelOf(20000) === 8 &&
    levelOf(999999) === 8);
  check('levelFor names a rung and returns null for a number that is not one',
    levelFor(0) === 1 && levelFor(3000) === 4 && levelFor(250) === null);

  // Wiring: the save meta carries the level, and netWorth follows equity().
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;

  // THE ROOM ORDER IS A RULING, so it gets a ruling's worth of assertions. `roomLock` returns
  // null both for "reached" and for "a room the ladder does not govern", so the shut side is
  // checked at the opening balance and the open side rung by rung: a room key that no longer
  // matches ROOMS in the renderer reads as an ungoverned room, which UNLOCKES it silently
  // rather than failing — the one failure mode this file's comments have to guard.
  //
  // ⚠ STORAGE LEFT THE LADDER on 2026-12-27 (T75), and this assertion is the record of it. It used
  // to demand all three shut on a fresh run; Storage sat at $0, the rung you reach by clearing the
  // back rent, so a player could spend game-days unable to bank $2,000 and be fined by the ATF for
  // the log book they were INCAPABLE of keeping. A room absent from `roomThresholds` is ungoverned
  // and stays open — the mechanism Office / Main Work Room / Loading Dock / Outgoing have always
  // used — so this is a content edit with no code behind it, and DESIGN.md §4.2 had already called
  // Storage "the weakest of the three locks and may not need to be a lock at all".
  //
  // ⚠ The silent-unlock failure mode ABOVE now cuts the other way for Storage: being absent is the
  // WANTED state, so no assertion here can tell "deliberately ungoverned" from "typo'd". What it
  // can do is pin the two rooms that still ARE governed, so a stray edit that drops one of them is
  // caught even though dropping Storage is not.
  check('only Photo Room and Cleaning / Mod are still governed — Storage is open from frame one',
    JSON.stringify(engine.lockedRooms().sort()) ===
    JSON.stringify(['Cleaning / Mod', 'Photo Room'].sort()),
    engine.lockedRooms().join(' | '));
  check('Storage is ungoverned at the opening balance, not merely reached',
    engine.roomLock('Storage') === null);
  const opensAt = (savings: number): string[] => {
    s().accounts.savings = savings;
    return ['Storage', 'Photo Room', 'Cleaning / Mod'].filter(r => engine.roomLock(r) === null);
  };
  // Storage is in every list at every savings, including -$2,000: it was never gated.
  check('Photo opens at LEVEL 2, Cleaning at LEVEL 3, and Storage is open throughout',
    opensAt(-2000).join() === 'Storage' &&
    opensAt(0).join() === 'Storage' &&
    opensAt(500).join() === 'Storage,Photo Room' &&
    opensAt(1500).join() === 'Storage,Photo Room,Cleaning / Mod',
    `${opensAt(-2000)} / ${opensAt(0)} / ${opensAt(500)} / ${opensAt(1500)}`);
  // ⚠ The rung LIST is unchanged by Storage leaving, and that is worth an assertion of its own:
  // $0 is still a rung via slotThresholds / marginThreshold / afterHoursThreshold, so no level
  // number moved. If it HAD moved, every "LEVEL n" in the copy would be wrong at once.
  check('and dropping Storage off the ladder moved no level number',
    JSON.stringify(ladderRungs()) ===
    JSON.stringify([-2000, 0, 500, 1500, 3000, 5000, 8000, 13000, 20000]),
    ladderRungs().join(','));
  s().accounts.savings = -STARTING_DEBT;

  engine.save.save(1, s());
  const meta = engine.save.meta(1)!;
  check('save meta carries the 0-indexed level',
    meta.level === levelOf(s().accounts.savings), `meta.level=${meta.level}`);

  s().accounts.cash = 1000;
  s().marginDebt = 400;
  engine.save.save(2, s());
  const nw = engine.save.netWorth(s());
  // ONE cash term, not two. It used to be `brokerage + business`, which is the same account
  // twice now — a fixture that adds the balance to itself overstates net worth by exactly the
  // balance and then passes against a netWorth() that was silently doing the same thing.
  const expected =
    s().accounts.cash - s().marginDebt + s().accounts.savings; // no positions yet
  check('netWorth subtracts margin debt (no double-count of leveraged shares)',
    Math.abs(nw - expected) < 1e-9, `nw=${nw} expected=${expected}`);
  // netWorth is equity PLUS SAVINGS — savings is not in equity() because equity is the
  // trading book, while netWorth is the whole run. With one spendable account that gap is
  // exactly the savings balance, so it is a check worth keeping: it fails if the two sums
  // ever start or stop counting the same thing.
  check('netWorth stays consistent with the engine\'s own equity()',
    Math.abs(nw - (engine.equity() + s().accounts.savings)) < 1e-9,
    `nw=${nw} eq+sv=${engine.equity() + s().accounts.savings}`);

  // A save from before marginDebt existed must not read NaN through the whole sum.
  const old = JSON.parse(JSON.stringify(s())) as { marginDebt?: number };
  delete old.marginDebt;
  localStorage.setItem('jared-sim-slot-3', JSON.stringify({ savedAt: Date.now(), state: old }));
  const oldNw = engine.save.meta(3)!.netWorth;
  check('a pre-margin save loads with marginDebt defaulted, not NaN',
    Number.isFinite(oldNw), `nw=${oldNw}`);
}

// ---- the broker's liquidation notice, and the debug clock jump ----
//
// Both exist because of one playtest report: "I just lose my position and don't get an
// explanation." The notice is the explanation, and it has to survive a reload (a toast
// would not); the jump is how the 16:00 beat gets tested without playing the day out.
{
  console.log('\n-- liquidation notice + debug jump --');
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;

  check('a fresh run has no broker notice', s().lastLiquidation === null);

  // A save from before `lastLiquidation` existed must load null, not undefined.
  const old = JSON.parse(JSON.stringify(s())) as { lastLiquidation?: unknown };
  delete old.lastLiquidation;
  localStorage.setItem('jared-sim-slot-9', JSON.stringify({ savedAt: Date.now(), state: old }));
  engine.save.load(9);
  check('a pre-notice save loads with lastLiquidation defaulted to null',
    s().lastLiquidation === null);

  // The debug jump lands one game-minute before the REGULAR close (16:00), derived from
  // the calendar rather than a hardcoded offset from the epoch.
  engine.dispatch({ type: 'newGame' });
  const res = engine.dispatch({ type: 'debugJumpToClose', minutes: 1 });
  check('the jump is accepted', res.ok, res.message);
  const at = new Date(BASE_GAME_EPOCH_MS + s().elapsedMs * INGAME_SPEED);
  check('the clock lands at 15:59, one game-minute before the close',
    at.getHours() === 15 && at.getMinutes() === 59,
    `landed ${at.getHours()}:${at.getMinutes()}`);
  check('one game-minute is still inside the regular session', engine.session() === 'regular');
  check('the jump has not set the close flag yet — it fires on the crossing, not the jump',
    s().flags['firstRegularClose'] !== true);

  // The realized figure is the P&L the liquidation itself booked, not the running total.
  const e2 = new GameEngine();
  e2.dispatch({ type: 'newGame' });
  const g = e2.state;
  g.deskOpen = true;
  e2.dispatch({ type: 'listAsset', symbol: g.assets[0].symbol });
  const sym = g.assets[0].symbol;
  const price = g.assets[0].price;
  g.positions = [{ symbol: sym, qty: 10, avgCost: price * 0.5 }];
  g.accounts.cash = 0;
  g.marginDebt = 0;
  const before = g.realizedPnl;
  // Reach in rather than waiting for a price move: the notice is about what the broker
  // booked, and forcing a breach through the market would make this a pricing test.
  (e2 as unknown as { forceLiquidate(r: string): void }).forceLiquidate('maintenance breach');
  const notice = g.lastLiquidation;
  check('a liquidation records a notice', notice !== null);
  check('the notice names the reason', notice?.reason === 'maintenance breach');
  check('the notice books the liquidation\'s own realized P&L, not the running total',
    notice !== null && Math.abs(notice.realized - (g.realizedPnl - before)) < 1e-9,
    `realized=${notice?.realized} delta=${g.realizedPnl - before}`);
  check('the notice records the game time it happened at', notice?.atMs === g.elapsedMs);
  check('the book is actually empty — the notice explains a vanished position',
    g.positions.length === 0);
}

// ---- debug market regimes ----
//
// The price model is a pure random walk with no momentum, so there is no bull market to
// find. These assert the trend the debug tool is supposed to create — and they step the
// low-volatility asset (MOD, 0.02) rather than a whole portfolio, because a bias of 0.025
// only *guarantees* direction against noise smaller than itself. Asserting on MEME (0.18)
// would make this a coin flip that fails one run in twenty.
{
  console.log('\n-- debug market regimes --');
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;
  const step = (n: number) => {
    const priv = engine as unknown as { updatePrices(): void };
    for (let i = 0; i < n; i++) priv.updatePrices();
  };
  const mod = () => s().assets.find((a) => a.symbol === 'MOD')!;

  check('a fresh run has no market regime', s().marketRegime === null);

  const old = JSON.parse(JSON.stringify(s())) as { marketRegime?: unknown };
  delete old.marketRegime;
  localStorage.setItem('jared-sim-slot-11', JSON.stringify({ savedAt: Date.now(), state: old }));
  // `loadSlot`, not `save.load` — the latter only *reads* a slot, and only this command
  // replaces `engine.state`. Asserting after `save.load` passed while testing nothing.
  const migrated = engine.dispatch({ type: 'loadSlot', slot: 11 });
  check('a pre-regime save loads', migrated.ok, migrated.message);
  check('a pre-regime save loads with marketRegime defaulted to null',
    s().marketRegime === null);

  const armed = engine.dispatch({ type: 'debugMarketRegime', kind: 'bull', minutes: 10 });
  check('arming a bull regime is accepted', armed.ok, armed.message);
  check('the regime is readable on state', s().marketRegime?.kind === 'bull');
  check('the deadline is 10 market minutes out in sim ms',
    s().marketRegime !== null &&
      Math.abs(s().marketRegime.untilMs - s().elapsedMs - 10 * SIM_MS_PER_GAME_MINUTE) < 1e-9);

  const before = mod().price;
  step(10);
  check('a bull regime lifts the price over 10 market minutes', mod().price > before,
    `${before} -> ${mod().price}`);

  const crash = engine.dispatch({ type: 'debugMarketRegime', kind: 'crash', minutes: 10 });
  check('arming a crash replaces the bull rather than stacking', crash.ok &&
    s().marketRegime?.kind === 'crash');
  const preCrash = mod().price;
  step(10);
  check('a crash regime craters the price over 10 market minutes', mod().price < preCrash,
    `${preCrash} -> ${mod().price}`);

  const cleared = engine.dispatch({ type: 'debugMarketRegime', kind: 'off' });
  check('clearing the regime is accepted', cleared.ok);
  check('the regime is gone from state', s().marketRegime === null);

  // Expiry, not just the button: a regime left armed would keep bending the walk forever.
  engine.dispatch({ type: 'debugMarketRegime', kind: 'bull', minutes: 3 });
  s().elapsedMs += 5 * SIM_MS_PER_GAME_MINUTE;
  step(1);
  check('an expired regime clears itself on the next price step', s().marketRegime === null);

  check('prices never reach zero, even deep in a crash', (() => {
    engine.dispatch({ type: 'debugMarketRegime', kind: 'crash', minutes: 999 });
    step(400);
    return s().assets.every((a) => a.price >= 0.01);
  })());
}

// ---- doorOpened -> modal (tutorial modals raised by content) ----
//
// The shape the whole system rests on: the view says "this doorway was opened", content says
// "raise that card", and "only the first time" is the rule's persisted fire state. If any of
// those three is wrong the briefing either never appears or appears every session.
//
// ⚠ T74 RETARGETED THIS RULE from `Main Work Room|Office` to an ANY-OF array over the three
// locked rooms, and the fixture below moved with it. The old fixture used `Loading Dock|Storage`
// as its NEGATIVE control and `Main Work Room|Office` as its positive — both halves are now the
// other way round, so the negative had to be re-picked rather than left to fail.
//
// ⚠ T75 MOVED IT AGAIN: Storage came off the ladder, so it came off this array too, and the fixture
// had to move a second time. `test-rats.ts` §9 is the place that pins the resulting SUBSET
// relation; what is pinned here is the card's own behaviour on a door the rule still names.
const GATED_DOOR = 'Main Work Room|Photo Room';
const OTHER_CARD_DOOR = 'Cleaning / Mod|Main Work Room';
const NO_CARD_GATED_DOOR = 'Loading Dock|Storage';
// ⚠ The negative control MOVED (2026-12-31). It used to be `Main Work Room|Office`, chosen because
// that door USED to raise the card and so would keep passing if a retarget had silently not landed.
// The office door now raises it on purpose — the player SPAWNS in the Office, so it is the first
// doorway of the run and the only one they are guaranteed to meet. A control has to exclude the
// condition under test, and that door IS the condition now. The sale-floor door is ungated by
// anything in the catalog and is not on the spawn side of the building.
const UNGATED_DOOR = 'Main Work Room|Outgoing (sale floor)';
{
  console.log('\n-- doorOpened -> modal --');
  const engine = new GameEngine();
  engine.dispatch({ type: 'newGame' });
  const s = () => engine.state;

  check('no modal is up at run start', s().modal === null);

  // A different door must NOT raise the briefing: the rule names doorways, and the whole
  // point of keying by room pair is that other doors do other things.
  engine.dispatch({ type: 'doorOpened', door: UNGATED_DOOR });
  check('a door the rule does not name raises no modal', s().modal === null);

  const gated = engine.dispatch({ type: 'doorOpened', door: GATED_DOOR });
  check('a gated doorway is accepted', gated.ok, gated.message);
  check('the named doorway raises the warehouse-intro modal',
    s().modal?.id === 'warehouse-intro', `modal=${JSON.stringify(s().modal)}`);

  // ⚠ T75's actual change, asserted where the card lives. Storage still releases the RATS (that is
  // `RAT_GATE_ROOMS`, tested in test-rats) but raises no briefing: it is no longer locked, and the
  // tutorial landing on a player's very first doorway is not a beat worth spending.
  check('a gated-but-unlocked doorway raises no modal', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'doorOpened', door: NO_CARD_GATED_DOOR });
    return e2.state.modal === null;
  })());

  // The renderer sorts the room pair, so the string content names never varies with which
  // side the player stood on. What this pins is the other half of that: an *unsorted* string
  // matches nothing, so a hand-typed key in rules.json is a silent no-op rather than a match.
  check('an unsorted door string matches nothing (the renderer always sorts)', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'doorOpened', door: 'Office|Main Work Room' });
    return e2.state.modal === null; // rule names the sorted pair only
  })());

  // `once` is what makes "first" true. Without the persisted fire state this would re-raise
  // on every reload, which is the exact failure the flag latch was a workaround for before.
  engine.dispatch({ type: 'closeModal' });
  check('closeModal takes the card down', s().modal === null);
  engine.dispatch({ type: 'doorOpened', door: GATED_DOOR });
  check('a once-rule does not raise the same modal twice', s().modal === null);

  check('the fire state survives a save/load round trip', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'doorOpened', door: GATED_DOOR });
    e2.save.save(13, e2.state);
    const fresh = new GameEngine();
    fresh.dispatch({ type: 'loadSlot', slot: 13 });
    // the card itself is deliberately not restored, but the beat must not replay
    fresh.dispatch({ type: 'doorOpened', door: GATED_DOOR });
    return fresh.state.modal === null;
  })());

  // A modal is never restored across a reload: it would come back with no idea how the
  // player got there, and `once` means it can never be raised again to explain itself.
  check('a modal in flight is not restored by a load', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'doorOpened', door: GATED_DOOR });
    e2.save.save(14, e2.state);
    const fresh = new GameEngine();
    fresh.dispatch({ type: 'loadSlot', slot: 14 });
    return fresh.state.modal === null;
  })());

  // ⚠ INVERTED IN T75, and the inversion IS the fix. This asserted the SECOND card room stayed
  // silent, because `once` is per RULE and the briefing was one ANY-OF rule over every room — which
  // meant the briefing played once and the second room's black bar never came off for the whole run.
  // There is now one rule per room, so the second room DOES raise it, carrying its own door so the
  // view can un-redact that room's line.
  check('the other card room raises it again, with its OWN door', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'doorOpened', door: GATED_DOOR });
    check('the first room carries its own door', e2.state.modal?.door === GATED_DOOR,
      `got ${JSON.stringify(e2.state.modal)}`);
    e2.dispatch({ type: 'closeModal' });
    e2.dispatch({ type: 'doorOpened', door: OTHER_CARD_DOOR });
    return e2.state.modal?.id === 'warehouse-intro' && e2.state.modal?.door === OTHER_CARD_DOOR;
  })());

  // `once` still means once PER ROOM: the same doorway a second time raises nothing.
  check('the same doorway does not raise it twice', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'doorOpened', door: GATED_DOOR });
    e2.dispatch({ type: 'closeModal' });
    e2.dispatch({ type: 'doorOpened', door: GATED_DOOR });
    return e2.state.modal === null;
  })());

  // ⚠ A card raised by anything other than a doorway carries NO door, and the view has to read that
  // as "no bar matches" rather than crash on `undefined.includes`. The log-book card is the case.
  check('a card not raised by a doorway carries no door', (() => {
    const e2 = new GameEngine();
    e2.dispatch({ type: 'newGame' });
    e2.dispatch({ type: 'raiseModal', id: 'warehouse-logbook' });
    return e2.state.modal?.id === 'warehouse-logbook' && e2.state.modal?.door === undefined;
  })());

  // The content rule must actually name doorways the renderer builds. A typo here is silent:
  // the door opens, nothing happens, and nothing errors.
  check('the shipped rules name a plausible pair of doorways', (() => {
    const rules = loadRules(rulesJson).filter((r) => r.id.startsWith('warehouse-intro-on-'));
    const doors = rules.map((r) => r.when[0]?.door);
    // ⚠ THREE rules of ONE string each, not one rule of an array: `once` is per rule, so an any-of
    // array can only ever fire for the first room the player opens (T75). Office is the third —
    // the spawn side of the building, and the first door of the run. And no Storage.
    return rules.length === 3
      && doors.every((d) => typeof d === 'string')
      && !doors.some((d) => (d as string).includes('Storage'));
  })());
}

// ---------------------------------------------------------------------------
console.log('\n== 15. FINANCE access is earned once and never revoked ==');
// The gate read `liquid >= STARTING_DEBT` live, which made it REVOCABLE — and it revoked in
// front of the player. Cash reaches $2,000, the debt-goal card fires, ENTER walks them to
// FINANCE, they BANK the back rent (which spends the $2,000), and the tab for the screen they
// are standing on vanishes from the menu bar. The funnel's own milestone deleted the funnel.
{
  const eng = new GameEngine();
  const s = () => eng.state;
  const tick = (dt = 1000) =>
    (eng as unknown as { tick(dt: number): void }).tick(dt);

  eng.dispatch({ type: 'newGame', slot: 1 });
  check('finance is closed before the player can pay anything', eng.financeOpen === false);

  s().accounts.cash = 0;
  s().deskOpen = true;
  eng.dispatch({ type: 'listAsset', slot: 0 });
  check('the desk is live so tick() runs', eng.deskLive === true);

  eng.dispatch({ type: 'debugAddFunds', account: 'cash', amount: STARTING_DEBT });
  check('cash covers the back rent', eng.liquid >= STARTING_DEBT, `${eng.liquid}`);
  tick();
  check('the gate opens', eng.financeOpen === true);
  check('and the run records that it did', s().flags['financeUnlocked'] === true);

  // Bank it — the milestone the funnel exists to produce, and the thing that used to close the
  // gate again. `cashOut` is the only writer to savings and it SPENDS cash.
  const out = eng.dispatch({ type: 'cashOut', amount: STARTING_DEBT });
  check('banking the back rent is accepted', out.ok, out.message ?? '');
  check('and it empties the account', eng.liquid < STARTING_DEBT, `${eng.liquid}`);
  tick();
  check('FINANCE stays open after the money is gone', eng.financeOpen === true);
  check('the latch is still held', s().flags['financeUnlocked'] === true);

  // Banking the last dollar used to trip the BROKE KICK (`checkKick`: `cash <= 0` and no
  // positions), which moved the phase to the warehouse and toasted "You're broke!" — one call
  // after `creditSavings` had toasted that the back rent was CLEARED. `toast()` holds a single
  // message, so the run's first real win was silently overwritten by news that it had failed.
  //
  // The kick is gone. `firstRegularClose` is the onboarding reveal and `unpayableBill` the fail
  // route, so nothing is lost but the overwrite. ⚠ This assertion is the OPPOSITE of the one this
  // section started with, and the reversal is the point: an earlier draft asserted the kick fired
  // and had to work around it by spawning a synthetic autopay bill (which `debugBillNow` then
  // silently failed to spawn once the phase had moved). The premise changed, so the claim inverts
  // — clearing the debt with your last dollar now leaves you AT THE DESK.
  check('banking the last dollar no longer bounces the player', s().phase === 'trading',
    `phase=${s().phase}`);
  check('and FINANCE is still open', eng.financeOpen === true);
  check('the latch is still held', s().flags['financeUnlocked'] === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);