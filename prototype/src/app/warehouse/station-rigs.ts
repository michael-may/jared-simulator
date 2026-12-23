/**
 * The clean bench and the photo station (tickets/T69).
 *
 * The MATH lives here and not in the component, for one reason: a component's minigame cannot
 * be probed headlessly, and the parts worth asserting are all arithmetic — how far fouling
 * falls per unit of scrubbing, what makes a photo sharp, which knobs a given tier hands the
 * player. Keeping them pure means `test-t69.mjs` can pin them without a browser, which is the
 * only kind of test that survives a warehouse walking suite (ARCHITECTURE §4.4).
 *
 * Nothing here touches three.js, the DOM or the engine.
 */

// ---------------------------------------------------------------- cleaning

/**
 * Pixels of mouse travel that buy ONE fouling tick.
 *
 * Travel rather than clicks or held-button time, because "scrub" is a rubbing motion: the
 * player moves the mouse back and forth over the gun and the gun comes clean. A held button
 * would make it a progress bar with a mouse under it, which is the same mechanic with less
 * work done and no reason to prefer it.
 */
export const SCRUB_PX_PER_TICK = 26;

/** Radians per second of held WASD at the bench, and how far the gun may turn. */
export const TILT_RATE = 2.1;
export const TILT_YAW_MAX = 1.15;
export const TILT_PITCH_MAX = 0.7;

/**
 * How much of a scrub lands on a face that is turned away from the player.
 *
 * A FRACTION, not a gate (T69 Q4). Hard-gating an un-turned face means a player scrubbing
 * vigorously at a surface that silently does nothing, which is indistinguishable from a stuck
 * input — and a stuck input is the one bug that makes a player stop trusting the game rather
 * than stop playing it. So turning is a MULTIPLIER: it is worth doing, and failing to do it is
 * never fatal.
 */
export const SCRUB_OFFFACE_FACTOR = 0.35;

/** Progress 0..1 down the cleanable range: 0 at `from`, 1 at the tier's floor. */
export function scrubProgress(from: number, floor: number, rust: number): number {
  const span = from - floor;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (from - rust) / span));
}

/**
 * What a scrub is worth at this angle: 1 square-on, `SCRUB_OFFFACE_FACTOR` edge-on.
 *
 * A MULTIPLIER on the travel, applied before the travel is counted into ticks, so turning the
 * gun away buys fewer ticks per pixel. Exported separately from the tick maths because the
 * component needs the factor alone — it scales the mouse travel it is handed, then divides by
 * `SCRUB_PX_PER_TICK` to decide how many engine ticks to spend.
 */
/**
 * How far the carried gun is turned away from square, 0..1, from its yaw in radians.
 *
 * Extracted so the WIRING is testable. The multiplier itself (`scrubFactor`) was already
 * covered by a unit test, but the step that feeds it — yaw over TILT_YAW_MAX — lived inside a
 * private mousemove handler, so a bug there (an inverted sign, a missing clamp) could only be
 * found by dispatching synthetic `MouseEvent`s and reading fouling back. That measurement is
 * not reliable headlessly: event delivery under swiftshader does not reproduce, and two passes
 * that should have differed by ~2x both came back identical. A rule that can only be checked by
 * a flaky probe is a rule that will not be checked.
 *
 * YAW ONLY, deliberately. Pitch (W/S) also turns the gun away in the render, but it is not
 * counted here — see the ticket's open question on whether nose-up should scrub slower too.
 */
export function offFaceFromYaw(yaw: number): number {
  return Math.min(1, Math.abs(yaw) / TILT_YAW_MAX);
}

export function scrubFactor(offFace: number): number {
  return 1 - (1 - SCRUB_OFFFACE_FACTOR) * Math.min(1, Math.max(0, offFace));
}

/**
 * Fouling removed by `px` pixels of travel, given how squarely the gun is facing.
 *
 * `offFace` is 0 when the gun is turned straight at the player and 1 when it is edge-on.
 */
export function scrubFouling(px: number, offFace: number): number {
  return (px / SCRUB_PX_PER_TICK) * scrubFactor(offFace);
}

// ---------------------------------------------------------------- photography

/**
 * What each station tier lets the player set by hand.
 *
 * The brief spread "a camera with automatic controls and a tripod" across two rungs and named
 * only light balancing for tier 2 and the tripod for tier 3, which left focus and aperture
 * unassigned — but tier 3 is described as "basically just has to line up the shot and shoot",
 * which cannot be true while the player is still hand-focusing. So tier 3 automates the rest,
 * and that reading is recorded as T69 Q6.
 */
export interface PhotoRig {
  /** the player sets focus by hand */
  manualFocus: boolean;
  /** the player sets the aperture by hand */
  manualAperture: boolean;
  /** the player sets exposure by hand (tier 2's "automatic light balancing" removes this) */
  manualExposure: boolean;
  /** 0..1, how far the hand-held camera wanders. A tripod takes it to zero. */
  sway: number;
  /** 0..1, how much light the room gives. Poor at tier 1, fixed from tier 2. */
  light: number;
  /** sheets of film left, or Infinity once digital */
  shots: number;
}

// Owned by the engine, imported rather than restated: the engine decrements `gun.shotsLeft`
// and refuses the fourth shot, so the budget's owner is the lower layer. A local copy here
// would be a second number for one fact. Same reason `light` is not typed as `0.42` below —
// the renderer builds the room out of that same number, and the grade must not charge for a
// darkness the room does not have.
export { PHOTO_SHOTS_TIER1 } from '../../engine/GameEngine';
import { PHOTO_SHOTS_TIER1, photoRoomLight } from '../../engine/GameEngine';

export function photoRig(tier: number): PhotoRig {
  const t = Math.min(3, Math.max(1, tier));
  return {
    manualFocus: t < 3,
    manualAperture: t < 3,
    manualExposure: t < 2,
    sway: t >= 3 ? 0 : 1,
    light: photoRoomLight(t),
    shots: t >= 2 ? Number.POSITIVE_INFINITY : PHOTO_SHOTS_TIER1,
  };
}

/**
 * The exposure that is actually right for the room, 0..1.
 *
 * Poor light wants MORE exposure, which is the whole reason tier 1 is hard: the setting that
 * looks correct on a bright screen underexposes this room, and the player has no way to know
 * that except by taking a shot and looking at it.
 */
export function idealExposure(rig: PhotoRig): number {
  return 0.35 + 0.45 * (1 - rig.light);
}

/** Where focus lands for a given gun, 0..1 — stable per gun, so it is learnable. */
export function idealFocus(gunId: string): number {
  // FNV-1a, the same hash the litter instancer uses. A hash rather than a random roll so the
  // same gun always focuses at the same place: a player who learns the Mosin's sweet spot
  // should be able to use that, and a random target would teach nothing.
  let h = 0x811c9dc5;
  for (let i = 0; i < gunId.length; i++) {
    h ^= gunId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 0.2 + 0.6 * (((h >>> 8) & 0xffff) / 0xffff);
}

export interface PhotoInputs {
  focus: number;
  aperture: number;
  exposure: number;
  /** 0..1, how far the frame has wandered at the moment of capture (from the sway) */
  swayOffset: number;
  gunId: string;
}

export interface PhotoGrade {
  /** 0..1, what the engine stores as `gun.photo` */
  quality: number;
  /** the three separate failures, so the review screen can NAME what went wrong */
  blur: number;
  misfocus: number;
  underexposed: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Grade a shot.
 *
 * Three independent failures rather than one number, because the review screen has to tell the
 * player WHICH one they got wrong — "73%" with no reason is a slot machine, and a player who
 * cannot tell blur from exposure cannot fix either.
 */
export function gradeShot(inp: PhotoInputs, rig: PhotoRig): PhotoGrade {
  const want = idealFocus(inp.gunId);
  const misfocus = clamp01(Math.abs(inp.focus - want) / 0.28);

  // Aperture is a genuine trade-off, not a betterness knob: wide open lets light in (helps a
  // dark room) but costs depth of field, so it costs sharpness. Stopped down is sharp and
  // starves the room. That is the only reason to have three controls instead of two.
  const wide = clamp01((0.5 - inp.aperture) / 0.5); // 1 at wide open, 0 at stopped down
  const dofBlur = wide * wide * 0.75;

  // Sway blurs, and it blurs MORE in poor light, because a slow shutter in a dim room is
  // exactly when hand movement shows. This is what makes the tripod a real upgrade rather than
  // a cosmetic one.
  const swayBlur = clamp01(inp.swayOffset) * rig.sway * (0.55 + 0.45 * (1 - rig.light));

  const want2 = idealExposure(rig);
  const underexposed = clamp01((want2 - inp.exposure) / 0.4);

  const blur = clamp01(dofBlur + swayBlur);
  const quality = clamp01((1 - misfocus) * (1 - blur) * (1 - 0.85 * underexposed));
  return { quality, blur, misfocus, underexposed };
}

/**
 * A one-line diagnosis, worst failure first — or nothing when the shot is good.
 *
 * Player-facing prose, so it lives with the math that produced it rather than in a component
 * that would have to re-derive which term dominated.
 */
export function gradeNote(g: PhotoGrade): string {
  if (g.quality > 0.85) return '';
  const worst = Math.max(g.misfocus, g.blur, g.underexposed);
  if (worst === g.misfocus) return 'OUT OF FOCUS';
  if (worst === g.blur) return 'BLURRY — BRACE OR STOP THE APERTURE DOWN';
  return 'UNDEREXPOSED — OPEN UP OR ADD LIGHT';
}