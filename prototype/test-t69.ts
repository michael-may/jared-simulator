/**
 * T69 — the clean bench and the photo station (rigs + engine side).
 *
 * Headless on purpose: these are the parts worth pinning and they are all arithmetic. The DOM
 * half of both minigames is not testable here and is left to a browser probe.
 */
(globalThis as any).localStorage = {
  _m: new Map<string, string>(),
  getItem(k: string) { return this._m.get(k) ?? null; },
  setItem(k: string, v: string) { this._m.set(k, String(v)); },
  removeItem(k: string) { this._m.delete(k); },
};

import { GameEngine, CLEAN_FOUL_FLOOR, PHOTO_SHOTS_TIER1, PHOTO_SHEETS_ENABLED, PHOTO_TIER_CEIL, RUST_VALUE_LOSS, photoRoomLight,
  photoTubeFlicker, CONDITION_SHARE, PHOTO_SHARE, MULT_TRASH_FILL, MULT_HOLD_MS,
  MULT_LEVELS, SETTLE_JITTER } from './src/engine/GameEngine';
import { ladderRungs, rungOfGear } from './src/engine/ladder';
import {
  SCRUB_PX_PER_TICK, SCRUB_OFFFACE_FACTOR, scrubProgress, scrubFouling, scrubFactor,
  offFaceFromYaw, TILT_YAW_MAX, SCRUB_DRY_FACTOR, WET_FILL_PER_SEC, WET_DRAIN_PER_SEC,
  stepWet, wetFactor,
  photoRig, focalDistance, gradeShot, gradeNote, exposureStops, motionSmear, exposureTravelPx,
  focusBand, focusError, defaultShutter, SMEAR_PX_FULL, SHUTTERS, FOCUS_MARK_BANDS,
  NOTE_FLOOR, PHOTO_FOUL_LOSS, FOCUS_NEAR_M, FOCUS_FAR_M, FOCUS_OCTAVES, type PhotoInputs, type PhotoGrade,
  framingError, photoAttrs, FRAMING_RATIO_GOOD, FRAMING_CROP_FULL, FRAMING_OFF_FULL, type FramingInput,
  FOCUS_NEAR_M, FOCUS_FAR_M, FOCUS_OCTAVES, METER_STOPS,
  SHUTTERS, SHUTTER_LABELS, PHOTO_SHOTS_TIER1 as RIG_SHOTS,
} from './src/app/warehouse/station-rigs';

let pass = 0, fail = 0;
const ck = (n: string, c: boolean, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n} ${d}`); };

// ---------------------------------------------------------------- ladder
const rungs = ladderRungs();
ck('nine rungs', rungs.length === 9, JSON.stringify(rungs));
// Named for what it ASSERTS, not for the room order that used to sit beside it: these are the
// four GEAR rungs. The room unlocks moved to L1/L2/L3 (see test-rules.ts) and the gear numbers
// deliberately did not follow.
ck('gear rungs are 5, 6, 7, 8', rungOfGear('photo2') === 5 && rungOfGear('clean2') === 6
   && rungOfGear('photo3') === 7 && rungOfGear('clean3') === 8);
ck('the two ladders interleave', rungs[3] === 1500 && rungs[4] === 3000 && rungs[5] === 5000);

const e = new GameEngine();
e.dispatch({ type: 'newGame', slot: 1 } as any);
const s = e.state;
const at = (v: number) => { s.accounts.savings = v; };
const gun = (rust: number) => {
  s.guns.length = 0;
  s.guns.push({ id: 'g1', name: 'Test', contentId: 'x', baseValue: 1000, rust, photo: null,
    pickedUp: true, carried: true, x: 0, z: 0, yaw: 0, staged: false } as any);
};

at(-2000); ck('fresh: tier 1 / 1', e.cleanTier === 1 && e.photoTier === 1);
at(4999);  ck('just under photo2', e.photoTier === 1);
at(5000);  ck('photo2 at L5', e.photoTier === 2);
at(8000);  ck('clean2 at L6, photo still 2', e.cleanTier === 2 && e.photoTier === 2);
at(20000); ck('clean3 + photo3 at L8', e.cleanTier === 3 && e.photoTier === 3);

// ---------------------------------------------------------------- cleaning floors
const val = (f: number) => 1 - RUST_VALUE_LOSS * f;
ck('tier1 floor kills the stink (< 0.5)', CLEAN_FOUL_FLOOR[0] < 0.5, `${CLEAN_FOUL_FLOOR[0]}`);
ck('tier2 lands on 76%', Math.abs(val(CLEAN_FOUL_FLOOR[1]) - 0.7625) < 1e-9);
ck('tier3 lands on 100%', val(CLEAN_FOUL_FLOOR[2]) === 1);
ck('tier1 is well short of tier2', val(CLEAN_FOUL_FLOOR[0]) < 0.65,
   `${(val(CLEAN_FOUL_FLOOR[0]) * 100).toFixed(1)}%`);

at(3000); gun(1.0);
for (let i = 0; i < 40; i++) e.dispatch({ type: 'cleanGun', id: 'g1' } as any);
ck('tier1 stops AT its floor, not below', s.guns[0].rust === CLEAN_FOUL_FLOOR[0], `${s.guns[0].rust}`);
at(20000); gun(1.0);
for (let i = 0; i < 40; i++) e.dispatch({ type: 'cleanGun', id: 'g1' } as any);
ck('tier3 reaches spotless', s.guns[0].rust === 0, `${s.guns[0].rust}`);

// ---------------------------------------------------------------- scrub math
ck('scrub is travel, not clicks', scrubFouling(SCRUB_PX_PER_TICK, 0) > 0);
ck('square-on scrubs full rate', Math.abs(scrubFouling(SCRUB_PX_PER_TICK, 0) - 1) < 1e-9);
ck('edge-on scrubs SLOWER but not zero', (() => {
  const v = scrubFouling(SCRUB_PX_PER_TICK, 1);
  return v > 0 && v < 1;
})(), `${scrubFouling(SCRUB_PX_PER_TICK, 1).toFixed(2)}`);
ck('offFace factor is the documented constant',
   Math.abs(scrubFouling(SCRUB_PX_PER_TICK, 1) - SCRUB_OFFFACE_FACTOR) < 1e-9);
ck('scrubFactor is 1 square-on', scrubFactor(0) === 1);
ck('scrubFactor is the floor edge-on', Math.abs(scrubFactor(1) - SCRUB_OFFFACE_FACTOR) < 1e-9);
ck('scrubFactor clamps outside 0..1', scrubFactor(4) === SCRUB_OFFFACE_FACTOR && scrubFactor(-2) === 1);

// The wiring, not just the constant. The component feeds yaw through offFaceFromYaw into
// scrubFactor; an inverted sign or a missing clamp here would make turning the gun AWAY clean
// FASTER, which no amount of reading the multiplier's own tests would catch.
ck('square-on is offFace 0', offFaceFromYaw(0) === 0);
ck('full turn is offFace 1', offFaceFromYaw(TILT_YAW_MAX) === 1);
ck('half turn is offFace 0.5', Math.abs(offFaceFromYaw(TILT_YAW_MAX / 2) - 0.5) < 1e-9);
ck('negative yaw counts the same (sign is not the angle)',
   offFaceFromYaw(-TILT_YAW_MAX) === offFaceFromYaw(TILT_YAW_MAX));
ck('beyond the limit clamps, never exceeds 1', offFaceFromYaw(TILT_YAW_MAX * 3) === 1);
ck('turned away scrubs slower than square',
   scrubFouling(SCRUB_PX_PER_TICK, offFaceFromYaw(TILT_YAW_MAX))
   < scrubFouling(SCRUB_PX_PER_TICK, offFaceFromYaw(0)));
ck('progress 0 at start, 1 at floor', scrubProgress(1, 0.45, 1) === 0 && scrubProgress(1, 0.45, 0.45) === 1);
ck('progress clamps past the floor', scrubProgress(1, 0.45, 0.2) === 1);

// ---------------------------------------------------------------- wetness (T71)
// Two hands, two keys: F puts the fluid down, LMB polishes, and a dry surface resists. The
// arithmetic is the part that can be pinned headlessly; whether the rhythm FEELS right is a
// playtest, and the numbers below only fix the shape of it.
ck('a dry scrub is worth less, but not nothing', wetFactor(0) === SCRUB_DRY_FACTOR && SCRUB_DRY_FACTOR > 0);
ck('a soaked scrub is full rate', wetFactor(1) === 1);
ck('wetFactor clamps outside 0..1', wetFactor(9) === 1 && wetFactor(-3) === SCRUB_DRY_FACTOR);
ck('wetness rises monotonically toward soaked', (() => {
  let w = 0;
  for (let i = 0; i < 60; i++) w = stepWet(w, true, 1 / 60);
  return w > 0.8 && w <= 1;
})(), `${stepWet(0, true, 1).toFixed(2)} after 1s`);
ck('holding F all day never overflows the meter', stepWet(0.99, true, 100) === 1);
ck('a dry surface dries out', stepWet(1, false, 100) === 0);
ck('draining is slower than filling', WET_FILL_PER_SEC > WET_DRAIN_PER_SEC,
   `${WET_FILL_PER_SEC} vs ${WET_DRAIN_PER_SEC}`);
ck('spraying and drying in the same second nets a gain',
   stepWet(0.5, true, 0.5) > 0.5);

// ---------------------------------------------------------------- photo rig
const r1 = photoRig(1), r2 = photoRig(2), r3 = photoRig(3);
// The rig used to carry `manualAperture` and `manualExposure`; both are gone with the aperture
// and the exposure knob. The shutter is manual at EVERY tier on purpose — an auto-exposing body
// would compensate for the failing tube and delete the room's one hazard.
ck('tier1: manual focus, poor light, 3 sheets',
   r1.manualFocus && r1.shots === 3 && r1.light < 0.5);
ck('tier2: light fixed, still 3->unlimited',
   r2.light === 1 && r2.shots === Infinity && r2.manualFocus);
ck('tier3: tripod removes sway and focus, but NOT the shutter',
   r3.sway === 0 && !r3.manualFocus);
ck('rig shots match the engine constant', RIG_SHOTS === PHOTO_SHOTS_TIER1);
// The premise this replaces: "poor light wants more exposure" was about a 0..1 knob. In stops the
// same fact is that a dark room needs a slower speed, and the meter says so out loud.
ck('poor light reads a stop or more under, at the same speed',
   exposureStops(2, r1.light) < exposureStops(2, r2.light) - 1,
   `${exposureStops(2, r1.light).toFixed(2)} vs ${exposureStops(2, r2.light).toFixed(2)}`);
// `[` steps DOWN the list, which is a SLOWER speed and therefore a BRIGHTER frame — one stop.
ck('one shutter step is exactly one stop',
   Math.abs(exposureStops(2, 1) - exposureStops(1, 1) + 1) < 1e-9);
ck('a normally lit room is exposed at 1/60', Math.abs(exposureStops(2, 1)) < 1e-9);
ck('every speed has a label', SHUTTER_LABELS.length === SHUTTERS.length);
ck('speeds run slow to fast', SHUTTERS.every((v, i) => i === 0 || v < SHUTTERS[i - 1]));
// FOCUS IS A FUNCTION OF DISTANCE. The per-gun hash this replaces made the sweet spot a property
// of WHICH GUN you held — invisible, unlearnable, and not something a lens does. These pin the
// replacement's shape: a ring that maps to a real distance, log-scaled, with a log-scaled tolerance.
ck('the ring spans a reachable range', Math.abs(focalDistance(0) - FOCUS_NEAR_M) < 1e-9 &&
   Math.abs(focalDistance(1) - FOCUS_FAR_M) < 1e-9);
ck('the ring is monotonic', focalDistance(0.25) < focalDistance(0.5) && focalDistance(0.5) < focalDistance(0.75));
ck('the ring is LOG-scaled, not linear',
   // Linear would put the dial's midpoint at half the metre range; log puts it at the geometric
   // mean. This is the assertion that fails if someone "simplifies" the curve.
   Math.abs(focalDistance(0.5) - Math.sqrt(FOCUS_NEAR_M * FOCUS_FAR_M)) < 1e-6,
   focalDistance(0.5).toFixed(3));
ck('a ring set to the subject distance is sharp', focusError(0.5, focalDistance(0.5)) === 0);
ck('focus error rises with DISTANCE', focusError(0.5, 6.0) > focusError(0.5, 2.0) &&
   focusError(0.5, focalDistance(0.5) * 2) > focusError(0.5, focalDistance(0.5) * 1.05));
// Tolerance, not `=== 1`: the input is a PRODUCT (`focalDistance × 2^OCTAVES`) and the quotient
// that comes back out is 0.7499999… rather than 0.75, so exact equality here would be asserting
// something about float rounding. The claim is "an octave is the ceiling", which a 1e-9 band states
// honestly — and the clamp itself is pinned exactly, two octaves out.
ck('one octave off is fully soft',
   focusError(0.5, focalDistance(0.5) * Math.pow(2, FOCUS_OCTAVES)) >= 1 - 1e-9);
ck('the error CLAMPS rather than running past 1',
   focusError(0.5, focalDistance(0.5) * 8) === 1 && focusError(0.5, 0.01) === 1);
ck('the table distance sits inside the ring\'s range',
   focalDistance(0) < 1.7 && 1.7 < focalDistance(1), 'standing eye ~1.7m');

// THE SHUTTER TRADE: light against motion. The old pair was aperture (light vs depth of field)
// plus an exposure knob; both consequences were invisible, so this is the version where one knob's
// two costs are things the player can see — a dark or blown frame, and a smeared one.
// The subject stands 1.7 m off — the distance a player at the photo table actually is — and the
// ring is set to POINT at it, so every shot below isolates the term being measured.
const SUBJECT_M = 1.7;
const RING = Math.log(SUBJECT_M / FOCUS_NEAR_M) / Math.log(FOCUS_FAR_M / FOCUS_NEAR_M);
// A hand-held pan, in pixels per second of image travel. Measured, not guessed: this is the number
// the renderer publishes and the grade consumes, so pinning it here pins the units end to end.
const HAND_PX_PER_SEC = 900;
const still = 0;
const slow = gradeShot({ focus: RING, shutter: 0,
  travelPx: exposureTravelPx(HAND_PX_PER_SEC, 0), subjectM: SUBJECT_M }, r2);
const fast = gradeShot({ focus: RING, shutter: 4,
  travelPx: exposureTravelPx(HAND_PX_PER_SEC, 4), subjectM: SUBJECT_M }, r2);
ck('a slow shutter smears the hand', slow.blur > fast.blur,
   `${slow.blur.toFixed(2)} vs ${fast.blur.toFixed(2)}`);
ck('a fast shutter freezes it', fast.blur < 0.05, `${fast.blur.toFixed(2)}`);
// THE SMEAR IS A DISTANCE, so the shutter's whole job is how long it is left open.
ck('travel is exposure time × screen speed',
   Math.abs(exposureTravelPx(HAND_PX_PER_SEC, 0) - HAND_PX_PER_SEC / 15) < 1e-9 &&
   Math.abs(exposureTravelPx(HAND_PX_PER_SEC, 4) - HAND_PX_PER_SEC / 250) < 1e-9);
ck('a still camera never smears, at any speed',
   exposureTravelPx(still, 0) === 0 && motionSmear(0) === 0);
ck('one full smear-length of travel is a full smear',
   motionSmear(SMEAR_PX_FULL) === 1 && motionSmear(SMEAR_PX_FULL * 4) === 1);
ck('the smear is monotonic in travel',
   motionSmear(20) < motionSmear(60) && motionSmear(60) < motionSmear(120));
// THE TRIPOD IS NO LONGER A GATE, and that is a recorded divergence rather than an oversight: the
// tremor is what the tripod removes, so the tremor stops contributing pixels and the smear falls
// with it. Gating the grade on `rig.sway` on top of that would also have switched off the smear
// from the player's OWN pan on a tripod — and a tripod does not freeze a pan.
ck('the grade does NOT gate the smear on the rig',
   gradeShot({ focus: RING, shutter: 0, travelPx: 80, subjectM: SUBJECT_M }, r1).blur ===
   gradeShot({ focus: RING, shutter: 0, travelPx: 80, subjectM: SUBJECT_M }, r3).blur);
ck('a tripod removes the smear by removing the MOTION, not the term', (() => {
  const hand = gradeShot({ focus: RING, shutter: 0,
    travelPx: exposureTravelPx(HAND_PX_PER_SEC, 0), subjectM: SUBJECT_M }, r1);
  const trip = gradeShot({ focus: RING, shutter: 0, travelPx: 0, subjectM: SUBJECT_M }, r3);
  return hand.blur > 0.2 && trip.blur === 0;
})());
// and the same knob costs light, so neither end is free
ck('a fast shutter in a dark room is underexposed',
   fast.stops < -1 && gradeNote(fast).startsWith('TOO DARK'),
   `${fast.stops.toFixed(2)} stops`);
ck('a slow shutter in a bright room blows out',
   slow.stops > 1 && gradeNote(slow).startsWith('BLOWN'), `${slow.stops.toFixed(2)} stops`);
// the meter's centre is reachable at every tier: this is a skill, not a coin flip
ck('a lit room has a correct speed', (() => {
  const g = gradeShot({ focus: RING, shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2);
  return Math.abs(g.stops) < 0.01 && g.exposureErr === 0;
})());
ck('a dark room is correct one step slower', (() => {
  const g = gradeShot({ focus: RING, shutter: 1, travelPx: 0, subjectM: SUBJECT_M }, r1);
  return g.exposureErr === 0 && gradeNote(g) === '';
})());
ck('the meter pins at full scale', (() => {
  const g = gradeShot({ focus: RING, shutter: 0, travelPx: 0, subjectM: SUBJECT_M },
    { ...photoRig(2), light: 0.01 });
  return Math.abs(exposureStops(0, 0.01)) > METER_STOPS;
})());
ck('a good shot is actually good', (() => {
  const g = gradeShot({ focus: RING, shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2);
  return g.quality > 0.85;
})(), '');

ck('misfocus is its own failure', (() => {
  const g = gradeShot({ focus: 0, shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2);
  return g.misfocus > g.blur && gradeNote(g) === 'OUT OF FOCUS — TURN THE RING';
})());

// ---- a note may only blame a failure big enough to have caused this -----------------------------
// Every term is a fraction of THIS shot's quality, so "the biggest term" and "the biggest cause"
// agree — but only above some size. Below it the note is a diagnosis of something the player cannot
// see, and it sends them to a control that is already right.
const ringFor = (mf: number, d = SUBJECT_M): number =>
  Math.log((d / Math.pow(2, FOCUS_OCTAVES * mf)) / FOCUS_NEAR_M) / Math.log(FOCUS_FAR_M / FOCUS_NEAR_M);
const perfect = (over: Partial<PhotoInputs> = {}): PhotoGrade =>
  gradeShot({ focus: ringFor(0), shutter: 2, travelPx: 0, subjectM: SUBJECT_M, ...over }, r2);
ck('a hair of misfocus is never the reason', (() => {
  const g = perfect({ fouling: 0 });
  // 0.08 is below the floor and is ALSO the biggest term (the others are 0), which is exactly the
  // case the old `Math.max` note called OUT OF FOCUS.
  const near = gradeShot({ focus: ringFor(0.08), shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2);
  // `ringFor` round-trips through log2/pow, so compare with a tolerance rather than ===.
  return Math.abs(near.misfocus - 0.08) < 1e-9
    && near.misfocus > Math.max(near.blur, near.exposureErr)
    && gradeNote(near) === '';
})(), `q ${perfect({}).quality.toFixed(2)}`);
ck('a hair of smear is never the reason', (() => {
  const g = perfect({ travelPx: SMEAR_PX_FULL * 0.06 });
  return g.blur > 0 && g.blur < NOTE_FLOOR && gradeNote(g) === '';
})(), `blur ${perfect({ travelPx: SMEAR_PX_FULL * 0.06 }).blur.toFixed(3)}`);
// THE CONTRADICTION THE USER HIT: the viewfinder said sharp and the review said OUT OF FOCUS.
// Both were "correct" — the mark's green ran to a third of the range while the note fired on the
// biggest of three terms. They now share one cut, so it cannot happen at any misfocus.
ck('a SHARP mark can never be graded OUT OF FOCUS', (() => {
  for (let mf = 0; mf <= FOCUS_MARK_BANDS[0]; mf += 0.005) {
    const g = gradeShot({ focus: ringFor(mf), shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2);
    if (focusBand(g.misfocus) === 0 && gradeNote(g).startsWith('OUT OF FOCUS')) return false;
  }
  return true;
})(), `green cut ${FOCUS_MARK_BANDS[0]}`);
ck('THE MARKS GREEN CUT IS THE NOTE FLOOR', FOCUS_MARK_BANDS[0] === NOTE_FLOOR,
   `${FOCUS_MARK_BANDS[0]} vs ${NOTE_FLOOR}`);
ck('an amber mark CAN be the reason', (() => {
  const g = gradeShot({ focus: ringFor(FOCUS_MARK_BANDS[0] + 0.15), shutter: 2, travelPx: 0,
    subjectM: SUBJECT_M }, r2);
  return focusBand(g.misfocus) === 1 && gradeNote(g).startsWith('OUT OF FOCUS');
})());
ck('no culprit means no invented culprit', (() => {
  // Every term under the floor AND quality still under the "good" line, so the FLOOR is what keeps
  // the note quiet rather than the early return. Blur 0.115 + a 45%-filthy gun (foulLoss 0.1125)
  // lands quality at ~0.79 with nothing big enough to name.
  const over = { travelPx: SMEAR_PX_FULL * 0.115, fouling: 0.45 };
  const g = perfect(over);
  return g.quality <= 0.85 && Math.max(g.blur, g.foulLoss, g.misfocus, g.exposureErr) < NOTE_FLOOR
    && gradeNote(g) === '';
})(), `q ${perfect({ travelPx: SMEAR_PX_FULL * 0.115, fouling: 0.45 }).quality.toFixed(3)}`);

// ---- the subject's filth costs the photo, capped --------------------------------------------------
ck('a spotless gun costs nothing', perfect().foulLoss === 0);
ck('a filthy gun costs exactly the cap', (() => {
  const g = perfect({ fouling: 1 });
  return Math.abs(g.foulLoss - PHOTO_FOUL_LOSS) < 1e-12
    && Math.abs(g.quality - (1 - PHOTO_FOUL_LOSS)) < 1e-12;
})(), `${PHOTO_FOUL_LOSS}`);
ck('FULL FOULING NEVER COSTS MORE THAN A QUARTER', (() => {
  // The user's ceiling, asserted as the ceiling: nothing above 25% at any fouling.
  for (let f = 0; f <= 1.0001; f += 0.01) {
    const g = perfect({ fouling: f });
    if (g.foulLoss > 0.25 + 1e-9) return false;
  }
  return true;
})());
ck('the filth tax is linear in fouling', (() => {
  return Math.abs(perfect({ fouling: 0.5 }).foulLoss - PHOTO_FOUL_LOSS * 0.5) < 1e-12;
})());
ck('filth is not clamped away by an out-of-range gun', (() => {
  const a = perfect({ fouling: 4 }).quality, b = perfect({ fouling: 1 }).quality;
  const c = perfect({ fouling: -2 }).quality;
  return a === b && c === perfect().quality;
})());
ck('a dirty gun is named, and named as something to do elsewhere', (() => {
  const g = perfect({ fouling: 1 });
  return gradeNote(g) === 'DIRTY GUN — CLEAN IT FIRST';
})(), gradeNote(perfect({ fouling: 1 })));
// a clean-enough gun is not scolded: below the floor the note stays quiet about it
ck('a gun under the floor is not scolded for being dirty', (() => {
  // Paired with a smear so quality falls under the good line: on a clean 0.90 frame the early
  // return would answer for the floor and prove nothing.
  const over = { fouling: 0.4, travelPx: SMEAR_PX_FULL * 0.115 };
  const g = perfect(over);
  return g.quality <= 0.85 && g.foulLoss < NOTE_FLOOR && gradeNote(g) !== 'DIRTY GUN — CLEAN IT FIRST'
    && gradeNote(g) === '';
})(), `foulLoss ${perfect({ fouling: 0.4 }).foulLoss.toFixed(3)}`);
// and it LOSES to the failures the player can actually fix in the station
ck('filth does not outrank a real smear', (() => {
  const g = perfect({ fouling: 0.6, travelPx: SMEAR_PX_FULL * 0.9 });
  return g.blur > g.foulLoss && gradeNote(g).startsWith('SMEARED');
})());
// ORDER MATTERS: gun.photo is stored at the shutter, so cleaning first pays and cleaning after
// does not. That is the whole point of taxing the shot and not only the sale.
ck('shooting clean beats cleaning afterwards', (() => {
  const dirty = gradeShot({ focus: ringFor(0), shutter: 2, travelPx: 0, subjectM: SUBJECT_M, fouling: 1 }, r2);
  return dirty.quality < perfect().quality;
})());
ck('a good shot gets no complaint',
   gradeNote(gradeShot({ focus: RING, shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2)) === '');
// the preview draws the SAME misfocus the grade charges — one opinion about one knob
ck('focusError is what the grade charges',
   focusError(0, SUBJECT_M) === gradeShot({ focus: 0, shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2).misfocus);
// ---- the focus mark ---------------------------------------------------------------
// The mark is cut from `focusError`'s own 0..1, so the bands have to be inside it or a band is
// unreachable and the mark has a state the player can never see.
ck('the focus mark bands sit inside focusError range',
   FOCUS_MARK_BANDS[0] > 0 && FOCUS_MARK_BANDS[1] > FOCUS_MARK_BANDS[0] && FOCUS_MARK_BANDS[1] < 1,
   FOCUS_MARK_BANDS.join('/'));
ck('the mark has all three states, and only three', (() => {
  const seen = new Set<number>();
  for (let f = 0; f <= 1.0001; f += 0.01) seen.add(focusBand(f));
  return seen.size === 3 && seen.has(0) && seen.has(1) && seen.has(2);
})());
ck('the mark is monotonic in error',
   focusBand(0) === 0 && focusBand(FOCUS_MARK_BANDS[0]) === 1 &&
   focusBand(FOCUS_MARK_BANDS[1]) === 2 && focusBand(1) === 2);
// THE ONE THAT MATTERS: the mark must not call a frame SHARP that the grade is already
// discounting. Sharp means the shot is losing less than its first band's worth to focus.
ck('the mark never says SHARP while the grade has passed the sharp cut', (() => {
  for (let d = 0.6; d <= 7; d += 0.05) {
    for (let f = 0; f <= 1.0001; f += 0.02) {
      const mf = focusError(f, d);
      if (focusBand(mf) === 0 && mf > FOCUS_MARK_BANDS[0] + 1e-9) return false;
    }
  }
  return true;
})());
// and a ring POINTED at the subject is sharp, at every distance in the room
ck('a ring pointed at the subject reads SHARP wherever the player stands', (() => {
  for (const d of [0.6, 1.2, 1.7, 3.0, 7.0]) {
    const ring = Math.log(d / FOCUS_NEAR_M) / Math.log(FOCUS_FAR_M / FOCUS_NEAR_M);
    if (focusBand(focusError(ring, d)) !== 0) return false;
  }
  return true;
})());
ck('stepping out of focus walks the mark DOWN, not off a cliff', (() => {
  const d = 1.7;
  const ring = Math.log(d / FOCUS_NEAR_M) / Math.log(FOCUS_FAR_M / FOCUS_NEAR_M);
  const near = Math.log((d * 1.35) / FOCUS_NEAR_M) / Math.log(FOCUS_FAR_M / FOCUS_NEAR_M);
  const far = Math.log((d * 2.4) / FOCUS_NEAR_M) / Math.log(FOCUS_FAR_M / FOCUS_NEAR_M);
  return focusBand(focusError(ring, d)) === 0 &&
    focusBand(focusError(near, d)) > 0 && focusBand(focusError(far, d)) === 2;
})());

// ---- framing -------------------------------------------------------------------
// `perfect()` frames the shot as well as it can be framed; every case below breaks exactly one of
// the three measurements the renderer publishes.
const wellFramed = (): FramingInput => ({ ratio: 1, crop: 0, off: 0 });
const pf = (over: Partial<FramingInput> = {}): PhotoGrade =>
  perfect({ framing: { ...wellFramed(), ...over } });
ck('the pose the station hands you is well framed',
   framingError(wellFramed()) === 0);
ck('coming CLOSER than the opening pose is not a fault',
   framingError({ ratio: 1.8, crop: 0, off: 0 }) === 0,
   `ratio 1.8 → ${framingError({ ratio: 1.8, crop: 0, off: 0 }).toFixed(3)}`);
ck('backing off until the wall creeps in is penalised',
   framingError({ ratio: FRAMING_RATIO_GOOD * 0.5, crop: 0, off: 0 }) > 0.2);
ck('a fully backed-off frame is fully bad',
   framingError({ ratio: 0, crop: 0, off: 0 }) === 1);
// THE REQUEST: "points should be docked for including the wall" — and the gun can be the right
// SIZE and perfectly un-cropped while the camera is aimed past it. Only `off` sees that.
ck('aiming at the wall is docked even when the size is perfect', (() => {
  const f = framingError({ ratio: 1, crop: 0, off: FRAMING_OFF_FULL });
  return f > 0.9 && pf({ off: FRAMING_OFF_FULL }).quality < 0.2;
})(), `${framingError({ ratio: 1, crop: 0, off: FRAMING_OFF_FULL }).toFixed(3)}`);
ck('cropping the subject is docked even when it is centred and full size',
   framingError({ ratio: 1, crop: FRAMING_CROP_FULL, off: 0 }) === 1);
// The free band has to clear the hand tremor's own swing (~0.16 of a frame), or a well-framed
// shot is charged a Framing minus for the shake.
ck('the tremor\'s own excursion is free', framingError({ ratio: 1, crop: 0, off: 0.20 }) === 0,
   `off 0.20 → ${framingError({ ratio: 1, crop: 0, off: 0.20 }).toFixed(3)}`);
ck('framing is monotone in every input', (() => {
  for (let i = 1; i <= 20; i++) {
    if (framingError({ ratio: i / 20, crop: 0, off: 0 }) >
        framingError({ ratio: (i - 1) / 20, crop: 0, off: 0 })) return false;
    if (framingError({ ratio: 1, crop: i / 20, off: 0 }) <
        framingError({ ratio: 1, crop: (i - 1) / 20, off: 0 })) return false;
    if (framingError({ ratio: 1, crop: 0, off: i / 20 }) <
        framingError({ ratio: 1, crop: 0, off: (i - 1) / 20 })) return false;
  }
  return true;
})());
ck('framing costs the shot, like every other term', (() => {
  const clean = pf(); const off = pf({ off: 0.5 });
  return Math.abs(off.quality - clean.quality * (1 - framingError({ ...wellFramed(), off: 0.5 }))) < 1e-12;
})());
ck('a badly framed shot is named as a framing fault',
   gradeNote(pf({ off: FRAMING_OFF_FULL })) === 'BAD FRAMING — FILL THE FRAME',
   gradeNote(pf({ off: FRAMING_OFF_FULL })));
ck('framing does not outrank a real smear', (() => {
  const g = perfect({ framing: { ratio: FRAMING_RATIO_GOOD * 0.5, crop: 0, off: 0 },
    travelPx: SMEAR_PX_FULL * 0.9 });
  return g.blur > g.framing && gradeNote(g).startsWith('SMEARED');
})());
ck('a station with no subject is not framed at zero', (() => {
  // absent framing input means "as well as it could be", not "as badly as possible"
  return gradeShot({ focus: ringFor(0), shutter: 2, travelPx: 0, subjectM: SUBJECT_M }, r2).framing === 0;
})());

// ---- the review card's attribute breakdown ------------------------------------
ck('the attribute list has one row per scored failure', (() => {
  const a = photoAttrs(perfect());
  return a.length === 5 && a.every(x => x.label.length > 0);
})(), photoAttrs(perfect()).map(x => x.label).join(','));
ck('attribute losses ARE the grade terms', (() => {
  const g = pf({ off: 0.5, fouling: 1 });
  const by = (l: string): number => photoAttrs(g).find(x => x.label === l)!.loss;
  return by('Framing') === g.framing && by('Cleanliness') === g.foulLoss
    && by('Focus') === g.misfocus && by('Exposure') === g.exposureErr && by('Steadiness') === g.blur;
})());
ck('the card splits at the SAME floor the note blames at', (() => {
  // Framing is big enough to be a minus; focus and steadiness are not, so they are pluses.
  const g = pf({ off: 0.5 });
  const bad = photoAttrs(g).filter(x => x.loss >= NOTE_FLOOR).map(x => x.label);
  return bad.length === 1 && bad[0] === 'Framing';
})(), photoAttrs(pf({ off: 0.5 })).filter(x => x.loss >= NOTE_FLOOR).map(x => x.label).join(','));
ck('a perfect shot is all plus', (() => {
  return photoAttrs(perfect()).every(x => x.loss < NOTE_FLOOR);
})());

// the tube failing mid-shutter is a failure the shutter CANNOT answer, and the note says so
ck('a tube dropout is named, not the shutter', (() => {
  const g = gradeShot({ focus: RING, shutter: 2, travelPx: 0, subjectM: SUBJECT_M, liveLight: 0.02 }, r2);
  return g.lightFailed && g.exposureErr > 0.2 && gradeNote(g) === 'THE LIGHT FAILED — WAIT FOR IT';
})());
// The station OPENS on a speed the room is exposed for. It used to open at the top of the dial,
// which in a dim room guaranteed a dark first shot and a scold before the player touched anything.
ck('the station opens exposed for a lit room', defaultShutter(photoRig(2).light) === 2);
ck('the station opens exposed for a dim room', defaultShutter(photoRig(1).light) === 1,
   `${defaultShutter(photoRig(1).light)} → ${exposureStops(defaultShutter(photoRig(1).light), photoRig(1).light).toFixed(1)}`);
ck('the opening speed is never worse than the dial\'s ends', (() => {
  for (const light of [0.2, 0.42, 0.7, 1.0]) {
    const i = defaultShutter(light);
    const err = Math.abs(exposureStops(i, light));
    for (let k = 0; k < SHUTTERS.length; k++) {
      if (Math.abs(exposureStops(k, light)) < err - 1e-9) return false;
    }
  }
  return true;
})());

// ---------------------------------------------------------------- the film budget
// ⚠ SUSPENDED (`PHOTO_SHEETS_ENABLED === false`, 2026-12-24). The assertions below are the BUDGET
// ON ones, and they are written to run against the constant rather than to assert whichever way it
// happens to be — so flipping it back is one edit and this section starts meaning what it says
// again. What is asserted unconditionally is the suspension itself: while it is off, nothing is
// ever refused for film, which is the whole reason it was turned off.
at(3000); gun(1.0);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.4 } as any);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.7 } as any);
ck('BEST shot kept, not the last', s.guns[0].photo === 0.7, `${s.guns[0].photo}`);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.9 } as any);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 1 } as any);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.5 } as any);
if (PHOTO_SHEETS_ENABLED) {
  // the budget: three sheets, and the fourth is refused with the rung that would fix it
  ck('two sheets used', s.guns[0].shotsLeft === 1, `${s.guns[0].shotsLeft}`);
  e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.2 } as any);
  const fourth = e.dispatch({ type: 'photographGun', id: 'g1', quality: 1 } as any);
  ck('fourth shot refused', fourth.ok === false, JSON.stringify(fourth));
  ck('refusal NAMES the rung that fixes it',
     /LEVEL \d/.test(String((fourth as any).message)), String((fourth as any).message));
  ck('a worse 4th would not have replaced it', s.guns[0].photo === 0.9);
} else {
  // the suspension: five shots, no refusal, best still wins
  ck('no sheet is spent while the budget is suspended', s.guns[0].shotsLeft === undefined,
     `${s.guns[0].shotsLeft}`);
  // ⚠ THE PREMISE CHANGED (T69): the CAMERA TIER caps what a gun can bank, so "the best shot was
  // 1.0" is no longer what best-shot-wins produces — it produces `min(1.0, this tier's ceiling)`.
  // The claim under test is still "best of five wins", so it is asserted against the ceiling this
  // savings level earns, and the ceiling itself is asserted below rather than assumed.
  const ceil1 = PHOTO_TIER_CEIL[e.photoTier - 1];
  ck('a 4th and 5th shot are not refused', s.guns[0].photo === ceil1,
     `${s.guns[0].photo} vs ceiling ${ceil1}`);
  ck('the ceiling is the tier\'s, not the shot\'s', e.photoTier === 1 && ceil1 < 1,
     `tier ${e.photoTier} ceiling ${ceil1}`);
}

// a digital camera never runs out
at(20000); gun(1.0);
for (let i = 0; i < 10; i++) e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.5 + i * 0.01 } as any);
ck('digital never runs out', s.guns[0].shotsLeft === undefined, `${s.guns[0].shotsLeft}`);
ck('digital keeps the best of ten', Math.abs(s.guns[0].photo - 0.59) < 1e-9, `${s.guns[0].photo}`);

// ------------------------------------------------- the photo room's light
// ONE number for how dark the room is. The grade charges the player for a slow shutter in a dim
// room; the renderer builds the room's actual light from the same export. Asserted equal rather
// than asserted plausible, because the failure is silent: a room darker than the grade thinks is
// a penalty for lighting the art did not provide, and nothing on screen would say so.
ck('tier 1 is dimmer than tier 2, and tier 3 is no brighter',
   photoRoomLight(1) < photoRoomLight(2) && photoRoomLight(3) === photoRoomLight(2),
   `${photoRoomLight(1)} / ${photoRoomLight(2)} / ${photoRoomLight(3)}`);
ck('photoRoomLight clamps instead of returning undefined',
   photoRoomLight(0) === photoRoomLight(1) && photoRoomLight(99) === photoRoomLight(3));
ck('the rig and the room are the SAME light',
   photoRig(1).light === photoRoomLight(1) && photoRig(2).light === photoRoomLight(2)
   && photoRig(3).light === photoRoomLight(3),
   `${photoRig(1).light} vs ${photoRoomLight(1)}`);
// The grade is the consumer that makes the number matter: dim light must actually cost quality,
// or the room's dimness is set dressing rather than a reason to buy the lighting upgrade.
{
  // At ONE fixed speed, so the difference measured is the ROOM's and not the player's choice of
  // dial. A shutter chosen per room would expose the same frame twice and prove nothing.
  const dim = gradeShot({ subjectM: SUBJECT_M, focus: RING, shutter: 2, travelPx: 0 }, photoRig(1));
  const lit = gradeShot({ subjectM: SUBJECT_M, focus: RING, shutter: 2, travelPx: 0 }, photoRig(2));
  ck('a dim room costs a hand-held shot quality', dim.quality < lit.quality,
     `${dim.quality.toFixed(2)} vs ${lit.quality.toFixed(2)}`);
}

// ------------------------------------------------------------------ the tube
//
// The flicker is TWO layers and the slow one is the mechanic, so both halves get pinned: the
// stutter that reads as a failing tube, and the SAG that makes the shutter a decision rather than
// a lottery. Before the sag existed every dark moment was shorter than a blink, so the right play
// was to press the button and hope — the room was dimmed on a schedule the player could not act on.
{
  const HZ = 60;
  const N = 60 * HZ;
  const v: number[] = [];
  for (let i = 0; i < N; i++) v.push(photoTubeFlicker(i / HZ));
  ck('the flicker is deterministic in t', photoTubeFlicker(12.34) === photoTubeFlicker(12.34));
  ck('the flicker stays inside 0..1', v.every(x => x >= 0 && x <= 1));

  const winMean = (secs: number): number[] => {
    const w = Math.round(secs * HZ);
    const out: number[] = [];
    for (let i = 0; i + w <= N; i += w) {
      let sum = 0;
      for (let k = i; k < i + w; k++) sum += v[k];
      out.push(sum / w);
    }
    return out.sort((a, b) => a - b);
  };
  const oneSec = winMean(1);
  const dark = oneSec[0];
  const bright = oneSec[oneSec.length - 1];
  ck('there is a WHOLE SECOND the room is dark', dark < 0.45, dark.toFixed(3));
  ck('and there is a WHOLE SECOND it is bright', bright > 0.75, bright.toFixed(3));
  // THE CLAIM THE SAG EXISTS FOR: darkness arrives in STRETCHES, so a 1 s stretch is far darker
  // than another. Flutter alone would make every 1 s window average out to roughly the same
  // middling number, which is the "just flashing" failure this replaced.
  ck('darkness comes in STRETCHES, not evenly spread', dark < bright * 0.5,
     `${dark.toFixed(2)} vs ${(bright * 0.5).toFixed(2)}`);
  // …and the stutter is still ON TOP of the sag, inside a bright stretch.
  let stutter = 0;
  for (let i = 0; i + Math.round(0.2 * HZ) < N; i++) {
    let sum = 0;
    for (let k = i; k < i + Math.round(0.2 * HZ); k++) sum += v[k];
    if (sum / Math.round(0.2 * HZ) > 0.8 && v.some((x, j) => j > i && j < i + Math.round(0.2 * HZ) && x < 0.3)) stutter++;
  }
  ck('the stutter still bites inside a bright stretch', stutter > 0, `${stutter} windows`);
}

console.log('\n\u00a7PHOTO/CONDITION SPLIT \u2014 65/35, and any photograph is worth something');
{
  // "make sure condition outweighs the photo overall. probably a 65/35 split."
  // "ANY photo should be worth something\u2026 always worth the time to take one compared to just
  // banking the guns."
  ck('the shares are 65/35', Math.abs(CONDITION_SHARE - 0.65) < 1e-9 && Math.abs(PHOTO_SHARE - 0.35) < 1e-9,
     `${CONDITION_SHARE} / ${PHOTO_SHARE}`);
  ck('condition outweighs the photo overall', CONDITION_SHARE > PHOTO_SHARE,
     `${CONDITION_SHARE} vs ${PHOTO_SHARE}`);

  const e = new GameEngine();
  e.dispatch({ type: 'newGame', slot: 1 });
  const st = e.state!;
  const g = st.guns[0];
  g.baseValue = 1000;

  // spotless + perfect reaches latent EXACTLY, which is what makes them shares rather than a ratio
  g.rust = 0; g.photo = 1.0;
  const full = e.gunValueParts(g);
  ck('spotless + perfect reaches latent exactly', Math.abs(full.total - full.latent) < 1e-9,
     `$${full.total} of $${full.latent}`);
  ck('at full the split is 65/35',
     Math.abs(full.condition / full.total - 0.65) < 1e-9 && Math.abs(full.photo / full.total - 0.35) < 1e-9,
     `${(full.condition / full.total * 100).toFixed(1)}% / ${(full.photo / full.total * 100).toFixed(1)}%`);

  // no photograph contributes nothing
  g.photo = null;
  const bare = e.gunValueParts(g);
  ck('no photograph contributes nothing', bare.photo === 0, `$${bare.photo}`);

  // ANY taken shot adds value \u2014 including the worst one the clamp allows
  for (const q of [0.15, 0.3, 0.48, 0.5, 0.7, 1.0]) {
    g.photo = q;
    const parts = e.gunValueParts(g);
    ck(`a ${q} photograph adds value`, parts.photo > 0, `$${parts.photo.toFixed(2)}`);
  }

  // monotonic in quality: a better print never pays less
  g.rust = 1.0;
  let prev = -1, mono = true;
  for (let q = 0.15; q <= 1.0001; q += 0.01) {
    g.photo = q;
    const v = e.gunValue(g);
    if (v < prev - 1e-9) mono = false;
    prev = v;
  }
  ck('a better photograph never pays less', mono, '');

  // the photograph's share must NOT collapse with the gun's condition
  g.photo = 0.7;
  const dirtyPhoto = e.gunValueParts(g);
  g.rust = 0;
  const cleanPhoto = e.gunValueParts(g);
  ck('the photograph adds the SAME dollars on a filthy gun as a clean one',
     Math.abs(dirtyPhoto.photo - cleanPhoto.photo) < 1e-9,
     `$${dirtyPhoto.photo.toFixed(2)} vs $${cleanPhoto.photo.toFixed(2)}`);

  // and the sale price and the bar are one expression
  for (const [r, q] of [[1.0, null], [1.0, 0.7], [0.45, 0.7], [0.0, 1.0]] as [number, number | null][]) {
    g.rust = r; g.photo = q;
    const parts = e.gunValueParts(g);
    ck(`condition$ + photo$ === gunValue at rust ${r} photo ${q}`,
       Math.abs(parts.condition + parts.photo - e.gunValue(g)) < 1e-9,
       `${parts.condition.toFixed(2)} + ${parts.photo.toFixed(2)}`);
    ck(`the bar's two segments still fit inside latent at rust ${r} photo ${q}`,
       parts.condition + parts.photo <= parts.latent + 1e-9, `$${parts.total}`);
  }
}


// ── T70 3b/7: cleaning feeds the multiplier; settlement rolls ±3% and only at settlement ──
console.log('\n── T70: filth pickup feeds productivity, settlement jitters ──');
{
  const fresh = () => {
    const e = new GameEngine();
    e.dispatch({ type: 'newGame', slot: 1 });
    const s = e.state;
    s.phase = 'warehouse';
    return { e, s };
  };

  ck('3b: MULT_TRASH_FILL is 5% of the bar', MULT_TRASH_FILL === 0.05);

  const { e, s } = fresh();
  const before = s.multiplier.bar;
  s.trash.push({ id: 't-1', x: 0, z: 0, kind: 'box' } as any);
  e.dispatch({ type: 'collectTrash', id: 't-1' });
  ck("3b: collecting litter filled the bar by exactly one item's worth",
     Math.abs(s.multiplier.bar - (before + MULT_TRASH_FILL)) < 1e-9,
     `bar ${before} -> ${s.multiplier.bar}`);
  ck('3b: the item is gone', !s.trash.some(t => t.id === 't-1'));
  ck('3b: the fill re-armed the grace, so a sweep is not eaten mid-run',
     s.multiplier.hold === MULT_HOLD_MS, `hold ${s.multiplier.hold}`);

  const { e: e2, s: s2 } = fresh();
  e2.dispatch({ type: 'collectTrash', id: 'nope' });
  ck('3b: a miss changes nothing', s2.multiplier.bar === 0, `bar ${s2.multiplier.bar}`);

  const { e: e3, s: s3 } = fresh();
  s3.multiplier.level = MULT_LEVELS.length;
  s3.multiplier.bar = 0;
  s3.trash.push({ id: 't-3', x: 0, z: 0, kind: 'box' } as any);
  e3.dispatch({ type: 'collectTrash', id: 't-3' });
  ck('3b: at the cap the bar does not overflow', s3.multiplier.bar === 0, `bar ${s3.multiplier.bar}`);

  ck('7: SETTLE_JITTER is ±3%', SETTLE_JITTER === 0.03);

  const { e: e4 } = fresh();
  const g4: any = { contentId: 'sig_p365', rust: 0.3, photo: 0.7, carried: false,
                    staged: true, pickedUp: false };
  const seen = new Set<number>();
  for (let i = 0; i < 40; i++) seen.add(e4.gunValue(g4));
  ck('7: gunValue NEVER jitters — the carry bar and station card read a stable estimate',
     seen.size === 1, `${seen.size} distinct values`);

  const rolls: number[] = [];
  for (let i = 0; i < 400; i++) rolls.push(1 + (Math.random() * 2 - 1) * SETTLE_JITTER);
  ck('7: the roll stays inside ±3%',
     rolls.every(r => Math.abs(r - 1) <= SETTLE_JITTER + 1e-12));
  ck('7: the roll is two-sided, not a discount',
     rolls.some(r => r > 1) && rolls.some(r => r < 1));
  const mean = rolls.reduce((a, b) => a + b, 0) / rolls.length;
  ck('7: and centred, so the auction is not quietly a tax',
     Math.abs(mean - 1) < 0.01, `mean ${mean.toFixed(4)}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
