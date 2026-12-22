import { Injectable, OnDestroy } from '@angular/core';
import { Ambience } from '../render/ambience';
import { MULT_LEVELS } from '../engine/GameEngine';
import { SharedAudio } from './shared-audio';
import { AudioVolume } from './audio-volume';

/**
 * The trading desk's bed (T60) — the same music the warehouse plays, driven by the thing the
 * desk is actually about.
 *
 * Two rules shape it:
 *
 *  - **It does not exist before the first trade.** The desk is a cold terminal until the
 *    player commits money; a soundtrack from the boot screen would be describing a game the
 *    player has not joined yet. `deskTrades > 0` is the engine's own record of that moment,
 *    so the gate reads state rather than counting UI events — which also means it survives a
 *    view switch and a reload.
 *  - **Energy is the multiplier, not a dial.** Climbing 1x → 4x walks the bed through the
 *    lead, the drums and the industrial stage; dropping back to 1x takes it away. The reward
 *    for trading well is audible, which is the whole point of a reward you can ignore.
 *
 * The bed is owned HERE and not by the DOS component because the component unmounts on every
 * phase change; a root service keeps one instance for the app's life. It only runs while the
 * player is AT the desk, so it never overlaps the warehouse's own bed.
 */
@Injectable({ providedIn: 'root' })
export class DeskMusic implements OnDestroy {
  private amb: Ambience | null = null;
  private out: GainNode | null = null;
  private vol = 1;
  private volUnsub: (() => void) | null = null;
  /** 0 clean .. 1 unhinged. Nothing sets it yet — the delirium bar will own this, and the
   *  seam is here so the wiring does not have to be written twice. */
  private corrupt = 0;

  constructor(private readonly audio: SharedAudio, volume: AudioVolume) {
    // AudioVolume calls back immediately with the current value, so a late joiner starts in
    // sync with the slider (same contract the warehouse renderer uses).
    this.volUnsub = volume.subscribe((v) => {
      this.vol = v;
      this.applyVol();
    });
    // dev hook for probes / console debugging (prototype convention, cf. __engine/__warehouse)
    (window as unknown as Record<string, unknown>)['__deskMusic'] = this;
  }

  ngOnDestroy(): void {
    this.volUnsub?.();
    this.volUnsub = null;
    this.stop();
  }

  /** Where the bed lands: our own gain, so the debug volume slider governs it exactly as it
   *  governs the warehouse's. Built lazily — there is no context until a gesture makes one. */
  private destination = (): AudioNode | null => {
    const ctx = this.audio.context;
    if (!ctx) return null;
    if (!this.out) {
      this.out = ctx.createGain();
      this.out.gain.value = this.vol;
      this.out.connect(ctx.destination);
    }
    return this.out;
  };

  private applyVol(): void {
    if (this.out) this.out.gain.value = this.vol;
  }

  /**
   * Energy for a multiplier LEVEL INDEX (1-based, as `GameState.multiplier.level` is).
   * Derived from MULT_LEVELS rather than hardcoded, so adding a rung to the ladder extends
   * the bed's range instead of silently flattening it.
   */
  static energyForLevel(level: number): number {
    const top = MULT_LEVELS.length - 1;
    if (top <= 0) return 0;
    return Math.min(1, Math.max(0, (level - 1) / top));
  }

  /** Delirium corruption. Always 0 today; the delirium bar sets this and the bed goes off key. */
  setCorruption(level: number): void {
    this.corrupt = Math.min(1, Math.max(0, level));
    this.amb?.setCorruption(this.corrupt);
  }

  /**
   * Bring the bed into line with the state. Called from the shell's state effect — one
   * caller, so the DOS and modern views cannot drift about when the music is on.
   *
   * @param traded  `deskTrades > 0` — the player has committed money at least once
   * @param atDesk  the player is in the trading phase (the warehouse plays its own bed)
   * @param level   `multiplier.level`, 1-based
   */
  sync(traded: boolean, atDesk: boolean, level: number): void {
    if (!traded || !atDesk) {
      this.stop();
      return;
    }
    if (!this.amb) {
      this.amb = new Ambience({
        context: () => this.audio.ensure(),
        out: this.destination,
      });
      this.amb.setCorruption(this.corrupt);
      this.amb.setEnergy(DeskMusic.energyForLevel(level));
      this.amb.start();
      return;
    }
    this.amb.setEnergy(DeskMusic.energyForLevel(level));
  }

  private stop(): void {
    if (!this.amb) return;
    this.amb.stop();
    this.amb = null;
  }

  /** Debug/test read of whether the bed is up. */
  get running(): boolean {
    return this.amb !== null;
  }
}