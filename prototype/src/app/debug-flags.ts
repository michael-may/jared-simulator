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
}