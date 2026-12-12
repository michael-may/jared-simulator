/**
 * Headless test for the trigger/rule system + the onboarding arc (T10).
 * Run from prototype/:
 *   npx esbuild test-rules.ts --bundle --platform=node --format=esm --outfile=test-rules.mjs \
 *     --loader:.json=json && node test-rules.mjs
 */
import { GameEngine, SEED_GRANT } from './src/engine/GameEngine';
import { RuleDispatcher, loadRules, parseEmailBody, ConditionSpec, EffectSpec } from './src/engine/Rules';
import progressionJson from './src/assets/game/progression.json';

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
const SLOT_COST_1 = (progressionJson as { slotCosts: number[] }).slotCosts[0];
{
  const engine = new GameEngine();
  const s = () => engine.state;

  engine.dispatch({ type: 'newGame', slot: 1 });
  check('fresh run starts broke', s().accounts.brokerage === 0, `brokerage=${s().accounts.brokerage}`);
  check('desk starts closed', s().deskOpen === false);
  const letter = s().emails.find(e => e.tag === 'uncle-seed');
  check('uncle letter is in the inbox at newGame', letter !== undefined);
  check('letter carries the claim link-action', letter?.body.includes('[[action:claimSeed|') === true);
  check('letter body quotes the real grant amount', letter?.body.includes(`$${SEED_GRANT.toLocaleString()}`) === true,
    `SEED_GRANT=${SEED_GRANT}`);

  // the clock gate: tick() must be a no-op before the desk opens
  const before = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  check('clock does not run while the desk is closed', s().elapsedMs === before, `${before} -> ${s().elapsedMs}`);
  check('no bill fired during closed-desk time', s().transactions.filter(t => t.kind === 'bill').every(t => t.status === 'pending'));

  // reading alone changes nothing
  engine.dispatch({ type: 'readEmail', id: letter!.id });
  check('reading the letter does not grant money', s().accounts.brokerage === 0);
  check('desk still closed after reading', s().deskOpen === false);

  // claiming does the work
  const claim = engine.dispatch({ type: 'claimSeed' });
  check('claim succeeds', claim.ok, claim.message);
  check('grant lands in brokerage', s().accounts.brokerage === SEED_GRANT, `brokerage=${s().accounts.brokerage}`);
  const grantRow = s().transactions.find(t => t.kind === 'grant');
  check('grant writes a ledger row', grantRow !== undefined);
  check('grant row records the destination account', grantRow?.account === 'brokerage', `account=${grantRow?.account}`);
  check('claim sets the seedClaimed flag', s().flags['seedClaimed'] === true);
  check('desk unlocked by the flagSet rule', s().deskOpen === true);

  // once-only: a second claim is refused and does not double-grant
  const again = engine.dispatch({ type: 'claimSeed' });
  check('second claim is refused', !again.ok, again.message);
  check('no double grant', s().accounts.brokerage === SEED_GRANT, `brokerage=${s().accounts.brokerage}`);

  // --- slots: the desk is empty, so the clock must STILL not run ---
  // Claiming unlocks the desk, but time only starts when the player commits to an asset.
  const tClaimed = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  check('clock still frozen with an empty desk', s().elapsedMs === tClaimed, `${tClaimed} -> ${s().elapsedMs}`);

  const noSlots = engine.dispatch({ type: 'listAsset', symbol: 'JRC' });
  check('cannot list without a slot', !noSlots.ok, noSlots.message);
  check('unlisted asset cannot be bought', !engine.dispatch({ type: 'buy', symbol: 'JRC', qty: 1 }).ok);

  const buySlot = engine.dispatch({ type: 'buySlot' });
  check('first slot buys', buySlot.ok, buySlot.message);
  check('slot cost is charged to brokerage', s().accounts.brokerage === SEED_GRANT - SLOT_COST_1,
    `brokerage=${s().accounts.brokerage}`);
  check('slot purchase writes a ledger row', s().transactions.some(t => t.kind === 'expense' && t.amount < 0));
  check('desk now has one empty slot', s().slots.length === 1 && s().slots[0] === null);

  const list = engine.dispatch({ type: 'listAsset', symbol: 'JRC' });
  check('listing an asset succeeds', list.ok, list.message);
  check('asset occupies the slot', s().slots[0] === 'JRC');
  check('listed asset can now be bought', engine.dispatch({ type: 'buy', symbol: 'JRC', qty: 1 }).ok);

  // now — and only now — does the clock run
  const t0 = s().elapsedMs;
  (engine as unknown as { tick(dt: number): void }).tick(60_000);
  check('clock runs once the first asset is listed', s().elapsedMs > t0, `${t0} -> ${s().elapsedMs}`);
  check('no warehouse kick from a fresh run', s().phase === 'trading', `phase=${s().phase}`);

  // listings are permanent
  check('cannot list the same asset twice', !engine.dispatch({ type: 'listAsset', symbol: 'JRC' }).ok);

  // the arc survives a reload. Save explicitly: relying on autosave here would make the
  // assertion ride on a side-effect, which is exactly how this test used to pass for the
  // wrong reason.
  const brokerageBefore = s().accounts.brokerage;
  engine.save.save(1, engine.state);
  engine.dispatch({ type: 'loadSlot', slot: 1 });
  check('balance survives a reload', s().accounts.brokerage === brokerageBefore,
    `was ${brokerageBefore}, now ${s().accounts.brokerage}`);
  check('deskOpen survives a reload', s().deskOpen === true);
  check('slots survive a reload', s().slots.length === 1 && s().slots[0] === 'JRC', JSON.stringify(s().slots));
  const afterReload = engine.dispatch({ type: 'claimSeed' });
  check('claim still refused after reload', !afterReload.ok);
  check('reload did not double-grant', s().accounts.brokerage === brokerageBefore);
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
    accounts: { business: 0, brokerage: 500, personal: 0 },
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

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);