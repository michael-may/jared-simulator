import * as THREE from 'three';
import { Ambience } from './ambience';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette';
import { wakeLabel } from '../engine/Env';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { takeGlb } from './glb-cache';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { GameState, Gun, GunModel, Holster, Package, RoomLock, TrashItem } from '../engine/types';
import {   OUTGOING_ZONE, SALE_FLOOR, PALETTE_CAPACITY, STAGE_FOOTPRINT, FRONT_DOOR,
  STAGING_SCALE, STAGING_SLOTS, STAGING_ROW_Z, PALLET_DIMS, GAYLORD_DIMS, stagingCenterX, palettesEarned,
  LOGBOOK_POS,
  LOGBOOK_RANGE,
  IMMUTABLE_ROOM_NAME, roomIsExempt } from '../engine/GameEngine';
import { GUN_CONTENT } from '../engine/gun-content';
import type { FoulRegion } from '../engine/fouling';
import { photoRoomLight, photoTubeFlicker, ROOM_RECTS, ROOM_COLORS } from '../engine/GameEngine';
/**
 * The room table, as built.
 *
 * ⚠ The rects and names live in the engine (`ROOM_RECTS`) so the delirium room swap can relocate
 * contents between them; the renderer imports them and adds only its floor colours here. One copy
 * of each room's geometry, which is the whole point of T78 §4.8b's "the building is a set of rooms".
 */
export interface Room {
  name: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  color: number;
}

export const ROOMS: Room[] = ROOM_RECTS.map((r, i) => ({
  name: r.name, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, color: ROOM_COLORS[i],
}));

/**
 * T78 — move two rooms by exchanging their PLACES in the row they share, keeping each room's own size.
 *
 * ⚠ The first version exchanged the RECTS, and that was a GEOMETRIC NO-OP. Two rooms in a row hold the
 * same set of rects however you shuffle them, so every divider stayed exactly where it was and the map
 * came back identical — which is what the playtest reported: "labels are changing, but the rooms
 * themselves aren't seeming to move." Worse, the test written to prove the derivation safe ASSERTED that
 * no-op as if it were the goal, so it was green while the feature did nothing.
 *
 * What has to happen instead: each room keeps its OWN width and depth, and the row is re-laid from its
 * left edge. Exchanging Photo (8 wide) and Office (14 wide) moves the divider from x=3 to x=9. The row's
 * outer edges cannot move, because the widths sum to the same total — which is what keeps the building's
 * outline fixed while the walls inside it genuinely travel.
 *
 * ⚠ A TRANSPOSITION, not a reshuffle: only the two named rooms change order, everything else keeps its
 * place. A swap that re-randomised the whole floor plan would move rooms the player never asked about.
 */
export function swapRoomSlots(a: string, b: string): boolean {
  const ra = ROOMS.find((r) => r.name === a);
  const rb = ROOMS.find((r) => r.name === b);
  if (!ra || !rb || ra === rb) return false;
  // Same row = same z span. Depth has to match too, or re-laying the row would change the outline.
  if (ra.z0 !== rb.z0 || ra.z1 !== rb.z1) return false;
  const row = ROOMS.filter((r) => r.z0 === ra.z0 && r.z1 === ra.z1);
  if (row.length < 2 || !row.includes(ra) || !row.includes(rb)) return false;

  const order = row.slice().sort((p, q) => p.x0 - q.x0).map((r) => r.name);
  const ia = order.indexOf(a);
  const ib = order.indexOf(b);
  if (ia < 0 || ib < 0) return false;

  // ⚠ A GUARD THAT WAS HERE AND WAS REMOVED, and the reason is worth keeping.
  //
  // I had blocked any row whose perpendicular neighbour did not span it whole, on the grounds that
  // repartitioning misaligns that neighbour and the wall graph grows without bound. Measured over TWENTY
  // swaps with the guard lifted: wallSpecs goes 17 -> 20 and comes back to 17, doors 6 -> 10 -> 6, boxes
  // 37 -> 48 -> 37. It OSCILLATES and returns exactly to baseline. I had watched one rise to 19 at swap
  // 6 and read a transient as a leak.
  //
  // So the guard was refusing four of five legal pairs to prevent a problem that does not exist — which
  // is precisely why every debug button looked dead: the engine picked a pair, the renderer refused it,
  // and the message still said "34 guns moved".
  //
  [order[ia], order[ib]] = [order[ib], order[ia]];

  const widths = new Map<string, number>();
  for (const r of row) widths.set(r.name, r.x1 - r.x0);
  const x0 = Math.min(...row.map((r) => r.x0));
  let cursor = x0;
  for (const name of order) {
    const r = ROOMS.find((rm) => rm.name === name)!;
    const w = widths.get(name)!;
    r.x0 = cursor;
    r.x1 = cursor + w;
    cursor += w;
  }
  return true;
}

/**
 * T78 — may these two rooms exchange places at all, without moving them?
 *
 * ⚠ This exists because the engine and the renderer DISAGREED about what is possible, and the disagreement
 * was the whole "it's not working at all" report. `pickRoomPair` admitted five pairs; this guard admits
 * one. The debug button reported `Swapped Storage ↔ Loading Dock: 34 guns moved` for a swap the renderer
 * then refused — so the engine believed it had worked and the player saw nothing.
 *
 * Implemented as a SNAPSHOT AND RESTORE rather than a duplicated copy of the guard, because a second copy
 * of "is this swap legal" is exactly the kind that drifts and then lies in a different direction than the
 * one it was copied from. `swapRoomSlots` only ever writes x0/x1 (it rewrites z0/z1 to the values they
 * already had), so restoring the snapshot is exact.
 */
export function canSwapRoomSlots(a: string, b: string): boolean {
  const snap = ROOMS.map((r) => ({ name: r.name, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 }));
  const ok = swapRoomSlots(a, b);
  for (const r of ROOMS) {
    const s = snap.find((x) => x.name === r.name)!;
    r.x0 = s.x0; r.x1 = s.x1; r.z0 = s.z0; r.z1 = s.z1;
  }
  return ok;
}

/**
 * Every pair the renderer would actually move. The engine asks this instead of guessing, so a reported
 * swap is always one the geometry can perform.
 */
export function legalRoomPairs(): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < ROOMS.length; i++) {
    for (let j = i + 1; j < ROOMS.length; j++) {
      if (canSwapRoomSlots(ROOMS[i].name, ROOMS[j].name)) out.push([ROOMS[i].name, ROOMS[j].name]);
    }
  }
  return out;
}
import {
  applyTintTo, foulingFamily, foulingRoughnessJitter, foulingStage, foulingTint,
  noduleColor, noduleSpots, noduleSpacing, NODULE_COUNT, NoduleCandidate, NoduleSpot,
  STINK_COLOR, STINK_MOTES, stinkMote,
} from './gun-fouling';

/** Internal render scale: the warehouse draws at this fraction of the CSS resolution and
 *  the canvas upscales it with nearest-neighbor (`image-rendering: pixelated` on
 *  #warehouse-canvas). A crunchy, retro look that is also a large perf win — the scene,
 *  SSAO and the post chain all run at this resolution, and Firefox in particular is
 *  fill-rate bound. MSAA is off for the same reason: with an EffectComposer the scene
 *  renders to non-multisampled targets and the final pass is a fullscreen quad, so
 *  `antialias: true` cost a multisampled default framebuffer for zero visible effect.
 *  Tune live from the console: `__warehouse.setResScale(0.7)`. */
const RES_SCALE = 0.5;
/** Grain cell size in CSS pixels. The lens pass composites at native resolution, so this is
 *  deliberately NOT tied to the drawing buffer — see resize(). */
const GRAIN_CELL_CSS = 2;

/**
 * Layer 1 holds things that must NOT take part in SSAO: the carried viewmodel and the
 * stink clouds. They are composited in a second RenderPass AFTER the SSAO pass.
 *
 * Two separate artifacts pushed them out here. The stink is additive, and SSAO multiplies
 * the whole composite by an occlusion term, so a green glow drawn in the scene pass came
 * out as a grey smudge — measured by toggling the pass off and on (iso-1/all vs iso-3).
 * The viewmodel is worse: it hangs 0.72 m from the camera against a 0.4 m AO kernel, so
 * it threw a hard-edged halo across whatever it covered. Neither should be in the AO
 * depth pass at all — the viewmodel is a HUD element that happens to be a mesh, and a
 * smell has no surface to occlude.
 */
const LAYER_OVERLAY = 1;

export interface NearbyTarget {
  kind:
    | 'gun'
    | 'holster'
    | 'computer'
    | 'bench'
    | 'photo'
    | 'stage'
    | 'rat'
    | 'package'
    | 'openpkg'
    | 'trash'
    | 'outside'
    | 'cot'
    /** THE LOG BOOK (T75). `loggun` signs a held gun in, `unloggun` signs a logged one out. */
    | 'logbook'
    | 'loggun'
    | 'unloggun'
    | 'door';
  id: string;
  label: string;
}

/** Office contents live in x 3..17, z -12..-2 (the office and the storage room traded
 *  places). Every office coordinate below is the old one shifted +20 in x, which keeps
 *  the tuned clearances between couch, desk, tower and walls intact — re-deriving them
 *  by eye is how the couch ended up inside the desk in the first place. */
/**
 * Trading desk in the office (T02) — the 3D↔2D transition anchor.
 *
 * It stood against the north wall at [9, -11.2] with the typist's side facing into the room.
 * Now it stands in the middle of the office and is turned around (DESK_YAW), so the CRT backs
 * onto the room and the chair looks toward the door. [11, -8] is toward the room's centre
 * (10, -7) without crowding the couch at x 6, the cot at x 4.4, or the path in from the door
 * at (10, -2).
 *
 * DESK_INTERACT moved with it and to the OTHER side: it used to sit south of the desk on the
 * side a person sat, and after the yaw that side is north. It is load-bearing — it is where
 * the trading view is opened from — so it has to stay reachable.
 */
const DESK_POS: [number, number] = [11, -8];
const DESK_INTERACT: [number, number] = [10.7, -9.1];
/** π — the desk is turned 180° from the orientation its local coordinates are written in. */
const DESK_YAW = Math.PI;

/** Pipeline stations (T03): cleaning bench in the clean/mod room, photo station in the photo room. */
// cot in the Office (T07) — glb origin at base center, 1.93 m long along +x
const COT_POS: [number, number] = [4.4, -7];
const COT_INTERACT: [number, number] = [5.7, -7];
/**
    Where the rig travels for each interaction, because sliding the eye down where the player
    happens to be standing reads as a camera failing, not as a person sitting.

    CHAIR is the typist's side of the turned desk: DESK_YAW is π, so the side a person sat on
    is NORTH of DESK_POS, and DESK_INTERACT already marks it. The chair sits a little further
    in, under the desk edge, so the sit ends with the player AT the desk rather than near it.
    Heading is south (π) — "the chair looks toward the door", and the door is at (10, -2).

    COT_HEAD is the north end of the cot, a hand's width in from the frame: the measured prop
    spans z -7.96..-6.04, so the head goes at the far end and the body runs south down the
    mattress. WHICH end is the head is a choice, not a fact — the GLB has no pillow mesh to
    read, and both of its meshes span the full length. Flip the sign to turn the player around.
*/
const CHAIR_POS: [number, number] = [10.7, -9.35];
const CHAIR_YAW = Math.PI;
const COT_HEAD: [number, number] = [4.4, -7.72];
/** Looking up and slightly turned: straight up shows only ceiling, which is true but reads
    as a dead camera. The roll is the head tilt that says "lying down" rather than "crouched". */
const LIE_PITCH = 1.3;
const LIE_ROLL = 0.16;
// Bench against the south wall of the cleaning/mod room, so the door at x=0 does not
// open straight onto it and there is floor to work on in front of the bench.
const BENCH_POS: [number, number] = [0, 18];
/**
 * Where the player STANDS to work the bench, and therefore the point `aimAtCleanSubject()`
 * turns the head onto and the point `nearby()` measures the prompt from.
 *
 * ⚠ PULLED 0.3 m CLOSER (user, 2026-12-29: "bring the user in a bit closer to the cleaning
 * bench"). It used to be 17.2, which is 0.4 m off the top's front edge — the top is 1.8 x 0.8
 * centred at z 18, so it spans 17.6..18.4 — and a pistol cleaned from there reads small in frame
 * with its lower half behind the station card (which starts at y 433 of 820 while the gun sits on
 * the crosshair at 410).
 *
 * ⚠ THE CLEARANCE IS COSMETIC, NOT PHYSICAL, and that is worth knowing before moving it again.
 * The bench has NO collider: `buildStations()` adds meshes only, and the only furniture blockers
 * pushed into `wallBoxes` are the couch, coffee table, desk and tower. `PLAYER_R` is 0.4, so at
 * 17.5 the body's edge is at 17.85 — inside the bench's footprint — and NOTHING pushes back. The
 * player can already walk through the bench today. So this number is a framing decision with no
 * collision floor under it; if it ever reads as a camera buried in the worktop, the fix is the
 * number, not the physics.
 */
const BENCH_INTERACT: [number, number] = [0, 17.5];
/**
 * The cleaning bench's SURFACE, and where the gun being cleaned rests on it.
 *
 * The top is a 0.1 slab centred at y 0.9, so 0.95 is where things sit — the same kind of number as
 * `PHOTO_TABLE_TOP`, and for the same reason it is derived from the slab rather than eyeballed.
 *
 * ⚠ THE GUN IS ON THE BENCH, not floating in the player's hands. That is the photo station's
 * arrangement and it is what makes the two stations read as the same machine: the gun leaves the
 * hands, the camera is aimed at it once on open, and the mouse is the hand that works it.
 */
const BENCH_SUBJECT: [number, number, number] = [BENCH_POS[0], 0.95, BENCH_POS[1]];
/**
 * Where the SUPPLY SHELF stands: beside the bench, against the south wall of the cleaning room.
 *
 * ⚠ THE BENCH TOP BELONGS TO THE GUN. The kit tray used to be dressed at `BENCH_POS + 0.2 m`, and
 * the gun lies across the middle of that same 1.8 m top while it is being cleaned — two props on
 * one surface, read from the interact point as one blob under the clean card. So the kit moved to a
 * shelf next door and the top is clear.
 *
 * Derived from the room rather than typed: the wall is centred ON z1 = 19 with `WALL_T` 0.2, so the
 * inner face is 18.9 and a 0.34-deep unit hangs off it at 18.73. x 1.9 clears the bench's own
 * 0.9 m half-width with room to walk between them.
 */
const SHELF_X = 1.9;
const SHELF_Z = 18.73;
const SHELF_D = 0.34;
const SHELF_W = 1.2;
/** The two board heights. The lower one takes the kit tray, the upper one the tier's supplies. */
const SHELF_BOARD_LOW = 0.9;
const SHELF_BOARD_HIGH = 1.45;

/**
 * One keyed table, three rungs — the same rule the tier colours follow everywhere else. Owned HERE
 * rather than inside `setCleanSupply` because two things draw the supplies now: the prop in the
 * player's hand and the kit on the shelf beside the bench. A second copy of these hexes is a
 * shelf stocked with a different product to the one in your hand.
 *
 * ⚠ `body` BECAME `bottle`, AND `wipe` IS NEW — because the hand holds two objects and they are not
 * the same colour. The old table had one product colour and the hand wore it as a bottle; when the
 * wipe arrived it reused `spray`, which is the MIST colour, and tier 1's paper towel came out pale
 * blue. A paper towel has to read as paper.
 *
 * ⚠ PROVISIONAL TUNING — the wipe hexes are invented, not sourced. They are chosen to be distinct
 * from each other's bottle and from the mist, not matched to a real product.
 */
const CLEAN_SUPPLY_LOOK = [
  { bottle: 0x9fc4d8, wipe: 0xf2efe4, spray: 0xbfd4e0, size: 0.012 }, // paper towels + water
  { bottle: 0xc08a3e, wipe: 0x8f8578, spray: 0xe0c07a, size: 0.016 }, // brake cleaner + rags
  { bottle: 0x4a5a6a, wipe: 0x6f7f8f, spray: 0x9fe0d0, size: 0.022 }, // solvents + patches
] as const;

const supplyLook = (tier: number): typeof CLEAN_SUPPLY_LOOK[number] =>
  CLEAN_SUPPLY_LOOK[Math.min(Math.max(tier, 1), 3) - 1];

/**
 * WHERE THE BOTTLE SITS IN THE HAND, and where the mist therefore leaves from.
 *
 * ⚠ THE HAND HOLDS TWO THINGS, AND THE WIPE IS THE ONE ON THE AIM. T71 §2 is titled "F is the
 * bottle, LMB is the rag", and the shelf has always drawn that pair — `buildSupplyShelf` kits are
 * "a bottle … and a pad beside it". The HAND never got the second object: it built a box body plus a
 * nozzle cylinder and recoloured it per tier, so every rung of the ladder held only a spray bottle
 * and the rag half of the minigame had nothing to show. Reported off a playtest as "no rag is
 * rendered at all … all i see is the sprayer", which was exactly right.
 *
 * So the wipe sits at the group's origin — that is the point `placeCleanSupply` aims — and the
 * bottle hangs off to the player's LEFT, clear of the wipe, and is shown only while F is down.
 * `NOZZLE_TIP` is the bottle's nozzle in the HAND's frame, so the two offsets have to be added once
 * here rather than left at the old origin: the mist used to leave from a point with no bottle at it.
 */
/** The middle of the screen, in the −1..1 NDC a raycaster wants. */
const CROSSHAIR_NDC = new THREE.Vector2(0, 0);

/**
 * ⚠ SLACK AROUND THE SUBJECT, IN METRES (2026-12-29, "you can also make the effective radius bigger").
 *
 * The crosshair has to be ON the gun to clean it, and "on" an object the size of a pistol receiver is
 * a demanding thing to ask of a mouse while the bench is also asking you to watch a wetness bar. So a
 * miss inside this radius still counts, and counts as the region it is nearest to rather than being
 * refused.
 *
 * It is a FALLBACK, not a replacement: the mesh raycast runs first and is exact, and this only fires
 * when the crosshair is near the gun but not on it. That ordering matters — a box built from the
 * collider's half-extents is centred on the group origin, which `makeGunProp` snaps to the bbox
 * UNDERSIDE, so the box alone is offset from the geometry it describes.
 *
 * Owned HERE rather than in `station-rigs.ts` with the other scrub numbers because nothing in
 * `src/render/` imports from `src/app/`, and a raycast tolerance in metres is a render-space number.
 *
 * ⚠ PROVISIONAL TUNING. 0.14 m is about a hand's width at the bench and roughly the gun's own depth,
 * so the forgiving volume reads as "the gun and a bit of air" rather than as a region arbitrarily
 * larger than the object.
 */
const CLEAN_AIM_RADIUS = 0.14;
const CLEAN_BOTTLE_OFF = new THREE.Vector3(-0.1, -0.02, 0.02);
/** The nozzle tip inside the BOTTLE's own frame (see `setCleanSupply`). */
const CLEAN_NOZZLE_LOCAL = new THREE.Vector3(0, 0.03, -0.075);
/** The mist leaves the bottle here, in the hand's own frame (see `sprayStep`). */
const NOZZLE_TIP = CLEAN_BOTTLE_OFF.clone().add(CLEAN_NOZZLE_LOCAL);

/** A door leaf in a wall gap. Doors are read off the walls as built rather than listed
 *  separately, so a doorway can't gain a sign and lose a door (or vice versa).
 *  State lives here and not in engine state because nothing reads it yet: the player and the
 *  HUD pass through it, but no rule or timer depends on it. If a door ever gates progress,
 *  or something has to path around a closed one, it becomes engine state. */
interface DoorLeaf {
  /** T78 — true for a leaf built from an INTERIOR wall run, so a rebuild can remove it. */
  interior: boolean;
  id: string;
  hinge: THREE.Group;
  axis: 'x' | 'z';
  /** wall plane coordinate */
  plane: number;
  /** doorway centre along the wall */
  at: number;
  /** group rotation with the leaf shut; the swing is added on top of it */
  base: number;
  /** +1 or -1: which way this leaf swings, picked when it is first opened */
  dir: number;
  open: boolean;
  /** 0 = shut, 1 = fully open; eased each frame so the swing is visible */
  t: number;
  /** Whether the ladder currently holds this doorway shut. Starts true so an un-synced
   *  frame can never hand the player a room that should be locked. */
  locked: boolean;
  /** collision while shut; added to and removed from `wallBoxes` */
  box: WallBox;
  inBoxes: boolean;
  /** room name each side: axis 'z' is [north, south], axis 'x' is [west, east] */
  names: [string, string];
  /** Stable key for content: the two rooms this doorway joins, sorted so the key does not
   *  depend on which side the player stood on. Derived from `names` (which come from
   *  `roomAt()`), not hand-typed, so it cannot drift from the map. */
  key: string;
}

const DOOR_SWING = Math.PI * 0.55; // a touch past square, so it reads as open
const SIGN_H = 0.3; // world metres — capped by the wall band above the doorway
const DOOR_T = 0.08; // leaf thickness
const HANDLE_Y = 1.05; // knob height above the floor, measured in world not local space
const DOOR_SPEED = 3.4; // eased progress per second — ~0.3s to swing
const PHOTO_POS: [number, number] = [-1, -10.8];
/** The photo table's SURFACE. The top is 0.08 thick centred at y 0.8, so 0.84 is where things rest. */
const PHOTO_TABLE_TOP = 0.84;

/**
 * Where the gun being photographed is AIMED AT: the middle of the table, at the surface it lies on.
 *
 * ONE constant for two callers — the mesh that puts the gun there and `aimAtPhotoSubject`, which
 * points the viewfinder at it. A typed second copy of either number is a viewfinder aimed at
 * empty table, which looks like a bug in the framing rather than in the constant.
 *
 * Dead centre, not off to one side: it was `[+0.3, -0.1]` to keep clear of the instant camera's
 * own spot on the table, but that prop is hidden the moment the station opens (`setPhotoCamHeld`),
 * so the two never shared the table at once and the offset only ever pushed the subject out of
 * the middle of the frame.
 */
const PHOTO_SUBJECT: [number, number, number] = [PHOTO_POS[0], PHOTO_TABLE_TOP, PHOTO_POS[1]];
const PHOTO_INTERACT: [number, number] = [-1, -10];

// ---- Map (T01, gray-box). Core footprint x -17..17, z -12..12, plus an annex
// south of the work room at z 12..19 (x -5..17). ----
// ROOMS moved to the engine (GameEngine.ts) so the delirium room swap can relocate contents
// between room rects. The renderer imports it like every other shared fact.



// The staging patch (the green floor) is engine-owned now: the engine's stage-slot
// grid derives from it, and two typed copies is how the grid once drifted into the
// work room. Re-exported here so the renderer's fixture and any importer keep one path.
export { OUTGOING_ZONE };

/** half-extents of the placeholder gun GLBs (references/blender-asset-builders.py):
 *  pistol 0.22x0.02x0.13, shotgun 1.03x0.04x0.12, ar15 0.89x0.04x0.2 — with a little margin */
const GUN_COLLIDER: Record<GunModel, [number, number, number]> = {
  pistol: [0.11, 0.03, 0.07],
  shotgun: [0.51, 0.03, 0.06],
  rifle: [0.445, 0.03, 0.1],
};

/**
 * Scale for every gun prop in the world AND in hand (T46 playtest).
 *
 * Real-world GLB sizes read small on a warehouse floor — a Mosin-Nagant is 1.24 m of very
 * thin object. Raised 1.3 -> 1.6 so the pile reads as guns rather than matchsticks.
 * ⚠ Deliberately provisional: the user asked for "a bit bigger" and expects this to be
 * revisited after a playtest, not treated as settled.
 *
 * One constant for both the floor and the hand. The carried gun used to be shrunk to fit
 * the frame (VIEWMODEL_MAX), which made long guns feel tiny and awkward in hand; it now
 * matches the prop you just picked up, and long guns running off screen is accepted.
 */
const GUN_SCALE = 1.6;
/**
 * Where the carried gun sits and points, in camera-local space. Named because the clean bench
 * (T69) ADDS a rotation on top of it rather than overwriting it: the pose is tuned against the
 * longest guns and measured, not eyeballed, and a bench that reset it would throw that framing
 * away the moment the player let go of W.
 */
const CARRY_POSE: [number, number, number] = [0.12, -0.6, 0.22];
/**
 * How long a spray mote lives, in seconds. ⚠ PROTOTYPE TUNING. Short enough that a released
 * button clears the air before the next press, long enough that a held button reads as a mist
 * rather than a stroboscope.
 */
const SPRAY_LIFE = 0.45;
/**
 * Where the stink cloud starts and finishes fading with camera distance (T48).
 *
 * This REPLACED a hard cull, and the reason is that a hard cull is only invisible if it
 * fires where the effect is already invisible — and at 10 m it was not. A 0.045 m mote is
 * still ~2.3 px there, and a cluster of 18 of them blinking out at once is exactly as
 * obvious as the old green fog was, just in a different way.
 *
 * So distance now drives SIZE and OPACITY continuously, and the only hard stop left is at
 * the far end of the ramp, where there is nothing left to see. The pop is gone not because
 * the radius grew but because the switch happens at zero.
 *
 * This also disposes of the accumulation worry that the old cull existed for. Additive light
 * goes as the square of a sprite's size, and `sizeAttenuation` already shrinks a mote as
 * 1/d, so a distant cloud contributes ~1/d² all by itself: 34 guns at 12 m put out about a
 * twelfth of what 34 at 3 m do. The taper only has to finish the job perspective started.
 */
const STINK_FADE_NEAR = 6;
const STINK_FADE_FAR = 18;
/**
 * How much of the mote's own size survives the taper, as a fraction of STINK_MOTE_M at the
 * far end. NOT `* fade` outright: perspective has already taken a factor of three out of the
 * size across this band, so a second linear taper on top would be a factor of nine and the
 * cloud would read as gone from 8 m regardless of the ramp. This is the gentle extra.
 */
const STINK_FADE_SIZE_FLOOR = 0.4;
/**
 * Stink mote edge length in WORLD metres (T48). Was `clamp(span * 0.1, 0.05, 0.11)`.
 * 0.045 m is ~10 px at the 2.4 m a player stands to inspect a rifle and ~4 px across the
 * room, which is the difference between "a mote" and "a floating tile".
 */
const STINK_MOTE_M = 0.045;
/**
 * How high the motes climb above the gun, in gun-root-local metres (× GUN_SCALE to get
 * world). Deliberately almost independent of the gun's LENGTH.
 *
 * It used to be `span * 0.55 + height`, where `span` is the longest horizontal axis — so a
 * 2 m Mosin threw motes 1.31 m into the air and an FG 42 1.33 m, over a gun lying flat on
 * the floor. That was the larger half of the "confetti across the room" read: the squares
 * were not just big, they were scattered over a volume several times the gun's own height.
 * A stink rises a short way off whatever it is coming off; how long the gun is does not
 * change that. Height contributes a little, so a bulky receiver still gets a slightly
 * deeper cloud than a pistol.
 */
const STINK_CLIMB_BASE = 0.12;
const STINK_CLIMB_HEIGHT = 0.5;
/**
 * Holster pickups sit ON THE FLOOR, in a heap (2026-12-29: "put them in a pile, don't have them
 * float in the air").
 *
 * ⚠ They used to hang at `HOLSTER_Y = 0.9` and that was DELIBERATE — the T37 comment read "they are
 * not on a rack, which is the gag (DESIGN §1.1)". The gag survived; only the HEIGHT did. A holster
 * floating at hip height in an empty room reads as a missing floor rather than as a joke, and the
 * fix for "this prop has no explanation" is a surface under it, not a higher one.
 *
 * 0.18 is the GLB's own origin offset — the model's origin sits 0.18 m above its toe — so this is the
 * value that puts the toe ON the floor rather than guessing a visual height. Same trick
 * `makeGunProp` uses when it snaps a model's bbox underside to the group origin.
 */
const HOLSTER_Y = 0.18;
/**
 * A yaw per holster, so the heap is four objects thrown down rather than four copies of one object.
 * The index comes from the holster's own id (`holster-<n>`), which is stable across a restock.
 * ⚠ YAW ONLY, NO TILT. Tipping one onto its side moves its lowest point off the toe that `HOLSTER_Y`
 * is calibrated against, and a tilted prop is a floating prop with extra steps.
 */
const HOLSTER_YAWS = [0.4, -1.15, 2.2, 0.95];
/** Drop-ceiling height — 3.0m (10ft) commercial standard; 2.75m read cramped at eye height. */
const CEIL_H = 3.0;


const WALL_H = 5;
const WALL_T = 0.2;

// ---- T52: half-height wood paneling (wainscot) on the interior walls ----
//
// The white walls, the white ceiling and the near-white linoleum were reading as a clinic.
// A wood dado breaks the tallest plane in the building and hands the CGA mode a chromatic
// entry to land on instead of grey — the same reason the palette work exists.

/** Panel height. Derived, not invented: half the VISIBLE wall. The ceiling is at CEIL_H;
 *  WALL_H 5 is an occlusion height nobody ever sees, so "half the wall" means half of 3.0. */
const PANEL_H = CEIL_H / 2;
/** How far the panel field stands proud of the wall face. */
const PANEL_T = 0.05;
/** The cap rail across the top. This is the piece that says "wainscot" rather than "brown
 *  stripe" — one continuous proud member catches a highlight along the whole run. */
const RAIL_H = 0.07;
const RAIL_T = 0.1; // proud of the field, so it reads as a member and not a paint edge
/** Real-world width of one plank, metres. UVs are scaled by this per slab so a plank is a
 *  plank on a 7m run and on a 34m run, instead of stretching to fit. */
const PANEL_PLANK_M = 0.6;
/** Planks drawn per texture tile. */
const PLANKS_PER_TILE = 2;

/**
 * T52 — rooms that stay completely bare. The storage room is a crate room; a finished wood
 * dado in there reads as decoration nobody paid for.
 *
 * Data off ROOMS rather than typed coordinates, so the exclusion follows the room if the map
 * ever moves it. Applied per FACE and per RANGE, not per wall — see panelRanges().
 */
const PANEL_BARE_ROOMS = ['Storage'];
const DOOR_W = 1.8;
const DOOR_H = 2.6;
// "Outside Place" front door (T06) — EAST wall of the work room, the wall the
// office backs onto. It used to be on the south wall at [12, 11.8]; moving it
// here puts the exit at the far end of the floor from the dock, so a shift that
// ends at the door is a walk across the building rather than a step.
const DOOR_POS: [number, number] = [16.8, 4];
// ⚠ The INTERACTION point is the engine's `FRONT_DOOR`, not a local copy (T74): the engine has to
// check the same distance when it honours `exitOutside`, and two copies of a win-condition radius
// is one edit away from a prompt that offers an exit the command then refuses.
const DOOR_INTERACT: [number, number] = [FRONT_DOOR.x, FRONT_DOOR.z];
// escalation tiers by distance to the door (prototype calibration)
const DOOR_TIER_1 = 10;
const DOOR_TIER_2 = 5.5;
const DOOR_TIER_3 = 3;
/** Distance at which the edge darkening is at full. Closer than tier 3, so the frame is still
 *  bright when the shaking starts and only closes in over the last step. */
const DOOR_VIG_FULL = 0.6;
/**
 * T76 — how far the front door swings when the player walks out, in radians.
 *
 * ~110°, past square-on. A 90° leaf is flush with the wall and reads as a hinge problem; past
 * square it is clearly OUT of the way, which is what a door you are walking through has to be.
 */
const FRONT_DOOR_SWING_MAX = 1.92;
/**
 * T76 — where the walk-out ends up, on the lawn beyond the front door.
 *
 * ⚠ MEASURED, NOT GUESSED, and the first guess was wrong in a way only a screenshot showed. The
 * first version put the player at 20.5 facing EAST — away from the building, "so the last thing
 * they see of it is behind them" — and that framed a WALL OF TREES. The grove is built out past
 * the hedge and it is dense: standing at 20.5 looking east fills the frame with trunks and canopy
 * boxes, which is an anticlimax for the one beat the whole game has been building to.
 *
 * So the player ends up looking BACK at the building instead: the warehouse they just left, with
 * its front door standing open and the room's light still on behind the glass. That is the shot
 * that says "I am outside and I am not going back in", and it is the only framing out here with
 * the building in it at all.
 *
 * x 21.5 clears the hedge (a 1.1 x 0.75 x 9.0 box at x 18.9, so 18.35..19.45) with room to spare —
 * anything under ~19.5 stands the camera inside foliage.
 */
const WALK_OUT_TO: [number, number] = [21.5, 4];
/**
 * T76 — the heading the walk-out ends on: WEST, back at the building.
 *
 * Forward is `(-sin yaw, -cos yaw)`, so +π/2 is -x. ⚠ It is reached on the SAME ease as the
 * position, so the camera turns through 180° while it travels — an arc rather than a walk-then-turn.
 * That reads as turning your head as you step onto the grass, which is the move; if it ever reads
 * as a spin, the fix is a second settle for the turn, not a slower rate on this one.
 */
const WALK_OUT_YAW = Math.PI / 2;
/**
 * T76 — the walk-out's timeline, in seconds from the keypress. Tuning, not settled: the whole
 * beat is ~4 s, which is long enough to read as a departure and short enough that a player who
 * meant to look at the car park does not sit in it.
 *
 * ⚠ THE HOLD IS THE POINT, and the first pass did not have one. The fade used to start at 2.3 s,
 * which is the instant the step-out settle finishes — so the player arrived on the lawn and the
 * white-out landed on them the same frame, and the one shot the whole beat exists for (outside,
 * looking back at the door you left open) was covered before it could be read. Screenshotted at
 * 2.1 s and got a white frame.
 *
 * So the walk is faster and the fade is later: the destination is reached by ~2.0 s, the player
 * stands on the grass looking back for a full second, and only then does the daylight take the
 * frame.
 */
const WALK_OUT_WALK_AT = 0.55;
const WALK_OUT_FADE_AT = 3.0;
const WALK_OUT_DONE_AT = 4.0;
/**
 * The step-out's ease rate. `settleTo`'s exponential never quite arrives, so this is the number
 * that decides where the player is when the fade starts: at 1.6 they were still 0.6 m short of
 * the lawn and 8° off the heading when the white-out began, which is most of the way through the
 * turn and reads as a camera caught mid-motion.
 */
const WALK_OUT_RATE = 2.0;
/**
 * How dark the corners get at full strength, as a fraction of the frame. 0.78 leaves a corner
 * at 22% of its original brightness when the player is at the door.
 *
 * Tuned by eye at the door, not measured: this is the one warehouse knob whose answer is
 * "does it feel like the room is closing in", and no probe in this environment can tell.
 * Raising it scales the whole curve — at the 0.05 strength part way in it moves the corner by
 * less than 1/255, so this reads as "stronger at the top end" rather than "darker everywhere".
 */
const VIGNETTE_DEPTH = 0.78;
const PLAYER_HEIGHT = 1.7;
const PLAYER_R = 0.4;
const MOVE_SPEED = 5; // units/sec
const SPRINT_MULT = 1.75; // Shift = sprint
const CROUCH_SPEED = 0.5; // C = crouch
const EYE_CROUCH = 0.95; // crouched eye height vs PLAYER_HEIGHT
// Eye-height ease while standing up from the desk. The crouch ease (dt*12) is a snap and is
// right for tapping C; run at that rate the arrival rise reads as a camera glitch rather than
// a person standing up, so the rise gets its own, slower constant and hands the fast one back
// once it is done. See WarehouseComponent: the player spawns crouched at the trading monitor
// they just walked away from.
const EYE_RISE_RATE = 3.2;
const EYE_EASE_RATE = 12;
/**
    Postures. Each is an eye height and the rate the eye travels at to get there — the same
    ease the arrival rise uses, because "the opposite of getting up" has to read as the same
    motion played backwards, not as a different kind of movement.
    SIT sits ABOVE crouch: slumped at a monitor is not a crouch, and using the crouch height
    for it would make sitting down look like hiding.
    LIE is below the cot mattress (0.55) because the eye on a pillow is under the top sheet's
    plane, and looking up at the ceiling from standing height is not lying down.
*/
const EYE_SIT = 1.3;
// Measured off the placed prop, not guessed: the cot's mattress top is at world y 0.41, so
// the eye on a pillow sits ~0.11 over it. The old 0.4 put the eye INSIDE the mattress.
const EYE_LIE = 0.52;
const EYE_SIT_RATE = 2.6;
const EYE_LIE_RATE = 2.0;
/** Waking is slower than going to sleep: getting up in the morning is not a snap. */
const EYE_WAKE_RATE = 1.6;
/**
    The longest a posture change is allowed to take before it is FORCED to arrive.
    The slowest pose is waking at 1.6/s, which converges in about 3.5 s from a full turn;
    6 s is generous for that and short enough that a stuck controller is a hiccup, not a
    quit. Every key and every mouse movement is eaten while a settle runs, so without this
    a settle that never arrived would be a permanently dead player.
*/
/**
 * How fast a rat's mesh turns to follow its heading, as a FRACTION PER SECOND (T74).
 *
 * ⚠ It used to be "fraction per frame", which made the turn rate depend on the frame rate: half
 * the speed on a 30 Hz machine, twice as fast on a 120 Hz one, and — the part that was reported —
 * visibly laggy under a heavy scene. Expressed per second and multiplied by `dt`, the same 90°
 * reversal takes the same wall-clock time everywhere.
 *
 * Module-level rather than a static: it is read from an instance method, where a static would have
 * to be qualified, and it is tuning — the same shelf as RAT_PAN_RATE above.
 */
const RAT_HEADING_EASE = 14;

const SETTLE_MAX_MS = 6000;
/**
 * How fast the rat-reveal pan turns (T74). ⚠ PROVISIONAL TUNING.
 *
 * SLOWER than every posture rate above (2.6–3.2) on purpose: those are a body settling, and a
 * fast one reads as a hiccup. This is a head turning to watch something, and at 2.6 a 90° turn
 * finishes before the player can follow it — the reveal would be over before it was seen, which
 * is the whole beat. 1.4 lands a quarter turn in roughly half a second.
 */
const RAT_PAN_RATE = 1.4;
/**
 * How long the rat-reveal pan may keep turning the camera before it gives up (T74).
 *
 * ⚠ A DEADLINE, not a duration. The ease is exponential so it approaches the target forever without
 * quite landing, and without this the camera would hold the player's aim for the life of the visit
 * if they never moved. It is also the safety net under `cancelRatPan`: an input cancels the pan,
 * but a player who never touches anything still gets their aim back.
 */
const RAT_PAN_MAX_MS = 2500;
/**
 * The keys that walk (T74) — used to end the rat-reveal pan, and nothing else.
 *
 * ⚠ It has to be a real set rather than a check inside `movePlayer`, because that method returns
 * early on `busy`/`moveLocked` and the pan would survive the keypress that was supposed to cancel
 * it. Sprint and crouch are NOT in here: they change how fast the player moves, not whether they
 * are moving, and cancelling the reveal on a held Shift would be worse than not having it.
 */
const MOVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const INTERACT_RANGE = 2.5;

/**
 * What a package's prompt calls it (T75). ONE function, because the label is drawn at two sites —
 * the carried crate and the crate on the floor — and the two copies are how "crate (0 guns inside)"
 * survived a fix that only reached one of them.
 *
 * ⚠ A holster box holds no guns. `crate (0 guns inside)` reads as a bug report rather than as
 * contents, so the label follows what is actually in the box.
 */
function packageLabel(pkg: Package): string {
  return pkg.holsters
    ? `box of holster stock (${pkg.holsters})`
    : `crate (${pkg.count} guns inside)`;
}
/** Shortest signed turn from `from` to `to`, so easing a heading never takes the long way. */
function angDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
/**
 * Line-of-sight boxes are inflated by this before the segment test, so a prop resting hard
 * against a wall — whose centre the physics solver can leave a centimetre inside the collider
 * — is still reachable. Small enough that no real wall opens a hole: the thinnest collider
 * here is 0.20 m, and this takes 3 cm off each face of it.
 */
const LOS_INSET = 0.03;

/**
 * Player containment backstop, in world units, derived from ROOMS rather than typed out.
 *
 * The clamp in movePlayer() is only meant to stop a physics hiccup from ejecting the
 * player into the void — the walls are supposed to do the real work. Hardcoding it meant
 * every map edit had to remember to widen it too, and forgetting produced an invisible
 * wall that collision tests could not tell apart from a real one.
 */
const MAP_BOUNDS = (() => {
  const pad = WALL_T / 2 + PLAYER_R; // wall centreline -> walkable face
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const r of ROOMS) {
    x0 = Math.min(x0, r.x0);
    x1 = Math.max(x1, r.x1);
    z0 = Math.min(z0, r.z0);
    z1 = Math.max(z1, r.z1);
  }
  return { x0: x0 + pad, x1: x1 - pad, z0: z0 + pad, z1: z1 - pad };
})();

// Where a warehouse visit begins: in the office, standing at the trading computer you just
// walked away from (T02's anchor). Derived from the desk rather than hardcoded, so moving
// the desk moves the entry point instead of leaving the player spawning in a wall.
// The 0.6 is on the side AWAY from the desk, and which side that is depends on the yaw:
// it used to be +0.6 because the desk sat north of the anchor, and the desk is now south
// of it, so the offset is negative. Deriving the spawn from the desk is still the right
// call — but the SIGN is a fact about the layout, not something the derivation gives you,
// and getting it wrong spawns the player inside the desk they are meant to be looking at.
const SPAWN: [number, number] = [DESK_INTERACT[0], DESK_INTERACT[1] - 0.6];
/** Which way the player looks on arrival: at the trading computer, not away from it.
 *  The desk was turned around with DESK_YAW, so the screen is on the far side of the anchor
 *  and the eye has to turn with it. Left at 0 this spawns you facing the north wall. */
const SPAWN_YAW = Math.PI;

/**
 * The lens: barrel bend at the frame edges, chromatic aberration that rides the SAME
 * weight curve, and animated coloured grain over the whole thing.
 *
 * All three live in ONE pass on purpose. CA has to be weighted by the distortion or it
 * stops reading as a lens — a uniform CA is the same colour fringe in the middle of the
 * frame as at the corner, which is a glitch, not glass. Sharing `w` makes the fringe
 * appear exactly where the geometry is bending.
 *
 * Sits AFTER OutputPass, so grain is added in DISPLAY space — tone-mapped and sRGB
 * encoded, i.e. over the top of the finished image.
 *
 * The first version ran before OutputPass, which is where grain physically belongs (it
 * is in the exposure, not on the print) and it was wrong for this: a fixed linear delta
 * is CLIPPED at both ends. Blacks could only take the positive half of the swing and
 * whites could only take the negative, so the grain vanished from the dark corners and
 * the fluorescent panels and survived only in mid-tones. Grain has to be added where the
 * tonal range is perceptually even, or "uniform grain" is not uniform.
 */
/**
 * Shipped lens strengths (T51). Named rather than inline because `setFlatLens` restores
 * these on untick, and a restore that re-types them is a restore that drifts.
 */
const LENS_CA = 0.006;
const LENS_FISHEYE = 0.09;
const LENS_GRAIN = 0.26;
const LENS_GRAIN_CHROMA = 0.08;

const LensGrainShader = {
  uniforms: {
    tDiffuse: { value: null as unknown as THREE.Texture },
    /** Base chromatic aberration, in UV. Scaled by (0.25 + 2w), so the centre is nearly
     *  CA-free and a corner gets 2.25x this. */
    caStrength: { value: LENS_CA },
    /** Barrel amount, as a fraction of the corner's radius. 0.09 pulls a corner's sample 9%
     *  toward centre: a doorframe bows visibly, a wall corner still reads as a corner. */
    fisheye: { value: LENS_FISHEYE },
    /** Luminance grain, in display units. 0.06 read as too subtle in a large flat white
     *  room; 0.12 read as present but not uneasy. Measured mid-tone sd against grain=0:
     *  0.0067 baseline, 0.0139 at 0.12, 0.0218 at 0.20 — so it scales roughly linearly.
     *  AMPLITUDE is the only strength lever this shader has: grainScale was measured to not
     *  move sd at all. Over a dark carpet 0.19 gives sd 6.3/255, which reads as present but
     *  not uneasy; 0.26 is ~8.7/255. */
    grain: { value: LENS_GRAIN },
    /** Per-channel residual grain — the "coloured" half. Kept well under the luminance
     *  term: full-strength independent noise per channel is rainbow speckle, not film. */
    grainChroma: { value: LENS_GRAIN_CHROMA },
    /** Unused by the shader itself; the cell size comes from the `res` uniform, which is
     *  the CSS size divided by GRAIN_CELL_CSS. */
    /** Grain cell size. Tried as a way to boost visibility and it does NOT do that: sd over
     *  a flat carpet measures 0.0248 at scale 1.0, 0.0248 at 0.6 and 0.0248 at 0.4 — cell
     *  size changes the CHARACTER of the grain, never its amplitude. It is set to 0.6 because
     *  coarser cells read as more present at equal strength, not because they are stronger. */
    grainScale: { value: 0.6 },
    res: { value: new THREE.Vector2(1, 1) },
    time: { value: 0 },
    /** Chroma boost applied before the palette snap (T51), as an extrapolation away from
     *  luma: 1.0 doubles saturation. CGA-only, so it cannot leak into the shipped look.
     *
     *  Exists because nearest-entry snapping in RGB sends dark muted colours to grey — the
     *  carpet base measures rgb(103,68,53), which is 39 from grey 8 and 86 from red 4. Pushing
     *  chroma up moves those pixels toward the saturated entries instead. The earlier "a 1.8x
     *  boost buys nothing" note in the ticket is VOID: it was measured on the swiftshader scene
     *  with blank floor and wall textures.
     */
    cgaChroma: { value: 0 },
    /**
     * Circular edge darkening, 0 = off. Driven by proximity to the Outside Place door, so it
     * is 0 for essentially the whole warehouse and the shipped look is bit-identical to what
     * it was before this existed.
     */
    vignette: { value: 0 },
    /** CGA render mode (T51). 1 snaps the finished frame to the nearest of `pal`. Off by
     *  default: the lens pass above is the shipped look and this is the experiment. */
    cga: { value: 0 },
    /**
     * The photo station's live simulation (tickets/T69). All three are ZERO outside it, so the
     * shipped look is bit-identical to what it was before this existed.
     *
     *  - `simDefocus` a soft blur for a lens that is not focused. Before this, focus was a knob
     *    whose only consequence was a number in the grade: the player could not see what the
     *    wheel did, so the wheel taught nothing.
     *  - `simSmear` (PIXELS of image travel during the exposure) + `simSmearDir` its direction. This is
     *    what a slow shutter is: the frame records the whole wander instead of one instant of it.
     *  - `simPx` the drawing buffer's pixel size in UV, so the radii above are in pixels and not
     *    in grain cells. `res` is deliberately in CSS pixels (see the resize handler), which is
     *    the wrong unit for a blur radius — dividing by it would make the smear finer on a retina
     *    display than on a 1x one, the same trap the grain cell size already documents.
     */
    simDefocus: { value: 0 },
    simSmear: { value: 0 },
    simSmearDir: { value: new THREE.Vector2(1, 0) },
    simPx: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    /** The 16 CGA/EGA colours, filled once from `PALETTE` at construction. A uniform rather
     *  than GLSL literals because GLSL ES 1.0 has no array-initialiser syntax, and because a
     *  second hardcoded copy of the palette would drift from the one the DOS HUD is painted
     *  with — which is the whole thing this mode is for. */
    pal: { value: [] as THREE.Vector3[] },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float caStrength;
    uniform float fisheye;
    uniform float grain;
    uniform float grainChroma;
    uniform float grainScale;
    uniform vec2 res;
    uniform float time;
    uniform float vignette;
    uniform float cga;
    uniform float cgaChroma;
    uniform float simDefocus;
    uniform float simSmear;
    uniform vec2 simSmearDir;
    uniform vec2 simPx;
    uniform vec3 pal[16];
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    /**
     * Bell-shaped noise in [-0.5, 0.5]. A sum of three uniforms (Irwin-Hall n=3) is the
     * cheap honest answer to "gaussian": it is genuinely peaked, it needs no transcendental
     * functions, and unlike a single uniform it has no hard edges in the distribution.
     */
    float gauss(vec2 p) {
      return (hash12(p) + hash12(p + 7.13) + hash12(p + 19.71)) * 0.3333333 - 0.5;
    }

    void main() {
      vec2 c = vUv - 0.5;
      // dot(c,c) is 0.5 at a corner, so r2*r2 is 0.25 there — x4 normalises w to sweep
      // exactly 0 (centre) to 1 (corner). The first version of this line said x16 and
      // claimed 0..1; it actually reached 4, which made the corner bend 24% instead of
      // 6% and pushed CA to ~23 px. The comment was wrong about its own arithmetic.
      // r^4 rather than r^2 is what keeps this "around the edges": at half-radius w is
      // already down to 0.06, so the middle of the frame is geometrically untouched.
      float r2 = dot(c, c);
      float w = r2 * r2 * 4.0;

      // Barrel: sample nearer the centre as w grows, which bows straight lines outward.
      //
      // The "+ 0.5" IS THE WHOLE POINT OF THIS LINE. c is centred on the frame, so
      // c * k lives in [-0.5, 0.5] and is NOT a UV. Sampling it directly reads only the
      // bottom-left quadrant of the render target, and CLAMP_TO_EDGE smears the other
      // three quarters out of that quadrant's edges — the entire screen showed one
      // quadrant. The pass this replaced sampled at vUv + d; rewriting it as an absolute
      // sample position dropped the offset back on and nothing errored, because the
      // shader still compiled and still produced a plausible-looking (wrong) image.
      //
      // NOTE: this comment deliberately contains no GRAVE ACCENTS. It lives inside a
      // GLSL template literal, and one stray accent character closes the string three
      // lines early — which cost three build cycles to spot.
vec2 d = c * (1.0 - fisheye * w) + 0.5;

      // CA on the same weight — the fringe grows exactly where the lens bends.
      vec2 off = c * caStrength * (0.25 + w * 2.0);
      vec4 mid = texture2D(tDiffuse, d);

      // The photo station's simulation. Guarded on the two strengths so the warehouse frame
      // never pays for the taps, and BEFORE the CA fetches below are mixed in — the CA reads
      // mid for its green channel, so a blurred mid is a blurred green too, which is what an
      // out-of-focus frame does to fringing rather than a special case.
      //
      // ⚠ NO GRAVE ACCENTS IN THIS FILE. It is a GLSL template literal and one stray backtick
      // closes the string three lines early; the compiler then reports a TypeScript error about
      // an untyped variable three screens away. The barrel block above has carried this warning
      // since T51, and it was worth re-learning the hard way.
      if (simDefocus > 0.004 || simSmear > 0.5) {
        vec4 acc = mid;
        float n = 1.0;
        if (simDefocus > 0.004) {
          // Four taps on the axes: a plus-pattern bokeh. Cheap, and at this lo-fi resolution a
          // radial 8-tap disc is indistinguishable from it in motion.
          float r = simDefocus * 7.0;
          acc += texture2D(tDiffuse, d + simPx * r * vec2( 1.0, 0.0));
          acc += texture2D(tDiffuse, d + simPx * r * vec2(-1.0, 0.0));
          acc += texture2D(tDiffuse, d + simPx * r * vec2(0.0, 1.0));
          acc += texture2D(tDiffuse, d + simPx * r * vec2(0.0,-1.0));
          n += 4.0;
        }
        if (simSmear > 0.5) {
          // A LINE smear along the camera's ACTUAL motion, four taps each side. simSmear is now
          // a DISTANCE IN PIXELS — how far the picture travelled while the shutter was open,
          // measured off the camera every frame — so there is no scale factor here any more. The
          // old "simSmear * 26.0" was a guess about a magnitude; this is the measurement.
          // (NO GRAVE ACCENTS — see the warning above.)
          //
          // The taps span ±r/2 so the SMEAR ITSELF is r pixels long, which is the thing being
          // represented. Under-sampling a long smear bands it, which is why the tap count is four
          // rather than three; at 220 px that is a sample every 27 px, close enough at this
          // resolution and this grain level.
          vec2 dir = normalize(simSmearDir + vec2(0.0001));
          float r = simSmear * 0.5;
          for (int k = 1; k <= 4; k++) {
            float t = float(k) / 4.0 * r;
            acc += texture2D(tDiffuse, d + simPx * dir * t);
            acc += texture2D(tDiffuse, d - simPx * dir * t);
            n += 2.0;
          }
        }
        mid = acc / n;
      }
      vec3 col = vec3(
        texture2D(tDiffuse, d + off).r,
        mid.g,
        texture2D(tDiffuse, d - off).b
      );

      // time is WRAPPED, not raw. The hash input is gp + time, and gp already reaches
      // ~640; letting time climb for a long session eats the float32 fraction the hash
      // depends on and the noise turns patchy. mod() keeps the input small forever.
      vec2 gp = vUv * res * grainScale + vec2(mod(time, 512.0));
      float nL = gauss(gp);
      // Chroma is the RESIDUAL against the luminance grain, so the shared part stays
      // neutral and only the difference tints.
      vec3 chroma = vec3(
        gauss(gp + 31.7) - nL,
        gauss(gp + 53.1) - nL,
        gauss(gp + 79.3) - nL
      );
      col += nL * grain + chroma * grainChroma;

      // Circular vignette, driven by how close the player is to the Outside Place door.
      //
      // Aspect-corrected: c is vUv-0.5, which on a wide frame is a rectangle, so an uncorrected
      // radius would darken into an ELLIPSE. res.x/res.y keeps it a circle. r is 1 at the
      // middle of the top or bottom edge and about 2 at a 16:9 corner, so smoothstep from
      // 0.45 leaves the middle of the frame untouched and bites hardest at the corners.
      //
      // Deliberately BEFORE the CGA snap below. That block is documented as last "so nothing
      // is added after this" — a vignette applied after it would push corner pixels off the
      // palette and break the 16-colour guarantee the whole mode exists to demonstrate.
      // Applied before, the darkened edges quantise to darker palette entries instead, which
      // is what a real 16-colour machine would do.
      float vr = length(c * vec2(res.x / max(res.y, 1.0), 1.0)) * 2.0;
      float vw = smoothstep(0.45, 1.35, vr);
      col *= 1.0 - vignette * ${VIGNETTE_DEPTH} * vw;

      // CGA mode (T51). LAST, on purpose: the ask is "only the palette", so nothing is added
      // after this. The consequence is that grain no longer reads as grain — 0.26 is +-66/255,
      // wider than the gap between many palette entries, so pixels near a boundary flip between
      // two of them frame to frame. That is an ordered dither, which is what a real 16-colour
      // machine produces instead of film grain, but it is not what the grain slider was tuned
      // for; grain=0 does NOT give clean flat quantisation, it leaves the chroma residual
      // below at grainChroma, which is an independent term. Both have to be zeroed.
      //
      // Distances are in DISPLAY space, not linear. This pass runs after OutputPass, so
      // tDiffuse is already sRGB-encoded and the palette hexes are sRGB too — comparing
      // against linear values here would drag every pick toward black.
      //
      // A loop with a running minimum rather than dynamic indexing: GLSL ES 1.0 only allows
      // constant-index-expressions, and a for-loop counter with constant bounds is the one
      // form that is portable.
      if (cga > 0.5) {
        // Grade BEFORE snapping. Inside the cga branch on purpose: this is a CGA-mode
        // control, and a uniform that also fires in the shipped look is a regression.
        if (cgaChroma > 0.0) {
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = clamp(mix(vec3(luma), col, 1.0 + cgaChroma), 0.0, 1.0);
        }
        float best = 1e9;
        vec3 pick = col;
        for (int i = 0; i < 16; i++) {
          vec3 diff = col - pal[i];
          float d = dot(diff, diff);
          if (d < best) {
            best = d;
            pick = pal[i];
          }
        }
        col = pick;
      }

      gl_FragColor = vec4(col, mid.a);
    }`,
};

// ---- procedural office finishes (prototype; real textures later) ----

/** Draw to an offscreen canvas and return a tiling sRGB texture. */
function makeTexture(size: number, repX: number, repY: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const cvs = document.createElement('canvas');
  cvs.width = size;
  cvs.height = size;
  draw(cvs.getContext('2d')!, size);
  const tex = new THREE.CanvasTexture(cvs);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Grayscale height canvas helper (mid-gray = flat). */
function heightCanvas(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const cvs = document.createElement('canvas');
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  draw(ctx, size);
  return cvs;
}

/** Sobel a grayscale height canvas into a tangent-space normal map texture. */
function normalFromHeight(src: HTMLCanvasElement, strength: number, repX: number, repY: number): THREE.CanvasTexture {
  const s = src.width;
  const data = src.getContext('2d')!.getImageData(0, 0, s, s).data;
  const cvs = document.createElement('canvas');
  cvs.width = s;
  cvs.height = s;
  const ctx = cvs.getContext('2d')!;
  const img = ctx.createImageData(s, s);
  const h = (x: number, y: number) => data[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * s + x) * 4;
      img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cvs);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  // high-frequency normals alias into glitter at grazing angles without this
  tex.anisotropy = 8;
  return tex;
}

/** Eggshell sheet rock with a faint roller speckle + orange-peel normals. */
function sheetrockTexture(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const map = makeTexture(256, 4, 2, (ctx, s) => {
    ctx.fillStyle = '#e9e4d8';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 2600; i++) {
      const v = 200 + Math.floor(Math.random() * 40);
      ctx.fillStyle = `rgba(${v}, ${v - 4}, ${v - 12}, 0.16)`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 1.5, 1.5);
    }
  });
  const height = heightCanvas(256, (ctx, s) => {
    ctx.filter = 'blur(1.5px)'; // soft orange-peel blobs, not spikes
    for (let i = 0; i < 1200; i++) {
      const v = 100 + Math.floor(Math.random() * 56);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.beginPath();
      ctx.arc(Math.random() * s, Math.random() * s, 1 + Math.random() * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.filter = 'none';
  });
  return { map, normalMap: normalFromHeight(height, 2.0, 4, 2) };
}

/**
 * The two paneling tones. `shipped` is the wood; `cga` is the same plank structure dimmed and
 * pulled off red, swapped in only while CGA mode is on.
 *
 * WHY TWO, rather than one tone tuned to work in both. The chroma grade extrapolates away from
 * luma, and at k=2.0 the shipped tone lands on **light red 12 across nearly the whole light
 * range** — modelled through three.js's actual ACES fit, and it matches what was seen in play.
 * Dimming alone does NOT fix it: dimming walks the pixel from light red 12 toward red 4, because
 * red 4 is the darker entry. What pulls it to brown 6 is losing the red dominance, and that
 * means an olive-leaning albedo — rgb(105,85,20) folds to brown 6 from light 0.3 to 1.5 at every
 * chroma setting. But that tone looks like dark olive in full colour, which is not the wood that
 * was approved. So: two tones, and the CGA one is only ever seen as flat brown 6.
 *
 * Every value here is computed, not eyeballed. A natural oak (about rgb(150,110,70)) folds to
 * CGA grey 8 at every light level and reads as a grey stripe.
 */
interface WoodTone {
  base: string;
  /** Base of the grain streaks; the seam and arris are derived from it. */
  grain: number;
  seam: string;
  arris: string;
}

const WOOD_TONES: { shipped: WoodTone; cga: WoodTone } = {
  shipped: { base: '#aa5f2d', grain: 170, seam: '#6b3a1a', arris: '#c07a3e' },
  cga: { base: '#695514', grain: 105, seam: '#3e320c', arris: '#7d6820' },
};

/** Oak-ish paneling: two vertical planks a tile, a shadowed groove at each seam with a lit
 *  arris beside it, and long grain running UP the plank.
 *
 *  Drawn to fill PANEL_H so the grain never tiles vertically.
 */
function woodPanelTexture(tone: WoodTone): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const map = makeTexture(256, 1, 1, (ctx, s) => {
    ctx.fillStyle = tone.base;
    ctx.fillRect(0, 0, s, s);
    // grain: vertical streaks only. A horizontal streak on a vertical plank reads as a scratch.
    for (let i = 0; i < 900; i++) {
      const d = Math.random() < 0.5 ? -22 : 16;
      ctx.fillStyle = `rgba(${tone.grain + d}, ${Math.round(tone.grain * 0.56) + d}, ${Math.round(tone.grain * 0.26) + Math.round(d * 0.6)}, 0.18)`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 8 + Math.random() * 60);
    }
    for (const x of [0, s / 2]) {
      ctx.fillStyle = tone.seam; // groove
      ctx.fillRect(x - 2, 0, 4, s);
      ctx.fillStyle = tone.arris; // arris catching the light
      ctx.fillRect(x + 2, 0, 2, s);
    }
  });
  const height = heightCanvas(256, (ctx, s) => {
    ctx.filter = 'blur(1px)';
    for (let i = 0; i < 500; i++) {
      const v = 118 + Math.floor(Math.random() * 20);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 10 + Math.random() * 50);
    }
    ctx.filter = 'none';
    for (const x of [0, s / 2]) {
      ctx.fillStyle = '#404040'; // the groove is recessed; the arris is not raised again
      ctx.fillRect(x - 2, 0, 4, s);
    }
  });
  return { map, normalMap: normalFromHeight(height, 1.6, 1, 1) };
}

/** Scale a BoxGeometry's U by `times`, so one tiled texture keeps a constant physical width
 *  no matter how long the slab is. V is left alone: every panel field is the same height and
 *  the texture is drawn to fill exactly that height. */
function scaleU(g: THREE.BoxGeometry, times: number): void {
  const uv = g.attributes['uv'] as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * times);
  uv.needsUpdate = true;
}

/** 512px spans 2m: four 0.5m linoleum tiles with grout lines and flecks.
 *  Height pass: recessed grout channels + raised flecks for the normal map. */
function linoleumTexture(repX: number, repY: number): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const map = makeTexture(512, repX, repY, (ctx, s) => {
    ctx.fillStyle = '#8d8a70'; // grout: muted olive-gray, not warm gray
    ctx.fillRect(0, 0, s, s);
    const t = s / 4;
    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        const v = (tx + ty) % 2 === 0 ? 0 : -12;
        // pale yellow-green tile face (subtle contrast against eggshell walls)
        ctx.fillStyle = `rgb(${194 + v}, ${196 + v}, ${162 + v})`;
        ctx.fillRect(tx * t + 2, ty * t + 2, t - 4, t - 4);
        for (let i = 0; i < 60; i++) {
          const g = 140 + Math.floor(Math.random() * 80);
          ctx.fillStyle = `rgba(${g}, ${g}, ${g - 24}, 0.25)`;
          ctx.fillRect(tx * t + Math.random() * t, ty * t + Math.random() * t, 2, 2);
        }
      }
    }
  });
  const height = heightCanvas(512, (ctx, s) => {
    const t = s / 4;
    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        const v = 122 + Math.floor(Math.random() * 12);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(tx * t + 3, ty * t + 3, t - 6, t - 6);
        for (let i = 0; i < 60; i++) {
          const g = Math.random() < 0.5 ? 150 : 100;
          ctx.fillStyle = `rgb(${g},${g},${g})`;
          ctx.fillRect(tx * t + Math.random() * t, ty * t + Math.random() * t, 2, 2);
        }
      }
    }
    ctx.filter = 'blur(1px)';
    ctx.strokeStyle = '#303030'; // grout sits below the tile face
    ctx.lineWidth = 5;
    for (let i = 0; i <= 4; i++) {
      ctx.beginPath();
      ctx.moveTo(i * t, 0);
      ctx.lineTo(i * t, s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * t);
      ctx.lineTo(s, i * t);
      ctx.stroke();
    }
    ctx.filter = 'none';
  });
  return { map, normalMap: normalFromHeight(height, 1.6, repX, repY) };
}

/** Bold 70s "Shining"-style carpet: burnt-red base, mustard/avocado diamond lattice.
 *  Height pass: pile tufts for a soft normal map. */
function carpetTexture(repX: number, repY: number): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const map = makeTexture(512, repX, repY, (ctx, s) => {
    ctx.fillStyle = '#6e2a1c';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 4000; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,200,120,0.05)';
      ctx.fillRect(Math.random() * s, Math.random() * s, 2, 1);
    }
    const dia = (cx: number, cy: number, r: number, col: string) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
    };
    const corners: Array<[number, number]> = [[0, 0], [s, 0], [0, s], [s, s]];
    for (const [cx, cy] of corners) {
      dia(cx, cy, s * 0.28, '#c89b3c');
      dia(cx, cy, s * 0.18, '#2e2620');
      dia(cx, cy, s * 0.08, '#d8b054');
    }
    dia(s / 2, s / 2, s * 0.28, '#3f5d3a');
    dia(s / 2, s / 2, s * 0.18, '#2e2620');
    dia(s / 2, s / 2, s * 0.08, '#d8b054');
    // half-diamonds on the edges keep the lattice continuous across repeats
    dia(s / 2, 0, s * 0.14, '#8a5a20');
    dia(s / 2, s, s * 0.14, '#8a5a20');
    dia(0, s / 2, s * 0.14, '#8a5a20');
    dia(s, s / 2, s * 0.14, '#8a5a20');
  });
  const height = heightCanvas(512, (ctx, s) => {
    ctx.filter = 'blur(1.5px)'; // soft pile; sharp 1px tufts glint under the point lights
    for (let i = 0; i < 9000; i++) {
      const v = 110 + Math.floor(Math.random() * 36);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 1, 2);
    }
    ctx.filter = 'none';
  });
  // NOTE: no roughnessMap — a roughnessMap on this material produced speckle
  // glitter under the point-light grid (isolated live: removing only the map
  // cleaned it up). Sheen + soft normals carry the fabric read instead.
  return { map, normalMap: normalFromHeight(height, 0.8, repX, repY) };
}

/** 512px spans 1.2m: 2x2 acoustic tiles with the T-bar grid.
 *  Height pass: stippled tile face + recessed T-bar channels. */
function ceilingTexture(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  // Matches the ceiling plane in buildMap(): 34 x 31 over the core footprint plus annex.
  const repX = 34 / 1.2;
  const repY = 31 / 1.2;
  const map = makeTexture(512, repX, repY, (ctx, s) => {
    ctx.fillStyle = '#e6e4dc';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 5000; i++) {
      const g = 150 + Math.floor(Math.random() * 60);
      ctx.fillStyle = `rgba(${g}, ${g}, ${g - 6}, 0.35)`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
    }
    ctx.strokeStyle = '#aeb2b8';
    ctx.lineWidth = 6;
    ctx.strokeRect(0, 0, s, s);
    ctx.beginPath();
    ctx.moveTo(s / 2, 0);
    ctx.lineTo(s / 2, s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, s / 2);
    ctx.lineTo(s, s / 2);
    ctx.stroke();
  });
  const height = heightCanvas(512, (ctx, s) => {
    for (let i = 0; i < 5000; i++) {
      const g = 100 + Math.floor(Math.random() * 56);
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
    }
    ctx.filter = 'blur(1px)';
    ctx.strokeStyle = '#404040'; // T-bar channels sit below the tiles
    ctx.lineWidth = 9;
    ctx.strokeRect(0, 0, s, s);
    ctx.beginPath();
    ctx.moveTo(s / 2, 0);
    ctx.lineTo(s / 2, s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, s / 2);
    ctx.lineTo(s, s / 2);
    ctx.stroke();
    ctx.filter = 'none';
  });
  return { map, normalMap: normalFromHeight(height, 2.5, repX, repY) };
}

/** Interior walls: axis, plane coordinate, run a..b, door centers along the run. */
/**
 * ONE wall run. T54 phase 2: the map is this table plus ROOMS, and `buildWalls()` is the only
 * thing that turns a row into geometry. The wood dado (T52), the door leaves and the room
 * signs are all DERIVED from these entries, so a layout that rewrites them cannot leave a
 * doorway signless or a wall accidentally paneled.
 *
 * Before this, the interior was a table and the perimeter was seven imperative `addWall()`
 * calls plus `addFrontWall()` — so "the map" existed in two places and the perimeter was the
 * half nobody could read. That split is what the earlier door-sign bug fell into.
 */
interface WallRun {
  /** 'x' — the run lies along z, at x = plane. 'z' — along x, at z = plane. */
  axis: 'x' | 'z';
  plane: number;
  /** the run's extent along its own axis */
  a: number;
  b: number;
  /** door centres: a DOOR_W gap, a swinging leaf, and a room sign on EACH face */
  doors: number[];
  /** gaps with NO leaf and NO sign — the front door's opening is an interaction, not a door */
  openings?: number[];
  /** wood dado on both faces. false where the room behind it reads bare */
  panel?: boolean;
  /** an invisible collider across each opening. The glass is the barrier, but the player
   *  must not be able to WALK out of it — room containment stops at ROOMS.x1, not at a wall */
  seal?: boolean;
}

/** The identity fields of a run, as recorded in `wallSpecs` once built. */
type WallKey = Pick<WallRun, 'axis' | 'plane' | 'a' | 'b' | 'doors'> & { interior: boolean };

const INTERIOR_WALLS: WallRun[] = [
  // north row dividers (run along z). No doors here: the office and the storage room are
  // reached only through the work room and the dock, so neither can be used to cut across
  // the photo room.
  { axis: 'x', plane: -5, a: -12, b: -2, doors: [] }, // Storage | Photo
  { axis: 'x', plane: 3, a: -12, b: -2, doors: [] }, // Photo | Office
  // mid divider (run along x, z = -2)
  { axis: 'z', plane: -2, a: -17, b: -5, doors: [-11] }, // Storage | Dock
  { axis: 'z', plane: -2, a: -5, b: 3, doors: [-1] }, // Photo | Work room
  { axis: 'z', plane: -2, a: 3, b: 17, doors: [10] }, // Office | Work room
  // south divider (run along z, x = -5)
  { axis: 'x', plane: -5, a: -2, b: 12, doors: [5] }, // Dock | Work room
  // annex divider (run along z, x = 5). No door: the two annex rooms are reached
  // from the work room, not through each other — same reasoning as the north row.
  { axis: 'x', plane: 5, a: 12, b: 19, doors: [] }, // Clean/Mod | Outgoing
];

/**
 * The building's skin. Written as data for the same reason as INTERIOR_WALLS — and because a
 * layout system that moves rooms has to move the skin with them.
 *
 * The south side is not one straight run: the dock keeps its own wall, and the work room's
 * south wall opens into the annex through a door per room.
 */
/**
 * Which room pairs have NO doorway between them, as a sorted `"A|B"` key.
 *
 * ⚠ This is the ONE thing that cannot be derived from the rects, and it is a design decision rather
 * than a fact about the geometry: the Office, the Photo Room and the two annex rooms are deliberately
 * reached only THROUGH the work room, so no wall between them gets a leaf. Everything else — every
 * wall's plane, extent, and its door's position — falls out of the rects. `test-roomwalls` proves that
 * by deriving all seven walls from the default rects and comparing them to the hardcoded table.
 *
 * Keyed by NAME PAIR, not by index, so a swap carries the ruling with it: if the Office and the Photo
 * Room exchange places, the wall between them still has no door, and the Office's door into the work
 * room moves to the new centre of that shared edge.
 */
/**
 * ⚠ Room pairs whose shared edge is built by `PERIMETER_WALLS`, not by the interior derivation.
 *
 * The work room's south wall opens into the annex through a door per room, and that run is part of
 * the skin — so the derivation has to SKIP those two edges or the building gets every one of them
 * twice: two walls on the same plane and two door leaves in the same doorway. Measured, not guessed —
 * `door:z12:0` and `door:z12:0*` were both present from the moment the derivation replaced the
 * hardcoded table, and only showed up once the swap started reporting door ids.
 */
const PERIMETER_HANDLES: ReadonlySet<string> = new Set<string>([
  ['Main Work Room', 'Cleaning / Mod'].sort().join('|'),
  ['Main Work Room', 'Outgoing (sale floor)'].sort().join('|'),
]);

/**
 * The edges of the building that have NO doorway, keyed by **SLOT GEOMETRY**, not by room names.
 *
 * ⚠ THIS WAS KEYED BY NAME PAIR, and it is the mechanism behind "there are three doors on the same
 * wall". The rule "Office and Photo Room share a solid wall" is a fact about the BUILDING — where two
 * rects meet — not about who is living in them. Keying it by name meant that exchanging two rooms'
 * identities changed which name pair sat on each edge, so an edge that had been solid acquired a door
 * and one that had a door lost it. The wall graph was supposed to be FIXED and it was moving.
 *
 * Keyed on the touching plane and the overlap extent, both of which never change under the fixed-
 * architecture ruling. `slotEdgeKey` below is the single way to build one.
 */
export function slotEdgeKey(axis: 'x' | 'z', plane: number, a: number, b: number): string {
  return `${axis}${plane}:${a}-${b}`;
}
export const NO_DOOR_EDGES: ReadonlySet<string> = new Set<string>([
  // Office (3..17 x -12..-2) | Photo Room (-5..3 x -12..-2) — the divide at x=3.
  slotEdgeKey('x', 3, -12, -2),
  // Photo Room (-5..3) | Storage (-17..-5) — the divide at x=-5.
  slotEdgeKey('x', -5, -12, -2),
  // Cleaning / Mod (-5..5 x 12..19) | Outgoing (5..17 x 12..19) — the divide at x=5.
  slotEdgeKey('x', 5, 12, 19),
]);

/**
 * Derive the interior walls from the room rects.
 *
 * Two rooms share an interior wall when their rects touch on one axis and overlap on the other. The
 * wall runs along the touching plane across the overlap, and a doorway — unless the pair is in
 * `NO_DOOR_EDGES` — goes at the CENTRE of that overlap.
 *
 * ⚠ This does NOT cover the two edges where the work room opens into the annex: those are in
 * `PERIMETER_WALLS`, which is built separately and is unchanged by a swap because a same-row swap
 * cannot move the building's outline.
 */
export function deriveInteriorWalls(
  rooms: readonly { name: string; x0: number; x1: number; z0: number; z1: number }[],
): WallRun[] {
  const out: WallRun[] = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const A = rooms[i], B = rooms[j];
      let axis: 'x' | 'z' | null = null;
      let plane = 0, a = 0, b = 0;
      if (A.x1 === B.x0 || B.x1 === A.x0) {
        axis = 'x'; plane = A.x1 === B.x0 ? A.x1 : A.x0;
        a = Math.max(A.z0, B.z0); b = Math.min(A.z1, B.z1);
      } else if (A.z1 === B.z0 || B.z1 === A.z0) {
        axis = 'z'; plane = A.z1 === B.z0 ? A.z1 : A.z0;
        a = Math.max(A.x0, B.x0); b = Math.min(A.x1, B.x1);
      }
      if (!axis || b <= a) continue;
      // ⚠ PERIMETER_HANDLES stays name-keyed: those two edges exist because the MAIN WORK ROOM is
      // exempt and never swaps, so their identities really are fixed. NO_DOOR_EDGES does not — it is
      // geometry, and must survive an identity exchange.
      const key = [A.name, B.name].sort().join('|');
      if (PERIMETER_HANDLES.has(key)) continue;
      const noDoor = NO_DOOR_EDGES.has(slotEdgeKey(axis, plane, a, b));
      out.push({ axis, plane, a, b, doors: noDoor ? [] : [(a + b) / 2] });
    }
  }
  return out;
}

const PERIMETER_WALLS: WallRun[] = [
  { axis: 'z', plane: -12, a: -17, b: 17, doors: [] }, // north
  { axis: 'z', plane: 12, a: -17, b: -5, doors: [] }, // south, dock side
  { axis: 'z', plane: 12, a: -5, b: 17, doors: [0, 12] }, // south, work room: a door into each annex room
  { axis: 'z', plane: 19, a: -5, b: 17, doors: [] }, // south, annex outer wall
  // West, split at the storage/dock plane (z = -2) so the dock's section can be bare: it
  // carries the delivery door, and a finished wood dado there reads as office, not loading bay.
  { axis: 'x', plane: -17, a: -12, b: -2, doors: [] }, // west, storage
  { axis: 'x', plane: -17, a: -2, b: 12, doors: [], panel: false }, // west, dock — bare, see buildOverheadDoor
  { axis: 'x', plane: -5, a: 12, b: 19, doors: [] }, // west, annex
  // East, in three runs because the paneling does NOT run through: the work room's stretch is
  // bare (a glazed commercial door with a stainless kick plate does not sit in a wood dado)
  // while the office and the sale floor keep theirs. Splitting here lands the bare/paneled
  // transition on the z = -2 and z = 12 corners rather than mid-run.
  { axis: 'x', plane: 17, a: -12, b: -2, doors: [] }, // east, office
  {
    axis: 'x',
    plane: 17,
    a: -2,
    b: 12,
    doors: [],
    openings: [DOOR_POS[1]],
    panel: false,
    seal: true,
  }, // east, work room — the Outside Place front door
  { axis: 'x', plane: 17, a: 12, b: 19, doors: [] }, // east, sale floor
];

/** How far a sealed opening's invisible collider reaches PAST the slab, toward the room. */
const SEAL_IN = 0.2;

interface WallBox {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * Presentation-only Three.js layer for the warehouse.
 * Authoritative state lives in the engine; this renderer syncs meshes to it
 * and moves the first-person camera. No game rules here.
 */
/**
 * T47 — the decoration layer that hangs off one gun: rust nodules, and at the worst stage
 * a stink haze. Built lazily the first time a gun is dirty enough to need it, because at
 * game start every gun in the pile is at rust 1.0 and most of a session's guns are clean.
 *
 * `key` carries the resolved GLB source, not just the gun id: a mesh built before the GLBs
 * arrive must be allowed to rebuild once they do. Same lesson as the carried-mesh cache.
 */
const cornerSet = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Scratch vectors for the per-frame stink pass — 34 guns a frame, no allocation churn. */
const TMP_V1 = new THREE.Vector3();
const TMP_V2 = new THREE.Vector3();
const TMP_V3 = new THREE.Vector3();
const TMP_V4 = new THREE.Vector3();

interface FoulingDressing {
  key: string;
  root: THREE.Object3D;
  nodules: THREE.InstancedMesh | null;
  spots: NoduleSpot[];
  stink: THREE.Group | null;
  /**
   * Whether this gun is ALLOWED to stink at all (stage 2 only), as opposed to whether it
   * happens to be visible right now. The cull in `animateFouling` has to distinguish the
   * two: an earlier version used `d.stink.visible` as both the intent and the current
   * state, so the cull could only ever hide — and the fix for that let it un-hide a cloud
   * on a gun that had been cleaned. Intent lives here; visibility is derived.
   */
  stinkWanted: boolean;
  /** per-mote animation state, parallel to the Points positions */
  moteSeeds: Array<{ x: number; z: number; phase: number; rise: number }>;
  /** the gun's bounds in root-local space, so the stink cloud is sized to the gun
   *  rather than to a guess */
  bounds: { min: THREE.Vector3; max: THREE.Vector3 };
}

export class WarehouseRenderer {
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera!: THREE.PerspectiveCamera;

  private yaw = SPAWN_YAW;
  private pitch = 0;
  /** Head tilt. Eased toward `goal.roll` like the other two axes; the corruption shake adds
      to it rather than replacing it, or a tilt would snap flat whenever the drums hit. */
  private roll = 0;
  // public: the component reads it for position-parameterized commands (open/drop packages)
  // Arrives crouched: the player is standing up from the desk they were just at. The ease in
  // the frame loop takes it the rest of the way to PLAYER_HEIGHT.
  pos = new THREE.Vector3(SPAWN[0], EYE_CROUCH, SPAWN[1]);
  /** 'stand' is the resting posture; 'sit'/'lie' are held postures with their own eye height. */
  private posture: 'stand' | 'sit' | 'lie' = 'stand';
  /**
    Where the whole rig is heading: feet, eye, heading, tilt. An earlier version eased only the
    eye height, which is why sitting and lying both read as crouching in place -- a person who
    sits walks to the chair first, and the camera had no way to say that.
   */
  private goal = { x: SPAWN[0], y: PLAYER_HEIGHT, z: SPAWN[1], yaw: SPAWN_YAW, pitch: 0, roll: 0 };
  private poseRate = EYE_RISE_RATE;
  /** True while the eye is still travelling to a posture — the component eats keys on it. */
  private settling = false;
  private settleDone: (() => void) | null = null;
  /** Hard deadline on a posture change. See the arrival block in the frame loop. */
  private settleDeadline = 0;
  private keys = new Set<string>();
  private gunMeshes = new Map<string, THREE.Group>();
  private hemi!: THREE.HemisphereLight;
  /** What `applyDoorEscalation` computed for the fill this frame. `applyRoomLighting` scales it. */
  private hemiBase = 1.0;
  /** Outside Place escalation state (T06) */
  private escalT = 0;
  /** T76 — the front door's glazed leaf, hinged on its north post. Null until built. */
  private frontLeaf: THREE.Group | null = null;
  /**
   * T76 — the walk-out cinematic, or null. Owns the front leaf's swing, the step onto the lawn and
   * the handover to the credits; the frame loop advances it and `applyDoorEscalation` stands down
   * while it runs.
   *
   * ⚠ `busy` reports it, so the keyboard is eaten for the duration. That is deliberate and it is
   * the same argument `settleTo`'s deadline makes: a cutscene the player can steer out of is a
   * cutscene that ends in the middle of a wall.
   */
  private walkOut: {
    t: number;
    walked: boolean;
    faded: boolean;
    onFade: () => void;
    onDone: () => void;
  } | null = null;
  private stabAcc = 0;
  private audioCtx: AudioContext | null = null;
  private droneGain: GainNode | null = null;
  /**
   * The two sawtooths feeding `droneGain`, held because an oscillator that was STARTED has to be
   * STOPPED by someone, and the only someone that knows when the warehouse goes away is here.
   *
   * ⚠ THIS FIELD EXISTS BECAUSE OF A LEAK, and the leak is the kind that is invisible in a
   * console. `ensureAudio()` prefers the app's SHARED context (`SharedAudio.ensure()`), so
   * `ownsAudioCtx` is FALSE in the real app and `dispose()` never closes the context. The drone
   * oscillators are started once and never stopped, connected droneGain -> master -> destination,
   * and `dispose()` dropped `this.droneGain` without stopping them — so the oscillators kept
   * sounding through the orphaned master, forever, on a context that outlives the renderer.
   *
   * Measured before the fix by patching `createOscillator` before boot and counting started minus
   * stopped across walk-out/credits/back round trips: **live oscillators grew by exactly 2 per
   * trip** (5, 7, 9, 11), and they were the 55/57.5 Hz pair. Three round trips and the Outside
   * Place drone was four sawtooths beating against itself, which is what "multiple instances
   * overlap" sounds like — and it grows without bound, so it is the one audio bug that gets worse
   * the longer the player plays.
   *
   * ⚠ Note it is a T76 bug, not an old one: T76 introduced the reversal, and the reversal is the
   * first thing in the game that leaves the warehouse and comes back. `credits` is a PHASE, so the
   * warehouse component unmounts and `dispose()` runs — and nothing before T76 ever unmounted the
   * warehouse and remounted it, so nothing ever exercised this path.
   */
  private droneOscs: OscillatorNode[] = [];
  private master: GainNode | null = null;
  private volUnsub: (() => void) | null = null;
  /** T58/T60 — the bed. The graph itself lives in render/ambience.ts, because the DOS desk
   *  plays the same music and the renderer is not there at the desk. What stays here is the
   *  wiring: when it starts, where it lands, and the door fade. Separate from `droneGain`,
   *  which belongs to the Outside Place escalation and is silent until front-door tier 2. */
  private amb: Ambience | null = null;
  /** 0 = the baseline pad, 1 = full bed. See setMusicEnergy. Nothing drives it yet — the
   *  delirium bar will own this, so for now the debug panel is the only way to move it. */
  private musicEnergy = 0;
  /** 0 = clean, 1 = unhinged. See setMusicCorruption. */
  private musicCorrupt = 0;
  /**
   * Multiplies the whole bed as the player closes on the Outside Place door. Held at 1 and
   * re-applied only when it moves by a usable amount, so walking around the warehouse does not
   * call setTargetAtTime three times a frame for a value that has not changed.
   */
  private musicFade = 1;
  /** Last vignette strength written to the lens pass, so an unchanged value is not rewritten
   *  every frame while the player walks about. */
  private vignette = 0;
  /** Shared white-noise buffer for the door hits, built once. */
  private noiseBuf: AudioBuffer | null = null;
  /** Set by the warehouse component (structural type — render/ stays free of
   *  app/ imports): the debug-panel volume fan-out. Applied at audio init and
   *  on every slider change. */
  audioVolume: { subscribe(fn: (v: number) => void): () => void } | null = null;
  /** Set by the warehouse component: the app's shared-AudioContext provider
   *  (structural type — render/ stays free of app/ imports). One context per
   *  page: Safari goes dead silent when a page runs several. Falls back to its
   *  own context when no provider is set (standalone use in tests). */
  audioContextProvider: { ensure(): AudioContext | null } | null = null;
  private ownsAudioCtx = false;

  // Object3D, not Mesh: the holster is a GLB scene (T37) with the grey box as its
  // fallback, and the two are different types under the same map.
  private holsterMeshes = new Map<string, THREE.Object3D>();
  private packageMeshes = new Map<string, THREE.Group>();
  /**
   * Litter, instanced: kind -> one InstancedMesh. Replaces a Map of one Mesh per item, which was
   * 96 meshes and 96 draw calls for 60 pieces of paper. See `syncTrash` for why this is safe — none
   * of it moves and none of it is a physics body.
   */
  private trashInst = new Map<string, THREE.InstancedMesh>();
  /** The id list the matrices were last built from, so an unchanged frame rebuilds nothing. */
  private trashLastIds: string[] = [];
  /** Pee smell sprites, keyed by item id. Not instanced — see `syncPeeAuras`. */
  private peeAuras = new Map<string, THREE.Sprite>();
  private peeAuraMat: THREE.SpriteMaterial | null = null;
  private peeGeoCache: THREE.BufferGeometry | null = null;
  private peeMatCache: THREE.Material | null = null;
  private wallBoxes: WallBox[] = [];
  /** T78 — every mesh the interior-wall build made, so a swap can tear it down and rebuild it. */
  private interiorObjs: THREE.Object3D[] = [];
  /** T78 — each room's floor mesh with the size it was BUILT at, so a swap can rescale it. */
  private roomFloors = new Map<string, { mesh: THREE.Mesh; w: number; d: number }>();
  /** T78 — the collision AABBs the interior build made (same list the player collision reads). */
  private interiorBoxes: WallBox[] = [];
  /** T78 — the rapier bodies standing for those AABBs, so they can be removed rather than stacked. */
  private interiorBodies: RAPIER.RigidBody[] = [];
  /** T78 — set while the interior build runs, so addWall/wallBox know what to file under. */
  private buildingInterior = false;

  // ── T78: A ROOM IS A BOX WITH ITS CONTENTS ──────────────────────────────────────────────
  // The rooms used to be the only thing that moved: walls, doors and signs relocated while every
  // fixture stayed at its hard-coded world coordinate, so a swap produced a room containing the wrong
  // furniture — an office desk behind a "Photo Room" sign, half of one room straddling the new divider.
  // That is not disorienting, it is nonsense, and it is what a playtest kept reporting.
  //
  // `roomContents` is the fix, built by POSITION rather than by editing 96 `position.set` call sites:
  // after the map is built, every top-level scene object that is not STRUCTURAL is filed under whichever
  // room its bounding-box centre falls in. A fixture then moves with its room by one translation, which
  // is the only thing a room swap was ever supposed to be.
  private structural = new Set<THREE.Object3D>();
  private roomContents = new Map<string, THREE.Object3D[]>();
  private doors: DoorLeaf[] = [];
  /** every wall as built, doorways included — see addWall() */
  private wallSpecs: WallKey[] =
    [];
  /** every name plate as built, for asserting which face says what */
  private signSpecs: { id: string; axis: 'x' | 'z'; plane: number; at: number; side: number; text: string }[] =
    [];
  private wallMat!: THREE.MeshStandardMaterial;
  private panelMat!: THREE.MeshStandardMaterial;
  private railMat!: THREE.MeshStandardMaterial;
  /** Both paneling tones, kept so setCgaMode() can swap between them without rebuilding. */
  private woodShipped!: THREE.CanvasTexture;
  private woodCga!: THREE.CanvasTexture;

  private rafId = 0;
  private last = 0;
  locked = false;
  /** Debug fixture: top-down plan view (see debugPlan). */
  private planView = false;
  private planY = 26;

  // ---- Rapier physics (T08): guns + crates are rigid bodies; engine state
  // stays authoritative for gameplay, physics owns where loose props *look* ----
  private physWorld: RAPIER.World | null = null;
  private physReady = false;
  private lastState: GameState | null = null;
  /** the saved position has been applied to `pos`; see the restore in sync() */
  private posRestored = false;
  private bodies = new Map<string, RAPIER.RigidBody>();
  private playerBody: RAPIER.RigidBody | null = null;

  private currentRoom = '';
  /** Fires when the player crosses into a different room. */
  onRoomChange: ((room: string) => void) | null = null;
  /**
   * Fires when the thing you can interact with changes — picked up, dropped, or simply
   * stepped away from. Needed because `nearby()` is a function of the PLAYER'S POSITION,
   * and the player moves in the render loop while engine state events (the only other
   * thing that refreshes a client's copy) do not fire when you walk. Without this a
   * client caches the last target and keeps acting on it after you have walked away:
   * a "PICK UP" prompt that outlives the gun, and an E press that collects it from
   * across the room, because `pickupGun` validates the id but not the distance.
   */
  onNearbyChange: ((target: NearbyTarget | null) => void) | null = null;

  /**
   * The savings ladder, asked per room name: the rung a room is still below, or null when
   * the player has reached it or the ladder doesn't govern that room.
   *
   * Supplied by the component from the engine rather than read here. The renderer must not
   * import progression.json: the ladder is the engine's, and a second copy of the
   * "savings >= threshold" arithmetic is exactly how the warehouse and the desk end up
   * disagreeing about what is open (the same reason `nextSlot` exists on the engine).
   */
  roomLockProvider: ((room: string) => RoomLock | null) | null = null;
  /**
   * Which photo station the player has, so the photo room can be built to match the card.
   * Polled per frame rather than pushed, for the same reason `roomLockProvider` is: the tier is
   * a fact about savings and savings moves while the player stands in the room.
   */
  photoTierProvider: (() => number) | null = null;
  /**
   * Which cleaning supplies the bench has, so the shelf beside it stocks the right kit. Polled per
   * frame for the same reason `photoTierProvider` is: the tier is a fact about savings, and
   * savings move while the player is standing in the room.
   */
  cleanTierProvider: (() => number) | null = null;
  /** The photo room's own tubes and lights. Its own material instance — see buildLights. */
  private photoTubes: THREE.MeshStandardMaterial[] = [];
  private photoLights: THREE.PointLight[] = [];
  /** Tube baseline intensity, read once at build, so the flicker multiplies a known number. */
  private photoTubeBase = 2.2;
  private photoLightBase = 22;
  /** The shelf camera and the tripod rig, shown by tier. Null until their GLBs land. */
  private camBodyGlb: THREE.Group | null = null;
  private tripodGlb: THREE.Group | null = null;
  /** True while the photo station is open: the camera is in the player's hands, not on display. */
  private photoCamHeld = false;
  /**
   * The photo room's light RIGHT NOW, 0..1 — design light × tube flicker, or 1 outside the room.
   * The renderer owns the number (it is drawing the room); the station reads it at the shutter.
   */
  photoLightNow = 1;
  /**
   * False mouse-look, radians, pushed in by the photo station each frame from ONE tremor
   * (`handTremor`).
   *
   * **It IS written into the player's aim** — `setLookShake` applies the change as a delta to
   * `this.yaw`/`this.pitch`, so the mouse and the hand move the same number and the shot has to be
   * chased. An earlier cut added it to the RENDERED camera only, which is why it read as a
   * vibration on top of a steady aim instead of as a fight: the mouse cancelled it instantly and
   * the view came back the instant the hand stopped.
   *
   * The two fields are the accounting that keeps it from outliving the station — `last` is what
   * was applied on the previous frame (so the delta is the CHANGE, not the whole offset re-applied
   * every frame) and `total` is everything applied since the station opened, which
   * `releaseLookShake` subtracts. ⚠ The pitch total is the raw sum, so if the clamp bites the
   * two can disagree by the clamped amount; the aim comes back within one frame's tremor either
   * way, and the alternative is a second clamp-aware accumulator for a photo minigame.
   */
  private lookShake = { yaw: 0, pitch: 0 };
  private lookShakeTotal = { yaw: 0, pitch: 0 };
  /** The gun the photo station has set on the table, so the viewfinder has something to frame. */
  private photoSubjectId: string | null = null;
  /** Debug flat-lens switch. See `applyGrain()` for why grain has one writer. */
  private lensFlat = false;
  /** True while the top-tier photo station is up: no grain, so the print has none either. */
  private photoGrainFree = false;
  /** Previous frame's aim, for the motion-blur measurement. */
  private camPrevYaw = 0;
  private camPrevPitch = 0;
  /** Smoothed screen-space speed of the camera, pixels per second. */
  private camPxPerSec = 0;
  /** Smoothed screen-space direction of that motion, in UV (+x right, +y up). */
  private camSmearDir = new THREE.Vector2(1, 0);
  /** The exposure the photo station is currently asking for, in SECONDS. */
  private photoExposureSec = 0;
  /** Receives the whole open/shut map whenever a leaf moves. See `noteDoors`. */
  doorStateSink: ((open: Record<string, boolean>) => void) | null = null;
  private nearbyKey = '';
  onLockChange: ((locked: boolean) => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {}

  init(): void {
    // `preserveDrawingBuffer` exists for ONE caller: `grabFrame()`, the photo station's shutter.
    // Without it the drawing buffer is cleared after the compositor takes it, and a readPixels or
    // drawImage from a key handler — which runs BETWEEN frames, not inside the render callback —
    // returns a blank canvas. That failure is silent and looks exactly like "the photo did not
    // capture", which is the bug this whole method is here to fix, so it gets the flag rather than
    // a same-frame callback dance. The cost is a real one (the driver cannot discard the buffer)
    // and RES_SCALE 0.5 keeps the buffer small enough that it does not matter here.
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas, antialias: false, preserveDrawingBuffer: true,
    });
    // The CANVAS is native; the SCENE inside it is not (see RES_SCALE). Grain and CA are
    // per-pixel effects, and a 2x bilinear upscale is exactly what turns film grain into
    // mush, so the two ratios are set separately here and never again together.
    this.renderer.setPixelRatio(this.nativeRatio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // filmic highlight rolloff — keeps fluorescents and sheen from clipping to white
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    // ⚠ NO scene.background, on purpose. three.js's WebGLBackground sets forceClear =
    // true whenever the background is a Colour, and forceClear clears on EVERY
    // renderer.render() call regardless of renderer.autoClear or RenderPass.clear.
    // That silently defeats the overlay pass below: it wiped the AO'd frame to the
    // background colour even when it drew nothing (measured — see the LAYER_OVERLAY
    // note). The clear colour lives on the renderer instead, where the first
    // RenderPass (clear = true) applies it and the overlay pass (clear = false) does not.
    this.renderer.setClearColor(0x1a1d24, 1);
    this.scene.fog = new THREE.Fog(0x1a1d24, 30, 90);

    this.camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera); // so camera children (carried gun) render

    // Interior is lit by the drop-ceiling fluorescents (buildFluorescents); the sun only
    // matters through the shell — the ceiling casts the shadow that blocks it indoors.
    this.hemi = new THREE.HemisphereLight(0xbcc8dd, 0x5a5044, 0.45);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffeecc, 0.5);
    sun.position.set(8, 16, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -22;
    sun.shadow.camera.right = 22;
    sun.shadow.camera.top = 22;
    sun.shadow.camera.bottom = -22;
    this.scene.add(sun);

    this.buildMap();
    this.buildDoors();
    // ⚠ After the map AND the doors: a door leaf is content in the room it hangs in, and filing them
    // before they exist would leave every swap with its doors behind.
    this.tagRoomContents();
    this.loadCot();
    this.loadGunGlbs();
    this.loadHolsterGlb();
    this.loadPropGlbs();

    // Post chain: SSAO for contact darkening + subtle CA for a lens feel.
    // (Path/ray tracing is deliberately out — too heavy for this prototype.)
    // Perf overlay honesty: info auto-resets per pass, so the composer's final
    // fullscreen quad would mask the scene's real draw/tri counts. Reset per frame.
    this.renderer.info.autoReset = false;
    // Lights must see LAYER_OVERLAY or the overlay pass renders its objects unlit: the
    // carried viewmodel came out as a flat black silhouette with a green wash over it,
    // which is what an unlit MeshStandardMaterial looks like. Every light in the scene
    // gets the overlay layer enabled alongside its default one.
    this.scene.traverse(o => { if ((o as THREE.Light).isLight) o.layers.enable(LAYER_OVERLAY); });
    this.composer = new EffectComposer(this.renderer);
    // Explicit, because the composer would otherwise inherit the canvas ratio it just read
    // off the renderer — which is native, not RES_SCALE.
    this.composer.setPixelRatio(RES_SCALE);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const ssao = new SSAOPass(this.scene, this.camera);
    ssao.kernelRadius = 0.4; // world units: room-scale contact shadows
    ssao.minDistance = 0.001;
    ssao.maxDistance = 0.1;
    this.composer.addPass(ssao);
    // Stink + viewmodel, composited over the AO'd image so SSAO never touches them.
    // A CHILD of the main camera with an identity transform, so it rides along with the
    // player automatically and only the projection needs syncing (see syncOverlayCam).
    this.overlayCam = new THREE.PerspectiveCamera();
    this.overlayCam.layers.set(LAYER_OVERLAY);
    this.camera.add(this.overlayCam);
    const overlay = new RenderPass(this.scene, this.overlayCam);
    // clear=false keeps the AO'd image underneath; clearDepth=false asks to keep the
    // scene depth so walls still occlude the glow. Whether the depth survives the
    // composer's buffer swap is renderer-dependent — checked by eye, not assumed.
    overlay.clear = false;
    overlay.clearDepth = false;
    this.composer.addPass(overlay);
    this.composer.addPass(new OutputPass()); // tone mapping + sRGB
    // Last, so grain lands on the finished image rather than inside the exposure.
    this.lensPass = new ShaderPass(LensGrainShader);
    // The CGA palette comes from the same 16 the DOS HUD is painted with. Set here, once,
    // so the shader never carries its own copy (see the `pal` uniform's comment).
    this.lensPass.uniforms['pal'].value = PALETTE.map((h) => {
      const v = new THREE.Vector3(
        parseInt(h.slice(1, 3), 16),
        parseInt(h.slice(3, 5), 16),
        parseInt(h.slice(5, 7), 16)
      );
      // multiplyScalar, NOT `/ 255` — dividing a Vector3 by a number is TS2362, and it is
      // the kind of error `tsc --noEmit` does NOT report here. Only `ng build` caught it.
      return v.multiplyScalar(1 / 255);
    });
    this.composer.addPass(this.lensPass);
    void this.initPhysics();
    this.resize();
    window.addEventListener('resize', this.resize);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    // Both of these are RECONCILIATION points, not pause points: the lock can be gone by the
    // time focus comes back, and the event that would have said so may never have arrived.
    document.addEventListener('visibilitychange', this.syncLock);
    window.addEventListener('focus', this.syncLock);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  /**
   * A pause has to stop the things that run on THEIR OWN clock.
   *
   * The engine clock already stops the simulation, but everything below is driven from
   * `performance.now()` inside this loop — the eye's ease, the door swings, the fouling
   * cycles, the film grain. Left running, the world keeps shimmering and drifting behind the
   * PAUSED card, which reads as the pause having half-worked.
   *
   * This is a QUERY the owner supplies, not a flag the owner pushes. Pushing it was the first
   * attempt and it silently never fired: an `effect()` in the component's constructor read the
   * shell's pause signal and was never re-run, so the world kept animating under a PAUSED card
   * with no error anywhere. The clock is the single owner of pause either way; asking it every
   * frame cannot miss a change, and costs one boolean read.
   *
   * The loop keeps rendering while paused so the frozen frame stays on screen; `dt` is held at
   * 0 and the scene clock at the moment the pause began, so nothing advances.
   */
  pausedQuery: (() => boolean) | null = null;

  private frozenAt = 0;
  private wasPaused = false;

  get paused(): boolean {
    return this.pausedQuery?.() ?? false;
  }

  start(): void {
    this.last = performance.now();
    const loop = (t: number): void => {
      // ⚠ CLAMPED AT BOTH ENDS, and the lower bound is the one that matters (T76).
      //
      // This used to be `Math.min((t - this.last) / 1000, 0.1)` — a ceiling with no floor — and a
      // NEGATIVE `rawDt` sails straight through it. Measured on a real load: `this.last` came from
      // `performance.now()` at 16466.4 ms while the rAF timestamp handed to the very next frame was
      // 3189.7 ms, so the two clocks disagreed by 13.3 SECONDS and the first frame reported
      // `dt = -13.28`.
      //
      // ⚠ A negative dt is not a small glitch here, it is an inversion. The eye ease is
      // `pos.y += (targetEye - pos.y) * k` with `k = Math.min(dt * rate, 1)`, so k went to about
      // **-43** and the camera was flung from 0.95 m down to **-31 m** in one frame — under the
      // floor, under the void — and then spent four seconds easing back up. It read as "the
      // warehouse loads with the camera 30 metres underground", and it is intermittent, because it
      // depends on how far apart the two clocks happen to be when `start()` runs.
      //
      // `dt` has never meant anything below zero to anything in this loop: the eye, the door
      // swings, the rat pan and the escalations all multiply by it. A frame that arrived early is a
      // frame with no time in it, and the honest value for that is 0.
      const rawDt = THREE.MathUtils.clamp((t - this.last) / 1000, 0, 0.1);
      // `last` tracks the wall clock even while paused, so the first frame after a resume
      // is a small step rather than the whole length of the pause.
      this.last = t;
      const paused = this.paused;
      // The freeze stamp is taken on the TRANSITION, not every paused frame — otherwise the
      // scene clock would rewind to now each frame and the grain would crawl instead of stop.
      if (paused && !this.wasPaused) this.frozenAt = this.last;
      this.wasPaused = paused;
      const dt = paused ? 0 : rawDt;
      const now = paused ? this.frozenAt : t;
      // ⚠ BEFORE the movement gate, not after: the flag decides whether WASD does anything, so
      // reconciling below it would move the player for one frame on a lock the browser has
      // already taken away. One property read per frame; `applyLock` makes a no-op of a value
      // that has not changed, so this costs nothing on the ninety-nine frames in a hundred.
      this.syncLock();
      if (this.locked) this.movePlayer(dt);
      // Eye height eases toward the posture's target (works even standing still). The
      // physics capsule doesn't shrink while crouched — fine for a prototype.
      // C is a snap and always stays one: a held posture outranks it, but once you are
      // standing again the fast constant is handed back, or the crouch key would feel
      // like an injury for the rest of the visit.
      const crouching = this.posture === 'stand' && this.keys.has('KeyC');
      const rate = crouching ? EYE_EASE_RATE : this.poseRate;
      const k = Math.min(dt * rate, 1);
      const targetEye = crouching ? EYE_CROUCH : this.goal.y;
      // The EYE eases always — crouching is a key, not a trip. But feet, heading and tilt
      // travel ONLY while a posture change is playing. Easing them every frame left the goal
      // pinned at the chair after the first sit, and the rig was dragged back to it the
      // instant the player tried to walk away: magnetised to the desk.
      this.pos.y += (targetEye - this.pos.y) * k;
      if (this.settling) {
        this.pos.x += (this.goal.x - this.pos.x) * k;
        this.pos.z += (this.goal.z - this.pos.z) * k;
        this.yaw += angDelta(this.yaw, this.goal.yaw) * k;
        this.pitch += (this.goal.pitch - this.pitch) * k;
        this.roll += (this.goal.roll - this.roll) * k;
      }
      // Exponential never lands, so arrival is declared on proximity -- on EVERY component, not
      // just the eye: a rig that has arrived at the right height but is still sliding sideways
      // would hold the keyboard for a move nobody can see finish, and a posture change that
      // never "arrives" would eat the keyboard for the life of the visit.
      const arrived =
        Math.abs(targetEye - this.pos.y) < 0.012 &&
        Math.abs(this.goal.x - this.pos.x) < 0.02 &&
        Math.abs(this.goal.z - this.pos.z) < 0.02 &&
        Math.abs(angDelta(this.yaw, this.goal.yaw)) < 0.01 &&
        Math.abs(this.goal.pitch - this.pitch) < 0.01 &&
        Math.abs(this.goal.roll - this.roll) < 0.01;
      // Out of time: snap to the goal rather than hold the controller. The ease is
      // exponential, so it approaches tolerance forever without quite landing, and a slow
      // rate can sit just outside it for a long time — and every key and mouse movement the
      // player has is eaten while this is running.
      const outOfTime = this.settling && performance.now() > this.settleDeadline;
      if (outOfTime) {
        this.pos.set(this.goal.x, this.goal.y, this.goal.z);
        this.yaw = this.goal.yaw;
        this.pitch = this.goal.pitch;
        this.roll = this.goal.roll;
      }
      if (this.settling && (arrived || outOfTime)) {
        this.settling = false;
        const done = this.settleDone;
        this.settleDone = null;
        done?.();
      }
      // ⚠ THE RAT-REVEAL PAN (T74). Eased here, on YAW AND PITCH ONLY, and never near the `pos`
      // block above: the first version of this pan rode the posture settle, and because the settle
      // also walks the eye toward a stale `goal.x/z` the camera dragged the player through a wall
      // to the computer desk. Two axes, two fields, no position.
      //
      // It is skipped entirely while a settle is running rather than added to it — the settle owns
      // those two axes for its duration, and two eased writers on one axis is the hazard
      // `aimAtPhotoSubject` documents.
      if (this.ratPanning && !this.settling) {
        if (performance.now() > this.ratPanUntil) {
          this.ratPanning = false;
        } else {
          // ⚠ Its own rate, not the posture `k` above. That `k` is `dt * poseRate`, and `poseRate`
          // is whatever the last posture change left behind — so borrowing it would make the reveal
          // pan at the speed of sitting down, and a different speed depending on what the player
          // did last. `RAT_PAN_RATE` is the number this beat is tuned with.
          const kp = Math.min(dt * RAT_PAN_RATE, 1);
          this.yaw += angDelta(this.yaw, this.ratPanYaw) * kp;
          this.pitch += (this.ratPanPitch - this.pitch) * kp;
        }
      }
      this.advanceWalkOut(dt);
      if (this.planView) {
        // Plan view: whole footprint in one frame. Layout is checked from above, not by
        // walking every room and hoping nothing is welded to a wall.
        this.camera.position.set(0, this.planY, 0.001);
        this.camera.rotation.set(-Math.PI / 2, 0, 0);
      } else {
        this.camera.position.copy(this.pos);
        // The shake is ADDED here and stored nowhere: the player's aim is `yaw`/`pitch`, and a
        // hand tremor that wrote into them would compound until the camera was pointed at the
        // floor no matter how carefully it was held.
        this.camera.rotation.set(this.pitch, this.yaw, this.roll);
      }
      // ⚠ THE RAT MESHES MOVE HERE, EVERY FRAME, and this is the actual fix for "decimated and
      // very jittery" (T74) — the motion tuning that went with it was treating a symptom.
      //
      // `syncRatProps` lived in `sync()`, and `sync()` is only called from `onState()`, which is
      // the bus's `state` handler. That handler rides `notify()`, which `tick()` throttles to
      // **UI_NOTIFY_MS = 250 ms**. So the engine was simulating six rats at the display rate and
      // the renderer was drawing them at **4 Hz**: a rat at 1.7 m/s jumped 0.42 m between draws.
      // No easing, no acceleration curve and no heading smoothing can hide that — the position is
      // genuinely wrong three quarters of a second at a time, and the fix has to be the call site.
      //
      // Reads `lastState`, which is the SAME live object the engine mutates (AGENTS.md: engine
      // state is mutated in place), so no copy crosses the boundary. Rats carry no physics body —
      // `syncRatProps` clones a mesh and sets a transform — so doing this per frame is safe where
      // the rest of `sync()` would not be.
      if (this.lastState && !this.paused) this.syncRatProps(this.lastState, dt);
      if (this.photoRefPending) {
        this.photoRefPending = false;
        // Refresh the matrices BY HAND: `matrixWorldInverse` is only written during a draw, and
        // projecting with the last frame's is exactly the stale-aim measurement this defers to
        // avoid. `updateMatrixWorld` alone is not enough — `project()` reads the inverse.
        this.camera.updateMatrixWorld(true);
        this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
        const cov = this.photoSubjectCoverage();
        this.photoFillRef = cov.fill;
        this.photoCropRef = cov.crop;
        this.photoOffRef = cov.off;
      }
      this.animateDoors(dt);
      this.applyDoorEscalation(dt);
      if (this.debugEl) {
        const body = this.debugReadout();
        this.debugEl.textContent = this.debugRoom ? `${this.debugRoom}\n${body}` : body;
      }
      this.stepPhysics(dt);
      // `t` is performance.now() in MILLISECONDS; the stink cycles are in seconds
      this.animateFouling(now / 1000, this.pos);
      // Grain has to re-roll every frame or it is a static texture, not film — and has to
      // STOP re-rolling on a pause, or the one effect that never freezes is the loudest.
      this.lensPass.uniforms['time'].value = now / 1000;
      // The photo station's motion blur, measured off THIS camera. It has to sit here rather than
      // in the component's station tick because the component does not own the camera: the
      // per-frame yaw/pitch it would have to difference is written by the mouse handler, the
      // posture settle, the walk handler AND the tremor, and differencing the result once here
      // catches all four without having to know about any of them.
      this.trackCameraMotion(dt);
      // Persist the player position through the engine state so a load returns you where
      // you were standing (T46). Two number writes per frame; the alternative is the save
      // having no idea where the player is, because `pos` lives here and not in GameState.
      if (this.lastState) {
        this.lastState.playerX = this.pos.x;
        this.lastState.playerZ = this.pos.z;
      }
      this.checkRoom();
      this.checkNearby();
      this.applyRoomLocks();
      // AFTER applyDoorEscalation, which sets `hemiBase`. Reordering these two silently removes
      // the photo room's dimming rather than breaking anything loudly, so the order is the
      // contract and `applyRoomLighting` says so.
      this.applyRoomLighting(now / 1000);
      // The shelf stocks whatever the ladder says the bench has. Idempotent and early-outed on the
      // tier, so per frame costs one comparison until savings cross a rung.
      this.syncSupplyShelf();
      this.renderer.info.reset();
      this.composer.render();
      if (this.perfEl) this.perfTick(t);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  // ---- doors + room signage ----

  /** Every doorway gets a swinging leaf and a sign on each face. Doors come from `wallSpecs`
   *  (everything addWall() built), not a separate list, so a doorway can't gain a sign and
   *  lose a door when the map changes. Room names come from `roomAt()` sampled either side of
   *  the gap, so they cannot drift from the map the way a hand-typed label table would. */
  private buildDoors(): void {
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a34, roughness: 0.68 });
    const brass = new THREE.MeshStandardMaterial({
      color: 0xb08d3f,
      roughness: 0.35,
      metalness: 0.7,
    });
    for (const w of this.wallSpecs) {
      for (const c of w.doors) {
        const id = `door:${w.axis}${w.plane}:${c}`;
        // Names are read AFTER the map exists; roomAt() is pure geometry so order is safe.
        const names: [string, string] =
          w.axis === 'z'
            ? [this.roomAt(c, w.plane - 1.5), this.roomAt(c, w.plane + 1.5)]
            : [this.roomAt(w.plane - 1.5, c), this.roomAt(w.plane + 1.5, c)];

        // The leaf is modelled once, in local space: hinge at the origin, width running
        // along +X, thickness along Z. An axis 'x' wall turns the whole GROUP a quarter
        // turn instead of re-cutting the slab. Cutting per-axis is what put the dock door
        // through the wall at 90 degrees: the slab is DOOR_W wide along X but the leaf has
        // to span Z, and only the push bar got rotated to match.
        const hinge = new THREE.Group();
        const slab = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W, DOOR_H, DOOR_T), wood);
        slab.position.set(DOOR_W / 2, 0, 0);
        slab.castShadow = true;
        hinge.add(slab);

        // Knob and rose on the latch edge, both faces, at handle height above the floor.
        // Local y runs from the hinge, which sits at DOOR_H/2, hence the offset.
        for (const fz of [1, -1]) {
          const ky = HANDLE_Y - DOOR_H / 2;
          const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.012, 12), brass);
          rose.rotation.x = Math.PI / 2;
          rose.position.set(DOOR_W - 0.17, ky, (fz * DOOR_T) / 2);
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 8), brass);
          stem.rotation.x = Math.PI / 2;
          stem.position.set(DOOR_W - 0.17, ky, fz * (DOOR_T / 2 + 0.03));
          const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), brass);
          knob.position.set(DOOR_W - 0.17, ky, fz * (DOOR_T / 2 + 0.06));
          hinge.add(rose, stem, knob);
        }

        let box: WallBox;
        let base: number;
        if (w.axis === 'z') {
          hinge.position.set(c - DOOR_W / 2, DOOR_H / 2, w.plane);
          base = 0;
          box = { x0: c - DOOR_W / 2, x1: c + DOOR_W / 2, z0: w.plane - 0.12, z1: w.plane + 0.12 };
        } else {
          hinge.position.set(w.plane, DOOR_H / 2, c - DOOR_W / 2);
          base = -Math.PI / 2; // local +X now runs along world +Z
          box = { x0: w.plane - 0.12, x1: w.plane + 0.12, z0: c - DOOR_W / 2, z1: c + DOOR_W / 2 };
        }
        hinge.rotation.y = base;

        this.scene.add(hinge);
        this.buildDoorSigns(id, w.axis, w.plane, c, names);
        this.doors.push({
          id,
          hinge,
          axis: w.axis,
          plane: w.plane,
          at: c,
          base,
          // Chosen on the first open, from whichever side the player is standing on: the
          // leaf swings away from whoever opens it, never into them.
          dir: 1,
          // Nothing opens on its own. applyRoomLocks() takes a doorway off the ladder's lock
          // list and leaves the leaf shut; the player swings it. See applyRoomLocks.
          open: false,
          t: 0,
          locked: true,
          box,
          // ⚠ Read off the SPEC, not off `buildingInterior`. At init `buildDoors()` runs AFTER the
          // flag is cleared, so a flag-based tag made every ORIGINAL door non-interior and the rebuild
          // then left all eight standing — measured, not guessed: door count went 8 to 17.
          interior: w.interior,
          inBoxes: false,
          names,
          key: [...names].sort().join('|'),
        });
      }
    }
    // Nothing is open, so every leaf is a collider from frame one.
    for (const d of this.doors) this.setDoorBox(d, true);
  }

  /** Opaque plate above the doorway on each face, naming the room beyond that face. Wall
   *  signage, not a floating sprite: the removed room banners hung in mid-air and read as
   *  debug furniture. A plate on the wall says "this is a door to that room". */
  private buildDoorSigns(
    id: string,
    axis: 'x' | 'z',
    plane: number,
    c: number,
    names: [string, string]
  ): void {
    // Height is fixed and the width follows the text, because the band of wall above a
    // doorway is only DOOR_H..CEIL_H — 0.4 m. Sizing the plate off a fixed aspect instead
    // put long names up through the ceiling and half-ate them.
    const y = DOOR_H + 0.03 + SIGN_H / 2;
    const off = WALL_T / 2 + 0.015;
    for (const side of [0, 1] as const) {
      const s = side === 0 ? -1 : 1;
      // The plate on a face names the room the door LEADS TO, not the room it is mounted
      // in. Naming the room you're already standing in is useless — you know that — and it
      // made the Storage|Dock doorway read "Loading Dock" from the dock, which is exactly
      // backwards from what a person walking up to it wants. This also matches the
      // interaction prompt, which has always named the destination.
      const text = names[side === 0 ? 1 : 0];
      if (!text) continue;
      this.signSpecs.push({ id, axis, plane, at: c, side, text });
      const tex = WarehouseRenderer.makeSignTexture(text);
      const wM = SIGN_H * (tex.image.width / tex.image.height);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(wM, SIGN_H),
        new THREE.MeshBasicMaterial({ map: tex, transparent: false })
      );
      if (axis === 'z') {
        mesh.position.set(c, y, plane + s * off);
        mesh.rotation.y = s < 0 ? Math.PI : 0; // face away from the wall
      } else {
        mesh.position.set(plane + s * off, y, c);
        mesh.rotation.y = s < 0 ? -Math.PI / 2 : Math.PI / 2;
      }
      mesh.userData['roomSign'] = true; // T78 — so a rebuild can find and remove the plates
      this.scene.add(mesh);
    }
  }

  /** Name plate: opaque backing with a rule, sized to its text so 'Storage' and
   *  'Outgoing (sale floor)' both read at the same height. */
  private static makeSignTexture(text: string): THREE.CanvasTexture {
    const fs = 56;
    const c = document.createElement('canvas');
    const g = c.getContext('2d')!;
    g.font = `bold ${fs}px monospace`;
    const pad = 34;
    const tw = Math.ceil(g.measureText(text).width);
    c.width = tw + pad * 2;
    c.height = fs + 40;
    g.fillStyle = '#1b211b';
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#7d8a72';
    g.lineWidth = 5;
    g.strokeRect(3, 3, c.width - 6, c.height - 6);
    g.font = `bold ${fs}px monospace`;
    g.fillStyle = '#e8f0dd';
    g.textBaseline = 'middle';
    g.fillText(text, pad, c.height / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private setDoorBox(d: DoorLeaf, on: boolean): void {
    if (on === d.inBoxes) return;
    d.inBoxes = on;
    if (on) this.wallBoxes.push(d.box);
    else {
      const i = this.wallBoxes.indexOf(d.box);
      if (i >= 0) this.wallBoxes.splice(i, 1);
    }
  }

  private animateDoors(dt: number): void {
    for (const d of this.doors) {
      const target = d.open ? 1 : 0;
      if (d.t === target) continue;
      d.t += Math.sign(target - d.t) * Math.min(DOOR_SPEED * dt, Math.abs(target - d.t));
      // Collision drops out as soon as it starts swinging, so you are never wedged in the
      // gap by a leaf that is two-thirds open.
      this.setDoorBox(d, d.t < 0.15);
      d.hinge.rotation.y = d.base + d.dir * d.t * DOOR_SWING;
    }
  }

  /**
   * The rung holding a doorway shut, or null when the player can walk through.
   *
   * A doorway is gated by EITHER side: you cannot walk into a locked room, whichever room
   * you are standing in. With today's map that is unambiguous — the three locked rooms
   * (Storage, Photo Room, Cleaning / Mod) are all dead ends, none of them a passage to
   * another room. If a locked room ever becomes a corridor, "either side" would lock the
   * far side too, and that case needs deciding rather than assuming.
   *
   * When both sides are somehow gated it reports the NEATER rung, because that is the one
   * the player is working towards; naming the further one would read as a bigger wall.
   */
  private lockOf(d: DoorLeaf): RoomLock | null {
    if (!this.roomLockProvider) return null;
    let worst: RoomLock | null = null;
    for (const name of d.names) {
      const lock = this.roomLockProvider(name);
      if (lock && (!worst || lock.missing < worst.missing)) worst = lock;
    }
    return worst;
  }

  /**
   * The content key for a doorway — `"Main Work Room|Office"`. This is what rules.json names
   * a door by, so a door-triggered mechanic does not have to know that a doorway happens to
   * live on wall `z-2` at `10`. Sorted, so opening it from either side raises the same key.
   */
  doorKey(id: string): string {
    return this.doors.find((d) => d.id === id)?.key ?? '';
  }

  /** The ladder's grip on a doorway by id, for the HUD prompt and the refusal message. */
  doorLock(id: string): RoomLock | null {
    const d = this.doors.find((x) => x.id === id);
    return d ? this.lockOf(d) : null;
  }

  /**
   * Reconcile every leaf against the ladder. Called from the render loop, not from a state
   * event: savings moves on commands, and a lock that only updates when something else
   * happens is a lock that updates late — the nearness bug in a different coat.
   *
   * Unlocking is **not** opening. The ladder takes a doorway off the lock list and stops
   * there: the leaf stays shut until the player swings it. Two reasons, and the second is
   * the one that matters — a door the player opens themselves is a moment the game can hang
   * something on, and a building that opens its own doors has no such moment. (Door open/closed
   * is renderer state, not `GameState`, so this also means every reload starts with the
   * building shut — see tickets/T28-first-door-open.md for what that costs a trigger.)
   */
  private applyRoomLocks(): void {
    if (!this.roomLockProvider) return;
    let relocked = false;
    for (const d of this.doors) {
      const lock = this.lockOf(d);
      if (lock) {
        // Shut, and a collider again, whatever the player was mid-way through.
        if (d.open || !d.locked || !d.inBoxes) {
          d.open = false;
          d.t = 0;
          d.hinge.rotation.y = d.base;
          this.setDoorBox(d, true);
          // A door the ladder re-shut is shut in the save too. Without this the record
          // keeps the `true` the player earned, and the next load hands them a doorway
          // that opens itself — the one thing "nothing opens on its own" forbids.
          relocked = true;
        }
        d.locked = true;
        continue;
      }
      if (!d.locked) continue;
      // Unlocked, and still shut. From here the leaf belongs to the player: closing it is
      // their business, and so is opening it (see toggleDoor).
      d.locked = false;
    }
    if (relocked) this.noteDoors();
  }

  /** Toggle the nearest door, if any. Returns the room it leads to, or null when there is
   *  no doorway in reach or the ladder holds it shut. A locked door does not move. */
  toggleDoor(): string | null {
    const hit = this.doorTarget();
    if (!hit) return null;
    if (this.lockOf(hit.door)) return null;
    hit.door.open = !hit.door.open;
    if (hit.door.open) hit.door.dir = this.swingAwayFrom(hit.door);
    // Only here: a locked door does not move (returned above), and the engine's own door
    // closing on a lock change is not the player's action to hear.
    this.playDoorSound(hit.door.open);
    this.playHingeSqueak(hit.door.open);
    this.noteDoors();
    return hit.label;
  }

  /**
   * Hand the caller the whole open/shut map, so the shell can mirror it into the save.
   *
   * The renderer is the ONLY writer of a leaf's state — it owns the hinge, the collider and
   * the ladder — so this is a push of the truth rather than a second source to reconcile.
   * Fired on the player's swing AND on a forced shut below, through this one call, so there
   * is no path by which a record outlives the leaf it describes.
   */
  private noteDoors(): void {
    if (!this.doorStateSink) return;
    const open: Record<string, boolean> = {};
    for (const d of this.doors) if (d.open) open[d.id] = true;
    this.doorStateSink(open);
  }

  /**
   * Restore which leaves the player had swung open, from `state.doors`. Called once, before
   * `start()`, because a warehouse visit rebuilds the renderer and every leaf is built shut —
   * without this the building forgets itself every time you go back to the desk.
   *
   * Only ever makes a door OPEN. A leaf is never opened here that the caller did not record,
   * and `applyRoomLocks()` on the first frame shuts back anything the ladder holds — the same
   * order the live game uses, so a relocked room cannot be walked into on the strength of a
   * save written before the relock.
   *
   * `dir` is left at its default. It is picked from the side the player stands on when they
   * swing, which has not happened yet; a restored leaf simply swings one consistent way when
   * they do, and pretending to know the swing direction from a save would be theatre.
   */
  applyDoorState(open: Record<string, boolean> | undefined): void {
    if (!open) return;
    for (const d of this.doors) {
      if (!open[d.id]) continue;
      d.open = true;
      d.t = 1;
      d.hinge.rotation.y = d.base + d.dir * DOOR_SWING;
      this.setDoorBox(d, false);
    }
  }

  /** Sign for the leaf to rotate so it opens AWAY from the player.
   *  Local +X maps to world (cos θ, 0, -sin θ) at group rotation θ, so the sign needed to
   *  send the latch edge to the far side flips between the two wall axes — hence the
   *  asymmetry, which is easy to get backwards. */
  private swingAwayFrom(d: DoorLeaf): number {
    const onLow = d.axis === 'z' ? this.pos.z < d.plane : this.pos.x < d.plane;
    if (d.axis === 'z') return onLow ? -1 : 1; // leaf at z=plane: +θ sends it to -z
    return onLow ? 1 : -1; // base -90deg: +θ sends it to +x
  }

  /** Nearest doorway within reach, plus the room you would walk into. */
  /**
   * The door in the doorway the player is standing in, plus the room it leads to.
   *
   * Public because a suite needs to ask "is the door here open?" before it walks through.
   * A toggle-only API makes a suite SHUT an already-open door and then walk into it —
   * smoke-t01 did exactly that against a doorway the layout rework leaves open, and read
   * the result as three broken walks.
   */
  /** Where a doorway actually is, in world XZ — its centre, which is what the player looks
   *  THROUGH. Derived from the leaf's own axis so this cannot drift from `doorTarget`. */
  private doorCentre(d: DoorLeaf): [number, number] {
    return d.axis === 'z' ? [d.at, d.plane] : [d.plane, d.at];
  }

  doorTarget(): { door: DoorLeaf; label: string } | null {
    let best: { door: DoorLeaf; d2: number } | null = null;
    for (const d of this.doors) {
      const px = d.axis === 'z' ? this.pos.x : this.pos.z;
      // Facing, not just reach. A doorway you have walked past and turned your back on is not
      // a target — and since `nearby()` falls back to this for the door prompt, leaving it
      // distance-only is what let litter you had already passed keep naming the prompt.
      // The door's own centre, which is what the player is looking THROUGH.
      const [cx, cz] = this.doorCentre(d);
      if (!this.inFrontOf(cx, cz)) continue;
      const d2 = (px - d.at) ** 2 + this.distToWall(d) ** 2;
      if (d2 < INTERACT_RANGE ** 2 && (!best || d2 < best.d2)) best = { door: d, d2 };
    }
    if (!best) return null;
    const d = best.door;
    // Name the room you'd ENTER, from whichever side you're standing on.
    const onLow =
      d.axis === 'z' ? this.pos.z < d.plane : this.pos.x < d.plane;
    const label = d.names[onLow ? 1 : 0];
    return { door: d, label: label || 'the next room' };
  }

  private distToWall(d: DoorLeaf): number {
    const along = d.axis === 'z' ? this.pos.z - d.plane : this.pos.x - d.plane;
    return Math.abs(along);
  }

  /** Debug fixture (playtest prep): pose the camera directly — headless screenshots
   *  and manual inspection without pointer lock. Also hide `.click-to-play` overlay. */
  /** Debug fixture: top-down plan view of the whole footprint, for checking a map or
   *  door change in one screenshot instead of walking every room. */
  debugPlan(on = true, y = 26): void {
    this.planY = y;
    this.planView = on;
    const overlay = document.querySelector('.click-to-play') as HTMLElement | null;
    if (overlay && on) overlay.style.display = 'none';
  }

  debugPose(x: number, z: number, yaw = this.yaw, pitch = this.pitch): void {
    this.pos.set(x, this.pos.y, z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.resetCameraMotion();
    const overlay = document.querySelector('.click-to-play') as HTMLElement | null;
    if (overlay) overlay.style.display = 'none';
  }

  private dbgCol = new THREE.Color();
  /**
   * When set, the frame loop paints debugReadout() into this node every frame. Painted
   * from HERE rather than from a rAF loop in the component on purpose: the component's
   * loop was observed to stall after its first write, while this one is the loop that
   * renders the scene and cannot be behind. Also means the colours on the readout are
   * read AFTER applyDoorEscalation has run this frame, so they are the ones on screen.
   */
  debugEl: HTMLElement | null = null;
  debugRoom = '';

  /**
   * Debug fixture for bug reports that are all "I see X from over HERE": where the
   * player is, which way they are looking, and the two renderer colours that tint
   * everything. The door escalation repaints BOTH the clear colour and scene.fog toward
   * a sickly red within 5.5 m of the front door, so a colour complaint cannot be
   * diagnosed without knowing which tier the reporter was standing in. The warehouse
   * component draws this on screen behind G; it is also reachable from a console.
   */
  debugReadout(): string {
    const d = this.distXZ(DOOR_POS[0], DOOR_POS[1]);
    const tier = d < DOOR_TIER_3 ? 3 : d < DOOR_TIER_2 ? 2 : d < DOOR_TIER_1 ? 1 : 0;
    this.renderer.getClearColor(this.dbgCol);
    const hdg = this.heading;
    return [
      `x ${this.pos.x.toFixed(2)}  z ${this.pos.z.toFixed(2)}  y ${this.pos.y.toFixed(2)}`,
      `yaw ${((-this.yaw * 180) / Math.PI).toFixed(1)}  pitch ${((this.pitch * 180) / Math.PI).toFixed(1)}`,
      `hdg ${String(hdg.deg).padStart(3, '0')}${hdg.card}  front door ${d.toFixed(2)} m  tier ${tier}`,
      `fog ${this.scene.fog ? '#' + this.scene.fog.color.getHexString() : 'none'}  clear #${this.dbgCol.getHexString()}`,
    ].join('\n');
  }

  /** Debug fixture: would the player collide at this spot?
   *  A walk-based collision test costs ~9 s of swiftshader wall clock and only proves the
   *  player arrived somewhere; this proves the collider is there, immediately, and can be
   *  sampled across the whole doorway instead of at one point. */
  /**
   * Debug surface for smoke suites: the interact points they should pose to rather than
   * hardcode. `smoke-t03` had been red for a while because it teleported to (-3.2, 7.9)
   * for the bench — a coordinate that was true before the room rework. A suite that reads
   * the map cannot go stale when the map moves (T16).
   */
  readonly benchAt = BENCH_INTERACT;
  readonly photoAt = PHOTO_INTERACT;
  readonly outgoingZone = OUTGOING_ZONE;
  // Same rule as the three above: a suite that needs "stand at the cot/desk" should read the
  // point from here rather than type coordinates that go stale when the map moves.
  readonly cotAt = COT_INTERACT;
  readonly deskAt = DESK_INTERACT;
  readonly doorAt = DOOR_INTERACT;
  /**
   * The doorway itself — 1.2 m east of `doorAt`. The nearness tiers are measured from HERE,
   * not from the interact point, so a suite posing "4.5 m from the door" using doorAt is
   * actually standing 5.7 m out and reading tier 1.
   */
  readonly doorPropAt = DOOR_POS;
  /** Nearness tiers to the front door, in metres (T06 escalation). */
  readonly doorTiers: readonly [number, number, number] = [DOOR_TIER_1, DOOR_TIER_2, DOOR_TIER_3];
  /**
   * How close something has to be to be interactable. Exposed because a suite that poses
   * beside an object needs to know the radius it is claiming to be inside — and because
   * `smoke-t14` picks a doorway pose that no delivery crate can reach, which is a distance
   * comparison against this number and the engine's delivery zone.
   */
  readonly interactRange = INTERACT_RANGE;

  blockedAt(x: number, z: number): boolean {
    return this.collides(x, z);
  }

  /** Debug fixture: every name plate and which side of its doorway it is on.
   *  side 0 is the low-coordinate face, side 1 the high one — for axis 'z' that is
   *  [north, south], for axis 'x' [west, east]. */
  doorSigns(): { id: string; axis: 'x' | 'z'; plane: number; at: number; side: number; text: string }[] {
    return this.signSpecs.map((s) => ({ ...s }));
  }

  /** Debug fixture: door state plus where the leaf actually is in world space.
   *  The extents are here because a per-axis modelling bug is invisible to `open`/`t`:
   *  a leaf cut along the wrong axis still opens and still collides, it just stands
   *  through the wall. Only the geometry can catch that. */
  doorState(): {
    id: string;
    open: boolean;
    t: number;
    axis: 'x' | 'z';
    plane: number;
    at: number;
    min: [number, number];
    max: [number, number];
  }[] {
    const box = new THREE.Box3();
    return this.doors.map((d) => {
      const slab = d.hinge.children[0];
      slab.updateWorldMatrix(true, false);
      box.setFromObject(slab);
      // Only the two axes that matter for "does this leaf lie in its wall": the one along
      // the wall and the one across it. Y is height and says nothing about orientation.
      const along = d.axis === 'z' ? 'x' : 'z';
      const across = along === 'x' ? 'z' : 'x';
      return {
        id: d.id,
        key: d.key,
        open: d.open,
        t: d.t,
        axis: d.axis,
        plane: d.plane,
        at: d.at,
        min: [box.min[along], box.min[across]],
        max: [box.max[along], box.max[across]],
      };
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    document.removeEventListener('visibilitychange', this.syncLock);
    window.removeEventListener('focus', this.syncLock);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.perfEl?.remove();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.volUnsub?.();
    this.volUnsub = null;
    // Before master goes null: stopAmbience fades through master, so tearing the master down
    // first would cut the bed with a click instead of fading it.
    this.stopAmbience();
    // ⚠ THE DRONE HAS TO BE STOPPED HERE, AND THIS IS THE LINE THE LEAK WAS MISSING. It is the
    // only sound in the scene built from an oscillator that is started and never stopped — the
    // stabs and the door hits are one-shots that call `stop()` on themselves — and with the shared
    // context below staying open, dropping the reference is not a teardown. See `droneOscs`.
    for (const osc of this.droneOscs) {
      try {
        osc.stop();
      } catch {
        // Already stopped. The point is that it is not SOUNDING any more.
      }
      osc.disconnect();
    }
    this.droneOscs = [];
    this.droneGain?.disconnect();
    this.droneGain = null;
    // ⚠ And detach master from the destination. `master = null` alone leaves the node connected
    // downstream, so anything still wired to it — a one-shot mid-flight, a node added later —
    // keeps reaching the speakers from a renderer that no longer exists.
    this.master?.disconnect();
    this.master = null;
    // Only close the context if we created it — the shared one belongs to the
    // whole app (SharedAudio) and outlives this renderer.
    if (this.ownsAudioCtx) void this.audioCtx?.close();
    this.audioCtx = null;
    this.physWorld?.free();
    this.physWorld = null;
    this.scene.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach(m => m.dispose());
      else mat?.dispose();
    });
    this.renderer.dispose();
  }

  requestLock(): void {
    this.ensureAudio(); // user-gesture context for the Outside Place drone/stabs
    // ⚠ `requestPointerLock()` returns a promise in modern browsers and REJECTS when the
    // document is not focused or the user has just left a lock with Escape. A bare call leaves
    // that rejection unhandled, so the click silently does nothing and the player is left
    // clicking a prompt that looks alive. Reconcile either way: the rejection handler reports
    // it, and the success path re-reads the document rather than assuming it took.
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => this.onPointerLockError());
    } catch {
      this.onPointerLockError();
    }
    this.syncLock();
  }

  /** Room name the player is currently standing in. */
  get room(): string {
    return this.currentRoom || this.roomAt(this.pos.x, this.pos.z);
  }

  /**
   * T78 — can the player SEE this room right now?
   *
   * The room swap is ruled to happen only when it cannot be watched, so this is the gate that makes
   * that ruling real rather than aspirational. A ray from the eye to chest height in the room's centre,
   * tested against the physics world's wall colliders: if anything is hit before the target, the room is
   * not visible. Walls have colliders, doorways are gaps in them, so a room seen THROUGH a doorway
   * correctly reads as visible and is refused.
   *
   * ⚠ Fail-safe is REFUSE. With no physics world yet, or no ray hit machinery, the answer is `true`
   * (visible) — which means no swap. Guessing "not visible" would relocate the crates in front of the
   * player, which is the exact failure the ruling exists to prevent.
   */
  roomVisible(name: string): boolean {
    const r = ROOMS.find((rm) => rm.name === name);
    if (!r || !this.physWorld) return true;
    const ox = this.pos.x, oy = this.pos.y + 1.5, oz = this.pos.z;
    const tx = (r.x0 + r.x1) / 2, ty = 1.2, tz = (r.z0 + r.z1) / 2;
    const dx = tx - ox, dy = ty - oy, dz = tz - oz;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.001) return true;
    let hit: { timeOfImpact?: number } | null = null;
    try {
      hit = this.physWorld.castRay(
        new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dx / len, y: dy / len, z: dz / len }),
        len, true, undefined, undefined, undefined, undefined,
        (c) => {
          // The floor collider is 1 m below everything and is not a sight line; ignoring it keeps a
          // slightly downward ray from reading as "blocked by the floor" when the room is in plain view.
          const t = c.translation();
          return t.y < 0;
        },
      );
    } catch {
      return true;
    }
    if (!hit) return false; // nothing in the way — the room is in view
    return (hit.timeOfImpact ?? 0) < len * 0.98;
  }

  /** T78 — metres from the player to the nearest door leaf, or Infinity. Public so the warehouse
   *  component can refuse a room swap while the player is standing in a doorway, without widening
   *  `doors`, which is the door table itself. */
  nearestDoorDist(): number {
    let best = Infinity;
    for (const d of this.doors) {
      best = Math.min(best, Math.hypot(d.hinge.position.x - this.pos.x, d.hinge.position.z - this.pos.z));
    }
    return best;
  }

  roomAt(x: number, z: number): string {
    // The sale floor is a ROOMS entry now, so it needs no special case here.
    for (const r of ROOMS) {
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return r.name;
    }
    return 'Warehouse';
  }

  /**
   * Where the player is facing, in degrees clockwise from -Z (north), plus the
   * cardinal it falls in.
   *
   * The map is laid out on a grid and the plan view reads north-up, but inside
   * the building there is nothing to orient by once the room labels came down —
   * "the door is on the far wall" is not actionable if you cannot tell which way
   * is far. This is the cheapest way to make a direction sayable.
   *
   * Convention, worked out rather than assumed: the camera's forward vector is
   * (-sin yaw, 0, -cos yaw), so yaw 0 looks down -Z. The plan view renders
   * north-up (-Z at the top, +X to the right — confirmed by the office landing
   * top-right), which makes -Z north, -X west. Hence yaw 0 = N and yaw +90 = W:
   * Three.js yaw runs counter-clockwise about +Y while compass bearings run
   * clockwise, so the bearing negates it.
   */
  get heading(): { deg: number; card: string } {
    // Camera yaw is counter-clockwise about +Y in Three.js, so the compass
    // bearing runs the other way: negate it to get degrees clockwise from north.
    const deg = (((-this.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const card = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
    return { deg: Math.round(deg), card };
  }

  /**
   * T78 — a room swap moved these guns; put their physics bodies where the state says.
   *
   * ⚠ This exists because the swap was inert without it. A gun body is created ONCE from
   * `gun.x/gun.z` at `spawnGunBody` and is dynamic from then on, so **physics owns the transform** and
   * `sync()` never calls `syncGunPose` for a physical gun — writing the state position moves a number
   * that nothing reads. The state is the SEED, the body is the truth.
   *
   * The body is teleported rather than recreated: recreating would lose the settled rotation the pile
   * was given and re-drop every gun from 0.12 m, which reads as the floor erupting.
   */
  teleportGuns(ids: string[]): number {
    let n = 0;
    for (const id of ids) {
      const gun = this.lastState?.guns.find((g) => g.id === id);
      if (!gun) continue;
      const group = this.gunMeshes.get(id);
      const body = this.bodies.get(id);
      if (body) {
        body.setTranslation({ x: gun.x, y: 0.12, z: gun.z }, true);
        // Zero the velocity, or a gun teleported into a neighbour keeps whatever speed it had and
        // skates out of the new room along its old heading.
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
      if (group && !body) this.syncGunPose(gun, group);
      n++;
    }
    return n;
  }

  /** Sync meshes to authoritative engine state. */
  sync(state: GameState): void {
    // remembered so the async physics init can re-sync itself (see initPhysics)
    // Restore the saved position ONCE. Guarded by a flag rather than `playerX !== undefined`
    // so that walking away and re-syncing cannot teleport the player back to the door.
    if (!this.posRestored && typeof state.playerX === 'number' && typeof state.playerZ === 'number') {
      this.pos.x = state.playerX;
      this.pos.z = state.playerZ;
      this.posRestored = true;
    }
    this.lastState = state;
    for (const gun of state.guns) {
      let group = this.gunMeshes.get(gun.id);
      if (!group) {
        group = this.makeGunProp(gun);
        this.gunMeshes.set(gun.id, group);
        this.scene.add(group);
      }
      const physical = !gun.pickedUp && !gun.carried && !gun.staged && !gun.packed && this.physReady;
      if (physical) {
        if (!this.bodies.has(gun.id)) this.spawnGunBody(gun);
        // transform is owned by the physics step from here on — but visibility isn't:
        // carrying hides the mesh, so putting it back down must re-show it
        // (missed this once: dropped props stayed invisible)
        group.visible = true;
      } else {
        this.syncGunPose(gun, group);
      }
      this.applyFouling(gun);
    }
    this.syncCarried(state);
    for (const holster of state.holsters) {
      let mesh = this.holsterMeshes.get(holster.id);
      if (!mesh) {
        mesh = this.makeHolsterProp(holster);
        this.holsterMeshes.set(holster.id, mesh);
        this.scene.add(mesh);
      }
      mesh.visible = !holster.collected;
    }
    // delivery crates + packing trash (T05)
    for (const pkg of state.packages) {
      let group = this.packageMeshes.get(pkg.id);
      if (!group) {
        group = this.makePackageProp(pkg);
        this.packageMeshes.set(pkg.id, group);
        this.scene.add(group);
      }
      const physical = !pkg.opened && !pkg.carried && this.physReady;
      if (physical) {
        if (!this.bodies.has(pkg.id)) this.spawnPackageBody(pkg);
        group.visible = true; // see gun branch: carry hides, drop must re-show
      } else {
        this.removeBody(pkg.id);
        group.visible = !pkg.opened && !pkg.carried;
        group.position.set(pkg.x, pkg.y ?? 0, pkg.z);
      }
    }
    this.syncStagingProps(state);
    // ⚠ Rats are NOT synced from here any more. This runs on a `notify()`, which `tick()` throttles
    // to 250 ms, so the meshes were drawn at 4 Hz while the engine simulated them at the display
    // rate — the actual cause of the jitter. The frame loop calls `syncRatProps` every frame; this
    // path would only double-write the same transforms. See the call site in the loop.
    this.syncTrash(state);
  }

  /**
   * Where a gun's mesh goes when physics is not holding it: the photo table, or the floor.
   *
   * EXTRACTED rather than left inline in `sync()` because `sync()` is not called every frame — it
   * runs on ENGINE STATE EVENTS, and in the warehouse the clock is frozen (`tick()` is gated on
   * `deskLive`), so opening the photo station produced NO event and the gun sat on the floor with
   * the viewfinder pointed at an empty table. `setPhotoSubject()` re-poses through here instead.
   * One opinion about a transform, two callers.
   */
  private syncGunPose(gun: Gun, group: THREE.Group): void {
    // BOTH stations put their subject on a surface, and they share the branch because they share
    // the pose: lying flat, along X, origin on the surface. Two copies of that transform is how a
    // gun ends up standing on its grip on one of the two tables.
    const onPhotoTable = gun.id === this.photoSubjectId;
    const onCleanBench = gun.id === this.cleanSubjectId;
    if (onPhotoTable || onCleanBench) {
      // On its station's surface, not on the floor and not in the hand — see PHOTO_SUBJECT.
      this.removeBody(gun.id);
      group.visible = true;
      // Y IS THE TABLE TOP, NOT A MEASUREMENT — and the distinction cost a floating rifle to
      // get right. `makeGunProp` already snaps every model so its bounding box's underside sits at
      // the GROUP's origin (`clone.position.y = -bb.min.y`, then a uniform scale), so the origin IS
      // the underside and the table height is the whole answer. Measuring the box HERE instead put
      // whatever else rides in the group — fouling debris, and anything else added after the prop
      // was built — into the measurement, and a Mossberg's box reached 0.5 m below its own underside
      // so the gun was lifted clean off the table and hung against the backdrop.
      //
      // LYING FLAT, ALONG X — the profile a catalog shoots, and the one the viewfinder frames.
      // A gun's muzzle is its local +X (the floor branch below tips it upright with a z rotation
      // of PI/2), so NO z rotation is the flat pose; the PI/2 that used to be typed here was a
      // YAW, which pointed the muzzle at the backdrop and showed the player the length of the gun
      // end-on instead of its side.
      group.position.set(...(onPhotoTable ? PHOTO_SUBJECT : BENCH_SUBJECT));
      group.rotation.set(0, 0, 0);
      return;
    }
    this.removeBody(gun.id);
    group.visible = !gun.pickedUp && !gun.carried && !gun.packed;
    group.position.set(gun.x, gun.y ?? 0, gun.z); // staged guns snap to auction slots
    // A staged gun STANDS UP in the gaylord (T68, settled): the muzzle points at +Y so the
    // barrel leans out over the rim and a loaded box reads as loaded from across the room.
    // Laid flat they could not fit a 0.9 m box anyway, and the walls hid every one of them.
    //
    // Euler order XYZ applies Z to the vector FIRST, so a z rotation of PI/2 tips the gun from
    // its +X muzzle to +Y, and the leftover rotation.y becomes a roll about the gun's own long
    // axis — which is why the pile looks casually dumped rather than rack-organised.
    //
    // Reset on the way OUT, or a gun that was staged and is back on the floor would still be
    // standing on its grip. This owns the transform whenever a body does not.
    if (gun.staged) {
      group.rotation.set(0, gun.rot ?? 0, Math.PI / 2);
      // Stand it ON the palette floor, not about the point the lying pose snapped to.
      //
      // `rotation.z = PI/2` maps local +x onto world +y, so the gun's length becomes its height and
      // its LOCAL MINIMUM x becomes the bottom. The origin sits at the bbox underside for a gun lying
      // down; standing it up about that origin buried every long gun to half its length. A Mosin
      // measured 0.99 m below the gaylord floor at GUN_SCALE 1.6 — about half the gun, out of sight.
      //
      // The lift is the distance from the local min x back to zero, in world units.
      const local = this.gunLocalX.get(gun.id);
      group.position.y += local ? -local.minX * GUN_SCALE : 0;
      // ⚠ THE HORIZONTAL CLAMP — "maybe don't place guns right at the edges of the box?" (2026-12-29,
      // the second gaylord clipping report).
      //
      // `stageSlot()` puts a gun's CENTRE 0.17 m in from the inside face, and that was tuned for the
      // gun's CENTRE. It is not a face. Standing a gun up maps local X (its length) onto world Y, so
      // the muzzle over the rim is expected — but it ALSO maps local Y onto world X, and the gun's
      // local Y is its profile in the flat pose: 0.21 m for a Mossberg, 0.496 m for an MP5. Measured
      // across all 17 catalog models, the worst horizontal reach is 0.535 m, so an MP5 placed at the
      // ring inset was reaching ~0.33 m through a 0.025 m wall — thirteen wall thicknesses.
      //
      // So the placement is clamped to the gun's OWN measured footprint rather than raising
      // `ringInset` to the worst case: a single inset big enough for an MP5 (0.55 m) would leave a
      // ring 0.09 m wide in a 0.96 m-deep box, i.e. no ring at all. Per-gun, a pistol keeps its
      // corner and an MP5 is pulled to the middle.
      //
      // ⚠ THE TRANSFORM IS THREE'S OWN, NOT A HAND-ROLLED ONE. The first cut of this clamp composed
      // Rz(PI/2) then Ry(rot) by hand, on the reading that XYZ applies Z first. Measured against the
      // real props it was wrong: a Mosin at yaw ~0 came back with a 1.39 m world X span, which no
      // local-Y footprint of 0.222 m can produce, and the clamp moved almost nothing. **Re-deriving
      // a library's Euler convention by hand is how you get a clamp that runs, looks reasonable, and
      // grades the wrong box.** `makeRotationFromEuler` IS the convention, so ask it.
      if (local) {
        const s = GUN_SCALE;
        const m = new THREE.Matrix4().makeRotationFromEuler(
          new THREE.Euler(0, gun.rot ?? 0, Math.PI / 2, 'XYZ'),
        );
        const v = new THREE.Vector3();
        let ax = Infinity, bx = -Infinity, az = Infinity, bz = -Infinity;
        for (const lx of [local.minX, local.maxX]) {
          for (const ly of [local.minY, local.maxY]) {
            for (const lz of [local.minZ, local.maxZ]) {
              v.set(lx * s, ly * s, lz * s).applyMatrix4(m);
              if (v.x < ax) ax = v.x;
              if (v.x > bx) bx = v.x;
              if (v.z < az) az = v.z;
              if (v.z > bz) bz = v.z;
            }
          }
        }
        const innerW = (GAYLORD_DIMS.w - 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
        const innerD = (GAYLORD_DIMS.d - 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
        // Which gaylord? `gun.x` already carries the box centre, so the nearest centre IS the box.
        let cx = stagingCenterX(0), best = Infinity;
        for (let i = 0; i < STAGING_SLOTS; i++) {
          const c = stagingCenterX(i);
          const d = Math.abs(gun.x - c);
          if (d < best) { best = d; cx = c; }
        }
        const fit = (p: number, lo: number, hi: number, a: number, b: number): number => {
          const span = b - a;
          // Wider than the box: centre it. It still clips, but symmetrically and as little as
          // possible, which reads as "a big gun in a small box" instead of "a gun through a wall".
          if (span >= hi - lo) return (lo + hi) / 2 - (a + b) / 2;
          let q = p;
          if (q + a < lo) q += lo - (q + a);
          if (q + b > hi) q -= (q + b) - hi;
          return q;
        };
        group.position.x = fit(gun.x, cx - innerW / 2, cx + innerW / 2, ax, bx);
        group.position.z = fit(STAGING_ROW_Z, STAGING_ROW_Z - innerD / 2, STAGING_ROW_Z + innerD / 2, az, bz);
      }
    } else {
      group.rotation.set(0, gun.rot ?? 0, 0);
    }
  }

  /**
   * Floor mess is INSTANCED: one `InstancedMesh` per kind, not one Mesh per item.
   *
   * Measured before this changed — the warehouse ran ~630 meshes against **497 unique geometries
   * and 223 materials**, i.e. almost no sharing, and was DRAW-CALL BOUND at roughly 20 calls per
   * 1k triangles. Litter is the worst offender per unit of visual value: 60 items were 96 separate
   * meshes and 96 draw calls for shapes that are all identical to each other.
   *
   * It is also the easiest thing in the scene to instance, for the reason the user gave: **none of
   * it moves and none of it is a physics body.** A gun has to be an object because it is carried,
   * staged, fouled and picked up individually; a scrap of packing paper is a position and a
   * rotation and nothing else.
   *
   * The matrices are rebuilt only when the SET changes (compare the id list element by element —
   * no allocation, and order matters because `collectTrash` splices), not every frame. That is the
   * part that would have made this a pessimization: writing 96 matrices per frame is cheaper than
   * 96 draw calls but not free, and litter is static.
   *
   * Each prop's look is derived from a HASH OF ITS ID rather than `Math.random()`, because a rebuild
   * re-seeds everything: with `Math.random()` a single scrap being swept up would silently
   * re-roll the rotation and clump offsets of the entire floor. Deterministic means the floor only
   * ever changes where something actually changed.
   */
  private syncTrash(state: GameState): void {
    const items = state.trash;
    const last = this.trashLastIds;
    let changed = last.length !== items.length;
    if (!changed) {
      for (let i = 0; i < items.length; i++) {
        if (last[i] !== items[i].id) { changed = true; break; }
      }
    }
    if (!changed) return;
    this.trashLastIds = items.map(t => t.id);
    this.rebuildTrash(state);
  }

  private static readonly TRASH_KINDS = ['waste', 'box', 'droppings', 'pee'] as const;

  /** A clump of rodent droppings is FOUR small boxes, so it costs four instances. */
  private static readonly DROPPINGS_PER_ITEM = 4;

  private rebuildTrash(state: GameState): void {
    const need: Record<string, number> = { waste: 0, box: 0, droppings: 0, pee: 0 };
    for (const t of state.trash) {
      const k = t.kind ?? 'waste';
      need[k] += k === 'droppings' ? WarehouseRenderer.DROPPINGS_PER_ITEM : 1;
    }
    // Capacity is grown, never shrunk: a rat dropping more filth should not reallocate the mesh, and
    // the smallest sensible pool keeps an empty kind from costing a zero-count draw.
    for (const k of WarehouseRenderer.TRASH_KINDS) {
      const have = this.trashInst.get(k);
      if (have && have.instanceMatrix.count >= need[k]) continue;
      if (have) {
        this.scene.remove(have);
        // ⚠ Do NOT dispose the pee geometry: it comes from `peeGeo()`, which CACHES and shares one
        // instance, so disposing it here would leave the cache handing out a dead GPU resource the
        // next time the pool grew. Only the per-kind geometries are owned outright by this mesh.
        if (k !== 'pee') have.geometry.dispose();
        have.dispose();
      }
      const { geo, mat } = this.trashKindGeometry(k);
      const im = new THREE.InstancedMesh(geo, mat, Math.max(need[k], 8));
      // Instances span all three rooms, so the mesh's own bounding sphere is meaningless for culling
      // and a wrong one would blank the litter when the camera turns. One draw call either way.
      im.frustumCulled = false;
      // A flat transparent film must not cast a shadow — a shadow under a puddle is the fastest way
      // to give the plastic read back.
      im.castShadow = k !== 'pee';
      im.count = 0;
      this.trashInst.set(k, im);
      this.scene.add(im);
    }

    const cursor: Record<string, number> = { waste: 0, box: 0, droppings: 0, pee: 0 };
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    for (const t of state.trash) {
      const k = t.kind ?? 'waste';
      const mesh = this.trashInst.get(k);
      if (!mesh) continue;
      const rnd = { v: WarehouseRenderer.hashId(t.id) };
      if (k === 'droppings') {
        for (let i = 0; i < WarehouseRenderer.DROPPINGS_PER_ITEM; i++) {
          p.set(
            t.x + (WarehouseRenderer.nextRnd(rnd) - 0.5) * 0.3,
            0.015,
            t.z + (WarehouseRenderer.nextRnd(rnd) - 0.5) * 0.3,
          );
          q.identity();
          // Bracket access: `cursor` is a Record, so dot access is a TS4111 here.
          mesh.setMatrixAt(cursor['droppings']++, m.compose(p, q, one));
        }
        continue;
      }
      // Height and tumble copied from the old per-item props so the floor looks the same as before.
      p.set(t.x, k === 'waste' ? 0.14 : k === 'box' ? 0.11 : 0.003, t.z);
      if (k === 'waste') {
        e.set(WarehouseRenderer.nextRnd(rnd) * 3, WarehouseRenderer.nextRnd(rnd) * 3, WarehouseRenderer.nextRnd(rnd) * 3);
      } else {
        // Box and puddle sit flat; only the yaw varies. For the puddle that yaw IS the shape
        // variation, now that every puddle shares one jittered outline.
        e.set(0, WarehouseRenderer.nextRnd(rnd) * 3, 0);
      }
      q.setFromEuler(e);
      mesh.setMatrixAt(cursor[k]++, m.compose(p, q, one));
    }
    for (const k of WarehouseRenderer.TRASH_KINDS) {
      const mesh = this.trashInst.get(k);
      if (!mesh) continue;
      mesh.count = cursor[k];
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.syncPeeAuras(state);
  }

  /** The smell sprites are NOT instanced — a Sprite is a billboarded quad with its own transform and
   *  three.js has no sprite instancing without a custom shader. Six of them is six draw calls, which
   *  is the price of the stink cue; the meshes around them went from 96 to 4. */
  private syncPeeAuras(state: GameState): void {
    if (!this.peeAuraMat) {
      this.peeAuraMat = new THREE.SpriteMaterial({
        map: this.stinkAuraTex,
        color: new THREE.Color(...STINK_COLOR),
        transparent: true,
        opacity: 0.13,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
    }
    const want = new Set<string>();
    for (const t of state.trash) {
      if ((t.kind ?? 'waste') !== 'pee') continue;
      want.add(t.id);
      if (this.peeAuras.has(t.id)) continue;
      const sp = new THREE.Sprite(this.peeAuraMat);
      sp.scale.set(0.9, 0.45, 1);
      sp.position.set(t.x, 0.22, t.z);
      sp.layers.set(LAYER_OVERLAY);
      this.peeAuras.set(t.id, sp);
      this.scene.add(sp);
    }
    for (const [id, sp] of [...this.peeAuras]) {
      if (want.has(id)) continue;
      this.scene.remove(sp);
      this.peeAuras.delete(id);
    }
  }

  /** FNV-1a over the id. Only needs to be stable and well-spread, not cryptographic. */
  private static hashId(id: string): number {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /** Linear congruential, so a prop's look is a function of its id alone. */
  private static nextRnd(s: { v: number }): number {
    s.v = (Math.imul(s.v, 1664525) + 1013904223) >>> 0;
    return s.v / 4294967296;
  }

  /**
   * One geometry and one material per kind, SHARED by every instance of that kind — which is the
   * whole point, and what took 497 unique geometries down to a handful.
   */
  private trashKindGeometry(kind: string): { geo: THREE.BufferGeometry; mat: THREE.Material } {
    if (kind === 'box') {
      return {
        geo: new THREE.BoxGeometry(0.5, 0.22, 0.4),
        mat: new THREE.MeshStandardMaterial({ color: 0x9a7b4f, roughness: 1 }),
      };
    }
    if (kind === 'droppings') {
      return {
        geo: new THREE.BoxGeometry(0.05, 0.03, 0.05),
        mat: new THREE.MeshStandardMaterial({ color: 0x2a211a, roughness: 1 }),
      };
    }
    if (kind === 'pee') {
      return { geo: this.peeGeo(), mat: this.peeMat() };
    }
    return {
      geo: new THREE.DodecahedronGeometry(0.16, 0),
      mat: new THREE.MeshStandardMaterial({ color: 0xb8b4a8, roughness: 1 }),
    };
  }

  /**
   * A SPILL, not a coin. It read as plastic for three separate reasons and all three are fixed:
   *   1. `roughness: 0.35` put a specular sheen on it — a sheen on a flat opaque disc is
   *      precisely what a plastic token looks like. Now 0.62: damp, not lacquered.
   *   2. A perfect 10-sided polygon is a shape nobody spilled. The rim is jittered per vertex at two
   *      frequencies — one sine reads as a flower or a gear tooth.
   *   3. Fully opaque, so it sat ON the floor. Now transparent with depthWrite off, so it reads as
   *      soaked IN.
   *
   * Built ONCE and shared: every puddle gets this outline plus its own yaw, which is enough
   * variation for six of them on a floor.
   */
  private peeGeo(): THREE.BufferGeometry {
    if (this.peeGeoCache) return this.peeGeoCache;
    const R = 0.42;
    const geo = new THREE.CylinderGeometry(R, R, 0.006, 28, 1);
    // Bracket access: `attributes` is an index signature, so dot access is a TS4111 here.
    const pos = geo.attributes['position'] as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (Math.hypot(x, z) < 1e-4) continue; // the cap centres: moving these lifts the middle
      const a = Math.atan2(z, x);
      // Keyed on angle alone so the top and bottom rims move together and the film stays flat.
      const k = 1 + 0.17 * Math.sin(a * 3 + 1.2) + 0.09 * Math.sin(a * 7);
      pos.setX(i, x * k);
      pos.setZ(i, z * k);
    }
    geo.computeVertexNormals();
    this.peeGeoCache = geo;
    return geo;
  }

  private peeMat(): THREE.Material {
    if (!this.peeMatCache) {
      this.peeMatCache = new THREE.MeshStandardMaterial({
        color: 0x4a441f,
        roughness: 0.62,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      });
    }
    return this.peeMatCache;
  }

  /**
    Whether the eye is still travelling between postures. The component gates the keyboard on
    this: a posture change is a commitment, and a key pressed mid-sink belongs to nobody.
   */
  get busy(): boolean {
    // Settling is only HALF of it. A held posture is a state, not a moment: between arriving
    // on the cot and waking off it the keyboard has to stay eaten, or the player walks away
    // flat on their back at mattress height with the eye pinned to the pillow. Getting out of
    // 'sit' or 'lie' is standUp()/wake()'s job, so until one of those runs the rig is not the
    // player's to drive.
    //
    // ⚠ T76 adds the walk-out, and it belongs here rather than in a `moveLocked` write: this is
    // the one query the COMPONENT already gates its keyboard on, so a cutscene that reports itself
    // busy needs no new plumbing to become unsteerable. It also covers the leaf-swing beat, which
    // runs before any settle exists.
    return this.settling || this.posture !== 'stand' || this.walkOut !== null;
  }

  /** Send the whole rig at `goal`. Anything left unspecified keeps where it already is. */
  private settleTo(
    posture: 'stand' | 'sit' | 'lie',
    rate: number,
    goal: Partial<typeof this.goal> = {},
  ): Promise<void> {
    this.posture = posture;
    this.goal = { ...this.goal, ...goal };
    this.poseRate = rate;
    this.settling = true;
    // Every input the player has is eaten while this runs, so a settle that never arrives is
    // not a glitch, it is a dead controller. The deadline guarantees the lockout ends.
    this.settleDeadline = performance.now() + SETTLE_MAX_MS;
    return new Promise<void>((resolve) => {
      this.settleDone = resolve;
    });
  }

  /**
    Take the chair at the computer — the arrival rise played backwards, and the walk to the
    chair it is the other half of. Sinking the eye where the player happened to be standing
    read as a camera failing rather than as sitting down.
   */
  sitDown(): Promise<void> {
    return this.settleTo('sit', EYE_SIT_RATE, {
      x: CHAIR_POS[0],
      y: EYE_SIT,
      z: CHAIR_POS[1],
      yaw: CHAIR_YAW,
      // A touch down: the monitor is on the desk in front of a seated person, not at eye level.
      pitch: -0.12,
      roll: 0,
    });
  }

  /** Get ONTO the cot: travel to the head end, then go down and over. */
  lieDown(): Promise<void> {
    return this.settleTo('lie', EYE_LIE_RATE, {
      x: COT_HEAD[0],
      y: EYE_LIE,
      z: COT_HEAD[1],
      yaw: CHAIR_YAW,
      pitch: LIE_PITCH,
      roll: LIE_ROLL,
    });
  }

  /**
    Get up. RISES IN PLACE, and pins feet and heading to where the player actually is.

    Both halves of that matter. Leaving x/z/yaw out of the goal used to leave the PREVIOUS
    posture's target sitting in it — the chair after a sit, the cot's head after a lie — and
    since settling re-arms the travel, standing up yanked the player back to that stale point.
    That is the magnet: "magnetised back to the chair", and then the same drag out of bed.
    A pose that does not mean to move you must say so, because `goal` outlives the posture.

    Getting off the cot is the player's own walking now, not a slide the renderer performs.
   */
  standUp(): Promise<void> {
    return this.settleTo('stand', EYE_RISE_RATE, {
      x: this.pos.x,
      y: PLAYER_HEIGHT,
      z: this.pos.z,
      yaw: this.yaw,
      pitch: 0,
      roll: 0,
    });
  }

  /** Wake: the slow rise out of the cot. Feet and heading pinned — see `standUp`. */
  wake(): Promise<void> {
    return this.settleTo('stand', EYE_WAKE_RATE, {
      x: this.pos.x,
      y: PLAYER_HEIGHT,
      z: this.pos.z,
      yaw: this.yaw,
      pitch: 0,
      roll: 0,
    });
  }

  /** Nearest interactable within range, or null. */
  nearby(state: GameState): NearbyTarget | null {
    let best: NearbyTarget | null = null;
    let bestDist = INTERACT_RANGE;
    // Visibility OUTRANKS proximity, and distance breaks ties within a band. `nearby()` used to
    // be distance-only, which is why walking past litter kept the prompt on the litter instead of
    // the doorway you were looking at.
    //
    // The exemptions below are the "not universally" half of the rule, and they are not
    // arbitrary: the cot, and everything keyed to a gun or crate you are CARRYING, are not things
    // you look at — they are things you are holding or standing in.
    //
    // ⚠ THE FRONT DOOR WAS ON THIS LIST AND CAME OFF IT (T74). It is the one exempted target that
    // ENDS THE GAME, and "you are standing in it" is not enough for that — see the gate below.
    let bestRank = 0;
    // `d < INTERACT_RANGE` is the ABSOLUTE gate and must stay first. Without it a higher rank
    // outranks distance so completely that a target 25 m away and merely inside the view wedge
    // beat everything: the trading desk's interaction point is at (10.7, -9.1), so from across
    // the loading dock it is ~26 m out, and the prompt read USE COMPUTER while the player was
    // staring at a wall. Rank decides between candidates that are BOTH in reach; it does not
    // extend reach.
    const wins = (d: number, rank: number) =>
      d < INTERACT_RANGE &&
      (rank > bestRank || (rank === bestRank && d < bestDist));
    const dd = this.distXZ(DESK_INTERACT[0], DESK_INTERACT[1]);
    const deskRank = this.viewRank(DESK_INTERACT[0], DESK_INTERACT[1]);
    if (wins(dd, deskRank)) {
      bestDist = dd;
      bestRank = deskRank;
      // "COMPUTER", not "trading computer": it stands ON the trading desk, and the word
      // TRADING only made the prompt longer.
        best = { kind: 'computer', id: 'desk', label: 'computer' };
    }
    // ⚠ THE FRONT DOOR IS NO LONGER AN EXEMPTION (T74), and that reverses a standing ruling — the
    // block above listed it among "things you are holding or standing in" rather than things you
    // look at. The ruling was right for a door that merely opened somewhere; it was wrong for the
    // one that ENDS THE GAME. Two conditions now, and both are load-bearing:
    //
    //   1. VERY close — `FRONT_DOOR.range`, not the shared `INTERACT_RANGE` (see its doc).
    //   2. LOOKED AT — `viewRank(...) === 2`, the inner wedge, not merely "in front of".
    //
    // Rank 1 (cos > 0, outside the wedge) is deliberately NOT enough. Standing at the door with
    // the camera pointed a metre to the side would still offer to end the run, and the prompt is
    // the only thing between a mis-aimed F and the credits.
    //
    // ⚠ It FALLS THROUGH rather than returning nothing when the gate fails, so the rest of the
    // ranking still runs: a player at the door looking away gets whatever else is in reach instead
    // of a dead prompt. The door itself is simply not a candidate.
    const doorD = this.distXZ(DOOR_INTERACT[0], DOOR_INTERACT[1]);
    if (doorD < FRONT_DOOR.range && this.viewRank(DOOR_INTERACT[0], DOOR_INTERACT[1]) === 2) {
      // Label reads as the tail of the prompt: verb EXIT + "TO THE OUTSIDE PLACE", so the
      // line is `[F] EXIT TO THE OUTSIDE PLACE`. Was COLLECT + "the door to Outside Place",
      // which promised to pick up a door.
      return { kind: 'outside', id: 'front-door', label: 'to the Outside Place' };
    }
    const cotD = this.distXZ(COT_INTERACT[0], COT_INTERACT[1]);
    if (cotD < INTERACT_RANGE) {
      // The label IS the time, because the prompt reads `[F] SLEEP UNTIL <label>` and "sleep
      // till morning" is the one phrasing that tells a player nothing about what sleeping
      // costs them. The hour comes from the engine's one definition of the wake.
      return { kind: 'cot', id: 'cot', label: wakeLabel() };
    }
    // carrying a crate: opening wins over everything else (T05); Q drops it
    const carriedPkg = state.packages.find(p => p.carried);
    if (carriedPkg) {
      return { kind: 'openpkg', id: carriedPkg.id, label: packageLabel(carriedPkg) };
    }
    // ⚠ THE LOG BOOK, EMPTY-HANDED (2026-12-28) — and it sits OUTSIDE the `if (carried)` block
    // below on purpose, which is the whole point of it.
    //
    // Every log-book prompt used to live inside that block, because signing a gun in or out needs a
    // gun in hand. But the pedestal and the book on it are built UNCONDITIONALLY — `makeLogbookProp`
    // has no visibility gate — and the box stack in front of it is a physical obstruction rather
    // than a hidden flag. So a player who walks around the stack could SEE the book from the first
    // minute and `nearby()` returned null at arm's length: no prompt, no key, nothing. The
    // briefing's step 5 stayed black with the answer two metres away.
    //
    // Offered only while the book is still UNFOUND. Once it is found the work is signing guns, and
    // that prompt lives in the carried block below — an empty-handed `[F]` at a book you have
    // already read would be a key with nothing behind it.
    if (!state.guns.some(g => g.carried) && !state.logbook?.found) {
      const kd = this.distXZ(LOGBOOK_POS[0], LOGBOOK_POS[1]);
      const kRank = this.viewRank(LOGBOOK_POS[0], LOGBOOK_POS[1]);
      // Written out rather than `wins(kd, kRank)`: the shared helper compares against
      // `INTERACT_RANGE`, and this has to use `LOGBOOK_RANGE` so the offer and the engine's
      // refusal are the same number. They are equal today, and a future change to either one
      // would otherwise put the prompt somewhere F gets turned down.
      if (kd < LOGBOOK_RANGE && (kRank > bestRank || (kRank === bestRank && kd < bestDist))) {
        bestDist = kd;
        bestRank = kRank;
        // "READ" and not "LOOK AT": the prompt prefix carries [F], and the discovery card is about
        // what the book IS, which is reading it rather than seeing it.
        best = { kind: 'logbook', id: 'pedestal', label: 'to read the log book' };
      }
    }
    // pipeline stations only matter while carrying a gun (T03)
    const carried = state.guns.find(g => g.carried);
    if (carried) {
      // These three went through the SAME `wins()` as everything else in the targeting rework
      // (T69 / Q9). They were still on the old distance-only comparison, so while carrying a
      // gun, standing within INTERACT_RANGE of the bench prompted "clean" regardless of which
      // way the player faced — the exact defect fixed for litter and doorways. It matters more
      // now than it did: both station minigames are ENTERED from these prompts, so the prompt
      // is the door into the mechanic, not just a label.
      // ⚠ THE LOG BOOK (T75). Offered only once the pedestal has been uncovered — before that there
      // is no book here, and an `[F] LOG GUN` prompt in front of an empty corner is the game
      // advertising a key its handler would refuse.
      //
      // Two verbs, not one, because signing in and signing out are different acts with different
      // consequences: signing IN can land on a decoy under delirium, signing OUT never can. The
      // prompt has to say which one F will do, or the player cannot tell a trap from a formality.
      if (state.logbook?.found) {
        // ⚠ `LOGBOOK_RANGE`, the engine's copy — not the shared `INTERACT_RANGE` this function
        // uses everywhere else. The offer and the refusal have to be the same number or the prompt
        // appears somewhere F will be turned down, which is the front-door lesson (T74).
        const ld = this.distXZ(LOGBOOK_POS[0], LOGBOOK_POS[1]);
        const lRank = this.viewRank(LOGBOOK_POS[0], LOGBOOK_POS[1]);
        if (ld < LOGBOOK_RANGE && (lRank > bestRank || (lRank === bestRank && ld < bestDist))) {
          bestDist = ld;
          bestRank = lRank;
          best = carried.logged
            ? { kind: 'unloggun', id: carried.id, label: carried.name }
            : { kind: 'loggun', id: carried.id, label: carried.name };
        }
      }
      const bd = this.distXZ(BENCH_INTERACT[0], BENCH_INTERACT[1]);
      const bRank = this.viewRank(BENCH_INTERACT[0], BENCH_INTERACT[1]);
      if (wins(bd, bRank)) {
        bestDist = bd;
        bestRank = bRank;
        // No "(hold F)": it stopped being true when the bench became a MODE instead of a
        // hold-to-scrub. One F opens it, and while it is open the handler takes F only on the
        // initial press (`!e.repeat`), so holding it down does nothing a second tap does not.
        // The prompt prefix already carries [F] and the verb already reads SCRUB, so the
        // parenthetical was a third statement of the same key — and a wrong one.
        best = { kind: 'bench', id: carried.id, label: carried.name };
      }
      const pd = this.distXZ(PHOTO_INTERACT[0], PHOTO_INTERACT[1]);
      const pRank = this.viewRank(PHOTO_INTERACT[0], PHOTO_INTERACT[1]);
      if (wins(pd, pRank)) {
        bestDist = pd;
        bestRank = pRank;
        // A noun phrase, like every other target: the prompt reads `[F] PHOTOGRAPH  Makarov PM`.
        // It used to read `[F] PHOTOGRAPH  photograph Makarov PM` — the verb twice on one line,
        // which is the rule a few lines below (`stage`) already states out loud.
        best = { kind: 'photo', id: carried.id, label: carried.name };
      }
      if (this.roomAt(this.pos.x, this.pos.z) === 'Outgoing (sale floor)') {
        // label is a noun phrase: the prompt verb carries the action, so
        // "STAGE <name>" reads once, not "STAGE stage <name> for auction"
        best = { kind: 'stage', id: carried.id, label: carried.name };
      }
    }
    for (const gun of state.guns) {
      if (gun.pickedUp || gun.carried) continue;
      const [gx, gz] = this.physPos(gun.id, gun.x, gun.z);
      const d = this.distXZ(gx, gz);
      // Sight is tested only once the candidate has won the distance comparison, so the frame
      // loop is not segment-testing every prop in the building to find the nearest one.
      const rank = this.viewRank(gx, gz);
      if (rank > 0 && wins(d, rank) && this.lineOfSight(gx, gz)) {
        bestDist = d;
        bestRank = rank;
        // T68 req. 2: a staged gun is NO LONGER A TARGET AT ALL. It used to offer RETRIEVE,
        // which was a promise the mechanic no longer keeps. Skipping it here rather than offering
        // a dead key is how "we removed the references to unstaging" lands in the prompt: the
        // player simply never sees the offer, and nothing advertises a key that is gone.
        if (gun.staged) continue;
        best = { kind: 'gun', id: gun.id, label: gun.name };
      }
    }
    // Rats (T68 req. 5/6). `promptKey` gives every non-gun/package target F, so this reads
    // "[F] CONSUME RAT" without a second key mapping to keep in step.
    for (const rat of state.rats ?? []) {
      const d = this.distXZ(rat.x, rat.z);
      const rank = this.viewRank(rat.x, rat.z);
      if (rank > 0 && wins(d, rank) && this.lineOfSight(rat.x, rat.z)) {
        bestDist = d;
        bestRank = rank;
        best = { kind: 'rat', id: rat.id, label: 'rat' };
      }
    }
    for (const holster of state.holsters) {
      if (holster.collected) continue;
      const d = this.distXZ(holster.x, holster.z);
      const rank = this.viewRank(holster.x, holster.z);
      if (rank > 0 && wins(d, rank) && this.lineOfSight(holster.x, holster.z)) {
        bestDist = d;
        bestRank = rank;
        best = { kind: 'holster', id: holster.id, label: 'Holster' };
      }
    }
    for (const pkg of state.packages) {
      if (pkg.opened) continue;
      const [px, pz] = this.physPos(pkg.id, pkg.x, pkg.z);
      const d = this.distXZ(px, pz);
      const rank = this.viewRank(px, pz);
      if (rank > 0 && wins(d, rank) && this.lineOfSight(px, pz)) {
        bestDist = d;
        bestRank = rank;
        best = { kind: 'package', id: pkg.id, label: packageLabel(pkg) };
      }
    }
    for (const item of state.trash) {
      const d = this.distXZ(item.x, item.z);
      const rank = this.viewRank(item.x, item.z);
      if (rank > 0 && wins(d, rank) && this.lineOfSight(item.x, item.z)) {
        bestDist = d;
        bestRank = rank;
        // Named per kind (T67). One label for four shapes meant the prompt said "CLEAN UP
        // PACKING TRASH" while you were looking at a puddle. `undefined` is pre-T67 waste.
        best = {
          kind: 'trash',
          id: item.id,
          label: item.kind === 'box'
            ? 'empty box'
            : item.kind === 'droppings'
              ? 'rodent droppings'
              : item.kind === 'pee'
                ? 'pee puddle'
                : 'packing trash',
        };
      }
    }
    // Doors are checked only once nothing closer was found: standing in a doorway should
    // never out-prompt the gun you came in here to pick up.
    const door = this.doorTarget();
    if (door) {
      // Doors compete on the SAME ranking now rather than only filling a gap. As a fallback
      // they could never win: `if (!best)` means a rank-1 target standing at the edge of view
      // still beat a doorway the player was looking straight at, which is the bug this ranking
      // exists to fix. Standing in a doorway still loses to the gun you came in to pick up,
      // because that gun is nearer AND normally in view.
      const [cx, cz] = this.doorCentre(door.door);
      const d = this.distXZ(cx, cz);
      const rank = this.viewRank(cx, cz);
      if (rank > 0 && wins(d, rank)) {
        bestRank = rank;
        bestDist = d;
        // Destination only: the prompt's verb carries open/close (see promptKey/verb ladder in
        // the warehouse component), so the action isn't stated twice.
        best = { kind: 'door', id: door.door.id, label: door.label };
      }
    }
    return best;
  }

  /** Is this doorway's leaf open? The prompt verb needs it, and it lives here because the
   *  leaf does. */
  doorOpen(id: string): boolean {
    return this.doors.find((d) => d.id === id)?.open ?? false;
  }

  /**
   * Swing a door the PLAYER did not touch (delirium). The engine says when; this says which and
   * performs it, because the hinge, the collider and the ladder lock are all here.
   *
   * ⚠ TWO EXCLUSIONS, each for a reason that is not obvious from the code:
   *
   * 1. **A locked door never moves.** `toggleDoor()` already refuses those, and so does this — a
   *    locked room swinging open would teach the player that the lock is decorative.
   * 2. **Never the door the player is standing at.** `doorTarget()` is what `F` would act on. Moving
   *    the door under the player's own hand reads as the input having failed, which is the one thing
   *    a hallucination must not do — it corrupts the world, never the controls.
   *
   * THE FRONT DOOR NEEDS NO EXCLUSION, and the reason is structural rather than a check: it is not a
   * `DoorLeaf` at all. Every east run in `PERIMETER_WALLS` carries `doors: []`, so the glazed
   * "Outside Place" door is built on its own path and never enters `this.doors`. That is a stronger
   * guarantee than a predicate would be — the win route cannot be picked because it is not in the
   * pool — and it also means the Outside Place stays static, which §4.8c rules on independently.
   *
   * Returns the id it moved, or null when nothing was eligible — the caller logs nothing either way,
   * because an effect the player cannot see should not announce itself.
   */
  deliriumDoor(): string | null {
    const at = this.doorTarget()?.door.id;
    const pool = this.doors.filter((d) => d.id !== at && !this.lockOf(d));
    if (pool.length === 0) return null;
    const leaf = pool[Math.floor(Math.random() * pool.length)];
    leaf.open = !leaf.open;
    if (leaf.open) leaf.dir = this.swingAwayFrom(leaf);
    // Same sounds as a hand-swung door. A silent door is a bug report; the hinge is what sells it.
    this.playDoorSound(leaf.open);
    this.playHingeSqueak(leaf.open);
    this.noteDoors();
    return leaf.id;
  }

  // ---- map construction ----

  private buildMap(): void {
    const rock = sheetrockTexture();
    this.wallMat = new THREE.MeshStandardMaterial({
      map: rock.map,
      normalMap: rock.normalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 0.95,
    });

    // T52 — the wood dado. Rougher and darker than the drywall above it so the material
    // break carries the read even where the geometry is too shallow to see in shadow.
    const wood = woodPanelTexture(WOOD_TONES.shipped);
    const woodCgaTex = woodPanelTexture(WOOD_TONES.cga);
    this.woodShipped = wood.map;
    this.woodCga = woodCgaTex.map;
    this.panelMat = new THREE.MeshStandardMaterial({
      map: wood.map,
      normalMap: wood.normalMap,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.62, // satin; the drywall above is 0.95
    });
    this.railMat = new THREE.MeshStandardMaterial({ color: 0x7a4020, roughness: 0.55 });

    // Floors: patterned carpet in the main work room, linoleum tiles elsewhere
    for (const r of ROOMS) {
      const w = r.x1 - r.x0;
      const d = r.z1 - r.z0;
      const carpet = r.name === 'Main Work Room';
      let mat: THREE.Material;
      if (carpet) {
        const car = carpetTexture(w / 2, d / 2);
        mat = new THREE.MeshPhysicalMaterial({
          map: car.map,
          normalMap: car.normalMap,
          normalScale: new THREE.Vector2(0.15, 0.15),
          roughness: 1.0,
          // sheen is the physical-pipeline fabric term: a broad, soft grazing-angle
          // fiber glow — keep it wide (high sheenRoughness) or it reads as wet gloss
          sheen: 0.4,
          sheenRoughness: 0.9,
          sheenColor: new THREE.Color(0xc89878),
        });
      } else {
        const lin = linoleumTexture(w / 2, d / 2);
        mat = new THREE.MeshStandardMaterial({
          map: lin.map,
          normalMap: lin.normalMap,
          normalScale: new THREE.Vector2(0.5, 0.5),
          roughness: 0.4,
        });
      }
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2);
      floor.receiveShadow = true;
      this.scene.add(floor);
      this.roomFloors.set(r.name, { mesh: floor, w, d });
    }

    // Outgoing zone: lighter floor patch + border
    const oz = OUTGOING_ZONE;
    const patch = new THREE.Mesh(
      new THREE.PlaneGeometry(oz.x1 - oz.x0, oz.z1 - oz.z0),
      new THREE.MeshStandardMaterial({ color: 0x4d6b52, roughness: 0.9 })
    );
    patch.rotation.x = -Math.PI / 2;
    patch.position.set((oz.x0 + oz.x1) / 2, 0.01, (oz.z0 + oz.z1) / 2);
    patch.receiveShadow = true;
    this.scene.add(patch);

    // Tiled drop ceiling over the whole footprint; casts shadow so the sun can't
    // leak into the interior — the fluorescents do the lighting.
    const ceilTex = ceilingTexture();
    // 31 deep, not 24: the ceiling is what casts the shadow that keeps the sun out
    // of the interior, so it has to cover the annex too or daylight leaks in there.
    const ceil = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 31),
      new THREE.MeshStandardMaterial({
        map: ceilTex.map,
        normalMap: ceilTex.normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughness: 0.9,
      })
    );
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(0, CEIL_H, 3.5); // centre of z -12..19
    ceil.castShadow = true;
    this.scene.add(ceil);
    this.buildFluorescents();
    this.buildCouch();

    // Every wall in the building — interior and perimeter alike — is a row in INTERIOR_WALLS
    // or PERIMETER_WALLS. Nothing here is imperative; those two tables ARE the map's skin.
    this.buildWalls();

    this.buildFrontDoorFrame();
    this.buildOverheadDoor();
    this.buildExterior();
    this.buildDesk();
    this.buildStations();
    this.buildPegboards();

    // No room-name sprites. They floated in the middle of each room at eye height and
    // read as debug furniture rather than signage; the DOS HUD names the current room
    // anyway, and in the modern view the HUD does too.
  }

  /** Placeholder lounge for the office: couch + coffee table, with full-height
   *  invisible blockers so player and physics don't pass through. */
  private buildCouch(): void {
    const fabric = new THREE.MeshStandardMaterial({ color: 0x44584a, roughness: 1 });
    const couch = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.32, 0.9), fabric);
    base.position.y = 0.16;
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 0.22), fabric);
    back.position.set(0, 0.55, -0.34);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.52, 0.9), fabric);
    armL.position.set(-1.21, 0.26, 0);
    const armR = armL.clone();
    armR.position.x = 1.21;
    couch.add(base, back, armL, armR);
    for (const dx of [-0.55, 0.55]) {
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.14, 0.72), fabric);
      cushion.position.set(dx, 0.39, 0.06);
      couch.add(cushion);
    }
    // x 6 clears the trading desk (desk top spans x 7.9..10.1; at the old x -13 the
    // couch overlapped it by 0.42 m). Same +20 shift as the rest of the office.
    couch.position.set(6, 0, -11.2);
    couch.traverse(o => {
      o.castShadow = true;
    });
    this.scene.add(couch);

    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.7 });
    const table = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.6), wood);
    top.position.y = 0.42;
    table.add(top);
    for (const [lx, lz] of [
      [-0.5, -0.24],
      [0.5, -0.24],
      [-0.5, 0.24],
      [0.5, 0.24],
    ] as Array<[number, number]>) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.06), wood);
      leg.position.set(lx, 0.21, lz);
      table.add(leg);
    }
    table.position.set(6, 0, -9.8);
    table.traverse(o => {
      o.castShadow = true;
    });
    this.scene.add(table);

    // THE LOG BOOK'S PEDESTAL (T75), standing at LOGBOOK_POS in the Storage corner behind the
    // stack of holster boxes. Static: it is furniture, so it is built once here rather than synced
    // from state the way the boxes in front of it are.
    const pedestal = this.makeLogbookProp();
    pedestal.position.set(LOGBOOK_POS[0], 0, LOGBOOK_POS[1]);
    // ⚠ TURNED A QUARTER TURN (user, 2026-12-29). The book's spine runs along LOCAL x and its ruled
    // page opens toward local +z, so unrotated the ruled page faced SOUTH — into the box stack, away
    // from the only side a player can stand on. The pedestal's north and west faces are the clear
    // ones (see the box offsets in `makeHolsterBoxes`), so the turn puts the ruled page on the WEST,
    // facing the approach.
    //
    // ⚠ MINUS a quarter turn, not plus. A rotation of θ about y sends local +z to (sin θ, cos θ) in
    // (x, z), so +90° lands the ruled page EAST — straight into the stack, which is the side it was
    // already facing. Measured in the viewport after getting this backwards the first time; the trig
    // is two lines and worth the four characters of sign.
    //
    // The plinth itself is square in plan, so this turns the BOOK and nothing else; the collider
    // below is a square AABB and does not need to move with it.
    pedestal.rotation.y = -Math.PI / 2;
    this.scene.add(pedestal);
    // A collider, so the player cannot walk through it — and so the stack in front of it has
    // something to be against. Pushed into wallBoxes as a collision-only AABB, the same tool the
    // couch and coffee table above use.
    this.wallBoxes.push({
      x0: LOGBOOK_POS[0] - 0.4,
      x1: LOGBOOK_POS[0] + 0.4,
      z0: LOGBOOK_POS[1] - 0.4,
      z1: LOGBOOK_POS[1] + 0.4,
    });

    // Furniture blockers: collision-only AABBs pushed straight into wallBoxes.
    // (wallBox() would also render a visible wall-material slab — wrong tool here;
    // the earlier 'x'-axis slivers were both misoriented and visible.)
    // Couch w/ arms: x 4.68..7.32, z -11.65..-10.75. Coffee table: 1.1 x 0.6 at (6, -9.8).
    this.wallBoxes.push({ x0: 4.68, x1: 7.32, z0: -11.65, z1: -10.75 });
    this.wallBoxes.push({ x0: 5.45, x1: 6.55, z0: -10.1, z1: -9.5 });
    // Trading desk and its tower. ⚠ These are HAND-WRITTEN numbers, not derived from
    // DESK_POS — they were correct for the desk against the north wall at [9, -11.2] and
    // became a solid invisible box in the middle of an empty floor the moment the desk moved.
    // Recomputed from the group: top 2.2 x 0.9 at (11, -8) yawed π (the yaw mirrors x and z
    // about the centre, and the top is symmetric, so the footprint is the same rectangle),
    // tower at local (1.35, -0.05) -> world (9.65, -7.95).
    // PLAYER_R is 0.4, so these hold the player at z <= -8.85 from the north; DESK_INTERACT
    // sits at z -9.1, clear of them and well inside INTERACT_RANGE (2.5).
    this.wallBoxes.push({ x0: 9.9, x1: 12.1, z0: -8.45, z1: -7.55 });
    this.wallBoxes.push({ x0: 9.54, x1: 9.76, z0: -8.17, z1: -7.73 });
    // The stool is deliberately NOT blocked: it is 0.45 m of vinyl on casters, and the
    // interact anchor sits where a person would stand in front of it.
  }

  /** Office-style fluorescents recessed into the drop ceiling: metal frame, emissive
   *  tubes, and one shadowless point light each so rooms actually read as lit. */
  private buildFluorescents(): void {
    const spots: Array<[number, number]> = [];
    for (const z of [-9.5, -4.5]) spots.push([-1, z]); // photo room
    for (const x of [-13.5, -7.5]) for (const z of [-9.5, -4.5]) spots.push([x, z]); // storage
    for (const x of [6, 12]) for (const z of [-9.5, -4.5]) spots.push([x, z]); // office
    for (const x of [-14, -8]) for (const z of [2, 8]) spots.push([x, z]); // loading dock
    for (const x of [-1.5, 5.5, 12.5]) for (const z of [2, 8]) spots.push([x, z]); // work room
    for (const x of [-2.5, 2.5]) spots.push([x, 15.5]); // clean/mod
    for (const x of [8, 14]) spots.push([x, 15.5]); // outgoing
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, metalness: 0.6, roughness: 0.5 });
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0xf4fff6, emissive: 0xeafff2, emissiveIntensity: 2.2 });
    for (const [x, z] of spots) this.addCeilFixture(x, z, frameMat, tubeMat);

    // ⚠ THE PHOTO ROOM HAD NO FIXTURE. Every other room is in `spots` above; the photo room
    // (x -5..3, z -12..-2) is in none of them, so it was lit only by the hemisphere fill —
    // which is why it read as an unlit filing room rather than a darkroom. It gets one now, on
    // its OWN tube material, because `applyRoomLighting` drives that material's emissive every
    // frame and a shared material would make every other room in the building flicker with it.
    //
    // The tier gate is the room's own ladder: dim and stuttering on a tier-1 instant camera, steady
    // and full from tier 2. That is the same `photoRoomLight` the grade charges for.
    for (const x of [-2.5, 0.5]) {
      const tube = new THREE.MeshStandardMaterial({ color: 0xf4fff6, emissive: 0xeafff2, emissiveIntensity: 2.2 });
      const f = this.addCeilFixture(x, -7, frameMat, tube);
      this.photoTubes.push(tube);
      this.photoLights.push(f);
    }
  }

  /** One ceiling fluorescent: frame, two tubes, and the point light under them. Returns the light. */
  private addCeilFixture(
    x: number, z: number, frameMat: THREE.Material, tubeMat: THREE.Material,
  ): THREE.PointLight {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.07, 0.36), frameMat);
    frame.position.set(x, CEIL_H - 0.035, z);
    this.scene.add(frame);
    for (const dz of [-0.09, 0.09]) {
      const tube = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.035, 0.09), tubeMat);
      tube.position.set(x, CEIL_H - 0.075, z + dz);
      this.scene.add(tube);
    }
    const light = new THREE.PointLight(0xeaf6ff, 22, 11, 1.8);
    light.position.set(x, CEIL_H - 0.3, z);
    this.scene.add(light);
    return light;
  }

  /** One wall running along `axis` at `plane`, from `a` to `b`, with door gaps at `doors` (centers). */
  private buildWalls(): void {
    // T78 — the interior is DERIVED from the room rects, not read from a hardcoded table. `INTERIOR_WALLS`
    // stays as the reference the derivation is tested against (`test-roomwalls` proves it reproduces
    // all seven walls exactly), because a derivation that cannot rebuild the map it came from cannot
    // be trusted to rebuild a map nobody has seen.
    this.buildingInterior = true;
    for (const run of deriveInteriorWalls(ROOMS)) this.addWall(run);
    this.buildingInterior = false;
    for (const run of PERIMETER_WALLS) this.addWall(run);
  }

  /**
   * T78 — tear the interior down and build it again from wherever the rects now are.
   *
   * ⚠ Teardown is the whole risk here. Every mesh, collision AABB and rapier body the interior build
   * made is filed while `buildingInterior` is set, and all three lists are emptied afterwards — a body
   * left behind is an invisible wall the player walks into, which is worse than no swap at all.
   *
   * The perimeter is NOT touched: a same-row swap cannot move the building's outline, so the outer
   * walls and the front door are already correct.
   */
  rebuildInterior(): void {
    for (const o of this.interiorObjs) {
      this.scene.remove(o);
      o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) m.geometry?.dispose(); });
    }
    this.interiorObjs = [];
    for (const b of this.interiorBodies) this.physWorld?.removeRigidBody(b);
    this.interiorBodies = [];
    for (const box of this.interiorBoxes) {
      const i = this.wallBoxes.indexOf(box);
      if (i >= 0) this.wallBoxes.splice(i, 1);
    }
    this.interiorBoxes = [];
    // Door leaves and their signs are built from `wallSpecs`; the interior ones have to go too, or the
    // old doorways keep swinging leaves hanging in mid-air where the wall used to be.
    // ⚠ EVERY leaf goes, not just the interior ones. `buildDoors()` rebuilds from ALL wall specs, so
    // leaving the perimeter's two leaves standing meant the annex doorways ended up with two leaves in
    // the same opening — measured: 6 doors before the swap, 8 after, with `door:z12:0` listed twice.
    // The leaves' open/locked state resets with them, which applyRoomLocks puts right on the next tick.
    this.doors = this.doors.filter((d) => {
      this.scene.remove(d.hinge);
      // A SHUT leaf parks a collider in `wallBoxes` so you cannot walk through it. Removing the mesh
      // and leaving that behind would be an invisible door-shaped wall in the new layout.
      if (d.inBoxes) {
        const i = this.wallBoxes.indexOf(d.box);
        if (i >= 0) this.wallBoxes.splice(i, 1);
      }
      return false;
    });
    for (let i = this.scene.children.length - 1; i >= 0; i--) {
      const c = this.scene.children[i];
      if (c.userData?.['roomSign']) this.scene.remove(c);
    }
    this.wallSpecs = this.wallSpecs.filter((w) => !w.interior);
    this.signSpecs = [];
    this.buildingInterior = true;
    for (const run of deriveInteriorWalls(ROOMS)) this.addWall(run);
    this.buildDoors();
    this.buildingInterior = false;
    // The new interior AABBs need rapier bodies too. Without these the player walks THROUGH every
    // divider in the new layout; with the old bodies still standing they also walked into walls that
    // no longer exist. `interiorBodies` above is what makes that pair disappear together.
    for (const b of this.interiorBoxes) {
      const pw = this.physWorld;
      if (!pw) continue;
      const body = pw.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation((b.x0 + b.x1) / 2, WALL_H / 2, (b.z0 + b.z1) / 2)
      );
      pw.createCollider(
        RAPIER.ColliderDesc.cuboid((b.x1 - b.x0) / 2, WALL_H / 2, (b.z1 - b.z0) / 2).setFriction(0.5),
        body
      );
      this.interiorBodies.push(body);
    }
    this.repaintFloors();
  }

  /**
   * T78 — exchange two rooms outright: rects, walls, doors, signs, floors and contents.
   *
   * ⚠ The CALLER refuses when the player could be inside either room. Moving the floor out from under
   * the player is not a hallucination, it is a fall-through bug.
   */
  /**
   * T78 — may these two exchange?
   *
   * ⚠ This used to be `canSwapRoomSlots`, which snapshot-and-restored a REPARTITION to see whether the
   * wall graph survived it — and refused four pairs the engine considered legal, which is what made two
   * presses in three do nothing (§15). With the architecture FIXED there is nothing left to survive:
   * the rects never move, so no pair can break the building. Only the exempt room and a room standing
   * in a doorway are refused.
   */
  canSwap(a: string, b: string): boolean {
    if (a === b) return false;
    // ⚠ The exempt SET, not just the main work room. The Loading Dock was moving, and it must not: it
    // holds DELIVERY_ZONE and the whole seeded stock, and those anchors do not travel yet (§16.3).
    if (roomIsExempt(a) || roomIsExempt(b)) return false;
    return ROOMS.some((r) => r.name === a) && ROOMS.some((r) => r.name === b);
  }

  /**
   * T78 — swap two rooms. **THE ARCHITECTURE DOES NOT MOVE.**
   *
   * ⚠ USER RULING, and it reverses §11–13 of the ticket outright: *"rooms should swap with FIXED door
   * positions (even if the labels change). this is causing rooms to bleed together. that is NOT the
   * requirement."*
   *
   * What was built before repartitioned the row — rects were exchanged, walls DERIVED from the new
   * rects, doors re-cut at the centre of each new overlap. That produced three doors on one wall, rooms
   * bleeding into each other, and a wall graph that drifted with every swap. Every one of those was a
   * consequence of moving the building, and none of them was asked for.
   *
   * The building is FIXED. A room is an IDENTITY — a name, a floor colour, a set of contents — that
   * occupies one of a fixed set of slots. Swapping two rooms exchanges those identities between two
   * rects that never move. Doors stay exactly where they were cut; the SIGN above a door changes, which
   * is the disorientation the feature is for.
   */
  swapRooms(a: string, b: string): boolean {
    const ra = this.rectOf(a);
    const rb = this.rectOf(b);
    if (!ra || !rb || a === b) return false;
    // ⚠ Re-tag from CURRENT positions: the build-time pass cannot see props created later — the staging
    // palettes spawn as capacity is earned, so they were absent and stayed behind.
    this.tagRoomContents();
    // ⚠ Captured BEFORE the identity swap. `roomContents` is keyed by NAME, and the swap exchanges the
    // names — so reading the lists afterwards would move each room's furniture to the OTHER room.
    const listA = this.roomContents.get(a) ?? [];
    const listB = this.roomContents.get(b) ?? [];
    if (!swapRoomIdentities(a, b)) return false;
    const ca = { x: (ra.x0 + ra.x1) / 2, z: (ra.z0 + ra.z1) / 2 };
    const cb = { x: (rb.x0 + rb.x1) / 2, z: (rb.z0 + rb.z1) / 2 };
    this.translateContents(listA, cb.x - ca.x, cb.z - ca.z);
    this.translateContents(listB, ca.x - cb.x, ca.z - cb.z);
    this.relabelSigns();
    this.repaintFloors();
    return true;
  }

  /** Move a list of scene objects by a world delta. */
  private translateContents(list: THREE.Object3D[], dx: number, dz: number): void {
    for (const o of list) o.position.set(o.position.x + dx, o.position.y, o.position.z + dz);
  }

  /**
   * T78 — re-cut the SIGN TEXT without touching a single door.
   *
   * The plates are the only part of the doorway that names a room, and they are built from `roomAt()`
   * sampled either side of the gap — so once the identities are exchanged, re-running the label pass
   * against the SAME wall specs relabels every doorway in place. Positions, leaves and hinges are
   * untouched: the doors are fixed, and that is the whole point.
   */
  private relabelSigns(): void {
    for (const o of [...this.scene.children]) {
      if (o.userData?.['roomSign']) this.scene.remove(o);
    }
    for (const w of this.wallSpecs) {
      for (const c of w.doors) {
        const id = `door:${w.axis}${w.plane}:${c}`;
        const names: [string, string] =
          w.axis === 'z'
            ? [this.roomAt(c, w.plane - 1.5), this.roomAt(c, w.plane + 1.5)]
            : [this.roomAt(w.plane - 1.5, c), this.roomAt(w.plane + 1.5, c)];
        this.buildDoorSigns(id, w.axis, w.plane, c, names);
      }
    }
  }

  private rectOf(name: string) {
    const r = ROOMS.find((x) => x.name === name);
    return r ? { x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 } : null;
  }

  /**
   * T78 — file every non-structural top-level scene object under the room it stands in.
   *
   * Called once after the map is built. ⚠ Bounding-box CENTRE, not origin: a group whose origin sits at
   * the world origin would otherwise be filed under whatever room (0,0) happens to be in.
   */
  tagRoomContents(): void {
    this.roomContents.clear();
    // ⚠ GUNS ARE NOT CONTENT. The engine owns their transform: `applyRoomSwap` maps the gun STATE and
    // `teleportGuns` moves the BODY with its velocity zeroed. Filing them here too translated every gun
    // TWICE — once by the registry and once by the engine — and the count told on it immediately: the
    // Loading Dock jumped 14 → 48 the moment re-tagging ran, which is the 34 seeded guns arriving.
    const guns = new Set<THREE.Object3D>(this.gunMeshes.values());
    for (const o of this.scene.children) {
      if (this.structural.has(o) || guns.has(o)) continue;
      let box: THREE.Box3;
      try {
        box = new THREE.Box3().setFromObject(o);
      } catch {
        continue;
      }
      if (box.isEmpty()) continue;
      // Skip anything larger than a room, or outside the building: the exterior slab belongs to no room
      // and moving it would drag the whole world sideways.
      const size = box.getSize(new THREE.Vector3());
      if (size.x > 20 || size.z > 20) continue;
      // ⚠ MAX OVERLAP, NOT CENTRE POINT. A wall-mounted pegboard's centre sits ON the boundary between
      // two rooms, and `roomAt()` returns the FIRST room whose INCLUSIVE bounds match — so every tool
      // and pegboard was filed under whichever room happened to come first in the table, which is
      // arbitrary and is why the tools stayed behind while the room they hung in moved. Filing by the
      // largest footprint overlap puts a wall fixture in the room it actually protrudes into.
      const room = this.roomByOverlap(box);
      if (!room) continue;
      const list = this.roomContents.get(room) ?? [];
      list.push(o);
      this.roomContents.set(room, list);
    }
  }

  /**
   * Which room an object's footprint covers the most of, or null if it covers none.
   *
   * ⚠ This exists because a CENTRE POINT is the wrong test for anything mounted on a wall. The rects
   * share their boundaries, `roomAt()` walks them in table order with inclusive comparisons, and a
   * pegboard bolted to the divide resolves to whichever room is listed first — arbitrary, and it is
   * exactly how tools ended up in the wrong room while the room they hung in travelled.
   */
  private roomByOverlap(box: THREE.Box3): string | null {
    let best: string | null = null;
    let bestArea = 0;
    for (const r of ROOMS) {
      const ox = Math.min(box.max.x, r.x1) - Math.max(box.min.x, r.x0);
      const oz = Math.min(box.max.z, r.z1) - Math.max(box.min.z, r.z0);
      if (ox <= 0 || oz <= 0) continue;
      const area = ox * oz;
      if (area > bestArea) { bestArea = area; best = r.name; }
    }
    return best;
  }

  /**
   * T78 — translate everything belonging to a room from where it was to where the room now is.
   *
   * A TRANSLATION, not a re-placement: each object keeps its offset within the room, so a desk against
   * the north wall is still against the north wall afterwards. That is the difference between a room
   * that relocated and a pile of furniture that was shuffled.
   *
   * ⚠ The engine's own anchors (`BENCH_POS`, `PHOTO_POS`, `LOGBOOK_POS`, `DELIVERY_ZONE`) are separate
   * world constants and do NOT move with this yet. Until they do, a bench you can SEE in the new room
   * is not the bench the game lets you USE.
   */
  moveRoomContents(name: string, oldRect: { x0: number; x1: number; z0: number; z1: number },
                      newRect: { x0: number; x1: number; z0: number; z1: number }): number {
    const list = this.roomContents.get(name) ?? [];
    const dx = (newRect.x0 + newRect.x1) / 2 - (oldRect.x0 + oldRect.x1) / 2;
    const dz = (newRect.z0 + newRect.z1) / 2 - (oldRect.z0 + oldRect.z1) / 2;
    for (const o of list) o.position.set(o.position.x + dx, o.position.y, o.position.z + dz);
    return list.length;
  }

  /**
   * Debug/test probe: where the contents of a room actually are, by name.
   *
   * ⚠ Counts do not prove a move. `debugRoomContents` said 21 objects under the Photo Room before and
   * after a swap and was equally happy whether they had travelled or stayed — the exact shape of bug
   * this feature has been reporting. This returns positions, so a test can assert the DELTA.
   */
  debugRoomContentPos(name: string): { name: string; x: number; z: number }[] {
    const out: { name: string; z: number; x: number }[] = [];
    for (const o of this.roomContents.get(name) ?? []) {
      const box = new THREE.Box3().setFromObject(o);
      if (box.isEmpty()) continue;
      const c = box.getCenter(new THREE.Vector3());
      out.push({ name: o.name || o.type, x: Math.round(c.x * 100) / 100, z: Math.round(c.z * 100) / 100 });
    }
    return out;
  }

  /** Debug/test probe: how much content is filed under each room. */
  debugRoomContents(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of this.roomContents) out[k] = v.length;
    return out;
  }

  /**
   * T78 — resize and recentre the floor of every room to wherever its rect now is.
   *
   * Scaled rather than rebuilt: the floor materials carry generated textures (carpet normal maps,
   * linoleum tiles) whose creation is expensive and cached, and rebuilding them per swap would both
   * stutter and leak. The cost is that the tile pattern stretches to the new size, which at these
   * room widths is not visible from the doorway.
   */
  private repaintFloors(): void {
    for (const [name, f] of this.roomFloors) {
      const r = ROOMS.find((rm) => rm.name === name);
      if (!r) continue;
      const w = r.x1 - r.x0, d = r.z1 - r.z0;
      f.mesh.scale.set(w / f.w, d / f.d, 1);
      f.mesh.position.set((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2);
    }
  }

  private addWall(run: WallRun): void {
    const { axis, plane, a, b, doors, openings = [], panel = true } = run;
    // Recorded as built. `doors` only — an `opening` must NOT reach buildDoors(), which would
    // hand the front door a swinging wooden leaf and two room-name signs.
    this.wallSpecs.push({ axis, plane, a, b, doors, interior: this.buildingInterior });
    const segs: [number, number][] = [];
    let cursor = a;
    for (const c of [...doors, ...openings].sort((p, q) => p - q)) {
      const d0 = c - DOOR_W / 2;
      const d1 = c + DOOR_W / 2;
      if (d0 > cursor) segs.push([cursor, d0]);
      this.wallBox(axis, plane, d0, d1, DOOR_H, WALL_H, panel); // lintel above the opening
      cursor = Math.max(cursor, d1);
    }
    if (cursor < b) segs.push([cursor, b]);
    for (const [s0, s1] of segs) this.wallBox(axis, plane, s0, s1, 0, WALL_H, panel);

    // A sealed opening is not walkable: leaving the building is an interaction (exitOutside).
    // Invisible on purpose — the glass IS the barrier, this just stops the player walking out
    // past the wall into the void.
    if (run.seal) {
      for (const c of openings) {
        // Written for the one wall that seals, whose interior is at LOWER x. A general version
        // would have to ask which side of the plane the room is on; there is exactly one case.
        this.trackInteriorBox({
          x0: plane - WALL_T / 2 - SEAL_IN,
          x1: plane + WALL_T / 2,
          z0: c - DOOR_W / 2,
          z1: c + DOOR_W / 2,
        });
      }
    }
  }

  /** T78 — file an object made while the interior build is running, so `rebuildInterior` can remove it. */
  private trackInterior(o: THREE.Object3D): void {
    if (this.buildingInterior) this.interiorObjs.push(o);
  }

  /** T78 — the same, for a collision AABB. */
  private trackInteriorBox(b: WallBox): void {
    this.wallBoxes.push(b);
    if (this.buildingInterior) this.interiorBoxes.push(b);
  }

  /**
   * One wall slab. `panel` is false only for the east perimeter, which carries the front door
   * — see addFrontWall(). Everything else is paneled, both faces, no exceptions.
   */
  private wallBox(
    axis: 'x' | 'z',
    plane: number,
    s0: number,
    s1: number,
    y0: number,
    y1: number,
    panel = true,
  ): void {
    const len = s1 - s0;
    const h = y1 - y0;
    const w = axis === 'x' ? WALL_T : len;
    const d = axis === 'x' ? len : WALL_T;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.wallMat);
    const cx = axis === 'x' ? plane : (s0 + s1) / 2;
    const cz = axis === 'x' ? (s0 + s1) / 2 : plane;
    mesh.position.set(cx, (y0 + y1) / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    // A wall is the BOX, not the contents — never filed under a room, or it would be translated away
    // from the room that defines it.
    this.structural.add(mesh);
    this.trackInterior(mesh);
    if (y0 === 0) {
      // The paneling stands off the wall face, so the collider has to move with it. A
      // crouched camera (EYE_CROUCH 0.95) sits BELOW PANEL_H and would end up inside the wood
      // otherwise — the camera is a point, so it would see straight through the slab.
      // Only along the face normal: the run direction is untouched, so a doorway stays a doorway.
      //
      // Gated on `panel` as well as on y0: an unpainted wall has no dado standing off its face,
      // so growing the collider by PANEL_T would claim 5 cm of space that is not there. Same
      // rule as the geometry — the collider follows whatever actually stands proud.
      const stand = panel ? PANEL_T : 0;
      const along = axis === 'x' ? stand : 0;
      const across = axis === 'x' ? 0 : stand;
      this.trackInteriorBox({
        x0: cx - w / 2 - along,
        x1: cx + w / 2 + along,
        z0: cz - d / 2 - across,
        z1: cz + d / 2 + across,
      });
      if (panel) this.panelRun(axis, plane, s0, s1);
    }
  }

  /**
   * T52 — the wood dado on both faces of one wall run: a field slab to PANEL_H with the cap
   * rail across its top.
   *
   * Both faces, INCLUDING the outward face of a perimeter wall. You can never stand outside
   * (the front-door gap carries an invisible collider), so the wasted slab costs geometry and
   * buys a rule with no exception in it.
   *
   * The rail is deliberately NOT collided: it sits at 1.50-1.57m, above the crouched camera
   * and below the standing one, so no eye position can ever be inside it.
   */
  private panelRun(axis: 'x' | 'z', plane: number, s0: number, s1: number): void {
    for (const side of [-1, 1]) {
      for (const [a, b] of this.panelRanges(axis, plane, s0, s1, side)) {
        // U is scaled so a plank is PANEL_PLANK_M wide whatever the run length.
        const u = (b - a) / (PANEL_PLANK_M * PLANKS_PER_TILE);
        // Offsetting `plane` moves along the wall normal for BOTH axes: for axis 'x' the
        // thickness runs along X and plane is the x coordinate, for axis 'z' it is the z one.
        this.slab(axis, plane + side * (WALL_T / 2 + PANEL_T / 2), a, b, PANEL_T, 0, PANEL_H, this.panelMat, u);
        this.slab(axis, plane + side * (WALL_T / 2 + RAIL_T / 2), a, b, RAIL_T, PANEL_H, PANEL_H + RAIL_H, this.railMat, 1);
      }
    }
  }

  /**
   * The stretches of ONE wall face that get paneling, after subtracting any stretch that looks
   * into a bare room (PANEL_BARE_ROOMS).
   *
   * Both rules are per-face, not per-wall, because a wall slab is shared by two rooms: the dock
   * keeps its paneling on the far side of the very slab that the storage room denies. They are
   * also per-RANGE, because one slab can cross several rooms — the north perimeter run spans
   * storage, the photo room and the office, and only its western end looks into storage.
   *
   * Probing a point a hair off the face is what decides "which room's air is on this side".
   */
  private panelRanges(axis: 'x' | 'z', plane: number, s0: number, s1: number, side: number): [number, number][] {
    const probe = plane + side * (WALL_T / 2 + 0.25);
    let ranges: [number, number][] = [[s0, s1]];
    for (const name of PANEL_BARE_ROOMS) {
      const r = ROOMS.find((rm) => rm.name === name);
      if (!r) continue;
      // The room has to be on THIS side of the wall, or its air is not what this face looks at.
      const across = axis === 'x' ? probe > r.x0 && probe < r.x1 : probe > r.z0 && probe < r.z1;
      if (!across) continue;
      const lo = Math.max(s0, axis === 'x' ? r.z0 : r.x0);
      const hi = Math.min(s1, axis === 'x' ? r.z1 : r.x1);
      if (hi - lo <= 1e-6) continue;
      ranges = ranges.flatMap(([a, b]): [number, number][] => {
        if (b <= lo || a >= hi) return [[a, b]];
        const out: [number, number][] = [];
        if (a < lo) out.push([a, lo]); // keep the part left of the bare stretch
        if (b > hi) out.push([hi, b]); // and the part right of it
        return out;
      });
    }
    return ranges;
  }

  /** A plain box sitting on a wall plane, centred along s0..s1. */
  private slab(
    axis: 'x' | 'z',
    plane: number,
    s0: number,
    s1: number,
    thick: number,
    y0: number,
    y1: number,
    mat: THREE.Material,
    uScale: number,
  ): void {
    const len = s1 - s0;
    const g = new THREE.BoxGeometry(axis === 'x' ? thick : len, y1 - y0, axis === 'x' ? len : thick);
    if (uScale !== 1) scaleU(g, uScale);
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(
      axis === 'x' ? plane : (s0 + s1) / 2,
      (y0 + y1) / 2,
      axis === 'x' ? (s0 + s1) / 2 : plane,
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    // A wall is the BOX, not the contents — never filed under a room, or it would be translated away
    // from the room that defines it.
    this.structural.add(mesh);
    this.trackInterior(mesh);
  }

  /** the office cot (T07) — real glb prop; stub sleep interaction lives engine-side.
   *  The boot's loading screen preloads this into the GLB cache, so prefer the
   *  cached scene; fall back to loading it ourselves on a cache miss. */
  private loadCot(): void {
    const url = 'models/office/cot_placeholder.glb';
    const cached = takeGlb(url);
    if (cached) {
      this.placeCot(cached);
      return;
    }
    new GLTFLoader().load(
      url,
      (gltf) => this.placeCot(gltf.scene),
      undefined,
      () => console.warn('cot glb failed to load'),
    );
  }

  private placeCot(cot: THREE.Group): void {
    cot.position.set(COT_POS[0], 0, COT_POS[1]);
    cot.rotation.y = Math.PI / 2; // length along z, against the west wall
    cot.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    this.scene.add(cot);
  }

  // addFrontWall() lived here. T54 phase 2 folded it into PERIMETER_WALLS: the east wall is
  // three ordinary runs, the middle one carrying `openings: [DOOR_POS[1]]`, `panel: false` and
  // `seal: true`. It needed no builder of its own once addWall() could cut a gap WITHOUT
  // registering a leaf — which is all addFrontWall() was doing by hand.

  /**
   * The "Outside Place" front door (T06 wires the mechanics): a glazed commercial PUSH door
   * on the east wall, facing back into the work room.
   *
   * Everything is a box — the standing rule for this pass. The read comes from four things
   * a solid slab cannot give you: a visible frame around a transparent pane, a stainless
   * kick plate, a manifestation band across the glass at eye height, and a vertical push bar
   * standing off the leaf. The last one is what says "push", and it is the only piece of
   * hardware a glass door actually needs.
   */
  /**
   * A roll-up delivery door on the dock's west wall — NON-FUNCTIONAL dressing.
   *
   * It exists to answer "where do the shipments come in?", which the map never said. Trucks
   * back into the west face: the front of the building is east (the front door, the Outside
   * Place), and the dock is the western room, so its back wall is the only exterior face a
   * delivery route could use. DELIVERY_ZONE (-15..-7 x 0..10) already spawns crates inside
   * the dock, roughly in front of this door.
   *
   * Deliberately NOT a doorway: no gap is cut in the wall, no collider changes, and nothing
   * is interactive. It is a sign, not a door — an opening here would be a second way in and
   * would need an invisible collider like the front door's.
   *
   * Boxes only, like everything else in this room. The read comes from the horizontal slats
   * and their shadows, not from any curved surface.
   */
  private buildOverheadDoor(): void {
    // Centre of the dock's z span (-2..12), which is also the centre of DELIVERY_ZONE.
    const cz = 5;
    const W = 3.4; // opening width along z
    const H = 2.7; // opening height
    const z0 = cz - W / 2;
    const z1 = cz + W / 2;
    // The west slab is axis 'x' at plane -17, WALL_T 0.2, so it spans x -17.1..-16.9 and its
    // INNER face is x = -16.9. Everything below is placed off that face, not off the plane.
    const face = -17 + WALL_T / 2; // -16.9

    // Metalness capped at 0.35, same reason as the front door: with no environment map a
    // metal has nothing to reflect and renders nearly black.
    const steel = new THREE.MeshStandardMaterial({ color: 0x8b9299, roughness: 0.45, metalness: 0.3 });
    const slat = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.5, metalness: 0.28 });
    const jamb = new THREE.MeshStandardMaterial({ color: 0x555c66, roughness: 0.55, metalness: 0.3 });

    const g = new THREE.Group();
    g.name = 'overhead-door';

    const box = (
      mat: THREE.Material,
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
      return m;
    };

    // Slats: 7 across the opening, each standing a hair proud so the gaps cast real shadows.
    // 7 * 0.36 + 6 * 0.02 = 2.64, sitting under the 2.7 header with 0.06 to spare.
    const nSlat = 7;
    const sh = 0.36;
    const gap = 0.02;
    const top = H - 0.06;
    const bottom = top - (nSlat * sh + (nSlat - 1) * gap);
    for (let i = 0; i < nSlat; i++) {
      const y = bottom + sh / 2 + i * (sh + gap);
      box(slat, 0.07, sh, W, face + 0.035, y, cz);
    }

    // Jambs and header, proud of the slats so the opening reads as framed rather than painted.
    box(jamb, 0.14, H + 0.2, 0.2, face + 0.05, (H + 0.2) / 2, z0 - 0.1);
    box(jamb, 0.14, H + 0.2, 0.2, face + 0.05, (H + 0.2) / 2, z1 + 0.1);
    box(jamb, 0.14, 0.2, W + 0.4, face + 0.05, H + 0.1, cz);

    // A weather seal at the sill — the one horizontal line that says "this closes down".
    box(jamb, 0.1, 0.08, W, face + 0.04, 0.04, cz);

    this.scene.add(g);
  }

  private buildFrontDoorFrame(): void {
    const z = DOOR_POS[1];
    const gap0 = z - DOOR_W / 2;
    const gap1 = z + DOOR_W / 2;

    // METALNESS IS CAPPED AT 0.35 ACROSS THIS DOOR. The scene has no environment map, and a
    // metal with nothing to reflect renders nearly black — the first pass used 0.85 on the
    // push bar and it came out as a dark grey stick, i.e. the opposite of stainless. Low
    // metalness plus a light base colour is the honest fake for brushed steel here.
    const alu = new THREE.MeshStandardMaterial({ color: 0x4a525e, roughness: 0.42, metalness: 0.35 });
    const jamb = new THREE.MeshStandardMaterial({ color: 0x454b56, roughness: 0.55, metalness: 0.3 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc8ced6, roughness: 0.34, metalness: 0.35 });
    // Low opacity, not transmission: MeshPhysicalMaterial's transmission needs its own
    // render target per frame, and this sits at the head of an SSAO composer chain that
    // does not need the cost. A faint blue-grey tint plus low roughness is most of the read.
    const glass = new THREE.MeshStandardMaterial({
      // 0.55, and a tint that is deliberately NOT neutral. The brief is "not super clear
      // what is outside": you should read that there is green out there and no more than
      // that. A pale tint at this opacity still handed back the tree silhouettes whole.
      color: 0x8e9b9f, roughness: 0.09, metalness: 0.0,
      transparent: true, opacity: 0.55,
    });
    // Frosted safety manifestation — the band real glazed doors carry so people do not walk
    // into them. It is also the single cheapest cue that the pane is glass and not a mirror.
    const frost = new THREE.MeshStandardMaterial({
      color: 0xd3dade, roughness: 0.85, metalness: 0.0,
      transparent: true, opacity: 0.38,
    });

    const add = (geo: THREE.BoxGeometry, mat: THREE.Material, x: number, y: number, zz: number): void => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, zz);
      m.castShadow = true;
      this.scene.add(m);
    };

    // Jamb: posts and head, standing proud of the wall on the room side.
    const post = new THREE.BoxGeometry(0.3, DOOR_H + 0.15, 0.15);
    for (const pz of [gap0, gap1]) add(post, jamb, 16.85, (DOOR_H + 0.15) / 2, pz);
    add(new THREE.BoxGeometry(0.3, 0.2, DOOR_W + 0.3), jamb, 16.85, DOOR_H + 0.25, z);

    // ⚠ LEAF. Sits just inside the jamb so the frame reads as the frame and the leaf as the
    // thing that moves — and since T76 it is the thing that DOES move. It used to be added flat to
    // the scene piece by piece (`even though nothing about it moves`, the old comment said), which
    // left no object to swing. It is a GROUP now, hinged on the north post, and every piece below
    // is positioned in LOCAL space relative to that hinge.
    //
    // ⚠ THE HINGE IS AT gap0, the NORTH post, and the swing is POSITIVE about y. A rotation of θ
    // about y sends the leaf's free edge (local +z) to (sin θ, cos θ), so θ > 0 swings it EAST —
    // outward, into the Outside Place. Getting that sign backwards would swing the door into the
    // player's face, which is the one direction a door out of a building must not open.
    const lx = 16.84;
    const leaf = new THREE.Group();
    leaf.position.set(lx, 0, gap0);
    this.frontLeaf = leaf;
    this.scene.add(leaf);
    // Local z runs from the hinge; the leaf's own far edge is at DOOR_W - 0.075.
    const inner = DOOR_W - 0.15; // clear glass width between the stiles
    const mid = (DOOR_W - 0.075) / 2; // leaf centre, local to the hinge
    // Local x is measured from the leaf's own plane; the old world x minus `lx`.
    const at = (geo: THREE.BoxGeometry, mat: THREE.Material, x: number, y: number, lz: number): void => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x - lx, y, lz);
      m.castShadow = true;
      leaf.add(m);
    };
    const stile = new THREE.BoxGeometry(0.055, DOOR_H, 0.075);
    at(stile, alu, lx, DOOR_H / 2, 0.0375);
    at(stile, alu, lx, DOOR_H / 2, DOOR_W - 0.1125);
    at(new THREE.BoxGeometry(0.055, 0.09, inner), alu, lx, DOOR_H - 0.045, mid); // head rail
    at(new THREE.BoxGeometry(0.055, 0.09, inner), alu, lx, 0.045, mid); // bottom rail

    at(new THREE.BoxGeometry(0.016, DOOR_H - 0.18, inner), glass, lx, DOOR_H / 2, mid);
    at(new THREE.BoxGeometry(0.019, 0.5, inner), frost, lx, 1.25, mid); // manifestation band

    // Kick plate: stainless, proud of both faces. Hides shoe scuffs and gives the bottom of
    // the door a weight the glass alone does not have.
    at(new THREE.BoxGeometry(0.032, 0.42, inner), steel, 16.855, 0.21, mid);

    // Push bar — vertical, standing off the leaf on two standoffs.
    const barZ = DOOR_W - 0.30;
    at(new THREE.BoxGeometry(0.045, 1.15, 0.055), steel, 16.765, 1.40, barZ);
    for (const sy of [0.95, 1.85]) {
      at(new THREE.BoxGeometry(0.05, 0.05, 0.05), steel, 16.81, sy, barZ);
    }
  }

  /**
   * T76 — swing the front door's glazed leaf, in radians about its north-post hinge.
   *
   * Positive opens OUTWARD (see `buildFrontDoorFrame`). `FRONT_DOOR_SWING_MAX` is ~110°, past
   * square-on, because a door you walk through has to be clear of your shoulder line and not
   * merely ajar.
   */
  setFrontLeaf(t: number): void {
    if (this.frontLeaf) this.frontLeaf.rotation.y = THREE.MathUtils.clamp(t, 0, 1) * FRONT_DOOR_SWING_MAX;
  }

  /** How far the front leaf is open right now, 0 shut to 1 wide. */
  frontLeafT(): number {
    return this.frontLeaf ? this.frontLeaf.rotation.y / FRONT_DOOR_SWING_MAX : 0;
  }

  /**
   * What you see THROUGH the front door's glass.
   *
   * Unlit (MeshBasicMaterial) on purpose. Every light in this building is a fluorescent that
   * stops at the wall, so lighting the exterior from the interior would put indoor light on
   * the pavement and the whole thing would read as a painted flat. There is a sun in the
   * scene for the ceiling's shadow, but driving the exterior off it would couple the exit to
   * a light that exists to keep daylight OUT.
   *
   * It is also why the wall had to be opened: glass in front of sheetrock reads as a panel ON
   * a wall, which is a different object from a door OUT of one.
   */
  private buildExterior(): void {
    // Every exterior material is fog-exempt. The door escalation (applyDoorEscalation)
    // repaints scene.fog AND the clear colour toward a sickly red once the player is
    // within 5.5 m of this door, and fog applies to MeshBasicMaterial too -- so without
    // this the greenscape gets tinted red at exactly the moment the player is standing
    // at the door looking out of it. The escalation is an interior mood effect; it must
    // not reach outside.
    const flat = (w: number, h: number, color: number): THREE.Mesh =>
      new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, fog: false }));

    // Sky is a SPHERE, not a plane — and this is the whole fix for the red seen through
    // the door at oblique angles.
    //
    // A flat backdrop cannot cover a slanted sight line. Its projected area shrinks to
    // nothing as the view goes grazing, so standing 1.4 m from the door and looking mostly
    // north (heading 014°) sends the ray out past the plane's edge and onto the clear
    // colour — which applyDoorEscalation has just painted #421417. Enlarging the plane
    // (46x20 -> 140x44) did not help; it only moved the edge further out. Verified: at
    // that pose, forcing the clear colour to magenta lights up 457 sampled pixels.
    //
    // A closed surface covers every direction instead of a cone of them. Radius and centre
    // are bounded by the camera's 100 m far plane and by the need to ENCLOSE the room:
    // the far inner surface must stay inside the far plane from the worst corner, and a
    // camera outside the sphere would be looking at its (BackSide-invisible) exterior.
    // Worst corner (-17, -12) is 40.4 m from the centre, so 40.4 + 55 = 95.4 < 100.
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(55, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x93bcd8, fog: false, side: THREE.BackSide })
    );
    sky.position.set(20, 0, 4);
    this.scene.add(sky);

    // Greenscape. The first version put two grey blocks on the horizon for depth; they read
    // as a city and worked against the joke — the Outside Place should look like somewhere
    // you would want to be, not somewhere you are escaping TO. Boxes only, per the standing
    // rule: a tree here is a trunk plus two offset canopy boxes, which is all the silhouette
    // a 1.8 x 2.6 m doorway ever shows of it.
    const foliage = (w: number, h: number, d: number, color: number, x: number, y: number, z: number): void => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({ color, fog: false })
      );
      m.position.set(x, y, z);
      this.scene.add(m);
    };

    // Grass, right out to the sky plane so the horizon is green meeting blue with no seam.
    const lawn = flat(27, 140, 0x5d8a43);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.set(30.5, 0.001, 4);
    this.scene.add(lawn);

    // A low hedge just outside, so the nearest thing past the glass has height.
    foliage(1.1, 0.75, 9.0, 0x47702f, 18.9, 0.375, 4);

    // Trees. Two silhouettes, both boxes-only (cones are banned): a broadleaf whose
    // crown is three overlapping canopy boxes, so the mass reads as irregular rather
    // than as one block, and a pine whose crown is four boxes stepping narrower as they
    // rise -- the honest box answer to a conifer.
    //
    // Each is built ONCE and cloned. Mesh.clone() shares geometry and material, so the
    // whole grove costs a few dozen transforms and no extra GPU buffers.
    const bark = new THREE.MeshBasicMaterial({ color: 0x3a2c22, fog: false });
    const leaf = [0x4f7d38, 0x5f9040, 0x47702f].map(
      (c) => new THREE.MeshBasicMaterial({ color: c, fog: false })
    );
    const pineMat = [0x35612c, 0x407634].map(
      (c) => new THREE.MeshBasicMaterial({ color: c, fog: false })
    );
    const blk = (
      w: number, h: number, d: number, mat: THREE.Material, y: number, x = 0, z = 0
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      return m;
    };

    const broadleaf = (): THREE.Group => {
      const g = new THREE.Group();
      // The crown has to come DOWN over the trunk. With it starting at 2.5 m there was
      // 1.75 m of bare trunk, and two bare verticals flanking the doorway read as RED
      // COLUMNS rather than as trees.
      g.add(blk(0.34, 2.4, 0.34, bark, 1.2));
      g.add(blk(1.95, 1.6, 1.95, leaf[0], 2.1));
      g.add(blk(1.3, 1.15, 1.3, leaf[1], 3.0, 0.46, -0.3));
      g.add(blk(1.0, 0.9, 1.0, leaf[2], 2.75, -0.42, 0.44));
      return g;
    };

    const conifer = (): THREE.Group => {
      const g = new THREE.Group();
      g.add(blk(0.26, 1.6, 0.26, bark, 0.8));
      // Consecutive steps overlap by about 38% of their height, so the silhouette steps
      // instead of reading as four separate floating slabs.
      const steps: readonly (readonly [number, number])[] = [
        [2.1, 1.0], [1.7, 0.95], [1.25, 0.9], [0.75, 0.85]
      ];
      let y = 1.45;
      for (let i = 0; i < steps.length; i++) {
        const [w, h] = steps[i];
        g.add(blk(w, h, w, pineMat[i % 2], y + h / 2));
        y += h * 0.62;
      }
      return g;
    };

    const leafProto = broadleaf();
    const pineProto = conifer();
    const plant = (proto: THREE.Group, x: number, z: number, s: number, rot: number): void => {
      const c = proto.clone();
      c.position.set(x, 0, z);
      c.scale.setScalar(s);
      c.rotation.y = rot;
      this.scene.add(c);
    };

    // The near band stays sparse on purpose. From an eye ~2.3 m behind the leaf a 1.8 m
    // opening frames only ~5 m of exterior at 4 m out, so more than a handful of trees
    // here fills the glass with green blocks and loses the sky. These three frame the
    // view instead of blocking it.
    plant(leafProto, 21.2, 2.2, 1.0, 0.3);
    plant(pineProto, 22.4, 6.9, 1.05, 0.8);
    plant(leafProto, 24.8, 5.2, 1.25, 1.9);

    // Off to the sides and into the background. From most positions these sit outside
    // the doorway's framed cone, so they work as depth and parallax rather than as
    // subjects -- which is the point. A greenscape that is three trees in a row looks
    // like a set the moment the player moves.
    const spread: readonly (readonly [number, number, number, number, number])[] = [
      [19.6, -1.6, 0.9, 0.2, 1], [20.4, 9.8, 1.1, 1.1, 0], [19.9, 13.2, 1.0, 2.0, 1],
      [21.6, -5.2, 1.2, 0.6, 0], [23.2, 12.4, 0.95, 1.7, 1], [18.8, 16.5, 1.15, 0.9, 0],
      [25.5, -9.0, 1.1, 2.4, 1], [27.0, 8.5, 1.25, 0.4, 0], [26.4, 17.5, 1.0, 1.4, 1],
      [29.5, -3.5, 1.3, 2.8, 0], [31.0, 12.0, 1.15, 0.7, 1], [33.0, 3.0, 1.4, 1.6, 0],
      [35.5, -11.0, 1.2, 2.2, 1], [36.0, 16.0, 1.3, 0.5, 0], [38.5, 6.0, 1.5, 1.2, 1],
      [24.0, -14.0, 1.2, 0.9, 0], [30.5, -16.5, 1.35, 1.8, 1], [34.0, -19.0, 1.25, 2.6, 0]
    ];
    for (const [x, z, s, rot, kind] of spread) {
      plant(kind === 1 ? pineProto : leafProto, x, z, s, rot);
    }

    // Rolling hills. The honest box answer to "rolling" is a run of boxes with different
    // widths and different tops, which reads as an uneven skyline instead of a wall. Two
    // things do the work: the tops must NOT line up (equal tops read as a fence), and the
    // further rows go lighter and bluer, so distance reads as haze rather than as more green.
    const hillRow = (x: number, color: number, runs: readonly (readonly [number, number, number])[]): void => {
      for (const [zc, zw, h] of runs) foliage(1.6, h, zw, color, x, h / 2, zc);
    };
    hillRow(26.0, 0x3e6a2f, [[-6, 8, 1.2], [1, 6, 2.4], [6, 5, 1.5], [11, 7, 2.9], [17, 8, 1.4]]);
    const haze1 = flat(30, 9, 0xa9c3c6);
    haze1.rotation.y = -Math.PI / 2;
    haze1.position.set(27.0, 2.6, 4);
    (haze1.material as THREE.MeshBasicMaterial).transparent = true;
    (haze1.material as THREE.MeshBasicMaterial).opacity = 0.45;
    this.scene.add(haze1);
    hillRow(28.0, 0x4c7c39, [[-5, 9, 2.1], [3, 8, 3.3], [10, 9, 2.6], [17, 9, 3.8]]);
    const haze2 = flat(30, 9, 0xb6cbcd);
    haze2.rotation.y = -Math.PI / 2;
    haze2.position.set(29.0, 2.6, 4);
    (haze2.material as THREE.MeshBasicMaterial).transparent = true;
    (haze2.material as THREE.MeshBasicMaterial).opacity = 0.5;
    this.scene.add(haze2);
    hillRow(30.0, 0x5d8b4e, [[-4, 10, 3.0], [5, 10, 4.5], [14, 10, 3.5]]);

    // Shrubs low and near, so there is something to parallax against when the player walks
    // along the wall. Without these the view is three flat planes.
    for (const [bx, bz, bs] of [[18.2, 2.3, 0.55], [18.4, 6.2, 0.7], [19.9, 4.6, 0.5], [22.9, 3.2, 0.85]] as const) {
      foliage(bs, bs * 0.7, bs, 0x456d2d, bx, bs * 0.35, bz);
    }
  }

  /** Cleaning bench (work room) + photo station (photo room) — T03 pipeline anchors. */
  private buildStations(): void {
    // cleaning bench
    const [bx, bz] = BENCH_POS;
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.5, metalness: 0.5 });
    const btop = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.8), benchMat);
    btop.position.set(bx, 0.9, bz);
    btop.castShadow = true;
    btop.receiveShadow = true;
    this.scene.add(btop);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 0.6),
      new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.8 }));
    base.position.set(bx, 0.45, bz);
    this.scene.add(base);

    // photo station: shelf + backdrop (T56 — both used to float)
    const [px, pz] = PHOTO_POS;
    // The backdrop is anchored to the PHOTO ROOM's north bound, read off ROOMS rather than
    // typed: the perimeter wall is centred ON that bound.
    //
    // It clears the WAINSCOT, not the bare wall. Flush against the wall's inner face (z0 +
    // WALL_T/2 = -11.9) it sat inside the wood dado — which spans -11.9..-11.85 — and inside
    // the cap rail (-11.9..-11.8), two coplanar surfaces in one band. So it mounts on the
    // rail's ROOM face instead: plane + WALL_T/2 + RAIL_T = -11.8.
    //
    // It cannot instead be raised above the rail the way the pegboards were: a 1.6 m panel
    // starting at 1.65 would top out at 3.25 under a 3.0 ceiling, and shrinking it to fit
    // would put it above the height a gun is actually held at for the photo.
    const photo = ROOMS.find((r) => r.name === 'Photo Room');
    const faceZ = (photo?.z0 ?? -12) + WALL_T / 2 + RAIL_T; // -11.8, the cap rail's room face
    const BACKDROP_T = 0.06;

    const ptop = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.9),
      new THREE.MeshStandardMaterial({ color: 0x6b5335, roughness: 0.8 }));
    ptop.position.set(px, 0.8, pz);
    ptop.castShadow = true;
    this.scene.add(ptop);

    // Four legs to the floor. The top alone was a shelf hanging at y 0.76 with nothing under
    // it — the float the playtest caught.
    const legMat = new THREE.MeshStandardMaterial({ color: 0x4a3a24, roughness: 0.85 });
    const legH = 0.76; // up to the underside of the top
    for (const dx of [-0.6, 0.6]) {
      for (const dz of [-0.36, 0.36]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, legH, 0.07), legMat);
        leg.position.set(px + dx, legH / 2, pz + dz);
        leg.castShadow = true;
        this.scene.add(leg);
      }
    }

    // Beside the bench, holding this tier's supplies. See `buildSupplyShelf` and `SHELF_X`.
    this.buildSupplyShelf();

    const backdrop = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, BACKDROP_T),
      new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.95 }));
    // Back face on the cap rail's room face. It was at pz - 0.45 = -11.25, i.e. 0.62 m off
    // the wall with its bottom edge at y 0.8 — floating in two directions at once; moving it
    // flush with the bare wall then put it back inside the dado.
    backdrop.position.set(px, 1.6, faceZ + BACKDROP_T / 2);
    backdrop.name = 'backdrop';
    this.scene.add(backdrop);
  }

  /**
   * T55 — tool pegboards on the cleaning / mod room's back wall.
   *
   * "Back wall" is the SOUTH wall (z = 19): the room's door is at x = 0 on z = 12, so you walk
   * in heading south, and the bench (BENCH_POS [0, 18]) is against this wall. A tool board
   * belongs behind the bench.
   *
   * A box cannot cut a hole, so each hole is a dark box standing just proud of the board face —
   * the same trick as the two-slot floor plug in T53. Every hole in the room is merged into ONE
   * mesh: at 0.16 m spacing three boards are ~135 holes, and 135 draw calls for a wall texture
   * is not a trade.
   */
  private buildPegboards(): void {
    const room = ROOMS.find((r) => r.name === 'Cleaning / Mod');
    if (!room) return;
    // Same derivation as the photo backdrop: the wall is centred on the room bound, so its
    // inner face is z1 - WALL_T/2. The boards hang off that, not off a typed z.
    const faceZ = room.z1 - WALL_T / 2; // 18.9
    const BOARD_T = 0.05;
    const BOARD_W = 1.6;
    const BOARD_H = 1.0;
    // Height is DERIVED off the dado, not typed. The boards occupy the same z band as the wood
    // panel and the cap rail (both stand WALL_T/2..+PANEL_T off the wall face), so any board
    // reaching below PANEL_H + RAIL_H interpenetrates it — and two surfaces in the same band
    // are coplanar, which z-fights. Deriving it means a change to the paneling moves the
    // boards with it instead of quietly reintroducing the overlap.
    const boardY = PANEL_H + RAIL_H + 0.08 + BOARD_H / 2; // bottom clears the cap rail
    const PEG = 0.16; // uniform grid pitch, both axes
    const HOLE = 0.05;

    const boardMat = new THREE.MeshStandardMaterial({ color: 0x6b4f2f, roughness: 0.85 });
    const holeMat = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 1 });

    // Three boards spread across the wall, clear of the room divider at x = 5 and the door.
    const centres = [-2.4, 0, 2.4];
    const holes: THREE.BufferGeometry[] = [];
    // Board-independent, so hoisted out of the loop: `hangPegTools` needs the same counts to
    // place tools on the grid, and leaving them loop-scoped made that a compile error rather
    // than a silent wrong answer.
    const nx = Math.floor((BOARD_W - HOLE) / PEG) + 1;
    const ny = Math.floor((BOARD_H - HOLE) / PEG) + 1;

    for (const cx of centres) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W, BOARD_H, BOARD_T), boardMat);
      board.position.set(cx, boardY, faceZ - BOARD_T / 2);
      board.castShadow = true;
      board.receiveShadow = true;
      this.scene.add(board);

      // Grid centred on the board (nx/ny derived above). Counts come from the floor of the
      // span, so the pattern is genuinely uniform rather than fitted to however many
      // happened to look right.
      const x0 = cx - ((nx - 1) * PEG) / 2;
      const y0 = boardY - ((ny - 1) * PEG) / 2;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          const h = new THREE.BoxGeometry(HOLE, HOLE, 0.012);
          // Just proud of the board's front face: coplanar would z-fight, and sunk inside the
          // brown box would be invisible. 6 mm out reads as a hole at warehouse distance.
          h.translate(x0 + i * PEG, y0 + j * PEG, faceZ - BOARD_T - 0.006);
          holes.push(h);
        }
      }
    }

    if (holes.length) {
      const merged = mergeGeometries(holes, false);
      holes.forEach((h) => h.dispose());
      const mesh = new THREE.Mesh(merged, holeMat);
      mesh.name = 'pegboard-holes';
      this.scene.add(mesh);
    }

    // Hang tools ON the grid the holes were just laid out on. The boards were 180 empty holes,
    // which reads as "storage planned" rather than "somebody works here" (T69).
    //
    // The hang points come from x0/y0/PEG above rather than being typed, so changing the board
    // size or the pitch moves the tools with it instead of leaving them floating between holes.
    this.hangPegTools(centres, boardY, PEG, nx, ny, BOARD_H, faceZ - BOARD_T);
  }

  /**
   * T69 — hang tools off the pegboard grid.
   *
   * Which hole gets which tool comes from a HASH of the slot, never `Math.random()`: a random
   * arrangement is a different wall every reload, and a screenshot taken to report a bug then
   * cannot be reproduced. The rule the litter instancer follows.
   *
   * Tools hang BELOW their hook, so the placement y is the hole minus the tool's own height,
   * read off the loaded geometry. Typing a per-tool drop would strand every one of them the
   * first time a prop is rescaled.
   */
  private hangPegTools(
    centres: number[], boardY: number, peg: number,
    nx: number, ny: number, boardH: number, faceZ: number,
  ): void {
    // One rule per board — it is the tallest and reads at warehouse distance — plus two hashed
    // seasoning tools. Kept sparse on purpose: a board full of tools stops reading as holes.
    const kinds = [
      { url: 'models/props/pegrule.glb', cols: [2, 7] },
      { url: 'models/props/pegwrench.glb', cols: [4] },
      { url: 'models/props/pegbrush.glb', cols: [9] },
    ];
    const grab = (url: string, set: (g: THREE.Group) => void): void => {
      const cached = takeGlb(url);
      if (cached) { set(cached); return; }
      new GLTFLoader().load(url, g => set(g.scene), undefined,
        () => console.warn(`glb failed to load: ${url} — pegboards stay bare`));
    };

    for (const kind of kinds) {
      grab(kind.url, g => {
        const box = new THREE.Box3().setFromObject(g);
        const drop = box.max.y - box.min.y; // height, from the geometry not a typed number
        const z = faceZ - 0.03;             // just proud of the board face, like the holes
        for (let b = 0; b < centres.length; b++) {
          for (const col of kind.cols) {
            if (col >= nx) continue;
            // A tool HANGS below its hook, so the lowest row it can use is set by its own
            // length: a rule longer than the board has no valid row at all and is skipped
            // rather than hung off the bottom edge. `boardY` is the board's centre and the
            // grid is centred on it, so the board's foot is (ny-1)/2 pitches below centre.
            const footPitch = (ny - 1) / 2;
            const rowLo = Math.ceil((drop / peg) + footPitch - boardH / 2 / peg + 0.04 / peg);
            const rowHi = ny - 1;
            if (rowLo > rowHi) {
              console.warn(`peg tool too long for the board: ${kind.url} drop=${drop.toFixed(2)}m`);
              continue;
            }
            // Row is hashed per (board, column) so the three boards are not a wallpaper repeat.
            const h = (b * 31 + col * 17) % 100;
            const row = rowLo + (h % (rowHi - rowLo + 1));
            const inst = g.clone(true);
            // Same centred-on-the-board derivation the holes use, per board — x0/y0 inside
            // buildPegboards are loop-scoped to one board, so they cannot be passed in.
            const bx0 = centres[b] - ((nx - 1) * peg) / 2;
            const by0 = boardY - ((ny - 1) * peg) / 2;
            inst.position.set(bx0 + col * peg, by0 + row * peg - drop, z);
            inst.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
            this.scene.add(inst);
          }
        }
      });
    }
  }

  // ---- Outside Place escalation (T06) — 3 cheap tiers by proximity ----

  private ensureAudio(): void {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
      return;
    }
    // Prefer the app's single shared context (SharedAudio); fall back to our
    // own when no provider is set.
    const shared = this.audioContextProvider?.ensure() ?? null;
    if (shared) {
      this.audioCtx = shared;
    } else {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.audioCtx = new Ctx();
      this.ownsAudioCtx = true;
    }
    // Master gain for the debug-panel volume slider (AudioVolume fans out).
    this.master = this.audioCtx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.audioCtx.destination);
    // subscribe() fires immediately with the current slider value, so a late
    // joiner (warehouse mounts after the title screen) starts in sync.
    this.volUnsub =
      this.audioVolume?.subscribe((v) => {
        if (this.master) this.master.gain.value = v;
      }) ?? null;
    // low detuned drone, silent until tier 2
    this.droneGain = this.audioCtx.createGain();
    this.droneGain.gain.value = 0;
    this.droneGain.connect(this.master);
    for (const freq of [55, 57.5]) {
      const osc = this.audioCtx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      osc.connect(this.droneGain);
      osc.start();
      this.droneOscs.push(osc);
    }
    this.startAmbience();
    // The debug panel and probes are the only things that move the music today, so the
    // instance is reachable here rather than buried in a closure.
    ;(globalThis as unknown as { __warehouseMusic?: WarehouseRenderer }).__warehouseMusic = this;
  }

  // ---- T58/T60: the warehouse bed + door hits ----
  // The bed moved to render/ambience.ts (the desk plays it too). Below is the wiring and the
  // door hits, which stay here: they are the warehouse's own sounds.

  private startAmbience(): void {
    this.amb = new Ambience({
      context: () => this.audioCtx,
      out: () => this.master,
    });
    // Carry over whatever the debug panel had set before the graph existed — audio initialises
    // on first entry, so the panel's slider is usually already somewhere other than 0.
    this.amb.setEnergy(this.musicEnergy);
    this.amb.setCorruption(this.musicCorrupt);
    this.amb.setFade(this.musicFade);
    this.amb.start();
  }

  private stopAmbience(): void {
    this.amb?.stop();
    this.amb = null;
  }

  /**
   * T58 — raise or lower the bed's energy. 0 is the baseline pad; the lead comes in over
   * 0.2..0.6 and the drums over 0.55..0.95, so a ramp passes through stages instead of
   * swapping straight to full. At the warehouse the debug panel moves it.
   */
  setMusicEnergy(level: number): void {
    this.musicEnergy = Math.min(1, Math.max(0, level));
    this.amb?.setEnergy(this.musicEnergy);
  }

  /**
   * Delirium corruption, 0 clean to 1 unhinged — off key, off tempo, unstable. The same
   * vocabulary the title tune uses (see title-music.ts). Scaled by corruption, so 0 is
   * provably the clean bed and not merely a quieter one. Nothing drives it yet: the delirium
   * bar will own this.
   */
  setMusicCorruption(level: number): void {
    this.musicCorrupt = Math.min(1, Math.max(0, level));
    this.amb?.setCorruption(this.musicCorrupt);
  }


  /** One second of white noise, built on first use and reused by every door hit. */
  private ensureNoise(): AudioBuffer | null {
    const ctx = this.audioCtx;
    if (!ctx) return null;
    if (this.noiseBuf) return this.noiseBuf;
    const n = Math.floor(ctx.sampleRate);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    return buf;
  }

  /**
   * T58a — a hinge creak going up for OPEN, a dull low thud for CLOSE.
   *
   * The direction is carried by the filter sweep, not by volume: rising pitch reads as
   * "swinging open", a hard lowpass drop reads as "shut". Making close merely quieter would
   * read as the same sound played timidly.
   */
  /**
   * A hinge squeak: stick-slip resonance, not a beep. The tone on its own reads as a small
   * synthetic alarm; what makes it a hinge is the HIGH-Q bandpass sweeping with the pitch,
   * which excites one narrow resonance the way a loaded hinge does, and the pitch flutter on
   * top of it from a second oscillator connected to the first one's frequency.
   *
   * Timed to DOOR_SPEED's ~0.3 s swing rather than to the door sound's own envelope, so the
   * squeak runs WHILE the leaf moves instead of decorating it. Quieter and shorter on the
   * close, where it would only fight the thud — a slam is the end of a swing, not a complaint
   * about it.
   *
   * Pitch varies per trigger: a squeak is a property of one hinge, not of every door, and the
   * same door squeaking identically every time is what makes a sound read as a sample.
   */
  private playHingeSqueak(opening: boolean): void {
    const ctx = this.audioCtx;
    if (!ctx) return;
    const out = this.master ?? ctx.destination;
    const t = ctx.currentTime;
    const dur = opening ? 0.3 : 0.16;
    const f0 = (opening ? 1500 : 1300) * (0.85 + Math.random() * 0.3);
    const f1 = f0 * (opening ? 1.4 : 0.7);   // rises as it swings out, falls as it comes back

    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f1, t + dur);

    // The stick-slip itself: a flutter faster than the glide, so the pitch never sits still.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = opening ? 28 : 34;
    const lg = ctx.createGain();
    // 5%, not 7: the flutter has to stay inside the bandpass's pass band. At 7% the pitch
    // swung clean across the resonance and the level fell out of the sound with it.
    lg.gain.value = f0 * 0.05;
    lfo.connect(lg);
    lg.connect(o.frequency);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    // Q 10 rather than 14: narrower is more "metallic" in principle but the resonance is
    // narrow enough that the flutter above drops out of it, and a squeak that stutters in
    // VOLUME as well as pitch reads as a broken sample.
    bp.Q.value = 10;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.linearRampToValueAtTime(f1, t + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    // Two or three humps rather than one swell: a squeak stutters as the hinge catches and
    // releases, and a single envelope reads as a tone merely sliding in pitch.
    const humps = opening ? 3 : 2;
    // Measured: a Q bandpass takes most of a sawtooth's energy with it, and 0.04 here put the
    // whole squeak under the door's own swoosh. Level is set by measurement, not by ear.
    // Measured against the bed: at 0.12/0.06 the squeak peaked at 0.049/0.027, which is a
    // third of the music's own peak. This puts it clearly above the bed without clipping once
    // it lands on top of the close thud (measured 0.66 combined).
    const peak = opening ? 0.34 : 0.17;
    for (let i = 0; i < humps; i++) {
      g.gain.exponentialRampToValueAtTime(peak * (0.7 + Math.random() * 0.3), t + (dur * (i + 0.6)) / humps);
      // 0.45 between humps, not 0.25: a deep valley between two squeaks reads as two
      // separate events rather than one stuttering one.
      g.gain.exponentialRampToValueAtTime(peak * 0.45, t + (dur * (i + 1)) / humps);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);

    o.connect(bp);
    bp.connect(g);
    g.connect(out);
    o.start(t);
    lfo.start(t);
    o.stop(t + dur + 0.1);
    lfo.stop(t + dur + 0.1);
  }

  private playDoorSound(opening: boolean): void {
    const ctx = this.audioCtx;
    const buf = this.ensureNoise();
    if (!ctx || !buf) return;
    const out = this.master ?? ctx.destination;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    if (opening) {
      src.playbackRate.value = 0.6;
      bp.type = 'bandpass';
      bp.Q.value = 6;
      bp.frequency.setValueAtTime(320, t);
      bp.frequency.exponentialRampToValueAtTime(1400, t + 0.42);
      g.gain.setValueAtTime(0.0001, t);
      // 0.28, measured. The open swoosh is noise through a Q=6 bandpass, which throws away
      // most of it: at 0.1 it peaked at 0.011 against a bed of 0.28, so an opening door was
      // a squeak with an inaudible swing under it. Raised with the close so the two are both
      // above the bed, not just the slam.
      g.gain.exponentialRampToValueAtTime(0.28, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    } else {
      bp.type = 'lowpass';
      bp.Q.value = 1;
      bp.frequency.setValueAtTime(900, t);
      bp.frequency.exponentialRampToValueAtTime(180, t + 0.18);
      g.gain.setValueAtTime(0.0001, t);
      // 0.8, measured. The bed runs at a peak of ~0.15 and a door that peaks at 0.24 is under
      // it — the slam was being played at a level the music simply covers. Scaled by the same
      // factor as the thud so the two keep the balance they were tuned to.
      g.gain.exponentialRampToValueAtTime(0.8, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    }
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(t);
    src.stop(t + 0.6);

    if (!opening) {
      // The body of the thud: a short sine falling to almost nothing.
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(120, t);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.2);
      og.gain.setValueAtTime(0.62, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      o.connect(og);
      og.connect(out);
      o.start(t);
      o.stop(t + 0.3);
    }
  }

  private playStab(): void {
    if (!this.audioCtx) return;
    const t = this.audioCtx.currentTime;
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = 500 + Math.random() * 700; // discordant, unresolved
    gain.gain.setValueAtTime(0.12, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    osc.connect(gain);
    gain.connect(this.master ?? this.audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  /**
   * The photo room's light and its two cameras (tickets/T69).
   *
   * One place owns three facts that used to be able to contradict each other: what the card
   * calls the station, what the room is actually lit at, and which camera is physically present.
   * Before this the room shipped a large-format FIELD CAMERA ON A 1.5 M TRIPOD at every tier,
   * while the card said INSTANT CAMERA with three sheets of film and no autofocus — the room was
   * advertising the tier-3 rig to a player on tier 1.
   *
   * Tier 1: a cheap instant camera on the shelf, and a tube that stutters. Tier 2: the same
   * camera, steady light (the digital's automatic light balancing — see `photoRig`). Tier 3:
   * the field camera on the tripod, which is the upgrade the card names.
   */
  private applyRoomLighting(t: number): void {
    // Runs while the player is INSIDE the photo room only. Scaling the fill globally at all
    // times would dim the work room too, and the room you are standing in is the one that has
    // to look right — a darkroom you can see into through its doorway is not the same ask.
    const here = this.roomAt(this.pos.x, this.pos.z) === 'Photo Room';
    const tier = Math.min(3, Math.max(1, Math.round(this.photoTierProvider?.() ?? 1)));
    // A dying tube: mostly full, with dropouts, plus mains hum so the lit part is not dead flat.
    // Deterministic in `t` — no Math.random, so two frames at the same instant agree and a
    // screenshot of a flicker is reproducible (the same rule the pegboard hang follows).
    const flick = !here || tier >= 2 ? 1 : photoTubeFlicker(t);
    const k = here ? photoRoomLight(tier) * flick : 1;
    // Published for the grade. `photoRoomLight` is the room's DESIGN light — the number the
    // player can learn and aim the exposure at — while this is what the tube was doing at THIS
    // instant. The shot is graded on both: see `gradeShot`'s `liveLight`.
    this.photoLightNow = k;
    this.hemi.intensity = this.hemiBase * k;
    if (this.photoLights.length) {
      for (const l of this.photoLights) l.intensity = this.photoLightBase * k;
      for (const m of this.photoTubes) m.emissiveIntensity = this.photoTubeBase * k;
    }

    // The tripod rig is never "picked up": you do not carry a tripod. The shelf camera is.
    if (this.tripodGlb) this.tripodGlb.visible = tier >= 3;
    if (this.camBodyGlb) this.camBodyGlb.visible = tier < 3 && !this.photoCamHeld;
  }

  /**
   * The photo station opened or closed. The camera leaves the shelf with it — the player is
   * holding it, and the viewfinder is what it sees. Only the shelf cameras: the tripod rig stays
   * put (see `applyRoomLighting`).
   */
  /**
   * False mouse-look for this frame, radians. The photo station owns the number; this owns where
   * it lands, which is the player's own aim — see `lookShake` for why it is not an overlay.
   */
  setLookShake(yaw: number, pitch: number): void {
    const dy = yaw - this.lookShake.yaw;
    const dp = pitch - this.lookShake.pitch;
    this.yaw += dy;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dp, -1.4, 1.4);
    this.lookShakeTotal.yaw += dy;
    this.lookShakeTotal.pitch += dp;
    this.lookShake.yaw = yaw;
    this.lookShake.pitch = pitch;
  }

  /**
   * Hand the aim back. Called when the photo station closes, and it must be the ONLY way out:
   * the tremor has been moving the player's real yaw this whole time, so leaving without this
   * would hand them a heading the mouse never touched — and the next station would open looking
   * somewhere else.
   */
  releaseLookShake(): void {
    this.yaw -= this.lookShakeTotal.yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch - this.lookShakeTotal.pitch, -1.4, 1.4);
    this.lookShakeTotal.yaw = 0;
    this.lookShakeTotal.pitch = 0;
    this.lookShake.yaw = 0;
    this.lookShake.pitch = 0;
  }

  /**
   * Put the gun the station is photographing ON THE TABLE, or take it off again.
   *
   * It has to be an object in the room, because the whole minigame is framing it: the viewfinder
   * is a window onto the table, and a window onto an empty table is a window onto nothing. The
   * gun stays `carried` in the engine the whole time — the station is a presentation of that fact,
   * not a change to it, so nothing about the economy or the prompts moves while it is open.
   */
  /**
   * Put a gun on the photo table (or take it off again, with null).
   *
   * It has to POSE THE MESH ITSELF, not just record the id: `sync()` runs on engine state events
   * and the warehouse clock is frozen, so recording alone left the viewfinder framing an empty
   * table (see syncGunPose). Both the subject and the carried gun go through the same pose
   * routine the sync loop uses — closing the station re-poses the gun back out of the table, which
   * is the only reason it does not stay floating there.
   */
  /**
   * How far the camera is from the photo subject, in METRES — published for the focus model.
   *
   * A MEASUREMENT the component cannot make for itself: `PHOTO_SUBJECT` is this file's constant and
   * the eye height is this file's business. Focus is a function of distance now, and a component
   * that re-derived the distance from a typed table position would grade a different picture than
   * the one the viewfinder is drawing the moment the player walks — which is the whole point of
   * tying focus to distance in the first place.
   */
  get photoSubjectDistance(): number {
    if (!this.photoSubjectId) return 0;
    const c = this.camera.getWorldPosition(new THREE.Vector3());
    return c.distanceTo(new THREE.Vector3(PHOTO_SUBJECT[0], PHOTO_SUBJECT[1], PHOTO_SUBJECT[2]));
  }

  /**
   * How the subject is FRAMED, in two numbers, both 0..1. THE framing score's only inputs.
   *
   * "Points should be docked for including the wall" needs a number, and there is exactly one
   * honest one available without a render pass: the share of the frame the subject occupies. Wall
   * in the picture and subject-small-in-frame are the SAME measurement seen from two sides — a
   * frame that is 90% wall is one where the gun covers 10%.
   *
   * ⚠ THE SPREAD IS 20x, AND THAT KILLED THE OBVIOUS DESIGN. Measured at one pose, one distance:
   * a SIG P365 covers 0.019 of the frame and a Mosin-Nagant 0.38. A long thin rifle's bounding box
   * is a huge fraction of the view and a pistol's is not, and that is PHYSICALLY CORRECT — the
   * rifle really is the bigger subject. But a framing score with an absolute threshold would then
   * call every pistol badly framed and every rifle well framed for reasons the player cannot act
   * on, which is a grade about the CONTENT LIST rather than the photograph.
   *
   * So the coverage is scored AGAINST THE GUN'S OWN reference framing: the coverage this same gun
   * produced when the station opened and aimed itself (see `photoFillRef`). One gun, one yardstick.
   * Backing off to film the wall drops the ratio; aiming past the subject drops it to nothing; and
   * a pistol is no longer penalised for being a pistol.
   *
   * THE APPROXIMATION, stated rather than hidden: this projects the subject's eight bounding-box
   * corners and takes their 2D hull, so it measures the BOX the gun sits in, not its silhouette.
   * A rifle angled across the frame overstates its coverage. Dividing by the gun's own reference
   * removes that error to first order, because the same box produced the reference. A pixel-accurate
   * mask would need a depth pass for a game whose whole look is 0.5-resolution blocks.
   *
   * `crop` is the share of the box that falls OUTSIDE the frame. Kept separate from the ratio
   * because the two failures are opposite: backing off makes coverage small, leaning in makes it
   * large, and a single ratio cannot tell them apart without rewarding cropping the gun in half.
   */
  private photoSubjectCoverage(): { fill: number; crop: number; off: number } {
    const group = this.photoSubjectId ? this.gunMeshes.get(this.photoSubjectId) : undefined;
    if (!group || !group.visible) return { fill: 0, crop: 0, off: 0 };
    const bb = new THREE.Box3().setFromObject(group);
    if (bb.isEmpty()) return { fill: 0, crop: 0, off: 0 };
    const cam = this.camera;
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const v = new THREE.Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    let any = false;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
      // A point BEHIND the eye projects to a mirrored position, which would stretch the box across
      // half the frame and score a gun the player cannot see as covering all of it.
      if ((v.x - eye.x) * fwd.x + (v.y - eye.y) * fwd.y + (v.z - eye.z) * fwd.z <= 0) continue;
      v.project(cam);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x);
      y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      any = true;
    }
    if (!any) return { fill: 0, crop: 1, off: 1 };
    const full = (x1 - x0) * (y1 - y0);
    // CLAMPED to the frame: a gun half out of shot covers half as much of the picture, and that is
    // a WORSE photograph than the same gun fully in it.
    const w = Math.min(1, x1) - Math.max(-1, x0);
    const h = Math.min(1, y1) - Math.max(-1, y0);
    const inFrame = Math.max(0, w * h);
    // NDC spans 2x2, so an area divides by 4 to become a fraction of the frame.
    const fill = Math.min(1, inFrame / 4);
    const crop = full > 0 ? Math.max(0, Math.min(1, 1 - inFrame / full)) : 0;
    // HOW FAR OFF CENTRE the subject sits, in frame fractions. NDC centre is (0,0) and the frame
    // edge is 1 on each axis, so 1.0 means the subject's middle is at the edge of the picture.
    // "Including the wall" is very often this rather than distance: the gun is the right size and
    // the camera is pointed past it at a wall, which no coverage measure can see.
    const off = Math.min(1, Math.hypot((x0 + x1) / 2, (y0 + y1) / 2));
    return { fill, crop, off };
  }

  /**
   * The framing score's two inputs, against THIS gun's own yardstick. See `photoSubjectCoverage`
   * for why the raw coverage cannot carry an absolute threshold on its own.
   */
  photoFraming(): { ratio: number; crop: number; off: number } {
    const { fill, crop, off } = this.photoSubjectCoverage();
    // No reference means no yardstick, and grading framing as 0 is honest: inventing a baseline
    // would score a gun against a size it was never measured at.
    // ⚠ ALL THREE TERMS ARE EXCESSES OVER THE POSE THE STATION HANDS THE PLAYER, not absolutes.
    // Grading `crop` and `off` against fixed thresholds charged a Mosin-Nagant a FULL framing
    // penalty for the pose the game gave it for free — measured crop 0.55-0.61 and off up to 0.78
    // against a full scale of 0.34 and a free band of 0.30, because a 1.1 m rifle at a fixed
    // camera distance genuinely does not fit the backdrop. A long gun was being scored for the
    // station's framing, not for the player's. So the opening pose is the zero for every term, and
    // the player is graded on what they do to it.
    return {
      ratio: this.photoFillRef > 0 ? fill / this.photoFillRef : 0,
      crop: Math.max(0, crop - this.photoCropRef),
      off: Math.max(0, off - this.photoOffRef),
    };
  }

  /** How much of the frame the subject covers, 0..1 — raw coverage, before the per-gun reference. */
  get photoSubjectFill(): number {
    return this.photoSubjectCoverage().fill;
  }

  /**
   * The coverage THIS subject produced in the station's own opening pose. The framing score's
   * yardstick, and it is per-gun because the raw spread between a pistol and a rifle is 20x.
   * Zero means "no reference yet", which grades framing as 0 rather than inventing a baseline.
   */
  private photoFillRef = 0;
  /** The opening pose's own crop and off-centre, for the same reason as `photoFillRef`. */
  private photoCropRef = 0;
  private photoOffRef = 0;
  /** Set by `aimAtPhotoSubject()`; measured on the next frame once the camera matrix is real. */
  private photoRefPending = false;

  /**
   * The gun the CLEAN BENCH is working on, which lies on the bench top (`BENCH_SUBJECT`) for as
   * long as the mode is open — the photo station's arrangement, applied to the other surface.
   * The gun stays `carried` in the engine the whole time, exactly as it does at the photo station:
   * this is a presentation of that fact, and closing the bench hands it back to the player's hands.
   */
  private cleanSubjectId: string | null = null;

  /** Pose the bench's subject (and put it back when `id` is null). Same job as `setPhotoSubject`. */
  setCleanSubject(id: string | null): void {
    this.cleanSubjectId = id;
    const st = this.lastState;
    if (!st) return;
    for (const gun of st.guns) {
      if (gun.id !== id && !gun.carried) continue;
      const group = this.gunMeshes.get(gun.id);
      if (!group) continue;
      this.syncGunPose(gun, group);
    }
  }

  setPhotoSubject(id: string | null): void {
    this.photoSubjectId = id;
    // THE TOP-TIER CAMERA HAS NO GRAIN, and it has to be applied HERE rather than by the caller
    // because the print is a copy of this frame: a grain-free photograph is only possible if the
    // frame the shutter closed on was grain-free. Scoped to the station, NOT to the whole warehouse
    // at tier 3 — the grain is the look of the building, and buying a better camera should not
    // repaint every room the player has ever walked through.
    this.photoGrainFree = id !== null && (this.photoTierProvider?.() ?? 1) >= 3;
    this.applyGrain();
    const st = this.lastState;
    if (!st) return;
    for (const gun of st.guns) {
      if (gun.id !== id && !gun.carried) continue;
      const group = this.gunMeshes.get(gun.id);
      if (!group) continue;
      this.syncGunPose(gun, group);
    }
    // THE PER-GUN FRAMING YARDSTICK, taken here and only here. `aimAtPhotoSubject()` has already
    // pointed the camera at the gun by the time this runs, so the reference IS the station's own
    // opening framing — the pose the player is handed for free, which is the only defensible
    // "well framed" for a given gun. Measured after the pose, never before: a box measured while
    // the gun is still on the floor is a box in a different part of the room.
    // NO reference captured here — the camera is not aimed at the gun yet. See aimAtPhotoSubject.
  }

  /**
   * Point the player's aim at the gun on the table. Called ONCE, when the photo station opens.
   *
   * The viewfinder is a window onto the table, and a window left pointing at whatever the player
   * was last looking at is a window onto the ceiling. This is the view the request was about:
   * through the viewfinder, at the gun.
   *
   * A SNAP, not an ease. The posture settle owns yaw/pitch while `settling` is true, and a second
   * driver writing the same two axes is exactly how the desk once magnetised the player to the
   * chair. Snapping once, at open, leaves the axes to the mouse afterwards — and WASD/C still
   * re-frame from there, because the renderer reads its own key set and no station gate reaches it.
   */
  aimAtPhotoSubject(): void {
    this.aimAtWorldPoint(PHOTO_SUBJECT);
    // A SNAP is not motion the shutter integrated. `trackCameraMotion` measures the aim the frame
    // ended up with, so the frame after this one sees a jump of however far the player was looking
    // and the low-pass holds that speed for a couple of hundred ms — a smear over the first frames
    // of the station, from a camera the player never moved.
    this.resetCameraMotion();
    // THE PER-GUN FRAMING YARDSTICK IS DEFERRED TO THE NEXT FRAME, and both halves of that matter.
    //
    // It cannot be taken in `setPhotoSubject`, which runs first and while the camera still points
    // at whatever the player was last looking at. And it cannot be taken HERE either, because
    // `yaw`/`pitch` are only written into `camera.rotation` by the update loop — projecting off a
    // matrix that has not been refreshed measures the PREVIOUS aim, so the reference became
    // wherever the camera happened to be pointing when the station opened. That is why well-framed
    // shots were sometimes reading `crop: 1, off: 1` and scoring nothing.
    //
    // Per-gun because the raw spread between a SIG P365 and a Mosin-Nagant at one pose is 20x
    // (0.019 vs 0.38), which no absolute threshold can grade.
    this.photoRefPending = true;
  }

  /**
   * Snap the player's aim at a world point. The same trigonometry as `aimAtPhotoSubject`, shared
   * with `aimAtCleanSubject`: a second copy is a station aimed at the wrong table the first time
   * somebody flips a sign in one of them.
   */
  private aimAtWorldPoint(p: [number, number, number]): void {
    const dx = p[0] - this.pos.x;
    const dz = p[2] - this.pos.z;
    const flat = Math.hypot(dx, dz);
    if (flat > 1e-4) this.yaw = Math.atan2(-dx, -dz); // forward is (-sin yaw, -cos yaw)
    // Positive pitch looks UP, so a surface below eye height wants a negative pitch.
    this.pitch = THREE.MathUtils.clamp(Math.atan2(p[1] - this.pos.y, flat), -1.4, 1.4);
  }

  /**
   * Point the player at the gun on the bench. Called ONCE, when the clean bench opens.
   *
   * LOOK STAYS LOCKED while the bench is up (`controlsLocked`), so this snap is the whole aim for
   * the mode: the mouse is the polishing hand and cannot also be the head. That is why the gun has
   * to be in the world at a known spot rather than in the hands — a camera-locked gun would leave
   * nothing to aim at, and a world gun with look unlocked would spin the room around it.
   */
  aimAtCleanSubject(): void {
    this.aimAtWorldPoint(BENCH_SUBJECT);
    this.resetCameraMotion();
  }

  /**
   * Put the camera down to watch the rats (T74).
   *
   * ⚠ THIS PANS RATHER THAN SNAPPING, and that is the difference between this and
   * `aimAtWorldPoint()`. The other two aims are cuts — the hand lands on the gun or the subject
   * while the player's attention is elsewhere, so a jump there costs nothing. Here they ARE
   * looking: the point of the beat is watching the rats scurry out, and a cut shows them the floor
   * and tells them nothing about where they came from.
   *
   * ⚠ IT DOES **NOT** RIDE THE POSTURE SETTLE, and the first version of this did — which was a
   * bug the player found immediately: standing in the Photo Room, the camera "slowly transitioned
   * the player to the computer desk, clipping through the wall". `settleTo()` eases **position**
   * toward `goal.x/z` on every axis it is given, and this only passed yaw and pitch — so the eye
   * walked to whatever stale point the last settle had left in `goal`, with no collision on the
   * path. A settle that owns four axes cannot be borrowed for a two-axis job.
   *
   * The pan therefore drives `ratPanYaw`/`ratPanPitch` and the frame loop eases only those two,
   * which is a second writer on yaw/pitch — the hazard `aimAtPhotoSubject` warns about — and it is
   * safe here for the one reason that makes it safe: **it is cancelled by the first player input.**
   * A settle fights the mouse because it runs to completion on a timer; this yields the instant the
   * player moves, so there is no tug-of-war to lose.
   *
   * ⚠ IT ONLY TURNS TOWARD A RAT IT CAN ACTUALLY SEE. The rats live in the dock and the work room;
   * the door that fires this reveal can be any of THREE rooms, and from the Photo Room doorway the
   * nearest rat measured 6.6 m away with a wall between. Aiming at it anyway points the camera at
   * drywall and the reveal reads as broken — which is what "it doesn't work from the photo room"
   * was, after the wall-clipping bug behind it was fixed. `lineOfSight()` is the same occlusion
   * test the interaction prompt uses, so "visible" means the same thing in both places.
   *
   * With nothing in sight the camera still goes DOWN, at the floor in front of the player — not at
   * a fallback corner across the map. The reveal that works from every room is "look down, here is
   * what is on your floor"; a fixed dock corner would be a wall again from two of the three doors.
   *
   * Public because the caller is the warehouse component, which owns the bus subscription; the
   * engine cannot reach the camera (the same reason `sfx` carries a name rather than a callback).
   */
  lookAtRats(): void {
    // ⚠ `this.pos`, NOT `this.camera.position`. The camera's transform is WRITTEN by the frame
    // loop and nothing guarantees it is current when a command arrives — measured at y **-3.48**
    // from a probe that fired the reveal, against an eye that should read ~1.7. That number went
    // straight into the pitch trigonometry, hit the `max(0.3, …)` floor, and produced a target of
    // -8.5° instead of -39°: the camera barely tilted, and "pan down to the rats" read as nothing
    // happening. `aimAtWorldPoint` has always read `this.pos` for the same reason.
    const eye = this.pos;
    // ⚠ NEAREST rat in sight, not the first one in the map. "Where they went" is only the beat if
    // it is the rat the player can follow with their eyes; the nearest one in state may be behind
    // two walls while another is three metres away in the same room.
    let tx: number | null = null;
    let tz: number | null = null;
    let bestD = Infinity;
    for (const mesh of this.ratMeshes.values()) {
      const d = Math.hypot(mesh.position.x - eye.x, mesh.position.z - eye.z);
      if (d >= bestD) continue; // already have something closer; skip the occlusion test
      if (!this.lineOfSight(mesh.position.x, mesh.position.z)) continue;
      bestD = d;
      tx = mesh.position.x;
      tz = mesh.position.z;
    }
    // Nothing in sight: straight down and slightly forward, at the floor the player is standing on.
    // A FIXED near point rather than "straight down", because pitch alone cannot say "in front of
    // me" — yaw would still be wherever they happened to be looking, and a pan that only tilts is
    // easy to miss entirely.
    if (tx === null || tz === null) {
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      tx = eye.x + fx * 2;
      tz = eye.z + fz * 2;
    }
    const dx = tx - eye.x;
    const dz = tz - eye.z;
    const yaw = Math.atan2(-dx, -dz);
    const dist = Math.sqrt(dx * dx + dz * dz);
    // DOWN at the floor where they are, not level. A rat is ~15 cm tall; a horizontal gaze puts it
    // at the very bottom edge of the frame or off it entirely.
    const pitch = -Math.atan2(Math.max(0.3, eye.y - 0.05), Math.max(0.5, dist));
    // The pitch is clamped the same way the snaps are, because a rat close under the player's feet
    // would otherwise ask for straight down.
    this.ratPanYaw = yaw;
    this.ratPanPitch = THREE.MathUtils.clamp(pitch, -1.4, 1.4);
    this.ratPanUntil = performance.now() + RAT_PAN_MAX_MS;
    this.ratPanning = true;
    // `resetCameraMotion` is deliberately NOT called: unlike the station snaps, this motion IS the
    // beat, and zeroing the measured aim would tell the frame loop the camera had stopped moving
    // in the middle of turning it.
  }

  /**
   * ⚠ THE PAN YIELDS TO THE PLAYER. Called from every input path that writes yaw or pitch, and it
   * is the whole reason borrowing the posture settle was wrong: a settle runs to completion on a
   * timer and fights the mouse for the duration, which is how the desk once magnetised the player
   * to the chair. This one gives up on the first move, so the player is never in a tug-of-war.
   */
  private cancelRatPan(): void {
    this.ratPanning = false;
  }

  /** Forget the previous frame's aim, so the next measurement starts from a standstill. */
  /**
   * The rat-reveal pan (T74): where the camera is being turned to, and whether it still owns the
   * two axes. Driven by `lookAtRats()`, eased in the frame loop, and **cancelled by any player
   * input** — see `cancelRatPan` for why that last part is not optional.
   *
   * ⚠ Yaw and pitch ONLY. There is deliberately no position here: the first version of this pan
   * rode the posture settle, which eases `pos` toward a stale `goal.x/z`, and it walked the player
   * through a wall to the computer desk.
   */
  private ratPanYaw = 0;
  private ratPanPitch = 0;
  private ratPanning = false;
  private ratPanUntil = 0;

  /** Forget the previous frame's aim, so the next measurement starts from a standstill. */
  private resetCameraMotion(): void {
    this.camPrevYaw = this.yaw;
    this.camPrevPitch = this.pitch;
    this.camPxPerSec = 0;
  }

  /**
   * Measure how fast the camera is turning, in PIXELS of image travel per second, and publish it.
   *
   * Every frame, from the aim the frame actually ended up with — so the mouse, the posture settle,
   * WASD and the hand tremor all land in one number without this having to know about any of
   * them. That is the whole fix for a smear that "felt disconnected": the blur now corresponds to
   * a distance on screen rather than to a magnitude in the grade.
   *
   * The conversion is a pinhole one. A turn of `d` radians moves the image by `d × focal` pixels,
   * where `focal = (height / 2) / tan(fov / 2)` — which is exact for small angles and close enough
   * at the station's field of view. Yaw moves the picture horizontally and pitch vertically, and
   * the sign of each is the one that makes the smear run WITH the motion rather than against it.
   */
  private trackCameraMotion(dt: number): void {
    if (dt <= 0) return;
    const h = this.renderer.domElement.height; // drawing-buffer pixels, NOT CSS pixels
    const focal = h / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const dYaw = this.yaw - this.camPrevYaw;
    const dPitch = this.pitch - this.camPrevPitch;
    this.camPrevYaw = this.yaw;
    this.camPrevPitch = this.pitch;
    const dx = dYaw * focal;
    const dy = dPitch * focal;
    const inst = Math.hypot(dx, dy) / dt; // px/s
    // Low-passed, because one frame of jitter would otherwise read as an enormous speed and the
    // smear would strobe. ~170 ms of memory: long enough to be stable, short enough to follow a pan.
    this.camPxPerSec += (inst - this.camPxPerSec) * Math.min(1, dt * 6);
    const m = Math.hypot(dx, dy);
    if (m > 1e-5) {
      const k = Math.min(1, dt * 10);
      this.camSmearDir.x += (dx / m - this.camSmearDir.x) * k;
      this.camSmearDir.y += (dy / m - this.camSmearDir.y) * k;
    }
    if (this.photoExposureSec > 0) {
      // THE SMEAR, in pixels: how far the picture travelled while the shutter was open. Clamped so
      // a flick of the mouse cannot ask the shader for a thousand-tap radius.
      const travel = Math.min(220, this.camPxPerSec * this.photoExposureSec);
      const u = this.lensPass.uniforms;
      u['simSmear'].value = travel;
      u['simSmearDir'].value.copy(this.camSmearDir).normalize();
    }
  }

  /**
   * The photo station's shutter, in SECONDS. Zero (the default, and what every non-station frame
   * gets) switches the smear off.
   *
   * The station hands over its dial and this file does the measuring, rather than the component
   * sending a smear it would have to guess at — see `trackCameraMotion`.
   */
  setPhotoExposure(seconds: number): void {
    this.photoExposureSec = Math.max(0, seconds);
    if (this.photoExposureSec === 0) this.lensPass.uniforms['simSmear'].value = 0;
  }

  /**
   * Pixels the picture travelled while the shutter was open — published for the GRADE.
   *
   * The preview and the score read this one number, which is the reason the smear can be a
   * measurement: a preview that blurred by a different amount than the grade charged for is two
   * opinions about one knob, and the player tunes to the picture and is marked out of the picture.
   */
  get photoTravelPx(): number {
    return this.camPxPerSec * this.photoExposureSec;
  }

  /**
   * THE FRAME THE PLAYER WAS LOOKING AT, as a data URL. This is the photo.
   *
   * It reads the canvas the scene is already drawn into, so there is no second render, no offscreen
   * target and nothing to keep in sync with what the viewfinder showed a moment ago — the review
   * print and the frame the shutter closed on are the same pixels by construction. That is the
   * whole point: a print that stood in for the shot with a gradient could agree with the grade and
   * still not be a photograph.
   *
   * CROPPED TO THE VIEWFINDER WINDOW, not the whole canvas. The black surround is not in the
   * photograph — it is the mask over the eyepiece, and a print that included it would be a picture
   * of the screen rather than of the room. The window's size is read back out of the stylesheet
   * (`--vf-inset-v/h`, the same two variables `::before` is inset by) rather than typed here, so
   * the print cannot drift out of register with the frame it came through.
   *
   * DOWNSCALED because the print is a 256px box on a screen and a full-resolution PNG of a 0.5x
   * buffer is megabytes of data URL held in a signal for as long as the review is up. Nearest
   * rather than smooth: the low-res buffer is the look, and bilinear downscaling turns the grain
   * into mush (the same reason RES_SCALE and the pixel ratio are set separately).
   */
  /** Is the frame being drawn grain-free right now? Published so a probe can prove the top tier. */
  get photoGrainFreeNow(): boolean {
    return this.photoGrainFree && this.lensPass.uniforms['grain'].value === 0;
  }

  grabFrame(maxW = 384): string | null {
    const src = this.renderer?.domElement;
    if (!src || src.width === 0 || src.height === 0) return null;
    const crop = this.viewfinderCrop(src);
    const w = Math.min(maxW, crop.w);
    const h = Math.max(1, Math.round(w * crop.h / crop.w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) return null;
    g.imageSmoothingEnabled = false;
    try {
      g.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
      return c.toDataURL('image/png');
    } catch {
      // A tainted or lost context must not take the shot with it: the grade is still real, and a
      // review screen with no picture is a smaller failure than an exception in a key handler.
      return null;
    }
  }

  /**
   * The viewfinder window, in DRAWING-BUFFER pixels. Falls back to the whole canvas: a photograph
   * framed slightly wrong is a smaller failure than no photograph, and the fallback is what a
   * headless or pre-init read would get anyway.
   */
  private viewfinderCrop(src: HTMLCanvasElement): { x: number; y: number; w: number; h: number } {
    const all = { x: 0, y: 0, w: src.width, h: src.height };
    const vf = document.querySelector('.viewfinder') as HTMLElement | null;
    if (!vf) return all;
    const cs = getComputedStyle(vf);
    const box = vf.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return all;
    const toPx = (v: string, along: number): number => {
      const n = parseFloat(v);
      if (!Number.isFinite(n)) return 0;
      if (v.trim().endsWith('vh')) return (n / 100) * window.innerHeight;
      if (v.trim().endsWith('vw')) return (n / 100) * window.innerWidth;
      if (v.trim().endsWith('%')) return (n / 100) * along;
      return n;
    };
    const iv = toPx(cs.getPropertyValue('--vf-inset-v'), box.height);
    const ih = toPx(cs.getPropertyValue('--vf-inset-h'), box.width);
    // The canvas is the same box as `.viewfinder` (both fill `.warehouse`), so the CSS pixels are
    // scaled straight into buffer pixels rather than measured against the window.
    const kx = src.width / box.width;
    const ky = src.height / box.height;
    const x = Math.round(ih * kx);
    const y = Math.round(iv * ky);
    const w = Math.round(src.width - 2 * ih * kx);
    const h = Math.round(src.height - 2 * iv * ky);
    if (w < 2 || h < 2 || x < 0 || y < 0) return all;
    return { x, y, w, h };
  }

  setPhotoCamHeld(on: boolean): void {
    this.photoCamHeld = on;
    if (this.camBodyGlb) this.camBodyGlb.visible = !on && (this.photoTierProvider?.() ?? 1) < 3;
  }

  /**
   * T76 — the escalation, turned inside out for the walk-out.
   *
   * `applyDoorEscalation` spends three tiers making the front door awful: flicker, a sickly red
   * fog, a vignette closing in, a drone, discordant stabs, a shaking camera. Every one of those is
   * the right effect at the wrong moment for THIS beat — the player is not closing on a horror
   * door, they are leaving, and the whole game frames that as winning. So the walk-out REPLACES
   * the escalation rather than fighting it frame by frame: full fill, sky colour, no vignette,
   * the bed faded out, no shake and no stabs.
   *
   * It writes the same fields the escalation writes, so `applyRoomLighting` (which runs after and
   * scales `hemi.intensity` by `hemiBase`) keeps working untouched.
   */
  private applyWalkOutDaylight(): void {
    this.hemiBase = 1.0;
    const sky = new THREE.Color(0x93bcd8); // the sky sphere's own colour, so the frame matches it
    this.renderer.setClearColor(sky, 1);
    (this.scene.fog as THREE.Fog).color.copy(sky);
    this.amb?.setFade(0);
    this.musicFade = 0;
    if (Math.abs(this.vignette) > 0.004) {
      this.vignette = 0;
      this.lensPass.uniforms['vignette'].value = 0;
    }
    if (this.droneGain && this.audioCtx) {
      this.droneGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.2);
    }
    this.camera.rotation.z = this.roll;
  }

  /**
   * T76 — the walk-out, as a timeline rather than a chain of awaits.
   *
   * ⚠ IT IS DRIVEN FROM THE FRAME LOOP AND NOT AN `async` FUNCTION WITH `wait()`s, which is the
   * opposite of how `sleepSequence()` is written, and the reason is that the two are not the same
   * kind of thing. Sleep is a sequence of POSTURE CHANGES with a blackout between them: nothing in
   * the world has to keep moving for it to read, so a promise chain is enough. The walk-out is a
   * CONTINUOUS move — a leaf swinging, a body crossing a threshold, a sky replacing a red fog — and
   * a chain of sleeps would animate nothing between the sleeps. So this owns a clock and the loop
   * calls it every frame, the same way `applyDoorEscalation` and the rat pan do.
   *
   * Three beats, overlapping:
   *   0.00 s  the leaf swings out (0.9 s) and the push bar gets its clunk
   *   0.55 s  the player steps onto the lawn, on the existing posture settle
   *   2.30 s  the view fades to white — the component's overlay, not a render pass
   *   3.30 s  hand over to the credits
   *
   * The fade is handed to the component because a white-out belongs with the DOM: the sleep
   * blackout is already a CSS layer above the canvas, and adding a second fade mechanism inside
   * the post chain for one beat would be two ways to do one thing.
   */
  private advanceWalkOut(dt: number): void {
    const w = this.walkOut;
    if (!w) return;
    w.t += dt;

    // Beat 1: the leaf. Eased on its own curve so it accelerates away from the stop rather than
    // starting at full speed, which is what a hand pushing a bar does.
    const swing = Math.min(1, w.t / 0.9);
    this.setFrontLeaf(swing * swing * (3 - 2 * swing));

    if (w.t >= WALK_OUT_WALK_AT && !w.walked) {
      w.walked = true;
      void this.settleTo('stand', WALK_OUT_RATE, {
        x: WALK_OUT_TO[0],
        y: this.goal.y,
        z: WALK_OUT_TO[1],
        // West — back at the door they came through. See `WALK_OUT_YAW`.
        yaw: WALK_OUT_YAW,
        // A touch UP. The beat is stepping out into daylight, and a level stare reads as staring
        // at grass; a little sky in frame is the difference between leaving and standing outside.
        pitch: 0.06,
        roll: 0,
      });
    }

    if (w.t >= WALK_OUT_FADE_AT && !w.faded) {
      w.faded = true;
      w.onFade();
    }

    if (w.t >= WALK_OUT_DONE_AT) {
      const done = w.onDone;
      this.walkOut = null;
      done();
    }
  }

  /**
   * T76 — open the front door and walk out. `onFade` fires when the white-out should start and
   * `onDone` when the run is over; the component dispatches `enterCredits` from the latter.
   *
   * ⚠ IT DOES NOT CHECK THE DOOR. `exitOutside` already refused anyone not standing on it and
   * looking at it, and re-deriving that here would be a second opinion on a question the engine
   * owns — the same split as everywhere else in this file.
   */
  playWalkOut(onFade: () => void, onDone: () => void): void {
    if (this.walkOut) return;
    this.walkOut = { t: 0, walked: false, faded: false, onFade, onDone };
    // ⚠ NO DOOR SOUND HERE, and that is deliberate rather than an omission. This used to fire
    // `playDoorSound(true)` as the leaf swung. It was asked for off (2026-12-28): the win now has a
    // SCORE — the credits mount the bed at full energy, every layer mixed — and a 15 ms noise stab
    // over the top of the one passage the game is built up to reads as a hiccup in it rather than
    // as a door.
    //
    // The escalation's own audio already stands down for the same reason (`applyDoorEscalation`
    // returns early while `walkOut` is set), so this is the last piece of the door's vocabulary
    // leaving the transition. `playArrival()` KEEPS its sounds: that is the reversal, the leaf shut
    // behind the player, and it has no score over it — the silence is the point there.
  }

  /** Is the walk-out cinematic running? The component uses it to ignore late input. */
  get walkingOut(): boolean {
    return this.walkOut !== null;
  }

  /**
   * T76 — the reversal's half-beat: the leaf swings SHUT behind the player who came back in.
   *
   * ⚠ It starts from wide open and eases to closed, which is the reverse of `playWalkOut`'s first
   * beat and deliberately not a mirror of the whole thing: there is no walk to play, because the
   * warehouse was torn down and rebuilt around the player while they were reading credits. All
   * that is left to say is the door closed.
   */
  playArrival(): void {
    if (!this.frontLeaf) return;
    const from = this.frontLeafT();
    const t0 = performance.now();
    const step = (): void => {
      const k = Math.min(1, (performance.now() - t0) / 900);
      const e = k * k * (3 - 2 * k);
      this.setFrontLeaf(from + (0 - from) * e);
      if (k < 1) requestAnimationFrame(step);
      else this.playDoorSound(false);
    };
    this.playDoorSound(true);
    requestAnimationFrame(step);
  }

  private applyDoorEscalation(dt: number): void {
    this.escalT += dt;
    // ⚠ T76 — stands down entirely while the walk-out plays. Not blended: the two want opposite
    // things from the same five fields, and a blend would put a red vignette on a sunny exit.
    if (this.walkOut) {
      this.applyWalkOutDaylight();
      return;
    }
    const d = this.distXZ(DOOR_POS[0], DOOR_POS[1]);
    const tier = d < DOOR_TIER_3 ? 3 : d < DOOR_TIER_2 ? 2 : d < DOOR_TIER_1 ? 1 : 0;

    // tier 1+: light flicker (gated sine beats = irregular stutter)
    const flick = tier >= 1 && Math.sin(this.escalT * 23) * Math.sin(this.escalT * 7.7) > 0.2 ? 0.4 : 1;
    // ⚠ THE BASE, NOT THE INTENSITY. `hemi` is the light that dominates EVERY room — the point
    // lights are a local delta on top of it — so the photo room's per-tier dimming has to scale
    // this or it does nothing visible. Measured: pinning the photo room's two fixtures to 10%
    // and to 100% produced two screenshots that were indistinguishable, because this fill never
    // moved. So `applyRoomLighting()` owns `hemi.intensity` and runs after this, same frame.
    this.hemiBase = 1.0 * flick * (tier >= 2 ? 0.75 : 1);

    // tier 2+: sickly red shift of background + fog
    const tint = tier >= 2 ? 0.75 : tier === 1 ? 0.12 : 0;
    const bg = new THREE.Color(0x1a1d24).lerp(new THREE.Color(0x4a1010), tint);
    this.renderer.setClearColor(bg, 1);
    (this.scene.fog as THREE.Fog).color.copy(bg);

    // The bed fades out as you close on the Outside Place door: full until DOOR_TIER_1, gone
    // by DOOR_TIER_3. So the door is reached in silence and the Outside Place's own drone is
    // the only thing left to hear — which is the same handover T06 already performs on the
    // lights, the fog and the background, extended to the music. Continuous rather than stepped
    // on the tiers, because a bed that snaps off at 3 m reads as a bug, not as a door.
    const fade = Math.min(1, Math.max(0, (d - DOOR_TIER_3) / (DOOR_TIER_1 - DOOR_TIER_3)));
    const smooth = fade * fade * (3 - 2 * fade);
    if (Math.abs(smooth - this.musicFade) > 0.005) {
      this.musicFade = smooth;
      this.amb?.setFade(smooth);
    }

    // The frame closes in on its own edges from tier 2 in — later than the music, which starts
    // thinning at tier 1. The room goes quiet first and then narrows, so the two read as two
    // beats of an escalation rather than one lump arriving all at once.
    //
    // Written to the uniform directly rather than through a signal: this is a per-frame value
    // owned by the renderer's own proximity check, and it has no Angular side.
    const vig = Math.min(1, Math.max(0, (DOOR_TIER_2 - d) / (DOOR_TIER_2 - DOOR_VIG_FULL)));
    const vigW = vig * vig * (3 - 2 * vig);
    if (Math.abs(vigW - this.vignette) > 0.004) {
      this.vignette = vigW;
      this.lensPass.uniforms['vignette'].value = vigW;
    }

    // drone rides tiers 2–3
    if (this.droneGain && this.audioCtx) {
      const target = tier >= 2 ? 0.07 : 0;
      this.droneGain.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.4);
    }

    // tier 3: shake + discordant stabs
    if (tier === 3) {
      this.camera.position.x += (Math.random() - 0.5) * 0.06;
      this.camera.position.y += (Math.random() - 0.5) * 0.05;
      this.camera.rotation.z = this.roll + (Math.random() - 0.5) * 0.03;
      this.stabAcc += dt;
      if (this.stabAcc > 0.9) {
        this.stabAcc = 0;
        this.playStab();
      }
    } else {
      this.camera.rotation.z = this.roll;
    }
  }

  /** Gun held in view while carried. Rebuilt when the carried gun changes —
   *  the view-model is per-model, so reusing a stale clone shows the WRONG gun. */
  private carriedMesh: THREE.Object3D | null = null;
  private carriedGunId: string | null = null;
  private composer!: EffectComposer;
  /** Barrel + edge-weighted CA + grain. Handles are kept so resize/time can reach in. */
  private lensPass!: ShaderPass;

  /**
   * CGA render mode (T51): snap the finished frame to the 16 CGA/EGA colours, and swap the
   * paneling to the tone that folds to brown instead of light red.
   *
   * A method rather than letting the caller write `lensPass.uniforms['cga'].value`, because
   * the pass is private and because "there is a mode called cga" belongs on the renderer's
   * surface — the next mode is another method, not another uniform name reaching outside.
   *
   * ⚠ The wood swap is the one part of CGA mode that is NOT post-processing. Everything else
   * here is a uniform on the lens pass. It exists because no single albedo can fold to brown 6
   * in CGA *and* read as oak in full colour — see WOOD_TONES. The cost is that CGA mode now
   * touches a material, so it is no longer purely a screen effect; that is a deliberate trade,
   * not an oversight.
   */
  setCgaMode(on: boolean): void {
    if (this.lensPass) this.lensPass.uniforms['cga'].value = on ? 1 : 0;
    if (this.panelMat) {
      this.panelMat.map = on ? this.woodCga : this.woodShipped;
      this.panelMat.needsUpdate = true;
      this.railMat.color.setHex(on ? 0x554410 : 0x7a4020);
    }
  }

  /** Chroma boost for the CGA snap (T51). Applied only while `cga` is on. */
  setCgaChroma(v: number): void {
    if (this.lensPass) this.lensPass.uniforms['cgaChroma'].value = v;
  }

  /**
   * Drop the modern lens stack: barrel distortion, chromatic aberration and both grain
   * terms (T51). A real CGA card had none of these, and each one fights the palette snap.
   *
   * `grainChroma` has to be zeroed alongside `grain`. The shader adds `nL * grain +
   * chroma * grainChroma`, so the chroma term is independent and grain=0 alone leaves
   * residual per-channel noise at full strength.
   *
   * Deliberately separate from `setCgaMode`: the palette snap and the flat shading are two
   * different hypotheses about what reads as CGA, and evaluating them wants to see them
   * apart as well as together.
   */
  private lightBase: { exp: number; pts: Array<[THREE.PointLight, number]> } | null = null;
  /**
   * Tone-map exposure, and the ONE place it is written.
   *
   * Two things want this number: the light-test eval control above and the photo station's shutter
   * (a slow shutter is a brighter frame, which is the whole reason a slow shutter is tempting).
   * Two writers on one field is how the second one gets silently overwritten every frame — this
   * very method's comment already records that `hemi.intensity` cannot be driven from outside for
   * exactly that reason. So both are GAINS, composed here against a base captured once.
   */
  private expBase: number | null = null;
  private expTestGain = 1;
  private expPhotoGain = 1;

  private applyExposure(): void {
    if (this.expBase === null) this.expBase = this.renderer.toneMappingExposure;
    this.renderer.toneMappingExposure = this.expBase * this.expTestGain * this.expPhotoGain;
  }

  /**
   * Evaluation control (T51). Scales the fluorescents and the tone-map exposure to test
   * whether the palette's chromatic entries are reachable with more light: a lit carpet
   * pixel lands exactly on entry 14 and an unlit one on grey 8, so the open question is
   * light quantity rather than art.
   *
   * The hemisphere light is deliberately NOT scaled. `applyDoorEscalation` rewrites
   * `hemi.intensity` every frame, so anything set here is overwritten before the next
   * render; exposure carries its contribution instead. (Which also means the 0.45 in the
   * HemisphereLight constructor is dead.)
   *
   * Exposure and fluorescents are separate knobs on purpose: if only the pools grow, the
   * blocker is local light; if everything has to grow, the whites blow out first and the
   * fix is fill rather than exposure.
   */
  setLightTest(exposure: number, points: number): void {
    if (!this.lightBase) {
      const pts: Array<[THREE.PointLight, number]> = [];
      this.scene.traverse((o) => {
        const pl = o as THREE.PointLight;
        if (pl.isPointLight) pts.push([pl, pl.intensity]);
      });
      this.lightBase = { exp: this.renderer.toneMappingExposure, pts };
    }
    this.expTestGain = exposure;
    this.applyExposure();
    for (const [l, base] of this.lightBase.pts) l.intensity = base * points;
  }

  /**
   * The photo station's live look, applied while it is up and cleared when it closes.
   *
   * `gain` brightens or darkens the frame the way the shutter does (from the same stops the card's
   * meter reads, so the image and the needle cannot disagree); `defocus` and `smear` are the two
   * things the old aperture-and-exposure pair modelled and never showed on screen. Everything
   * zeroes on `false`, so the warehouse frame outside a station is untouched.
   */
  /**
   * The photo station's lens: an exposure gain and a defocus.
   *
   * THE SMEAR IS NOT AN ARGUMENT ANY MORE. It used to be two numbers the component computed from a
   * tremor magnitude — a length with no unit relation to the screen and a direction from the
   * tremor's own velocity, neither of which the player's mouse could affect. It is measured off the
   * camera now (see `trackCameraMotion`), so this takes what the STATION knows — how bright the
   * frame should be and how far out of focus — and nothing about motion.
   */
  setPhotoSim(on: boolean, gain: number, defocus: number): void {
    const u = this.lensPass.uniforms;
    u['simDefocus'].value = on ? defocus : 0;
    if (!on) u['simSmear'].value = 0;
    this.expPhotoGain = on ? gain : 1;
    this.applyExposure();
  }

  setFlatLens(on: boolean): void {
    if (!this.lensPass) return;
    const u = this.lensPass.uniforms;
    u['caStrength'].value = on ? 0 : LENS_CA;
    u['fisheye'].value = on ? 0 : LENS_FISHEYE;
    this.lensFlat = on;
    this.applyGrain();
  }

  /**
   * GRAIN, from every reason it might be off, in one place.
   *
   * Two owners now — the debug flat-lens switch and the top-tier photo station — and the moment
   * each wrote `uniforms['grain']` directly, the later one to run won. `setFlatLens(false)` would
   * have put the grain back on a digital-camera print, and opening the station would have undone a
   * debug switch. **One fact, one writer** applies to a uniform exactly as it does to a field.
   *
   * `grainChroma` goes with `grain`: zeroing the luminance term alone leaves the coloured residual,
   * which is a different artefact, not less of the same one (see the shader's own note).
   */
  private applyGrain(): void {
    if (!this.lensPass) return;
    const u = this.lensPass.uniforms;
    const off = this.lensFlat || this.photoGrainFree;
    u['grain'].value = off ? 0 : LENS_GRAIN;
    u['grainChroma'].value = off ? 0 : LENS_GRAIN_CHROMA;
  }
  /**
   * Rotate the carried gun on top of its carry pose (tickets/T69, the clean bench).
   *
   * Radians, ADDED to the pose the gun is carried in rather than replacing it — the carry pose
   * is tuned against the longest guns and measured, not eyeballed, so overwriting it to turn
   * the gun would throw that framing away every time the player let go of W. 0/0 is the pose
   * you already carry it in. Cleared by `clearCarriedTilt()` when the bench closes.
   */
  setCarriedTilt(yaw: number, pitch: number): void {
    this.carriedTilt = { yaw, pitch };
    this.applyCarriedTilt();
  }

  // ---- clean-bench supplies (T70) ----
  /**
   * What the mouse is holding at the clean bench, and the spray it puts down.
   *
   * The bench was a bench: the gun sat on a surface and A/D turned it while W/S pitched it, so
   * the player spent the minigame re-aiming a fixture and the scrubbing itself was a keypress.
   * The gun now floats in the carry pose and **the mouse IS the hand** — it carries a supply
   * prop matched to the tier the player has earned and follows their movement, and holding the
   * button puts down a spray of whatever chemical that tier actually uses.
   *
   * THREE supplies, one per rung, and the difference is COLOUR AND SPRAY SHAPE rather than a
   * stat: `CLEAN_SUPPLY_NAMES` is ['PAPER TOWELS + WATER', 'BRAKE CLEANER + RAGS', 'SOLVENTS +
   * PATCHES'], so tier 1 is a pale wet wipe with a fine mist, tier 2 an amber rag with a heavier
   * spray, tier 3 a dark solvent bottle with the widest cone. What they DO is the ladder's
   * `CLEAN_FOUL_FLOOR`; this only has to look like the thing the card names, or the card is
   * advertising a prop the player never sees.
   *
   * ⚠ Boxes and cylinders only — cones are banned project-wide. The nozzle is a cylinder and
   * the spray is a pool of small boxes, not a cone mesh.
   *
   * ⚠ ON THE OVERLAY LAYER, with the carried gun. The supplies are held in the player's hand, so
   * they are viewmodel furniture: on LAYER_OVERLAY they ride the same pass the gun does and SSAO
   * never sees them. Put them in the scene and the 0.4 m AO kernel would darken a prop held
   * 0.5 m from the camera into a black smear.
   */
  private cleanSupply: THREE.Group | null = null;
  /** Scratch for `crosshairOnSubject` — a raycast runs every frame the bench is open. */
  private cleanRaycaster = new THREE.Raycaster();
  private cleanInvMat = new THREE.Matrix4();
  private cleanRay = new THREE.Ray();
  private cleanHitPoint = new THREE.Vector3();
  private cleanAimBox = new THREE.Box3();
  /** pooled spray motes; recycled rather than allocated, because this runs every scrub frame */
  private sprayPool: THREE.Mesh[] = [];
  private sprayLive: { mesh: THREE.Mesh; vx: number; vy: number; vz: number; life: number }[] = [];

  /**
   * Show or hide the supply in the mouse's hand. `tier` is 1-based and picks the look.
   * Built lazily and then reused: the bench opens and closes many times a run.
   */
  setCleanSupply(on: boolean, tier: number): void {
    if (!on) {
      if (this.cleanSupply) this.cleanSupply.visible = false;
      // ⚠ THE LIVE MOTES TOO, not just the pool. A mote is POPPED out of the pool while it flies,
      // so hiding the pool left every airborne mote exactly where it was — frozen, and (while they
      // were camera children) welded to the view for the rest of the session. Walking out of the
      // bench mid-spray used to leave a constellation hanging in the room.
      for (const p of this.sprayLive) p.mesh.visible = false;
      for (const m of this.sprayPool) m.visible = false;
      this.sprayLive.length = 0;
      // ⚠ THE BOTTLE TOO. It is a CHILD of the group this hides, so hiding the group is enough while
      // the bench is up — but `visible` is what the next `setCleanSupply(true)` would inherit, and a
      // bottle left `false` here means the next bench opens with no bottle until F is pressed. The
      // WIPE gets the mirror-image reset for the same reason in reverse: leaving the bench mid-spray
      // would otherwise hand the next bench a hand holding nothing at all.
      if (this.cleanBottle) this.cleanBottle.visible = false;
      if (this.cleanWipe) this.cleanWipe.visible = true;
      return;
    }
    if (!this.cleanSupply) {
      const g = new THREE.Group();
      // ---- THE WIPE. At the group's origin, because the origin is what `placeCleanSupply` aims at
      // the gun. A FOLDED sheet rather than one slab: two boxes, the top one smaller and lifted, so
      // it reads as paper with an edge instead of a brick. Tilted toward the gun so the face the
      // player sees is the face doing the work.
      const wipeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
      const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.016, 0.11), wipeMat);
      sheet.position.set(0, 0, 0);
      const fold = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.013, 0.082), wipeMat);
      fold.position.set(0.008, 0.014, -0.006);
      fold.rotation.z = -0.06;
      const wipe = new THREE.Group();
      wipe.add(sheet, fold);
      wipe.rotation.x = -0.35;
      g.add(wipe);
      // ---- THE BOTTLE, off to the left and HIDDEN until F goes down. Box body plus CYLINDER
      // nozzle — cones are banned project-wide, and the shelf kit uses the same pair.
      const bottle = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.07, 0.1, 0.05),
        new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.7 }),
      );
      const nozzle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.016, 0.05, 8),
        new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.5, metalness: 0.3 }),
      );
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(0, 0.03, -0.05);
      bottle.add(body, nozzle);
      bottle.position.copy(CLEAN_BOTTLE_OFF);
      bottle.visible = false;
      g.add(bottle);
      g.layers.set(LAYER_OVERLAY);
      g.traverse(o => o.layers.set(LAYER_OVERLAY));
      this.camera.add(g);
      this.cleanSupply = g;
      // Kept by REFERENCE, not by `children[0]`: the old code did
      // `const [bodyMat] = this.cleanSupply.children as THREE.Mesh[]` and took the first child as the
      // bottle, which silently recoloured the WIPE the moment a child was prepended above it.
      this.cleanWipeMat = wipeMat;
      this.cleanBottleMat = body.material as THREE.MeshStandardMaterial;
      this.cleanBottle = bottle;
      this.cleanWipe = wipe;
    }
    const look = supplyLook(tier);
    // Same split the shelf kit uses: `body` is the bottle, `spray` is the pad/wipe. One table, so the
    // kit on the shelf cannot stock a different product to the one in the hand.
    // ⚠ Read back through locals rather than off `this` directly: the fields are assigned inside the
    // build block above, so TS cannot narrow them here, and a `!` would be a promise that the block
    // ran — which it only does on the first call.
    const wipeMat = this.cleanWipeMat;
    const bottleMat = this.cleanBottleMat;
    if (wipeMat && bottleMat) {
      wipeMat.color.setHex(look.wipe);
      bottleMat.color.setHex(look.bottle);
    }
    this.cleanSprayColor = look.spray;
    this.cleanSpraySize = look.size;
    this.cleanSupply.visible = true;
  }

  /**
   * WHICH HAND IS SHOWING ITS TOOL. "switch between the papertowel and the sprayer model based on
   * what is active (F or LMB)" — the hand used to hold both at once, which read as a hand that had
   * picked up two things and could not decide. Now the model follows the key: F is down and the
   * sprayer is what you see, everything else and the wipe is. LMB needs no case of its own because
   * the wipe IS the idle model, so "neither key" and "polishing" are the same picture.
   *
   * Driven from the bench's frame tick rather than from the key handlers, because `sprayHeld` has a
   * third writer — the reset on bench close — and a swap wired only to keydown/keyup would strand the
   * hand holding whichever tool was up when the mode ended.
   */
  setCleanHand(spraying: boolean): void {
    if (this.cleanWipe) this.cleanWipe.visible = !spraying;
    if (this.cleanBottle) this.cleanBottle.visible = spraying;
  }

  /** The bottle in the hand, shown only while F is down. Null until `setCleanSupply(true, …)`. */
  private cleanBottle: THREE.Group | null = null;
  /** The wipe, hidden while F is down — see `setCleanHand`. */
  private cleanWipe: THREE.Group | null = null;
  private cleanWipeMat: THREE.MeshStandardMaterial | null = null;
  private cleanBottleMat: THREE.MeshStandardMaterial | null = null;

  private cleanSprayColor = 0xbfd4e0;
  private cleanSpraySize = 0.012;

  /**
   * The supply shelf beside the bench, one kit per tier, built once and shown by the ladder.
   *
   * ⚠ THE SHELF SHOWS **THE CURRENT TIER'S** SUPPLIES, not all three. A shelf stocked with the two
   * kits the player cannot afford yet is an advertisement for a purchase the ladder already
   * advertises on the desk; the shelf's job is to say what THIS bench has, which is the same fact
   * the prompt names out loud. If a playtest wants the ladder visible in the room, showing all
   * three is a one-line change here and nowhere else.
   */
  private supplyKits: THREE.Group[] = [];
  private supplyKitTier = -1;

  /** Show the kit for `tier` and hide the others. Called per frame; cheap, and idempotent. */
  private syncSupplyShelf(): void {
    const tier = Math.min(3, Math.max(1, Math.round(this.cleanTierProvider?.() ?? 1)));
    // ⚠ AND NOT YET BUILT. `buildStations` runs after the first frames, and an early-out on the
    // tier alone would latch "tier 1 is showing" against an EMPTY kit list — the shelf would then
    // stay bare for the whole session with no error anywhere.
    if (tier === this.supplyKitTier && this.supplyKits.length) return;
    this.supplyKitTier = tier;
    this.supplyKits.forEach((g, i) => { g.visible = i === tier - 1; });
  }

  /**
   * Build the shelf and its three kits. Boxes and cylinders only, like everything else here.
   *
   * Stands beside the bench rather than on it (see `SHELF_X`): the kit tray that used to sit on the
   * bench top is moved to the LOWER board, and the gun gets the whole top to lie on.
   */
  private buildSupplyShelf(): void {
    const frame = new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.85 });
    const board = new THREE.MeshStandardMaterial({ color: 0x6b5335, roughness: 0.8 });
    const H = SHELF_BOARD_HIGH + 0.25;
    for (const dx of [-SHELF_W / 2 + 0.03, SHELF_W / 2 - 0.03]) {
      const up = new THREE.Mesh(new THREE.BoxGeometry(0.06, H, SHELF_D), frame);
      up.position.set(SHELF_X + dx, H / 2, SHELF_Z);
      up.castShadow = true;
      this.scene.add(up);
    }
    for (const y of [SHELF_BOARD_LOW, SHELF_BOARD_HIGH]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(SHELF_W - 0.12, 0.05, SHELF_D), board);
      b.position.set(SHELF_X, y, SHELF_Z);
      b.castShadow = true;
      b.receiveShadow = true;
      this.scene.add(b);
    }
    // The kits, one per rung, on the upper board. Each is the hand prop's silhouette stood up:
    // a bottle (box body + CYLINDER nozzle, because cones are banned) and a pad beside it.
    for (let t = 1; t <= 3; t++) {
      const look = supplyLook(t);
      const kit = new THREE.Group();
      const bottle = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.17, 0.07),
        new THREE.MeshStandardMaterial({ color: look.bottle, roughness: 0.6 }),
      );
      bottle.position.set(-0.16, 0.11, 0);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.018, 0.06, 8),
        new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.5, metalness: 0.3 }),
      );
      cap.position.set(-0.16, 0.22, 0);
      // The pad takes the WIPE colour, not the mist's: the shelf is showing the same two products the
      // hand holds, and a shelf of blue pads next to a hand of white towels is two products.
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.04, 0.12),
        new THREE.MeshStandardMaterial({ color: look.wipe, roughness: 0.9 }),
      );
      pad.position.set(0.12, 0.045, 0);
      kit.add(bottle, cap, pad);
      kit.position.set(SHELF_X, SHELF_BOARD_HIGH + 0.025, SHELF_Z);
      kit.visible = false;
      this.scene.add(kit);
      this.supplyKits.push(kit);
    }
    this.syncSupplyShelf();
  }

  /**
   * `setCleanAim` IS GONE, and its removal is the point rather than housekeeping. It took a −1..1
   * pair the component integrated from mouse deltas and mapped onto the gun's projected span, which
   * made the rag a SECOND pointer beside the crosshair: one mousemove turned the camera AND moved
   * the hand, so the gun slid one way while the rag went the other and the region under the rag
   * stopped agreeing with the part of the gun under the crosshair. The crosshair is the pointer now;
   * there is no aim number left to drift.
   */
  /**
   * Advance the mist, and put down more of it while `emitting`.
   *
   * ⚠ THE TWO HALVES ARE SEPARATE BECAUSE ONE CALLER COULD NOT BE TRUSTED WITH BOTH. Emitting and
   * advancing used to be the same call, gated on the button being held — so releasing the key
   * froze every mote in mid-air, and they hung there over the bench until the next spray pushed
   * them along or the bench closed. "Left hovering in the air" is what a particle system whose
   * ONLY clock is the emitter looks like when the emitter stops.
   *
   * So the component calls this EVERY frame the bench is open, with `emitting` false once F is up:
   * the air clears in under a second (`SPRAY_LIFE`) and the mist finishes falling where it was
   * aimed. The pool keeps it allocation-free either way.
   */
  sprayStep(dt: number, emitting: boolean): void {
    const g = this.cleanSupply;
    if (!g || !g.visible) return;
    // The nozzle's world position is read out of this matrix, and the hand is parked by the same
    // call that sprays — so without this the FIRST spray of a session fires from wherever the
    // group's matrix happened to be last written, which is the world origin.
    g.updateWorldMatrix(true, false);
    // Advance and retire what is already flying — ALWAYS, held or not.
    for (let i = this.sprayLive.length - 1; i >= 0; i--) {
      const p = this.sprayLive[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        this.sprayLive.splice(i, 1);
        continue;
      }
      p.vy -= 0.55 * dt; // a mist falls; a mist that hangs is a decal
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, p.life / SPRAY_LIFE);
    }
    // THE BOTTLE APPEARS WITH THE MIST AND GOES WITH IT. The wipe stays out either way — it is the
    // object on the gun — while the bottle is the other hand's, raised only to dispense. The motes
    // already in the air keep falling after F is up (that is the point of calling this every frame),
    // so hiding the bottle a frame early costs nothing and reads as the hand dropping.
    if (this.cleanBottle) this.cleanBottle.visible = emitting;
    if (!emitting) { this.placeCleanSupply(); return; }
    // ⚠ WHERE THE MIST COMES FROM IS A WORLD POINT, and that changed with the gun. The motes used
    // to be children of the CAMERA at a fixed camera-space offset, which was right while the whole
    // mode was head-locked — now the player AIMS with the view, and camera-space motes would swim
    // with the head instead of hanging over the bench where they were sprayed.
    //
    // So: read the nozzle's world position out of the hand's matrix, throw along the camera's
    // FORWARD (which is where the player is pointing), and drop the mote into the SCENE. It stays
    // on LAYER_OVERLAY so SSAO still cannot grey it, and the overlay pass keeps the scene depth,
    // so the bench still occludes it.
    const from = this.sprayScratch.copy(NOZZLE_TIP).applyMatrix4(g.matrixWorld);
    const dir = this.camera.getWorldDirection(this.sprayDirScratch);
    // Two motes per call, so the mist thickens with the scrub rate rather than with frame rate.
    for (let k = 0; k < 2; k++) {
      const mesh = this.sprayPool.pop() ?? this.makeSprayMote();
      if (!mesh) break;
      mesh.visible = true;
      mesh.position.copy(from);
      const s = this.cleanSpraySize * (0.6 + Math.random() * 0.8);
      mesh.scale.setScalar(s / 0.02);
      (mesh.material as THREE.MeshBasicMaterial).color.setHex(this.cleanSprayColor);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 1;
      const speed = 1.5 + Math.random() * 0.8;
      this.sprayLive.push({
        mesh,
        vx: dir.x * speed + (Math.random() - 0.5) * 0.25,
        vy: dir.y * speed + (Math.random() - 0.5) * 0.25,
        vz: dir.z * speed + (Math.random() - 0.5) * 0.25,
        life: SPRAY_LIFE * (0.7 + Math.random() * 0.6),
      });
    }
    // Keep the supply itself parked where the mouse put it. Called here too so the prop is never
    // one frame behind the spray it is producing.
    this.placeCleanSupply();
  }

  /**
   * Scratch vectors for the spray, because this runs twice a frame and `localToWorld` allocates.
   * Both are private to the mist; nothing else reads them.
   */
  private sprayScratch = new THREE.Vector3();
  private sprayDirScratch = new THREE.Vector3();

  private makeSprayMote(): THREE.Mesh | null {
    if (this.sprayPool.length + this.sprayLive.length > 90) return null;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.02, 0.02),
      new THREE.MeshBasicMaterial({ color: 0xbfd4e0, transparent: true, opacity: 1 }),
    );
    m.layers.set(LAYER_OVERLAY);
    // THE SCENE, not the camera — see the note in `sprayStep`. A pooled mote is recycled, so the
    // one it was parented to is never re-parented; it is created here, once, in world space.
    this.scene.add(m);
    this.sprayPool.push(m);
    return m;
  }

  /**
   * Park the supply in front of the camera at the aim point.
   *
   * ⚠ THE REST POSITION IS THE CROSSHAIR, not below it, and the reason is a MEASUREMENT. The clean
   * card is a bottom-centre panel spanning y 433..705 of an 820 px frame; a hand parked at the old
   * `y - 0.1` projected to **y 507 — inside the card** — so the bottle the player is supposed to be
   * holding was drawn behind an opaque panel and the whole "the mouse is the hand" idea was
   * invisible. Only the mist showed, and only because it drifts.
   *
   * At the crosshair the hand is over the gun on the bench, which is where a hand cleaning a gun
   * belongs, and `aim` still carries the mouse's travel around that rest.
   *
   * ⚠ **THE REST IS DEAD ON THE CROSSHAIR, and the old +0.11 to the right was wrong (2026-12-29).**
   * It was put there so a bottle would not hide the gun it was pointing at, on the theory that the
   * crosshair belonged to the gun. Measured, both halves of that are off: `aimAtCleanSubject()` puts
   * the gun on the crosshair EXACTLY (640, 410 of 1280×820, from the interact point — the aim is a
   * snap, not an ease), and the +0.11 put the hand at 747 — **107 px beside the thing being cleaned**,
   * while the mouse only ever moved it around a rest that was already wrong. And the hiding it was
   * avoiding does not happen: at 0.55 m the prop is ~80 px across against a gun that spans ~400 px,
   * so a centred bottle covers a fifth of it. The offset bought a misalignment and paid for it with
   * the one thing the player is steering.
   */
  private placeCleanSupply(): void {
    const g = this.cleanSupply;
    if (!g) return;
    // ⚠ THE RAG IS PARKED ON THE CROSSHAIR AND DOES NOT TRACK ANYTHING (2026-12-29). It used to be
    // mapped across the gun's projected span from a separate `cleanAim` that the component integrated
    // out of mouse deltas — a second pointer next to the real one. The crosshair is the pointer now
    // (see `crosshairOnSubject` and `SCRUB_TICKS_PER_SEC`), so the hand sits where the view points and
    // the only thing that moves it is the player's head. `CLEAN_BOTTLE_OFF` hangs the bottle off this
    // same frame, so both hands travel together.
    //
    // The small down-and-right nudge is NOT the old +0.11 misalignment: that one moved the hand 107 px
    // off the subject while the aim was still mouse-driven. This is a few pixels of camera space so
    // the `+` stays readable on top of the towel instead of being lost in it — the DOM crosshair
    // paints over the canvas, but a `+` centred on a white sheet has no contrast against it.
    const d = 0.55;
    const halfH = d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const halfW = halfH * this.camera.aspect;
    g.position.set(0.06 * halfW, -0.1 * halfH, -d);
  }

  /**
   * The subject's fouling box, cached by gun id (T77).
   *
   * ⚠ THE BOX IS CACHED AND THE PROJECTION IS NOT. A gun lying on the bench does not move, so
   * `setFromObject` — which walks every mesh and vertex in the group — runs once per subject. The
   * CAMERA does move: the eye eases to its working height after the bench opens, and a span cached
   * from mid-ease is wrong by a quarter of the frame. Measured, that left the rag a quarter-screen
   * away from the part the card named, which is the one failure this whole feature cannot have.
   */
  private cleanBox: { id: string; box: THREE.Box3 } | null = null;

  private subjectBox(id: string): THREE.Box3 | null {
    if (this.cleanBox?.id === id) return this.cleanBox.box;
    const group = this.gunMeshes.get(id);
    if (!group || !group.visible) return null;
    // ⚠ THE COLLIDER'S HALF-EXTENTS, NOT `setFromObject(group)` (T77). Measured on a Mossberg at the
    // bench, the group's own box came back 1.97 x 1.20 x 0.10 m — nearly two metres long and, worse,
    // OVER A METRE TALL for a gun lying flat. `makeGunProp` already measures the real GLB once and
    // records it in `gunColliders`, and that measurement is of the gun alone; the group box is of
    // whatever else has ridden into the group since, which the pose code warns about in as many words.
    const half = this.gunColliders.get(id);
    if (!half) return null;
    const box = new THREE.Box3(
      new THREE.Vector3(-half[0], -half[1], -half[2]),
      new THREE.Vector3(half[0], half[1], half[2]),
    );
    this.cleanBox = { id, box };
    return box;
  }

  /**
   * Where the subject's two ends land across the view, in NDC x, and which end is the muzzle (T77).
   *
   * ⚠ A FIXED TRAVEL CANNOT SERVE EVERY GUN. The rag used to move ±0.22 world units whatever it was
   * pointed at, and a gun is anything from a 0.12 m pistol to a 1.07 m Mossberg: the same number sent
   * the rag clean off a pistol and left it barely past the middle of a shotgun. Per-region fouling
   * needs the rag to REACH every third of the gun, so the travel is the gun's own projected span.
   */
  private measureCleanSpan(): { lo: number; hi: number; muzzleIsHi: boolean } | null {
    const id = this.cleanSubjectId;
    if (!id) return null;
    const group = this.gunMeshes.get(id);
    const box = this.subjectBox(id);
    if (!group || !box) return null;
    const e = group.matrixWorld.elements;
    // Column-major: e[0..2] is the group's local X axis in world space. A gun's muzzle is its local
    // +X and which way that points on screen depends on where the player stood, so it is READ rather
    // than typed — screen-right is world −X for a camera looking north.
    const xAxis = new THREE.Vector3(e[0], e[1], e[2]);
    if (xAxis.lengthSq() < 1e-9) return null;
    xAxis.normalize();
    // ⚠ THE BOX'S OWN ENDS, NOT THE GROUP'S POSITION ± HALF ITS LENGTH. `makeGunProp` snaps every
    // model so its bbox UNDERSIDE sits at the group origin, so the origin is not the middle of the
    // gun: a Mossberg lying along +X has a box running 0..1.07 with the origin at 0, and
    // `position ± half` invented ends at ∓0.535 — one off the back of the receiver, the other out
    // past the muzzle. Measured, that reported the middle of the gun as its muzzle.
    // ⚠ WHICH END IS THE MUZZLE COMES FROM THE AXIS, not from the box: whichever end the axis points
    // toward is the muzzle. Reading it off `box.max` would swap the two on every gun whose muzzle
    // points at −X.
    const forward = xAxis.x >= 0;
    const v = new THREE.Vector3();
    const endNdc = (x: number): number => {
      v.set(x, group.position.y, group.position.z).project(this.camera);
      return v.x;
    };
    const muzzle = endNdc(forward ? box.max.x : box.min.x);
    const stock = endNdc(forward ? box.min.x : box.max.x);
    const lo = Math.min(muzzle, stock);
    const hi = Math.max(muzzle, stock);
    if (hi - lo < 1e-6) return null;
    return { lo, hi, muzzleIsHi: muzzle > stock };
  }

  /**
   * Which third of the gun the rag is over right now (T77).
   *
   * Front, middle, rear along the gun's length: the aim's −1..1 spans the whole subject, so the outer
   * thirds are the ends. Null when there is no subject to place a rag against, which the caller has to
   * treat as "nowhere" rather than as the middle.
   */
  cleanRegionAt(): FoulRegion | null {
    const hit = this.crosshairOnSubject();
    return hit ? hit.region : null;
  }

  /**
   * Which third of the subject the CROSSHAIR is over, and where on it — or null when the crosshair is
   * not on the subject at all.
   *
   * ⚠ THE HIT IS AGAINST THE MESHES, NOT AGAINST `subjectBox()` — and that first attempt was measurably
   * wrong. `subjectBox` builds a box of the collider's half-extents CENTRED ON THE ORIGIN, but
   * `makeGunProp` snaps every model so its bbox UNDERSIDE sits at the group origin (the same fact that
   * buried the staged guns a metre under the palette floor). So that box is offset from the gun it is
   * meant to describe: a crosshair ray aimed dead at the middle of the receiver missed it, and the
   * sweep read `null` at yaw 0, ±0.15 and ±0.3 and only found the gun at ±0.5 — the two extremes, where
   * the offset box happened to overlap. A box built from half-extents cannot describe geometry that
   * does not straddle its origin.
   *
   * So: raycast the group's real meshes, then read the hit's LOCAL x against `gunLocalX`, which is the
   * GLB's own measured extent (minX/MaxX, recorded before the group is rotated or scaled) rather than
   * a centred guess. A gun's muzzle is its local +X, so `t` near 1 is the muzzle and no sign rule or
   * `muzzleIsHi` flag is needed — the old path projected the gun's two ends to NDC and mapped a
   * separate `cleanAim` number onto them, which is how the rag ended up driven by a coordinate the
   * crosshair knows nothing about (see `SCRUB_TICKS_PER_SEC`).
   *
   * Null is a real answer and the caller must treat it as "nowhere": the crosshair off the gun buys
   * nothing rather than falling back to the middle.
   */
  crosshairOnSubject(): { region: FoulRegion; point: THREE.Vector3 } | null {
    const id = this.cleanSubjectId;
    if (!id) return null;
    const group = this.gunMeshes.get(id);
    if (!group || !group.visible) return null;
    group.updateWorldMatrix(true, false);
    this.cleanRaycaster.setFromCamera(CROSSHAIR_NDC, this.camera);
    const hits = this.cleanRaycaster.intersectObject(group, true);
    const ext = this.gunLocalX.get(id);
    const lo = ext?.minX ?? -0.02;
    const hi = ext?.maxX ?? 0.02;
    let lx: number;
    let world: THREE.Vector3;
    if (hits.length) {
      // On the gun: exact. Local x of the first thing the crosshair actually touched.
      const inv = this.cleanInvMat.copy(group.matrixWorld).invert();
      lx = this.cleanHitPoint.copy(hits[0].point).applyMatrix4(inv).x;
      world = hits[0].point;
    } else {
      // ⚠ NEAR, NOT ON — `CLEAN_AIM_RADIUS` of slack, or nothing. The gun's own measured x extent
      // inflated by the radius, and y/z from the collider's half-extents inflated by the same. The ray
      // is pushed into the gun's frame so the volume follows the gun's orientation instead of being an
      // axis-aligned world box that would read as generous on one side and strict on the other.
      // `applyMatrix4` for the origin (it carries translation), `transformDirection` for the direction
      // (it drops translation and re-normalises) — `applyMatrix4` on a direction would bend it.
      const half = this.gunColliders.get(id);
      const hy = (half?.[1] ?? 0.02) + CLEAN_AIM_RADIUS;
      const hz = (half?.[2] ?? 0.02) + CLEAN_AIM_RADIUS;
      const inv = this.cleanInvMat.copy(group.matrixWorld).invert();
      this.cleanRay.origin.copy(this.cleanRaycaster.ray.origin).applyMatrix4(inv);
      this.cleanRay.direction.copy(this.cleanRaycaster.ray.direction).transformDirection(inv);
      this.cleanAimBox.min.set(lo - CLEAN_AIM_RADIUS, -hy, -hz);
      this.cleanAimBox.max.set(hi + CLEAN_AIM_RADIUS, hy, hz);
      const hit = this.cleanRay.intersectBox(this.cleanAimBox, this.cleanHitPoint);
      if (!hit) return null; // outside the slack too — the button does nothing
      lx = hit.x;
      world = this.cleanHitPoint.clone().applyMatrix4(group.matrixWorld);
    }
    // 0 at the stock end, 1 at the muzzle end — the gun's own length, not a centred box. Clamped, so a
    // hit inside the slack past an end still reads as that end rather than falling off the scale.
    const t = Math.min(1, Math.max(0, (lx - lo) / Math.max(1e-6, hi - lo)));
    const region: FoulRegion = t > 2 / 3 ? 'muzzle' : t < 1 / 3 ? 'stock' : 'action';
    return { region, point: world.clone() };
  }

  /**
   * The bench's readout of where the subject's ends are and where the rag is (T77). Probe surface,
   * for the reason `doorTarget()` exists: "the rag is on the wrong end" is otherwise untestable, since
   * the claim is about a screen position and a region name agreeing.
   */
  /**
   * Every staged gun's world AABB against the gaylord it is supposed to be inside (T77).
   *
   * ⚠ A clipping check needs three things this does on purpose, because each one has been got wrong
   * before. **(1) It grades EVERY solid, not a hand-picked list** — a check over the obstacles you
   * remembered grades only those. **(2) It reports a SIGNED overrun per axis rather than a boolean**,
   * so a gun that pokes 2 cm through a wall reads differently from one that is 2 m out, and the
   * first failure of a pass is diagnosable instead of just red. **(3) The top is EXCLUDED from the
   * side test on purpose:** a staged gun stands with its muzzle at +Y and leaning over the rim is the
   * designed look ("a loaded box reads as loaded from across the room"), so a check that graded Y
   * against the rim would report the intended design as a bug.
   */
  debugStaging(): Record<string, unknown> | null {
    const innerHalfW = (GAYLORD_DIMS.w / 2 - GAYLORD_DIMS.wall) * STAGING_SCALE;
    const innerHalfD = (GAYLORD_DIMS.d / 2 - GAYLORD_DIMS.wall) * STAGING_SCALE;
    const floorY = PALLET_DIMS.h * STAGING_SCALE;
    const rimY = (PALLET_DIMS.h + GAYLORD_DIMS.h - GAYLORD_DIMS.wall) * STAGING_SCALE;
    const want = Math.min(STAGING_SLOTS, palettesEarned(this.lastState?.accounts.savings ?? 0));
    const boxes = [];
    for (let i = 0; i < want; i++) {
      const cx = stagingCenterX(i);
      boxes.push({ i, cx, x0: cx - innerHalfW, x1: cx + innerHalfW,
        z0: STAGING_ROW_Z - innerHalfD, z1: STAGING_ROW_Z + innerHalfD, floorY, rimY });
    }
    const guns = [];
    for (const g of this.lastState?.guns ?? []) {
      if (!g.staged) continue;
      const group = this.gunMeshes.get(g.id);
      if (!group) continue;
      // ⚠ UNION THE VISIBLE CHILDREN'S BOXES, NOT `setFromObject(group)` (T77). Two wrong
      // measurements in a row, and the second was worse than the first because it looked plausible.
      //
      // `setFromObject(group)` swallowed an INVISIBLE mesh-free child and reported every staged gun
      // as through a wall — 30 of 30 — which is an artefact, not a scene defect, and would have sent
      // someone hunting a bug that is never rendered.
      //
      // Walking the meshes by hand and unioning `geometry.boundingBox` applied to `matrixWorld` was
      // ALSO wrong: a 0.16 m pistol measured 2.74 m, with an identical y range on every gun in the
      // box. Per-child `setFromObject` — the only form checked against a known model — puts that same
      // pistol at 0.18 × 0.25 × 0.19 m, which is what it is. So the group is unioned one visible
      // child at a time, and nothing else.
      const box = new THREE.Box3();
      for (const c of group.children) {
        if (!c.visible) continue;
        const cb = new THREE.Box3().setFromObject(c);
        if (!cb.isEmpty()) box.union(cb);
      }
      if (box.isEmpty()) continue;
      // Which box it is in, by centre — the same arithmetic `stageGun` used to pick the slot.
      let bi = 0, best = Infinity;
      for (const b of boxes) { const d = Math.abs(g.x - b.cx); if (d < best) { best = d; bi = b.i; } }
      const b = boxes[bi];
      if (!b) continue;
      // ⚠ Signed, in the direction that matters: how far the gun reaches PAST a wall. `lo - v0`
      // is positive only when the gun's low side is BELOW the low wall. The first version wrote
      // `v0 - lo`, which is positive when the gun is comfortably INSIDE — so every gun in the box
      // read as clipped by roughly the box's own half-width, 30 of 30, and the negative control
      // "passed" by moving a gun further out of a number that was already wrong. Same family as the
      // NaN-burial probe: a comparison that cannot be false proves nothing.
      const over = (lo: number, hi: number, v0: number, v1: number): number =>
        Math.max(lo - v0, v1 - hi, 0);
      guns.push({
        id: g.id, contentId: g.contentId, box: bi,
        // The group's own transform, so a reading that disagrees with `g.x` is diagnosable rather
        // than mysterious. A clipping probe that cannot say WHERE the thing it measured is cannot
        // tell a clip from a stale frame.
        grp: [group.position.x, group.position.y, group.position.z],
        gunXyz: [g.x, g.y ?? 0, g.z],
        rot: [group.rotation.x, group.rotation.y, group.rotation.z],
        kids: group.children.map(c => {
          const kb = new THREE.Box3().setFromObject(c);
          return {
            name: c.name || '(unnamed)', type: c.type, visible: c.visible,
            local: [c.position.x, c.position.y, c.position.z],
            world: kb.isEmpty() ? null : [kb.min.x, kb.min.y, kb.min.z, kb.max.x, kb.max.y, kb.max.z],
            meshes: (() => { let n = 0; c.traverse(o => { if ((o as THREE.Mesh).isMesh) n++; }); return n; })(),
          };
        }),
        aabb: [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z],
        collider: this.gunColliders.get(g.id) ?? null,
        // SIGNED overrun: positive = outside that wall, 0 = inside it.
        clipX: over(b.x0, b.x1, box.min.x, box.max.x),
        clipZ: over(b.z0, b.z1, box.min.z, box.max.z),
        // ⚠ Written straight, not through `over()`. The first version routed this through
        // `over(-Infinity, floorY, min.y, min.y)`, which is `max(+Infinity, …, 0)` and so is ALWAYS
        // Infinity — the `=== 0` test beside it was therefore always false and the field was a
        // permanent 0. It reported "below the box floor: 0" while every long gun in the box sank
        // half its length into the palette. A guard that cannot fail is not a guard.
        clipFloor: box.min.y < b.floorY ? b.floorY - box.min.y : 0,
        pokeTop: box.max.y - b.rimY,
      });
    }
    return { palettes: want, boxes, guns };
  }

  debugCleanSpan(): Record<string, unknown> | null {
    const span = this.measureCleanSpan();
    const id = this.cleanSubjectId;
    if (!span || !id) return null;
    const group = this.gunMeshes.get(id);
    const box = this.subjectBox(id);
    if (!group || !box) return null;
    const e = group.matrixWorld.elements;
    const xAxis = new THREE.Vector3(e[0], e[1], e[2]).normalize();
    const forward = xAxis.x >= 0;
    const v = new THREE.Vector3(
      forward ? box.max.x : box.min.x, group.position.y, group.position.z,
    ).project(this.camera);
    const halfW = 0.55 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * this.camera.aspect;
    return {
      lo: span.lo, hi: span.hi, muzzleIsHi: span.muzzleIsHi, muzzleNdc: v.x,
      ragNdc: this.cleanSupply ? this.cleanSupply.position.x / halfW : NaN,
      region: this.cleanRegionAt(),
      boxMin: [box.min.x, box.min.y, box.min.z],
      boxMax: [box.max.x, box.max.y, box.max.z],
      camPos: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      fov: this.camera.fov, aspect: this.camera.aspect,
    };
  }

  clearCarriedTilt(): void {
    this.carriedTilt = null;
    this.applyCarriedTilt();
  }

  private carriedTilt: { yaw: number; pitch: number } | null = null;

  private applyCarriedTilt(): void {
    if (!this.carriedMesh) return;
    const t = this.carriedTilt;
    this.carriedMesh.rotation.set(
      CARRY_POSE[0] + (t?.pitch ?? 0),
      CARRY_POSE[1] + (t?.yaw ?? 0),
      CARRY_POSE[2],
    );
  }

  /** Renders LAYER_OVERLAY after SSAO; rides the main camera as its child. */
  private overlayCam!: THREE.PerspectiveCamera;

  // ---- placeholder gun models (Blender GLBs; see references/blender-asset-builders.py) ----
  /**
   * Resolved gun models, keyed by catalog `glb` stem (T38). The three placeholder
   * families are loaded under their family name too, so a legacy gun with no catalog
   * entry — or one whose GLB failed to fetch — still draws something.
   */
  private gunGlbs = new Map<string, THREE.Group>();
  /** Per-gun physics half-extents, measured from the resolved GLB (T38). */
  private gunColliders = new Map<string, [number, number, number]>();
  /**
   * Per-gun LOCAL x extent, measured before any rotation or scale. The upright pose inside a palette
   * needs it; nothing else does.
   *
   * `makeGunProp` snaps a gun so its origin sits at the bbox UNDERSIDE, because that is where a gun
   * LYING on the floor meets it. Standing one up with `rotation.z = PI/2` then swings the whole
   * length about that origin — local +x becomes world +y — so half the gun ends up BELOW the origin.
   */
  private gunLocalX = new Map<string, {
    minX: number; maxX: number;
    minY: number; maxY: number;
    minZ: number; maxZ: number;
  }>();
  /** Per-gun fouling presentation state: base colours, and the stage last applied. */
  private foulingStageOf = new Map<string, number>();
  /** T47 rust nodules + stink layer, per gun. See `ensureDressing`. */
  private dressings = new Map<string, FoulingDressing>();
  /** Shared, built once on first use — never per gun. */
  private noduleGeo: THREE.IcosahedronGeometry | null = null;
  private stinkAuraTex: THREE.Texture | null = null;
  private glbsReady = false;
  /** Storage holster model (T37); null until the GLB lands or if it 404s. */
  private holsterGlb: THREE.Group | null = null;

  /**
   * T68 staging furniture and rats. Same "null until the GLB lands" contract as the holster: a
   * box fallback keeps the scene readable while a file is missing or still loading, and the
   * props are rebuilt once it arrives rather than being stranded as boxes.
   */
  private paletteGlb: THREE.Group | null = null;
  private gaylordGlb: THREE.Group | null = null;
  private ratGlb: THREE.Group | null = null;
  /** One entry per palette actually drawn, keyed by index — NOT by gun id. */
  private stagingMeshes: THREE.Object3D[] = [];
  /**
   * One collision-only AABB per gaylord — the boxes stand 1.35 m tall and the player walked
   * straight through the staging row like fog. Owned by `syncStagingBoxes`, which rebuilds the
   * whole set from the box COUNT rather than growing it alongside the meshes.
   */
  private stagingBoxes: WallBox[] = [];
  /** The box count `stagingBoxes` was last built for; -1 until the first build. */
  private stagingBoxWant = -1;
  private ratMeshes = new Map<string, THREE.Object3D>();
  private carriedPkgMesh: THREE.Mesh | null = null;
  private syncCarried(state: GameState): void {
    // crate held in view (T05) — mutually exclusive with the gun view-model
    const carriedPkg = state.packages.find(p => p.carried);
    if (!carriedPkg) {
      if (this.carriedPkgMesh) this.carriedPkgMesh.visible = false;
    } else {
      if (!this.carriedPkgMesh) {
        this.carriedPkgMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.4, 0.32, 0.4),
          new THREE.MeshStandardMaterial({ color: 0x9a7b4f, roughness: 0.95 })
        );
        this.camera.add(this.carriedPkgMesh);
        this.carriedPkgMesh.position.set(0.3, -0.3, -0.6);
        this.carriedPkgMesh.rotation.set(0.1, -0.25, 0.05);
      }
      this.carriedPkgMesh.visible = true;
    }
    const carried = state.guns.find(g => g.carried);
    if (!carried) {
      if (this.carriedMesh) this.carriedMesh.visible = false;
      return;
    }
    // A station's gun is ON ITS SURFACE, so it is not in the hand either. Both would be the same
    // gun drawn twice, once at arm's length over the very frame the player is aiming at.
    if (carried.id === this.photoSubjectId || carried.id === this.cleanSubjectId) {
      if (this.carriedMesh) this.carriedMesh.visible = false;
      return;
    }
    // T38: resolve the REAL model by catalog id. This keyed on `carried.model`, which is
    // the PLACEHOLDER family, so every gun was carried in its family's grey box — picking
    // up a Mosin-Nagant showed the AR-15 placeholder in hand while the label read
    // "MOSIN-NAGANT". Falls back to the family GLB for a legacy gun or a failed fetch.
    const stem = this.catalogStem(carried);
    const glbKey = this.glbsReady
      ? (this.gunGlbs.has(stem) ? stem : (this.gunGlbs.has(carried.model ?? 'rifle') ? carried.model ?? 'rifle' : null))
      : null;
    // Rebuild when the SOURCE changes, not just when the gun does. GLBs take several
    // seconds to arrive, so a gun picked up during that window used to keep its grey box
    // for the rest of the session — the cache only compared ids, so it never upgraded.
    const want = glbKey ? `${carried.id}@${glbKey}` : `${carried.id}@box`;
    if (this.carriedMesh && this.carriedGunId !== want) {
      this.camera.remove(this.carriedMesh);
      // materials are per-instance clones (safe to dispose); geometry is SHARED
      // with the source GLB — never dispose it here.
      this.carriedMesh.traverse(o => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.Material).dispose();
      });
      this.carriedMesh = null;
    }
    if (!this.carriedMesh) {
      const glb = glbKey ? this.gunGlbs.get(glbKey) : undefined;
      if (glb) {
        const clone = glb.clone(true);
        // clone the materials so the fouling tint never leaks into the shared GLB
        this.cloneGunMaterials(clone);
        // Same scale as the prop on the floor (T46). This used to shrink the gun to fit
        // the frame, which made a Mosin feel tiny and awkward in hand; the user would
        // rather a long gun run off screen than be miniature.
        clone.scale.setScalar(GUN_SCALE);
        this.carriedMesh = clone;
      } else {
        this.carriedMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.5, 0.09, 0.14),
          new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.7, roughness: 0.35 })
        );
      }
      this.carriedGunId = want;
      this.camera.add(this.carriedMesh);
      // Viewmodel framing (T46). The old (0.28, -0.22, -0.55) put a 1.07 m Mossberg at
      // screen x 0.53..1.13 — a sixth of it off the right edge, floating mid-screen and
      // reading as detached chunks against a bright wall rather than a gun in hand. This
      // pose keeps every catalog gun fully in frame, anchored low-right, with the yaw
      // foreshortening the length so long guns stop dominating the view.
      // Tuned against the longest guns; measured, not eyeballed (see /tmp/vmframe.mjs).
      this.carriedMesh.position.set(0.26, -0.36, -0.72);
      this.applyCarriedTilt();
      // out of the SSAO pass — see LAYER_OVERLAY. set() does not cascade, so walk it.
      this.carriedMesh.traverse(o => o.layers.set(LAYER_OVERLAY));
    }
    this.carriedMesh.visible = true;
    // same per-material fouling as the world props — the carried gun is the one the player
    // stares at for whole shifts, so it must agree with the same gun on the floor.
    this.tintGunFouling(this.carriedMesh, carried);
    // ...and the same rust nodules and stink. A carried gun with no nodules would be the
    // one gun in the game that visibly contradicts the tint next to it.
    this.applyDressing(`${carried.id}@carried`, glbKey ?? 'box', this.carriedMesh, carried);
  }

  /**
   * Trading desk in the office (T02) — the 3D↔2D transition anchor.
   *
   * Deliberately period-correct: a **beige CRT, a yellowed tower and a keyboard, and
   * no mouse**. The trading UI is an 80×25 text terminal driven entirely from the
   * keyboard, so a mouse on the desk would contradict what the player is actually
   * using. The tower also sells that the machine is old — the modern view is meant to
   * read as the *upgrade*, not the baseline.
   *
   * "Yellowed" is the point: 90s ABS plastic goes amber with age, so the beige is
   * pushed warm rather than clean.
   */
  /**
   * The trading desk and everything on it, built into ONE group in local coordinates that
   * match the old world offsets (local z = −0.14 is the CRT's old north-side placement).
   * The group carries the position and the yaw, so turning the desk around is a rotation
   * rather than negating a dozen hand-written offsets — and moving it again is one constant.
   *
   * `DESK_YAW` is π: the desk was jammed against the north wall with the typist's side
   * facing into the room. Once it stands in the middle of the office it faces the other way,
   * so the CRT backs onto the room and the chair looks toward the door. `DESK_INTERACT`
   * moved with it — that anchor is the 3D↔2D trading transition (T02) and it has to stay on
   * the side a person actually sits.
   */
  private buildDesk(): void {
    const [dx, dz] = DESK_POS;
    const g = new THREE.Group();
    g.position.set(dx, 0, dz);
    g.rotation.y = DESK_YAW;
    g.name = 'desk';
    this.scene.add(g);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b5335, roughness: 0.8 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.9), woodMat);
    top.position.set(0, 0.75, 0);
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);
    for (const lx of [-1.0, 1.0]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.75, 0.8), woodMat);
      leg.position.set(lx, 0.375, 0);
      g.add(leg);
    }

    // Aged beige shell, shared by CRT, tower and keyboard so they read as one set.
    const shell = new THREE.MeshStandardMaterial({ color: 0xcfc09a, roughness: 0.85 });
    const shellDark = new THREE.MeshStandardMaterial({ color: 0xb5a681, roughness: 0.9 });
    const slotMat = new THREE.MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.7 });

    const deskSurface = 0.79; // desk top centre 0.75 + half of 0.08

    // ---- CRT: deep body + tapered tube, not a flat panel ----
    const crtZ = -0.14;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.42, 0.36), shell);
    body.position.set(0, deskSurface + 0.21, crtZ);
    body.castShadow = true;
    g.add(body);
    // The tube bulges behind the bezel; a second smaller box reads as that taper.
    const taper = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.34, 0.14), shellDark);
    taper.position.set(0, deskSurface + 0.20, crtZ - 0.25);
    taper.castShadow = true;
    g.add(taper);

    // Screen: recessed dark glass with a phosphor plane on top.
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.32, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x0b0f12, roughness: 0.25 })
    );
    glass.position.set(0, deskSurface + 0.22, crtZ + 0.185);
    g.add(glass);
    // Screen: OFF. The geometry stays — the phosphor plane is what reads as a switched-off
    // tube rather than a hole in the bezel — but nothing emits. A lit CRT in the office was
    // reading as a working terminal in a building nobody is working in, and in CGA mode it was
    // a bright rectangle snapping to a palette entry, which is the one thing in the room
    // that cannot be mistaken for furniture.
    const phosphor = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.28),
      new THREE.MeshStandardMaterial({
        color: 0x05090a,
        roughness: 0.35,
        // crtScreenTexture() is still built and still the emissiveMap: the screen is off, not
        // deleted, and lighting it again is one emissiveIntensity back.
        emissive: 0xffffff,
        emissiveMap: this.crtScreenTexture(),
        emissiveIntensity: 0,
      })
    );
    phosphor.position.set(0, deskSurface + 0.22, crtZ + 0.197);
    g.add(phosphor);

    // Power LED, bottom-right of the bezel — off with the screen. A lit LED beside a dead tube
    // reads as a bug rather than as standby.
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.016, 0.01),
      new THREE.MeshStandardMaterial({ color: 0x0d3320, emissive: 0x35ff8a, emissiveIntensity: 0 })
    );
    led.position.set(0.21, deskSurface + 0.045, crtZ + 0.186);
    g.add(led);

    // ---- keyboard: slab + keycap field. No mouse anywhere. ----
    const kb = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.022, 0.17), shell);
    kb.position.set(0, deskSurface + 0.011, 0.17);
    kb.rotation.x = -0.05; // keys slope away from the typist, back edge lower
    kb.castShadow = true;
    g.add(kb);
    const keys = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.135),
      new THREE.MeshStandardMaterial({ map: this.keycapTexture(), roughness: 0.85 })
    );
    keys.rotation.x = -Math.PI / 2 - 0.05;
    keys.position.set(0, deskSurface + 0.0235, 0.17);
    g.add(keys);

    // ---- tower: yellowed, on the floor beside the desk ----
    const twX = 1.35;
    const twZ = -0.05;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.46, 0.44), shell);
    tower.position.set(twX, 0.23, twZ);
    tower.castShadow = true;
    tower.receiveShadow = true;
    g.add(tower);
    // Recessed front panel
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.42, 0.02), shellDark);
    panel.position.set(twX, 0.23, twZ + 0.225);
    g.add(panel);
    // Two floppy drives
    for (let i = 0; i < 2; i++) {
      const drive = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.028, 0.012), slotMat);
      drive.position.set(twX, 0.36 - i * 0.055, twZ + 0.235);
      g.add(drive);
    }
    // Power button + activity LED
    const pwr = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.012), shellDark);
    pwr.position.set(twX - 0.05, 0.09, twZ + 0.235);
    g.add(pwr);
    const tLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.014, 0.01),
      new THREE.MeshStandardMaterial({ color: 0x331111, emissive: 0xff3b30, emissiveIntensity: 1.2 })
    );
    tLed.position.set(twX + 0.05, 0.09, twZ + 0.235);
    g.add(tLed);
    // Side vent slots
    for (let i = 0; i < 5; i++) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.3), slotMat);
      vent.position.set(twX + 0.112, 0.3 - i * 0.022, twZ - 0.02);
      g.add(vent);
    }

    // ---- power cables ----
    //
    // ⚠ "Boxes, not a swept tube" is a constraint on the PRIMITIVE VOCABULARY, not on the
    // SHAPE. The first two attempts read the constraint as "one straight box per run" and
    // came out looking like scaffolding: taut rigid rods crossing open air with sharp kinks
    // at the ends. The user called that unnatural twice, and both times the endpoints were
    // fine — it was that nothing drooped. A real cord sags, so each run is now a CHAIN of
    // short boxes following a parabola, which is still every face flat and still no curve
    // primitive, and reads as a cable.
    //
    // `sags[i]` is the droop of leg i, in metres, at its midpoint — zero at both ends, so
    // the chain stays continuous through a waypoint. It is per-leg rather than derived from
    // span because the same cable runs over the desktop (no droop, it is lying down) and
    // through open air (droop), and a span-derived sag buries the desktop leg in the desk.
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.95 });
    const CABLE_T = 0.017;
    type P3 = [number, number, number];

    /**
     * One drooping cord, built as a chain of short boxes and merged into a single mesh.
     *
     * Two things the previous versions got wrong, both about SHAPE rather than connectivity:
     *
     *  1. **It did not droop.** A cord hangs; a straight taut box reads as a rod or a
     *     scaffolding strut. Each leg is densified and pushed down by a parabola that is zero
     *     at both ends and `sags[i]` at its middle, so the chain stays continuous through a
     *     waypoint. The sag is per-leg rather than derived from span because the same cable
     *     lies along the desktop in one place (no droop, or it sinks into the top) and hangs
     *     through open air in another.
     *  2. **Every corner was a hard kink** — measured at 47° and 64° on the monitor run. Two
     *     Chaikin passes round them. Chaikin rather than Catmull-Rom on purpose: it only ever
     *     cuts corners INSIDE the control polygon, so it cannot overshoot into the desktop the
     *     way a spline tensioned through the same points could. The first and last point are
     *     carried through unchanged, which is what keeps both ends landing on the objects they
     *     are supposed to plug into.
     *
     * Merged because rounding the corners costs segment count — ~60 boxes a run — and this is
     * a static prop that would otherwise be three runs' worth of extra draw calls every frame.
     */
    const cable = (run: string, pts: P3[], sags: number[]) => {
      // 1. dense, drooping polyline
      const dense: P3[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const span = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const n = Math.max(2, Math.ceil(span / 0.05));
        const sag = sags[i] ?? 0;
        for (let j = i === 0 ? 0 : 1; j <= n; j++) {
          const u = j / n;
          dense.push([
            a[0] + (b[0] - a[0]) * u,
            a[1] + (b[1] - a[1]) * u - 4 * sag * u * (1 - u),
            a[2] + (b[2] - a[2]) * u,
          ]);
        }
      }
      // 2. round the corners
      let cur = dense;
      for (let pass = 0; pass < 2; pass++) {
        const out: P3[] = [cur[0]];
        for (let i = 0; i < cur.length - 1; i++) {
          const a = cur[i];
          const b = cur[i + 1];
          for (const f of [0.25, 0.75]) {
            out.push([
              a[0] + (b[0] - a[0]) * f,
              a[1] + (b[1] - a[1]) * f,
              a[2] + (b[2] - a[2]) * f,
            ]);
          }
        }
        out.push(cur[cur.length - 1]);
        cur = out;
      }
      // 3. emit one box per link, transformed into place, then merge
      const parts: THREE.BufferGeometry[] = [];
      const va = new THREE.Vector3();
      const vb = new THREE.Vector3();
      const X = new THREE.Vector3(1, 0, 0);
      for (let i = 0; i < cur.length - 1; i++) {
        va.set(...cur[i]);
        vb.set(...cur[i + 1]);
        const dir = vb.clone().sub(va);
        const len = dir.length();
        if (len < 1e-5) continue;
        const g = new THREE.BoxGeometry(len, CABLE_T, CABLE_T);
        const q = new THREE.Quaternion().setFromUnitVectors(X, dir.normalize());
        const m = new THREE.Matrix4()
          .compose(va.clone().add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
        g.applyMatrix4(m);
        parts.push(g);
      }
      const merged = mergeGeometries(parts, false);
      for (const g of parts) g.dispose();
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, cableMat);
      mesh.name = 'cable';
      mesh.userData['run'] = run;
      // The centreline, in desk-local coordinates. Not decoration: the shape of a cable is
      // the thing that has been wrong twice, it cannot be judged locally (no setup here
      // renders correct textures AND correct pixels together), and without this the only way
      // to check smoothness or droop is to guess from a screenshot. One array on a static
      // prop costs nothing and makes the geometry falsifiable.
      mesh.userData['path'] = cur;
      mesh.castShadow = true;
      g.add(mesh);
    };

    // ---- the floor plug, and the two cables coming out of it ----
    //
    // A two-slot floor box behind the tower and the desk. Slot one is the tower's power; slot
    // two is the monitor lead, which runs behind the tower and behind the desk and comes up to
    // the back of the tube.
    //
    // ⚠ Routing, and three ways the previous version was wrong — all found by eye, because the
    // burial test below only checked the desktop and the legs:
    //   - the power lead entered through the SIDE of the tower (local x 1.46 is its side face).
    //     It has to come in the BACK.
    //   - the monitor lead terminated INSIDE the tower: (1.38, 0.44, -0.16) is within
    //     x 1.24..1.46, z -0.27..0.17, y 0..0.46. A cable that ends in the middle of the case
    //     it is plugged into reads as clipping.
    //   - a third cable ran from under the desktop out to the tower and read as emerging from
    //     nowhere and stopping at nothing. It is gone.
    //
    // Everything here is on the LOCAL -z side, which after the group's yaw is the world's
    // south: the side the CRT's tube bulges toward, i.e. behind both the computer and the desk.
    const plugMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6 });
    const slotInk = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 1 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.012, 0.14), plugMat);
    plate.position.set(1.42, 0.006, -0.58);
    plate.name = 'grommet';
    g.add(plate);
    // Two slots, read as dark recesses sitting just proud of the plate. Boxes cannot cut a
    // hole, so the slot IS the dark box — at this size a recess and a dark inset are the same
    // mark on the eye.
    for (const sx of [1.33, 1.51]) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.006, 0.032), slotInk);
      slot.position.set(sx, 0.0135, -0.58);
      g.add(slot);
    }

    // Slot 1: power, into the BACK of the tower. Enters at local z -0.27, the tower's rear
    // face, well inside its x span — not through the side.
    cable(
      'power',
      [
        [1.33, 0.016, -0.58],
        [1.33, 0.14, -0.5],
        [1.33, 0.26, -0.36],
        [1.33, 0.3, -0.28],
      ],
      [0.01, 0.008, 0.004],
    );

    // Slot 2: the monitor lead. Along the floor behind the tower, behind the desk, then up the
    // back of the desk to the tube.
    //
    // ⚠ The taper sits at position.z = crtZ - 0.25 = -0.39 with depth 0.14, so it SPANS
    // z -0.46 .. -0.32 and its REAR face is -0.46, not -0.39. An earlier comment called -0.39
    // the rear face and routed the cable to -0.41, which is 5 cm inside the box. A centre is not
    // a face; write the span.
    cable(
      'monitor',
      [
        [1.51, 0.016, -0.58],
        [1.3, 0.05, -0.66],
        [0.8, 0.04, -0.64],
        [0.38, 0.05, -0.6],
        [0.2, 0.34, -0.56],
        [0.16, 0.64, -0.52],
        [0.15, 0.84, -0.5],
        [0.14, 0.98, -0.462],
      ],
      // Floor runs droop a little; the climb up the back of the desk does not, or the cable
      // would bow away from the desk it is meant to be tucked against.
      [0.012, 0.012, 0.01, 0.006, 0.004, 0.002, 0.002],
    );

    this.buildStool(g);
  }

  /**
   * A small swivel stool on the typist's side of the desk (local +z, which the group's yaw
   * turns into the side the desk actually faces).
   *
   * Built as a five-star base, a column and a low back — all boxes. The star is what says
   * "swivel": a plain pedestal would read as a fixed stool and the whole point of the shape
   * is that it turns. Each leg is a box rotated about Y, with a caster at the end; five at
   * 72° apart, and a deliberate few degrees of yaw on the whole stool so it does not look
   * freshly parked.
   */
  private buildStool(parent: THREE.Group): void {
    const vinyl = new THREE.MeshStandardMaterial({ color: 0x2f3338, roughness: 0.9 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x8b9098, roughness: 0.45, metalness: 0.3 });
    const s = new THREE.Group();
    s.position.set(0.1, 0, 0.95);
    s.rotation.y = 0.32; // parked askew, not square to the desk

    // five-star base + casters
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.035, 0.055), steel);
      leg.position.set(Math.cos(a) * 0.14, 0.055, Math.sin(a) * 0.14);
      leg.rotation.y = -a;
      leg.castShadow = true;
      s.add(leg);
      const caster = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), vinyl);
      caster.position.set(Math.cos(a) * 0.27, 0.028, Math.sin(a) * 0.27);
      s.add(caster);
    }
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.12), steel);
    hub.position.y = 0.075;
    s.add(hub);
    // gas column
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.30, 0.07), steel);
    col.position.y = 0.27;
    col.castShadow = true;
    s.add(col);
    // seat
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.07, 0.38), vinyl);
    seat.position.y = 0.455;
    seat.castShadow = true;
    s.add(seat);
    // low back, tipped back a few degrees
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.055), vinyl);
    back.position.set(0, 0.60, 0.17);
    back.rotation.x = 0.16;
    back.castShadow = true;
    s.add(back);

    parent.add(s);
  }

  /**
   * CRT face: horizontal scanlines over a dim green field with a soft vignette, so the
   * screen glows like phosphor rather than reading as a flat coloured rectangle.
   */
  private crtScreenTexture(): THREE.CanvasTexture {
    const cvs = document.createElement('canvas');
    cvs.width = 256;
    cvs.height = 192;
    const ctx = cvs.getContext('2d')!;
    ctx.fillStyle = '#0c3a24';
    ctx.fillRect(0, 0, 256, 192);
    // soft centre glow
    const grad = ctx.createRadialGradient(128, 96, 10, 128, 96, 150);
    grad.addColorStop(0, 'rgba(90, 235, 160, 0.85)');
    grad.addColorStop(1, 'rgba(10, 60, 38, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 192);
    // scanlines
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    for (let y = 0; y < 192; y += 4) ctx.fillRect(0, y, 256, 2);
    // a few "lines of text" so it reads as a terminal, not a blank screen
    ctx.fillStyle = 'rgba(190, 255, 220, 0.5)';
    for (let i = 0; i < 7; i++) {
      const w = 60 + Math.floor(Math.random() * 120);
      ctx.fillRect(22, 26 + i * 20, w, 5);
    }
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Keycap field drawn to a canvas rather than modelled as ~70 tiny boxes: the desk is
   * seen from a few metres away, so a texture reads the same and costs one draw call.
   * Same canvas-texture pattern as `makeLabel`.
   */
  private keycapTexture(): THREE.CanvasTexture {
    const cvs = document.createElement('canvas');
    cvs.width = 512;
    cvs.height = 160;
    const ctx = cvs.getContext('2d')!;
    ctx.fillStyle = '#b5a681';
    ctx.fillRect(0, 0, 512, 160);

    const cols = 15;
    const rows = 5;
    const pad = 10;
    const cw = (512 - pad * 2) / cols;
    const ch = (160 - pad * 2) / rows;
    ctx.fillStyle = '#d8cca8';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        // bottom row is narrower keys plus a wide space bar, as on a real board
        const wide = r === rows - 1 && c >= 4 && c <= 9;
        const x = pad + c * cw + 3;
        const y = pad + r * ch + 3;
        const w = wide ? cw * 6 - 6 : cw - 6;
        const h = ch - 6;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(x, y + h - 3, w, 3); // key shadow
        ctx.fillStyle = '#d8cca8';
        if (wide) c += 5; // the space bar consumed the columns it spans
      }
    }
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---- props ----

  private makeGunProp(gun: Gun): THREE.Group {
    const group = new THREE.Group();
    // Gun lies directly on the floor. (It used to sit on a decorative wooden crate,
    // but crates read as delivery packages — playtest-prep decision: the work room
    // must not contain boxes; crates belong to the Loading Dock only.)
    // T38: resolve the REAL model by catalog id, falling back to the placeholder family
    // for a legacy gun (old save, missing contentId) or a GLB that failed to fetch.
    const glb = this.glbsReady
      ? this.gunGlbs.get(this.catalogStem(gun)) ?? this.gunGlbs.get(gun.model ?? 'rifle')
      : undefined;
    if (glb) {
      const clone = glb.clone(true);
      this.cloneGunMaterials(clone);
      // snap the model to the floor regardless of where its origin sits
      const bb = new THREE.Box3().setFromObject(clone);
      clone.position.y = -bb.min.y;
      // physics half-extents measured from the real model, not a 3-entry table
      const size = bb.getSize(new THREE.Vector3());
      this.gunColliders.set(gun.id, [Math.max(size.x / 2, 0.02), Math.max(size.y / 2, 0.02), Math.max(size.z / 2, 0.02)]);
      // The x extent too, because the UPRIGHT pose in a palette needs it: see the lift in
      // syncGunPose. Measured here, before the group is rotated or scaled, so it is local and needs
      // no inverse transform applied to it later.
      // ⚠ THE WHOLE LOCAL BOX, NOT JUST X (2026-12-29). Standing a gun up maps local X onto world Y,
      // so the LIFT only ever needed X — but the pose also maps local **Y** onto world **X**, which
      // makes the gun's local Y extent its horizontal footprint. Measured, that is 0.21 m for a
      // Mossberg and **0.496 m for an MP5**, against a gaylord interior 1.19 x 0.96 m and a ring inset
      // of 0.17 m: the MP5 was reaching 0.33 m THROUGH the wall. `gunColliders` already carries the
      // Y/Z sizes but only as HALF-EXTENTS, and a half-extent cannot tell you where the origin sits
      // inside the box — which is exactly what a clamp needs. Hence the full box here.
      this.gunLocalX.set(gun.id, {
        minX: bb.min.x, maxX: bb.max.x,
        minY: bb.min.y, maxY: bb.max.y,
        minZ: bb.min.z, maxZ: bb.max.z,
      });
      group.add(clone);
    } else {
      // placeholder box until the GLBs finish loading (or if a file is missing)
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, 0.12, 0.18),
        new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.7, roughness: 0.35 })
      );
      body.name = 'body';
      body.position.y = 0.06; // half the gun's thickness — rests on the floor
      body.castShadow = true;
      group.add(body);
    }
    group.scale.setScalar(GUN_SCALE);
    group.position.set(gun.x, gun.y ?? 0, gun.z);
    // Only matters before the physics step takes the transform over; once a body exists
    // the step writes mesh.quaternion from it every frame.
    group.rotation.y = gun.rot ?? 0;
    return group;
  }

  /**
   * The catalog stem a gun draws with (T38). A gun with no `contentId` — a pre-T46 save
   * whose migration missed — falls back to its placeholder family rather than the grey box.
   */
  private catalogStem(gun: Gun): string {
    const entry = GUN_CONTENT.find(c => c.id === gun.contentId);
    return entry ? entry.glb : (gun.model ?? 'rifle');
  }

  /**
   * Fouling appearance (T46 / DESIGN §4.2). One rust number, three visible stages, and
   * the LOOK depends on the material: steel rusts, stainless only tarnishes, wood only
   * greys, polymer only grimy. Only touches materials when the STAGE changes, so a gun
   * sitting at 0.5 fouling does not rewrite its colours every frame.
   */
  /**
   * Clone a GLB's materials per instance and record each one's CLEAN colour and roughness
   * on the material itself.
   *
   * `clone()` SHARES materials, so mutating one would tint every gun drawn from the same
   * GLB — fouling has to be per-instance. The clean values go in `userData` rather than a
   * side map so the world props and the carried viewmodel can share ONE tint function:
   * they were two separate paths and the carried one kept the old uniform `RUST_TINT`
   * lerp after the per-material work landed, so a carried gun looked nothing like the
   * same gun lying on the floor.
   */
  private cloneGunMaterials(root: THREE.Object3D): void {
    root.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = (m.material as THREE.MeshStandardMaterial).clone();
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat.color && !mat.userData['baseColor']) {
        mat.userData['baseColor'] = mat.color.clone();
        mat.userData['baseRough'] = mat.roughness;
      }
    });
  }

  /**
   * Tint a gun prop for its fouling level. Presentation only — `gun.rust` drives price
   * (see `gunValue`). Used by BOTH the world props and the carried viewmodel.
   */
  private tintGunFouling(root: THREE.Object3D | null, gun: Gun): void {
    if (!root) return;
    const stage = foulingStage(gun.rust);
    let idx = 0;
    root.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      const base = mat.userData['baseColor'] as THREE.Color | undefined;
      if (!mat.color || !base) return; // placeholder box — nothing per-material to tint
      const tint = foulingTint(foulingFamily(mat.name), stage);
      if (!tint) {
        mat.color.copy(base);
        mat.roughness = mat.userData['baseRough'] as number;
        return;
      }
      const out = applyTintTo(base, tint);
      mat.color.setRGB(out.r, out.g, out.b);
      // per-mesh jitter: the roughness SPREAD is what makes heavy fouling read as grit
      // rather than a uniform matte coat. Seeded off the mesh index so it is stable across
      // frames — Math.random() here would shimmer on every sync.
      // clamp: past 1.0 does nothing, and below the material's own base would look
      // freshly polished.
      const rough = mat.userData['baseRough'] as number;
      mat.roughness = Math.min(1, Math.max(rough, rough + tint.rough + foulingRoughnessJitter(idx++, stage)));
    });
  }

  // ---- T47: rust nodules + stink ----

  /**
   * Candidate rust spots sampled from the gun's REAL vertices, in root-local space.
   *
   * Root-local (not world) because the world prop attaches its dressing to a group scaled
   * by GUN_SCALE while the carried mesh attaches to the clone itself — measuring in world
   * space would give the two paths different numbers for the same gun, which is exactly
   * the divergence the tint consolidation just fixed.
   *
   * `rank` is how deep inside its own mesh's bounds a vertex sits (0 = outer hull,
   * 1 = interior detail). Detail is where grime collects: sights, trigger guards, bolts,
   * the barrel-to-receiver seam. A barrel's mid-span is thin, so it stays near 0 and does
   * not get crusted along its whole length.
   */
  private foulingSurface(root: THREE.Object3D): NoduleCandidate[] {
    root.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const out: NoduleCandidate[] = [];
    const corner = new THREE.Vector3();
    root.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const pos = m.geometry.getAttribute('position');
      if (!pos) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox!;
      const toLocal = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      // local-space bounds of THIS mesh, for the depth rank
      const mn = [Infinity, Infinity, Infinity];
      const mx = [-Infinity, -Infinity, -Infinity];
      for (let c = 0; c < 8; c++) {
        corner.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z);
        corner.applyMatrix4(toLocal);
        const v = [corner.x, corner.y, corner.z];
        for (let k = 0; k < 3; k++) { if (v[k] < mn[k]) mn[k] = v[k]; if (v[k] > mx[k]) mx[k] = v[k]; }
      }
      const half = [
        Math.max((mx[0] - mn[0]) / 2, 1e-4),
        Math.max((mx[1] - mn[1]) / 2, 1e-4),
        Math.max((mx[2] - mn[2]) / 2, 1e-4),
      ];
      // stride: a 600-tri gun is ~900 verts and this runs on every stage change for 34
      // guns, so take every 3rd. Still hundreds of candidates, well over the cap of 11.
      const stride = Math.max(1, Math.floor(pos.count / 240));
      for (let i = 0; i < pos.count; i += stride) {
        corner.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(toLocal);
        let depth = Infinity;
        const v = [corner.x, corner.y, corner.z];
        for (let k = 0; k < 3; k++) {
          depth = Math.min(depth, (v[k] - mn[k]) / (mx[k] - mn[k] + 1e-6),
                                 (mx[k] - v[k]) / (mx[k] - mn[k] + 1e-6));
        }
        void half;
        out.push({
          x: v[0], y: v[1], z: v[2],
          rank: Math.max(0, Math.min(1, depth * 2)),
          mat: (mats[0] as THREE.MeshStandardMaterial)?.name ?? 'Gun_Metal',
        });
      }
    });
    return out;
  }

  private noduleGeometry(): THREE.IcosahedronGeometry {
    if (!this.noduleGeo) {
      // detail 0 = 20 tris, faceted. A smooth sphere reads as a bead of paint laid on the
      // joint; the facets are what make it read as a crust growing out of it.
      this.noduleGeo = new THREE.IcosahedronGeometry(1, 0);
    }
    return this.noduleGeo;
  }

  /** Radial-gradient blob. Built once on first use and shared by every stink cloud. */
  private radialTex(hard: boolean): THREE.Texture {
    const cvs = document.createElement('canvas');
    cvs.width = cvs.height = 64;
    const ctx = cvs.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, hard ? 5 : 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(hard ? 0.5 : 0.35, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private hashId(id: string): number {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /**
   * The dressing matching `key`, rebuilt if the resolved model changed underneath it.
   * Returns null for the grey-box fallback: one featureless box has no joints to grow
   * rust on, and five lumps on a plain box just look like damage.
   */
  private ensureDressing(mapKey: string, key: string, root: THREE.Object3D): FoulingDressing | null {
    const existing = this.dressings.get(mapKey);
    if (existing && existing.key === key && existing.root === root) return existing;
    if (existing) this.disposeDressing(mapKey);
    const cands = this.foulingSurface(root);
    if (cands.length < 4) return null; // the grey-box fallback: nothing to crust
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const c of cands) {
      min.min(cornerSet(c.x, c.y, c.z));
      max.max(cornerSet(c.x, c.y, c.z));
    }
    const d: FoulingDressing = {
      key, root, nodules: null, spots: [], stink: null, stinkWanted: false, moteSeeds: [],
      bounds: { min, max },
    };
    this.dressings.set(mapKey, d);
    return d;
  }

  /** Grow or shed the nodules for this stage, and raise the stink at stage 2. */
  private applyDressing(mapKey: string, key: string, root: THREE.Object3D, gun: Gun): void {
    const stage = foulingStage(gun.rust);
    const d = this.ensureDressing(mapKey, key, root);
    if (!d) return;
    if (stage === 0) {
      d.stinkWanted = false;
      if (d.nodules) d.nodules.visible = false;
      if (d.stink) d.stink.visible = false;
      return;
    }
    const cands = this.foulingSurface(root);
    const size = new THREE.Vector3().subVectors(d.bounds.max, d.bounds.min);
    d.spots = noduleSpots(cands, this.hashId(key), stage, noduleSpacing(size.x, size.y, size.z));
    if (!d.nodules) {
      const mat = new THREE.MeshStandardMaterial({ metalness: 0.1, roughness: 0.95, flatShading: true });
      // allocated at the stage-2 count so growing rust never reallocates
      d.nodules = new THREE.InstancedMesh(this.noduleGeometry(), mat, NODULE_COUNT[1]);
      d.nodules.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      d.nodules.frustumCulled = false;
      // World props keep layer 0 so their rust is AO'd and occluded like the gun it sits
      // on. The carried viewmodel's rust does not: it is created AFTER the carried mesh's
      // layer walk, so without this the lumps on the gun in hand would slip back into the
      // SSAO pass and re-introduce exactly the halo that pass was moved out to avoid.
      d.nodules.layers.set(root === this.carriedMesh ? LAYER_OVERLAY : 0);
      root.add(d.nodules);
    }
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const axis = new THREE.Vector3(0.3, 1, 0.2).normalize();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < d.spots.length; i++) {
      const s = d.spots[i];
      pos.set(s.x, s.y, s.z);
      // squashed along Y so it reads as a crust sitting ON the joint rather than a ball
      // balanced on it; the yaw varies per spot so they don't all lean the same way
      scl.set(s.s, s.s * 0.62, s.s);
      q.setFromAxisAngle(axis, i * 1.7);
      m4.compose(pos, q, scl);
      d.nodules.setMatrixAt(i, m4);
      const c = noduleColor(foulingFamily(s.mat), stage);
      col.setRGB(c ? c[0] : 0.3, c ? c[1] : 0.2, c ? c[2] : 0.15);
      d.nodules.setColorAt(i, col);
    }
    d.nodules.count = d.spots.length;
    d.nodules.instanceMatrix.needsUpdate = true;
    if (d.nodules.instanceColor) d.nodules.instanceColor.needsUpdate = true;
    d.nodules.visible = true;
    if (stage === 2) {
      this.ensureStink(d, mapKey);
      d.stinkWanted = true;
      if (d.stink) d.stink.visible = true;
    } else {
      // built earlier while the gun was worse; a cleaner gun must not still be stinking
      d.stinkWanted = false;
      if (d.stink) d.stink.visible = false;
    }
  }

  /** Green haze plus drifting motes — stage 2 only. See STINK_COLOR in gun-fouling. */
  private ensureStink(d: FoulingDressing, seed: string): void {
    if (d.stink) return;
    if (!this.stinkAuraTex) this.stinkAuraTex = this.radialTex(false);
    const [r, g, b] = STINK_COLOR;
    const grp = new THREE.Group();
    const span = Math.max(d.bounds.max.x - d.bounds.min.x, d.bounds.max.z - d.bounds.min.z, 0.2);
    const center = new THREE.Vector3().addVectors(d.bounds.min, d.bounds.max).multiplyScalar(0.5);
    // NO aura on the carried viewmodel. The camera sits 0.72 m from it and a Mosin's
    // bounding sphere is ~1 m, so an aura pushed clear of the gun lands behind the
    // camera — or, at other angles, fills the entire screen at a few centimetres. The
    // motes are small enough to survive being that close; the haze is not. The world
    // props carry the signal, and the HUD already reads "CARRYING … FOUL 100%".
    const isViewmodel = d.root === this.carriedMesh;
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.stinkAuraTex, color: new THREE.Color(r, g, b),
      transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    aura.scale.set(span * 1.15, span * 0.7, 1);
    aura.position.copy(center);
    aura.name = 'aura';
    aura.layers.set(LAYER_OVERLAY);
    if (!isViewmodel) grp.add(aura); else aura.material.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STINK_MOTES * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(STINK_MOTES * 3), 3));
    // vertex colours carry the fade: additive blending means a darker mote simply
    // contributes less light, which is a per-mote alpha without needing a shader
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      // NO map. An unmapped PointsMaterial rasterises each point as a solid square, which
      // is the whole point: hard-edged lo-fi pixels rather than soft round blobs. The old
      // radial texture made them read as smoke, and smoke is the one thing this warehouse
      // has no vocabulary for.
      //
      // A CONSTANT, not `clamp(span * 0.1, 0.05, 0.11)` (T48). Two things were wrong with
      // the clamped version. It was still keyed to the gun's length, which is what the clamp
      // was supposed to neutralise — with a 0.06 ceiling everything over ~0.5 m of span hits
      // the ceiling, so it was a constant with extra steps, exactly the failure the ticket
      // warned about. And the ceiling was far too high: 0.11 m is a 24 px square at the 2.4 m
      // you stand to look at a rifle, which reads as confetti.
      //
      // ⚠ `PointsMaterial.size` is a uniform in the point shader and is NOT multiplied by the
      // parent's transform, while the mote POSITIONS are — the gun root carries GUN_SCALE 1.6.
      // So this number is already in world metres and must not be pre-divided by the scale.
      // Multiplying it by 1.6 "to match" would make every mote 60% bigger again.
      color: new THREE.Color(r, g, b), size: STINK_MOTE_M,
      vertexColors: true, transparent: true, opacity: 0.62,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    }));
    pts.frustumCulled = false;
    pts.name = 'motes';
    pts.layers.set(LAYER_OVERLAY);
    grp.add(pts);
    d.moteSeeds = Array.from({ length: STINK_MOTES }, (_, i) => stinkMote(i, this.hashId(seed)));
    d.stink = grp;
    d.root.add(grp);
  }

  /**
   * Per-frame stink animation, plus a distance cull. The cull matters more than it looks:
   * every gun in the opening pile starts at rust 1.0, and additive clouds ACCUMULATE, so
   * the whole dock at once washed the pile into an unreadable green fog — you could not see
   * the guns you were meant to be sorting.
   *
   * Distance drives SIZE and OPACITY continuously (STINK_FADE_NEAR / STINK_FADE_FAR) instead
   * of switching, because a hard on/off only reads as clean if it fires where the effect is
   * already invisible — and at the old 10 m stop a 0.045 m mote was still ~2.3 px, so the pop
   * was just the old green fog wearing a different hat. The one hard stop left is at the far
   * end of the ramp, where there is nothing left to see.
   */
  private animateFouling(t: number, camPos: THREE.Vector3): void {
    for (const d of this.dressings.values()) {
      // ⚠ Do NOT also test `d.stink.visible` here. The first version of this loop read
      // `if (!d.stink || !d.stink.visible) continue;`, which made the cull ONE-WAY: the
      // moment a cloud was hidden by distance it was skipped forever, so walking back
      // toward the pile left every nearby gun silently unsullied. Guns 2.7 m away stayed
      // hidden while the carried one glowed. The cull has to be able to un-hide.
      if (!d.stink) continue;
      d.root.updateWorldMatrix(true, false);
      const world = TMP_V3.setFromMatrixPosition(d.root.matrixWorld);
      const eye = world.distanceTo(camPos);
      // Named `range`, NOT `fade` — a per-mote `fade` already owns that name 20 lines down
      // for the rise-and-die lifecycle, and shadowing it here would be unreadable.
      const range = THREE.MathUtils.clamp((STINK_FADE_FAR - eye) / (STINK_FADE_FAR - STINK_FADE_NEAR), 0, 1);
      // visible = ALLOWED and still on the ramp. Both terms, or a cleaned gun keeps glowing.
      const want = d.stinkWanted && range > 0;
      if (d.stink.visible !== want) d.stink.visible = want;
      if (!want) continue;
      const pts = d.stink.getObjectByName('motes') as THREE.Points | undefined;
      const aura = d.stink.getObjectByName('aura') as THREE.Sprite | undefined;
      // Size is the primary taper. It is also the physically right lever: additive light goes
      // as a sprite's AREA, so this drops the contribution quadratically while the eye only
      // loses the dot. `sizeAttenuation` already took 1/d over this band, so the extra here
      // is deliberately shallow — see STINK_FADE_SIZE_FLOOR.
      const sizeFade = STINK_FADE_SIZE_FLOOR + (1 - STINK_FADE_SIZE_FLOOR) * range;
      if (pts) {
        const m = pts.material as THREE.PointsMaterial;
        m.size = STINK_MOTE_M * sizeFade;
        // Opacity is what actually removes it. Size alone bottoms out at sub-pixel and the
        // rasteriser still paints a dot.
        m.opacity = 0.62 * range;
      }
      const span = Math.max(d.bounds.max.x - d.bounds.min.x, d.bounds.max.z - d.bounds.min.z, 0.2);
      if (aura) {
        // Slide the haze BEHIND the gun by its bounding-sphere radius. Toward the camera
        // is the obvious fix for clipping and it is the wrong one: an additive quad in
        // front of the gun bleaches it to pale grey. Behind it, the gun occludes the
        // middle of the sprite and you get a green halo around the silhouette instead —
        // no intersection, no wash-out, and it still reads as "this thing is emitting".
        const worldCenter = TMP_V1.addVectors(d.bounds.min, d.bounds.max).multiplyScalar(0.5)
          .applyMatrix4(d.root.matrixWorld);
        const toCam = TMP_V4.copy(camPos).sub(worldCenter);
        const dist = toCam.length();
        if (dist > 0.001) {
          const scale = d.root.matrixWorld.getMaxScaleOnAxis();
          const radius = TMP_V2.subVectors(d.bounds.max, d.bounds.min).length() * 0.5 * scale;
          toCam.divideScalar(dist);
          // Never push it closer than 0.6 m to the eye: standing on top of a filthy rifle
          // would otherwise put a 2 m haze quad a few centimetres from the lens.
          const push = Math.min(radius * 1.02, Math.max(dist - 0.6, 0));
          TMP_V1.copy(worldCenter).addScaledVector(toCam, -push);
          d.root.worldToLocal(TMP_V1);
          aura.position.copy(TMP_V1);
        }
        const p = 1 + Math.sin(t * 1.6) * 0.09;
        aura.scale.set(span * 1.15 * p, span * 0.7 * p, 1);
        // Fades with the motes rather than switching at the same distance. It is the single
        // largest additive quad on a filthy gun, so leaving it lit out to the stop would make
        // it the loudest pop in the room — and unlike a mote, a sprite this size has visible
        // area all the way out.
        (aura.material as THREE.SpriteMaterial).opacity =
          (0.13 + Math.sin(t * 1.6) * 0.04) * range;
      }
      if (!pts) continue;
      const pos = pts.geometry.getAttribute('position') as THREE.BufferAttribute;
      const col = pts.geometry.getAttribute('color') as THREE.BufferAttribute;
      const lo = d.bounds.min.y;
      // NOT `span * 0.55 + height` — see STINK_CLIMB_BASE. Driving the rise off the gun's
      // longest horizontal axis put a 1.3 m column of squares over a Mosin lying flat on
      // the floor, and that scattered read was bigger than the mote size itself.
      const climb = STINK_CLIMB_BASE
        + Math.max(d.bounds.max.y - d.bounds.min.y, 0.05) * STINK_CLIMB_HEIGHT;
      // Per-axis, and CENTRED. Two bugs lived here: `s.x * span * 0.4` with s.x in [0,1)
      // put every mote on the +x half of the gun, and a long rifle's tiny z-extent meant
      // the cloud was a flat sheet across its length. hashUnit gives [0,1), so a spread
      // needs (s.x - 0.5) * extent or it is one-sided. z gets a floor of 30% of span so a
      // thin barrel still gets a volume instead of a plane.
      const ex = Math.max(d.bounds.max.x - d.bounds.min.x, 0.05) * 0.85;
      const ez = Math.max(d.bounds.max.z - d.bounds.min.z, span * 0.18);
      const cx = (d.bounds.max.x + d.bounds.min.x) * 0.5;
      const cz = (d.bounds.max.z + d.bounds.min.z) * 0.5;
      for (let i = 0; i < d.moteSeeds.length; i++) {
        const s = d.moteSeeds[i];
        const u = ((t * s.rise * 0.22) + s.phase) % 1;
        const wob = Math.sin(t * 1.9 + s.phase * 6.28) * span * 0.05;
        pos.setXYZ(i, cx + (s.x - 0.5) * ex + wob, lo + u * climb, cz + (s.z - 0.5) * ez);
        const fade = u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85;
        col.setXYZ(i, fade, fade, fade);
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
    }
  }

  private disposeDressing(mapKey: string): void {
    const d = this.dressings.get(mapKey);
    if (!d) return;
    if (d.nodules) {
      d.root.remove(d.nodules);
      // geometry is the SHARED nodule geo — never dispose it; only the material is ours
      (d.nodules.material as THREE.Material).dispose();
    }
    if (d.stink) {
      d.root.remove(d.stink);
      d.stink.traverse(o => {
        const any = o as { geometry?: THREE.BufferGeometry; material?: THREE.Material };
        any.geometry?.dispose(); // per-cloud geometry, safe
        any.material?.dispose(); // textures are shared and disposed with the renderer
      });
    }
    this.dressings.delete(mapKey);
  }

  /**
   * Tint a world gun prop, but only when its fouling STAGE changes — cheap to call on
   * every sync, and the early-out stops it being per-frame churn across a roomful of guns.
   */
  private applyFouling(gun: Gun): void {
    const root = this.gunMeshes.get(gun.id);
    if (!root) return;
    const stage = foulingStage(gun.rust);
    if (this.foulingStageOf.get(gun.id) === stage) return;
    this.foulingStageOf.set(gun.id, stage);
    this.tintGunFouling(root, gun);
    this.applyDressing(`${gun.id}@world`, this.catalogStem(gun), root, gun);
  }

  /** Load every catalog gun GLB plus the three placeholders, keyed by stem/family.
   *  Props built before loading completes fall back to a grey box and are rebuilt
   *  once every GLB has resolved (or failed — the box is then permanent). */
  private loadGunGlbs(): void {
    const files: Array<[string, string]> = [
      ['pistol', 'models/guns/pistol_placeholder.glb'],
      ['shotgun', 'models/guns/shotgun_placeholder.glb'],
      ['rifle', 'models/guns/ar15_placeholder.glb'],
      // RELATIVE, not '/models/...'. This is the map for every REAL gun (the catalog's 17),
      // and it is built by template literal, so a sweep for the single-quoted '/models/' does
      // not see it. On a project page (/repo/) an absolute path resolves against the DOMAIN
      // root and 404s -- and because GLB loads are fail-soft, every gun silently became the
      // grey-box fallback: a Mosin-Nagant and a Mossberg 500 that both looked like an AR.
      ...GUN_CONTENT.map(c => [c.glb, `models/guns/${c.glb}.glb`] as [string, string]),
    ];
    let pending = files.length;
    const done = () => {
      if (--pending > 0) return;
      this.glbsReady = true;
      for (const g of this.gunMeshes.values()) this.scene.remove(g);
      this.gunMeshes.clear();
      // Measured collider half-extents and fouling bases belong to the meshes being
      // thrown away; leaving them would let a rebuilt gun inherit the old gun's sizes.
      this.gunColliders.clear();
      this.foulingStageOf.clear();
      // Rebuild immediately. Without this the props just vanish and wait for the next
      // state event to come back, and — worse — the carried viewmodel keeps its grey
      // fallback box indefinitely, because `syncCarried` only re-resolves when sync() runs
      // and nothing guarantees that. Loading a save while holding a gun showed a grey slab
      // in hand with glbsReady already true (T46).
      if (this.lastState) this.sync(this.lastState);
    };
    for (const [model, url] of files) {
      // Prefer the scene the boot's loading screen preloaded into the cache; the
      // grey-box fallback still covers a cache miss.
      const cached = takeGlb(url);
      if (cached) {
        cached.traverse(o => {
          const m = o as THREE.Mesh;
          if (m.isMesh) m.castShadow = true;
        });
        this.gunGlbs.set(model, cached);
        done();
        continue;
      }
      new GLTFLoader().load(
        url,
        gltf => {
          gltf.scene.traverse(o => {
            const m = o as THREE.Mesh;
            if (m.isMesh) m.castShadow = true;
          });
          this.gunGlbs.set(model, gltf.scene);
          done();
        },
        undefined,
        () => done()
      );
    }
  }

  /** delivery crate (T05) — plain box + lid + tape stripes */
  private makePackageProp(pkg: Package): THREE.Group {
    const group = new THREE.Group();
    // T75: a HOLSTER box is dressed as stock rather than as a shipment — a pale shipping label on
    // the side and no tape across the top. Deliberately NOT a canvas texture: swiftshader blanks
    // the first ~10 procedural canvases in a build and returns alpha 0, so a label drawn on a canvas
    // would read as a blank face in exactly the environment the probes run in (AGENTS.md).
    if (pkg.holsters) return this.makeHolsterBoxProp();
    const cardboard = new THREE.MeshStandardMaterial({ color: 0x9a7b4f, roughness: 0.95 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.8), cardboard);
    box.position.y = 0.3;
    box.castShadow = true;
    group.add(box);
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.08, 0.84),
      new THREE.MeshStandardMaterial({ color: 0x84683f, roughness: 0.95 })
    );
    lid.position.y = 0.62;
    group.add(lid);
    const tape = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 0.02, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xc9b98a, roughness: 0.6 })
    );
    tape.position.y = 0.665;
    group.add(tape);
    return group;
  }


  /**
   * The stack hiding the log book (T75). Same body as a delivery crate so it behaves identically —
   * pickable, physical, dropped by the same code — with two changes that make it read as STOCK:
   * a white shipping label instead of tape, and a slightly paler board.
   *
   * ⚠ Built from boxes only. Cones are banned project-wide and there is no reason to reach for one.
   */
  private makeHolsterBoxProp(): THREE.Group {
    const group = new THREE.Group();
    const board = new THREE.MeshStandardMaterial({ color: 0xa98c5e, roughness: 0.95 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.8), board);
    box.position.y = 0.3;
    box.castShadow = true;
    group.add(box);
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.08, 0.84),
      new THREE.MeshStandardMaterial({ color: 0x8f7449, roughness: 0.95 })
    );
    lid.position.y = 0.62;
    group.add(lid);
    // The label: a pale plate on the +z face, with two darker rules across it standing in for
    // handwriting. Rules rather than glyphs, because a glyph at 0.2 m reads as a smudge.
    const label = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.26, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xe8e2d0, roughness: 0.7 })
    );
    label.position.set(0, 0.34, 0.406);
    group.add(label);
    const ruleMat = new THREE.MeshStandardMaterial({ color: 0x5c5648, roughness: 0.9 });
    for (const dy of [0.06, -0.02, -0.08]) {
      const rule = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.016, 0.014), ruleMat);
      rule.position.set(0, 0.34 + dy, 0.412);
      group.add(rule);
    }
    return group;
  }

  /**
   * THE LOG BOOK'S PEDESTAL (T75): a plain column with an open, red-bound ledger on top.
   *
   * Built here rather than as a GLB because every piece is a box and the whole point of the prop is
   * that it reads at a glance from three metres away — a red cover and a pale page block do that,
   * and a loaded model would not improve it.
   *
   * ⚠ The book is drawn OPEN, with the page block splayed either side of a raised spine. A closed
   * book on a pedestal is a monument; an open one is a desk somebody left mid-entry, which is what
   * the card claims it is.
   */
  private makeLogbookProp(): THREE.Group {
    const group = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: 0.85 });
    // Base, shaft, cap — three boxes, no taper, so it reads as a plinth rather than a lamp.
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.1, 0.72), stone);
    base.position.y = 0.05;
    group.add(base);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.86, 0.44), stone);
    shaft.position.y = 0.53;
    group.add(shaft);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.08, 0.66), stone);
    cap.position.y = 1.0;
    group.add(cap);

    const top = 1.04;
    const leather = new THREE.MeshStandardMaterial({ color: 0x7d1c1c, roughness: 0.6 });
    const page = new THREE.MeshStandardMaterial({ color: 0xe4dcc4, roughness: 0.9 });
    // Covers, flat and splayed outward from the spine.
    for (const dz of [-0.19, 0.19]) {
      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 0.36), leather);
      cover.position.set(0, top + 0.015, dz);
      cover.rotation.x = dz < 0 ? 0.06 : -0.06;
      group.add(cover);
    }
    // Page blocks, sitting on the covers.
    for (const dz of [-0.17, 0.17]) {
      const block = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.32), page);
      block.position.set(0, top + 0.055, dz);
      group.add(block);
    }
    // The spine, raised between them: the one piece that says "a book" and not "two red tiles".
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.09, 0.07), leather);
    spine.position.set(0, top + 0.06, 0);
    group.add(spine);
    // Ruled lines on the near page, as slivers rather than a texture (see makeHolsterBoxProp).
    const ruleMat = new THREE.MeshStandardMaterial({ color: 0x8a8272, roughness: 0.9 });
    for (let i = 0; i < 5; i++) {
      const rule = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.006, 0.008), ruleMat);
      rule.position.set(0, top + 0.082, 0.08 + i * 0.05);
      group.add(rule);
    }
    group.traverse(o => {
      o.castShadow = true;
    });
    return group;
  }

  /** Storage-room holster pickup (T37). The GLB is a tapered shell with a pistol grip
   *  poking out of the mouth — the grip is the part that reads at warehouse distance;
   *  an empty holster and a shoe look alike. Grey box stays as the fallback for a
   *  missing file or a prop built before the GLB landed. */
  private makeHolsterProp(holster: Holster): THREE.Object3D {
    const prop: THREE.Object3D = this.holsterGlb
      ? this.holsterGlb.clone(true)
      : new THREE.Mesh(
          new THREE.BoxGeometry(0.35, 0.5, 0.15),
          new THREE.MeshStandardMaterial({
            color: 0x8a4b25,
            emissive: 0x33160a,
            roughness: 0.8,
          })
        );
    prop.position.set(holster.x, HOLSTER_Y, holster.z);
    // Seated and turned, so the heap is four thrown-down objects. ⚠ THE ID ENDS IN A DIGIT, so the
    // pattern has to MATCH the trailing digits — the first cut used `/\D+$/`, which strips trailing
    // NON-digits, matches nothing on `holster-0`, and handed `Number.parseInt` the whole string. That
    // is NaN, the fallback took it, and all four holsters came out with the SAME yaw: a heap of four
    // identical copies, which is the exact thing the table exists to avoid. Measured, not assumed.
    const n = Number.parseInt(holster.id.match(/\d+$/)?.[0] ?? '', 10);
    prop.rotation.y = HOLSTER_YAWS[Number.isFinite(n) ? Math.abs(n) % HOLSTER_YAWS.length : 0];
    prop.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) mesh.castShadow = true;
    });
    return prop;
  }

  /**
   * T68 req. 2/3 — one wooden palette with an open gaylord on it per PALETTE_CAPACITY of
   * capacity. Drawn under the staging grid so the guns are visibly sitting ON something.
   *
   * Keyed by PALETTE INDEX, not by gun id: a palette is furniture, and re-keying furniture to the
   * guns it holds would rebuild it every time a gun was staged.
   *
   * ⚠ Pruned on the way out, mesh and array entry together — the T67 lesson. A staging area that
   * only ever grew would leave a second palette standing after a save loaded at a lower rung.
   */
  private syncStagingProps(state: GameState): void {
    // A palette is drawn for the capacity EARNED, and at least one always — an empty staging area
    // still needs somewhere to put the first gun.
    const want = Math.min(STAGING_SLOTS, palettesEarned(state.accounts.savings));
    while (this.stagingMeshes.length < want) {
      const i = this.stagingMeshes.length;
      const group = new THREE.Group();
      const paletteH = PALLET_DIMS.h;
      // Position and scale come from the ENGINE's layout — the same `stageSlot()` that decided
      // where the gun landed. A second copy of these numbers here is how a gun ends up hovering
      // over empty floor beside a box that is somewhere else.
      group.position.set(stagingCenterX(i), 0, STAGING_ROW_Z);
      group.scale.setScalar(STAGING_SCALE);
      if (this.paletteGlb) {
        const p = this.paletteGlb.clone(true);
        p.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
        group.add(p);
      } else {
        group.add(new THREE.Mesh(
          new THREE.BoxGeometry(PALLET_DIMS.w, paletteH, PALLET_DIMS.d),
          new THREE.MeshStandardMaterial({ color: 0x69551e, roughness: 0.75 })));
      }
      if (this.gaylordGlb) {
        const g = this.gaylordGlb.clone(true);
        g.position.y = paletteH;
        g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
        group.add(g);
      } else {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(GAYLORD_DIMS.w, GAYLORD_DIMS.h, GAYLORD_DIMS.d),
          new THREE.MeshStandardMaterial({ color: 0x8a7048, roughness: 0.9 }));
        box.position.y = paletteH + GAYLORD_DIMS.h / 2;
        group.add(box);
      }
      this.scene.add(group);
      this.stagingMeshes.push(group);
    }
    while (this.stagingMeshes.length > want) {
      const group = this.stagingMeshes.pop()!;
      this.scene.remove(group);
      group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry?.dispose?.(); });
    }
    this.syncStagingBoxes(want);
  }

  /**
   * The gaylord colliders, rebuilt whenever the NUMBER of boxes changes and otherwise left alone.
   *
   * Deliberately not fused into the mesh loop above, which is the shape this first grew in and
   * which measured wrong: the two arrays drifted by one (a frame entered the grow loop seeing an
   * empty mesh array while a box was already on the list), and a collider list maintained as a
   * side effect of "push one mesh" cannot tell you it is wrong. Keyed off `want` instead, it is a
   * pure function of the rung the player is on — drop every AABB this renderer owns, re-add one per
   * box — so it cannot drift no matter what the mesh loop does.
   *
   * They go into `wallBoxes` alongside the couch and the trading desk, which means they are
   * OCCLUDERS TOO: you cannot reach a target across a gaylord any more than across a couch. That
   * is the one rule the shared list already has, not a special case.
   */
  private syncStagingBoxes(want: number): void {
    if (want === this.stagingBoxWant) return;
    this.stagingBoxWant = want;
    for (const b of this.stagingBoxes) {
      const at = this.wallBoxes.indexOf(b);
      if (at >= 0) this.wallBoxes.splice(at, 1);
    }
    this.stagingBoxes = [];
    for (let i = 0; i < want; i++) {
      const box = this.gaylordBox(i);
      this.stagingBoxes.push(box);
      this.wallBoxes.push(box);
    }
  }

  /**
   * The world-space footprint of box `i`'s gaylord, derived from the same two numbers the mesh is
   * built from. `STAGING_SCALE` is not optional here: the group is scaled 1.25×, so an AABB taken
   * from the raw dims would be a quarter too small and the player would still clip the wall.
   *
   * Taken from `GAYLORD_DIMS` rather than the loaded GLB's bounding box on purpose — this must
   * agree with the number the ENGINE and the fallback box use, and a collider that changed size
   * a frame after the GLB landed would be a bug nobody could reproduce.
   */
  private gaylordBox(i: number): WallBox {
    const w = (GAYLORD_DIMS.w + 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
    const d = (GAYLORD_DIMS.d + 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
    const cx = stagingCenterX(i);
    return { x0: cx - w / 2, x1: cx + w / 2, z0: STAGING_ROW_Z - d / 2, z1: STAGING_ROW_Z + d / 2 };
  }

  /**
   * T68 req. 5/6 — one prop per rat, pruned when a rat is consumed. The rat GLB faces +X; it is
   * yawed to face the player's general direction of travel is NOT modelled here (that is the
   * rush-out animation's job), so a standing rat simply faces +X.
   */
  private ratLastPos = new Map<string, { x: number; z: number }>();



  /**
   * Place the rat meshes from live state. ⚠ Called from the FRAME LOOP, not from `sync()` — see
   * the call site for why that distinction is the whole fix.
   *
   * `dt` is in seconds and drives the heading ease, so the turn takes the same wall-clock time at
   * any frame rate.
   */
  private syncRatProps(state: GameState, dt: number): void {
    const rats = state.rats ?? [];
    for (const rat of rats) {
      if (this.ratMeshes.has(rat.id)) continue;
      const prop: THREE.Object3D = this.ratGlb
        ? this.ratGlb.clone(true)
        : new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.07),
            new THREE.MeshStandardMaterial({ color: 0x2a2523, roughness: 0.85 }));
      prop.position.set(rat.x, 0, rat.z);
      prop.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
      this.scene.add(prop);
      this.ratMeshes.set(rat.id, prop);
    }
    // T70 item 6 — EXISTING rats now MOVE, so this loop has a job beyond adding and pruning.
    // The engine walks them (see `wanderRats`); this only follows, because a rat the player can
    // aim at has to be drawn where the simulation says it is.
    for (const rat of rats) {
      const prop = this.ratMeshes.get(rat.id);
      if (!prop) continue;
      prop.position.set(rat.x, 0, rat.z);
      // Face the way it is going, EASED rather than snapped (T74).
      //
      // ⚠ The engine now carries a smoothed heading (`rat.hd`) and this reads that instead of
      // deriving one from last frame's position. Deriving it here is what made the body flick:
      // two positions a frame apart give a heading that is all noise when the rat is slow, and a
      // reversal read as an instant 180° turn. The engine's heading is already continuous, so the
      // mesh only has to follow it.
      //
      // ⚠ Still rotation ONLY. `consumeRat` is aimed through `nearby()`, which ranks a rat by its
      // STATE position — a renderer-side position offset would put the prompt on an empty patch of
      // floor. Rotating the mesh cannot do that, which is why the easing is safe to keep here.
      if (rat.hd !== undefined) {
        const cur = prop.rotation.y;
        let diff = rat.hd - cur;
        // Shortest way round, or a rat crossing ±π unwinds the long way and looks like a spin.
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        // ⚠ Scaled by `dt`, not a fixed fraction per frame — see the constant. Clamped at 1 so a
        // long frame (the clock caps dt, but a tab restore can still deliver one) snaps rather
        // than overshooting past the heading.
        prop.rotation.y = cur + diff * Math.min(1, RAT_HEADING_EASE * dt);
      }
      this.ratLastPos.set(rat.id, { x: rat.x, z: rat.z });
    }

    for (const [id, prop] of [...this.ratMeshes]) {
      if (!rats.some(r => r.id === id)) {
        this.ratLastPos.delete(id);
        this.scene.remove(prop);
        prop.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry?.dispose?.(); });
        this.ratMeshes.delete(id);
      }
    }
  }

  /** Load the T68 prop GLBs. Same cache-then-load shape as the holster's. */
  private loadPropGlbs(): void {
    const grab = (url: string, set: (g: THREE.Group) => void): void => {
      const adopt = (scene: THREE.Group): void => {
        scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
        set(scene);
      };
      const cached = takeGlb(url);
      if (cached) { adopt(cached); return; }
      new GLTFLoader().load(url, g => adopt(g.scene), undefined,
        () => console.warn(`glb failed to load: ${url} — keeping box props`));
    };
    grab('models/props/palette.glb', g => { this.paletteGlb = g; this.rebuildStaging(); });
    grab('models/props/gaylord.glb', g => { this.gaylordGlb = g; this.rebuildStaging(); });
    grab('models/props/rat.glb', g => {
      this.ratGlb = g;
      for (const m of this.ratMeshes.values()) this.scene.remove(m);
      this.ratMeshes.clear();
    });
    // T69 station dressing: a camera on a tripod in the photo room and a supply kit on the
    // cleaning bench. Both were empty tables while the game named their contents in the prompt
    // ("SOLVENTS + PATCHES"), which is the gap these close.
    //
    // Decoration ONLY — no collider, no per-object behaviour, never read back. So unlike the
    // staged furniture they are plain scene children with no rebuild path, and on a load failure
    // they are simply ABSENT rather than replaced by a box stand-in: the room then looks exactly
    // as it does today, which beats a second copy of the prop that has to be kept in step.
    // ⚠ A SINK, NOT A RETURN VALUE. `grab` falls through to GLTFLoader on a cache miss, so the
    // callback runs a frame or three LATER — `return out` handed back null on every cold load
    // and the caller stored null forever, which reads exactly like "the prop was never built".
    // Measured: both camera props were null in a live scene with the GLBs on disk.
    const dress = (url: string, at: [number, number, number], yaw: number,
                   sink?: (g: THREE.Group) => void): void => {
      grab(url, g => {
        g.position.set(at[0], at[1], at[2]);
        g.rotation.y = yaw;
        g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.receiveShadow = true; });
        this.scene.add(g);
        sink?.(g);
      });
    };
    // The tripod faces +X out of the builder. Object yaw maps +X to (cos yaw, 0, -sin yaw), so
    // to aim the lens along (dx, dz) the yaw is atan2(-dz, dx).
    //
    // Aimed at the BACKDROP, derived from where the backdrop actually is rather than typed as a
    // constant: the tripod stands beside the table (PHOTO_INTERACT is 0.8 m from the table
    // centre and a 1.5 m tripod there is inside the player), so a flat PI/2 would point the lens
    // PARALLEL to the backdrop — a camera set up to photograph the side wall. Moving the photo
    // table now moves the aim with it.
    const photoRoom = ROOMS.find((r) => r.name === 'Photo Room');
    const backdropZ = (photoRoom?.z0 ?? -12) + WALL_T / 2 + RAIL_T;
    const CAM_X = -2.5;
    const CAM_Z = -10.4;
    const camYaw = Math.atan2(-(backdropZ - CAM_Z), PHOTO_POS[0] - CAM_X);
    // TIER 3 ONLY. This prop is a field camera joined to its tripod, so shipping it at every
    // tier put a large-format rig in front of a tier-1 player whose card said INSTANT CAMERA, three
    // sheets, no autofocus. `applyRoomLighting` shows it when the ladder says so.
    dress('models/props/cameratripod.glb', [CAM_X, 0, CAM_Z], camYaw, g => { this.tripodGlb = g; });

    // The tier 1-2 camera, ON THE SHELF. The table top is 0.08 thick centred at y 0.8, so its
    // surface is 0.84 and the prop's origin is at its base. Set down pointing at the backdrop
    // (the yaw formula above, same derivation) rather than squared to the room: it reads as a
    // camera that was mid-shot, and `setPhotoCamHeld` lifting it is then a camera being picked
    // up rather than a prop blinking.
    //
    // Off to one side of the table rather than centred, because the gun goes on the shelf too
    // and two props dead centre on a 1.4 m top read as one blob from the interact point.
    dress('models/props/camerabody.glb',
      [PHOTO_POS[0] - 0.42, 0.84, PHOTO_POS[1] + 0.12], camYaw, g => { this.camBodyGlb = g; });
    // ⚠ THE KIT IS ON THE SHELF, NOT ON THE BENCH. Its origin is at its base, so it rests on the
    // lower board (SHELF_BOARD_LOW + half the board's 0.05 thickness). It used to sit at
    // BENCH_POS + 0.2 m on the bench top, which is where the gun now lies while it is being
    // cleaned — two props on one 1.8 m surface, reading as one blob under the clean card.
    dress('models/props/benchkit.glb', [SHELF_X, SHELF_BOARD_LOW + 0.025, SHELF_Z], Math.PI);
  }

  /** Drop the staged furniture so the next frame redraws it with the GLBs that just landed. */
  private rebuildStaging(): void {
    for (const g of this.stagingMeshes) {
      this.scene.remove(g);
      g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry?.dispose?.(); });
    }
    this.stagingMeshes = [];
    // The colliders are NOT touched here — a GLB landing does not move a box — but the memo has to
    // be cleared anyway so the next frame re-derives them rather than trusting a list that this
    // method's caller may have rebuilt alongside the meshes.
    this.stagingBoxWant = -1;
  }

  /** Load the holster GLB (T37). Props built before it resolves fall back to the box
   *  and are rebuilt once it lands — same shape as the gun GLBs, and for the same
   *  reason: the boot usually preloads it, but a cache miss must not strand boxes. */
  private loadHolsterGlb(): void {
    const url = 'models/props/holster.glb';
    const adopt = (scene: THREE.Group): void => {
      scene.traverse(obj => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) mesh.castShadow = true;
      });
      this.holsterGlb = scene;
      // rebuild anything already placed as a box
      for (const mesh of this.holsterMeshes.values()) this.scene.remove(mesh);
      this.holsterMeshes.clear();
    };
    const cached = takeGlb(url);
    if (cached) {
      adopt(cached);
      return;
    }
    new GLTFLoader().load(
      url,
      gltf => adopt(gltf.scene),
      undefined,
      () => console.warn('holster glb failed to load — keeping box props'),
    );
  }

  // ---- physics (T08) ----

  private async initPhysics(): Promise<void> {
    await RAPIER.init();
    this.physWorld = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    // static floor
    const floor = this.physWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    this.physWorld.createCollider(RAPIER.ColliderDesc.cuboid(24, 0.5, 18).setFriction(0.9), floor);
    // static walls from the same AABBs the player collision uses (floor-level only)
    for (const b of this.wallBoxes) {
      const body = this.physWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation((b.x0 + b.x1) / 2, WALL_H / 2, (b.z0 + b.z1) / 2)
      );
      this.physWorld.createCollider(
        RAPIER.ColliderDesc.cuboid((b.x1 - b.x0) / 2, WALL_H / 2, (b.z1 - b.z0) / 2).setFriction(0.5),
        body
      );
      // T78 — the interior's share is remembered, because `rebuildInterior` has to remove these
      // bodies and make new ones from the new rects. A body left standing is an INVISIBLE wall in the
      // shape of the wall that used to be there, which is worse than no swap at all.
      if (this.interiorBoxes.includes(b)) this.interiorBodies.push(body);
    }
    // kinematic capsule for the player — pushes crates, isn't pushed
    this.playerBody = this.physWorld.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(this.pos.x, 0.75, this.pos.z)
    );
    this.physWorld.createCollider(RAPIER.ColliderDesc.capsule(0.35, 0.35), this.playerBody);
    this.physReady = true;
    // Physics comes up asynchronously, but bodies are only spawned inside sync(). If
    // nothing dispatches after init lands, crates render with no rigid bodies at all —
    // a latent race that shows up as "bodies: 0" until the next state event. Re-sync
    // here so the world is correct the moment it is ready, whatever the timing.
    if (this.lastState) this.sync(this.lastState);
  }

  private spawnGunBody(gun: Gun): void {
    if (!this.physWorld) return;
    // Yaw the body at spawn (T46). Physics owns the mesh transform from here on, so this
    // is the only lever on which way a heap's guns face — without it every body starts
    // axis-aligned and a pile of 34 rifles settles into an identical rack.
    // Y-rotation only, which also leaves the collider's vertical offset (0, hy*G, 0)
    // unaffected; the box turns with the gun so collision still matches the visual.
    const yaw = gun.rot ?? 0;
    const body = this.physWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(gun.x, 0.12, gun.z)
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
        // guns shouldn't skate across the floor when bumped (playtest feedback)
        .setLinearDamping(0.6).setAngularDamping(1.5)
    );
    // collider rides above the body origin (mesh origin = base of the prop); half-extents
    // are measured from the resolved GLB (T38), falling back to the family table
    const [hx, hy, hz] = this.gunColliders.get(gun.id) ?? GUN_COLLIDER[gun.model ?? 'rifle'];
    this.physWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(hx * GUN_SCALE, hy * GUN_SCALE, hz * GUN_SCALE).setTranslation(0, hy * GUN_SCALE, 0).setFriction(0.95),
      body
    );
    this.bodies.set(gun.id, body);
  }

  private spawnPackageBody(pkg: Package): void {
    if (!this.physWorld) return;
    const body = this.physWorld.createRigidBody(
      // ⚠ `pkg.y` is the author's placement, not a hint: the T75 holster pile is two crates deep
      // and a body dropped on the floor cannot climb onto its neighbour. 0.05 is the floor case
      // (the collider hangs +0.33 below the body, so y=0.05 puts its base on the slab).
      RAPIER.RigidBodyDesc.dynamic().setTranslation(pkg.x, (pkg.y ?? 0) + 0.05, pkg.z)
        // crates felt weightless at default density (~0.4 kg) and skated when
        // bumped; ~10 kg + strong damping + high friction reads as packed freight
        .setLinearDamping(1.5).setAngularDamping(2.5)
    );
    this.physWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(0.4, 0.33, 0.4).setTranslation(0, 0.33, 0)
        .setFriction(0.95).setDensity(25),
      body
    );
    this.bodies.set(pkg.id, body);
  }

  private removeBody(id: string): void {
    const body = this.bodies.get(id);
    if (body && this.physWorld) this.physWorld.removeRigidBody(body);
    this.bodies.delete(id);
  }

  private stepPhysics(dt: number): void {
    if (!this.physWorld || !this.physReady) return;
    if (this.playerBody) {
      this.playerBody.setNextKinematicTranslation({ x: this.pos.x, y: 0.75, z: this.pos.z });
    }
    // dt arrives in SECONDS from the render loop (t - last)/1000, clamped to 0.1 there.
    // (Was: Math.min(dt, 50)/1000 — treated seconds as ms, sim ran 1000x slow-mo so
    // props floated and spun lazily. Clamp here too so tab-out frames don't explode it.)
    this.physWorld.timestep = Math.min(dt, 0.05);
    const t0 = performance.now();
    this.physWorld.step();
    this.perfPhysMs = this.perfPhysMs * 0.9 + (performance.now() - t0) * 0.1;
    for (const [id, body] of this.bodies) {
      const mesh = this.gunMeshes.get(id) ?? this.packageMeshes.get(id);
      if (!mesh) continue;
      const t = body.translation();
      const r = body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Where dropped props land: ~0.9 m in front of the player. Spawning a dynamic
   *  body *inside* the kinematic capsule caused odd ejection/interactions on drop. */
  dropSpot(dist = 0.9): [number, number] {
    return [this.pos.x - Math.sin(this.yaw) * dist, this.pos.z - Math.cos(this.yaw) * dist];
  }

  /** physics owns the visual position of loose props; engine coords are the fallback */
  private physPos(id: string, ex: number, ez: number): [number, number] {
    const body = this.bodies.get(id);
    if (body) {
      const t = body.translation();
      return [t.x, t.z];
    }
    return [ex, ez];
  }

  // ---- movement + collision ----

  private distXZ(x: number, z: number): number {
    return Math.hypot(this.pos.x - x, this.pos.z - z);
  }

  /**
   * Is this point in front of the player rather than behind them?
   *
   * `nearby()` and `doorTarget()` were BOTH pure distance, so walking past a pile of rodent
   * droppings and turning around stopped the doorway behind you from being reachable: the
   * prompt named the litter you had already walked past, while a door sat at the same distance
   * in plain sight the other way. Distance is a fine tie-break and the wrong gate.
   *
   * This is the camera-plane test and nothing more — anything behind you is not a target, and
   * everything in front of you still competes on distance. A wider FOV wedge was considered and
   * deliberately not built: it would change WHICH target wins rather than removing the
   * impossible one, and the reported bug is entirely about the impossible one.
   *
   * Standing exactly on a point counts as in view. There is no direction to it, and dropping it
   * would make the cot or the desk unreachable at the moment you arrive.
   */
  /**
   * Half-angle of the "plainly visible" wedge, derived from the REAL camera rather than
   * guessed, so the ranking matches what is actually on screen instead of a constant that
   * drifts when the lens changes.
   */
  private viewHalfAngle(): number {
    const cam = this.camera;
    if (!cam) return 0.9; // ~52 deg, a stand-in for a wide first-person view
    const v = (cam.fov * Math.PI) / 180;
    return Math.atan(Math.tan(v / 2) * (cam.aspect || 1.6));
  }

  /**
   * How plainly is this point visible? 2 = inside the view wedge, 1 = in front of the camera
   * plane but out to the side, 0 = behind, so not a target at all.
   *
   * Distance alone picked the litter you had just walked past over the doorway you were
   * looking at. Visibility is the better first key: you interact with the thing you are
   * looking at, and proximity is the tie-break WITHIN a visibility band.
   *
   * Horizontal only, deliberately. Pitch would make the answer change when you look at the
   * ceiling while standing over something, which reads as the target vanishing rather than as
   * being out of view.
   */
  private viewRank(x: number, z: number): number {
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return 2;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const cos = (dx * fx + dz * fz) / len;
    if (cos <= 0) return 0;
    return cos >= Math.cos(this.viewHalfAngle()) ? 2 : 1;
  }

  private inFrontOf(x: number, z: number): boolean {
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    if (dx === 0 && dz === 0) return true;
    // The renderer's forward in XZ, from the yaw (see the movement integration).
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    return dx * fx + dz * fz > 0;
  }

  /**
   * Does the segment (ox,oz) + t*(dx,dz), t in [0,1], cross this box? Slab method: clip the
   * parametric interval against each axis pair and report whether anything survives.
   */
  private static segHitsBox(ox: number, oz: number, dx: number, dz: number, b: WallBox): boolean {
    let t0 = 0;
    let t1 = 1;
    const clip = (p: number, d: number, lo: number, hi: number): boolean => {
      if (Math.abs(d) < 1e-9) return p >= lo && p <= hi; // parallel: only hits if already inside
      let ta = (lo - p) / d;
      let tb = (hi - p) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      return t0 <= t1;
    };
    if (!clip(ox, dx, b.x0 - LOS_INSET, b.x1 + LOS_INSET)) return false;
    return clip(oz, dz, b.z0 - LOS_INSET, b.z1 + LOS_INSET);
  }

  /**
   * Can the player's hand reach a point, or is there a solid between them?
   *
   * Tested against `wallBoxes` — the SAME boxes the player collides with — rather than a
   * second occluder list. Two things fall out of that for free:
   *
   *  - **A shut door blocks and an open one does not, with no door logic at all.** Opening a
   *    leaf pushes its box into `wallBoxes` and closing pulls it back out, so the door is
   *    occluded exactly while it is shut.
   *  - **A doorway is a real gap.** `addWall` splits a run around its openings and only pushes
   *    ground-level slabs (`y0 === 0`), so the lintel above a doorway is not in the list and
   *    sight passes over/through it as it should.
   *
   * The cost of the shared list is that furniture blockers are occluders too: you cannot reach
   * across the trading desk any more than you can walk through it. That is one rule with no
   * exception rather than a special case that has to be maintained separately.
   *
   * Boxes containing the player are skipped. A camera that ends up clipped inside a collider —
   * which physics jitter can do — would otherwise report the entire map as occluded instead of
   * just the one box it is standing in.
   */
  private lineOfSight(tx: number, tz: number): boolean {
    const ox = this.pos.x;
    const oz = this.pos.z;
    const dx = tx - ox;
    const dz = tz - oz;
    for (const b of this.wallBoxes) {
      if (ox > b.x0 && ox < b.x1 && oz > b.z0 && oz < b.z1) continue;
      if (WarehouseRenderer.segHitsBox(ox, oz, dx, dz, b)) return false;
    }
    return true;
  }

  private collides(x: number, z: number): boolean {
    for (const b of this.wallBoxes) {
      if (x > b.x0 - PLAYER_R && x < b.x1 + PLAYER_R && z > b.z0 - PLAYER_R && z < b.z1 + PLAYER_R) {
        return true;
      }
    }
    return false;
  }

  /**
   * T70 — set by the clean bench. It locks LOCOMOTION only: the bench is a MODE the player stands
   * in, not a place they walk to and keep walking, and WASD would carry them away from the thing
   * they are cleaning.
   *
   * ⚠ LOOK IS **NOT** IN HERE, and the reason it once was no longer true. Look was locked because
   * the gun being cleaned was a CHILD of the camera — welded to the screen — so mouse look swung
   * the room around a gun that never moved, which read as the gun moving. The gun is ON THE BENCH
   * now (`BENCH_SUBJECT`), a world object like everything else in the room, so turning the head
   * leaves it exactly where it lies. That is the whole premise the old lock rested on, and with the
   * premise gone the lock went with it: **the mouse is how the player aims the fluid and the rag.**
   *
   * ⚠ A QUERY THE LOOP READS, not a flag pushed from an effect. The renderer owns the key set and
   * adds to it on its own listener, so the component eating the keydown is not enough — that is
   * exactly the two-drivers trap `busy` already documents.
   */
  moveLocked = false;

  private movePlayer(dt: number): void {
    // While the rig is being flown to a posture, WASD is a NOOP. The component already eats
    // the keydown, but it does not own this listener — the renderer adds to `keys` on its own
    // — and steering a camera that is simultaneously being eased to the chair is two drivers.
    if (this.busy || this.moveLocked) return;
    const forward = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafe = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    if (!forward && !strafe) return;

    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const crouch = this.keys.has('KeyC');
    const speed = MOVE_SPEED * (crouch ? CROUCH_SPEED : sprint ? SPRINT_MULT : 1) * dt;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward is -Z in camera space
    const dx = (-sin * forward + cos * strafe) * speed;
    const dz = (-cos * forward - sin * strafe) * speed;

    // per-axis move with wall collision (slide along walls)
    const nx = this.pos.x + dx;
    if (!this.collides(nx, this.pos.z)) this.pos.x = nx;
    const nz = this.pos.z + dz;
    if (!this.collides(this.pos.x, nz)) this.pos.z = nz;

    // Backstop, derived from the map — see MAP_BOUNDS. This used to be hardcoded
    // (-16.5..16.5, -11.5..11.5), which silently became an invisible wall the moment
    // the annex was added: the whole south side of the work room was unreachable on
    // foot no matter what the wall boxes said.
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, MAP_BOUNDS.x0, MAP_BOUNDS.x1);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, MAP_BOUNDS.z0, MAP_BOUNDS.z1);
  }

  private checkRoom(): void {
    const room = this.roomAt(this.pos.x, this.pos.z);
    if (room !== this.currentRoom) {
      this.currentRoom = room;
      this.onRoomChange?.(room);
    }
  }

  /**
   * Same shape as checkRoom(): fire only when the answer changes, so the loop is not
   * poking a client signal sixty times a second. Compared by kind+id rather than by
   * identity because nearby() builds a fresh object on every call.
   */
  private checkNearby(): void {
    if (!this.lastState) return;
    const t = this.nearby(this.lastState);
    // A doorway's own state is part of its identity as far as the prompt goes: the verb
    // flips between OPEN and CLOSE when the leaf moves, and the leaf moving is not a
    // nearby change. Without this the prompt keeps offering the action you just took —
    // close a door and it still says CLOSE until you walk away and back.
    const leaf = t?.kind === 'door' ? (this.doorOpen(t.id) ? 'open' : 'shut') : '';
    const key = t ? `${t.kind}:${t.id}${leaf ? ':' + leaf : ''}` : '';
    if (key === this.nearbyKey) return;
    this.nearbyKey = key;
    this.onNearbyChange?.(t);
  }

  // ---- input ----

  private resize = (): void => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    // Re-asserted every resize: a devicePixelRatio change (screen dragged between monitors)
    // does not fire setSize on its own.
    this.renderer.setPixelRatio(this.nativeRatio());
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // the overlay camera is a child, so only its PROJECTION needs copying; the
    // transform comes along for free
    this.overlayCam.fov = this.camera.fov;
    this.overlayCam.aspect = this.camera.aspect;
    this.overlayCam.near = this.camera.near;
    this.overlayCam.far = this.camera.far;
    this.overlayCam.updateProjectionMatrix();
    // Grain cells are sized in CSS pixels on purpose. The pass now runs at NATIVE, so keying
    // it to the drawing buffer would make grain finer on a retina display than on a 1x one —
    // an aesthetic effect should not change size when you move screens.
    this.lensPass.uniforms['res'].value.set(w / GRAIN_CELL_CSS, h / GRAIN_CELL_CSS);
    // The photo sim's blur radii are in PIXELS, so they need the buffer's own pixel size — see
    // `simPx` on the shader's uniform list for why `res` is the wrong unit here.
    this.lensPass.uniforms['simPx'].value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
  };

  /** Live internal-resolution tuning (console aid: `__warehouse.setResScale(x)`).
   *  Lowers the SCENE only — the canvas stays native, so the grain and CA stay crisp while
   *  the geometry goes crunchier. 1 = the scene matches the canvas; below 1 is the lo-fi look. */
  setResScale(scale: number): void {
    const s = Math.max(0.15, Math.min(2, scale));
    this.composer.setPixelRatio(s);
    this.resize();
  }

  /** Canvas backing-store ratio. Capped at 2 so a 3x phone does not push the lens pass
   *  (three texture fetches plus a dozen hashes) past a comfortable frame time. */
  private nativeRatio(): number {
    return Math.min(window.devicePixelRatio || 1, 2);
  }

  private onPointerLockChange = (): void => {
    this.applyLock(document.pointerLockElement === this.canvas);
  };

  /**
   * ⚠ THE LOCK FLAG IS RECONCILED AGAINST THE DOM, NOT TRUSTED FROM THE EVENT (2026-12-30).
   *
   * `locked` used to be written in exactly one place — the `pointerlockchange` handler. That is
   * fine while the event always arrives, and the browser does not always send it. Walk away from
   * the machine and the lock goes: an alt-tab, a locked screen, the tab being throttled or
   * hidden, the OS taking focus. Some of those paths drop `pointerLockElement` without our
   * handler ever running, and then `this.locked` stays TRUE against a canvas that is no longer
   * locked. The consequences compound, which is why it read as "sometimes":
   *
   *   - the component gates its click-to-play overlay on `!locked()`, so with the flag stuck
   *     true there is NOTHING TO CLICK. No overlay, no prompt, no way back but a reload;
   *   - `onMouseMove` still passes its `!this.locked` guard, but `movementX` is 0 without a
   *     real lock, so the mouse does nothing and looks broken rather than unavailable;
   *   - Escape is no help either — there is no lock left for it to exit.
   *
   * So the truth is read from the document rather than recalled from an event that may not
   * have come. `applyLock` is the one writer and it only fires the callback on a CHANGE, so
   * calling this every frame costs one property read and no signal churn.
   */
  private syncLock(): void {
    this.applyLock(document.pointerLockElement === this.canvas);
  }

  /** The only writer of `locked`. Idempotent: a same-value call does nothing at all. */
  private applyLock(next: boolean): void {
    if (next === this.locked) return;
    this.locked = next;
    if (!next) this.releaseKeys();
    this.onLockChange?.(next);
  }

  /**
   * A request the browser refused. Without this a failed `requestPointerLock()` is silent:
   * the overlay stays up, the click appears to do nothing, and the player has no way to tell
   * "the browser said no" from "the game is broken". Chrome throttles re-requests briefly
   * after the player exits a lock with Escape, so the first click back in can genuinely fail.
   */
  private onPointerLockError = (): void => {
    console.warn('[warehouse] pointer lock request refused — click again to retry');
    this.applyLock(false);
    this.onLockChange?.(this.locked);
  };

  /**
    Drop every held key. `keys` is only ever added to on keydown and removed on keyup, so a key
    held when the lock drops — the debug panel opening, an alt-tab, Escape — never gets its
    keyup and stays "held" for the rest of the page's life. Walking then resumes on its own the
    moment control comes back, in whatever direction the player stopped pressing, which reads
    exactly like being dragged somewhere. It only looks like the drag stops while the debug
    panel is up because `movePlayer` is gated on `locked`, so an unlocked stuck key is inert.
   */
  private releaseKeys(): void {
    this.keys.clear();
  }

  private onBlur = (): void => {
    this.releaseKeys();
    // Losing focus very often takes the lock with it. Re-read the document rather than waiting
    // for an event that, per `applyLock`, is not guaranteed to come.
    this.syncLock();
  };

  private onMouseMove = (e: MouseEvent): void => {
    // Same rule as WASD: while a posture is playing the heading is the animation's, not the
    // player's. Left live it fought the ease on every axis it owns, which is also how a settle
    // could be pushed off its arrival for as long as the player kept moving the mouse.
    if (!this.locked || this.busy) return;
    // ⚠ The pan yields to the mouse BEFORE it is applied, not after: easing toward a target the
    // player is simultaneously moving away from is the tug-of-war `cancelRatPan` exists to avoid.
    this.cancelRatPan();
    this.yaw -= e.movementX * 0.0022;
    this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.4, 1.4);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Backquote') this.togglePerf();
    // ⚠ WASD ends the reveal pan too. The camera turning down to watch rats while the player walks
    // away from them is the same failure as the settle dragging them through a wall, arrived at
    // from the other side: the pan owns the aim and the player owns the body, and the two should
    // never be pulling in different directions.
    if (MOVE_KEYS.has(e.code)) this.cancelRatPan();
    this.keys.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  // ---- perf overlay (prototype debug aid; toggle with Backquote / ~) ----
  private perfEl: HTMLDivElement | null = null;
  private perfSpark: HTMLCanvasElement | null = null;
  private perfText!: HTMLDivElement;
  private perfLast = 0;
  private perfAccum = 0;
  private perfFrames: number[] = []; // last ~120 frame deltas (ms)
  private perfPhysMs = 0; // EMA of Rapier step() cost

  togglePerf(): void {
    if (this.perfEl) {
      this.perfEl.remove();
      this.perfEl = null;
      this.perfSpark = null;
      return;
    }
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;right:12px;bottom:12px;z-index:50;background:rgba(10,12,16,0.82);'
      + 'color:#9fe8b0;font:11px/1.5 ui-monospace,Menlo,monospace;padding:8px 10px;'
      + 'border-radius:6px;pointer-events:none;white-space:pre;';
    const text = document.createElement('div');
    const spark = document.createElement('canvas');
    spark.width = 150;
    spark.height = 32;
    spark.style.cssText = 'display:block;margin-top:6px;background:rgba(255,255,255,0.06);border-radius:3px;';
    el.append(text, spark);
    document.body.appendChild(el);
    this.perfEl = el;
    this.perfText = text;
    this.perfSpark = spark;
    this.perfFrames = [];
    this.perfLast = 0;
  }

  /** Called from the render loop each frame while the overlay is up. DOM writes are
   *  throttled to ~2 Hz; the sparkline itself redraws on the same cadence. */
  private perfTick(t: number): void {
    if (this.perfLast > 0) {
      const d = t - this.perfLast;
      this.perfFrames.push(d);
      if (this.perfFrames.length > 120) this.perfFrames.shift();
    }
    this.perfLast = t;
    this.perfAccum += t;
    if (this.perfAccum < 500 || this.perfFrames.length < 2) return;
    this.perfAccum = 0;
    const n = this.perfFrames.length;
    const avg = this.perfFrames.reduce((a, b) => a + b, 0) / n;
    const worst = Math.max(...this.perfFrames);
    const info = this.renderer.info.render;
    this.perfText.textContent =
      `fps ${(1000 / avg).toFixed(0)}  frame ${avg.toFixed(1)}ms (worst ${worst.toFixed(1)})`
      + `\nphys ${this.perfPhysMs.toFixed(2)}ms  bodies ${this.bodies.size}`
      + `\ndraws ${info.calls}  tris ${(info.triangles / 1000).toFixed(0)}k  (\` to close)`;
    const ctx = this.perfSpark?.getContext('2d');
    if (ctx && this.perfSpark) {
      ctx.clearRect(0, 0, 150, 32);
      // 32px tall = 33ms (≈30fps floor); bars above that clip at the top.
      ctx.fillStyle = '#4d8f5f';
      this.perfFrames.forEach((d, i) => {
        const h = Math.min(d / 33, 1) * 30;
        ctx.fillRect(150 - this.perfFrames.length + i, 32 - h, 1, h);
      });
    }
  }
}
/**
 * T78 — exchange two rooms' IDENTITIES between fixed slots.
 *
 * ⚠ This is the whole of what "swap rooms" now means, and it exists because the alternative — moving
 * the rects and deriving walls from them — moved the building. That re-cut doorways, put three doors on
 * one wall and made rooms bleed into each other. The rects here never change; only the name each one
 * carries does.
 *
 * ⚠ Written to BOTH tables. `ROOMS` is the renderer's copy, built by mapping over the engine's
 * `ROOM_RECTS`, so they are separate objects: swapping in one only would leave the renderer calling a
 * rect "Photo Room" while the engine called the same rect "Office", and the two layers would disagree
 * about which room the player is standing in.
 */
export function swapRoomIdentities(a: string, b: string): boolean {
  if (a === b) return false;
  const ia = ROOMS.findIndex((r) => r.name === a);
  const ib = ROOMS.findIndex((r) => r.name === b);
  if (ia < 0 || ib < 0) return false;
  const tmp = ROOMS[ia].name;
  ROOMS[ia].name = ROOMS[ib].name;
  ROOMS[ib].name = tmp;
  for (const tbl of [ROOM_RECTS]) {
    const ja = tbl.findIndex((r) => r.name === a);
    const jb = tbl.findIndex((r) => r.name === b);
    if (ja >= 0 && jb >= 0) {
      const t = tbl[ja].name;
      tbl[ja].name = tbl[jb].name;
      tbl[jb].name = t;
    }
  }
  return true;
}

/**
 * Debug/test probe: the live room rectangles.
 *
 * ⚠ Added because the tiling check could not see them: `ROOMS` is module-private, so every probe had to
 * infer room geometry by probing `roomAt()` on a grid, which is both slow and indirect. Exposing the
 * array itself lets a test ask "does this still tile?" directly.
 */
export function liveRoomRects(): { name: string; x0: number; x1: number; z0: number; z1: number }[] {
  return ROOMS.map((r) => ({ name: r.name, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 }));
}
