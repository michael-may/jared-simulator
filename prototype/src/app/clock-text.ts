/**
 * The shell's view of the in-game clock. One implementation, one re-export.
 *
 * The rules live in `engine/clock-text.ts` and are worth restating here, because this file
 * is where the components look: 12-hour with a meridiem, because the game is set in America
 * and the warehouse clock is diegetic. There were once three formatters for one instant (the
 * DOS bar's in-house 24-hour, the HUD's `toLocaleTimeString`, the ledger's own stamp) and at
 * the edges they read as different hours — a player could not tell a formatting difference
 * from the game lying about what time it was.
 *
 * It moved down to the engine because the engine needs it too — the auction toast names the
 * settlement hour in prose — and an engine reaching up into `app/` for a date format points
 * the dependency arrow the wrong way. Do not add a formatter here; add it there.
 */
export { clockText, clockTextShort, hourLabel } from '../engine/clock-text';