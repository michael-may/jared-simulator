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
 * Pixels of mouse travel that buy ONE fouling tick, WET.
 *
 * Travel is still the unit — "scrub" is a rubbing motion, and the player moves the mouse back
 * and forth over the gun. But the travel now only counts **while the button is held**: LMB is
 * the polish, and F is what puts the fluid on (see the wetness section below). Held-button time
 * alone buys nothing, which is the half of the old rule that survives — a progress bar with a
 * mouse under it is the same mechanic with the work taken out.
 *
 * ⚠ WAS 26, which made the whole minigame about nine-tenths of a second. The arithmetic that
 * showed it: `CLEAN_STEP` is 0.06 of fouling per tick, so a filthy gun (rust 1.0) needs 17 ticks,
 * and 17 × 26 = **442 pixels** — under half a screen width, less than one brisk swipe. "It's
 * cleaned basically immediately" was the report, and the number agreed with it exactly.
 *
 * ⚠ **THOSE ARITHMETICS ARE PRE-T77 AND NO LONGER DESCRIBE THE BUILD.** "17 ticks" was the count
 * for a gun cleaned UNIFORMLY. T77 made `CLEAN_STEP` PER REGION, and the counts are now measured,
 * not derived (`measure-scrub.ts`, driving the real `cleanGun`): **30 ticks at tier 1, 39 at tier
 * 2, 51 at tier 3** — 10/13/17 per region. So "17 × 600 = 10,200 px, ten to twenty seconds" is
 * wrong twice over: the tick count tripled, and the wetness economy below was never re-balanced
 * for it. At a brisk hand rate a tier-1 clean is ~16 s and a tier-3 clean ~35 s, with 44% and 67%
 * of the ticks landing DRY at 2.86× the cost. ⚠ That is the measured shape of the current
 * complaint — "it doesn't feel like it's working at all after the water step" — and it is why this
 * number is under review rather than settled.
 */
export const SCRUB_PX_PER_TICK = 600;

/**
 * ⚠ THE SCRUB IS NOW A HOLD, NOT A TRAVEL (2026-12-29, user ruling).
 *
 * "let's just say the user is scrubbing if the crosshair is over the gun while they hold lmb."
 *
 * Travel bought ticks; the mouse's motion WAS the work. That is what made the bench unreadable, and
 * not because the arithmetic was wrong — because ONE mousemove fed two systems at once:
 * `WarehouseRenderer.onMouseMove` turned the camera (`yaw -= movementX * 0.0022`) while the
 * component integrated the same delta into `cleanAim` (`movementX / 420`) to move the rag. Measured
 * over 500 px: the camera turned 0.88 rad and the gun slid 271 px left while the rag moved 70 px the
 * OTHER way, so the gun and the rag separated by 201 px and the region under the rag had nothing to
 * do with the part of the gun under the crosshair. A full rag sweep needs 840 px, which turns the
 * camera 106 degrees — the gun leaves the frame mid-scrub.
 *
 * So the crosshair is the pointer, the gun stays where `aimAtCleanSubject` put it, and holding the
 * button while the crosshair is ON the subject is the whole input. The spray already worked this
 * way — `sprayStep` throws the mist along the camera's forward — so this makes the two hands agree
 * instead of giving one of them a private coordinate system.
 *
 * ⚠ 8, NOT 3 — "this is supposed to be pretty quick for the player" (2026-12-29). 3 was chosen to
 * reproduce the old brisk hand rate, which was the wrong thing to optimise for: the old rate was
 * never felt as brisk, it was felt as fiddly, because half of it went into keeping a rag on a part
 * you could not see. Measured off the first build of the hold: 2.5 s of holding DRY bought ONE tick,
 * which is 0.02 off the mean — the wet multiplier and the low rate compounded. At 8 ticks/s a tier-1
 * clean (30 ticks) is ~4 s soaked and ~11 s dry, and a tier-3 (51) ~6 s and ~18 s.
 *
 * ⚠ `SCRUB_PX_PER_TICK` ABOVE IS NOW DEAD FOR THE BENCH. It is kept because `measure-scrub.ts` and
 * the T71 ticket arithmetic still quote it, and deleting it would orphan both — but no live code path
 * converts pixels to ticks any more.
 */
export const SCRUB_TICKS_PER_SEC = 8;

/* ⚠ `CLEAN_AIM_RADIUS` IS NOT HERE. It was drafted here and moved to `WarehouseRenderer`: nothing in
   `src/render/` imports from `src/app/`, and a raycast tolerance in metres is a render-space number.
   A one-way dependency is worth more than a tidy constants file. */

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

// ---------------------------------------------------------------- wetness
//
// TWO HANDS, TWO KEYS. The bench used to be one gesture — hold the button and move — which made
// the fluid and the polishing the same act and gave the minigame no order of operations. Now
// **F dispenses the fluid and LMB polishes**, and a dry gun resists: scrubbing a filthy receiver
// with a dry rag smears it, which is the thing every player already knows and the one reason the
// bottle exists in the player's hand at all.
//
// Wetness lives HERE and in the component, not in the engine: nothing about it is saved, and the
// engine's fouling keeps its single owner (`cleanGun`). The dry penalty is applied by buying
// FEWER ticks per pixel, never by touching `rust` from two places.

/** How much of a scrub lands on a bone-dry surface. Wet is 1; this is the floor. */
export const SCRUB_DRY_FACTOR = 0.35;

/**
 * Wetness gained per second of held F, and lost per second of not.
 *
 * Soaking takes a little over a second and drying out takes about five, which sets the rhythm of
 * the minigame: spray, work the surface for a few seconds, spray again. ⚠ PROTOTYPE TUNING —
 * the fill rate is the only one of the pair that matters for feel, since it is the one the player
 * waits on, and it wants a hand on it after a playtest.
 */
export const WET_FILL_PER_SEC = 0.9;
export const WET_DRAIN_PER_SEC = 0.18;

/** How wet the surface is after `dt` seconds of spraying (or not). Clamped 0..1. */
export function stepWet(wet: number, spraying: boolean, dt: number): number {
  const w = Math.min(1, Math.max(0, wet));
  const rate = spraying ? WET_FILL_PER_SEC : -WET_DRAIN_PER_SEC;
  return Math.min(1, Math.max(0, w + rate * dt));
}

/**
 * What a unit of travel is worth at this wetness: `SCRUB_DRY_FACTOR` dry, 1 soaked.
 *
 * Linear rather than gated. A dry gun still cleans — slowly — for the same reason an un-turned
 * face does (`SCRUB_OFFFACE_FACTOR`): a control that silently does nothing is indistinguishable
 * from a stuck input, and the fix here has to be something the player can SEE the card say.
 */
export function wetFactor(wet: number): number {
  const w = Math.min(1, Math.max(0, wet));
  return SCRUB_DRY_FACTOR + (1 - SCRUB_DRY_FACTOR) * w;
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
 * only light balancing for tier 2 and the tripod for tier 3, which left focus unassigned — but
 * tier 3 is described as "basically just has to line up the shot and shoot", which cannot be
 * true while the player is still hand-focusing. So tier 3 automates focus, and that reading is
 * recorded as T69 Q6.
 *
 * ⚠ The shutter is manual at EVERY tier, including the tripod. An auto-exposing body would
 * compensate for the failing tube, which would delete the room's one hazard rather than reward
 * the player for buying a better camera. The trade the shutter makes — light against motion —
 * is the same at every tier; only the FOCUS is handed over.
 */
export interface PhotoRig {
  /** the player sets focus by hand */
  manualFocus: boolean;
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

/**
 * How far a hand-held camera wanders, in RADIANS of look, at full amplitude.
 *
 * ⚠ THIS IS LOOK, NOT A MARKER. The tremor used to move a red dot across the overlay and leave
 * the world still, which is a picture of shaking rather than shaking: the player could line the
 * dot up and never fight for the frame. Driving false mouse-look means the view itself wanders
 * and the reticle stays put, which is what "you are holding a camera" feels like.
 *
 * ⚠ 0.045 rad read as WEAK in playtest — "the mouse easily overrides it". These are roughly double
 * that (~4.9° yaw / ~3.2° pitch), and amplitude is only half the fix: see the lobe rates below,
 * because the two failures are different. A small amplitude is a tremor you can see and ignore;
 * a FAST slow-lobe is one the mouse outruns between corrections. The lengthened lobe is what makes
 * the aim drift somewhere the player has to keep chasing.
 */
export const SHAKE_YAW = 0.085;
export const SHAKE_PITCH = 0.055;

export interface HandTremor {
  /** false mouse-look, radians */
  yaw: number;
  pitch: number;
  /** 0..1, the magnitude `gradeShot` charges for. Same sines as the two above. */
  mag: number;
}

/**
 * One tremor, two consumers. Layered sines rather than noise so it is deterministic: the same `t`
 * always gives the same shake, which is what makes a frame reproducible and what lets the view
 * and the grade be derived from a single call instead of two private ones.
 *
 * **The lobe mix is the mechanic, not the amplitude.** The renderer writes this into the player's
 * OWN yaw/pitch as a per-frame delta, so the aim the mouse sets and the aim the hand pulls are
 * the same number — that is what makes it a fight rather than an overlay. Two consequences of
 * that, both of which the mix has to serve:
 *
 *  - A pure high-frequency shake integrates to almost nothing (amplitude ÷ ω), so a fast-only
 *    tremor would judder the view and leave the aim exactly where the player put it. The slow
 *    lobe at 0.8 rad/s is what actually DRAGS the aim off target — about 1.8° of wander, enough
 *    that stopping the mouse lets the shot drift out of frame.
 *  - The fast lobes are why it still *feels* like a hand and not a slow pan.
 *
 * The slow lobes run at 0.42 / 0.37 rad/s — a 15-17 s period, down from 0.8 / 0.63. That is the
 * playtested correction: at the old rates a lobe completed a cycle inside the time it takes to
 * move the mouse twice, so the aim sprang back before the player had committed to a correction
 * and the whole thing read as jitter on a steady aim.
 *
 * ⚠ Still tuning numbers. If the shot becomes unwinnable, lengthen the slow lobe's period further
 * before touching SHAKE_YAW.
 */
export function handTremor(t: number, amp: number): HandTremor {
  const a = Math.max(0, Math.min(1, amp));
  const yaw = a * SHAKE_YAW * (0.55 * Math.sin(t * 0.42) + 0.30 * Math.sin(t * 3.1) + 0.15 * Math.sin(t * 7.3 + 1.2));
  const pitch = a * SHAKE_PITCH * (0.50 * Math.sin(t * 0.37 + 2.1) + 0.30 * Math.sin(t * 2.3 + 0.7) + 0.20 * Math.sin(t * 8.1));
  const mag = a * Math.min(1, Math.abs(0.5 * Math.sin(t * 3.1) + 0.22 * Math.sin(t * 7.3)) * 2);
  return { yaw, pitch, mag };
}

export function photoRig(tier: number): PhotoRig {
  const t = Math.min(3, Math.max(1, tier));
  return {
    manualFocus: t < 3,
    sway: t >= 3 ? 0 : 1,
    light: photoRoomLight(t),
    shots: t >= 2 ? Number.POSITIVE_INFINITY : PHOTO_SHOTS_TIER1,
  };
}

/**
// ---------------------------------------------------------------- the shutter
//
// APERTURE IS GONE, and with it the old exposure knob. The old pair was two 0..1 sliders whose
// effects were invisible: `aperture` traded light against depth of field in a model nothing drew,
// and `exposure` traded light against a number the card computed and the player could not see.
// Neither could be checked against the screen, so neither taught anything.
//
// Shutter speed replaces both with ONE control whose two consequences are things the player can
// actually observe — the room is measurably brighter or darker on the meter, and the hand tremor
// either smears the frame or is frozen by it. It is also the control that ties the station to the
// flicker: a slow shutter in a dark room is exactly when a tube dropout destroys the frame.

/** Shutter speeds in seconds, SLOWEST first. Index 0 is the long exposure. */
export const SHUTTERS = [1 / 15, 1 / 30, 1 / 60, 1 / 125, 1 / 250] as const;
/** What the card prints. Same order, same length — a label list of a different length is a
 *  speed with no name printed beside it. */
export const SHUTTER_LABELS = ['1/15', '1/30', '1/60', '1/125', '1/250'];
/**
 * The speed a NORMALLY LIT room is exposed for. `exposureStops` is measured against this, so
 * 0.0 means "this body, this room, this speed" and the meter has a zero at all.
 */
const SHUTTER_REF = 1 / 60;
// ------------------------------------------------------- motion blur, in PIXELS
//
// THE SMEAR IS A MEASUREMENT OF REAL SCREEN MOTION, and the previous model was a guess about it.
// It used to be `shutterSeconds × SMEAR_PER_SEC × a 0..1 tremor magnitude` — a number with no
// unit relation to how far the picture actually moved, which is why it "felt disconnected": the
// blur did not correspond to anything on screen, and swinging the mouse as hard as you liked did
// not lengthen it at all.
//
// What a slow shutter physically does is INTEGRATE the scene over the exposure, so the smear is
// literally *how many pixels the image travelled while the shutter was open*, in the direction it
// travelled. The renderer measures that (it owns the camera), converts it to pixels per second,
// and multiplies by the exposure time. Both the preview and the grade read the same number, so
// there is still one opinion about it.
//
// ⚠ THREE.JS HAS NO MOTION-BLUR PASS, and the one that looks like it is the wrong shape.
// `examples/jsm/postprocessing/AfterimagePass` is real and ships with three, but its fragment is
// `gl_FragColor = max(texelNew, texelOld)` — a MAX blend, i.e. a light TRAIL that keeps the
// brightest of the current and previous frame. In this room that paints the white backdrop's ghost
// OVER the gun, which is the opposite of motion blur. An exposure integral is an AVERAGE over the
// shutter's samples along the motion vector, which is what the lens shader's line taps do.

/**
 * Pixels of image travel that count as a full smear.
 *
 * A FRAME-RELATIVE unit would be nicer, but the frame size is a render fact and this file has no
 * business knowing it — so this is the standing pose's number (~1/8 of a 1280-wide frame at the
 * station's field of view) and the renderer clamps the pixel travel it hands over.
 *
 * ⚠ Tuning number, unplaytested. It is the whole reason a slow shutter is a mistake rather than a
 * free upgrade, so it stays the number to move first.
 */
export const SMEAR_PX_FULL = 150;

/**
 * How far the picture travelled while the shutter was open, in pixels.
 *
 * `pxPerSec` is the renderer's smoothed screen-space speed of the camera, which INCLUDES the
 * player's own mouse — that is the point. A tripod takes the tremor to zero and the smear with it,
 * but swinging the mouse on a tripod still smears, which is what a tripod actually does.
 */
export function exposureTravelPx(pxPerSec: number, shutterIdx: number): number {
  const i = Math.min(SHUTTERS.length - 1, Math.max(0, Math.round(shutterIdx)));
  return Math.abs(pxPerSec) * SHUTTERS[i];
}

/** How much that travel smears the frame, 0..1. One `SMEAR_PX_FULL` of travel is a full smear. */
export function motionSmear(travelPx: number): number {
  return clamp01(travelPx / SMEAR_PX_FULL);
}

/**
 * The shutter speed to OPEN at for a given room — the step closest to correct.
 *
 * The station used to open at the fastest speed in the list, which in a dim room guaranteed a dark
 * first shot and a "TOO DARK" scold before the player had touched a thing. The common case is the
 * default: open on the speed the room is actually exposed for, and let the meter show them what
 * the tube does to it.
 */
export function defaultShutter(light: number): number {
  let best = 0;
  let bestErr = Number.POSITIVE_INFINITY;
  for (let i = 0; i < SHUTTERS.length; i++) {
    const err = Math.abs(exposureStops(i, light));
    if (err < bestErr) { bestErr = err; best = i; }
  }
  return best;
}
/** The meter's full-scale deflection, in stops. Past this the needle pins. */
export const METER_STOPS = 3;

/**
 * How far off the frame is, in STOPS, signed: negative is under, positive is over.
 *
 * Stops rather than a 0..1 knob because that is the unit a camera meter reads in, and because it
 * is the unit in which the two halves of the trade are comparable: one shutter step is exactly
 * one stop, and the tube's dropouts are several stops, which is why they can wreck a frame.
 */
export function exposureStops(shutterIdx: number, light: number): number {
  const i = Math.min(SHUTTERS.length - 1, Math.max(0, Math.round(shutterIdx)));
  return Math.log2(SHUTTERS[i] / SHUTTER_REF) + Math.log2(Math.max(1e-3, light));
}

// ------------------------------------------------------------------ focus
//
// FOCUS IS A FUNCTION OF DISTANCE. The per-gun hash it replaces made the sweet spot a property of
// WHICH GUN you were holding — not something a lens does, not something a player can see, and
// learnable only by failing the shot and being told. Distance is a property of the room, it is
// what a real focus ring is set against, and it ties the knob to WASD: step in closer and the
// ring is wrong again.
//
// The live preview is the feedback. An out-of-focus frame is drawn SOFT — `focusError` feeds the
// lens shader — so the player scrolls until the gun snaps, which is how a focus ring is used on
// any real camera. The knob is therefore never blind, and it needs no marker on the card.

/** Where the ring bottoms out and tops out, in metres. The table sits ~1.7 m from a standing eye. */
export const FOCUS_NEAR_M = 0.6;
export const FOCUS_FAR_M = 7.0;
/**
 * How far off, in OCTAVES, the frame is fully soft.
 *
 * Logarithmic, because focus error is logarithmic: half a metre at arm's length is a catastrophe
 * and half a metre across the room is nothing, and a linear window would make the far end of the
 * dial useless. Three-quarters of an octave (~19% of the distance) is the band either side of true
 * that still reads as sharp.
 */
export const FOCUS_OCTAVES = 0.75;
/**
 * How much of the dial one wheel NOTCH moves.
 *
 * A notch is the unit every wheel spec reports in (120 units of `deltaY`), so a caller with a real
 * wheel delta divides by 120 and multiplies by this — which makes the ring's travel proportional to
 * the distance actually moved rather than to the number of events, and identical on a mouse and a
 * trackpad. At 0.03 a full sweep of the dial is ~33 notches, and one notch is a tenth of the sharp
 * band, so the ring is adjustable rather than coarse.
 */
export const FOCUS_WHEEL_PER_NOTCH = 0.03;

/** The focal distance a ring setting points at, in metres. 0..1 → near..far, logarithmically. */
export function focalDistance(focus: number): number {
  const f = Math.min(1, Math.max(0, focus));
  return FOCUS_NEAR_M * Math.pow(FOCUS_FAR_M / FOCUS_NEAR_M, f);
}

/**
 * How far out of focus the frame is, 0..1, given the ring and how far away the subject ACTUALLY
 * is. One octave off is 1.0.
 *
 * `subjectM` is a MEASUREMENT, not a knob value: the renderer publishes the camera-to-subject
 * distance every frame, and the grade reads the same number the preview blurs by. Two opinions
 * about one knob — the player tunes to the picture and is marked out of the picture — is the
 * failure this signature exists to prevent.
 */
export function focusError(focus: number, subjectM: number): number {
  const d = Math.max(1e-3, subjectM);
  return Math.min(1, Math.abs(Math.log2(d / focalDistance(focus))) / FOCUS_OCTAVES);
}

/**
 * The most of the photo a filthy gun may cost, at `rust = 1.0`. Scales linearly below that.
 *
 * The user's ceiling: "a full fouling level shouldn't drop the photo's value by more than 25%."
 * It is a NUDGE, not the main event — `RUST_VALUE_LOSS` takes up to 95% off the sale price of the
 * same gun, and a photo that was already halved by 25% more would leave nothing to chase. A quarter
 * is enough to make "scrub it first" the obvious order of operations without making the first
 * photograph (taken before the cleaning bench exists, on a gun the player cannot clean yet) dead.
 *
 * ⚠ THIS IS THE LEVER FOR "a good photo on a dirty gun looks worthless" — NOT `RUST_VALUE_LOSS`.
 * That constant was lowered and reverted the same day for exactly this complaint; see the note on
 * it. A 70% shot off a filthy gun is a ~93% shot this term already reduced, and the review card's
 * `− Cleanliness` line is the player seeing it work.
 */
export const PHOTO_FOUL_LOSS = 0.25;

// ---------------------------------------------------------------- framing
//
// "Points should be docked for including the wall" — and the renderer publishes the three numbers
// that make that checkable (`WarehouseRenderer.photoFraming`): how big the subject is against its
// OWN opening framing, how much of it is outside the frame, and how far off centre it sits.
//
// ⚠ ALL THREE CUTS ARE UNPLAYTESTED. They are set from one measured sweep of a single rifle at one
// table, and the honest first playtest question is whether a well-composed shot ever shows up as
// anything other than all-plus.
/**
 * Coverage at or above this fraction of the gun's own opening framing is well framed. 0.7 is about
 * one step back from the pose the station hands you — far enough that the table and the wall start
 * to appear, not so far that the gun is lost in the room.
 */
export const FRAMING_RATIO_GOOD = 0.7;
/** This much of the subject outside the frame is a fully failed frame. A third crops it visibly. */
export const FRAMING_CROP_FULL = 0.34;
/**
 * Free off-centre, and fully bad off-centre, in frame fractions (1.0 = the subject's middle is at
 * the edge of the picture).
 *
 * ⚠ The free band has to be wider than the TREMOR'S OWN EXCURSION, and the first value here was
 * not. Measured: the hand shake swings the aim about 0.16 of a frame at full amplitude, so a
 * 0.15 free band meant the well-framed shot was charged a Framing minus every single time — the
 * grade was scoring the tremor as bad composition. The band now clears the excursion with room
 * for the player's own aim on top of it, and "aimed at the wall" (off ≈ 1.0) is still fully bad.
 */
export const FRAMING_OFF_FREE = 0.30;
export const FRAMING_OFF_FULL = 0.75;

/** The three framing measurements the renderer publishes. */
export interface FramingInput { ratio: number; crop: number; off: number }

/**
 * How badly the subject is framed, 0..1. The WORST of three independent failures, because they are
 * opposite in one direction and unrelated in the others: backing off makes the gun small, leaning in
 * crops it, and pointing past it at a wall leaves it the right size and off centre. A single
 * coverage number cannot tell those apart — that is why the renderer publishes three.
 */
export function framingError(f: FramingInput): number {
  // Below the opening framing: the wall and the table edges are creeping in. Above it this term is
  // silent — coming CLOSER is not a framing fault, and `crop` is what catches leaning in too far.
  const small = clamp01((FRAMING_RATIO_GOOD - f.ratio) / FRAMING_RATIO_GOOD);
  const cropped = clamp01(f.crop / FRAMING_CROP_FULL);
  const offCentre = clamp01((f.off - FRAMING_OFF_FREE) / (FRAMING_OFF_FULL - FRAMING_OFF_FREE));
  return Math.max(small, cropped, offCentre);
}

/**
 * The shot's attributes as a labelled list, for the review card's +/- breakdown.
 *
 * EXPORTED rather than assembled in the component: which terms a shot has, and what they are worth,
 * is the grade's business. A card that kept its own list would be free to name an attribute the
 * grade never charged for — the same failure as a second opinion about one knob.
 *
 * `loss` is always a fraction of THIS shot's quality that the attribute cost, so the card can split
 * the list at `NOTE_FLOOR` without knowing what any of the terms mean.
 */
export interface PhotoAttr { label: string; loss: number }

export function photoAttrs(g: PhotoGrade): PhotoAttr[] {
  return [
    { label: 'Focus', loss: g.misfocus },
    { label: 'Exposure', loss: g.exposureErr },
    { label: 'Cleanliness', loss: g.foulLoss },
    { label: 'Framing', loss: g.framing },
    { label: 'Steadiness', loss: g.blur },
  ];
}


/**
 * The smallest failure the review is allowed to BLAME. A term below this is not a cause.
 *
 * `quality` is multiplicative, so a term alone costs exactly `x` of the shot — a misfocus of 0.05
 * is a 5% loss, whatever else happened. Naming that "OUT OF FOCUS" is a diagnosis of something
 * the player cannot see and cannot fix, which is worse than no diagnosis: it sends them to turn a
 * ring that is already right.
 *
 * 0.12 is where the defocus radius is about one canvas pixel (the shader draws `misfocus * 7.0` in
 * a buffer at half resolution) — the smallest softening a person would call soft. Below it the
 * frame is sharp whether or not the ring is exact, and the grade's own number says so.
 *
 * THE FLOOR IS ALSO THE MARK'S GREEN CUT. See `FOCUS_MARK_BANDS`: the two were separate numbers and
 * the mark said SHARP on a shot the review called OUT OF FOCUS, which is the one contradiction a
 * readout cannot have.
 */
export const NOTE_FLOOR = 0.12;

/**
 * The focus mark's three bands, cut from `focusError`'s OWN 0..1 range — the same number the lens
 * shader blurs by and the grade scores out of. A mark with its own threshold would be a second
 * opinion about one knob: it would say SHARP on the frame that was already going soft, and the
 * player would learn to distrust it exactly when they needed it.
 *
 * **The green cut IS `NOTE_FLOOR`, and that is the load-bearing part.** It guarantees the mark can
 * never be green on a shot the review is going to blame focus for. The old cut was a third of the
 * range, chosen because `quality` is linear in misfocus — which sounds rigorous and produced
 * "green mark, then OUT OF FOCUS" on every shot between a fifth and a third off.
 *
 * The red cut is the same radius argument one step up: 0.5 is ~3.5 canvas pixels of defocus, which
 * is unmistakable mush rather than a hair of softness. It also happens to be where misfocus alone
 * has cost half the shot, so both readings agree on it.
 *
 * One wheel notch moves misfocus by ~0.1 at the table, so the green band is about one notch wide:
 * "you are within a notch" is a teachable rule, and the amber band is right there to catch the
 * player who stops one short.
 */
export const FOCUS_MARK_BANDS = [NOTE_FLOOR, 0.5] as const;

/** 0 = sharp, 1 = drifting, 2 = off. Feeds the viewfinder's `[ ]` mark. */
export function focusBand(misfocus: number): 0 | 1 | 2 {
  return misfocus < FOCUS_MARK_BANDS[0] ? 0 : misfocus < FOCUS_MARK_BANDS[1] ? 1 : 2;
}

export interface PhotoInputs {
  focus: number;
  /** index into SHUTTERS, slowest first */
  shutter: number;
  /**
   * Pixels the picture travelled while the shutter was open — measured, not estimated. See the
   * motion-blur section above; this replaced a 0..1 tremor magnitude that had no relation to the
   * screen and could not be lengthened by the player moving the mouse.
   */
  travelPx: number;
  /**
   * How far the camera is from the subject, in METRES. Measured, not typed: focus is a function of
   * distance, and a grade that guessed would grade a different picture than the viewfinder drew.
   */
  subjectM: number;
  /**
   * The room's light at the INSTANT of the shutter — design light × tube flicker. Absent means
   * "the room was as bright as the rig says" (every other room, and every non-flickering tier).
   *
   * Kept separate from `rig.light` on purpose: the rig's number is the room's DESIGN light, the
   * one the card's meter is calibrated against and the one a player can learn a speed for. The
   * flicker is not learnable, so it moves the READING rather than the target — the needle swings,
   * the correct speed does not change, and the way out is to watch the tube and shoot when it is
   * lit. Feeding the flicker into `rig.light` instead would make the meter lie about the room.
   */
  liveLight?: number;
  /**
   * How filthy the SUBJECT is, 0..1 — `gun.rust`. A property of what is in the frame, not of the
   * gear, which is why it sits beside `subjectM` and not on `PhotoRig`: the same camera grades a
   * spotless pistol and a caked rifle differently.
   *
   * THIS IS A SECOND TAX, and knowingly so. `gunValue` already takes up to 95% off a dirty gun via
   * `1 - RUST_VALUE_LOSS * rust`; the photo takes up to `PHOTO_FOUL_LOSS` more off the shot itself.
   * The reason is that the two taxes land on different decisions. `gunValue` punishes SELLING a
   * dirty gun, which a player can learn to ignore by selling later; this punishes PHOTOGRAPHING one,
   * which is the step that produces the number they are chasing. It is also what makes the ORDER
   * matter — `gun.photo` is stored at the moment of the shot, so cleaning first and shooting second
   * scores higher than shooting first and cleaning second, and only the first order pays.
   *
   * Capped at a quarter (see `PHOTO_FOUL_LOSS`) because the run STARTS with every gun maximally
   * fouled and the cleaning bench is several rungs away: uncapped, this would make the first
   * photograph worthless rather than merely worse.
   */
  fouling?: number;
  /**
   * How the subject sits in the frame — coverage against its own opening framing, how much is
   * outside it, and how far off centre. Absent means "framed as well as it could be", which is
   * what a station with no subject in it should score rather than a framing of zero.
   */
  framing?: FramingInput;
}

export interface PhotoGrade {
  /** 0..1, what the engine stores as `gun.photo` */
  quality: number;
  /** the three separate failures, so the review screen can NAME what went wrong */
  blur: number;
  misfocus: number;
  /** 0..1, the worse of the two sides of the meter — dark or blown */
  exposureErr: number;
  /** signed stops at the moment of the shutter. Negative is under, positive is over. */
  stops: number;
  /**
   * The share of the shot the subject's filth cost, 0..1 — `PHOTO_FOUL_LOSS * fouling`.
   * Already a quality-loss fraction, so it ranks and floors alongside the others.
   */
  foulLoss: number;
  /** How badly the subject is framed, 0..1. See `framingError`. */
  framing: number;
  /** the frame was BRIGHT-side wrong, so the note can say "faster" rather than "slower" */
  blown: boolean;
  /** the tube was down at the shutter — the one exposure error no knob can answer */
  lightFailed: boolean;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Grade a shot.
 *
 * Three independent failures rather than one number, because the review screen has to tell the
 * player WHICH one they got wrong — "73%" with no reason is a slot machine, and a player who
 * cannot tell a smeared frame from a dark one cannot fix either.
 *
 * The four are: focus (a knob), motion smear (the shutter against the hand), exposure (the shutter
 * against the room), and the SUBJECT's filth (the one thing no control on this screen can touch).
 * Note that the SAME control drives two of the first three in opposite directions, which is the
 * whole trade — and the reason a tripod, which takes the tremor to zero, is an upgrade that costs
 * nothing else.
 */
export function gradeShot(inp: PhotoInputs, rig: PhotoRig): PhotoGrade {
  const misfocus = focusError(inp.focus, inp.subjectM);

  // NO `rig.sway` GATE, and that is a consequence of the smear becoming a measurement: the tripod
  // takes the TREMOR to zero, so the tremor stops contributing pixels, and the blur falls with it.
  // Gating here on top of that would also have switched off the smear from the player's OWN mouse
  // on a tripod — and a tripod does not freeze a pan, so it should not.
  const blur = motionSmear(inp.travelPx);

  // The room's light at the shutter, not its design light: a tube that drops out mid-exposure
  // starves the frame however the speed is set, and that is a hazard the player can WATCH and
  // wait out rather than a tax on every shot.
  const live = inp.liveLight ?? rig.light;
  const stops = exposureStops(inp.shutter, live);
  // Both sides of the meter are errors, and asymmetric on purpose: a real negative has a little
  // more latitude than a positive one before the frame is destroyed, so underexposure starts
  // biting later than overexposure does.
  const under = clamp01((-stops - 0.4) / 1.6);
  const over = clamp01((stops - 0.6) / 1.6);
  const exposureErr = Math.max(under, over);

  // THE FILTH OF THE THING BEING PHOTOGRAPHED, and it is the only failure on this screen the
  // player cannot fix with a control in front of them — the fix is to leave and scrub. Scaled to
  // `PHOTO_FOUL_LOSS` so it stays a nudge toward the cleaning bench rather than a second 95% tax.
  const fouling = Math.min(1, Math.max(0, inp.fouling ?? 0));
  const foulLoss = PHOTO_FOUL_LOSS * fouling;

  // AND HOW IT IS FRAMED — the one failure that is neither a knob nor the gear nor the gun's
  // condition, but the player's own composition. It is the term the request was about: points for
  // leaving the wall in the picture.
  const framing = framingError(inp.framing ?? { ratio: 1, crop: 0, off: 0 });

  const quality = clamp01(
    (1 - misfocus) * (1 - blur) * (1 - 0.85 * exposureErr) * (1 - foulLoss) * (1 - framing));
  // "Failed" is the deep part of the stutter specifically (below half the room's design light),
  // not any dip: a 26% ember costs some exposure but the player who sees it coming can wait.
  return { quality, blur, misfocus, exposureErr, foulLoss, framing, stops, blown: over > under,
    lightFailed: live < rig.light * 0.5 };
}

/**
 * A one-line diagnosis — the worst failure that is ACTUALLY big enough to have caused this, or
 * nothing when there is none to report.
 *
 * ⚠ IT CURRENTLY HAS NO READER IN THE UI. The review card dropped its status row in favour of the
 * per-attribute +/- list, so this is exercised by the tests and drawn by nothing. Kept because it
 * is still the correct diagnosis and the list is a different shape of answer (a named cause and
 * where to walk vs. a score per attribute) — but if nothing takes it back up, it should go.
 *
 * Player-facing prose, so it lives with the math that produced it rather than in a component
 * that would have to re-derive which term dominated.
 *
 * ⚠ This used to take `Math.max` over the three terms and print it as a verdict, which meant the
 * note fired whenever a term merely OUT-RANKED the others. A shot with a fifth of its quality gone
 * to misfocus was called OUT OF FOCUS while the viewfinder's mark called it sharp, and a near-perfect
 * frame with a hair of smear was called SMEARED. Every failure now has to clear `NOTE_FLOOR` before
 * it is allowed to be the reason, because a diagnosis the player cannot see or fix is worse than
 * none — it is a direction to turn a control that is already right.
 */
export function gradeNote(g: PhotoGrade): string {
  if (g.quality > 0.85) return '';
  // Ranked by magnitude, which is the same ranking by log-loss because every term is already
  // normalised to "fraction of this shot the failure costs" — a bigger term is always the bigger
  // contributor to a multiplicative quality.
  const named = [
    { k: 'focus', v: g.misfocus },
    { k: 'smear', v: g.blur },
    { k: 'fouling', v: g.foulLoss },
    { k: 'framing', v: g.framing },
    { k: 'exposure', v: g.exposureErr },
  ].filter((t) => t.v >= NOTE_FLOOR).sort((a, b) => b.v - a.v);
  // Nothing cleared the floor, so nothing is the cause. Saying nothing is the truth here: the value
  // bar reports that the shot is off, and inventing a culprit would be the bug this floor exists to
  // remove. (Bounded at the other end: with every term just under the floor, quality bottoms out
  // near 0.70, so this is a "70–85% with no single culprit" note and not a silent failure.)
  if (named.length === 0) return '';
  const worst = named[0].k;
  // Every note names the CONTROL, because "what went wrong" without "what to do" sends the player
  // back to the same knob they already turned.
  if (worst === 'focus') return 'OUT OF FOCUS — TURN THE RING';
  if (worst === 'smear') return 'SMEARED — FASTER SHUTTER';
  // Last of the fixable-sounding ones, because it is the one this screen cannot fix: the note has
  // to send the player OUT of the station, not to a knob in it.
  if (worst === 'fouling') return 'DIRTY GUN — CLEAN IT FIRST';
  // Same shape as the filth note: it sends the player somewhere the knob is not.
  if (worst === 'framing') return 'BAD FRAMING — FILL THE FRAME';
  // The light failing is not something the shutter can fix, so naming the shutter would send the
  // player to turn a control that cannot help. It outranks the exposure term and nothing else.
  if (g.lightFailed && g.exposureErr > 0.2) return 'THE LIGHT FAILED — WAIT FOR IT';
  return g.blown ? 'BLOWN OUT — FASTER SHUTTER' : 'TOO DARK — SLOWER SHUTTER';
}
// ---------------------------------------------------------------------------
// T78 — the delirium room layout. PURE, and nothing reads it yet.
// ---------------------------------------------------------------------------

/**
 * The room layout as a PERMUTATION: `slot -> index into ROOMS`.
 *
 * ⚠ INDICES, NOT NAMES, and that is deliberate. The room names live in the renderer's `ROOMS` table
 * because the geometry is theirs, and the engine cannot import from `src/render/` — so a layout
 * spelled in names would be a second copy of eight strings that can only drift. A permutation of
 * indices cannot drift, because there is nothing to copy.
 *
 * Identity is represented by `undefined`, not by an all-zeros array: an absent layout means "the map
 * is as built", and writing the identity permutation would make a save indistinguishable from a
 * moved one only by comparing contents rather than by asking whether anything happened at all.
 */
export type RoomLayout = number[] | undefined;

/**
 * Exchange two rooms' slots. An EXCHANGE, not a move — T78 §3 rules that contents never move between
 * rooms, and an exchange makes that true by construction: nothing is ever dropped, because no room
 * is ever placed into a slot that already holds one.
 *
 * Returns a NEW array. The engine's state is mutated in place everywhere else, but a layout is the
 * one thing a future undo or a "sleep restores the true map" would need the old value of, and
 * handing back a fresh array is what makes that possible without a clone at the call site.
 *
 * Out-of-range indices are refused rather than clamped: a layout built against a smaller `ROOMS`
 * should fail loudly here rather than silently swap the wrong two rooms.
 */
export function swapRoomPair(
  layout: RoomLayout,
  roomCount: number,
  a: number,
  b: number,
): number[] {
  if (!Number.isInteger(a) || !Number.isInteger(b)) throw new RangeError('room slots must be integers');
  if (a === b) throw new RangeError('a pair needs two different rooms');
  if (a < 0 || b < 0 || a >= roomCount || b >= roomCount) {
    throw new RangeError(`room slot out of range: ${a}, ${b} of ${roomCount}`);
  }
  const out = layout ? layout.slice() : Array.from({ length: roomCount }, (_, i) => i);
  const t = out[a];
  out[a] = out[b];
  out[b] = t;
  return out;
}

/**
 * Is this layout the identity, i.e. has anything actually moved?
 *
 * Used by anything that asks "did the map change" — a save check, a test, or the day-one question of
 * whether a delirious player's warehouse is still where they left it.
 */
export function layoutIsIdentity(layout: RoomLayout, roomCount: number): boolean {
  if (!layout) return true;
  if (layout.length !== roomCount) return false;
  for (let i = 0; i < roomCount; i++) if (layout[i] !== i) return false;
  return true;
}

/**
 * A room's footprint, as far as the pairing rule needs it.
 *
 * Deliberately structural (`width`/`depth` only, no coordinates) so this stays pure math and the
 * renderer's `ROOMS` rects are the only thing that knows where anything is.
 */
export interface RoomFootprint {
  width: number;
  depth: number;
}

/**
 * Which room pairs may legally exchange (T78 §8.2).
 *
 * ⚠ THE SEVEN ROOMS HAVE SEVEN DIFFERENT FOOTPRINTS, so "a slot" is not a place: dropping the
 * 14×10 Office into the 8×10 Photo footprint changes the building's OUTLINE. T54's option C assumes
 * slots modules can be dropped into and the current floor plan does not have them.
 *
 * The rule here is therefore conservative and honest about it: two rooms may exchange only if they
 * share a dimension, so the exchange keeps one axis of the building intact and the outline cannot
 * change. That is the strictest reading that still leaves any pairs at all — with the table as it
 * stands it admits Storage↔Loading Dock (both 12 wide) and Office↔Photo (both 10 deep), and nothing
 * else.
 *
 * ⚠ It is written as a RULE, not a hard-coded pair list, because the pair list is a property of the
 * floor plan and would go stale the moment a wall moves. When T78 §8.2 is settled — uniform slots,
 * tolerance, or contents-only — this function is the one that changes.
 */
export function roomsMayExchange(a: RoomFootprint, b: RoomFootprint): boolean {
  const sameWidth = Math.abs(a.width - b.width) < 1e-6;
  const sameDepth = Math.abs(a.depth - b.depth) < 1e-6;
  return sameWidth || sameDepth;
}

/**
 * The index of the room that must NEVER move.
 *
 * The main work room, because the Outside Place hangs off it and §4.8c rules the outside stays static
 * — a room may change the DOOR, never the map location it is anchored to. Passing -1 means "no room
 * is exempt", which is what a test wants, not what the game does.
 */
export const IMMUTABLE_ROOM_NAME = 'Main Work Room';

/**
 * Choose the pair to exchange, or null.
 *
 * Pure, and it refuses rather than guessing: every reason not to move is a return of null, because a
 * hallucination that relocates the wrong two rooms is worse than one that does not happen.
 *
 * `visible` is a set of room names the player can currently see into. T54 rules a room may only
 * change when the player cannot see inside or outside it, and that gate is CONTINUOUS rather than a
 * doorway crossing — so the caller supplies it and this only honours it. ⚠ It is a parameter and not
 * a computation here because visibility is the renderer's knowledge (camera, walls, leaves) and this
 * is app-layer pure math.
 *
 * @param names room names, index-aligned with the layout
 * @param footprints index-aligned with `names`
 */
export function pickRoomPair(
  names: readonly string[],
  footprints: readonly RoomFootprint[],
  visible: readonly string[],
  rng: () => number = Math.random,
): [number, number] | null {
  if (names.length !== footprints.length) return null;
  const seen = new Set(visible);
  const legal: [number, number][] = [];
  for (let i = 0; i < names.length; i++) {
    // The exempt room is excluded from BOTH sides of every pair, and a room the player can see is
    // excluded the same way — a pair is only legal if neither half may move.
    if (names[i] === IMMUTABLE_ROOM_NAME) continue;
    if (seen.has(names[i])) continue;
    for (let j = i + 1; j < names.length; j++) {
      if (names[j] === IMMUTABLE_ROOM_NAME) continue;
      if (seen.has(names[j])) continue;
      if (!roomsMayExchange(footprints[i], footprints[j])) continue;
      legal.push([i, j]);
    }
  }
  if (legal.length === 0) return null;
  return legal[Math.floor(rng() * legal.length)];
}
