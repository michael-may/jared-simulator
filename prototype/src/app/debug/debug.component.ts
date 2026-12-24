import { Component, model, signal } from '@angular/core';
import { TitleMusic } from '../title-music';
import { CommonModule } from '@angular/common';
import { GunViewerComponent } from './gun-viewer.component';
import { GameState } from '../../engine/types';
import { SIM_MS_PER_GAME_MINUTE, DELIRIUM_TIERS } from '../../engine/GameEngine';
import { EngineService } from '../engine.service';
import { AudioVolume } from '../audio-volume';
import { TelemetryService, TrackedView } from '../telemetry.service';
import { DebugFlags } from '../debug-flags';
import { MUSIC_STAGES } from '../../render/music-stages';

const SPEEDS = [0.5, 1, 2, 5, 20];

@Component({
  selector: 'app-debug',
  imports: [CommonModule, GunViewerComponent],
  templateUrl: './debug.component.html',
  styleUrl: './debug.component.scss',
})
export class DebugComponent {
  /** Two-way, and owned by `App`: the 🛠 button and the double-` shortcut are two
   *  entry points to one panel. If each held its own flag, opening one would leave the
   *  other showing a stale 🛠 that closes nothing. */
  readonly open = model(false);
  /** Coords overlay in the warehouse (the warehouse also toggles it with G). */
  readonly flags: DebugFlags;
  readonly speeds = SPEEDS;
  /** Where each soundtrack layer starts, straight from the audio's own windows. Imported rather
   *  than retyped: a pip at a number the renderer no longer uses marks a stage that does not
   *  exist, which is worse than no pip at all. */
  readonly musicStages = MUSIC_STAGES;
  readonly views: TrackedView[] = ['email', 'finance', 'trade', 'positions'];

  // method, not computed: engine state is mutated in place
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  /** Last sound-check readout, shown under the button. */
  readonly soundCheck = signal<string | null>(null);

  /**
   * Whether the GLB turntable is on screen (T39). Off by default: it opens a WebGL
   * context and runs a render loop, and the debug panel is also mounted over the DOS
   * terminal, where a second canvas is the last thing wanted.
   */
  readonly modelsOpen = signal(false);

  constructor(
    protected readonly engine: EngineService,
    protected readonly telemetry: TelemetryService,
    protected readonly volume: AudioVolume,
    protected readonly tune: TitleMusic,
    flags: DebugFlags,
  ) {
    this.flags = flags;
  }

  /**
   * Plays a raw 440 Hz test tone straight to the output (bypassing the tune and
   * the volume slider) and reports what the audio side looks like: context
   * state, whether the audio clock is actually advancing, and whether the tune
   * pump is scheduling notes. One click separates "Safari won't play WebAudio
   * at all" from "the tune's scheduling is the problem".
   */
  runSoundCheck(): void {
    this.tune.testTone();
    const ac = this.tune.context;
    if (!ac) {
      this.soundCheck.set('no AudioContext available');
      return;
    }
    const t0 = ac.currentTime;
    window.setTimeout(() => {
      const dt = ac.currentTime - t0;
      const master = (window as unknown as { __titleMusicMaster?: GainNode }).__titleMusicMaster;
      this.soundCheck.set(
        `ctx: ${ac.state} @ ${ac.sampleRate} Hz\n` +
          `clock: ${dt > 0 ? 'advancing' : 'FROZEN'} (+${dt.toFixed(2)}s over 350ms)\n` +
          `notes scheduled: ${this.tune.notesScheduled}\n` +
          `master gain: ${master ? master.gain.value.toFixed(2) : 'n/a (tune not started)'}\n` +
          `tone: 440 Hz on the SHARED context, direct to output\n` +
          `→ did you hear the beep?`,
      );
    }, 350);
  }

  /** Wipes localStorage (saves, telemetry) and reloads — a forced from-scratch
   *  start for debugging. Destructive by design; it lives in the debug panel. */
  clearLocalData(): void {
    localStorage.clear();
    location.reload();
  }

  toggle(): void {
    this.open.update((v) => !v);
  }

  setTimeScale(v: number): void {
    this.engine.dispatch({ type: 'setTimeScale', value: v });
  }

  /**
   * Raise the player one rung up the ladder. There is no level to increment — level IS
   * savings (`levelOf` in ladder.ts), so this tops savings up to the next rung, which is
   * also what actually unlocks: desk slots and locked rooms are both read off that number.
   * The `debugBillNow` button this replaced is still reachable from the console
   * (`__engine.dispatch({ type: 'debugBillNow' })`) and is still what the smoke suites use.
   */
  levelUp(): void {
    const res = this.engine.dispatch({ type: 'debugLevelUp' });
    this.soundCheck.set(res.message ?? (res.ok ? 'LEVEL UP.' : 'REFUSED.'));
  }

  /**
   * Step the performance bar by one segment. Named after what it does rather than after what
   * it is near: `levelUp()` above moves SAVINGS one rung, and a second button called "mult +1"
   * beside it would read as the same kind of thing. This moves the unbanked bar alone — the
   * level is only ever banked by five wins in `settleMultiplier`, and a debug button that
   * banked it would skip past the level-up toast this exists to check.
   */
  multStep(): void {
    const res = this.engine.dispatch({ type: 'debugMultStep' });
    this.soundCheck.set(res.message ?? (res.ok ? 'BAR +1.' : 'REFUSED.'));
  }

  /**
   * Back to 1x with an empty bar. The counterpart to `multStep`: stepping one segment at a
   * time is how you walk the ramp, and this is how you get back down without having to trade
   * a losing position just to reset it.
   */
  /**
   * T78 — force a room swap, with or without the out-of-sight gate.
   *
   * Two buttons on purpose. `false` honours the gate, which is the ruling and the part most likely
   * to be broken (the raycast against the wall colliders has never run in a live scene); `true`
   * bypasses it, which is how you check the contents actually move without first finding a spot you
   * cannot see into. Testing only the bypassing one would prove the swap works and prove nothing
   * about the gate.
   */
  roomSwap(force: boolean): void {
    const res = this.engine.dispatch({ type: 'debugRoomSwap', force });
    this.soundCheck.set(res.message ?? (res.ok ? 'SWAPPED.' : 'REFUSED.'));
  }

  multClear(): void {
    const res = this.engine.dispatch({ type: 'debugMultClear' });
    this.soundCheck.set(res.message ?? (res.ok ? 'CLEARED.' : 'REFUSED.'));
  }


  /**
   * Park the clock `minutes` game-minutes before the next regular close. 1 game-minute is
   * 1 real second at INGAME_SPEED 60, so the 16:00 beat arrives about a second later —
   * fast enough to reach the close note without playing the session out.
   */
  /**
   * Arm or clear a debug trend over the market. The readout matters as much as the button:
   * a trend with no visible source reads as a bug, and the debug panel is where dev state
   * belongs — the always-visible bars carry player state, not debug state.
   */
  marketRegime(kind: 'bull' | 'crash' | 'off'): void {
    this.engine.dispatch({ type: 'debugMarketRegime', kind });
  }

  /** Market minutes left on the armed regime, or null when none is armed. */
  regimeLeft(): number | null {
    const r = this.s().marketRegime;
    if (!r) return null;
    const left = Math.ceil((r.untilMs - this.s().elapsedMs) / SIM_MS_PER_GAME_MINUTE);
    return left > 0 ? left : 0;
  }

  regimeLabel(): string {
    return this.s().marketRegime?.kind === 'crash' ? 'CRASH' : 'BULL';
  }

  jumpToClose(minutes: number): void {
    const res = this.engine.dispatch({ type: 'debugJumpToClose', minutes });
    if (!res.ok) this.soundCheck.set(res.message ?? 'JUMP REFUSED.');
  }

  unlockWarehouse(): void {
    this.engine.dispatch({ type: 'debugUnlockWarehouse' });
    this.open.set(false); // closing the menu after unlocking is the common flow
  }

  // `unlimitedSheets()` and its panel row are GONE with the suspension of the film budget: an
  // override that dispatches into a branch the simulation never takes is a dead control, and a dead
  // control in a debug panel is the one place a tester trusts most. The switch is
  // `PHOTO_SHEETS_ENABLED` in GameEngine — one constant, and the row comes back with it.

  addFunds(amount: number): void {
    this.engine.dispatch({ type: 'debugAddFunds', account: 'cash', amount });
  }

  /**
   * The rat reveal, on demand (T74). Dispatches the real `doorOpened` for a chosen room, so the
   * tutorial card, the origin room and the camera pan all fire the way they do in play — the panel
   * is a shortcut to the doorway, not a bypass around it.
   *
   * ⚠ `door` is a doorway KEY (`Room A|Room B`, sorted), which is why this is a picker over the
   * three gated rooms rather than a free-text field: a typo'd key raises nothing and errors
   * nowhere, which is the failure mode this whole feature has already been bitten by once.
   */
  readonly ratDoors = [
    { key: 'Loading Dock|Storage', label: 'Storage' },
    { key: 'Main Work Room|Photo Room', label: 'Photo Room' },
    { key: 'Cleaning / Mod|Main Work Room', label: 'Cleaning / Mod' },
  ];

  ratReveal(door: string): void {
    const res = this.engine.dispatch({ type: 'debugRatReveal', door });
    this.soundCheck.set(res.ok ? (res.message ?? 'RATS UNLEASHED.') : (res.message ?? 'REFUSED.'));
  }

  /** Lets the reveal be seen again on the same run. Clears the rats with the latch, or the next
   *  reveal spawns nowhere and reads as a broken button. */
  ratGateReset(): void {
    const res = this.engine.dispatch({ type: 'debugRatGateReset' });
    this.soundCheck.set(res.message ?? 'RAT GATE RESET.');
  }

  /**
   * Where the tier boundaries fall, as fractions of the 0..1 bar. Derived from `DELIRIUM_TIERS`
   * rather than typed: the pips mark the crossings where a new effect pool is drawn, so a pip at a
   * number the ramp no longer uses would be marking a tier that does not exist — the same reason
   * the music pips are imported from the audio rather than retyped.
   *
   * The 0 and 1 ends are left out. A pip under the ends of the track marks nothing the slider can
   * be moved TO, and six marks on a 110px track read as noise (a note already on the music slider).
   */
  readonly deliriumPips: number[] = Array.from(
    { length: DELIRIUM_TIERS - 1 },
    (_, i) => (i + 1) / DELIRIUM_TIERS,
  );

  /** The live level, read rather than mirrored — the ramp owns it and moves it on its own. */
  protected deliriumLevel(): number {
    this.engine.version();
    return this.s().delirium?.level ?? 0;
  }

  protected deliriumTier(): number {
    this.engine.version();
    return this.s().delirium?.tier ?? 0;
  }

  /** `null` releases the pin and hands the level back to the ramp. */
  setDelirium(v: number): void {
    this.engine.dispatch({ type: 'debugDelirium', level: v });
  }

  releaseDelirium(): void {
    this.engine.dispatch({ type: 'debugDelirium', level: null });
  }

  /**
   * Fill the ledger and the bill queue. Both go through engine commands, not by writing
   * state: a filler that mutated `state.transactions` directly would skip the id
   * sequencing and the notify, and produce rows no real one looks like.
   */
  fillLedger(count = 20, pending = 0): void {
    const res = this.engine.dispatch({ type: 'debugTx', count, pending });
    if (!res.ok) this.soundCheck.set(res.message ?? 'FILL REFUSED.');
  }

  fillBills(count = 3): void {
    const res = this.engine.dispatch({ type: 'debugBillNow', count });
    if (!res.ok) this.soundCheck.set(res.message ?? 'FILL REFUSED.');
  }

  setPauseOnBlur(on: boolean): void {
    this.engine.dispatch({ type: 'debugSetOption', option: 'pauseOnBlur', value: on });
  }

  stats(v: TrackedView) {
    return this.telemetry.statsFor(v);
  }

  fmtDwell(v: TrackedView): string {
    const sec = this.stats(v).seconds;
    return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  }

  resetTelemetry(): void {
    this.telemetry.reset();
  }
}
