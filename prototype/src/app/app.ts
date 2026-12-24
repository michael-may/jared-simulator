import { Component, HostListener, computed, effect, signal } from '@angular/core';
import { GameState } from '../engine/types';
import { EngineService } from './engine.service';
import { pauseCard } from './dos/system-card';
import { WarehouseComponent } from './warehouse/warehouse.component';
import { GameoverComponent } from './gameover/gameover.component';
import { CreditsComponent } from './credits/credits.component';
import { TradingDosComponent } from './dos/trading-dos.component';
import { MenuDosComponent } from './dos/menu-dos.component';
import { StartupComponent } from './dos/startup.component';
import { DebugComponent } from './debug/debug.component';
import { DeskMusic } from './desk-music';
import { CrtAudio } from './crt-audio';

/** Length of the scanline overlay. Keep in sync with `crt-line` in app.scss. */
const CRT_FLASH_MS = 620;

@Component({
  selector: 'app-root',
  imports: [
    WarehouseComponent,
    GameoverComponent,
    CreditsComponent,
    DebugComponent,
    TradingDosComponent,
    MenuDosComponent,
    StartupComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  /**
   * DOS-view-only screen transition, for the ARRIVING screen: `on` expands the terminal in
   * when clocking back into the desk. The departing screen is not handled here — by the
   * time a phase effect runs the desk is already unmounted, so the power-off collapse is
   * played by TradingDosComponent before it dispatches. The modern view keeps the plain
   * fade; it has no monitor to switch off.
   */
  protected readonly crtAnim = signal<'on' | null>(null);

  /** Bright scanline overlay while the desk switches off (see TradingDosComponent.crtOff). */
  protected readonly crtFlash = signal(false);

  /** The DOS boot sequence plays once per page load, in place of the menu (view-level,
   *  not an engine phase — a reload replays it; see startup.component.ts). */
  protected readonly booted = signal(false);

  /**
   * Phases that already paint their own "the machine stopped" card, so the shell's overlay
   * stands down for them. The warehouse draws one (`gatePaused`) when the pointer lock drops,
   * and blur drops the lock too — so an unconditioned shell overlay would stack a second box
   * on top of the first, every time the player tabs out of the warehouse.
   *
   * An EXCLUSION list rather than an inclusion list on purpose: a view built later gets the
   * overlay for free and has to opt out deliberately, where the reverse silently leaves a new
   * screen with no indication at all — which is the bug this exists to fix.
   */
  private static readonly PAUSES_ITSELF = new Set<string>(['warehouse']);

  /**
   * Show the shell's SYSTEM PAUSED box.
   *
   * Blur pauses the clock in EVERY phase, so the signal alone is not enough: pausing the title
   * screen or the credits is not something that happened to the player, and a box flashing over
   * them reads as a bug. The trading desk had no pause affordance whatsoever — it simply froze,
   * which is indistinguishable from a hang.
   *
   * `version()` is read here for the same reason `s()` reads it: `state` is a plain getter over
   * an object the engine mutates in place, so a `computed()` that only touched `state` would
   * never re-run (ARCHITECTURE.md §4.5).
   */
  /**
   * The pause card, drawn by `term.ts` rather than dressed in CSS — the same `pauseCard` the
   * warehouse's pointer-lock gate calls, so a focus loss and a lock loss are the same window.
   *
   * CLICK, not a key: the window is not focused, so a keypress cannot reach it. Naming a key the
   * machine will not take is the same defect as advertising a dead prompt.
   */
  protected readonly pauseCardHtml = pauseCard('CLICK THIS WINDOW TO RESUME');

  protected readonly pausedOverlay = computed(() => {
    this.engine.version();
    const phase = this.engine.state.phase;
    return (
      this.engine.paused() && !App.PAUSES_ITSELF.has(phase)
    );
  });

  /** Debug panel, owned here so the top bar button and the keyboard shortcut drive
   *  the same instance. Lost when the DOS view became the default — the top bar, which
   *  hosted it, is hidden in DOS mode — so it needs a route that does not depend on
   *  chrome that is not on screen. */
  protected readonly debugOpen = signal(false);
  private lastBackquote = 0;

  /** Double-` opens the debug panel. Double, not single: ` is already the warehouse's
   *  perf-overlay key, and a single press there must stay that. */
  @HostListener('window:keydown', ['$event'])
  onGlobalKey(e: KeyboardEvent): void {
    if (e.code !== 'Backquote' || e.repeat) return;
    // The warehouse used to be excluded here, on the grounds that single-` is its perf-
    // overlay key. That made the panel unreachable in exactly the view it is most needed
    // in. Excluding it was also the wrong fix for the conflict: a DOUBLE press toggles the
    // perf overlay twice, so it ends up back where it started, and the panel opens. Single
    // press is untouched and still means perf overlay.
    const now = performance.now();
    if (now - this.lastBackquote < 450) {
      this.debugOpen.update((v) => !v);
      this.lastBackquote = 0; // consume the pair, so a third press starts fresh
    } else {
      this.lastBackquote = now;
    }
  }

  /**
   * Opening the debug panel gives the mouse back.
   *
   * The warehouse holds pointer lock for looking around, and a locked pointer cannot click
   * anything — the panel would be visible and useless, which is the one place it is most needed.
   *
   * Reclaiming needs no code here. Releasing the lock drops the warehouse's existing
   * `.click-to-play` gate, which is already the thing that takes the lock back on the next click
   * anywhere off the panel; the panel sits above it at z-index 60, so a click ON the panel still
   * reaches the panel. Writing a second reclaim path would have two things deciding when the
   * mouse comes back, and the gate is the one that already knows about modals.
   *
   * The release itself lives in the constructor's effect below, not here: "the panel is open"
   * is expressed ONCE, as a signal, and a release wired to this handler would miss any other
   * route that sets it.
   */

  constructor(
    protected readonly engine: EngineService,
    private readonly music: DeskMusic,
    private readonly crt: CrtAudio,
  ) {
    // dev hook for Playwright smoke tests / console debugging (prototype-only)
    (window as unknown as Record<string, unknown>)['__engine'] = this.engine;

    // T60 — the desk's bed. ONE caller for both views, driven by state rather than by either
    // screen: the music being on in the DOS view and off in the modern one (or off after a
    // reload) would be the same bug as the toast channel that the DOS view used to drop.
    // `deskTrades > 0` is the engine's record of the first trade, so the bed cannot start
    // before the player has committed money.
    effect(() => {
      const st = this.s();
      this.music.sync(st.deskTrades > 0, st.phase === 'trading', st.multiplier?.level ?? 1);
    });

    // WebKit (Safari, and every iOS browser) blooms sub-pixel CRT blur into a heavy
    // phosphor glow; Blink/Gecko render it as near-nothing. Flag the document so
    // dos-crt.scss keeps WebKit on the original subtle blur while the others get more.
    if (typeof navigator !== 'undefined' && navigator.vendor === 'Apple Computer, Inc.') {
      document.documentElement.classList.add('crt-webkit');
    }

    // Opening the debug panel releases the mouse (see onGlobalKey for why). An effect rather
    // than a call in the key handler, because the signal is the one expression of "the panel is
    // open" and whichever route sets it, the release follows. It re-runs only when the signal
    // CHANGES, and exitPointerLock() is a
    // no-op where nothing is locked, so this is inert at the desk and correct in the warehouse
    // without either view being special-cased. Reclaiming is the warehouse's own click-to-play
    // gate, which the release drops — no second path here.
    effect(() => {
      if (this.debugOpen()) document.exitPointerLock();
    });


    let prev = this.engine.state.phase;
    effect(() => {
      const phase = this.s().phase;
      const crossing =
        (phase === 'trading' && prev === 'warehouse') ||
        (phase === 'warehouse' && prev === 'trading');
      prev = phase;
      if (!crossing) return;

      // Only the ARRIVAL gets a CRT gesture here. Leaving the desk is animated by
      // TradingDosComponent itself, before the phase changes (see clockIn).
      if (phase !== 'trading') return;
      // The mirror of the power-off TradingDosComponent plays as it leaves. The
      // ARRIVAL is the shell's to make, for the same asymmetry the animation has:
      // the arriving screen is mounted by the time this effect runs.
      this.crt.powerOn();
      this.crtAnim.set('on');
      setTimeout(() => this.crtAnim.set(null), 640);
    });
  }

  /** Called by the DOS desk when it starts its power-off collapse. */
  onDeskCrtOff(): void {
    this.crtFlash.set(true);
    setTimeout(() => this.crtFlash.set(false), CRT_FLASH_MS);
  }
}
