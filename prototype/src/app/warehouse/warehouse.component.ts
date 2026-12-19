import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Input } from '@angular/core';
import { EngineService } from '../engine.service';
import { AudioVolume } from '../audio-volume';
import { SharedAudio } from '../shared-audio';
import { MoneyPipe } from '../money.pipe';
import { GameState, Gun, Package } from '../../engine/types';
import { BROKER_GOAL } from '../../engine/GameEngine';
import { levelFor } from '../../engine/ladder';
import { WarehouseRenderer, NearbyTarget } from '../../render/WarehouseRenderer';
import { C, Term } from '../dos/term';
import { DosMouse } from '../dos/dos-mouse';

@Component({
  selector: 'app-warehouse',
  templateUrl: './warehouse.component.html',
  styleUrl: './warehouse.component.scss',
  imports: [DecimalPipe, MoneyPipe],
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

  /** Panels share the desk's character metrics but are positioned by CSS, not by grid
   *  coordinates, so each pins to the edge it belongs to on any window shape. */
  protected readonly keyLegend =
    ' WASD MOVE   SHIFT SPRINT   C CROUCH   E GRAB   F USE   MOUSE LOOK   ` PERF ';

  @ViewChild('hudStatus') private hudStatus?: ElementRef<HTMLElement>;
  @ViewChild('hudCarry') private hudCarry?: ElementRef<HTMLElement>;
  @ViewChild('hudPrompt') private hudPrompt?: ElementRef<HTMLElement>;
  @ViewChild('hudShift') private hudShift?: ElementRef<HTMLElement>;
  @ViewChild('hudDone') private hudDone?: ElementRef<HTMLElement>;
  private mouse!: DosMouse;

  readonly locked = signal(false);
  /**
   * The gate card over the live 3D view: the warehouse onboarding, once, and a plain
   * [PAUSED] card after that. Drawn with `term.ts` rather than dressed in CSS because the
   * desk's own modals are character buffers, and a CSS approximation of a `═` border with a
   * title cut into it is the one place this would stop reading as the same machine.
   *
   * A signal of HTML, not a painted <pre>: the overlay is inside an `@if (!locked())`, so a
   * ViewChild would be re-created every time the lock dropped and the imperative paint would
   * have to race change detection to find the new node. A bound string has no such moment.
   */
  readonly gateCard = signal('');
  readonly nearby = signal<NearbyTarget | null>(null);
  readonly room = signal('');
  /** Compass bearing, refreshed with the room — see WarehouseRenderer.heading. */
  readonly heading = signal({ deg: 0, card: 'N' });
  readonly carrying = signal<Gun | null>(null);
  readonly carryingPkg = signal<Package | null>(null);

  /** photo steadiness minigame (T03) — dot position in % of frame */
  protected readonly photo = signal<{ x: number; y: number } | null>(null);
  private photoRaf = 0;
  private photoStart = 0;
  private lastScrub = 0;

  private renderer!: WarehouseRenderer;
  private unsub: () => void;

  constructor(
    protected readonly engine: EngineService,
    private readonly host: ElementRef<HTMLElement>,
    private readonly volume: AudioVolume,
    private readonly shared: SharedAudio,
  ) {
    this.unsub = this.engine.engine.bus.on((e) => {
      if (e.type === 'state') this.onState();
    });
  }

  ngAfterViewInit(): void {
    const canvas = document.getElementById('warehouse-canvas') as HTMLCanvasElement;
    this.renderer = new WarehouseRenderer(canvas);
    // The debug-panel volume fan-out reaches the door's drone/stabs through here,
    // and the door sounds hang off the app's ONE shared AudioContext.
    this.renderer.audioVolume = this.volume;
    this.renderer.audioContextProvider = this.shared;
    this.renderer.init();
    this.renderer.sync(this.engine.state);
    this.renderer.onLockChange = (locked) => {
      this.locked.set(locked);
      this.drawGate();
      if (locked) this.onState();
    };
    // Redraw, don't just set the signal: the DOM HUD reads room() through an Angular
    // binding, but the DOS HUD is imperative innerHTML that only refreshes when
    // onState() runs. Without this the terminal's room line lagged a state tick behind
    // the door you just walked through.
    this.renderer.onRoomChange = (room) => {
      this.room.set(room);
      this.drawDosHud();
    };
    // The renderer owns the player's position, so it is the renderer that knows when the
    // thing in front of you stops being in front of you. Refreshing `nearby` here — rather
    // than recomputing it inside onKey — keeps one answer for the prompt and for the key
    // that acts on it; computing it two ways is how they drift apart.
    this.renderer.onNearbyChange = (t) => {
      this.nearby.set(t);
      this.drawDosHud();
    };
    // The ladder lives in the engine, so the renderer asks it rather than reading the
    // thresholds itself — one copy of "savings >= threshold", the same reason the engine
    // exposes `nextSlot` instead of making every client do the arithmetic.
    this.renderer.roomLockProvider = (room) => this.engine.engine.roomLock(room);
    this.room.set(this.renderer.room);
    this.renderer.start();
    window.addEventListener('keydown', this.onKey);
    this.mouse = new DosMouse(this.host.nativeElement);
    this.drawGate();
    this.onState();
    // dev hook for Playwright smoke tests (prototype-only)
    (window as unknown as Record<string, unknown>)['__warehouse'] = this.renderer;
    // Same idea for the HUD: `locked` and `nearby` are public signals, so a smoke test
    // can drive the prompt/crosshair paths without a real pointer-lock gesture (which
    // headless Chromium will not grant).
    (window as unknown as Record<string, unknown>)['__warehouseHud'] = this;
  }

  ngOnDestroy(): void {
    this.mouse?.destroy();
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
    if (this.locked()) return;
    // Latched on the click, not on the paint: the card is the whole first-time briefing, and
    // a click that fails to grab the lock should not have spent it.
    if (!this.s().flags[WAREHOUSE_INTRO]) {
      this.engine.dispatch({ type: 'markSeen', flag: WAREHOUSE_INTRO });
    }
    this.drawGate();
    this.renderer.requestLock();
  };

  /** First time in the warehouse: what the job is. After that: nothing but [PAUSED]. */
  private drawGate(): void {
    this.gateCard.set(this.s().flags[WAREHOUSE_INTRO] ? gatePaused() : gateWelcome());
  }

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
    this.heading.set(this.renderer.heading);
    const t = this.photo() ? null : this.renderer.nearby(this.engine.state);
    this.nearby.set(t);
    this.carrying.set(this.engine.state.guns.find((g) => g.carried) ?? null);
    this.carryingPkg.set(this.engine.state.packages.find((p) => p.carried) ?? null);
    this.drawDosHud();
  };

  /**
   * DOS HUD: a transparent character grid drawn over the live 3D view.
   *
   * The overlay is a `Term` buffer rather than restyled DOM because the whole point of
   * the presentation is the grid — box-drawing frames, inverse-video labels and block
   * meters are things character cells do natively and CSS approximates badly. Cells stay
   * TRANSPARENT (the container is `pointer-events: none`; only `data-hit` spans take
   * clicks) so the warehouse is still visible and still takes pointer lock.
   *
   * Values come from the same signals the DOM HUD reads, so there is one source of truth
   * and two renderers, not two sources of truth.
   */
  /**
   * What a doorway's prompt says. A locked one names the rung instead of promising OPEN:
   * the ladder has to be legible from the door (T14), and this prompt is the only place the
   * refusal can be explained before it happens rather than after a dead keypress.
   */
  private doorVerb(id: string, money: (v: number) => string): string {
    const lock = this.renderer.doorLock(id);
    if (lock) return `LOCKED — LEVEL ${levelFor(lock.threshold)} · $${money(lock.missing)} TO GO`;
    return this.renderer.doorOpen(id) ? 'CLOSE' : 'OPEN';
  }

  private drawDosHud(): void {
    if (!this.dos) return;
    const st = this.engine.state;
    this.mouse.beginFrame();

    // Sign outside the dollar so a savings deficit reads as owed money, not a typo.
    const money = (v: number): string =>
      `${v < 0 ? '-' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const label = { fg: C.dgrey };
    const val = { fg: C.lgreen };

    // Panels get an OPAQUE black field. The overlay as a whole is transparent so the room
    // stays visible, but text drawn straight over a sunlit warehouse wall is unreadable —
    // a real text-mode program would fill exactly this much.
    const panel = (t: Term, w: number, h: number, title: string): void => {
      t.fill(0, 0, w, h, ' ', { fg: C.lgreen, bg: C.black });
      t.box(0, 0, w, h, { fg: C.green }, title);
    };

    // ---- STATUS, top left. Amber clock matches the desk's status bar. ----
    // 44 columns, not 34: the room name and the compass bearing share a line and
    // at 34 the bearing overwrote the tail of "MAIN WORK ROOM".
    const bw = 44;
    const a = new Term(bw, 8);
    panel(a, bw, 8, ' STATUS ');
    const rows: [string, string][] = [
      ['BUSINESS', money(st.accounts.business)],
      ['BROKERAGE', money(st.accounts.brokerage)],
      ['SAVINGS', money(st.accounts.savings)],
    ];
    rows.forEach(([k, v], i) => {
      a.str(2, i + 1, k, label);
      a.strRight(2, i + 1, v, bw - 4, val);
    });
    a.hline(1, 4, bw - 2, '─', { fg: C.dgrey });
    a.str(2, 5, this.gameClock(), { fg: C.yellow });
    // Heading, on the same line as the room. The map is a grid and the plan view
    // is north-up, but indoors there is no longer a label to say which way you
    // came from, so "the office is north-east" needs something to be true against.
    const hdg = this.renderer.heading;
    const hdgTxt = `${String(hdg.deg).padStart(3, '0')}° ${hdg.card}`;
    // Room first, bearing right-aligned in what's left — strFit and strRight over
    // the same span is what made the two fight before.
    a.strFit(2, 6, this.room().toUpperCase(), bw - 12, { fg: C.lcyan });
    a.strRight(2, 6, hdgTxt, bw - 4, { fg: C.dgrey });
    this.paint(this.hudStatus, a);

    // ---- Carrying, under the status box. One line, truncated rather than wrapped. ----
    // It gets its own buffer at the width it needs: confined to the status box it cut off
    // the fouling and photo readouts, which are the numbers the player acts on.
    const cw = 52;
    const carry = { fg: C.lcyan, bg: C.black };
    const gun = this.carrying();
    const pkg = this.carryingPkg();
    if (gun) {
      let line = `CARRYING ${gun.name.toUpperCase()}  FOUL ${Math.round(gun.rust * 100)}%`;
      if (gun.photo !== null) line += `  PHOTO ${Math.round(gun.photo * 100)}%`;
      const t = new Term(cw, 1);
      t.strFit(0, 0, line, cw, carry);
      this.paint(this.hudCarry, t);
    } else if (pkg) {
      const t = new Term(cw, 1);
      t.strFit(0, 0, `CARRYING CRATE (${pkg.count} GUNS)`, cw, carry);
      this.paint(this.hudCarry, t);
    } else {
      this.paint(this.hudCarry, null);
    }

    // ---- Meters, bottom left. Block characters: a text grid has no gradients. ----
    const mw = 30;
    const s = new Term(mw, 5);
    panel(s, mw, 5, ' SHIFT ');
    const goalFrac = Math.min(1, st.brokerEarned / BROKER_GOAL);
    s.str(2, 1, 'GOAL', label);
    s.meter(8, 1, mw - 16, goalFrac, {
      fg: st.brokerEarned >= BROKER_GOAL ? C.lgreen : C.yellow,
    });
    s.strRight(2, 1, `${Math.round(goalFrac * 100)}%`, mw - 4, val);
    // Dirt is a limit, not a score: bright only when it starts costing something.
    const dirt = st.trash.length;
    const dirtFrac = this.dirtPct() / 100;
    s.str(2, 2, 'DIRT', label);
    s.meter(8, 2, mw - 16, dirtFrac, { fg: dirt > 0 ? C.lred : C.dgrey });
    s.strRight(2, 2, String(dirt), mw - 4, dirt > 0 ? { fg: C.lred } : val);
    s.strFit(2, 3, 'F scrub · F shoot', mw - 4, { fg: C.dgrey });
    this.paint(this.hudShift, s);

    // ---- Prompt, above the bottom cluster. Inverse video: it is the live thing. ----
    const target = this.nearby();
    if (target && this.locked()) {
      // E acts on what you are HOLDING, not on what you are looking at (T16). Standing
      // next to a gun with another one in hand, the old chain read `PICK UP <the gun in
      // reach>` while E dropped the gun you were carrying — two different objects, one
      // screen, and the prompt is a promise about the next keypress. So while anything is
      // in hand, an E-target's prompt names the drop instead.
      const held = this.carrying() ?? this.carryingPkg();
      const eTarget = target.kind === 'gun' || target.kind === 'package';
      const verb =
        target.kind === 'gun'
          ? 'PICK UP'
          : target.kind === 'package'
            ? 'PICK UP'
            : target.kind === 'openpkg'
              ? 'OPEN'
              : target.kind === 'bench'
                ? 'SCRUB'
                : target.kind === 'photo'
                  ? 'PHOTOGRAPH'
                  : target.kind === 'computer'
                    ? 'USE'
                    : target.kind === 'stage'
                      ? 'STAGE'
                      : target.kind === 'unstage'
                        ? 'RETRIEVE'
                        : target.kind === 'trash'
                          ? 'CLEAN UP'
                          : target.kind === 'cot'
                            ? 'SLEEP AT'
                            : target.kind === 'door'
                              ? this.doorVerb(target.id, money)
                              : 'COLLECT';
      const line =
        held && eTarget
          ? ` [E] DROP ${(this.carrying()?.name ?? 'the crate').toUpperCase()} `
          : target.kind === 'stage' && this.dropConsigns()
            ? ` [E]/[F] STAGE ${target.label.toUpperCase()} `
            : ` [${this.promptKey(target.kind)}] ${verb} ${target.label.toUpperCase()} `;
      const p = new Term(line.length, 1);
      p.str(0, 0, line, { fg: C.black, bg: C.yellow });
      this.paint(this.hudPrompt, p);
    } else {
      this.paint(this.hudPrompt, null);
    }

    // ---- Goal met: the way back to the desk, clickable. ----
    if (st.brokerEarned >= BROKER_GOAL) {
      const d = new Term(24, 4);
      panel(d, 24, 4, ' DONE ');
      d.strCenter(1, 1, 'RETURN TO TRADING', 22, { fg: C.black, bg: C.lgreen });
      this.mouse.on('return', () => this.returnToTrading());
      d.hit(1, 1, 22, 1, 'return');
      this.paint(this.hudDone, d);
    } else {
      this.paint(this.hudDone, null);
    }
  }

  /** Swap a panel's contents in. A null term empties it, which also drops its hit
   *  regions — a control that isn't drawn isn't clickable. */
  private paint(ref: ElementRef<HTMLElement> | undefined, t: Term | null): void {
    const el = ref?.nativeElement;
    if (!el) return;
    el.innerHTML = t ? t.toHTML() : '';
  }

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
      case 'door': {
        // Doors are renderer-local: no rule reads them, so this is not an engine command.
        // If door state ever gates something, it moves behind dispatch().
        const lock = this.renderer.doorLock(target.id);
        if (lock) {
          // A blocked keypress still answers. The prompt already shows the rung; the toast
          // is what makes pressing it feel like the door heard you.
          const room = target.label.toUpperCase();
          this.engine.engine.bus.emit({
            type: 'toast',
            message: `${room} IS LOCKED — LEVEL ${levelFor(lock.threshold)} · $${lock.missing.toLocaleString(
              'en-US',
              { minimumFractionDigits: 2, maximumFractionDigits: 2 },
            )} MORE IN SAVINGS.`,
          });
          break;
        }
        this.renderer.toggleDoor();
        break;
      }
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

  /** True when E (put down) consigns right now: a gun in hand and the sale floor
   *  underfoot — nearby()'s `stage` kind is exactly that, and it is identity-based,
   *  so the prompt stays true between repaints. A facing-based rule (drop spot on
   *  the patch) would go stale: the HUD repaints on state/nearby changes, and
   *  turning around fires neither, so the prompt would promise E what E no longer
   *  does (ARCHITECTURE §4.3's staleness rule). In the sale floor, put-down IS
   *  consigning; everywhere else E stays put-down. */
  protected dropConsigns(): boolean {
    return !!this.carrying() && this.nearby()?.kind === 'stage';
  }

  private onKey = (e: KeyboardEvent): void => {
    // While the lock is dropped the gate owns the keyboard, and its prompt promises ENTER —
    // so ENTER has to answer it (T24: never advertise a key the engine will refuse).
    // Same path as the click, which is what keeps the two from drifting apart.
    if (!this.locked()) {
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) this.onCanvasClick();
      return;
    }
    if (this.photo()) {
      if (e.code === 'KeyF' || e.code === 'Space') this.capturePhoto();
      return;
    }
    // E — pick up / put down toggle; drops land in front of the player,
    // never inside the physics capsule
    if (e.code === 'KeyE' && !e.repeat) {
      const [dx, dz] = this.renderer.dropSpot();
      const held = this.carrying();
      if (held && this.dropConsigns()) {
        // Putting a gun down in the sale floor consigns it (clarity pass): a gun
        // lying on the sale floor that silently never sold was a trap. F-stage
        // stays the explicit key; the prompt shows both while the rule is live.
        this.run(() => this.engine.dispatch({ type: 'stageGun', id: held.id }));
      } else if (held) {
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

/** The one-shot onboarding flag. An engine flag, not component state: it has to survive a
 *  reload, and "have I briefed this player yet" is a fact about the run. */
const WAREHOUSE_INTRO = 'warehouseIntro';

/**
 * Card metrics shared by both gate cards. The desk's modals are 46–62 columns; the
 * warehouse overlay is not on an 80-column grid, so these are chosen for the copy and
 * the panel shrink-wraps whatever it draws.
 */
const GATE_INK = { fg: C.black, bg: C.grey };
const GATE_EDGE = { fg: C.black, bg: C.white };
const GATE_PROMPT = { fg: C.black, bg: C.yellow };

/**
 * The first-time briefing: the job, as a numbered list.
 *
 * Steps 2 and 3 are **redacted, not omitted**. The player has not unlocked the clean room or
 * the photo station, and T24 forbids advertising a key the engine would refuse — but a
 * briefing that quietly left two steps out would be a lie about the job, one the player
 * discovers later as "there was more?". Black bars say *there is more here and you have not
 * earned it yet*, which is the same promise the locked desk slots make. When those rooms do
 * open, this is the copy to rewrite: the bars stand in for real instructions.
 */
function gateWelcome(): string {
  const W = 58;
  // CP437 full block — the same code page as the box-drawing set the borders use.
  const REDACT = '█';
  const body: readonly { text: string; st?: { fg: number; bg: number } }[] = [
    { text: '' },
    { text: "There's a big pile of guns in the back. Sort it out." },
    { text: 'More are showing up all the time.' },
    { text: '' },
    { text: "Here's what you've got to do:" },
    { text: '' },
    { text: '  1.  OPEN THE CRATE' },
    { text: `  2.  ${REDACT.repeat(24)}`, st: { fg: C.black, bg: C.grey } },
    { text: `  3.  ${REDACT.repeat(15)}`, st: { fg: C.black, bg: C.grey } },
    { text: '  4.  STAGE IT ON THE OUTGOING FLOOR' },
    { text: '' },
    { text: 'Everything staged sells at the close of business.' },
    { text: '' },
  ];
  // title + body + prompt + bottom border
  const H = body.length + 3;
  const t = new Term(W, H);
  t.fill(0, 0, W, H, ' ', GATE_INK);
  t.box(0, 0, W, H, GATE_EDGE, ' WELCOME TO THE WAREHOUSE ');
  body.forEach((line, i) => t.strFit(2, i + 1, line.text, W - 4, line.st ?? GATE_INK));
  // No key list. The HUD's own bottom bar carries the keys, and the grid sits above this
  // overlay — a second copy here would be the one that goes stale.
  t.strFit(2, H - 2, 'CLICK  START', W - 4, GATE_PROMPT);
  return t.toHTML();
}

/** Every later appearance: the lock dropped, so the machine stopped. Nothing to teach. */
function gatePaused(): string {
  const W = 34;
  const H = 6;
  const t = new Term(W, H);
  t.fill(0, 0, W, H, ' ', GATE_INK);
  t.box(0, 0, W, H, GATE_EDGE, ' SYSTEM ');
  t.strCenter(2, 2, '[ PAUSED ]', W - 4, GATE_INK);
  // ENTER, though the click is still the other way in: the desk's cards name one key and
  // take the click silently, and this one is reached by fumbling for a key, not by reading.
  t.strFit(2, H - 2, 'ENTER  RESUME', W - 4, GATE_PROMPT);
  return t.toHTML();
}
