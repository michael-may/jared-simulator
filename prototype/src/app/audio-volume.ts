import { Injectable, signal } from '@angular/core';

/**
 * One debug volume slider (debug panel), fanned out to every WebAudio system in
 * the app: the title tune, the PC-speaker mail chime, and the warehouse door's
 * drone/stabs. Each system keeps its own AudioContext, so there is no single
 * hardware bus to hang a gain on — this is the fan-out point.
 *
 * Session-only by design: this is a diagnostic ("is it too quiet, or is nothing
 * reaching my ears?"), not a player setting.
 */
@Injectable({ providedIn: 'root' })
export class AudioVolume {
  readonly value = signal(1);
  private readonly listeners = new Set<(v: number) => void>();

  set(v: number): void {
    this.value.set(v);
    for (const fn of this.listeners) fn(v);
  }

  /**
   * Register an apply-fn; returns an unsubscribe. Called immediately with the
   * current value, so a system that joins late (the warehouse renderer mounts
   * after the title screen) starts in sync with the slider.
   */
  subscribe(fn: (v: number) => void): () => void {
    this.listeners.add(fn);
    fn(this.value());
    return () => this.listeners.delete(fn);
  }
}