import { Component, OnDestroy, OnInit } from '@angular/core';
import { EngineService } from '../engine.service';
import { MoneyPipe } from '../money.pipe';
import { SharedAudio } from '../shared-audio';
import { Ambience } from '../../render/ambience';
import { AudioVolume } from '../audio-volume';

/**
 * "Outside Place" credits (T06 / DESIGN §4.6): walking out the front door
 * rolls credits and frames quitting the rat race as *winning*.
 *
 * ⚠ T76 REWORKED THIS SCREEN THREE WAYS AT ONCE, and the third is the one that matters.
 *
 *  1. **It is arrived at, not shown.** The walk-out now plays in the warehouse — the leaf swings,
 *     the player crosses the threshold, the view whites out — and `enterCredits` is dispatched at
 *     the END of it. So the credits are the last frame of a sentence rather than a page that
 *     replaced one.
 *  2. **It has fanfare.** The title lands, the stats arrive one at a time, and the bed plays
 *     **everything at once**. It used to be a static centred `<div>` with a radial gradient, which
 *     is the same visual vocabulary as the game-over screen — and the two are not the same event.
 *  3. **It is REVERSIBLE.** "GO BACK IN" returns the player to the desk and the run continues.
 *     Walking out used to be the one consequence in the game nobody could undo, and the entire T74
 *     proximity gate existed to protect it. That gate still stands — see `exitOutside` — but it is
 *     now protecting a cutscene rather than a decision.
 */
@Component({
  selector: 'app-credits',
  templateUrl: './credits.component.html',
  styleUrl: './credits.component.scss',
  imports: [MoneyPipe],
})
export class CreditsComponent implements OnInit {
  // method, not computed: engine state is mutated in place
  protected s() {
    this.engine.version();
    return this.engine.state;
  }

  private amb: Ambience | null = null;
  private vol = 1;
  private volUnsub: (() => void) | null = null;

  constructor(
    private engine: EngineService,
    private audio: SharedAudio,
    volume: AudioVolume,
  ) {
    // The debug volume slider governs this exactly as it governs the warehouse's bed, and
    // `subscribe` fires immediately so a late joiner starts in sync (same contract DeskMusic uses).
    this.volUnsub = volume.subscribe((v) => {
      this.vol = v;
      if (this.out) this.out.gain.value = v;
    });
  }

  ngOnDestroy(): void {
    this.volUnsub?.();
    this.volUnsub = null;
    // ⚠ THE BED HAS TO BE STOPPED HERE, AND THIS IS THE LESSON THE DRONE LEAK TEUGHT.
    // `credits` is a PHASE, so this component unmounts on the way out AND on the way back in —
    // twice per win. An `Ambience` left running would keep its oscillators alive on the shared
    // context with nothing left to stop them, and every "GO BACK IN" would add another full bed on
    // top of the last one. That is precisely the bug fixed in the Outside Place drone
    // (`WarehouseRenderer.droneOscs`), and the credits screen has the same shape: a phase-scoped
    // component owning audio on a context that outlives it.
    this.amb?.stop();
    this.amb = null;
    this.out?.disconnect();
    this.out = null;
  }

  /** in-game hours worked (INGAME_SPEED = 60 → 1 real min = 1 game hour) */
  protected gameHours(): number {
    return (this.s().elapsedMs / 60000) | 0;
  }

  protected gunsSold(): number {
    return this.s().guns.filter((g) => g.pickedUp).length;
  }

  private out: GainNode | null = null;

  /**
   * THE WIN SONG IS THE BED AT FULL ENERGY. Not a new composition.
   *
   * ⚠ This replaced a four-note C-E-G-C triangle arpeggio, and the reason is worth writing down:
   * the arpeggio was a PUNCTUATION MARK playing over silence, so the credits were the only screen
   * in the game with no music on them. The bed already has four stages — lead, drums, industrial,
   * redline — and the player has spent the whole run climbing toward the top of it. **The moment
   * they walk out is the one moment the game should play all of it at once**, which is what
   * `energy 1.0` is: past redline's window, every layer mixed in.
   *
   * That also makes the win the only place in the game where the top stage is ever heard in full.
   * Redline opens at 0.86 and the bed is driven by the trading multiplier, so reaching it needs a
   * 4x streak AND walking out — the reward for the run's hardest achievement is finally the music
   * it was building to.
   *
   * ⚠ Played from `ngOnInit`, NOT from a click, which is the one place this could have been silent
   * for a real reason: Safari's autoplay policy wants a gesture, and arriving here is the tail of a
   * keypress sequence rather than one. `ensure()` is called at every gesture in the app, so by the
   * time the credits mount the context is unlocked; if it is not, this does not sound, which is a
   * miss rather than an error.
   */
  ngOnInit(): void {
    const ctx = this.audio.ensure();
    if (!ctx) return;
    this.out = ctx.createGain();
    this.out.gain.value = this.vol;
    this.out.connect(ctx.destination);
    this.amb = new Ambience({
      context: () => this.audio.ensure(),
      out: () => this.out,
    });
    // ⚠ Set BEFORE start(): `start()` builds the graph and the pump reads the energy on its first
    // tick, so setting it after would open on the baseline pad and climb audibly over the first
    // second — a win screen that winds up rather than arrives.
    this.amb.setEnergy(1);
    this.amb.start();
  }

  toMenu(): void {
    this.engine.dispatch({ type: 'toMenu' });
  }

  /**
   * T76 — the reversal. Back through the door to the desk, door shut behind you, and the grind
   * carries on from exactly where it left off: `won` stays set, because going back is not an
   * unwinning, and nothing about the account, the bills or the clock is rewound.
   */
  backIn(): void {
    this.engine.dispatch({ type: 'backToGrind' });
  }
}