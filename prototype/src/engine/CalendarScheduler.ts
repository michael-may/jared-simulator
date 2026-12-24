import { BASE_GAME_EPOCH_MS, INGAME_SPEED } from './Env';
import { isBusinessDay } from './MarketCalendar';
import { CalendarEventDef, GameState } from './types';

// calendar event scheduler — DESIGN.md §4.3.2
// Supports three schedule modes per catalog entry:
//   interval: { afterMs?, everyMs? }           first fire after afterMs, then every everyMs
//   fixed:    { fixed: "YYYY-MM-DDTHH:mm" }   one-shot at an in-game calendar date/time
//   cron:     { cron: { dayOfMonth?, dayOfWeek?, time: "HH:MM" } }
//             recurs on days matching day-of-month and/or day-of-week (v1 grammar, §4.3.2)
// All times are absolute game-elapsed-ms on the single game clock (pausable, serializable).

/** per-event scheduler state, serialized inside GameState.scheduled */
export interface ScheduledEventState {
  id: string;
  /** number of consumed firings (compared against maxOccurrences) */
  occurrences: number;
  /** absolute elapsed-ms of the next fire (Infinity = stopped) */
  nextFireMs: number;
  /** absolute elapsed-ms of the most recent scheduled fire time (drift-free interval rescheduling) */
  lastFireMs?: number;
}

export interface SchedulerHost {
  /** apply an event's effects; return true if the firing was "consumed"
   *  (counts toward maxOccurrences). The handler may set entry.nextFireMs to a
   *  custom future time (or Infinity) to override default rescheduling. */
  fire(def: CalendarEventDef, entry: ScheduledEventState): boolean;
  toast(message: string): void;
  /** in-game Date for a given elapsed-ms (engine's calendar mapping) */
  inGameDate(elapsedMs: number): Date;
}

const CRON_SCAN_DAYS = 400;

export class CalendarScheduler {
  constructor(private host: SchedulerHost) {}

  /**
   * Bring `state.scheduled` in line with `defs`: entries for unknown/stale ids are
   * dropped, defs without an entry get one with a freshly computed first fire time.
   * Also remembers the catalog for fire-time handler lookups.
   */
  sync(defs: CalendarEventDef[], state: GameState): void {
    this.defs = defs;
    const byId = new Map(state.scheduled.map(e => [e.id, e]));
    const kept: ScheduledEventState[] = [];
    for (const def of defs) {
      const existing = byId.get(def.id);
      if (existing) {
        kept.push(existing);
      } else {
        kept.push({
          id: def.id,
          occurrences: 0,
          nextFireMs: this.firstFire(def, state.elapsedMs),
        });
      }
      byId.delete(def.id);
    }
    // entries whose def vanished from the catalog are dropped silently
    state.scheduled = kept;
  }

  /** advance the clock's schedule: fire anything due */
  update(state: GameState): void {
    const now = state.elapsedMs;
    for (const entry of state.scheduled) {
      if (!Number.isFinite(entry.nextFireMs)) continue;
      let guard = 0; // catch-up guard: a huge dt shouldn't loop forever
      while (entry.nextFireMs <= now && guard++ < 100) {
        const def = this.defById(state, entry.id);
        if (!def) {
          entry.nextFireMs = Infinity;
          break;
        }
        if (def.maxOccurrences != null && entry.occurrences >= def.maxOccurrences) {
          entry.nextFireMs = Infinity;
          this.host.toast(`"${def.id}" has reached its ${def.maxOccurrences}-occurrence limit.`);
          break;
        }
        const dueAt = entry.nextFireMs;
        const consumed = this.host.fire(def, entry);
        if (consumed) entry.occurrences++;
        entry.lastFireMs = dueAt;
        if (entry.nextFireMs <= now) {
          // handler didn't override — reschedule per mode
          entry.nextFireMs = this.nextAfter(def, entry, now);
          if (!Number.isFinite(entry.nextFireMs)) break;
        }
      }
    }
  }

  /** push an event's next fire out by deltaMs (player-initiated deferral) */
  defer(state: GameState, id: string, deltaMs: number): boolean {
    const entry = state.scheduled.find(e => e.id === id);
    if (!entry || !Number.isFinite(entry.nextFireMs)) return false;
    entry.nextFireMs += deltaMs;
    return true;
  }

  /**
   * Re-arm math for callers OUTSIDE the update loop: when would `def` next fire, given a
   * clock reading and optional bounds.
   *
   * It is public because two engine paths re-arm a schedule by hand and must not reimplement
   * the schedule math to do it:
   *   - the back-rent gate, which arms the rent at the moment the deficit clears and needs
   *     `notBeforeMs` so a month-long grind does not end with a bill two days later;
   *   - deferral and a missed payment, which have to move PAST the date being moved, which is
   *     what `exclusive` is for.
   *
   * ⚠ For a cron schedule the `now` argument is only a floor for the scan; the answer is a
   * calendar date, not "now plus an interval". That is the whole reason this exists: an
   * interval schedule can be answered with arithmetic, a calendar schedule cannot.
   */
  nextFire(
    def: CalendarEventDef,
    now: number,
    opts?: { notBeforeMs?: number; exclusive?: boolean },
  ): number {
    const sch = def.schedule;
    if (sch.fixed) return this.fixedFire(def, now);
    if (sch.cron) {
      const floor = opts?.notBeforeMs ?? now;
      return this.cronNext(def, floor, floor, opts?.exclusive ?? false);
    }
    return now + (sch.afterMs ?? sch.everyMs ?? 0);
  }

  /** force an event to fire on the next update (debug) */
  forceNow(state: GameState, id: string): boolean {
    const entry = state.scheduled.find(e => e.id === id);
    if (!entry) return false;
    entry.nextFireMs = state.elapsedMs;
    return true;
  }

  private defs: CalendarEventDef[] = [];

  private defById(_state: GameState, id: string): CalendarEventDef | undefined {
    return this.defs.find(d => d.id === id);
  }

  // ---- schedule math ----

  private firstFire(def: CalendarEventDef, now: number): number {
    const sch = def.schedule;
    if (sch.fixed) {
      return this.fixedFire(def, now);
    }
    if (sch.cron) {
      return this.cronNext(def, now, now);
    }
    // interval
    return now + (sch.afterMs ?? sch.everyMs ?? 0);
  }

  private nextAfter(def: CalendarEventDef, entry: ScheduledEventState, now: number): number {
    const sch = def.schedule;
    if (sch.fixed) return Infinity; // one-shot
    if (sch.cron) return this.cronNext(def, entry.lastFireMs ?? now, now, true);
    const every = sch.everyMs ?? 0;
    if (every <= 0) return Infinity;
    // drift-free: base on the scheduled time, not the actual firing time
    return (entry.lastFireMs ?? entry.nextFireMs) + every;
  }

  private fixedFire(def: CalendarEventDef, now: number): number {
    const t = new Date(def.schedule.fixed!).getTime();
    if (Number.isNaN(t)) {
      console.warn(`[jared-sim] events.json: unparseable fixed date for "${def.id}": ${def.schedule.fixed}`);
      return Infinity;
    }
    // game-ms = elapsedMs * INGAME_SPEED; invert to get elapsed-ms for the target wall time
    const elapsed = (t - BASE_GAME_EPOCH_MS) / INGAME_SPEED;
    // a fixed time already in the past fires once immediately
    return elapsed < now ? now : elapsed;
  }

  private cronNext(def: CalendarEventDef, fromElapsed: number, now: number, exclusive = false): number {
    const cron = def.schedule.cron!;
    const match = /[0-9]{1,2}:[0-9]{2}/.exec(cron.time ?? '');
    if (!match) {
      console.warn(`[jared-sim] events.json: bad cron time for "${def.id}": ${cron.time}`);
      return Infinity;
    }
    const [h, m] = match[0].split(':').map(Number);
    const from = this.host.inGameDate(fromElapsed);
    for (let i = 0; i < CRON_SCAN_DAYS; i++) {
      const day = new Date(from);
      day.setDate(day.getDate() + i);
      day.setHours(h, m, 0, 0);
      if (cron.dayOfMonth != null && day.getDate() !== cron.dayOfMonth) continue;
      if (cron.dayOfWeek != null && day.getDay() !== cron.dayOfWeek) continue;
      // ⚠ A ROLL, NOT A FILTER (T75). `businessDay` moves the anchored date forward to the next
      // day the market is open; it does NOT skip the match. Filtering here would mean an event
      // anchored on the 1st simply never fires in any month whose 1st is a weekend — the schedule
      // goes quiet and the player is fined for a month the game never assessed, which reads as a
      // bug and is one. Rolling keeps the anchor and answers "when is the first day anyone is at
      // the office", which is the question a filing deadline actually asks.
      //
      // The roll can cross into the next month only after ~30 consecutive non-business days, which
      // no holiday table produces, so a rolled date is always in the anchor's own month.
      if (cron.businessDay) {
        let guard = 0;
        while (!isBusinessDay(day) && guard++ < 10) day.setDate(day.getDate() + 1);
      }
      const elapsed = (day.getTime() - BASE_GAME_EPOCH_MS) / INGAME_SPEED;
      // exclusive rescheduling: strictly after the just-fired occurrence, so we
      // never re-match the same calendar moment we just fired at
      if (elapsed >= now && (!exclusive || elapsed > fromElapsed)) return elapsed;
    }
    return Infinity;
  }
}

