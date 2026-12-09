/**
 * Single game clock. Drives everything time-based.
 * Pauses on focus loss (design decision) — no catch-up simulation.
 * dt is clamped so a stalled frame can't fast-forward the world.
 */
export class GameClock {
  paused = false;
  elapsedMs = 0;

  onTick: ((dtMs: number) => void) | null = null;
  onPauseChange: ((paused: boolean) => void) | null = null;

  private rafId = 0;
  private last = 0;
  private static readonly MAX_DT = 250;

  start(): void {
    this.last = performance.now();
    const loop = (t: number): void => {
      const dt = Math.min(t - this.last, GameClock.MAX_DT);
      this.last = t;
      if (!this.paused && this.onTick) this.onTick(dt);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.rafId);
  }

  pause(): void {
    if (!this.paused) {
      this.paused = true;
      this.onPauseChange?.(true);
    }
  }

  resume(): void {
    if (this.paused) {
      this.paused = false;
      this.last = performance.now();
      this.onPauseChange?.(false);
    }
  }
}