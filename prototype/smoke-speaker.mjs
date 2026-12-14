// PC-speaker smoke: mail arrival makes a noise, silent mail does not.
// Run from prototype/: npx ng serve --port 4321, then: node smoke-speaker.mjs
//
// What this can and cannot prove. A headless browser has no speakers, so this
// spies on `createOscillator`/`start` and counts what the app *scheduled*. That
// verifies the wiring — engine event -> app layer -> Web Audio — and that the
// gate on `delivery` is real. It does NOT prove the chime is audible or pleasant;
// that is an ear test, and the frequencies are in src/app/pc-speaker.ts.

// Nor can it prove the chime is ever heard a third time, because there is nothing
// left to announce. A player reported "the chime was working, now I can't hear it";
// the wiring was fine — Larry's letter and Uncle Ray's offer are the only two mail
// in the game with `normal` delivery, both in the first minute of a run, and every
// mail after that is `silent` (it toasts instead, per DESIGN.md §4.8b). So the
// sound is an onboarding sound, and judging it needs more mail worth announcing
// (T15's flavour mail), not a louder beep. Nothing here asserts that, because a
// count of non-silent mail can't be read from state — `delivery` is on the event,
// not on `EmailItem` — and ticking days to find out would be a brittle way to say
// what a paragraph in DESIGN.md says better.
import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE =
  '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' && !/PCFSoftShadowMap|GPU stall|cot glb/.test(t)) errs.push(t);
});

const report = { steps: [] };
const step = (name, pass, detail = '') => {
  report.steps.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};
const ev = (fn, arg) => page.evaluate(fn, arg);

// Must be installed before app code runs, or the first chime is already gone.
await page.addInitScript(() => {
  window.__osc = [];
  const orig = window.AudioContext?.prototype?.createOscillator;
  if (!orig) {
    window.__noAudio = true;
    return;
  }
  window.AudioContext.prototype.createOscillator = function (...a) {
    const o = orig.apply(this, a);
    const start = o.start.bind(o);
    o.start = (t) => {
      window.__osc.push(o.frequency.value);
      return start(t);
    };
    return o;
  };
});

await page.goto('http://localhost:4321/');
await sleep(2500);
step('Web Audio is available', !(await ev(() => window.__noAudio ?? false)));

// The menu keypress doubles as the gesture that wakes the AudioContext; a chime
// fired with no gesture anywhere would be dropped by the browser. ENTER, not N: the
// menu collapsed its two start keys into one verb (T17), and a suite that presses a
// dead key here fails seven steps later for a reason nobody reads.
await page.keyboard.press('Enter');
await sleep(600);

// The intro letters are wall-clock delayed (2 s), so the chime is not instant: the inbox
// starts empty and the letter arrives a couple of seconds later.
await sleep(200);
let beeps = await ev(() => window.__osc);
step('no chime before the letter lands', beeps.length === 0, `${beeps.length} notes`);
await sleep(2400);
beeps = await ev(() => window.__osc);
step('new game beeps when the landlord letter arrives', beeps.length === 3, `${beeps.length} notes`);
step('beeps are square-wave beeper notes', beeps.join(',') === '1318,1760,2637', beeps.join(','));

// The second hinge is CLOSING the letter, not reading it, and Ray's reply lands 2 s
// after that. Reading alone must not chime.
await ev(() => window.__engine.dispatch({ type: 'readEmail', id: 1 }));
await sleep(600);
beeps = await ev(() => window.__osc);
step('reading alone does not chime', beeps.length === 3, `${beeps.length} notes`);
await ev(() => window.__engine.dispatch({ type: 'closeEmail', id: 1 }));
await sleep(2600);
beeps = await ev(() => window.__osc);
step('closing mail chimes when the reply arrives', beeps.length === 6, `${beeps.length} notes`);

// The bill email is `silent` delivery. It is also held at Infinity while the
// player is in debt, and `debugBillNow` refuses until the desk is live — so the
// debt has to be cleared through the real path and an asset listed first, or
// nothing fires and this section passes for the wrong reason. A first attempt at
// this suite did exactly that and "proved" the gate for free.
const setup = await ev(() => {
  const d = (c) => window.__engine.dispatch(c);
  return {
    seed: d({ type: 'claimSeed' }),
    funds: d({ type: 'debugAddFunds', account: 'business', amount: 10000 }),
    // `from`, not `to` — cashOut credits savings and takes the debit from `from`. The
    // old `to: 'savings'` left `from` undefined, so nothing was debited and 10,200 was
    // minted; it also asked for more than the accounts held, which only "worked" for
    // the same reason. 10,000 out of the business account clears the $2,000 debt.
    cashOut: d({ type: 'cashOut', from: 'business', amount: 10000 }),
    // No buySlot: the desk's first slot comes with the back-rent ladder, so it is
    // already there by the time this runs.
    listed: d({ type: 'listAsset', symbol: 'MEME' }),
  };
});
step('onboarding setup succeeded', Object.values(setup).every((r) => r.ok), JSON.stringify(setup));

const armed = await ev(() => {
  const e = window.__engine.engine;
  return {
    deskLive: e.deskLive,
    billArmed: Number.isFinite(
      window.__engine.state.scheduled.find((x) => x.id === 'monthly-bill')?.nextFireMs ?? NaN,
    ),
  };
});
step('desk is live and the bill is armed', armed.deskLive && armed.billArmed, JSON.stringify(armed));

const before = (await ev(() => window.__osc)).length;
const bill = await ev(() => window.__engine.dispatch({ type: 'debugBillNow' }));
await sleep(900);
const after = (await ev(() => window.__osc)).length;
step('the bill email actually fired', bill.ok && (await ev(() => window.__engine.state.emails.length)) === 3);
step('silent mail makes no sound', before === after, `${before} -> ${after}`);

// The suspension hole. A chime that arrives before the AudioContext is running
// used to be dropped outright, which is indistinguishable from the sound being
// broken. Suspend the live context on purpose and announce anyway.
const rec = await ev(() => {
  const sp = window.__speaker;
  if (!sp) return { missing: true };
  const before = { ...sp.stats };
  return sp.ctx.suspend().then(() => new Promise((r) => setTimeout(() => r({ before }), 150)));
});
step('the speaker exposes its stats', !rec.missing, JSON.stringify(rec));
if (!rec.missing) {
  await ev(() => window.__speaker.chime());
  await sleep(1200);
  const after = await ev(() => ({ ...window.__speaker.stats }));
  step(
    'a chime into a suspended context is recovered, not dropped',
    after.played === rec.before.played + 1 && after.refusedSuspended === rec.before.refusedSuspended + 1,
    JSON.stringify({ before: rec.before, after }),
  );
  // Not `played + refusedSuspended + noAudio`: `refusedSuspended` is a path taken,
  // not an outcome, and a chime that walks it is still recovered into `played`.
  // The invariant that matters is that nothing vanishes unaccounted for.
  step(
    'every announcement either played or is counted lost',
    after.attempted === after.played + after.noAudio,
    JSON.stringify(after),
  );
}

step('no console errors', errs.length === 0, errs.join(' | '));

const failed = report.steps.filter((s) => !s.pass);
console.log(`\n${report.steps.length - failed.length}/${report.steps.length} passed`);
await browser.close();
process.exit(failed.length ? 1 : 0);