import { Component } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { EngineService } from '../engine.service';
import { MoneyPipe } from '../money.pipe';

@Component({
  selector: 'app-gameover',
  templateUrl: './gameover.component.html',
  styleUrl: './gameover.component.scss',
  imports: [DecimalPipe, MoneyPipe],
})
export class GameoverComponent {
  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s() {
    this.engine.version();
    return this.engine.state;
  }

  constructor(private engine: EngineService) {}

  retry(): void {
    this.engine.dispatch({ type: 'newGame', slot: this.s().slot || 1 });
  }

  toMenu(): void {
    this.engine.dispatch({ type: 'toMenu' });
  }
}
