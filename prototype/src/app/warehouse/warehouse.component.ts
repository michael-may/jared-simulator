import {
  AfterViewInit,
  Component,
  OnDestroy,
  computed,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { EngineService } from '../engine.service';
import { GameState } from '../../engine/types';
import { BROKER_GOAL } from '../../engine/GameEngine';
import { warehouseOpen } from '../../engine/MarketCalendar';
import { WarehouseRenderer, NearbyTarget } from '../../render/WarehouseRenderer';

@Component({
  selector: 'app-warehouse',
  templateUrl: './warehouse.component.html',
  styleUrl: './warehouse.component.scss',
  imports: [DecimalPipe],
})
export class WarehouseComponent implements AfterViewInit, OnDestroy {
  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  readonly locked = signal(false);
  readonly nearby = signal<NearbyTarget | null>(null);
  readonly room = signal('');
  readonly goal = BROKER_GOAL;

  private renderer!: WarehouseRenderer;
  private unsub: () => void;

  constructor(private engine: EngineService) {
    this.unsub = this.engine.engine.bus.on(e => {
      if (e.type === 'state') this.onState();
    });
  }

  ngAfterViewInit(): void {
    const canvas = document.getElementById('warehouse-canvas') as HTMLCanvasElement;
    this.renderer = new WarehouseRenderer(canvas);
    this.renderer.init();
    this.renderer.onLockChange = locked => {
      this.locked.set(locked);
      if (locked) this.onState();
    };
    this.renderer.onRoomChange = room => this.room.set(room);
    this.room.set(this.renderer.room);
    this.renderer.start();
    this.onState();
    // dev hook for Playwright smoke tests (prototype-only)
    (window as unknown as Record<string, unknown>)['__warehouse'] = this.renderer;

    window.addEventListener('keydown', this.onKey);
    canvas.addEventListener('click', this.onCanvasClick);
  }

  ngOnDestroy(): void {
    window.removeEventListener('keydown', this.onKey);
    const canvas = document.getElementById('warehouse-canvas');
    canvas?.removeEventListener('click', this.onCanvasClick);
    this.unsub();
    this.renderer?.dispose();
  }

  returnToTrading(): void {
    this.run(() => this.engine.dispatch({ type: 'returnToTrading' }));
  }

  /** in-game date/time + whether the warehouse doors are open */
  gameClock(): string {
    this.engine.version();
    const d = this.engine.engine.inGameNow();
    const date = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const open = warehouseOpen(d) ? 'OPEN' : 'CLOSED';
    return `${date} ${time} · Warehouse ${open}`;
  }

  // ---- internals ----

  // public: bound from the template (the click-to-play overlay sits above the canvas)
  onCanvasClick = (): void => {
    if (!this.locked()) this.renderer.requestLock();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyE' && this.locked()) this.interact();
  };

  private interact(): void {
    const target = this.renderer.nearby(this.engine.state);
    if (!target) return;
    if (target.kind === 'gun') {
      this.run(() => this.engine.dispatch({ type: 'pickupGun', id: target.id }));
    } else {
      this.run(() => this.engine.dispatch({ type: 'collectHolster', id: target.id }));
    }
  }

  private run(fn: () => { ok: boolean; message?: string }): void {
    const result = fn();
    if (!result.ok && result.message) {
      this.engine.engine.bus.emit({ type: 'toast', message: result.message });
    }
    this.onState();
  }

  private onState(): void {
    this.renderer?.sync(this.engine.state);
    this.nearby.set(this.locked() ? this.renderer?.nearby(this.engine.state) ?? null : null);
  }
}