import { Component, effect, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { GameState } from '../engine/types';
import { EngineService } from './engine.service';
import { MenuComponent } from './menu/menu.component';
import { TradingComponent } from './trading/trading.component';
import { WarehouseComponent } from './warehouse/warehouse.component';
import { GameoverComponent } from './gameover/gameover.component';
import { CreditsComponent } from './credits/credits.component';
import { TradingDosComponent } from './dos/trading-dos.component';
import { MenuDosComponent } from './dos/menu-dos.component';
import { DebugComponent } from './debug/debug.component';

@Component({
  selector: 'app-root',
  imports: [MenuComponent, TradingComponent, WarehouseComponent, GameoverComponent, CreditsComponent, DebugComponent, TradingDosComponent, MenuDosComponent, DecimalPipe],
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

  /**
   * The baseline presentation (T13): the whole game runs on an MS-DOS terminal, and
   * the modern UI is the future smartphone unlock rather than the default. `?modern=1`
   * overrides for development, and the choice is remembered so a reload does not
   * silently move the player to a different machine.
   */
  protected readonly dosView = signal((() => {
    const q = new URLSearchParams(location.search);
    // Either URL flag forces a view explicitly, so a smoke test never depends on what
    // the default happens to be. Otherwise the stored choice decides.
    if (q.has('dos')) return true;
    if (q.has('modern')) return false;
    return typeof localStorage === 'undefined' || localStorage.getItem('dosView') !== '0';
  })());

  protected toggleDos(): void {
    this.dosView.update(v => {
      localStorage.setItem('dosView', v ? '0' : '1');
      return !v;
    });
  }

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