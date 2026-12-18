import { Component, model, signal } from '@angular/core';
import { TitleMusic } from '../title-music';
import { CommonModule } from '@angular/common';
import { GameState } from '../../engine/types';
import { EngineService } from '../engine.service';
import { AudioVolume } from '../audio-volume';
import { TelemetryService, TrackedView } from '../telemetry.service';

const SPEEDS = [0.5, 1, 2, 5, 20];

@Component({
  selector: 'app-debug',
  imports: [CommonModule],
  templateUrl: './debug.component.html',
  styleUrl: './debug.component.scss',
})
export class DebugComponent {
  /** Two-way, and owned by `App`: the 🛠 button and the double-` shortcut are two
   *  entry points to one panel. If each held its own flag, opening one would leave the
   *  other showing a stale 🛠 that closes nothing. */
  readonly open = model(false);
  readonly speeds = SPEEDS;
  readonly views: TrackedView[] = ['email', 'finance', 'trade', 'positions'];

  // method, not computed: engine state is mutated in place
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  /** Last sound-check readout, shown under the button. */
  readonly soundCheck = signal<string | null>(null);

  constructor(
    protected readonly engine: EngineService,
    protected readonly telemetry: TelemetryService,
    protected readonly volume: AudioVolume,
    protected readonly tune: TitleMusic,
  ) {}

  /**
   * Plays a raw 440 Hz test tone straight to the output (bypassing the tune and
   * the volume slider) and reports what the audio side looks like: context
   * state, whether the audio clock is actually advancing, and whether the tune
   * pump is scheduling notes. One click separates "Safari won't play WebAudio
   * at all" from "the tune's scheduling is the problem".
   */
  runSoundCheck(): void {
    this.tune.testTones();
    const ac = this.tune.context;
    if (!ac) {
      this.soundCheck.set('no AudioContext available');
      return;
    }
    const t0 = ac.currentTime;
    window.setTimeout(() => {
      const dt = ac.currentTime - t0;
      const master = (window as unknown as { __titleMusicMaster?: GainNode }).__titleMusicMaster;
      this.soundCheck.set(
        `ctx: ${ac.state} @ ${ac.sampleRate} Hz\n` +
          `clock: ${dt > 0 ? 'advancing' : 'FROZEN'} (+${dt.toFixed(2)}s over 350ms)\n` +
          `notes scheduled: ${this.tune.notesScheduled}\n` +
          `master gain: ${master ? master.gain.value.toFixed(2) : 'n/a (tune not started)'}\n` +
          `tone 1: 440 Hz on the tune's context, now\n` +
          `tone 2: 880 Hz on a FRESH context, ~1 s later\n` +
          `→ did you hear ONE beep or TWO?`,
      );
    }, 350);
  }

  /** Wipes localStorage (saves, telemetry) and reloads — a forced from-scratch
   *  start for debugging. Destructive by design; it lives in the debug panel. */
  clearLocalData(): void {
    localStorage.clear();
    location.reload();
  }

  toggle(): void {
    this.open.update((v) => !v);
  }

  setTimeScale(v: number): void {
    this.engine.dispatch({ type: 'setTimeScale', value: v });
  }

  billNow(): void {
    this.engine.dispatch({ type: 'debugBillNow' });
  }


  unlockWarehouse(): void {
    this.engine.dispatch({ type: 'debugUnlockWarehouse' });
    this.open.set(false); // closing the menu after unlocking is the common flow
  }

  addFunds(account: 'brokerage' | 'business', amount: number): void {
    this.engine.dispatch({ type: 'debugAddFunds', account, amount });
  }

  setPauseOnBlur(on: boolean): void {
    this.engine.dispatch({ type: 'debugSetOption', option: 'pauseOnBlur', value: on });
  }

  stats(v: TrackedView) {
    return this.telemetry.statsFor(v);
  }

  fmtDwell(v: TrackedView): string {
    const sec = this.stats(v).seconds;
    return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  }

  resetTelemetry(): void {
    this.telemetry.reset();
  }
}
