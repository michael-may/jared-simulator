import { Component } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { EngineService } from '../engine.service';
import { MoneyPipe } from '../money.pipe';

/**
 * "Outside Place" credits (T06 / DESIGN §4.6): walking out the front door
 * rolls credits and frames quitting the rat race as *winning*.
 */
@Component({
  selector: 'app-credits',
  templateUrl: './credits.component.html',
  styleUrl: './credits.component.scss',
  imports: [DecimalPipe, MoneyPipe],
})
export class CreditsComponent {
  // method, not computed: engine state is mutated in place
  protected s() {
    this.engine.version();
    return this.engine.state;
  }

  constructor(private engine: EngineService) {}

  /** in-game hours worked (INGAME_SPEED = 60 → 1 real min = 1 game hour) */
  protected gameHours(): number {
    return (this.s().elapsedMs / 60000) | 0;
  }

  protected gunsSold(): number {
    return this.s().guns.filter((g) => g.pickedUp).length;
  }

  toMenu(): void {
    this.engine.dispatch({ type: 'toMenu' });
  }
}
