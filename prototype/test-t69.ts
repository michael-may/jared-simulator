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

import { GameEngine, CLEAN_FOUL_FLOOR, PHOTO_SHOTS_TIER1, RUST_VALUE_LOSS, photoRoomLight } from './src/engine/GameEngine';
import { ladderRungs, rungOfGear } from './src/engine/ladder';
import {
  SCRUB_PX_PER_TICK, SCRUB_OFFFACE_FACTOR, scrubProgress, scrubFouling, scrubFactor,
  offFaceFromYaw, TILT_YAW_MAX,
  photoRig, idealFocus, gradeShot, gradeNote, exposureStops, motionSmear, focusError, METER_STOPS,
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
ck('ideal focus is stable per gun', idealFocus('mosin') === idealFocus('mosin'));
ck('ideal focus varies between guns', idealFocus('mosin') !== idealFocus('fg42'));
ck('ideal focus stays in a reachable band', idealFocus('mosin') >= 0.2 && idealFocus('mosin') <= 0.8);

// THE SHUTTER TRADE: light against motion. The old pair was aperture (light vs depth of field)
// plus an exposure knob; both consequences were invisible, so this is the version where one knob's
// two costs are things the player can see — a dark or blown frame, and a smeared one.
const want = idealFocus('mosin');
const slow = gradeShot({ focus: want, shutter: 0, swayOffset: 0.8, gunId: 'mosin' }, r2);
const fast = gradeShot({ focus: want, shutter: 4, swayOffset: 0.8, gunId: 'mosin' }, r2);
ck('a slow shutter smears the hand', slow.blur > fast.blur,
   `${slow.blur.toFixed(2)} vs ${fast.blur.toFixed(2)}`);
ck('a fast shutter freezes it', fast.blur < 0.05, `${fast.blur.toFixed(2)}`);
// and the same knob costs light, so neither end is free
ck('a fast shutter in a dark room is underexposed',
   fast.stops < -1 && gradeNote(fast).startsWith('TOO DARK'),
   `${fast.stops.toFixed(2)} stops`);
ck('a slow shutter in a bright room blows out',
   slow.stops > 1 && gradeNote(slow).startsWith('BLOWN'), `${slow.stops.toFixed(2)} stops`);
// the meter's centre is reachable at every tier: this is a skill, not a coin flip
ck('a lit room has a correct speed', (() => {
  const g = gradeShot({ focus: want, shutter: 2, swayOffset: 0, gunId: 'mosin' }, r2);
  return Math.abs(g.stops) < 0.01 && g.exposureErr === 0;
})());
ck('a dark room is correct one step slower', (() => {
  const g = gradeShot({ focus: want, shutter: 1, swayOffset: 0, gunId: 'mosin' }, r1);
  return g.exposureErr === 0 && gradeNote(g) === '';
})());
ck('the meter pins at full scale', (() => {
  const g = gradeShot({ focus: want, shutter: 0, swayOffset: 0, gunId: 'mosin' },
    { ...photoRig(2), light: 0.01 });
  return Math.abs(exposureStops(0, 0.01)) > METER_STOPS;
})());
ck('a good shot is actually good', (() => {
  const g = gradeShot({ focus: want, shutter: 2, swayOffset: 0, gunId: 'mosin' }, r2);
  return g.quality > 0.85;
})(), '');

// the tripod takes the tremor to zero, which is what makes a slow shutter safe on it
ck('sway blurs at tier 1 on a slow shutter', (() => {
  const g = gradeShot({ focus: want, shutter: 0, swayOffset: 0.9, gunId: 'mosin' }, r1);
  return g.blur > 0.2 && g.quality < 0.85;
})());
// The claim is about MOTION, not about the frame being good: at 1/15 in a lit room a tripod's
// shot is still over-exposed, and no tripod in the world fixes that. Asserting quality here
// would be asserting something about the meter, which is a different check two rows up.
ck('tripod makes sway irrelevant even at 1/15', (() => {
  const hand = gradeShot({ focus: want, shutter: 0, swayOffset: 0.9, gunId: 'mosin' }, r1);
  const trip = gradeShot({ focus: want, shutter: 0, swayOffset: 0.9, gunId: 'mosin' }, r3);
  return trip.blur === 0 && hand.blur > 0.2;
})());
ck('misfocus is its own failure', (() => {
  const g = gradeShot({ focus: 0, shutter: 2, swayOffset: 0, gunId: 'mosin' }, r2);
  return g.misfocus > g.blur && gradeNote(g) === 'OUT OF FOCUS';
})());
ck('a good shot gets no complaint',
   gradeNote(gradeShot({ focus: want, shutter: 2, swayOffset: 0, gunId: 'mosin' }, r2)) === '');
// the preview draws the SAME misfocus the grade charges — one opinion about one knob
ck('focusError is what the grade charges',
   focusError(0, 'mosin') === gradeShot({ focus: 0, shutter: 2, swayOffset: 0, gunId: 'mosin' }, r2).misfocus);
// the tube failing mid-shutter is a failure the shutter CANNOT answer, and the note says so
ck('a tube dropout is named, not the shutter', (() => {
  const g = gradeShot({ focus: want, shutter: 2, swayOffset: 0, gunId: 'mosin', liveLight: 0.02 }, r2);
  return g.lightFailed && g.exposureErr > 0.2 && gradeNote(g) === 'THE LIGHT FAILED — WAIT FOR IT';
})());
ck('motionSmear is zero when the hand is still', motionSmear(0, 0) === 0);

// ---------------------------------------------------------------- the film budget
at(3000); gun(1.0);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.4 } as any);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.7 } as any);
ck('two sheets used', s.guns[0].shotsLeft === 1, `${s.guns[0].shotsLeft}`);
ck('BEST shot kept, not the last', s.guns[0].photo === 0.7, `${s.guns[0].photo}`);
e.dispatch({ type: 'photographGun', id: 'g1', quality: 0.9 } as any);
ck('third sheet taken', s.guns[0].shotsLeft === 0 && s.guns[0].photo === 0.9);
const fourth = e.dispatch({ type: 'photographGun', id: 'g1', quality: 1 } as any);
ck('fourth shot refused', fourth.ok === false, JSON.stringify(fourth));
ck('refusal NAMES the rung that fixes it', /LEVEL \d/.test(String((fourth as any).message)), String((fourth as any).message));
ck('a worse 4th would not have replaced it', s.guns[0].photo === 0.9);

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
  const dim = gradeShot({ gunId: 'ak47', focus: idealFocus('ak47'), shutter: 2, swayOffset: 0.5 }, photoRig(1));
  const lit = gradeShot({ gunId: 'ak47', focus: idealFocus('ak47'), shutter: 2, swayOffset: 0.5 }, photoRig(2));
  ck('a dim room costs a hand-held shot quality', dim.quality < lit.quality,
     `${dim.quality.toFixed(2)} vs ${lit.quality.toFixed(2)}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;