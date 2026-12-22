/**
 * The ONE clock string, shared by every screen that shows the in-game time.
 *
 * There were two. The DOS bar formatted in-house as 24-hour (`13:00`); the warehouse HUD
 * used `toLocaleTimeString` and got the browser's locale — 12-hour with a meridiem on
 * this machine. Same instant, two conventions, and at the edges they read as different
 * hours: 00:07 on the desk is `12:07 AM` in the warehouse, and 13:00 is `1:00 PM`. A
 * player comparing the two screens had no way to tell a formatting difference from the
 * game lying.
 *
 * 12-hour with a meridiem, because the game is set in America and the warehouse clock is
 * diegetic — a 24-hour readout on a wall clock in an American office is the wrong end of
 * the fix. The DOS bar is chrome over that world, so it takes the world's convention
 * rather than inventing a second one.
 *
 * Both screens must read this. A formatter that lives in two components is a formatter
 * that will drift again the next time one of them is tidied.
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
 * This existed because the ledger had a SECOND formatter of its own (`shortDate`, in-house
 * 24-hour `12/21 09:40`). The bar a foot above it read `5:30 PM`, so one screen carried the
 * same day in two conventions — which is the drift this file was written to end, just one
 * formatter lower down. A historical timestamp is not the live clock, but the CONVENTION is
 * still a shared fact, and a ledger reading `17:30` under a bar reading `5:30 PM` is a
 * player wondering whether the game means two different times.
 *
 * ⚠ Width: 5 chars at 1:00–9:59, 6 at 10:00–12:59. Any 12-hour time with a meridiem is;
 * 24-hour was a flat 5, which is why the old column fit exactly. Callers must budget 6.
 */
export function clockTextShort(now: Date): string {
  const h24 = now.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(now.getMinutes()).padStart(2, '0')}${h24 < 12 ? 'a' : 'p'}`;
}