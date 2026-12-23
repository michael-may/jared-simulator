/**
 * The soundtrack's energy WINDOWS — where each layer starts fading in, and where it is fully
 * in. A shared module rather than renderer statics because the debug panel draws its slider
 * pips from these same numbers: a hand-copied `0.55` in a template is a second copy of the drum
 * layer's entry point, and it goes wrong the first time the renderer is retuned.
 *
 * Each is `[lo, hi]` of a smoothstep blend, NOT a switch. The bed gains a layer rather than
 * swapping instruments, so the pair is the window the gain travels across.
 */
export const LEAD_AT: readonly [number, number] = [0.2, 0.6];
/** Where the drums come in — later, so a ramp passes through a lead-only stage. */
export const DRUM_AT: readonly [number, number] = [0.55, 0.95];
/**
 * The industrial stage: the top of the range stops being louder ambient and becomes a different,
 * harder bed — faster tempo, four-on-the-floor, struck metal. Without it the bed had nowhere to
 * go and full energy read as halfway rather than as the top.
 */
export const IND_AT: readonly [number, number] = [0.72, 1.0];
/**
 * REDLINE — the tier above industrial. Industrial made the bed harder; this makes it a different
 * instrument: faster again, drums driven in sixteenths rather than filled in, and a sawing
 * distorted line playing an actual riff instead of plucked notes over the top.
 *
 * It opens at 0.86 rather than 1.0 because a stage that is only ever fully in at the very top of
 * the slider is a stage the player never hears arrive. Starting it inside the industrial window
 * means the last stretch of the ramp is a handover between two beds rather than industrial simply
 * getting louder until it stops.
 */
export const RED_AT: readonly [number, number] = [0.86, 1.0];

/**
 * The stage marks a music slider shows, DERIVED from the windows above so a pip cannot drift
 * from the audio it is marking. `at` is where the layer starts coming in — the first moment the
 * bed changes — which is the useful mark to see; `to` is where it is fully in, and belongs in a
 * tooltip rather than on a 110px track.
 */
export const MUSIC_STAGES = [
  { name: 'lead', at: LEAD_AT[0], to: LEAD_AT[1] },
  { name: 'drums', at: DRUM_AT[0], to: DRUM_AT[1] },
  { name: 'industrial', at: IND_AT[0], to: IND_AT[1] },
  { name: 'redline', at: RED_AT[0], to: RED_AT[1] },
] as const;