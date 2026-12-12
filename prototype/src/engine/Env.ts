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
import { isBusinessDay } from './MarketCalendar';

export const DEFAULT_START = '2026-01-05T09:30'; // Monday, regular trading open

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
 * Design guarantee (DESIGN.md §4.3.1): new games start at the regular trading
 * open (9:30) on a non-holiday Monday, so the first thing a player meets is a
 * live market. The default satisfies this; an override that doesn't gets a loud
 * warning so a misconfigured build/test can't silently ship a weird first
 * impression. (Warnings only — never snap: tests may want odd starts.)
 */
{
  const d = parseStart();
  const mins = d.getHours() * 60 + d.getMinutes();
  if (d.getDay() !== 1 || !isBusinessDay(d) || mins !== 9 * 60 + 30) {
    console.warn(
      `[jared-sim] start ${d.toString().slice(0, 21)} is not a non-holiday Monday 9:30 open — ` +
        `first impression will differ from the designed onboarding`,
    );
  }
}

/** Calendar speed: game-ms per real-ms (1 real second = 1 game minute; a game day ≈ 24 real minutes). */
export const INGAME_SPEED = 60;