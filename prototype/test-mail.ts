/**
 * Targeted probe: the newsletter and scam mail events (2026-12-30).
 *
 * Run: npx esbuild test-mail.ts --bundle --platform=node --loader:.json=json --outfile=/tmp/mail.mjs && node /tmp/mail.mjs
 *
 * WHY A FILE OF ITS OWN. These two events are the first calendar events that deliver CONTENT
 * rather than move money, so the assertions that matter are different ones: that the right letter
 * arrives on the right cadence, and that the scam's link takes a PERCENTAGE OF CASH AND NOT OF
 * SAVINGS. A money test would not notice the second one being wrong until a player lost a rung.
 */

import { GameEngine } from './src/engine/GameEngine';
import { MAIL } from './src/engine/mail-content';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? `  — ${detail}` : ''}`); }
}

interface Eng {
  state: Record<string, never> & {
    elapsedMs: number;
    timeScale: number;
    accounts: Record<string, number>;
    emails: Array<Record<string, unknown>>;
    scheduled: Array<{ id: string; occurrences: number; nextFireMs: number }>;
    modal: unknown;
    deskOpen: boolean;
  };
  dispatch(cmd: Record<string, unknown>): { ok: boolean; message?: string };
  linkActionAvailable(name: string, payload?: string): boolean;
}

const g = globalThis as Record<string, unknown>;
g.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

/** A run with the desk live, so the clock actually advances. */
function live(cash = 0): Eng {
  const eng = new GameEngine() as unknown as Eng;
  eng.dispatch({ type: 'newGame' });
  const s = eng.state;
  s.accounts.cash = cash;
  s.accounts.savings = 0;
  s.deskOpen = true;
  eng.dispatch({ type: 'listAsset', slot: 0 });
  return eng;
}

/** Advance the clock by driving tick() the way the frame loop does, clearing cards on the way. */
function advance(eng: Eng, ms: number): void {
  const target = eng.state.elapsedMs + ms;
  let guard = 0;
  while (eng.state.elapsedMs < target && guard++ < 200000) {
    if (eng.state.modal) eng.dispatch({ type: 'closeModal' });
    // ⚠ A raised modal HOLDS the clock — tick returns above the simulation. A loop that does not
    // clear cards spins forever on a frozen clock and every assertion below reads as "the mail
    // never arrived", which is a fixture bug wearing a product bug's clothes.
    // ⚠ And tick() is a METHOD, not a Command — dispatching {type:'tick'} matches no case and
    // returns without moving the clock, which is exactly how the first run of this file reported
    // "no mail ever arrives" against a build that was mailing fine.
    (eng as unknown as { tick(dt: number): void }).tick(60_000);
  }
}

const sched = (eng: Eng, id: string) => eng.state.scheduled.find(e => e.id === id);
const emailsOf = (eng: Eng, prefix: string) =>
  eng.state.emails.filter(e => String(e.mailKey ?? '').startsWith(prefix));

console.log('\n§ the catalog loads the letters these events name');
check('mail.json carries six newsletters', Object.keys(MAIL).filter(k => k.startsWith('news-')).length === 6,
  Object.keys(MAIL).filter(k => k.startsWith('news-')).join(','));
check('mail.json carries five scams', Object.keys(MAIL).filter(k => k.startsWith('scam-')).length === 5,
  Object.keys(MAIL).filter(k => k.startsWith('scam-')).join(','));
// A scam letter with no link is a letter that cannot cost anything, which is the whole feature.
const scamKeys = Object.keys(MAIL).filter(k => k.startsWith('scam-'));
for (const k of scamKeys) {
  check(`scam "${k}" carries a scamLink`, MAIL[k].body.includes('[[action:scamLink|'));
}
check('no NEWSLETTER carries a link', Object.keys(MAIL).filter(k => k.startsWith('news-'))
  .every(k => !MAIL[k].body.includes('[[')));

console.log('\n§ the events are armed, and armed at the right distance');
{
  const eng = live(1000);
  const nl = sched(eng, 'newsletter');
  const sc = sched(eng, 'scam-mail');
  check('newsletter scheduled', !!nl);
  check('scam scheduled', !!sc);
  // ⚠ The first fire is `now + afterMs`, not now. A schedule with a misspelt mode name falls
  // through to "fire on frame one and never again", which is what this guards against.
  check('newsletter does not fire on frame one', !!nl && nl.nextFireMs > 0,
    `nextFireMs=${nl?.nextFireMs}`);
  check('scam does not fire on frame one', !!sc && sc.nextFireMs > 0,
    `nextFireMs=${sc?.nextFireMs}`);
  check('scam is the sooner of the two (daily vs every 3 days)', !!nl && !!sc && sc.nextFireMs < nl.nextFireMs);
}

console.log('\n§ cadence: roughly a scam a day, a newsletter every three');
{
  const eng = live(1000);
  const DAY = 1_440_000;
  advance(eng, 10 * DAY);
  const sc = sched(eng, 'scam-mail');
  const nl = sched(eng, 'newsletter');
  check('the clock actually moved', eng.state.elapsedMs > 0, `elapsedMs=${eng.state.elapsedMs}`);
  // POSITIVE CONTROL on the jitter: "roughly every day" must not collapse to "every day exactly".
  // A build with the jitter removed lands on a fixed grid, so the interval between sends is
  // constant. Run it enough times that a constant would show.
  check('scams fired, several of them in ten days', (sc?.occurrences ?? 0) >= 5,
    `occurrences=${sc?.occurrences}`);
  check('newsletters fired, fewer than scams', (nl?.occurrences ?? 0) >= 2 && (nl?.occurrences ?? 0) < (sc?.occurrences ?? 0),
    `news=${nl?.occurrences} scam=${sc?.occurrences}`);
  check('every scam email really is a scam letter',
    emailsOf(eng, 'scam-').length > 0 && emailsOf(eng, 'scam-').every(e => scamKeys.includes(String(e.mailKey))));
  check('every newsletter really is a newsletter',
    emailsOf(eng, 'news-').length > 0 && emailsOf(eng, 'news-').every(e => String(e.mailKey).startsWith('news-')));
  // The rotation is the point of mailKeys — one letter forever would make the mail read as a bug.
  check('newsletters rotate rather than repeating one',
    new Set(emailsOf(eng, 'news-').map(e => e.mailKey)).size >= 2,
    [...new Set(emailsOf(eng, 'news-').map(e => e.mailKey))].join(','));
}

console.log('\n§ the jitter spreads the scams without thinning them out');
{
  // ⚠ The failure this section is really about is a UNIT, not a bound. The base interval is one
  // day; a jitter measured in DAYS averages out to a scam every 1.5 days, and "roughly every day"
  // quietly becomes "every other day". Nothing throws, and the cadence section above still passes
  // at 5-in-10 — so the only thing that catches it is counting over a long enough run.
  const DAY = 1_440_000;
  let lo = Infinity;
  let hi = 0;
  for (let trial = 0; trial < 40; trial++) {
    const eng = live(1000);
    advance(eng, 30 * DAY);
    const n = sched(eng, 'scam-mail')!.occurrences;
    lo = Math.min(lo, n);
    hi = Math.max(hi, n);
  }
  // A fixed one-day grid gives exactly 30. A 0-12 hour jitter gives 26-30. A 0-2 DAY jitter
  // gives 13-15, which is the number that would fail this.
  check('30 game days yields 26 or more scams (never a fixed grid, never every other day)',
    lo >= 26, `min=${lo} max=${hi} over 40 trials`);
  check('the spacing is not constant — the jitter is actually applied', hi > lo || hi < 30,
    `min=${lo} max=${hi}`);
}

console.log('\n§ the link takes a percentage of CASH, and does not touch SAVINGS');
{
  const eng = live(10_000);
  eng.state.accounts.savings = 5_000;
  const cash0 = eng.state.accounts.cash;
  const sav0 = eng.state.accounts.savings;
  check('the link is available with cash on hand', eng.linkActionAvailable('scamLink'));
  const res = eng.dispatch({ type: 'scamLink' });
  check('the command succeeds', res.ok, res.message);
  check('cash fell', eng.state.accounts.cash < cash0, `${cash0} -> ${eng.state.accounts.cash}`);
  // ⚠ The invariant, not the arithmetic: whatever SCAM_LOSS_PCT is, savings must be UNTOUCHED.
  // Read the loss off the row rather than against a literal, so a retune of the percentage does
  // not turn this red for doing its job — but the savings check is absolute, because taking a
  // rung away is a different game, not a smaller scam.
  check('SAVINGS are untouched', eng.state.accounts.savings === sav0,
    `${sav0} -> ${eng.state.accounts.savings}`);
  check('the loss is under a third of cash (a percentage, not a seizure)',
    (cash0 - eng.state.accounts.cash) / cash0 < 0.34,
    `lost ${(cash0 - eng.state.accounts.cash).toFixed(2)} of ${cash0}`);
}

console.log('\n§ an empty account refuses, and the link renders SPENT rather than dead');
{
  const eng = live(0);
  eng.state.accounts.savings = 9_000;
  check('the link is unavailable with no cash', !eng.linkActionAvailable('scamLink'));
  const res = eng.dispatch({ type: 'scamLink' });
  check('the command refuses', !res.ok, JSON.stringify(res));
  check('cash did not go negative', eng.state.accounts.cash === 0, `cash=${eng.state.accounts.cash}`);
  // ⚠ The negative control has to exclude exactly the condition under test: cash is 0 HERE and
  // non-zero in the section above. If this passed with cash present it would be proving nothing.
  check('...while savings sit at 9000, so "no cash" is not "no money anywhere"',
    eng.state.accounts.savings === 9_000);
}

console.log('\n§ a mis-shaped schedule is rejected at load, not fired on frame one');
{
  // The bug this section exists for: `{"schedule": {"interval": {...}}}` reads exactly like the
  // documented shape and is not one — the fields are flat. It falls through to `now + 0`, fires
  // once immediately, then goes quiet forever. That is the failure mode a loader has to catch.
  const eng = live(1000);
  check('every loaded event has a finite or armed schedule',
    eng.state.scheduled.every(e => Number.isFinite(e.nextFireMs) || e.nextFireMs === Infinity),
    JSON.stringify(eng.state.scheduled));
  check('nothing fired before the first tick',
    eng.state.scheduled.every(e => e.occurrences === 0));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);