import { MULT_LEVELS } from '../engine/GameEngine';

/**
 * The soundtrack's energy WINDOWS — where each layer starts fading in, and where it is fully
 * in. A shared module rather than renderer statics because the debug panel draws its slider
 * pips from these same numbers: a hand-copied `0.55` in a template is a second copy of the drum
 * layer's entry point, and it goes wrong the first time the renderer is retuned.
 *
 * Each is `[lo, hi]` of a smoothstep blend, NOT a switch. The bed gains a layer rather than
 * swapping instruments, so the pair is the window the gain travels across.
 *
 * ⚠ SINCE 2026-12-28 THE WINDOWS ARE PINNED TO MULTIPLIER RUNGS rather than spread across the
 * range. The bed is driven by `multiplier.level` (see `DeskMusic.energyForLevel`), so a window
 * that opens between two rungs is a stage the player never gets credit for: they climb to 3x and
 * hear whatever was already fading in at 2.5x. Every window below now starts ON a rung.
 */
/**
 * ENERGY AT A MULTIPLIER RUNG.
 *
 * ⚠ These are DERIVED, not typed, because the whole point of retuning the windows below was to put
 * them ON the multiplier rungs — and a hardcoded 0.333 is a second copy of the ladder that goes
 * wrong the first time `MULT_LEVELS` grows a rung. Same rule the debug panel's slider pips already
 * follow (`MUSIC_STAGES` is derived from these windows rather than hand-copied).
 *
 * The formula is `DeskMusic.energyForLevel`'s, which is the only other copy: level 1 is the
 * baseline pad, so (level - 1) / (top level - 1). 1x = 0, 2x = 1/3, 3x = 2/3, 4x = 1.
 */
export const energyAtMult = (level: number): number => {
  const top = MULT_LEVELS.length - 1;
  if (top <= 0) return 0;
  return Math.min(1, Math.max(0, (level - 1) / top));
};

/** Where each rung of the trading multiplier lands on the 0..1 energy range. */
export const E_2X = energyAtMult(2);
export const E_3X = energyAtMult(3);

export const LEAD_AT: readonly [number, number] = [0.2, 0.6];
/**
 * Where the drums come in — later, so a ramp passes through a lead-only stage.
 *
 * ⚠ MOVED DOWN ONTO 2x (2026-12-28). It used to open at 0.55, which sits between 2x (0.333) and
 * 3x (0.667) — close enough to 3x that the drums arrived as part of the 3x reward and the whole
 * 2x rung sounded identical to 1x. The bed now gains its pulse one rung earlier, so climbing the
 * ladder is four audible stages instead of three and a half.
 *
 * `hi` is left where it was on purpose: the window is now wider rather than shifted, so the drums
 * fade in ACROSS 2x and 3x instead of snapping in over one. Only the entry point was a complaint.
 */
export const DRUM_AT: readonly [number, number] = [E_2X, 0.95];
/**
 * The industrial stage: the top of the range stops being louder ambient and becomes a different,
 * harder bed — faster tempo, four-on-the-floor, struck metal. Without it the bed had nowhere to
 * go and full energy read as halfway rather than as the top.
 *
 * ⚠ MOVED DOWN ONTO 3x (2026-12-28), from 0.72 which was between 2x and 3x and read as "a bit
 * after 3x" — the rung you had to reach to hear it was 4x. Industrial is now what 3x SOUNDS like.
 */
export const IND_AT: readonly [number, number] = [E_3X, 1.0];
/**
 * REDLINE — the tier above industrial. Industrial made the bed harder; this makes it a different
 * instrument: faster again, drums driven in sixteenths rather than filled in, and a sawing
 * distorted line playing an actual riff instead of plucked notes over the top.
 *
 * It opens at 0.86 rather than 1.0 because a stage that is only ever fully in at the very top of
 * the slider is a stage the player never hears arrive. Starting it inside the industrial window
 * means the last stretch of the ramp is a handover between two beds rather than industrial simply
 * getting louder until it stops.
 *
 * UNCHANGED by the 2026-12-28 retune — redline is the 4x reward and it was already there. It does
 * now overlap a wider span of industrial, which is the intended reading of "industrial starts at
 * 3x": the top of the ladder is a handover, and the handover just starts earlier.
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

/**
 * Where the MULTIPLIER RUNGS sit on the same 0..1 range, kept OUT of `MUSIC_STAGES` on purpose.
 *
 * ⚠ This is a ruling being respected rather than an omission. `debug.component.html` draws one pip
 * per `MUSIC_STAGES` entry and says so in its own comment: "six pips on a 110px track read as
 * noise, and 'fully in' is not a place you steer to." Adding 2x and 3x as pips would have made
 * six and contradicted it. The rungs are worth showing — they are what the windows are pinned to —
 * but they are a SCALE, not a stage, and a scale wants different marks than a stage does.
 *
 * So they are exported separately and the panel is free to draw them as ticks when someone wants
 * that, without a stage pip having to be deleted to make room.
 */
export const MULT_RUNGS = [
  { name: '2x', at: E_2X },
  { name: '3x', at: E_3X },
  { name: '4x', at: energyAtMult(MULT_LEVELS.length) },
] as const;