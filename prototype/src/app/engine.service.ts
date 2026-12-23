import { Injectable, OnDestroy, signal } from '@angular/core';
import { GameEngine } from '../engine/GameEngine';
import { PcSpeaker } from './pc-speaker';
import { SharedAudio } from './shared-audio';
import { TitleMusic } from './title-music';
import { Command, CommandResult, GameState } from '../engine/types';

/**
 * Thin facade between the engine core and Angular.
 * Components read `state` (via `version` signal to trigger CD)
 * and write only through `dispatch()`.
 */
@Injectable({ providedIn: 'root' })
export class EngineService implements OnDestroy {
  readonly engine = new GameEngine();

  /** bump on every state notification — templates read engine.state through this */
  readonly version = signal(0);
  readonly paused = signal(false);
  readonly toast = signal<string | null>(null);

  /**
   * Routing hint from the engine, kept alongside the message. `'margin'` toasts are the
   * broker's risk warnings, which the DOS desk draws in its own chrome instead — so the
   * shell shows them only where nothing else will say it.
   */
  readonly toastTag = signal<string | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly unsub = this.engine.bus.on((e) => {
    if (e.type === 'state') {
      this.version.update((v) => v + 1);
    } else if (e.type === 'toast') {
      this.showToast(e.message, e.tag);
    } else if (e.type === 'email' && e.delivery === 'normal') {
      // `silent` mail is the bill, and the bill already gets a toast — beeping on
      // top of that would be two announcements for one event. Same gate as the
      // toast itself, so the two never disagree about which mail is news.
      this.speaker.chime();
    } else if (e.type === 'sfx') {
      // The engine names a sound; picking the note stays down here. One branch per
      // name on purpose: a lookup table would swallow an unrecognised one silently,
      // and this switch's exhaustiveness is checked by the compiler.
      if (e.name === 'ding') this.speaker.ding();
    }
  });

  constructor(
    private readonly speaker: PcSpeaker,
    private readonly tune: TitleMusic,
    private readonly shared: SharedAudio,
  ) {
    // One pause signal, and this is where it reaches the sound. The clock stops the world;
    // suspending the shared context stops the beds, the beeper, the squeaks and the CRT
    // collapse in the same move. It lives here rather than in each sound service because
    // the services are what a pause has to silence — none of them should have to know the
    // word — and because this is the only place that already hears every pause change.
    this.engine.clock.onPauseChange = (p) => {
      this.paused.set(p);
      if (p) this.shared.pause();
      else this.shared.unpause();
    };
    // pause on focus loss (design decision — no catch-up simulation)
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('focus', this.onFocus);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.engine.clock.start();
  }

  ngOnDestroy(): void {
    this.unsub();
    this.engine.clock.stop();
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('focus', this.onFocus);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  get state(): GameState {
    return this.engine.state;
  }

  dispatch(cmd: Command): CommandResult {
    const result = this.engine.dispatch(cmd);
    // The title tune (boot gate -> splash -> menu) stops the moment a game
    // begins: the desk and the warehouse have their own sounds.
    if (result.ok && (cmd.type === 'newGame' || cmd.type === 'loadSlot')) this.tune.stop();
    return result;
  }

  saveNow(): void {
    const s = this.engine.state;
    if (s.slot > 0) {
      this.engine.save.save(s.slot, s);
      this.showToast('Game saved');
    }
  }

  // debug option (persisted under the save's `debug` key): playtesters can
  // disable the blur pause so the sim keeps running while they tab out
  private blurPauseEnabled(): boolean {
    return this.engine.state.debug?.pauseOnBlur !== false;
  }

  private onBlur = (): void => {
    if (this.blurPauseEnabled()) this.engine.clock.pause();
  };
  private onFocus = (): void => this.engine.clock.resume();
  private onVisibility = (): void => {
    if (document.hidden) {
      if (this.blurPauseEnabled()) this.engine.clock.pause();
    } else {
      this.engine.clock.resume();
    }
  };

  private showToast(message: string, tag?: string): void {
    this.toast.set(message);
    this.toastTag.set(tag ?? null);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast.set(null);
      this.toastTag.set(null);
    }, 4000);
  }
}
