import { Component } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { GameState } from '../engine/types';
import { EngineService } from './engine.service';
import { MenuComponent } from './menu/menu.component';
import { TradingComponent } from './trading/trading.component';
import { WarehouseComponent } from './warehouse/warehouse.component';
import { GameoverComponent } from './gameover/gameover.component';
import { DebugComponent } from './debug/debug.component';

@Component({
  selector: 'app-root',
  imports: [MenuComponent, TradingComponent, WarehouseComponent, GameoverComponent, DebugComponent, DecimalPipe],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  constructor(protected readonly engine: EngineService) {
    // dev hook for Playwright smoke tests / console debugging (prototype-only)
    (window as unknown as Record<string, unknown>)['__engine'] = this.engine;
  }

  saveNow(): void {
    this.engine.saveNow();
  }

  toMenu(): void {
    this.engine.dispatch({ type: 'toMenu' });
  }
}