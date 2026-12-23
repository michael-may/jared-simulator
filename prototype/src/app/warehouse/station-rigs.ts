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
 * The focus mark's three bands, cut from `focusError`'s OWN 0..1 range — the same number the lens
 * shader blurs by and the grade scores out of. A mark with its own threshold would be a second
 * opinion about one knob: it would say SHARP on the frame that was already going soft, and the
 * player would learn to distrust it exactly when they needed it.
 *
 * The cuts are at a third and two thirds because `quality` is LINEAR in misfocus
 * (`(1 - misfocus) * ...`), so those are the points where the shot itself is a third and two
 * thirds gone — the mark describes the photograph, not an opinion about it.
 *
 * ⚠ Unplaytested. A bracket that flips colour is a much smaller thing to get wrong than a smear
 * radius, but the middle band in particular is a guess: if it flickers between near and sharp while
 * the tremor moves the ring, widen the gap before moving the cuts.
 */
export const FOCUS_MARK_BANDS = [0.34, 0.67] as const;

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
 * The three are: focus (a knob), motion smear (the shutter against the hand), and exposure (the
 * shutter against the room). Note that the SAME control drives two of them in opposite directions,
 * which is the whole trade — and the reason a tripod, which takes the tremor to zero, is an
 * upgrade that costs nothing else.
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

  const quality = clamp01((1 - misfocus) * (1 - blur) * (1 - 0.85 * exposureErr));
  // "Failed" is the deep part of the stutter specifically (below half the room's design light),
  // not any dip: a 26% ember costs some exposure but the player who sees it coming can wait.
  return { quality, blur, misfocus, exposureErr, stops, blown: over > under,
    lightFailed: live < rig.light * 0.5 };
}

/**
 * A one-line diagnosis, worst failure first — or nothing when the shot is good.
 *
 * Player-facing prose, so it lives with the math that produced it rather than in a component
 * that would have to re-derive which term dominated.
 */
export function gradeNote(g: PhotoGrade): string {
  if (g.quality > 0.85) return '';
  const worst = Math.max(g.misfocus, g.blur, g.exposureErr);
  if (worst === g.misfocus) return 'OUT OF FOCUS';
  // The light failing is not something the shutter can fix, so naming the shutter would send the
  // player to turn a control that cannot help. It outranks the exposure term and nothing else.
  if (g.lightFailed && g.exposureErr > 0.2) return 'THE LIGHT FAILED — WAIT FOR IT';
  if (worst === g.blur) return 'SMEARED — FASTER SHUTTER';
  if (g.blown) return 'BLOWN OUT — FASTER SHUTTER';
  return 'TOO DARK — SLOWER SHUTTER';
}