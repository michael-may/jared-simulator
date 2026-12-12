import { Injectable, signal } from '@angular/core';

/**
 * UI telemetry — prototype playtest instrumentation (DESIGN.md §7 2e):
 * does the player actually use the Positions/Finance/Email tabs, or live in
 * the chart? Angular-layer only; never touches engine state.
 */
export type TrackedView = 'trade' | 'positions' | 'finance' | 'email';

export interface ViewStats {
  opens: number;
  /** seconds the view was the active tab while the game was running */
  seconds: number;
}

@Injectable({ providedIn: 'root' })
export class TelemetryService {
  private stats = new Map<TrackedView, ViewStats>([
    ['trade', { opens: 0, seconds: 0 }],
    ['positions', { opens: 0, seconds: 0 }],
    ['finance', { opens: 0, seconds: 0 }],
    ['email', { opens: 0, seconds: 0 }],
  ]);
  readonly version = signal(0);

  recordOpen(view: TrackedView): void {
    const s = this.stats.get(view);
    if (s) s.opens++;
    this.version.update((v) => v + 1);
  }

  /** accumulate dwell time on the currently active view (called ~1×/sec by the UI) */
  tickDwell(view: TrackedView): void {
    const s = this.stats.get(view);
    if (s) s.seconds++;
    this.version.update((v) => v + 1);
  }

  statsFor(view: TrackedView): ViewStats {
    this.version();
    return this.stats.get(view) ?? { opens: 0, seconds: 0 };
  }

  reset(): void {
    for (const s of this.stats.values()) {
      s.opens = 0;
      s.seconds = 0;
    }
    this.version.update((v) => v + 1);
  }
}
