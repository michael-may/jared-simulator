/**
 * US market/business calendar — computed, not hardcoded.
 *
 * Pure functions over an in-game Date. Sessions follow NYSE-ish conventions:
 *   - regular:   9:30–16:00 (full trading)
 *   - after-hours: 4:00–9:30 and 16:00–20:00 (limited twice over — the ladder may block it
 *     outright, `GameEngine.afterHours`; past that the order cap sizes it, buys only)
 *   - closed:    nights, weekends, federal holidays
 * Warehouse work is NEVER time-gated; the business calendar gates only logistics — the
 * shipment lands at DELIVERY_HOUR (08:00) and the auction closes at SETTLEMENT_HOUR (20:00),
 * both on business days. warehouseOpen() (8:00–18:00) is DEAD: exported, called by nothing,
 * and its close no longer describes the day — settlement now runs two hours past it.
 *
 * Holidays are derived from the US federal rulebook (fixed dates + nth-weekday
 * rules, Saturday→Friday / Sunday→Monday observance), so any start year works.
 * The run's start date/time comes from the build env (see Env.ts).
 */

export type Session = 'regular' | 'after-hours' | 'closed';

export const REGULAR_OPEN_MIN = 9 * 60 + 30; // 9:30
export const REGULAR_CLOSE_MIN = 16 * 60; // 16:00
export const AFTER_HOURS_OPEN_MIN = 4 * 60; // 4:00
export const AFTER_HOURS_CLOSE_MIN = 20 * 60; // 20:00
export const WAREHOUSE_OPEN_HOUR = 8;
export const WAREHOUSE_CLOSE_HOUR = 18;

/**
 * The two logistics hours. SEPARATE numbers, and deliberately not one shared knob: they are
 * different events that happen to sit on one day, and collapsing them would erase the shape
 * of the loop.
 *
 * 08:00 IN — the shipment lands at the dock in the morning, so the day opens with work to do
 * and the whole of it available to sort, clean, photograph and stage.
 *
 * 20:00 OUT — the auction closes in the evening. This moved from 18:00 (settled 2026-12-22):
 * the batch now has twelve hours from the truck to the gavel instead of ten, and the close
 * lands exactly where the after-hours window ends (16:00–20:00 closes at 20:00). That is the
 * hour the delirium ramp is meant to climb — the day's work settles, and THEN the corruption
 * starts rising, so the night after the close is the pressure and the morning is the release.
 *
 * ⚠ They are coupled through the day's shape, not through a number: a gun staged today sells
 * at tonight's 20:00, and a crate that misses it waits for tomorrow's. Move one and the
 * holding window changes; move both and the loop becomes something else entirely.
 */
export const DELIVERY_HOUR = 8;
export const SETTLEMENT_HOUR = 20;

export function isoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

// ---- federal holiday rules ----

/** nth (1-based) weekday of a month; weekday: 0=Sun..6=Sat */
function nthWeekday(year: number, month: number, weekday: number, n: number): Date {
  const first = new Date(year, month, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return new Date(year, month, 1 + offset + (n - 1) * 7);
}

function lastWeekday(year: number, month: number, weekday: number): Date {
  const last = new Date(year, month + 1, 0);
  const offset = (last.getDay() - weekday + 7) % 7;
  return new Date(year, month, last.getDate() - offset);
}

/** federal observance: Saturday → preceding Friday, Sunday → following Monday */
function observed(d: Date): Date {
  if (d.getDay() === 6) return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  if (d.getDay() === 0) return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return d;
}

const holidayCache = new Map<number, Set<string>>();

function holidaysFor(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const set = new Set<string>([
    isoDate(observed(new Date(year, 0, 1))), // New Year's Day
    isoDate(observed(nthWeekday(year, 0, 1, 3))), // MLK Jr. Day — 3rd Mon Jan
    isoDate(observed(nthWeekday(year, 1, 1, 3))), // Presidents' Day — 3rd Mon Feb
    isoDate(observed(lastWeekday(year, 4, 1))), // Memorial Day — last Mon May
    isoDate(observed(new Date(year, 5, 19))), // Juneteenth
    isoDate(observed(new Date(year, 6, 4))), // Independence Day
    isoDate(observed(nthWeekday(year, 8, 1, 1))), // Labor Day — 1st Mon Sep
    isoDate(observed(nthWeekday(year, 9, 1, 2))), // Columbus Day — 2nd Mon Oct
    isoDate(observed(new Date(year, 10, 11))), // Veterans Day
    isoDate(observed(nthWeekday(year, 10, 4, 4))), // Thanksgiving — 4th Thu Nov
    isoDate(observed(new Date(year, 11, 25))), // Christmas
  ]);
  holidayCache.set(year, set);
  return set;
}

export function isWeekend(d: Date): boolean {
  const day = d.getDay();
  return day === 0 || day === 6;
}

export function isHoliday(d: Date): boolean {
  return holidaysFor(d.getFullYear()).has(isoDate(d));
}

export function isBusinessDay(d: Date): boolean {
  return !isWeekend(d) && !isHoliday(d);
}

/**
 * Is this the market's LAST trading day of the week? True on a business day whose next day is
 * not one — Friday on a normal week, Thursday when Friday is a holiday.
 *
 * It exists so a weekly cadence (the MOD dividend) means "once per week" rather than "on
 * Friday", because a hard Friday gate silently skips the whole week when Friday is a federal
 * holiday and the player never learns why the money did not arrive. Deriving the week's last
 * day from the same `isBusinessDay` the rest of the calendar uses means a holiday moves the
 * payment the way it moves everything else, instead of deleting it.
 *
 * ⚠ The date is read, not the weekday: `getDay() === 5` would be the bug this function is here
 * to prevent.
 */
export function isLastTradingDayOfWeek(d: Date): boolean {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return isBusinessDay(d) && !isBusinessDay(next);
}

export function marketSession(d: Date): Session {
  if (!isBusinessDay(d)) return 'closed';
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins >= REGULAR_OPEN_MIN && mins < REGULAR_CLOSE_MIN) return 'regular';
  if (
    (mins >= AFTER_HOURS_OPEN_MIN && mins < REGULAR_OPEN_MIN) ||
    (mins >= REGULAR_CLOSE_MIN && mins < AFTER_HOURS_CLOSE_MIN)
  ) {
    return 'after-hours';
  }
  return 'closed';
}

export function warehouseOpen(d: Date): boolean {
  // Informational dock-schedule window only. Warehouse *actions* carry no time
  // gate at all; deliveries and settlement keep their business-day gates in tick().
  return (
    d.getHours() >= WAREHOUSE_OPEN_HOUR &&
    d.getHours() < WAREHOUSE_CLOSE_HOUR
  );
}