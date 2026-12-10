import { Component, effect, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { GameState } from '../engine/types';
import { EngineService } from './engine.service';
import { MenuComponent } from './menu/menu.component';
import { TradingComponent } from './trading/trading.component';
import { WarehouseComponent } from './warehouse/warehouse.component';
import { GameoverComponent } from './gameover/gameover.component';
import { CreditsComponent } from './credits/credits.component';
import { DebugComponent } from './debug/debug.component';

@Component({
  selector: 'app-root',
  imports: [MenuComponent, TradingComponent, WarehouseComponent, GameoverComponent, CreditsComponent, DebugComponent, DecimalPipe],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  /** v0 transition treatment (T02): brief fade covering trading↔warehouse swaps */
  protected readonly fading = signal(false);

  constructor(protected readonly engine: EngineService) {
    // dev hook for Playwright smoke tests / console debugging (prototype-only)
    (window as unknown as Record<string, unknown>)['__engine'] = this.engine;

    let prev = this.engine.state.phase;
    effect(() => {
      const phase = this.s().phase;
      const crossing =
        (phase === 'trading' && prev === 'warehouse') ||
        (phase === 'warehouse' && prev === 'trading');
      prev = phase;
      if (!crossing) return;
      this.fading.set(true);
      setTimeout(() => this.fading.set(false), 550);
    });
  }

  saveNow(): void {
    this.engine.saveNow();
  }

  toMenu(): void {
    this.engine.dispatch({ type: 'toMenu' });
  }

  leaveDesk(): void {
    this.engine.dispatch({ type: 'goToWarehouse' });
  }
}