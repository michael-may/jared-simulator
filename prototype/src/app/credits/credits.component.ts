import { Component, OnInit } from '@angular/core';
import { EngineService } from '../engine.service';
import { MoneyPipe } from '../money.pipe';
import { SharedAudio } from '../shared-audio';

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
 *  2. **It has fanfare.** The title lands, the stats arrive one at a time, and a major arpeggio
 *     plays under it. It used to be a static centred `<div>` with a radial gradient, which is the
 *     same visual vocabulary as the game-over screen — and the two are not the same event.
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

  constructor(private engine: EngineService, private audio: SharedAudio) {}

  /** in-game hours worked (INGAME_SPEED = 60 → 1 real min = 1 game hour) */
  protected gameHours(): number {
    return (this.s().elapsedMs / 60000) | 0;
  }

  protected gunsSold(): number {
    return this.s().guns.filter((g) => g.pickedUp).length;
  }

  /**
   * The triumphant chord, and ⚠ IT IS NOT A SOUND EFFECT SO MUCH AS A PUNCTUATION MARK.
   *
   * A rising major arpeggio on the shared context — C E G C, the least ambiguous "something
   * good happened" in Western music, which is the whole joke: the game has been scoring dread
   * with drones and discordant stabs at that same front door for two tickets, and the moment you
   * actually go through it is scored like a victory.
   *
   * ⚠ It is played from `ngOnInit` and NOT from a click, which is the one place this file could
   * have been silent for a real reason: Safari's autoplay policy wants a user gesture, and
   * arriving here is the tail of a keypress sequence rather than a gesture of its own. `ensure()`
   * is what the rest of the app calls at every gesture, so by the time the credits mount the
   * context is already unlocked — and if it is not, this simply does not sound, which is a miss
   * rather than an error.
   */
  ngOnInit(): void {
    const ctx = this.audio.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    // C5 E5 G5 C6 — a root position triad plus the octave, which resolves rather than hanging.
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((hz, i) => {
      const at = t0 + i * 0.13;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = hz;
      // A soft attack and a long tail: the stabs at the door were 15 ms square blips, and the
      // difference in envelope is most of the difference in feeling.
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 1.45);
    });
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