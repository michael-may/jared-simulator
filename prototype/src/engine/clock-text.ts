/**
 * The in-game clock, as words — the ONE implementation, owned by the engine layer.
 *
 * It lives here rather than in the Angular shell because the engine needs it too: the
 * "staged for auction — settles at …" toast names the settlement hour in prose, and an
 * engine that reaches up into `app/` for a date format is the dependency arrow pointing
 * the wrong way. The shell re-exports this file, so there is still exactly one rule.
 *
 * There used to be three formatters for one instant: the DOS bar built 24-hour in-house,
 * the warehouse HUD used `toLocaleTimeString` and got the browser's locale, and the finance
 * ledger stamped its rows with a fourth of its own. Same day, three conventions, and at the
 * edges they read as different hours — 00:07 on the desk is `12:07 AM` in the warehouse. A
 * player comparing two screens had no way to tell a formatting difference from the game
 * lying about what time it was.
 *
 * 12-hour with a meridiem, because the game is set in America and the warehouse clock is
 * diegetic — a 24-hour readout on a wall clock in an American office is the wrong end of
 * the fix. Chrome over that world takes the world's convention rather than inventing a
 * second one.
 */

/** `1:00 PM`. Minutes are always two digits; the hour is not padded, the way a clock
 *  face and a person saying the time both read it. */
export function clockText(now: Date): string {
  const h24 = now.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(now.getMinutes()).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
}

/**
 * `5:30p` — the same convention as `clockText`, compressed for a column that has no room
 * for it: the finance ledger stamps every row, and its date column was 11 wide.
 *
 * ⚠ Width: 5 chars at 1:00–9:59, 6 at 10:00–12:59. Any 12-hour time with a meridiem is;
 * 24-hour was a flat 5, which is why the old column fit exactly. Callers must budget 6.
 */
export function clockTextShort(now: Date): string {
  const h24 = now.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(now.getMinutes()).padStart(2, '0')}${h24 < 12 ? 'a' : 'p'}`;
}

/**
 * `8:00 PM` — an hour of the day on the hour, for PROSE that names a schedule ("settles at
 * 8:00 PM") rather than a clock face showing now. Takes the hour as a number because the
 * schedule is a constant (`END_OF_DAY_HOUR`), not a moment; formatting it here rather than
 * in the sentence keeps the meridiem rule in one place, which is the whole point of this
 * file. The old toast hardcoded `18:00`, which was both the wrong hour and the wrong
 * convention.
 */
export function hourLabel(h: number): string {
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${h < 12 ? 'AM' : 'PM'}`;
}