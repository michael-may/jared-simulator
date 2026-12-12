import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { GameState } from '../../engine/types';
import { EngineService } from '../engine.service';
import { TelemetryService, TrackedView } from '../telemetry.service';

const SPEEDS = [0.5, 1, 2, 5, 20];

@Component({
  selector: 'app-debug',
  imports: [CommonModule],
  templateUrl: './debug.component.html',
  styleUrl: './debug.component.scss',
})
export class DebugComponent {
  readonly open = signal(false);
  readonly speeds = SPEEDS;
  readonly views: TrackedView[] = ['email', 'finance', 'trade', 'positions'];

  // method, not computed: engine state is mutated in place
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  constructor(
    protected readonly engine: EngineService,
    protected readonly telemetry: TelemetryService,
  ) {}

  toggle(): void {
    this.open.update(v => !v);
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