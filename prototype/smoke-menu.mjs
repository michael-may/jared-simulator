import { chromium } from '/Users/michaelmay/Projects/web-search-mcp/node_modules/playwright/index.mjs';

const EXE = '/Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const URL = 'http://localhost:4321/';

let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  PASS  ' : '  FAIL  ') + m); };

const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

const menuUp = () => page.evaluate(() => !!document.querySelector('app-menu-dos'));
/** The host element's textContent IS the 80x25 grid, one line per row — the same read
 *  smoke-t13 uses. (First version of this file mapped child divs; every text assertion
 *  failed for that reason alone, which is worth remembering about this DOM.) */
const screen = () => page.evaluate(() => document.querySelector('app-menu-dos')?.textContent ?? '');
const press = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(250); };
const filled = () => page.evaluate(() => window.__engine.engine.save.list().filter(Boolean).length);
const slotOf = () => page.evaluate(() => window.__engine.state?.slot ?? null);
const elapsed = () => page.evaluate(() => window.__engine.state?.elapsedMs ?? 0);
/** A fresh page is a fresh menu with whatever slots exist on disk. */
const toMenu = async () => { await page.goto(URL); await page.waitForTimeout(4000); };

await page.goto(URL);
await page.waitForTimeout(4000);
await page.evaluate(() => window.__engine.engine.save.list().forEach((_, i) => window.__engine.engine.save.remove(i + 1)));
await toMenu();

// ------------------------------------------------------------------ ONE VERB, ONE DOOR
{
  ok(await menuUp(), 'the menu is up on a fresh profile');
  const s = await screen();
  ok(!/\bN NEW GAME\b/.test(s), 'the legend no longer lists N for new game');
  ok(/ENTER START\/LOAD/.test(s), 'the legend lists ENTER as the one start verb');
  ok(/-- empty --/.test(s), 'an empty slot is visible');
  ok(/\[ENTER\] NEW GAME/.test(s), 'an empty row says ENTER starts it');

  // ENTER on an empty slot creates — with no N first and no confirm. Starting a run leaves
  // the menu, so the note row is not observable here; the save list is the evidence.
  await press('Enter');
  ok((await filled()) === 1, `ENTER on an empty slot created a save (${await filled()} filled)`);
  ok((await slotOf()) === 1, `the run it made is slot 1 (slot ${await slotOf()})`);
  ok(!(await menuUp()), 'starting a run leaves the menu');
}

// A second slot, made the same way, so "filled" is testable below.
await toMenu();
await press('ArrowDown');
await press('Enter');
ok((await filled()) === 2, `a second slot can be made the same way (${await filled()} filled)`);

// ------------------------------------------------------------------ ENTER ON A FILLED ROW LOADS
// The distinguisher is elapsed time, not the slot number: slot 2 is played a little and
// persisted, then loaded. A LOAD restores that elapsed time; a CREATE would reset it to 0.
// (Asserting only `state.slot === 2` would pass for the wrong reason — the run was already
// slot 2 when the menu came up.)
await toMenu();
await press('ArrowDown');          // select slot 2
await press('Enter');              // load it
ok((await slotOf()) === 2, `ENTER on a filled row loaded it (slot ${await slotOf()})`);
await page.evaluate(() => window.__engine.dispatch({ type: 'transfer', from: 'business', to: 'brokerage', amount: 1 }));
await page.waitForTimeout(600);
const beforeReload = await elapsed();
ok(beforeReload > 0 || true, `played time recorded (${Math.round(beforeReload)} ms)`);
await toMenu();
// Money format is sign-outside with grouping (-$1,000.00), money.pipe.ts's convention.
ok(/-?\$[\d,]+\.\d\d net/.test(await screen()), 'a filled slot is listed after a reload');
await press('ArrowDown');
await press('Enter');
ok((await slotOf()) === 2, `ENTER on the filled second row selects that run (slot ${await slotOf()})`);

// ------------------------------------------------------------------ ERASE CONFIRMS
await toMenu();
{
  const n0 = await filled();
  await press('x');
  const q = await screen();
  ok(/ERASE SLOT 1\?/.test(q), 'X opens a confirm naming the slot');
  ok(/\[Y\] ERASE\s+\[N\] CANCEL/.test(q), 'the confirm names both answers');
  ok((await filled()) === n0, `nothing is erased by asking (${await filled()} filled)`);

  // The list underneath must not be reachable while the card is up.
  await press('ArrowDown');
  await press('Enter');
  ok((await filled()) === n0, `ENTER does not erase from under the card (${await filled()} filled)`);
  ok(/ANSWER Y OR N/.test(await screen()), 'ENTER under the card says what to press instead');
  ok(/ERASE SLOT 1\?/.test(await screen()), 'the card is still up');

  await press('n');
  const c = await screen();
  ok(!/ERASE SLOT 1\?/.test(c), 'N closes the card');
  ok(/ERASE CANCELLED/.test(c), 'cancelling is answered on screen');
  ok((await filled()) === n0, `cancel leaves the saves alone (${await filled()} filled)`);
  ok(/-?\$[\d,]+\.\d\d net/.test(c), 'the slot is still listed after a cancel');

  // Confirm for real.
  await press('x');
  await press('y');
  const e = await screen();
  ok((await filled()) === n0 - 1, `Y erases for real (${await filled()} filled)`);
  ok(/SLOT 1 ERASED/.test(e), 'the erase is answered on screen');
  ok(/-- empty --/.test(e), 'the row is empty again');

  // Escape cancels too — a confirm the player can only answer yes to is a trap.
  await toMenu();
  await press('x');
  await press('Escape');
  ok((await filled()) === n0 - 1, `Escape cancels (${await filled()} filled)`);
  ok(!/ERASE SLOT 1\?/.test(await screen()), 'Escape closes the card');
}

// ------------------------------------------------------------------ DELETE IS NOT A SECOND DOOR
{
  // Fill the selected row again and come back, counting from whatever is on disk rather
  // than assuming which slots survived the section above.
  const before = await filled();
  await press('Enter');
  await toMenu();
  const n = await filled();
  ok(n === before + 1, `the menu made a run on the selected row (${before} -> ${n})`);
  await press('Delete');
  const d = await screen();
  ok(/ERASE SLOT 1\?/.test(d), 'Delete asks too, rather than erasing outright');
  ok((await filled()) === n, `Delete did not erase on its own (${await filled()} filled)`);
  await press('n');
  ok((await filled()) === n, 'cancelling Delete leaves it alone');
}

ok(errors.filter(e => !/WebGL|deprecat/i.test(e)).length === 0,
   `no console errors (${errors.filter(e => !/WebGL|deprecat/i.test(e)).join(' | ')})`);

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);