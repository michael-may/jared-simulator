import { AfterViewInit, Component, OnDestroy, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Input } from '@angular/core';
import { EngineService } from '../engine.service';
import { GameState, Gun, Package } from '../../engine/types';
import { BROKER_GOAL } from '../../engine/GameEngine';
import { WarehouseRenderer, NearbyTarget } from '../../render/WarehouseRenderer';

@Component({
  selector: 'app-warehouse',
  templateUrl: './warehouse.component.html',
  styleUrl: './warehouse.component.scss',
  imports: [DecimalPipe],
})
export class WarehouseComponent implements AfterViewInit, OnDestroy {
  /** DOS terminal mode (T13): the HUD is re-skinned to match the machine, but the
   *  3D view itself stays real-time — only the overlay is text-mode. */
  @Input() dos = false;

  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  readonly brokerGoal = BROKER_GOAL;

  readonly locked = signal(false);
  readonly nearby = signal<NearbyTarget | null>(null);
  readonly room = signal('');
  readonly carrying = signal<Gun | null>(null);
  readonly carryingPkg = signal<Package | null>(null);

  /** photo steadiness minigame (T03) — dot position in % of frame */
  protected readonly photo = signal<{ x: number; y: number } | null>(null);
  private photoRaf = 0;
  private photoStart = 0;
  private lastScrub = 0;

  private renderer!: WarehouseRenderer;
  private unsub: () => void;

  constructor(protected readonly engine: EngineService) {
    this.unsub = this.engine.engine.bus.on((e) => {
      if (e.type === 'state') this.onState();
    });
  }

  ngAfterViewInit(): void {
    const canvas = document.getElementById('warehouse-canvas') as HTMLCanvasElement;
    this.renderer = new WarehouseRenderer(canvas);
    this.renderer.init();
    this.renderer.sync(this.engine.state);
    this.renderer.onLockChange = (locked) => {
      this.locked.set(locked);
      if (locked) this.onState();
    };
    this.renderer.onRoomChange = (room) => this.room.set(room);
    this.room.set(this.renderer.room);
    this.renderer.start();
    window.addEventListener('keydown', this.onKey);
    this.onState();
    // dev hook for Playwright smoke tests (prototype-only)
    (window as unknown as Record<string, unknown>)['__warehouse'] = this.renderer;
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.photoRaf);
    window.removeEventListener('keydown', this.onKey);
    this.unsub();
    this.renderer?.dispose();
  }

  protected gameClock(): string {
    const d = this.engine.engine.inGameNow();
    return (
      d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
      ' · ' +
      d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    );
  }

  // public: bound from the template (the click-to-play overlay sits above the canvas)
  onCanvasClick = (): void => {
    if (!this.locked()) this.renderer.requestLock();
  };

  returnToTrading(): void {
    this.run(() => this.engine.dispatch({ type: 'returnToTrading' }));
  }

  protected goalPct(): number {
    return Math.min(100, (this.s().brokerEarned / BROKER_GOAL) * 100);
  }

  /** dirtiness meter (T05): uncashed packing trash; infestation coupling is backlog */
  protected dirtPct(): number {
    return Math.min(100, (this.s().trash.length / 12) * 100);
  }

  private onState = (): void => {
    this.renderer.sync(this.engine.state);
    const t = this.photo() ? null : this.renderer.nearby(this.engine.state);
    this.nearby.set(t);
    this.carrying.set(this.engine.state.guns.find((g) => g.carried) ?? null);
    this.carryingPkg.set(this.engine.state.packages.find((p) => p.carried) ?? null);
  };

  private run(fn: () => { ok: boolean; message?: string }): void {
    const res = fn();
    if (!res.ok && res.message)
      this.engine.engine.bus.emit({ type: 'toast', message: res.message });
    this.onState();
  }

  private interact(): void {
    if (this.photo()) return; // minigame owns E while open
    const target = this.renderer.nearby(this.engine.state);
    if (!target) return;
    switch (target.kind) {
      // gun/package pickups are the E toggle's job (onKey), not interact's
      case 'computer':
        // 3D→2D transition (T02): broker-goal gate lives in the engine command
        this.run(() => this.engine.dispatch({ type: 'returnToTrading' }));
        break;
      case 'bench':
        this.scrub(target.id);
        break;
      case 'photo':
        this.openPhoto(target.id);
        break;
      case 'stage':
        this.run(() => this.engine.dispatch({ type: 'stageGun', id: target.id }));
        break;
      case 'unstage':
        this.run(() => this.engine.dispatch({ type: 'unstageGun', id: target.id }));
        break;
      case 'openpkg':
      case 'package':
        // F opens a crate in place (or the carried one); the engine uses the
        // crate's own coords when it isn't carried
        this.run(() =>
          this.engine.dispatch({
            type: 'openPackage',
            id: target.id,
            x: this.renderer.pos.x,
            z: this.renderer.pos.z,
          }),
        );
        break;
      case 'trash':
        this.run(() => this.engine.dispatch({ type: 'collectTrash', id: target.id }));
        break;
      case 'outside':
        // "Outside Place" — beat the game (T06 / DESIGN §4.6)
        this.run(() => this.engine.dispatch({ type: 'exitOutside' }));
        break;
      case 'cot':
        // sleep stub (T07) — mechanics TBD, this is a feel probe
        this.run(() => this.engine.dispatch({ type: 'sleepAtCot' }));
        break;
      default:
        this.run(() => this.engine.dispatch({ type: 'collectHolster', id: target.id }));
    }
  }

  /** one scrub tick at the bench; hold-E repeats are throttled in onKey */
  private scrub(id: string): void {
    this.lastScrub = performance.now();
    this.run(() => this.engine.dispatch({ type: 'cleanGun', id }));
  }

  // ---- photo steadiness minigame ----

  private openPhoto(id: string): void {
    this.photoStart = performance.now();
    this.nearby.set(null);
    const tick = (): void => {
      const t = (performance.now() - this.photoStart) / 1000;
      // layered sines = hand tremor; frame is 100x100 %
      const x = 50 + 26 * Math.sin(t * 3.1) + 8 * Math.sin(t * 7.3 + 1.2);
      const y = 50 + 20 * Math.sin(t * 2.3 + 0.7) + 7 * Math.sin(t * 8.1);
      this.photo.set({ x, y });
      this.photoRaf = requestAnimationFrame(tick);
    };
    this.photoRaf = requestAnimationFrame(tick);
  }

  private capturePhoto(): void {
    const p = this.photo();
    const target = this.renderer.nearby(this.engine.state);
    if (!p || !target) return;
    cancelAnimationFrame(this.photoRaf);
    this.photo.set(null);
    // quality: closeness to frame center (target ring is ~30% radius)
    const d = Math.hypot(p.x - 50, p.y - 50);
    const quality = Math.min(1, Math.max(0.15, 1 - d / 32));
    this.run(() => this.engine.dispatch({ type: 'photographGun', id: target.id, quality }));
  }

  // UX decision (DESIGN §4.2): E = pick up / put down (one toggle button),
  // F = interact (stations + targets). Key letters are prototype tuning.
  protected promptKey(kind: string): 'E' | 'F' {
    return kind === 'gun' || kind === 'package' ? 'E' : 'F';
  }

  private onKey = (e: KeyboardEvent): void => {
    if (!this.locked()) return;
    if (this.photo()) {
      if (e.code === 'KeyF' || e.code === 'Space') this.capturePhoto();
      return;
    }
    // E — pick up / put down toggle; drops land in front of the player,
    // never inside the physics capsule
    if (e.code === 'KeyE' && !e.repeat) {
      const [dx, dz] = this.renderer.dropSpot();
      if (this.carrying()) {
        this.run(() => this.engine.dispatch({ type: 'dropGun', x: dx, z: dz }));
      } else if (this.carryingPkg()) {
        this.run(() => this.engine.dispatch({ type: 'dropPackage', x: dx, z: dz }));
      } else {
        const t = this.nearby();
        if (t?.kind === 'gun')
          this.run(() => this.engine.dispatch({ type: 'pickupGun', id: t.id }));
        else if (t?.kind === 'package')
          this.run(() => this.engine.dispatch({ type: 'pickupPackage', id: t.id }));
      }
      return;
    }
    // F — interact (stations, targets, door, cot…)
    if (e.code === 'KeyF') {
      const t = this.nearby();
      if (t?.kind === 'bench' && performance.now() - this.lastScrub > 250) {
        this.scrub(t.id); // hold-F scrubbing (throttled)
      } else if (!e.repeat) {
        this.interact();
      }
    }
  };
}
