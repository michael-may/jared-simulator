import { Injectable, signal } from '@angular/core';

/**
 * Debug switches that more than one component needs to see, and that are NOT game state.
 *
 * `state.debug` is the other home for debug settings, and it is the right one for
 * `pauseOnBlur` because that is saved with the game. These are not: they are switches for
 * looking at the running app, they should not survive a reload, and routing a per-frame
 * overlay toggle through a dispatched command would put a store round-trip in the middle
 * of a keypress.
 *
 * Why a service and not an @Input chain: the debug panel and the warehouse are siblings
 * rendered from app.html, and the panel is also mounted twice (once for the modern view,
 * once for the DOS view). Threading one boolean down two levels and back up through two
 * components buys nothing over a root-provided signal.
 */
@Injectable({ providedIn: 'root' })
export class DebugFlags {
  /** On-screen position/heading/fog readout in the warehouse (G also toggles it). */
  readonly coords = signal(false);

  /**
   * Render the warehouse's 3D view snapped to the 16-colour CGA/EGA palette (T51). Off by
   * default — the lens pass is the shipped look and this is the experiment.
   */
  readonly cga = signal(false);

  /**
   * Drop the warehouse's barrel distortion, chromatic aberration and film grain (T51).
   *
   * Kept separate from `cga` on purpose. A real CGA card had neither the lens nor the grain,
   * but which of the two carries the look is the open question, so the two have to be
   * toggleable apart as well as together. Ticking both is the full preset.
   */
  readonly flatLens = signal(false);

  /**
   * Light-evaluation sliders for T51 (exposure multiplier, fluorescent multiplier). Both
   * default to 1.0, which is the shipped look, and both are pure render controls: they are
   * not game state and do not survive a reload.
   */
  readonly lightExposure = signal(1);
  readonly lightPoints = signal(1);

  /**
   * The warehouse soundtrack's energy (0 = baseline pad, 1 = lead then drums) and corruption
   * (0 = clean, 1 = off key and off tempo). Both are presentation with nothing driving them
   * yet: the delirium bar will own these two, so until it exists the panel is the only way
   * to hear either end. Deliberately NOT part of CGA_PRESET — they are not tone controls.
   */
  readonly musicEnergy = signal(0);
  readonly musicCorrupt = signal(0);

  /**
   * Suppress the warehouse's pointer-lock gate card (T51).
   *
   * Taking a screenshot or opening devtools blurs the window, the browser releases pointer
   * lock, and the `@else if (!locked())` overlay paints a [PAUSED] card over the view — so
   * the thing you wanted to capture is covered by the thing that stopped you capturing it.
   * `state.debug.pauseOnBlur` does NOT help: it gates the clock, and the card is gated on
   * the lock alone.
   *
   * This hides the card only. Mouse look still needs a real lock, so position the camera
   * with debugPose while this is on.
   */
  readonly ignoreLock = signal(false);

  /** CGA chroma boost before the palette snap (T51). 0 is plain nearest-entry; higher
   *  extrapolates away from luma so dark muted pixels reach the saturated entries. */
  readonly cgaChroma = signal(0);

  /**
   * The four values that make CGA mode look like CGA mode, settled by play (T51).
   *
   * Flat lens is in here because the palette snap is not the whole look: the fisheye, the
   * aberration and the grain are all things a real CGA card did not have.
   *
   * Chroma 2.0 — the top of the slider — because more colours is the point. It was 1.4 for one
   * round; at 2.0 the wood was reading light red, which is why the paneling now has a second,
   * CGA-only tone (see WOOD_TONES) rather than a chroma backoff.
   */
  private static readonly CGA_PRESET = { exposure: 2, points: 1, chroma: 2, flatLens: true };

  /** Whatever the four knobs were before CGA mode took them, so leaving CGA does not
   *  silently strand the user at exposure 2 with the palette off. */
  private cgaSaved: { exposure: number; points: number; chroma: number; flatLens: boolean } | null = null;

  /**
   * Toggle CGA mode as a MODE, not as one checkbox among four. Ticking it applies the preset;
   * leaving it restores whatever the knobs were set to beforehand.
   *
   * Called from the panel's change handler rather than done inside the warehouse's `effect()`:
   * that effect reads all four signals, so writing them from inside it would re-trigger itself.
   */
  setCga(on: boolean): void {
    if (on) {
      if (!this.cgaSaved) {
        this.cgaSaved = {
          exposure: this.lightExposure(),
          points: this.lightPoints(),
          chroma: this.cgaChroma(),
          flatLens: this.flatLens(),
        };
      }
      const p = DebugFlags.CGA_PRESET;
      this.lightExposure.set(p.exposure);
      this.lightPoints.set(p.points);
      this.cgaChroma.set(p.chroma);
      this.flatLens.set(p.flatLens);
    } else if (this.cgaSaved) {
      this.lightExposure.set(this.cgaSaved.exposure);
      this.lightPoints.set(this.cgaSaved.points);
      this.cgaChroma.set(this.cgaSaved.chroma);
      this.flatLens.set(this.cgaSaved.flatLens);
      this.cgaSaved = null;
    }
    this.cga.set(on);
  }
}