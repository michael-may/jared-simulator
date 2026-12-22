/**
 * Build-time environment for the in-game calendar.
 *
 * JARED_START — the start date/time of the in-game calendar run.
 * Format: "YYYY-MM-DDTHH:mm" or "YYYY-MM-DD HH:mm" (parsed as local time).
 *
 * Resolution order:
 *   1. import.meta.env.JARED_START — Angular application builds; injected via
 *      esbuild define, e.g.:
 *        ng build --define '{"import.meta.env.JARED_START":"\"2026-07-03T12:00\""}'
 *   2. process.env.JARED_START — headless node/esbuild tests
 *   3. DEFAULT_START below
 */
import { isBusinessDay, REGULAR_OPEN_MIN, REGULAR_CLOSE_MIN } from './MarketCalendar';

// NOON, not the 09:30 open. The first day is the onboarding, and an onboarding that opens
// at the bell asks a new player to sit through a whole session — 6.5 in-game hours, about
// six and a half real minutes at INGAME_SPEED — before the close gives them anything to
// react to. Starting at noon still lands inside the regular session (09:30-16:00), so the
// first thing they meet is still a LIVE market, which is the guarantee that actually
// matters; it is simply half as long, and the close arrives while they are still learning.
export const DEFAULT_START = '2026-01-05T12:00'; // Monday, mid-session

function readRaw(): string {
  const meta = (import.meta as { env?: Record<string, string | undefined> }).env?.['JARED_START'];
  if (meta) return meta;
  // process may not exist in the browser bundle; declare locally to avoid @types/node
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  if (proc?.env) return proc.env['JARED_START'] ?? DEFAULT_START;
  return DEFAULT_START;
}

/** Parses the start string as a local-time Date; falls back to the default on garbage. */
export function parseStart(raw: string = readRaw()): Date {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/);
  if (!m) {
    console.warn(`[jared-sim] JARED_START "${raw}" unparseable — using default ${DEFAULT_START}`);
    return parseStart(DEFAULT_START);
  }
  const [, y, mo, d, hh, mm] = m;
  return new Date(+y, +mo - 1, +d, hh ? +hh : 0, mm ? +mm : 0);
}

/** Epoch (local) of the in-game calendar's t=0. Derived from the build env. */
export const BASE_GAME_EPOCH_MS = parseStart().getTime();

/**
 * Design guarantee (DESIGN.md §4.3.1): new games start on a non-holiday Monday INSIDE the
 * regular session, so the first thing a player meets is a live market. The default is noon
 * — see `DEFAULT_START` for why not the open. An override that doesn't satisfy this gets a
 * loud warning so a misconfigured build/test can't silently ship a weird first impression.
 * (Warnings only — never snap: tests may want odd starts.)
 */
{
  const d = parseStart();
  const mins = d.getHours() * 60 + d.getMinutes();
  if (
    d.getDay() !== 1 ||
    !isBusinessDay(d) ||
    mins < REGULAR_OPEN_MIN ||
    mins >= REGULAR_CLOSE_MIN
  ) {
    console.warn(
      `[jared-sim] start ${d.toString().slice(0, 21)} is not a non-holiday Monday inside the ` +
        `regular session — first impression will differ from the designed onboarding`,
    );
  }
}

/** Calendar speed: game-ms per real-ms (1 real second = 1 game minute; a game day ≈ 24 real minutes). */
export const INGAME_SPEED = 60;
/**
    The regular session opens at 09:30 (see `DEFAULT_START` above and the warning that
    guards it). Waking is expressed as a LEAD before that open rather than as a clock time,
    so moving the open moves the wake with it and the two cannot drift apart.

    The lead is a TUNING NUMBER, not a designed one — DESIGN §4.8 sleep mechanics are still
    TBD. It lives here, and both the engine that advances the clock and the prompt that
    advertises the wake time read this one definition: a cot that says "SLEEP UNTIL 07:30 AM"
    and then wakes you at some other hour is a lie the player has no way to check.
*/
export const MARKET_OPEN_MIN = 9 * 60 + 30;
export const WAKE_LEAD_MIN = 120; // 2 h before the open

/** The hour and minute the cot wakes you at, as minutes from midnight. */
export function wakeMinutes(): number {
  return MARKET_OPEN_MIN - WAKE_LEAD_MIN;
}

/**
    The wake time as the player reads it: `07:30 AM`. One copy, because three places need the
    same string — the cot's prompt, the sleep's toast, and the line played on waking.
*/
export function wakeLabel(): string {
  const m = wakeMinutes();
  const h24 = Math.floor(m / 60);
  const mins = m % 60;
  const h12 = ((h24 + 11) % 12) + 1;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(h12)}:${pad(mins)} ${h24 < 12 ? 'AM' : 'PM'}`;
}
