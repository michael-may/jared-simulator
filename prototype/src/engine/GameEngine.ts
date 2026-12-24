import { EventBus } from './EventBus';
import { BASE_GAME_EPOCH_MS, INGAME_SPEED, wakeMinutes, wakeLabel } from './Env';
import investablesJson from '../assets/game/investables.json';
import eventsJson from '../assets/game/events.json';
import rulesJson from '../assets/game/rules.json';
import progressionJson from '../assets/game/progression.json';
import { mailDef, fillMail } from './mail-content';
import { GUN_CONTENT, GunSpawn, gunContentById, isKnownGunLabel, rollGun } from './gun-content';
import {
  ConditionSpec,
  EffectSpec,
  RuleDef,
  RuleDispatcher,
  TriggerSpec,
  loadRules,
} from './Rules';
import { CalendarScheduler, ScheduledEventState } from './CalendarScheduler';
import {
  Session, isBusinessDay, isoDate, marketSession, DELIVERY_HOUR, SETTLEMENT_HOUR,
  isLastTradingDayOfWeek,
} from './MarketCalendar';
import { hourLabel } from './clock-text';
import { GameClock } from './GameClock';
import { SaveSystem } from './SaveSystem';
import { cleanAllRegions, foulOf, growFoul, setFoulRegion } from './fouling';
import { ladderRungs, levelFor, levelOf, rungOfGear, paletteRungs } from './ladder';
import {
  AccountName,
  Asset,
  Bill,
  CalendarEventDef,
  Command,
  CommandResult,
  GameState,
  RoomLock,
  Gun,
  PendingMail,
  Phase,
  GunModel,
  Delirium,
  Holster,
  LogBook,
  Package,
  TrashItem,
  InvestableDef,
  Position,
  Transaction,
  TxKind,
  TxStatus,
  DeliveryMode,
  REENTRY_POS,
} from './types';


// ---- tuning constants (prototype values) ----
/**
 * The seed-money grant from the rich uncle. **Tuning, and deliberately not yet
 * settled** (docs/event-system.md §11): a small grant makes the investable-slot
 * price gate actually bind, a large one makes it decorative. Arrives by *claiming*
 * the onboarding email, not at newGame — the run starts at $0.
 */
export const SEED_GRANT = 1_000;
/**
 * The hole Jared starts in, held as a NEGATIVE savings balance (back rent).
 *
 * Savings was chosen over a business/brokerage debt because those three are the only
 * places the broke-kick, the bill payment split and the game-over `liquid` check read,
 * and all three misbehave on a negative: the kick condition stays true forever, the
 * bill split inverts sign (a $250 bill measured moving $2,250 out of business while
 * erasing a $2,000 brokerage debt), and an unpayable bill is instant game over.
 * Savings is read in four places total — init, the cashOut `+=`, the save migration and
 * the netWorth sum — none of which care about sign.
 *
 * Consequences this buys: cashing out the seed does NOT unlock anything (1,000 banked
 * against 2,000 owed is still a deficit), so the "cash out everything to unlock the
 * ladder" exploit is gone structurally rather than by special case; and netWorth
 * correctly reports a negative number, which is the truth.
 *
 * Prototype tuning: 2,000 is a first guess, not a settled balance. See T15.
 */
export const STARTING_DEBT = 2_000;
/** @deprecated the starting allotment moved to the seed-money claim; kept for save compat */
export const START_CAPITAL = SEED_GRANT;
/** inbox tag tying the uncle's letter to the claim (rules.json + claimSeed agree on this) */
const UNCLE_TAG = 'uncle-seed';

/**
 * The sender's name out of a mail catalog's `from`, which is written as "Name (Role)".
 *
 * The LETTER is the source of truth for who sent it. The seed claim used to carry its own
 * hardcoded "Uncle Ray", which named a person who appears in no catalog anywhere — the
 * letter it credits is from Uncle Cornelius, so the ledger and the toast contradicted the
 * mail the player had just read. Reading `from` means renaming the uncle in mail.json
 * moves the ledger, the toast and the letter together, and they cannot drift again.
 *
 * Falls back to the whole string if a `from` ever stops following the convention, because
 * a missing name in a ledger row is worse than a role in parentheses.
 */
function senderName(from: string): string {
  const m = /^\s*([^(]+)/.exec(from);
  return (m ? m[1] : from).trim() || from;
}
// HOLSTER_VALUE (a $500 business-account pickup) was removed deliberately: holsters are
// being recontextualized as a gag whose payoff is delirium relief, and the delirium system
// does not exist yet (DESIGN §4.8 sleep is TBD; sleepAtCot is a stub). Removing the cash
// also removes the "safety valve when you run out of money" role DESIGN §1.1 gave them —
// that gap is accepted for now and is tracked in DESIGN.md, not silently papered over.
// A MILESTONE, not a gate. It used to be what `returnToTrading` refused below; the desk is
// now always usable, and the number survives only as the goal the HUD counts toward.
export const BROKER_GOAL = 5_000;
/**
 * How much of a gun's value fouling destroys at rust = 1.0. RAISED from 0.8 to 0.95 in
 * T46 (a fully fouled gun keeps 5%, not 20%) because the run now starts with every gun
 * maximally fouled and no deliveries: the struggle is meant to be selling inventory well
 * below its ideal value. ⚠ This constant was declared and documented in types.ts but
 * NEVER USED before T46 — `gunValue` computed `1 - rust`, so a fully fouled gun sold for
 * exactly $0. If you touch the fouling economy, check both sites.
 *
 * ⚠ DO NOT LOWER THIS TO FIX A PHOTO COMPLAINT. It was lowered to 0.6 on 2026-12-24 and reverted
 * the same day: *"we weren't adjusting the actual condition ramp, that seemed fine, we were just
 * wanting to change how it affected the PHOTO."* Two reasons it was the wrong lever, both
 * observed on screen: the CONDITION segment of the carry bar GREW without any cleaning (the same
 * rust now paints six cells instead of one, so the bar stopped describing what scrubbing does),
 * and the term the complaint was actually about — how fouling costs the SHOT — is
 * `PHOTO_FOUL_LOSS`, which this never touched. The condition ramp is the sale-price ramp.
 */
export const RUST_VALUE_LOSS = 0.95;
// pipeline (T03) — prototype tuning
export const CLEAN_STEP = 0.06; // fouling removed per scrub tick

/**
 * The deepest clean each supply tier can reach, as a fouling FLOOR (tickets/T69).
 * Index 0 is the baseline tier, so `CLEAN_FOUL_FLOOR[cleanTier - 1]`.
 *
 * ⚠ This replaces `CLEAN_CAP_BASELINE = 0.25`, which moved DOWN A RUNG on the user's ruling:
 * "76 is way too high for tier 1 — that should likely be tier 2, with tier 3 being 100." So
 * 0.25 is now tier 2's floor and tier 3 reaches spotless outright. Value is
 * `1 - RUST_VALUE_LOSS * fouling`, so these are 57%, 76% and 100% of clean value.
 *
 * ⚠ THE FIRST ENTRY IS NOT A FREE NUMBER. Stink is the stage-2 cloud and stage 2 is
 * `rust >= 0.5` (`FOUL_STAGE_BREAKS`), so tier 1's floor must sit strictly BELOW 0.5 or the
 * gun it cleans still stinks — and "remove the stink" is the one thing tier 1 was described as
 * doing. From the opening pile at fouling 1.0 that means clearing more than half the fouling,
 * which is more than "maybe some of the dirt" implies; the two readings cannot both be literal.
 * 0.45 is the assumption made to break the tie. Moving it means re-checking
 * `src/render/gun-fouling.ts`, whose stage breaks MUST straddle it.
 */
export const CLEAN_FOUL_FLOOR = [0.45, 0.25, 0.0] as const;

/**
 * What the bench actually has, by tier. Prose lives here rather than in content because the
 * prompt NAMES the supplies and a prompt is a promise — but the numbers above are the tuning.
 */
export const CLEAN_SUPPLY_NAMES = ['PAPER TOWELS + WATER', 'BRAKE CLEANER + RAGS', 'SOLVENTS + PATCHES'] as const;
/**
 * THE 65/35 SPLIT. Of a gun's latent value, condition owns 65% and the photograph 35%.
 *
 * "that feels a little better. make sure condition outweighs the photo overall. probably a 65/35
 * split." (2026-12-24)
 *
 * These are SHARES OF LATENT, and they are the ceiling of each service, not a ratio applied to any
 * one gun: a spotless gun with a perfect print reaches `0.65 + 0.35 = 1.0` of latent exactly. A
 * filthy gun reaches neither, and on a filthy gun the photograph is the larger of the two — which is
 * the point of the previous ruling ("ANY photo should be worth something"), not a violation of it.
 * What the split guarantees is that the CEILING of condition is nearly double the ceiling of the
 * camera, so the gun you handled is worth more than the one you only looked at.
 *
 * ⚠ THESE REPLACE `NO_PHOTO_FACTOR = 0.5`, which said "staged without a photo sells at half price".
 * That stopped being true and a comment claiming it would be a label that lies: a spotless gun with
 * no photograph is now worth 65% of latent, not 50%. The old factor also forced the photograph to
 * be worth something only ABOVE 0.5, which is why a 0.48 shot used to be worth less than none — the
 * split removes the cliff instead of flooring over it.
 */
export const CONDITION_SHARE = 0.65;
export const PHOTO_SHARE = 0.35;

/**
 * THE BEST SHOT EACH CAMERA CAN BANK, as a photo factor (tickets/T69).
 *
 * "Each camera has a higher contribution to the total price threshold... tier 3 camera (good
 * shot) and tier 3 cleaning will bring a gun to its full latent value for sale."
 *
 * The tier caps the quality that can be BANKED, rather than scaling the shot down. A tier-1 camera
 * given a perfect shot banks 0.7; a tier-3 camera banks 1.0. So the photograph's ceiling is
 * `PHOTO_SHARE × this`, and the top rung needs BOTH tier-3 services: cleaning is the other half,
 * since `CLEAN_FOUL_FLOOR[2]` is 0.
 *
 * ⚠ "A camera that could not beat no photo at all would make the first room unlock a downgrade" is
 * now guaranteed STRUCTURALLY rather than by these caps sitting above an old floor: the photograph
 * is an ADDITIVE share, so any banked shot — 0.15 included — adds value that no amount of filth
 * multiplies away.
 */
export const PHOTO_TIER_CEIL = [0.7, 0.85, 1.0];

/** The photo factor a shot of this quality banks on this camera. Pure, for the tests. */
export function photoFactorOf(quality: number, photoTier: number): number {
  const ceil = PHOTO_TIER_CEIL[Math.min(PHOTO_TIER_CEIL.length - 1, Math.max(0, photoTier - 1))];
  return Math.min(ceil, Math.max(0, quality));
}
/**
 * Sheets of film a tier-1 instant camera carries (tickets/T69 Q7). Lives HERE rather than beside the
 * photo rig math because the engine owns the budget: it decrements `gun.shotsLeft` and refuses
 * the fourth shot, so the number has to be readable from the lower layer. The rig imports it
 * back down rather than keeping its own copy — two numbers for one fact is how an instant camera ends
 * up with three sheets on the label and four in the tank.
 */
export const PHOTO_SHOTS_TIER1 = 3;
/**
 * ⚠ THE TIER-1 FILM BUDGET IS SUSPENDED, on a playtest request (2026-12-24): *"space is NOT
 * working in my test. likely because i hit the 3 photo cap before. remove it for now."*
 *
 * It is a FLAG, not a deletion — the arithmetic, the constant and the card's sheet row are all
 * still here, because the budget is a design decision under review (T69 Q7) and the reason to
 * suspend it is that it reads exactly like a dead key while you are trying to test anything else.
 * Three sheets, one refused fourth shot: correct behaviour, indistinguishable from SPACE not
 * working. That is a real cost and it is written down on the ticket rather than hidden here.
 *
 * **What is lost while it is off:** the review screen's value estimate stops being a DECISION.
 * `gunValue` is deterministic in `photo`, so with unlimited retakes the loop is "re-shoot until
 * it stops moving" with nothing to weigh against the sheets you spent. If that reading is wrong
 * when it is put back, the number to move is `PHOTO_SHOTS_TIER1`, not this.
 */
export const PHOTO_SHEETS_ENABLED = false;

/**
 * How much light the PHOTO ROOM gives, by station tier — the ONE number for how dark the room
 * is (tickets/T69).
 *
 * Two consumers, one fact, and they cannot be allowed to disagree: the grade in
 * `station-rigs.ts` charges the player for a slow shutter in a dim room, and the warehouse
 * renderer builds the room's actual light from it. A room darker than the grade thinks is a
 * penalty for lighting the art did not provide; a room brighter is a free pass on a term the
 * card is still charging for.
 *
 * Tier 1 also FLICKERS (renderer-side — `updatePhotoRoom`), which is a state of this level
 * rather than a different brightness: the tube is dying, not dimmer by design.
 */
export const PHOTO_ROOM_LIGHT = [0.42, 1.0] as const;

/** `PHOTO_ROOM_LIGHT[tier - 1]`, clamped. Index 0 is tier 1. */
export function photoRoomLight(tier: number): number {
  return PHOTO_ROOM_LIGHT[Math.min(PHOTO_ROOM_LIGHT.length - 1, Math.max(0, Math.round(tier) - 1))];
}

/** One hashed cell value, 0..1. A plain integer mix so the engine layer does not depend on a
 *  render file (`hashUnitInt` lives there, hashing geometry ids). */
function hashCell(cell: number, salt: number): number {
  let h = Math.imul(cell ^ salt, 0x85eb_ca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2_ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * A failing fluorescent tube, 0..1 — the flicker stacked on top of `photoRoomLight`.
 *
 * It lives HERE rather than in the renderer because the grade consumes it: the renderer draws the
 * room and the shot is graded by the engine, and a flicker only one of them knows about is a room
 * that goes black while the photograph comes out fine. Same reason `photoRoomLight` is here.
 *
 * Deterministic in `t` (hashes of cells, no `Math.random`), so a screenshot of a flicker is
 * reproducible.
 *
 * TWO LAYERS, and the slow one is the mechanic.
 *
 *  - **The FLUTTER** (7 cells/s, ~143 ms) is what reads as a failing tube: the light being off and
 *    then on, in steps rather than sine-wobbles, because a smooth dip reads as a slow pulse.
 *  - **The SAG** (a 1.15 s cell) is what makes the shutter a decision. Flutter alone is a hazard
 *    you can ignore — every dropout is shorter than a blink, so the frame you get is a lottery and
 *    the right play is to press the button and hope. A sag lasts a second or three at a visibly
 *    lower level, so the room is measurably dark for a stretch, the meter drops and stays down,
 *    and the player has to choose: slow the shutter and take the smear, or wait for it to come
 *    back. That is the fight the request was after — "dim for a bit rather than JUST flashing".
 *
 * The two multiply, so the deepest moment is a dropout inside a sag, and the mildest is a full
 * tube in a bright stretch.
 *
 * ⚠ Tuning numbers, unplaytested. An earlier flutter-only mix (72% full / 20% at 0.34 / 8% at
 * 0.10, stepping 11×/s) barely registered for the reason above; the depth and rate fixes are in
 * the flutter, and the SAG levels/duty are new and unjudged. `SAG_LEVELS`' first entry is the
 * number to raise if the room spends too long unusable.
 */
export function photoTubeFlicker(t: number): number {
  // SAG: how dark the room is sitting, held for about a second at a time.
  const sagCell = Math.floor(t / 1.15);
  const sr = hashCell(sagCell, 0x9e37);
  const sag = sr < 0.62 ? 1 : sr < 0.86 ? 0.80 : 0.55;
  // FLUTTER: the stutter on top of whatever level the sag has the room at.
  const fr = hashCell(Math.floor(t * 7), 0x51ed);
  const f = fr < 0.55 ? 1 : fr < 0.80 ? 0.26 : 0.04;
  return sag * f * (0.94 + 0.06 * Math.sin(t * 31));
}
// The staging patch inside the Outgoing (sale floor) room. Single source for the
// engine's stage-slot grid AND the renderer's green floor marking — they were two
// typed copies and drifted: the room became its own ROOMS entry while the stage grid
// stayed on the old "zone in the work room" coordinates, so staging teleported guns
// into the main work room against the dock wall. Keep the grid derived from the patch
// so a map edit can't orphan it again.
/** A world-space rectangle. Renderer and engine both speak this, and neither owns it. */
export interface WorldRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * The sale floor room itself. ONE source, shared with `WarehouseRenderer.ROOMS`, which
 * is why the renderer entry is spread from it rather than typed out.
 *
 * ⚠ This is the second half of a drift that already happened once. The first time, the
 * stage grid was a second typed copy of the patch and a map edit orphaned it, so staging
 * teleported guns into the work room against the dock wall; that was fixed by deriving the
 * grid from the patch. This derives the PATCH from the ROOM, which is the level above —
 * without it, moving the sale floor to another map slot leaves the grid at the old world
 * coordinates inside whatever room now occupies them, and the player stages auctions in
 * the wrong room with no error at all (T54).
 */
export const SALE_FLOOR: WorldRect = { x0: 5, x1: 17, z0: 12, z1: 19 };

/**
 * The front door: where its interaction point sits, and how close the player must be to use it
 * (T74). Exported because TWO layers need the same numbers and they cannot both be right by
 * accident — `WarehouseRenderer.nearby()` decides whether to OFFER the exit, and `exitOutside`
 * decides whether to honour it. The renderer owns the camera, so only it can check the look;
 * the engine owns the consequence, so only it can refuse.
 *
 * ⚠ THE RANGE IS TIGHTER THAN THE SHARED INTERACT_RANGE (2.5 m) on purpose. This is the win
 * condition: at 2.5 m the offer reaches back across a third of the work room, and a player
 * walking a crate stack past the wall could end the run on an F pressed at something else.
 * 1.6 m is arm's reach plus a stride and still clears the wall collider with room to spare (the
 * player can stand at x≈16.5, which is 0.9 m out).
 */
export const FRONT_DOOR = { x: 15.6, z: 4, range: 1.6 };

/**
 * The staging patch inside a sale-floor room. Insets are asymmetric on purpose — the west
 * side leaves room to walk around the patch — and are written as offsets from the room so
 * that moving the room carries the patch with it.
 *
 * A pure function of the room, not a constant, so that when the layout system lands it is a
 * one-line change to call this with the sale floor's current bounds instead of the default.
 */
export function outgoingZoneIn(room: WorldRect): WorldRect {
  return {
    x0: room.x0 + 2,
    x1: room.x1 - 0.6,
    z0: room.z0 + 1.5,
    z1: room.z1 - 0.6,
  };
}

export const OUTGOING_ZONE = outgoingZoneIn(SALE_FLOOR);
// 5 across, rows down, inset inside the green patch. Max half-extent of a scaled gun
// is ~0.66 (shotgun), so the inset keeps props off the room walls.
/**
 * The staging grid. EXPORTED because the renderer has to draw a palette and a gaylord under the
 * guns, and a second copy of these numbers in the render layer is exactly the drift the stage-grid
 * overflow was caused by (ARCHITECTURE.md §4.3).
 */
export const STAGE_COLS = 5;
export const STAGE_X0 = OUTGOING_ZONE.x0 + 0.8;
export const STAGE_DX = (OUTGOING_ZONE.x1 - OUTGOING_ZONE.x0 - 1.6) / (STAGE_COLS - 1);
export const STAGE_Z0 = OUTGOING_ZONE.z0 + 0.8;
export const STAGE_DZ = 1.3;

/**
 * The staging grid's footprint, for the renderer to lay a palette under. Derived from the same
 * four constants rather than measured off the placed guns, so it cannot disagree with them.
 */
export const STAGE_FOOTPRINT = {
  x0: STAGE_X0 - STAGE_DX / 2,
  x1: STAGE_X0 + (STAGE_COLS - 1) * STAGE_DX + STAGE_DX / 2,
  z0: STAGE_Z0 - 0.65,
  z1: STAGE_Z0 + 0.65,
};

// --------------------------------------------------------------------------- staging furniture
//
// ⚠ THE LAYOUT LIVES HERE, NOT IN THE RENDERER. The engine decides where a staged gun goes and
// the renderer decides where the box it goes into stands; if those are two sets of numbers they
// drift, and the gun ends up hovering over empty floor. Everything below is read by BOTH sides.
//
// ⚠ `PALLET_DIMS`/`GAYLORD_DIMS` MUST MATCH references/blender-t68-builders.py. The GLBs are built
// to these numbers; changing one without the other means the guns sit in a box that does not fit
// them. The builder carries the matching note.

/**
 * Wooden palette, metres, pre-scale. Origin at its base.
 *
 * ⚠ All three numbers MUST match `build_palette()` in blender-t68-builders.py. This is the GMA #4 —
 * 48 x 40 in, the pallet every American warehouse is built around. `h` is the height the staged guns
 * stand on: the renderer offsets the gaylord by it and `stageSlot()` lifts every gun by it, so a
 * mismatch there is guns floating over, or sunk into, the pallet.
 *
 * It has been wrong twice and both wrongnesses are worth remembering. 1.10 x 0.90 x 0.177 was
 * near-square and inflated by cross battens no real pallet carries. 1.20 x 0.80 was the EUR/EPAL
 * pallet — barely longer than a GMA but 22 cm narrower, a long slab where a GMA is nearly 5:4, and
 * too shallow for the gaylord to sit on without hanging off both edges.
 */
export const PALLET_DIMS = { w: 1.219, d: 1.016, h: 0.140 };
/** Open gaylord sitting ON the palette, metres, pre-scale. Wall thickness is not interior. */
// ⚠ `h` MUST match `build_gaylord()` in blender-t68-builders.py. It was briefly dropped to 0.46 so
// the contents were visible; the user put it back at 0.90 and the readability problem was solved
// instead by standing the guns UP, so they lean out of the top of the box.
export const GAYLORD_DIMS = { w: 1.00, d: 0.82, h: 0.90, wall: 0.025 };

/**
 * Uniform scale applied to both props.
 *
 * ⚠ CAPPED BY SIGHTLINE, NOT BY TASTE. At 1.25 a gaylord on its palette tops out around 1.37 m,
 * under eye height (~1.7 m), so the row reads as staging equipment. Raising this is a decision
 * about whether the sale floor gets a wall across it.
 */
export const STAGING_SCALE = 1.25;

/**
 * How many palette+gaylord units stand in the row. Sized so THREE fit across Outgoing: the row
 * sits in the free strip BEHIND the gun grid (last row z 15.6, wall 18.4, so 2.8 m of depth), and
 * three units at `STAGING_SPACING` leave room on both sides. Today's ladder earns at most two.
 */
export const STAGING_SLOTS = 3;
export const STAGING_SPACING = 2.9;
export const STAGING_ROW_Z = 17.0;

/**
 * Where the guns sit INSIDE a gaylord, as settled 2026-12-23.
 *
 * LONG GUNS STAND VERTICAL AROUND THE INSIDE PERIMETER, pistols stack in the middle. A rifle is
 * ~1.1 m long and the box is 0.9 m deep, so laid flat they could not fit and, worse, the walls hid
 * every one of them. Standing them up puts the muzzle out over the rim: a loaded box is legible at
 * a glance from across the room, which was the actual complaint.
 *
 * They are allowed to CLIP EACH OTHER — the user wants it, it reads as goofy and full. They are
 * NOT allowed to clip the SIDES, which is what `ringInset` is for: it keeps a standing gun's body
 * clear of the corrugated wall even though the guns cross each other in the middle of the ring.
 *
 * Offsets are DERIVED FROM THE INDEX, never `Math.random()`: the position is game state that gets
 * saved, and a random pile would reshuffle on load.
 */
const STAGE_IN = {
  /** how far a standing gun's centre sits in from the inside face of a wall */
  ringInset: 0.17,
  /** slots on the perimeter ring; a long gun beyond these falls through to the middle */
  ringSlots: 8,
  /** the pistol stack: cols x rows x layers in the middle of the box */
  stackCols: 2,
  stackRows: 2,
  stackLayers: 3,
  stackGap: 0.16,
  stackLayerH: 0.13,
};

/**
 * How many palette+gaylord units the player has EARNED, from savings alone.
 *
 * ⚠ Earned, not USED. The renderer used to derive this from `round(staged / PALETTE_CAPACITY)`,
 * which was wrong twice: it flipped at 15 guns instead of 11, and it hid the second palette until
 * the player had staged 15 guns — so the ladder reward arrived late and by the wrong arithmetic.
 * The furniture must reflect what the ladder grants, whether or not anything is in the boxes yet.
 */
export function palettesEarned(savings: number): number {
  const level = levelOf(savings);
  let n = 0;
  for (const rung of PALETTE_RUNGS) if (level >= rung) n += 1;
  return Math.max(1, n);
}

/**
 * Centre of gaylord `i` in the row, world X.
 *
 * The row runs from HIGH x to LOW x, which is the direction the player reads it as they walk in.
 * You spawn at the trading desk with yaw π — forward `+Z` (the renderer's forward is
 * `(-sin yaw, -cos yaw)`, and strafe-right works out to `-X` at that yaw) — so `-X` is on your
 * RIGHT and `+X` on your LEFT. Box 0 is the one you reach first, so it goes on the left; the old
 * order put it against the -X wall, which reads as the far right of the room from the doorway.
 *
 * Everything downstream follows from here: `stageSlot()` takes its `cx` from this function, and the
 * renderer draws the palette, the gaylord and the collider off the same call, so reversing the sign
 * moves the guns, the furniture and the blocking volume together.
 */
export function stagingCenterX(i: number): number {
  const cx = (STAGE_FOOTPRINT.x0 + STAGE_FOOTPRINT.x1) / 2;
  return cx - (i - (STAGING_SLOTS - 1) / 2) * STAGING_SPACING;
}

/** Evenly spaced points walking the perimeter of a rectangle, `n` of them, starting at -X/-Z. */
function ringPoint(i: number, count: number, w: number, d: number): { x: number; z: number } {
  const per = 2 * (w + d);
  const t = (i / count) * per;
  if (t < w) return { x: -w / 2 + t, z: -d / 2 };
  if (t < w + d) return { x: w / 2, z: -d / 2 + (t - w) };
  if (t < 2 * w + d) return { x: w / 2 - (t - w - d), z: d / 2 };
  return { x: -w / 2, z: d / 2 - (t - 2 * w - d) };
}

/**
 * The world position staged gun `gun` takes, IN THE BOX it belongs to.
 *
 * `longIndex` is which long gun this is among the staged long guns IN THIS BOX; `stackIndex` is the
 * same for pistols. Counting the two CLASSES separately rather than one `n` is the whole trick: a
 * pistol staged first must not take a rifle's slot on the ring, and adding a rifle later must not
 * move the pistols that are already in the middle.
 *
 * A long gun past the ring falls through to the middle stack, and a pistol is always in the middle,
 * so nothing is ever left unplaced when a box overflows.
 */
export function stageSlot(
  longIndex: number,
  stackIndex: number,
  isPistol: boolean,
  box = 0,
): { x: number; y: number; z: number } {
  const innerW = (GAYLORD_DIMS.w - 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
  const innerD = (GAYLORD_DIMS.d - 2 * GAYLORD_DIMS.wall) * STAGING_SCALE;
  const base = PALLET_DIMS.h * STAGING_SCALE;
  const cx = stagingCenterX(box);

  if (isPistol) {
    // Middle of the box, stacked. Clipping between pistols is wanted.
    const per = STAGE_IN.stackCols * STAGE_IN.stackRows;
    const k = stackIndex % per;
    const layer = Math.floor(stackIndex / per);
    const col = k % STAGE_IN.stackCols;
    const row = Math.floor(k / STAGE_IN.stackCols) % STAGE_IN.stackRows;
    return {
      x: cx + (col - (STAGE_IN.stackCols - 1) / 2) * STAGE_IN.stackGap,
      y: base + layer * STAGE_IN.stackLayerH,
      z: STAGING_ROW_Z + (row - (STAGE_IN.stackRows - 1) / 2) * STAGE_IN.stackGap,
    };
  }

  const ring = longIndex < STAGE_IN.ringSlots;
  const i = ring ? longIndex : longIndex - STAGE_IN.ringSlots;
  if (ring) {
    // Around the inside perimeter, standing. `ringInset` is the side-clipping guard: the ring is
    // measured from the inside faces, not from the box centre.
    const w = Math.max(0.05, innerW - 2 * STAGE_IN.ringInset);
    const d = Math.max(0.05, innerD - 2 * STAGE_IN.ringInset);
    const p = ringPoint(i, STAGE_IN.ringSlots, w, d);
    return { x: cx + p.x, y: base, z: STAGING_ROW_Z + p.z };
  }
  // Overflow: more long guns than ring slots. Stand them in the middle too, lifted a little so the
  // pile reads as more rather than as guns buried at the bottom.
  return {
    x: cx + ((i % 3) - 1) * STAGE_IN.stackGap,
    y: base + 0.10 + Math.floor(i / 3) * STAGE_IN.stackLayerH,
    z: STAGING_ROW_Z,
  };
}
// bills are calendar events now (src/assets/game/events.json — DESIGN.md §4.3.2).
// The catalog entry controls the schedule (interval `afterMs`/`everyMs`, a one-shot `fixed`
// date, or a `cron` day-of-month), the amount, escalation and the occurrence bound.
/**
 * One in-game DAY, in elapsed-ms. The clock maps elapsed-ms onto game time at `INGAME_SPEED`,
 * so a day is 86_400_000 game-ms divided by that speed. Expressed this way rather than as a
 * literal because the literal is what went wrong before: the old rent grace was written as
 * `afterMs: 1440000`, which happened to be one day, and nothing in the content file said so.
 */
const GAME_DAY_MS = 86_400_000 / INGAME_SPEED;
/**
 * Clearing the back rent buys a MONTH before the next rent falls due.
 *
 * The rent is now on a CALENDAR schedule (the 1st), and a calendar schedule has no idea how
 * long ago you last paid. A player who ground the deficit down over January would be handed a
 * second rent on 1 February — two days after finishing the first — which reads as the game
 * punishing the exact behaviour the funnel exists to produce. So the arm is floored a month
 * out and the schedule takes the first 1st after that: pay on 30 January and the first rent is
 * 1 March, pay on 5 January and it is also 1 March, because 1 February is inside the month.
 */
/**
 * What clicking a scam link costs, as a share of the BROKERAGE cash on hand — ⚠ PROVISIONAL.
 *
 * A percentage and not a fixed sum, because a fixed sum is either nothing to a funded account and
 * ruinous to an empty one, and the letter has to look plausible in both. It is also the number the
 * letter QUOTES, so the prose and the charge cannot disagree: the mail says "{percent}%" and this
 * is what leaves.
 *
 * Deliberately NOT savings. A player's savings are the back-rent backstop and the rung ladder —
 * robbing those would take a rung away, and a scam that costs you your level is not a scam, it is
 * a different game. Cash is the reserve that is actually spendable.
 */
const SCAM_LOSS_PCT = 0.12;
/**
 * The scam interval is jittered by 0–12 GAME HOURS after each send. ⚠ In HOURS, not days, and
 * that unit is the whole design: the base interval is one day, so a 0–2 DAY jitter would average
 * one scam every 1.5 days — which is not "roughly every day", it is every other day with a limp.
 * A half-day of spread keeps the average at 1.25 days, close enough to the brief to read as
 * daily, while still stopping the letters landing on the same hour of the same weekday forever.
 */
const SCAM_JITTER_MAX_HOURS = 12;

const BILL_FIRST_GRACE_DAYS = 30;

// ---------------------------------------------------------------------------
// DELIRIUM (T67) — first iteration. ALL FOUR NUMBERS BELOW ARE INVENTED.
// Nothing has been played; they exist so the ramp has a shape to be judged against.
// See tickets/T67-delirium-first-iteration.md §8, which lists every guess.
// ---------------------------------------------------------------------------

/**
 * Four tiers, up to 4x. `level` runs 0..1 and the tier is `1 + floor(level * 4)`, so tier 4
 * starts at 0.75. The bar and the tier are the same fact read two ways, which is why there is
 * one field and not two.
 */
export const DELIRIUM_TIERS = 4;

/**
 * Hours awake before the ramp starts caring. A night is the pressure and the morning the
 * release (DESIGN §4.4), so the first ~14 hours cost nothing — you are merely tired, which is
 * not a mechanic. After that it climbs.
 */
const DELIRIUM_WAKE_GRACE_H = 14;
/**
 * The awake ramp is keyed to the CLOCK from 8pm (tickets/T70 §5b), not to a grace period measured
 * in hours-awake. `GRACE 14` / `FULL 40` against a 24-hour game day meant the term was zero for the
 * whole of any normal session. Kept exported-by-use above so the old shape is still readable.
 */
const DELIRIUM_NIGHT_START_H = 20;
/** Hours from 8pm to a full awake ramp — the night is 20:00 to ~02:00 of game time. */
const DELIRIUM_NIGHT_SPAN_H = 6;

/**
 * Game hours of wakefulness that take the WAKE half of the ramp from 0 to 1. 40 hours is two
 * missed nights: reachable, but only by someone choosing not to sleep.
 */
const DELIRIUM_WAKE_FULL_H = 40;

/**
 * How much of the ramp the warehouse's filth can carry, against the wake half. Filth is capped
 * at the same threshold the FILTH meter uses, so a filthy warehouse alone cannot delirium you —
 * it adds pressure to a night, it does not replace one.
 */
export const DELIRIUM_FILTH_WEIGHT = 0.45;

/** The wake half's share. The two shares sum to 1, so `level` stays 0..1 whatever the mix. */
export const DELIRIUM_WAKE_WEIGHT = 1 - DELIRIUM_FILTH_WEIGHT;

/**
 * The HALF-LIFE of the filth exposure filter, in the same game ms as `sinceSleepMs` — so 60,000,
 * one game hour, one real minute at the current clock. ⚠ PROVISIONAL TUNING: this is a number the
 * player FEELS in play, not one that can be derived, and the first value is a guess at "about a
 * game hour to reach half".
 *
 * WHY A FILTER AT ALL (2026-12-31 ruling: "the magnitude of the filth should drive the delirium
 * speed generally, so it shouldn't matter where it starts"). The magnitude is the DESTINATION and
 * this is how fast the room is allowed to talk you into it. Weighting `filthFrac` directly instead
 * put delirium at 0.443 / TIER 2 on the tick the player stepped out of the Office, because the
 * seeded stock already reads 0.985 on the meter — the pressure arrived rather than built. That is
 * the same complaint the 2026-12-30 baseline was an attempt at, and a baseline could not fix it:
 * subtracting a floor cannot make an instantaneous reading take time.
 *
 * It is a one-pole rather than a linear ramp so the approach decelerates into the room's reading
 * instead of running off past it, and so it is stable under the variable `dt` a browser hands us
 * (`1 - exp(-dt/TAU)` is exact for any step, where `dt/TAU` is not).
 *
 * MAGNITUDE STILL DRIVES THE SPEED, which is the ruling: the filter's rate is fixed but its
 * destination is not, so a filthier room crosses any given tier sooner. At 0.985 a player reaches
 * tier 1 in ~0.8 half-lives; at 0.5 filth alone never reaches tier 1 at all. A clean room reads 0
 * and stays there — "where it starts" no longer matters because the filter always starts at 0.
 */
export const DELIRIUM_FILTH_HALF_LIFE_MS = 60_000;


/**
 * One entry per delirium effect, in the order T67 §3a lists them.
 *
 * Two facts replace the old per-tier pools:
 *
 *  - **`tier` is a FLOOR, not a slot.** An effect declared at tier 2 is live at tiers 2, 3 and 4.
 *    The pools drew exactly one id per tier and dropped it on the way down, so a player who reached
 *    tier 4 was running two effects out of the eight spec'd for it. §3a asks for the opposite.
 *  - **`rate` is a RATE, not a coin flip on entering a tier.** Expected events per in-game hour,
 *    rolled every tick against real `dt`. "Slightly increase their prevalence" is a sentence about
 *    rates, and there was no way to express one before — which is why the pools could not have
 *    carried the spec however they were drawn.
 *
 * `kind: 'level'` entries are continuous (they are a number the presentation reads) and are never
 * rolled; `kind: 'event'` entries fire and are gone. There is no expiry to build, because an event
 * was never on in the first place.
 */
export interface DeliriumEffectDef {
  id: string;
  /** First tier at which this can occur. Present at every tier above it. */
  tier: number;
  kind: 'level' | 'event';
  /** Expected events per in-game hour at its own tier. `event` only. */
  rate?: number;
  /**
   * How long a TIMED effect runs, in milliseconds, at its first tier. The upper bound is scaled by
   * the tier's prevalence, which is §3a's "mid-to-long duration" at tier 4 without a second entry
   * for it: one effect, two readings, and the difference is one number.
   *
   * REAL milliseconds, not game ones — `leftMs` is decremented by the `dt` the clock hands `tick`,
   * which is a `performance.now()` delta. That is what makes a burst pause when the world pauses,
   * and it is why 10–30 here means 10–30 seconds of wall clock rather than a third of one.
   *
   * `event` effects without a duration fire and are gone — a notification sound has no length.
   */
  dur?: [minMs: number, maxMs: number];
  /**
   * The effect strobes rather than holding. Set on `cga`, and it is the whole reason this is a
   * flag on the definition instead of something the presentation invents: the strobe has to run on
   * the SAME clock as the burst, or it keeps flashing through a pause while the world it belongs to
   * is frozen.
   */
  flicker?: boolean;
}

/**
 * The effects that are WIRED, in tier order. This list is deliberately short and every line in it
 * has a consumer: §3a names ten, and the other eight are recorded in T67 as specced-but-unbuilt
 * rather than listed here as data nothing reads.
 *
 * `full-auto` and `walls-breathe` were invented by the pools and are NOT in §3a. They are gone.
 */
export const DELIRIUM_EFFECTS: readonly DeliriumEffectDef[] = [
  // Progressive: starts at tier 1, full strength at tier 4. A level, so it is never rolled.
  { id: 'music-corrupt', tier: 1, kind: 'level' },
  // "Notification sound", §3a tier 1. The dock bell — the same one a real 08:00 delivery rings,
  // so a ding with no crate on it leaves the player unable to say whether anything arrived.
  { id: 'ding', tier: 1, kind: 'event', rate: 0.2 },
  // §3a tier 3's "short CGA palette mode", and tier 4's "mid-to-long duration". The renderer's
  // T51 mode is a boolean, so the effect is HOW LONG it stays on rather than how strongly.
  //
  // It FLICKERS rather than holding. Held solid it read as a render mode that had been switched
  // on and forgotten, which is a bug report, not an effect; §3a's "short" and "mid-to-long"
  // describe how long the whole episode lasts, and an episode that strobes for 20 seconds reads
  // very differently from one that sits there for 20.
  // ⚠ RATE 0.5, NOT 0.25, and the reason is a MEASUREMENT of the old number rather than a guess.
  // At 0.25 a T4 player got a burst roughly every 2 minutes at ~22% duty in one harness and every
  // 7.7 minutes at 6.8% in another — the spread is the point. The effect was wired correctly the
  // whole time (verified end to end: `cgaActive` false -> true, exposure 1 -> 2) and simply never
  // arrived, because **the rate is priced in GAME HOURS while the player's warehouse visit is a few
  // minutes**. A rung the player cannot see is not a rung.
  //
  // The sweep below is T4, 6000 s per row, same harness back to back:
  //
  //   rate 0.25 -> one every 125 s, 22.2% duty      rate 0.50 -> one every  97 s, 32.8% duty
  //   rate 0.40 -> one every 109 s, 26.5% duty      rate 0.60 -> one every  76 s, 37.6% duty
  //
  // 0.5 is the pick: a burst about every minute and a half, on for ~30 s, so a five-minute visit
  // sees two or three without the palette swap becoming the default look. ⚠ It SATURATES above ~0.6
  // — 0.8 and 1.0 only reached 68 s and 65 s — because `p` is capped at 0.5 per tick and a burst
  // already up blocks the next roll (`|| d.fx`), so past that point the cadence is set by `dur`,
  // not by the rate. Turn `dur` first if it reads as heavy.
  { id: 'cga', tier: 3, kind: 'event', rate: 0.5, dur: [10_000, 30_000], flicker: true },
];

/**
 * The strobe's two phase ranges, in real milliseconds. MOSTLY short flashes with SOME longer holds
 * on — a card losing sync, not a strobe light. The long ones are what make it read as an episode
 * with a shape; an even 50/50 flicker is a test pattern.
 *
 * ⚠ These were WRONG the first time and the duty-cycle probe caught it. The first set
 * (off 120-420, short 160-420, long 900-2200 at 30%) measured **76% of frames LIT** — the effect
 * came out solid again, which is the exact complaint this replaced. Three things push a strobe
 * toward solid without any of them looking wrong in isolation: long holds that are more than three
 * times the mean off phase, a long-hold chance high enough to dominate, and short hits that overlap
 * the off range. The off phase has to be the LONGER one on average, not the shorter.
 *
 * As written it measures about 39% lit. Prototype numbers — the shape is the design, the
 * milliseconds are tuning.
 */
const CGA_FLASH_OFF: readonly [number, number] = [260, 820];
/** A short hit: the common case, and deliberately shorter than any off phase. */
const CGA_FLASH_ON_SHORT: readonly [number, number] = [90, 220];
/** A long hold: the occasional one, and the reason the episode has a shape. */
const CGA_FLASH_ON_LONG: readonly [number, number] = [600, 1500];
/** Chance a given on-phase is the long one. Kept low — at 0.5 the holds would dominate the mean. */
const CGA_FLASH_LONG_CHANCE = 0.22;

/** One strobe phase's length. `on` picks between the short and long holds. */
function cgaPhaseMs(on: boolean): number {
  const r = (r2: readonly [number, number]): number => r2[0] + (r2[1] - r2[0]) * Math.random();
  if (!on) return r(CGA_FLASH_OFF);
  return Math.random() < CGA_FLASH_LONG_CHANCE ? r(CGA_FLASH_ON_LONG) : r(CGA_FLASH_ON_SHORT);
}

/**
 * §3a's "slightly increases their prevalence": the multiplier on an effect's own rate, indexed by
 * tier - 1. Indexed by tier rather than by gap-from-first-tier, so a tier-4 effect does not read
 * as rare forever and a tier-1 effect does not double on the strength of being old.
 *
 * Roughly 1× to 2× across the whole ladder — "slightly", not "mostly". Prototype numbers.
 */
export const DELIRIUM_PREVALENCE: readonly number[] = [1, 1.25, 1.6, 2];

/**
 * DOORS THAT MOVE ON THEIR OWN — delirium from tier 1, escalating SLIGHTLY.
 *
 * ⚠ "Slightly" is the whole design constraint and it is a FLOOR ON THE GAP, not a small rate. A door
 * that swings by itself is the most legible hallucination in the game — it is the one effect that
 * changes the building rather than the player's senses — so the failure mode is not "too subtle",
 * it is **nonstop**, which stops being a hallucination and becomes the game's weather. The gap is
 * therefore expressed as a minimum number of real seconds between two door events, and the tier only
 * moves it from one end of a narrow band to the other.
 *
 *   tier 1 -> one every ~150 s     tier 4 -> one every ~75 s
 *
 * A two-to-one spread across the whole ladder, against the CGA's eight-to-one. Both numbers are
 * PROTOTYPE TUNING and unplaytested.
 */
const DELIRIUM_DOOR_GAP_MS: readonly number[] = [0, 150_000, 130_000, 100_000, 75_000];
// Indexed by tier, so index 0 is the unused tier 0. The shape is chosen rather than derived: tiers
// 2 and 3 sit close to tier 1, which is what "slight" means — the escalation is mostly "it starts
// happening more than once a session", not "it becomes a mechanism".

/**
 * The filth ceiling, and ONE place says it. The warehouse FILTH meter and the delirium ramp both
 * measure `trash.length` against this, so the bar the player sees and the pressure the ramp feels
 * cannot disagree. It was a bare `12` inside the component's `dirtPct()`.
 */
export const FILTH_MAX = 12;

/**
 * T68 req. 2/3 — the staging area is a wooden palette with an open gaylord on it. ONE holds
 * PALETTE_CAPACITY guns, and a further palette is earned on each rung the CONTENT defines.
 *
 * ⚠ THE RUNGS MOVED TO `progression.json` (`paletteThresholds`), as SAVINGS values, with the rung
 * index derived by `paletteRungs()` — the `rungOfGear` pattern. They used to be a hardcoded
 * `PALETTE_RUNGS = [0, 3, 6]` here: rung indices with no content behind them, so this was the one
 * ladder that could drift from the ladder it rides.
 *
 * ⚠ The old comment on this block claimed "the ladder is being reworked — there is no level 6
 * today". That stopped being true when the gear ladder added clean2 at $8,000, and a stale comment
 * saying a number is provisional is worse than no comment: it tells the next person not to trust a
 * value that is in fact what was asked for.
 */
export const PALETTE_CAPACITY = 10;

/**
 * Every rung at which an EXTRA pallet is earned, ascending — INCLUDING the always-present first one
 * at rung 0, so this reads the same as the old hardcoded `[0, 3, 6]` did. Derived from content.
 */
export const PALETTE_RUNGS: readonly number[] = [0, ...paletteRungs()];

/**
 * T68 req. 1/2 (settled) — how much of the productivity bar ONE staged gun is worth. The bar
 * measures PRODUCTIVITY and has two feeds: a winning close (DESIGN.md §4.1a, sized by the close's
 * return) and staging. Flat rather than sized because a staged gun has no return to size against
 * until it settles.
 *
 * TWO fifths per gun, as ruled 2026-12-26 — up from one, which made five staged guns bank a rung.
 * The reason is that one was unreachable, not merely slow. The bar drains over `MULT_BAR_MS`
 * (15 s) with a `MULT_HOLD_MS` (3 s) grace, so the bar grows only while the gap between fills is
 * under `hold + 15s * fill`: **6 s per gun at a fifth, 9 s at two fifths.** Walking between the
 * pile and the gaylord does not fit in 6 s, so the multiplier could not be grown in the warehouse
 * at all — the player was watching a bar that could only ever go down.
 *
 * NOTE the shared bar: this number is also how fast the DESK multiplier climbs, because staging and
 * a winning close feed ONE bar (T68 req. 1). Raising it therefore makes the desk multiplier easier
 * too. If the desk starts feeling cheap, the lever is `MULT_BAR_MS` (slow the drain), not this —
 * but that moves both feeds as well, so it is a ruling rather than a tuning tweak.
 */
export const STAGE_MULT_FILL = 0.4;

/**
 * T70 item 7 — the settlement roll, ±3%, as ruled 2026-12-26. A gun's auction price is not the
 * number the carry bar showed you: at SETTLEMENT each one takes a draw and the auction pays that.
 *
 * ⚠ THE ROLL IS PER GUN AND IT HAPPENS **AT SETTLEMENT**, which is the part DESIGN.md §4.2 already
 * settled: *"the roll happens at settlement, hidden until the day closes."* So the carry bar stays a
 * POINT ESTIMATE — showing a range there would hand the player the settlement range before the day
 * closed, and the bar is a reading of what the gun is worth NOW, not a forecast. The warehouse UI
 * marks the figure approximate (`~`) and that is the whole disclosure.
 *
 * Rolled per gun rather than once for the batch: §4.2 talks about a GUN's value jitters, and a
 * batch draw would make a big consignment systematically less interesting than a small one. The
 * LEDGER is still one summarized line for the day (see `settleAuction`) — the granularity of the
 * roll and the granularity of the report are different questions.
 */
export const SETTLE_JITTER = 0.03;

/**
 * T70 item 3b — how much of the productivity bar ONE piece of litter is worth: 5%, as ruled
 * 2026-12-26. The third feed on the shared bar, after a winning close and staging.
 *
 * ⚠ FLAGGED WITH ARITHMETIC, NOT SILENTLY TUNED AROUND. At a fifth (0.2) the bar grew only while
 * fills landed under 9 s apart; the drain is 1 bar per MULT_BAR_MS (15 s) after MULT_HOLD_MS (3 s),
 * so at 0.05 the gap has to be under **3.75 s** for the bar to grow AT ALL — the fill has to beat
 * `(gap - hold) / MULT_BAR_MS`. Walking to the next piece of trash over ~477 m² of floor is not
 * 3.75 s, so cleaning SLOWLY can only ever LOWER the bar; it banks progress only in a sweep, when
 * pieces are close enough to collect back to back.
 *
 * That may be exactly the intent (sweeping a dense patch is a real activity), but it is the same
 * unreachability that made STAGE_MULT_FILL one fifth and then two, and this number is far smaller
 * than either. It is the first thing to raise if cleaning turns out not to feed the multiplier.
 */
export const MULT_TRASH_FILL = 0.05;

/**
 * T68 req. 5/6 — rats. ⚠ PROTOTYPE TUNING, INVENTED AND UNPLAYTESTED like the rest of this
 * ticket's numbers. `RAT_SPAWN` is in the dock, away from the sale floor so a rat is never standing
 * on the one patch of floor that does not count as filth.
 */
const RAT_MAX = 6;
/**
 * How often a rat leaves droppings, in ELAPSED ms — real time, because `tick()` adds the raw
 * `performance.now()` delta to `elapsedMs` and the 60× game speed is applied at READ time.
 *
 * Was 20_000, which at full filth (the interval is multiplied by `1 - 0.8 * frac`, so 4_000
 * here) meant one dropping every 4 real seconds PER RAT — with `RAT_MAX` of 6, a fresh piece of
 * litter every 0.67 s, faster than the player can walk to it and sweep. Measured, not estimated:
 * advancing the clock in 1 s steps found the first drop at exactly 4_000.
 *
 * 600_000 puts max-filth accumulation at roughly one item every 20 real seconds, which is a rate
 * a player can actually keep up with, and a clean building still gets one every 5 real minutes.
 * The acceleration is untouched — 0.8 still means filth compounds — only the base is slower.
 *
 * ⚠ PROTOTYPE TUNING. 20 s is a guess at "manageable", not a playtested number.
 */
const RAT_DROP_MS = 600_000;
/** how far a rat keeps from a wall, so it never stands inside one */
const RAT_ROAM_INSET = 0.7;
/**
 * Metres per second of the `dt` this is handed.
 *
 * ⚠ CORRECTED (T74): this used to claim "per REAL second, not per game second" and it was wrong.
 * `wanderRats` is called with the dt that `tick` already multiplied by `timeScale`, so a rat runs
 * at 20× speed on the debug time-scale and freezes while any modal holds the clock. That turned
 * out to be the right behaviour and the wrong doc: a rat that kept scurrying behind a card the
 * player is reading is a rat moving in a world that is stopped. The comment argued for something
 * the code never did.
 *
 * ⚠ RAISED FROM 1.1 (T74). The complaint was "animating at a reduced rate", and 1.1 m/s over a
 * 1.2 m dart is already a second of travel — then it sat still for up to 2.6 s. Rats are the
 * liveliest thing in the building and they were the slowest.
 * ⚠ PROTOTYPE TUNING.
 */
const RAT_SPEED_M_PER_S = 1.7;
/**
 * The pause between darts, in ms — rats do not glide, they stop and go.
 *
 * ⚠ PULLED BACK DOWN (T74). The jitter fix raised this to [900, 2600] on the theory that a longer
 * pause would hide the twitch, and it did hide the twitch by making the rats look half asleep:
 * a 1.2 m dart at 1.1 m/s is ~1 s of travel against up to 2.6 s of stillness, so a rat was idle
 * two thirds of the time. That read as "animating at a reduced rate", which is the same complaint
 * arriving from the other side.
 *
 * The anti-twitch work is `RAT_DART_MIN_M` now, and it is doing that job on its own: a dart is
 * never short enough for the pause to dominate it, so the floor can go back down without the
 * 2.5 Hz vibration coming back with it.
 * ⚠ PROTOTYPE TUNING.
 */
const RAT_PAUSE_MS: [number, number] = [320, 1300];
/**
 * A dart is at least this long, metres. Targets closer than this are re-rolled (a few tries, then
 * taken as-is rather than looping forever in a rect too small to satisfy it).
 */
const RAT_DART_MIN_M = 1.2;
/**
 * The speed a rat settles to over the last `RAT_DART_MIN_M` of a dart, as a fraction of full.
 *
 * ⚠ RAISED FROM 0.35 (T74). Easing off at the target is right — a rat that arrives at full speed
 * and stops dead is half the jitter — but 0.35 made the last metre of every dart take three times
 * as long as the first, which is most of the "reduced rate". Half speed still lands soft.
 * ⚠ PROVISIONAL TUNING.
 */
const RAT_ARRIVE_FLOOR = 0.55;
/**
 * Acceleration, m/s². A rat reaches full speed in about a fifth of a second instead of instantly.
 * This is the difference between "teleport, pause, teleport" and a scurry: the pause is still
 * there and still deliberate, but nothing starts or stops on a single frame.
 */
const RAT_ACCEL_M_PER_S2 = 6.0;

/** A point in `range`, uniform. */
function inRange(range: [number, number]): number {
  return range[0] + Math.random() * (range[1] - range[0]);
}
/**
 * ⚠ THE CONSUMABLES ARE PRICED IN STEPS, NOT IN BARS (2026-12-29: "60% of a bar … 40%", amended
 * to "percent of a delrium step"). `d.level` is the 0..1 bar and `tierOf` divides it into
 * `DELIRIUM_TIERS` (4) steps, so ONE STEP IS 0.25 OF THE BAR. A number written as a fraction of the
 * bar and a number written as a fraction of a step differ by 4x, and the difference is invisible in
 * a code review — `0.6` reads as "most of the bar" either way. Both consumables therefore go
 * through `stepFrac()` so the unit is in the arithmetic rather than in a comment.
 *
 *   holster  -0.6 step = -0.150 of the bar   (was -0.5, a FULL HALF BAR — two steps)
 *   rat      +0.4 step = +0.100 of the bar   (was +0.15, 0.6 of a step)
 *
 * The ratio is the point: one holster relieves one and a half rats' worth of cost, so the loop
 * "rats make it worse, holsters make it better" nets out rather than cancelling. ⚠ PROTOTYPE TUNING
 * — both are playtest numbers and neither is sourced.
 */
/** How much of a STEP killing a rat adds. 0.4 of a step, see above. */
const RAT_DELIRIUM_STEPS = 0.4;
/** How much of a STEP a holster takes off. 0.6 of a step, see above. */
const HOLSTER_DELIRIUM_STEPS = 0.6;
/** Steps -> bar. `DELIRIUM_TIERS` steps make one whole bar, so one step is its reciprocal. */
const stepFrac = (steps: number): number => steps / DELIRIUM_TIERS;

/**
 * How far the consumable band may travel from flat, in BAR units. Two steps either way.
 *
 * ⚠ It needs a bound because rats are unbounded and holsters are not: without one, a player who
 * kills twenty rats pins the bar at 1 forever and every effect is permanently on, and one who
 * collects every holster floors it at 0 forever. The band keeps the consumables what the design
 * calls them -- a nudge you spend delirium on, and relief you buy -- rather than an override of
 * the two terms that are actually about the night and the room.
 *
 * ⚠ PROVISIONAL TUNING (2026-12-31). Two steps was picked to match the size of the OLD, rejected
 * "half a bar" reading rather than derived from anything.
 */
const DELIRIUM_SPEND_BAND = 0.5;

/**
 * T68 req. 4 — the density at which the meter pegs. "We can pick whatever number we want to
 * display, even if it internally is more than the top level": the internal density is UNBOUNDED and
 * keeps feeding the delirium ramp, while the BAR stops here. This is a display threshold, not a
 * simulation cap — do not "fix" the ramp by clamping what feeds it.
 *
 * ⚠ DERIVED FROM THE MEASURED OPENING, NOT A ROUND GUESS. The first value tried here was 0.09 and
 * it put a FRESH RUN AT MAXIMUM FILTH: the start holds 34 guns and 14 trash, and since T68 counts
 * GUNS, that is 48 items over 477 m² = 0.1006 — already over the peg before the player takes a
 * step. Delirium would open maxed and T67's whole arc (filth drives it, cleaning is relief) would
 * run backwards.
 *
 * At 0.20 the measured readings are: opening floor 0.50, spotless 0.00, pegged at ~95 items. So the
 * place starts HALF dirty, shipping and sweeping can take it to clean, and letting rats breed
 * droppings pegs it. Those are the three conditions the meter has to separate, and this is the
 * smallest round number that does.
 *
 * ⚠ Still PROTOTYPE TUNING. It is derived from the start-up mix, which is itself invented, so it
 * needs a playtest judgment — but it is no longer a number that contradicts the game it measures.
 */
export const FILTH_BAD_DENSITY = 0.2;

/**
 * Game ms per game hour, in `elapsedMs` units. NOTE the unit: `elapsedMs` is NOT real ms and is
 * not even game ms — `INGAME_SPEED` divides it, so a whole game day is
 * `GAME_DAY_MS = 86_400_000 / 60`. A game hour is therefore 60,000 of these, not 3,600,000.
 * Reading `sinceSleepMs` as a wall-clock hour count would make the ramp 60x too fast.
 */
const DELIRIUM_GAME_HOUR_MS = GAME_DAY_MS / 24;

// calendar / trading hours (prototype: 1 real second = 1 game minute,
// so a full game day ≈ 24 real minutes; the in-game calendar follows the
// US federal schedule regardless of when the player actually sits down)
// Sizing only — whether you may trade out of hours at all is the ladder's call
// (`GameEngine.afterHours`, T26), and that gate runs in front of this one.
export const AFTER_HOURS_MAX_NOTIONAL = 1_000; // per-order cap during after-hours
// (INGAME_SPEED lives in Env.ts so the scheduler can share it without a cycle)
// t=0 of the in-game calendar comes from the build env (JARED_START — see Env.ts)

// margin / short selling
export const MARGIN_LEVERAGE = 2; // max margin debt = 2x equity
export const MARGIN_MAINT_RATIO = 0.25; // margin call below 25% equity / gross exposure
export const MARGIN_LIQ_RATIO = 0.1; // forced liquidation below 10%
// Interest accrued per market tick on margin debt. A market tick is now one in-game
// minute (was 2 s real-ms = 2 game minutes), so this is halved from 0.0005 to keep the
// same interest per unit of GAME time — re-cadencing the market must not silently double
// the APR on margin debt.
export const MARGIN_RATE_PER_TICK = 0.00025;
const RUST_FULL_MS = 180_000; // 3 min of game time to full rust
// delivery crates land somewhere inside the Loading Dock (T01 map: x -17..-5, z -2..12)
const DELIVERY_ZONE = { x0: -15, x1: -7, z0: 0, z1: 10 };

// ---------------------------------------------------------------------------
// THE LOG BOOK (T75). ⚠ EVERY NUMBER IN THIS BLOCK IS INVENTED AND UNPLAYTESTED.
// Nothing here has been watched by a human; they exist so the mechanic has a shape to judge.
// See tickets/T75-the-logbook.md, which lists each guess and what would overrule it.
// ---------------------------------------------------------------------------

/**
 * Where the pedestal stands: the NORTH-WEST corner of Storage (room x -17..-5, z -12..-2).
 *
 * ⚠ Storage, chosen for the COVER STORY rather than for reachability — the boxes hiding it are
 * holster stock and holster stock already lives in this room (`makeHolsters`). The cost is that
 * Storage is a GATED room, so the book is unreachable until savings clear that rung. What makes
 * that safe rather than unfair is §3's split (track from the start, fine only after discovery).
 * If playtesting says the mechanic never gets seen, moving it is THIS constant and nothing else.
 */
export const LOGBOOK_POS: [number, number] = [-15.7, -11.0];

/**
 * How close the player has to be to reach the book, in metres (2026-12-28).
 *
 * ⚠ IT LIVES HERE AND NOT IN THE RENDERER because the engine now distance-checks it, and the engine
 * cannot import from `render/` — the same reason `FRONT_DOOR` is engine-side with its range inside
 * it. The number mirrors the shared `INTERACT_RANGE` (2.5 m), which is the renderer's; the pedestal
 * is furniture rather than a station, so it takes the shared reach rather than a tighter one of its
 * own. **Both sides read THIS constant**, so there is one copy: the renderer offers the prompt at
 * `LOGBOOK_RANGE` and the engine honours it at `LOGBOOK_RANGE`.
 */
export const LOGBOOK_RANGE = 2.5;

/**
 * The room the ATF clock starts on: the first time the player OPENS it, they get a month of grace
 * before the first audit lands (T75). Matched against the doorway key with `.includes`, the same
 * way the rat gate matches -- three full keys would be a third copy of the room map.
 *
 * ⚠ Storage is the room the book HIDES IN, so it is also the room the deadline is anchored to. That
 * coupling is deliberate and it is the one to revisit if playtesting says the two never coincide:
 * if the pedestal ever moves to another room, this constant has to move with it or the grace period
 * counts from a door that has nothing to do with the book.
 */
const LOGBOOK_ANCHOR_ROOM = 'Storage';

/**
 * How many holster boxes stand between the player and the book. Four, in a two-by-two against the
 * corner, so the stack is tall enough to block the pedestal from the room's two open approaches
 * without being a wall the player has to path around.
 *
 * ⚠ A box stack does NOT count toward filth, and neither does a holster — structurally rather than
 * by rule: `filthDensity` counts trash, unstaged guns and rats. There is a test on that, because
 * "free on the meter" is the reason the stack is allowed to sit on the floor at all.
 */
export const LOGBOOK_BOX_COUNT = 6;

/**
 * Dollars of fine per gun the ATF could not match to a line. Scaled by the gun count, so the fine
 * grows with volume rather than being a flat slap: a month of 20 unlogged guns is a bigger problem
 * than a month of 2.
 *
 * ⚠ FIRST GUESS. Against `gunValue` (~$150–600 a gun) this is a real bite without being fatal, but
 * it has not been near a player.
 */
export const ATF_FINE_PER_GUN = 40;

/**
 * The share of every POSITIVE credit taken while `logbook.owed > 0`. A garnishment, not a bill:
 * nothing is due on a date, and nothing is refused — money simply arrives smaller.
 *
 * ⚠ FIRST GUESS, and it is the number most likely to be wrong. At 0.15 a $600 auction night pays
 * $90 to the ATF and the player feels it at the register rather than in a letter.
 *
 * ⚠ It takes from BROKER credits too, not only gun sales — the honest reading of "each positive
 * transaction", and the consequence (a good trading month pays the ATF faster) is recorded in the
 * ticket as open question 3 rather than settled here.
 */
export const ATF_GARNISH_RATE = 0.15;

/**
 * Real-ms between decoy re-rolls at the book. The page shuffles every 2.5 s, so "read it, then
 * press it" is not the same act as "read it and press it" — which is the whole of what was asked
 * for under Delirium ("jittering between correct and incorrect").
 *
 * ⚠ The roll is in the ENGINE on purpose. If the renderer chose it, a player could read `state`
 * and always know the answer, and the jitter would be theatre.
 */
export const LOG_JITTER_MS = 2_500;

/**
 * The decoy name pool. Deliberately NOT gun names: a decoy that reads as a real catalogue entry is
 * a bug the player cannot tell from the correct one, and "unlogged" is the state the ATF cares
 * about. ⚠ PROVISIONAL COPY.
 */
export const LOG_DECOY_LABELS = [
  'UNLOGGED — NO SOURCE',
  'TRANSFER IN (ORAL)',
  'CONSIGNMENT, PENDING',
  'TRADE CREDIT — NO PAPER',
  'RETURNED GOOD, UNMARKED',
];
// The market re-rolls once per in-game minute, on the clock's minute boundary — the same
// clock the top bar reads, so the market and the clock share one timer and cannot drift
// apart. (Was MARKET_TICK_MS = 2_000 of REAL ms: a second, independent timer that only
// coincidentally matched game time, and read as the market and the clock disagreeing.)
const GAME_MINUTE_MS = 60_000;

/**
 * Debug market regimes (`debugMarketRegime`). One sim millisecond is INGAME_SPEED game
 * milliseconds, so a market minute is GAME_MINUTE_MS / INGAME_SPEED = 1_000 of them —
 * which is also one real second, the same rate the market already ticks at.
 *
 * The bias is per market minute and deliberately larger than any asset's own volatility
 * (the widest is MEME at 0.18), so a regime reads as a trend rather than a slightly
 * livelier walk. 30 market minutes at +2.5%/minute is roughly +75% compounded, and a crash
 * leaves about a sixth of the price — enough to walk an account into a margin call.
 */
const REGIME_BIAS = 0.025;

/**
 * The shock's odds, size, and the drift every asset earns — all three are TUNING NUMBERS,
 * provisional until a design pass says otherwise.
 *
 * `SHOCK_VOL_MULT` sets a shock's maximum as a multiple of the asset's volatility. `DRIFT_PER_VOL`
 * is the expected return per market minute per unit of volatility: the reward half of the ramp.
 *
 * Both were measured, not guessed (`test-ramp.ts` drives the real walk through `clock.onTick`).
 * Two things the measurement forced:
 *
 *  - **The absolute volatility scale was ~6x too large for a per-minute walk.** A multiplicative
 *    walk bleeds `v^2/6` per tick in log terms, so MEME at 0.18 lost 96.5% of its price in a
 *    single 630-minute session — measured, against 96.7% predicted. Buy-and-hold was fatal on
 *    every asset but the safest one. The content file now runs 0.004..0.03, which keeps the
 *    ladder's shape and makes holding survivable.
 *  - **Drift has to outrun that drag, and drag grows as v^2 while drift grows as v.** At a small
 *    `DRIFT_PER_VOL` the two cross over and the riskiest asset ends up earning LESS than a mid
 *    rung (measured: MEME -8.7% over five days against AMMO +23.6%). 0.015 is the value at which
 *    the median outcome climbs monotonically up the ladder — MOD +14.5% to MEME +50.0% over five
 *    sessions — without paying so much that holding the top rung doubles your money in a week.
 */
const SHOCK_CHANCE = 0.03;
const SHOCK_VOL_MULT = 5.5;
const DRIFT_PER_VOL = 0.02;
const REGIME_DEFAULT_MINUTES = 30;
export const SIM_MS_PER_GAME_MINUTE = GAME_MINUTE_MS / INGAME_SPEED;

const AUTOSAVE_MS = 30_000;
const UI_NOTIFY_MS = 250;

/**
 * Phases a save file is allowed to describe — somewhere with somewhere to resume to.
 * 'menu' and 'gameover' are excluded deliberately: writing them produces a file that
 * loads back onto the same dead-end screen, which reads as the Load button not working.
 */
const RUNNING_PHASES: ReadonlySet<Phase> = new Set<Phase>(['trading', 'warehouse']);

function freshState(slot: number): GameState {
  return {
    version: 0,
    elapsedMs: 0,
    phase: 'trading',
    slot,
    // The run starts broke: the seed money arrives by claiming the uncle's email.
    // deskOpen gates both the clock and the broke-kick check, so $0 here is safe.
    //
    // Savings starts NEGATIVE (STARTING_DEBT): that deficit is the back rent the
    // landlord's letter explains, and banking it away to zero is what opens the economy.
    // Note this is a different negative from "broke" — broke is CASH empty,
    // which is the warehouse kick. Don't conflate the two.
    accounts: { cash: 0, savings: -STARTING_DEBT },
    assets: loadInvestables(),
    positions: [],
    realizedPnl: 0,
    deskTrades: 0,
    multiplier: { level: 1, bar: 0, hold: 0 },
    // no loose guns at start — the run begins with sealed delivery crates only;
    // guns enter the world exclusively by opening crates (playtest-prep decision)
    guns: [],
    holsters: makeHolsters(),
    // T75: the holster-box stack is part of the STARTING building, not a delivery. It is spawned
    // here rather than trickled in because it has to already be standing when the player first
    // walks into Storage — a stack that arrives on day 9 announces itself as an event.
    logbook: makeLogBook(),
    packages: makeHolsterBoxes(),
    trash: [],
    // Delirium opens at zero. It is INERT until the player has been kicked into the warehouse
    // (`warehouseUnlocked`), and a fresh save has not been.
    delirium: { level: 0, tier: 0, sinceSleepMs: 0, filthExp: 0, spend: 0 },
    lastDeliveryDay: '',
    brokerEarned: 0,
    billAmount: BILL_EVENT?.effect.amount ?? 0,
    billsPaid: 0,
    bills: [],
    scheduled: [],
    warehouseUnlocked: false,
    warehouseVisited: false,
    supplyRooms: {},
    lastSettledDay: '',
    lastDividendDay: '',
    timeScale: 1,
    marginDebt: 0,
    marginCall: false,
    lastLiquidation: null,
    marketRegime: null,
    modal: null,
    emails: [],
    pendingMail: [],
    openEmailId: null,
    // A NEW run opens on the inbox: onboarding is a letter, and the desk is not the first
    // thing a player should see. A LOADED save defaults to the desk instead — see below.
    dosScreen: 'mail',
    transactions: [],
    debug: { pauseOnBlur: true },
    flags: {},
    triggers: [],
    deskOpen: false,
    slots: [],
    orderQty: {},
    watchlist: [],
  };
}

/**
 * The quantity a slot starts dialled to. One definition, shared by the fresh state and by
 * every reader that finds a slot absent from `state.orderQty` — an old save, or a slot that
 * has never been touched.
 */
export const DEFAULT_ORDER_QTY = 10;

/**
 * The investable catalog is game content, not code — it lives in
 * src/assets/game/investables.json and is managed like models/textures.
 * Validate on load so a bad content edit fails loudly instead of poisoning
 * the market sim.
 */
export function loadInvestables(): Asset[] {
  const defs = investablesJson as unknown as InvestableDef[];
  const seen = new Set<string>();
  const assets: Asset[] = [];
  for (const def of defs) {
    if (!def?.symbol || !def?.name || !def.category) {
      console.warn('[jared-sim] investables.json: skipping entry missing symbol/name/category', def);
      continue;
    }
    if (seen.has(def.symbol)) {
      console.warn(`[jared-sim] investables.json: duplicate symbol ${def.symbol}`);
      continue;
    }
    if (!(def.startPrice > 0) || !(def.volatility >= 0)) {
      console.warn(`[jared-sim] investables.json: bad price/volatility for ${def.symbol}`);
      continue;
    }
    // A dividend is validated the way the price and the volatility are, and for the same reason:
    // a typo'd `0.1` where `0.01` was meant is a silent 10% a week, and an authoring slip that
    // prints money weekly is a bug no playtest attributes to content.
    if (def.dividendYield !== undefined && !(def.dividendYield >= 0)) {
      console.warn(`[jared-sim] investables.json: bad dividendYield for ${def.symbol}`);
      continue;
    }
    if ((def.dividendYield ?? 0) > 0.05) {
      // A warning, not a refusal. 5% of market value a week is ~365%/yr, which is not a
      // dividend — it is a different game. Say so at load rather than meet it in a run.
      console.warn(
        `[jared-sim] investables.json: ${def.symbol} pays ${(def.dividendYield as number * 100).toFixed(1)}% ` +
          'a week — far above any dividend. Kept, but check it.',
      );
    }
    seen.add(def.symbol);
    assets.push({
      symbol: def.symbol,
      name: def.name,
      price: def.startPrice,
      volatility: def.volatility,
      category: def.category,
      dividendYield: def.dividendYield,
    });
  }
  if (assets.length === 0) throw new Error('investables.json contains no valid entries');
  return assets;
}

/** event types with a registered handler in the prototype */
const SUPPORTED_EVENT_TYPES = new Set(['bill', 'atf', 'newsletter', 'scam']);

/**
 * Calendar events are game content (events.json — DESIGN.md §4.3.2).
 * Validate on load so bad content edits fail loudly instead of poisoning the run.
 * Entries whose type has no handler yet are warned-and-skipped.
 */
export function loadCalendarEvents(): CalendarEventDef[] {
  const defs = eventsJson as unknown as CalendarEventDef[];
  const out: CalendarEventDef[] = [];
  const seen = new Set<string>();
  for (const def of defs) {
    if (!def?.id) {
      console.warn('[jared-sim] events.json: skipping entry missing id', def);
      continue;
    }
    if (seen.has(def.id)) {
      console.warn(`[jared-sim] events.json: duplicate event id ${def.id}`);
      continue;
    }
    if (!SUPPORTED_EVENT_TYPES.has(def.type)) {
      console.warn(`[jared-sim] events.json: skipping "${def.id}" — unsupported event type "${def.type}"`);
      continue;
    }
    // ⚠ A schedule the loader does not recognise is not "no schedule": `firstFire` falls through
    // to `now + 0` and `nextAfter` to Infinity, so a def with a MISSPELT mode fires once on the
    // first frame and then goes quiet forever. That reads as a feature that half-works, which is
    // the worst available failure — so an empty or unknown schedule is rejected here instead.
    if (def.schedule.afterMs === undefined && def.schedule.everyMs === undefined
      && def.schedule.fixed === undefined && def.schedule.cron === undefined) {
      console.warn(
        `[jared-sim] events.json: "${def.id}" has no schedule — expected one of afterMs/everyMs, ` +
          `fixed, or cron at the TOP LEVEL of "schedule" (not nested under a mode name)`,
      );
      continue;
    }
    if (def.type === 'bill' && !(def.effect?.amount !== undefined && def.effect.amount > 0)) {
      console.warn(`[jared-sim] events.json: bill "${def.id}" has no positive effect.amount`);
      continue;
    }
    // The mail events name their letters here and own the words nowhere. Both halves are checked
    // at load for the reason every other catalog is: a typo'd key would otherwise throw the
    // first time the letter came due, hours into a run, from inside the scheduler.
    if (def.type === 'newsletter' || def.type === 'scam') {
      const keys = def.mailKeys;
      if (!Array.isArray(keys) || keys.length === 0) {
        console.warn(`[jared-sim] events.json: "${def.id}" is a ${def.type} with no mailKeys`);
        continue;
      }
      for (const k of keys) {
        try {
          mailDef(k);
        } catch {
          console.warn(`[jared-sim] events.json: "${def.id}" names mail.json letter "${k}", which does not exist`);
          continue;
        }
      }
    }
    seen.add(def.id);
    out.push(def);
  }
  if (out.length === 0) console.warn('[jared-sim] events.json: no supported events — calendar is empty');
  return out;
}

const EVENTS = loadCalendarEvents();
const BILL_EVENT = EVENTS.find(e => e.type === 'bill') ?? null;
const ATF_EVENT = EVENTS.find(e => e.type === 'atf') ?? null;

/**
 * Rooms that start billing for consumables once they have been opened (2026-12-30), and the
 * calendar event each one arms. Keyed by ROOM NAME because `doorOpened` carries a door id that
 * `includes()` the name — the same convention `RAT_GATE_ROOMS` and `LOGBOOK_ANCHOR_ROOM` use.
 *
 * ⚠ The event ids are content ids, so a rename in `events.json` silently orphans the room here:
 * the door latch would set and no schedule would ever arm, with nothing to say so. `syncSupplyGates`
 * warns on an unknown id for exactly that reason.
 */
const SUPPLY_ROOM_EVENTS: Record<string, string> = {
  'Cleaning / Mod': 'cleaning-supplies',
  'Photo Room': 'photo-supplies',
};

/** A month of game time, in elapsed-ms — the grace before a supply room starts billing. */
const SUPPLY_GRACE_DAYS = 30;

/** The one line the game says when a run clears the back rent. A constant because two
 *  paths reach that moment (`cashOut`, and the debug level-up grant) and the beat must
 *  not be worded twice — see `creditSavings`. */
const BACK_RENT_CLEARED =
  'Back rent cleared — the landlord will start collecting in earnest now.';

/** declarative rules (src/assets/game/rules.json — docs/event-system.md) */
const RULES: RuleDef[] = loadRules(rulesJson);

/**
 * Build a gun from a catalog roll. `contentId` is the real identity (which GLB, which
 * grade, which material); `model` stays the placeholder family so the renderer keeps
 * working until T38 swaps it for the real model.
 */
function makeGun(id: string, spawn: GunSpawn, x: number, z: number, packed: boolean, fouled: number): Gun {
  const c = spawn.content;
  return {
    id,
    name: spawn.variant ? spawn.variant.label : c.label,
    contentId: c.id,
    baseValue: spawn.variant ? spawn.variant.baseValue : c.baseValue,
    rust: fouled,
    photo: null,
    carried: false,
    staged: false,
    packed,
    model: c.family as GunModel,
    x,
    z,
    // Full-circle yaw, not a small jitter: guns lying on a floor end up pointing any
    // direction, and a narrow spread would still read as "lined up". Yaw only — a rolled
    // or pitched gun would intersect the floor it is supposed to be resting on.
    rot: Math.random() * Math.PI * 2,
    pickedUp: false,
  };
}

/** guns sealed in a delivery crate — materialize when the package is opened */
function makeDeliveryGuns(pkgIdx: number, count: number): Gun[] {
  return Array.from({ length: count }, (_, i) =>
    makeGun(`pkg${pkgIdx}-gun${i}`, rollGun(), 0, 0, true, START_FOULING)
  );
}

/**
 * The opening situation (T46): the warehouse is already a mess. A pile of loose, fully
 * fouled guns across the loading dock and into the work room, plus debris on the floor.
 * There are NO day-1 crates — the player starts with stock, not shipments.
 *
 * `START_FOULING = 1.0` is the whole point: every gun begins maximally fouled, so with
 * RUST_VALUE_LOSS at 0.95 the first sales land at ~5% of value and the run is a grind
 * until the cleaning supplies pay for themselves.
 */
const START_FOULING = 1.0;
const START_GUN_COUNT = 34;
/**
 * 60, up from 14, as ruled: the place starts EXTREMELY filthy rather than half filthy.
 *
 * The arithmetic, because it decides the shape of the whole opening. `filthDensity` counts every
 * unstaged gun and every scrap over `FILTH_AREA_M2` (~477 m²), and the HUD pegs at
 * `FILTH_BAD_DENSITY` = 0.20, which is ~95 items. 34 guns + 60 scraps = 94, so the floor opens at
 * **0.985 — effectively pegged**, where 14 scraps opened at 0.50.
 *
 * ⚠ The consequence to notice rather than discover: the meter now opens AT its ceiling, so
 * "letting rats breed pegs it" is no longer a distinct condition — there is no headroom above the
 * opening reading left to peg INTO. That is the trade for an opening that reads as filthy, and it
 * is why this is a count change and not a `FILTH_BAD_DENSITY` change: lowering the threshold to
 * peg the old 48 items would have flattened the meter's top end everywhere, permanently, instead
 * of only at start-up.
 *
 * Delirium rides along, because it is wired to this same number (0.45 of the level): a pegged
 * floor is 0.45 of the bar before the player has been awake for a minute, which is tier 2 rather
 * than the tier 1 the old opening produced.
 */
const START_TRASH_COUNT = 60;

/**
 * Interior of the Loading Dock, inset from `ROOMS` in the renderer (which says
 * x -17..-5, z -2..12). Guns are clamped into this, so retuning START_* can never put a
 * gun inside a wall again — the first pass of T46 scattered to x -2.5 and z 16.8, i.e.
 * straight through the Dock|Work-room wall at x -5 and 4.8 m past the south wall.
 */
const DOCK_INNER = { x0: -16.3, x1: -5.7, z0: -1.3, z1: 11.3 };

/**
 * Interior of the Main Work Room, inset the same way. T67 needed it because filth was one room:
 * every scrap clustered on the dock heaps, so "clean the warehouse" was a single trip through
 * one doorway and the rest of the floor read as spotless. The brief asked for trash spread
 * through the loading dock AND the main room, which is two rects.
 *
 * Typed, like DOCK_INNER above, and for the same reason: the renderer's `ROOMS` says x -5..17,
 * z -2..12 and the engine cannot import upward from `render/`. This is the second typed copy of
 * a room rect and it is a known debt, not a clean design.
 */
const WORK_INNER = { x0: -4.3, x1: 16.3, z0: -1.3, z1: 11.3 };

/**
 * T70 item 6 — rats were filed as "should skitter around the whole map, not sit in the dock",
 * and they really did SIT: `RAT_SPAWN` plus ±2 m of jitter, written once at spawn and never
 * touched again. `syncRatProps` only ever ADDED a prop, so nothing downstream could have moved
 * one either.
 *
 * Two roam rects, because the engine cannot import `ROOMS` — that table lives in the renderer,
 * which imports FROM the engine, so reaching for it here would close the dependency the other
 * way. `DOCK_INNER` and `WORK_INNER` are the two big floor rooms and are already engine-side.
 *
 * ⚠ A rat is given ONE home and wanders inside it, rather than roaming freely across the map.
 * That is deliberate: a free-roaming rat needs doorway pathing or it walks through walls, and a
 * rat clipping a wall reads as a bug no matter how good the motion is. The upper rooms (office,
 * photo, storage) are not in the list because their rects are renderer-side; adding them is a
 * one-line change to this array once they are engine-side, not a redesign.
 *
 * The sale floor stays excluded, which is the constraint `RAT_SPAWN` was originally chosen for:
 * a rat is never standing on the one patch of floor that does not count as filth.
 */
/**
 * The three rooms whose FIRST OPENING lets the rats in (T74), inset the same 0.7 m as the two
 * above. Typed for the same known-debt reason: the renderer's `ROOMS` says storage x -17..-5 /
 * z -12..-2, photo x -5..3, cleaning x -5..5 / z 12..19, and the engine cannot import upward.
 *
 * ⚠ THESE EXIST BECAUSE THE RATS HAVE TO COME OUT OF THE ROOM THAT WAS OPENED. They used to spawn
 * at random across the dock and the work room whatever door swung, so a player who opened the
 * Storage door and had the camera pan down saw — correctly — an empty room. The gate named a room
 * and the rats ignored it. `RAT_GATE_ROOMS` doc above says adding them here is "a one-line change
 * to this array"; it turned out to be the whole feature, because the array is what the rats are
 * actually spawned into.
 */
const STORAGE_INNER = { x0: -16.3, x1: -5.7, z0: -11.3, z1: -2.7 };
const PHOTO_INNER = { x0: -4.3, x1: 2.3, z0: -11.3, z1: -2.7 };
const CLEAN_INNER = { x0: -4.3, x1: 4.3, z0: 12.7, z1: 18.3 };

const RAT_HOMES = [DOCK_INNER, WORK_INNER, STORAGE_INNER, PHOTO_INNER, CLEAN_INNER];

/**
 * Which home each gated room puts its rats in. Indexed into `RAT_HOMES`, so the three gated rooms
 * are the LAST three entries — appending a home would silently re-point this map, which is why it
 * is written out rather than derived from name order.
 */
const RAT_GATE_HOME: Record<string, number> = {
  Storage: 2,
  'Photo Room': 3,
  'Cleaning / Mod': 4,
};

/**
 * The rooms whose FIRST OPENING lets the rats in (T74, user ruling 2026-12-27): Storage, the
 * Cleaning / Mod room, and the Photo Room. Whichever of the three the player opens first is the
 * one that does it — it is not a sequence, and opening the second one later is not news.
 *
 * ⚠ These are ROOM NAMES, matched against a doorway's content key, and they are written out here
 * rather than derived from `roomThresholds()`. The two lists happen to hold the same three rooms
 * today, which is a coincidence of content and not a rule: the ladder's rungs are about savings and
 * this is about where rats live. Deriving it would mean opening the ladder re-runged silently
 * changed when the rats arrive.
 *
 * ⚠ Matching is on the doorway KEY (sorted room names joined by `|`, e.g. `Dock|Storage`), because
 * that is what `doorOpened` carries — doors are not named objects, and the renderer's leaf Groups
 * have no `.name`. A room with no doorway of its own would never fire this, which is correct: the
 * beat is about the player opening a door.
 */
export const RAT_GATE_ROOMS = ['Storage', 'Photo Room', 'Cleaning / Mod'];

function inRect(r: { x0: number; x1: number; z0: number; z1: number }, x: number, z: number): boolean {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}

function rectArea(r: { x0: number; x1: number; z0: number; z1: number }): number {
  return Math.max(0, r.x1 - r.x0) * Math.max(0, r.z1 - r.z0);
}

/**
 * T68 req. 4 — the floor area the density is measured over. The whole building, one number, as
 * ruled ("items per m² ... averaged across the whole map").
 *
 * DERIVED from the room rects this module already owns, NOT typed: re-planning a room moves the
 * area with it instead of silently rescaling every filth reading in the game. The three rects are
 * the INTERIOR of each room, which is the floor a mess can actually land on — wall-to-wall extents
 * would count space the player can never put anything in.
 *
 * ⚠ Declared down HERE rather than beside FILTH_BAD_DENSITY because `const` is not hoisted: the
 * rects above are in the same module and reading them from a line further up is a TDZ crash.
 *
 * ⚠ This covers the Dock, the Main Work Room and the sale floor only. Rooms added by T54's re-plan
 * are NOT in here, so a new room's mess counts against an area that does not include it — add the
 * rect when a room is added. Until then the density reads slightly high in a bigger building.
 */
export const FILTH_AREA_M2 =
  rectArea(DOCK_INNER) + rectArea(WORK_INNER) + rectArea(SALE_FLOOR);

/**
 * The kinds of mess, in the order they are dealt out at start-up. Weighted toward plain waste so
 * the floor reads as generally filthy rather than as a museum of one novelty item; `pee` is rare
 * because it is the one that SMELLS, and a room that stinks everywhere stops meaning anything.
 */
const START_TRASH_KINDS: TrashItem['kind'][] = [
  'waste', 'waste', 'waste', 'waste',
  'box', 'box', 'box',
  'droppings', 'droppings',
  'pee',
];

/**
 * Heap centres. The dock is read as ABANDONED STOCK, not a sprinkling, so guns are placed
 * in clumps around these rather than uniformly. Each heap clears both doorways —
 * Dock|Storage at (-11, -2) and Dock|Work-room at (-5, 5) — so the player is never boxed
 * in on arrival. Prototype numbers, unplaytested.
 */
const START_HEAPS = [
  { x: -15.0, z: 2.5, weight: 10 },
  { x: -14.0, z: 7.5, weight: 8 },
  { x: -11.5, z: 10.0, weight: 6 },
  { x: -8.5, z: 7.0, weight: 6 },
  { x: -7.5, z: 1.5, weight: 4 },
];

/**
 * Heap radius in metres. TIGHT — 1.15 m read as scattered sticks on a floor rather than
 * a pile, because a gun is a long thin object and a wide radius spreads them apart. At
 * ~0.7 m they overlap into tangles, which is what a pile of guns actually looks like.
 */
const HEAP_RADIUS = 0.7;

/**
 * While the opening stock is uncleared, a crate arrives only every TRICKLE_DAYS.
 * Prototype number, unplaytested (T46) — it exists so the trickle is *occasional*
 * rather than daily, not because 4 is tuned.
 */
const TRICKLE_DAYS = 4;

/** Whole in-game days since the epoch — a stable key for "every Nth day" gating. */
function dayIndex(d: Date): number {
  return Math.floor((d.getTime() - BASE_GAME_EPOCH_MS) / 86_400_000);
}

function clampToDock(p: { x: number; z: number }): void {
  p.x = Math.min(DOCK_INNER.x1, Math.max(DOCK_INNER.x0, p.x));
  p.z = Math.min(DOCK_INNER.z1, Math.max(DOCK_INNER.z0, p.z));
}

function seedStartingStock(s: GameState): void {
  // Distribute the guns across the heaps by weight. Rounding can drop one, so the
  // remainder goes to the first (largest) heap rather than being lost.
  const totalW = START_HEAPS.reduce((n, h) => n + h.weight, 0);
  const counts = START_HEAPS.map(h => Math.round((h.weight / totalW) * START_GUN_COUNT));
  counts[0] += START_GUN_COUNT - counts.reduce((a, b) => a + b, 0);

  let placed = 0;
  START_HEAPS.forEach((heap, hi) => {
    for (let k = 0; k < counts[hi]; k++) {
      // r uniform (NOT sqrt) is what makes this read as a pile: uniform radius puts more
      // guns per unit area near the centre, so the heap is dense in the middle and thin
      // at the edges. Uniform-AREA density would spread it into an even cloud.
      const a = Math.random() * Math.PI * 2;
      const r = HEAP_RADIUS * Math.random();
      const p = { x: heap.x + Math.cos(a) * r, z: heap.z + Math.sin(a) * r };
      clampToDock(p);
      s.guns.push(makeGun(`start-${placed}`, rollGun(), p.x, p.z, false, START_FOULING));
      placed++;
    }
  });

  // Debris is SPREAD ACROSS TWO ROOMS now (T67), not piled on the dock. The old version put
  // every scrap around the dock heaps, which made the main work room read as clean and made
  // cleaning a one-doorway trip. Half the count lands in each room; within a room it still
  // clusters, because litter that is perfectly uniform reads as texture rather than as mess.
  //
  // The kind is dealt from START_TRASH_KINDS in order rather than at random, so the mix is the
  // same every run — a random deal could ship a start-up with no pee in it at all, and the stink
  // cue would look like a bug rather than a rarity.
  const half = Math.ceil(START_TRASH_COUNT / 2);
  for (let i = 0; i < START_TRASH_COUNT; i++) {
    const inDock = i < half;
    const kind = START_TRASH_KINDS[i % START_TRASH_KINDS.length];
    let p: { x: number; z: number };
    if (inDock) {
      const heap = START_HEAPS[i % START_HEAPS.length];
      const a = Math.random() * Math.PI * 2;
      const r = HEAP_RADIUS * 1.6 * Math.random();
      p = { x: heap.x + Math.cos(a) * r, z: heap.z + Math.sin(a) * r };
      clampToDock(p);
    } else {
      // Main Work Room: uniform scatter inside the inset rect. No heaps there to cluster on.
      p = {
        x: WORK_INNER.x0 + Math.random() * (WORK_INNER.x1 - WORK_INNER.x0),
        z: WORK_INNER.z0 + Math.random() * (WORK_INNER.z1 - WORK_INNER.z0),
      };
    }
    s.trash.push({ id: `start-trash-${i}`, x: p.x, z: p.z, kind });
  }
}

/** True while any of the opening stock is still around — gates the delivery trickle. */
function startingStockLeft(s: GameState): boolean {
  return s.guns.some(g => g.id.startsWith('start-'));
}

/**
 * ⚠ THE CRATE IS SIZED AGAINST THE BOX, NOT PICKED (2026-12-29: "we just need to make sure we
 * deliver enough for the loop to continue").
 *
 * It used to be `2 + floor(random*2)` — a flat 2–3 guns — against a gaylord that holds
 * `PALETTE_CAPACITY` = **10** and settles **daily**. So the loop could not continue: the player can
 * stage and sell ten a day and is handed three, and the shortfall compounds — the box empties, the
 * desk has nothing to list, and the trickle gate (`startingStockLeft`) makes the opening phase worse
 * at 2–3 guns every `TRICKLE_DAYS` (4).
 *
 * Sizing it to the capacity the player has EARNED keeps the two ends of the loop on the same number
 * instead of two constants that drift. `DELIVERY_FILL` is a fraction, not all of it, because the
 * delivery is the pressure and the settlement is the release (T46): a crate that refills the box
 * exactly removes the reason to stage anything.
 *
 * ⚠ PROVISIONAL TUNING — 0.6 of capacity, unsourced and unplaytested. What would overrule it is a
 * playtest in which the desk goes quiet through no fault of the player's (too little), or the box is
 * permanently full and the settlement stops mattering (too much).
 */
const DELIVERY_FILL = 0.6;
/** one daily shipment: a crate at the loading dock + its sealed guns (T05) */
function spawnDelivery(s: GameState): Package {
  const idx = s.packages.length;
  const cap = palettesEarned(s.accounts.savings) * PALETTE_CAPACITY;
  // ±20% around the fill, so two days of deliveries are not identical, and never fewer than 2 —
  // a one-gun crate reads as a bug rather than as a bad day.
  const base = Math.max(2, Math.round(cap * DELIVERY_FILL));
  const count = base + Math.floor(Math.random() * 3) - 1;
  const pkg: Package = {
    id: `pkg-${idx}`,
    x: DELIVERY_ZONE.x0 + Math.random() * (DELIVERY_ZONE.x1 - DELIVERY_ZONE.x0),
    z: DELIVERY_ZONE.z0 + Math.random() * (DELIVERY_ZONE.z1 - DELIVERY_ZONE.z0),
    opened: false,
    carried: false,
    count,
  };
  s.packages.push(pkg);
  for (const g of makeDeliveryGuns(idx, count)) s.guns.push(g);
  return pkg;
}

function makeHolsters(): Holster[] {
  // holsters live in the Storage room (T01 map: x -17..-5, z -12..-2 — the storage room
  // and the office traded places, so these are the old spots shifted -20 in x)
  // ⚠ The first spot moved off (-14, -9) in T75. The log book's pedestal and its stack of holster
  // boxes claim the north-west corner, and a holster 0.36 m from a box outranks it in `nearby()` —
  // so the box could not be picked up from in front of the stack, and the reveal was unreachable.
  // ⚠ A HEAP, NOT FOUR SPOTS ACROSS THE ROOM (2026-12-29: "put them in a pile"). They used to sit
  // at (-9,-10.5), (-10,-5), (-6,-9) and (-12,-4) — one per corner, which read as four separate
  // pickups scattered by a level designer rather than as stock. They are clustered now, ~0.5 m apart
  // around (-9.2,-10.2).
  // ⚠ THE CLUSTER IS CENTRED ON A SPOT THAT WAS ALREADY PROVEN WALKABLE, NOT ON A NEW COORDINATE.
  // (-9,-10.5) is an original spot, so the heap sits in space the game has never complained about;
  // inventing four fresh points in the Storage room would mean re-checking them against every solid
  // by hand. Distances kept ~0.45-0.55 m so the props cluster without interpenetrating.
  // ⚠ CLEAR OF THE TWO TRAPS THAT HAVE BIT HERE. The log book's pedestal and its box stack are at
  // LOGBOOK_POS (-15.7,-11.0), 6.5 m west — and `nearby()` ranks a LOOSE HOLSTER above a package, so
  // a heap dropped near that corner would make the stack unpickupable again (T75). The Storage|Dock
  // doorway is at z=-2, 8 m north, so this is not the delivery-zone-over-a-doorway trap either.
  const spots: [number, number][] = [
    [-9.2, -10.2],
    [-9.65, -10.5],
    [-8.75, -10.45],
    [-9.25, -9.75],
  ];
  return spots.map(([x, z], i) => ({ id: `holster-${i}`, x, z, collected: false }));
}

/**
 * The stack of holster boxes hiding the log book (T75). Two-by-two against the Storage corner, so
 * the pedestal behind it is occluded from both open approaches rather than merely overlooked.
 *
 * These are ordinary `Package`s with `holsters` instead of `count`. That is deliberate rather than
 * convenient: a box the player can PICK UP is the reveal trigger, and `pickupPackage` already is
 * that command — a bespoke "box" type would need its own carry, drop and refusal path, and would
 * be the one box in the building that behaves differently.
 *
 * ⚠ They carry no loose holsters and pay nothing. Opening one is not a reward and is not wired to
 * `s.holsters`; it is cover for a book. (If it handed out holster pickups it would read as the
 * valuable thing, and the player would move the stack hunting for it rather than stumbling on the
 * book behind it.)
 */
function makeHolsterBoxes(): Package[] {
  const [px, pz] = LOGBOOK_POS;
  // ⚠ Offsets are toward the room's interior (+x, +z from the corner), so the stack sits BETWEEN
  // the pedestal and Storage's only doorway rather than behind it — but the pedestal keeps its
  // NORTH and WEST faces clear. That is not decoration: `nearby()` ranks a loose holster above a
  // package, and the first pass put a box 0.36 m from `holster-0`, so standing at the stack offered
  // HOLSTER and the box could not be picked up from there at all. The reveal was unreachable.
  // ⚠ THREE entries per spot, the third being body height (absent = the floor). The pile is two
  // deep on the side the book is seen from, because one layer does not hide it: a crate's collider
  // tops out at 0.71 m and the book sits at 1.16, so from the doorway the player looked straight
  // over four boxes and at a red ledger. The stack is the tutorial's first step, so it has to be
  // something you MOVE — see the box-height note on `Package.y` for why the upper crates are placed
  // here rather than left to physics.
  const spots: [number, number, number?][] = [
    // ground layer, a 2x2 grid on the room's side of the pedestal
    [px + 1.0, pz + 0.8],
    [px + 2.0, pz + 0.8],
    [px + 1.0, pz + 1.8],
    [px + 2.0, pz + 1.8],
    // second layer, on the two crates nearest the book (a body spans y+0.05 .. y+0.71)
    [px + 1.0, pz + 0.8, 0.715],
    [px + 1.0, pz + 1.8, 0.715],
  ];
  const n = Math.min(LOGBOOK_BOX_COUNT, spots.length);
  return spots.slice(0, n).map(([x, z, y], i) => {
    const pkg: Package = {
      id: `holsterbox-${i}`,
      x,
      z,
      opened: false,
      carried: false,
      count: 0,
      holsters: 6,
    };
    // Set rather than spread: `...(cond ? {y} : {})` widens the object past `Package`.
    if (y !== undefined) pkg.y = y;
    return pkg;
  });
}

/**
 * The book itself. `found` false and `foundAtMs` 0 is the whole pre-discovery state, and it is
 * also what a save written before T75 reads as — no migration (T75 §3).
 */
function makeLogBook(): LogBook {
  return { found: false, foundAtMs: 0, jitterMs: 0, page: 0, owed: 0, paid: 0, lastAssessed: 0 };
}

/**
 * Engine core — framework-agnostic. Owns all GameState; the only write path
 * is dispatch(command). Views/renderers read state and issue commands.
 */
/**
 * The performance multiplier (DESIGN.md). A reward for CONSISTENT performance, not for
 * being right once, and the bar is FILL TOWARD THE NEXT RUNG measured in the SAME
 * PERCENTAGE POINTS as the trade's own return: a close at +25% fills a quarter of the bar,
 * a close at +100% fills it outright.
 *
 * That makes the bar a measure of the SIZE of a gain rather than the COUNT of wins. One good
 * trade out-earns four indifferent ones, which is the whole point — the old rule paid every
 * winning close the same 1/5, so a +2% scalp and a +100% run were the same event and a player
 * who was trading well could never see it move.
 *
 * `bar` is therefore a 0..1 FRACTION, not a step count. Saves that stored the old step unit
 * are converted on load — see SaveSystem.migrate.
 *
 * MULT_BAR_MS is how long the WHOLE bar takes to empty, on real time — see the drain in
 * tick(). A player has to keep trading to hold a partial bar.
 *
 * MULT_LEVELS is data rather than arithmetic on purpose: the ladder is a tuning question
 * (1/2/3/4 versus 1/2/4/8) and the two should be a one-line edit, not a formula change.
 * The top entry is the cap — a level-up is refused there, so the bar stops earning.
 */
export const MULT_LEVELS = [1, 2, 3, 4];
export const MULT_BAR_MS = 15_000;
/**
 * ms of grace after the bar fills, before the drain resumes.
 *
 * The drain is continuous, not stepped, so without this a fill is being eaten on the very next
 * frame — and a player who makes two good trades back to back watches the second one start
 * melting before they have done anything with it. The hold makes the bar a STAY-ACTIVE meter
 * rather than a countdown: trade again within MULT_HOLD_MS and the progress stands, go quiet
 * and it starts bleeding.
 *
 * Every fill RE-ARMS it, so the clock measures the gap since the last win and never the gap
 * since the last drain. Tuning number — it is the rhythm the mechanic runs on, and it wants a
 * hand on it rather than arithmetic.
 */
export const MULT_HOLD_MS = 3_000;
/**
 * What the debug multiplier button adds: a quarter bar, standing in for one good close.
 * Four presses bank a rung, so the button still shows the bar MOVING before it levels — a
 * button that banked outright could never show the fill, which is the thing it exists to check.
 */
export const MULT_DEBUG_FILL = 0.25;

/**
 * The multiplier a level index pays. One lookup, so MULT_LEVELS stays the only copy of the
 * ladder and testing 1/2/4/8 is an edit to that array and nothing else.
 */
export function multLevel(level: number): number {
  return MULT_LEVELS[Math.min(Math.max(level, 1), MULT_LEVELS.length) - 1] ?? 1;
}

/**
 * A comparable fingerprint of the position book. Used to answer "did this command trade?"
 * without keeping a list of the commands that count — see GameEngine.dispatch.
 *
 * Symbol AND quantity: a sell that only trims a position leaves the symbol count alone,
 * and a buy that extends an existing position leaves the count alone too.
 */
function TradeSignature(state: GameState): string {
  return state.positions.map(p => `${p.symbol}:${p.qty}`).join('|');
}

export class GameEngine {
  state: GameState = { ...freshState(0), phase: 'menu' };
  readonly clock = new GameClock();
  readonly bus = new EventBus();
  readonly save = new SaveSystem();
  /**
   * Exposed so a suite can assert "the crate landed in the delivery zone" against the
   * zone the spawner actually uses. Typed coordinates go stale the moment the map moves;
   * a derived fixture cannot.
   */
  readonly deliveryZone = DELIVERY_ZONE;

  private lastMarketMinute = -1;
  /** last session observed on the minute grid — null until the first observation, so a
   *  run that *starts* out of the regular session (a JARED_START override) adopts it
   *  instead of firing the first-close note on frame one. */
  private lastSession: Session | null = null;
  /**
   * The calendar date the multiplier was last measured against, as a local y-m-d key. Null
   * until the first tick, so a fresh engine does not reset on its own first beat. See the
   * rollover in tick() for why this is a DATE and not the market session.
   */
  private lastGameDay: string | null = null;
  private saveAcc = 0;
  private uiAcc = 0;

  /** calendar event scheduler (DESIGN.md §4.3.2) — fires catalog events on the game clock */
  readonly scheduler = new CalendarScheduler({
    fire: (def, entry) => {
      // T63: a bill firing BRINGS A BILL INTO EXISTENCE, it does not collect it. Collecting is
      // the queue's job at the bill's own due date, which is `leadMs` later — so the scheduler
      // stays "when does the next bill appear" and never touches money.
      if (def.type === 'bill') {
        this.spawnBill(def, this.state.elapsedMs);
        return true;
      }
      // T75: the ATF audit. Same shape as the rent -- the scheduler says WHEN, the engine decides
      // WHAT it costs -- except there is no bill object in between, because the claim is not a bill
      // the player can pay off a queue. It lands straight in `logbook.owed` and garnishes.
      if (def.type === 'atf') {
        this.assessAtf(this.inGameDate(this.state.elapsedMs));
        return true;
      }
      // The mail events. Same shape as the others: the scheduler says WHEN, and the engine decides
      // WHAT arrives — which for these two is a letter out of mail.json, cycling a list of keys.
      if (def.type === 'newsletter') {
        this.sendCatalogMail(def);
        return true;
      }
      if (def.type === 'scam') {
        this.sendCatalogMail(def);
        // ⚠ "roughly every day" is the brief, and `everyMs` is a constant — so the jitter has to
        // live here, applied to the schedule the scheduler just wrote. Without it the scams land
        // on the same day of the week forever, which reads as a mail merge rather than as mail.
        this.jitterScamSchedule();
        return true;
      }
      console.warn(`[jared-sim] no handler for event type "${def.type}"`);
      return false;
    },
    toast: msg => this.toast(msg),
    inGameDate: elapsedMs => new Date(BASE_GAME_EPOCH_MS + elapsedMs * INGAME_SPEED),
  });

  /**
   * Bounded rule dispatcher. Re-entrant-safe: rules raised from inside an effect are
   * queued and drained, never recursed into. See RuleDispatcher + docs §4.
   */
  readonly rules = new RuleDispatcher({
    rules: () => RULES,
    fired: id => this.state.triggers.some(t => t.id === id && t.fired),
    markFired: id => {
      const t = this.state.triggers.find(t => t.id === id);
      if (t) t.fired = true;
      else this.state.triggers.push({ id, fired: true });
    },
    check: cond => this.checkCondition(cond),
    apply: (effect, raised) => this.applyEffect(effect, raised),
  });

  constructor() {
    this.clock.onTick = dt => this.tick(dt);
    this.scheduler.sync(EVENTS, this.state);
    this.syncEventGates();
    // ⚠ `sync()` ARMS EVERY def it adds, including the ATF audit, with the next 1st -- and the gate
    // below only fills in an entry that is `!Number.isFinite`, so it would never re-arm. Left
    // unsynced-disarmed here, a fresh engine holds a finite audit date until the first tick
    // disarms it, and the arming branch is then unreachable: test-logbook §7 walked to a date 28
    // days out instead of a month. The rent does not need this line because `syncBillGate` disarms
    // on its very first call (savings starts negative); the audit has no such starting condition, so
    // it has to be disarmed by hand once, here.
    this.syncAtfGate();
  }

  // ---- command dispatch: the only write path ----

  /**
   * Write the running game to its slot.
   *
   *  A save file describes somewhere to resume to, so anything that changes what the
   *  player would resume into belongs on disk without waiting for the next command.
   *  Gated on the *state* rather than on a list of callers: `menu` and `gameover` write
   *  a file that loads back onto the screen it came from, so Load appears to do nothing.
   */
  private persist(): void {
    const s = this.state;
    if (s.slot > 0 && RUNNING_PHASES.has(s.phase)) this.save.save(s.slot, s);
  }

  dispatch(cmd: Command): CommandResult {
    // The book before the command, so "did this trade" is a fact about the state rather
    // than a list of command types. `buy` and `sell` are the only trade commands today;
    // naming them here would be the list that goes stale the day a third arrives, and the
    // one it forgets is a trade. Diffing the book needs no maintenance.
    const bookBefore = TradeSignature(this.state);
    const result = this.apply(cmd);
    // `apply()` is an exhaustive switch with NO default, so TypeScript proves every member of the
    // union returns a result — and proves nothing at runtime. A command that matches no case falls
    // off the end as `undefined`, and this line used to dereference it: a STALE command type did
    // not no-op, it CRASHED the page. T68 hit this for real by deleting `unstageGun` while a save
    // or a caller could still name it.
    //
    // Refusing loudly rather than swallowing: a silent no-op is how a dead key hides behind a
    // prompt that still advertises it, and this project's rule is the opposite — a refusal is
    // answered in words. The command name is named so the failure is diagnosable.
    if (result === undefined) {
      this.notify();
      return { ok: false, message: `Unknown command: ${String((cmd as { type?: string })?.type)}` };
    }
    if (result.ok) {
      if (TradeSignature(this.state) !== bookBefore) this.state.deskTrades++;
      // rules may listen for any command; they react *after* the command's own
      // effect has applied, so a rule never sees half-applied state
      this.rules.raise({ trigger: 'command', command: cmd.type });
      // Every accepted command persists. It used to be only `newGame`, on the theory
      // that the 30 s autosave covered the rest — but the autosave lives inside tick(),
      // and tick() returns at the onboarding gate until the desk is live. The whole
      // intro arc therefore ran in a window where nothing was ever written: reload and
      // you got the newGame snapshot back, with the letters unread and the desk empty.
      //
      // Saving per command rather than on a subset of "important" command types, because
      // a subset is a list that goes stale the next time a command is added, and the one
      // it forgets is the one that matters. The payload is ~4 KB and commands are
      // human-rate, so there is no cost worth trading for that drift.
      //
      // This is placed after rules.raise() on purpose: rules add state (Uncle Cornelius's
      // letter) and saving before they fire would lose it.
      //
      // The running-game test is a property of the *state*, not a list of commands to
      // skip. A save file describes somewhere to resume to; `toMenu` sets phase to
      // 'menu' and 'gameover' is a dead end, so persisting those writes a file that
      // loads back onto the screen it came from — Load appears to do nothing. Guarding
      // on the phase instead of the command name means the next phase-changing command
      // is covered for free. `toMenu` still flushes its own save before it mutates the
      // phase, which is why leaving to the menu does not lose the last 30 s.
      this.persist();
    }
    this.notify();
    return result;
  }

  /**
   * Records one settled close against the performance multiplier and pays the bonus it has
   * earned. `gain` is the realised P&L of that close, signed.
   *
   * - a GAIN pays `gain * (level - 1)` and fills one bar segment;
   * - a LOSS wipes both — level and bar — back to 1x;
   * - a BREAKEVEN close is NEUTRAL: neither. It is not a win to bank and not a mistake to
   *   punish, and calling it a loss would leave the multiplier turning on commission.
   *
   * The bonus is paid at the level the trade was AT, then the bar advances — so the close
   * that earns the level-up is paid at the old rate, and the spike belongs to the trades
   * after it. The bonus goes to the brokerage account AND into realisedPnl: it is income
   * the broker paid, and leaving it out of the second would make the account total and the
   * P&L figure disagree about money that definitely moved.
   *
   * `basis` is what the closed shares COST, so the bar can be fed the trade's return as a
   * percentage rather than its dollar profit — the bonus pays on dollars, the bar measures
   * percent, and they are deliberately different quantities. A caller that cannot name a
   * basis has nothing to measure and fills nothing.
   */
  private settleMultiplier(s: GameState, gain: number, basis: number): { bonus: number; rate: number } {
    const m = s.multiplier;
    if (gain > 0) {
      // The rate is read BEFORE the bar advances. The close that earns a level-up is paid at
      // the OLD rate, so a view that reads `state.multiplier.level` after the fact would print
      // the rate of the NEXT trade — one trade out, every time a close banks a level.
      const rate = multLevel(m.level);
      const bonus = gain * (rate - 1);
      if (bonus > 0) {
        // T75: through `credit()`, so the ATF garnishes the multiplier bonus too. It is money in,
        // and "each positive transaction" is the whole rule.
        this.credit('earnings', bonus, 'performance multiplier');
        s.realizedPnl += bonus;
      }
      // The RAW return, unscaled: 100% fills the bar outright and a +2% close is two percent of
      // it. Deliberately hard (2026-12-23) — an earlier pass divided this by a `MULT_FULL_PCT`
      // so that five good closes banked a rung, and that was rejected as far too easy. A rung is
      // meant to be earned by outsized wins, not by a run of ordinary ones, so the number below
      // is the mechanic's difficulty and is NOT a display knob. The bar being slow to move is
      // answered in the VIEW (`drawStatusRow` gives a nonzero bar its first cell), not here.
      this.advanceMultBar(s, basis > 0 ? gain / basis : 0);
      // Returned so the trade's confirmation can QUOTE it. The bonus is invisible otherwise: it
      // lands in brokerage and in realizedPnl, and a player watching neither can have no idea
      // whether the multiplier is doing anything for them. The RATE travels with it for the same
      // reason — `multLevel` is the one definition of what a rung is worth, and it is not
      // `m.level` if MULT_LEVELS ever stops being [1,2,3,4].
      //
      // Deliberately NOT a toast: five of those a minute is noise. One number on the status line
      // the trade already printed is not. See DESIGN.md §4.1.1.
      return { bonus, rate };
    }
    if (gain < 0) {
      const had = this.resetMult(s);
      if (had > 1) this.toast(`MULTIPLIER RESET — ${had}x LOST`);
    }
    return { bonus: 0, rate: 1 };
  }

  /**
   * Zero the multiplier: back to 1x, bar empty. Returns the level it came FROM — the loss
   * path has to say what was lost and the debug path has to say what it undid. One
   * definition of "clear", so a losing close and the debug button cannot drift into meaning
   * different things by the same word.
   */
  private resetMult(s: GameState): number {
    const had = s.multiplier.level;
    s.multiplier.level = 1;
    s.multiplier.bar = 0;
    // Nothing to protect, so the hold goes with it rather than shielding an empty bar.
    s.multiplier.hold = 0;
    return had;
  }

  /**
   * Add a trade's RETURN to the multiplier bar, banking a level when the bar fills. Shared by
   * the close that earned the fill and by the debug button that fakes one, so the two cannot
   * drift: a debug path with its own copy of the level-up would never fire the toast, which is
   * the one thing the button exists to check.
   *
   * `fill` is a 0..1 fraction of the bar — the close's return in percentage points, over 100.
   * A fill of 0 (a flat close, or one with no basis to measure against) changes nothing at all,
   * which is the same neutrality a breakeven close already had under the step rule.
   *
   * Returns true if this fill banked a level, so a caller can say which of the two things just
   * happened. At the cap the bar stops filling entirely — it does not overflow.
   */
  private advanceMultBar(s: GameState, fill: number): boolean {
    const m = s.multiplier;
    if (m.level >= MULT_LEVELS.length) return false;
    if (fill <= 0) return false;
    m.bar += fill;
    // Re-armed on EVERY fill, not only on a level-up: the point is that the next fill has a
    // full grace period to land in, wherever in the bar this one did.
    m.hold = MULT_HOLD_MS;
    if (m.bar < 1) return false;
    m.level += 1;
    // The overflow is DROPPED, not carried. A +140% close at an empty bar banks a rung and the
    // extra 40% goes nowhere. Deliberate for now (2026-12-23): carrying would let one enormous
    // trade hand over the next rung as well, and the multiplier is meant to reward a run of
    // good trades rather than a single lucky one. Return to it if the bar starts to feel
    // punishing — the fix is `m.bar -= 1`, not a new mechanic.
    m.bar = 0;
    // Untagged, so the DOS view puts it on row 24 — the same channel every other piece of
    // engine news uses. A level-up is rare enough not to be noise, and the per-trade bonus is
    // NOT announced: five of those a minute would be.
    this.toast(`PERFORMANCE MULTIPLIER ${multLevel(m.level)}x`);
    return true;
  }

  // ---- investable slots (DESIGN.md §4.8) ----

  /**
   * Is the desk actually running? True once the player has listed at least one asset
   * (or holds a position, so a pre-slot save isn't frozen). This is the clock and
   * broke-kick gate: claiming money unlocks the desk, but time only starts when the
   * player commits to a first asset.
   */
  get deskLive(): boolean {
    if (!this.state.deskOpen) return false;
    return this.state.slots.some(s => s !== null) || this.state.positions.length > 0;
  }

  /**
   * Has the seed money been *offered*? True once Uncle Cornelius's letter is in the inbox —
   * note that is deliberately earlier than claiming it. The desk and finance apps stay
   * hidden until the offer exists, so the player cannot wander into an empty terminal
   * before the onboarding has said anything.
   *
   * Read from the inbox rather than a flag: the letter IS the offer, and `claimSeed`
   * already refuses without it, so a second copy of this fact could only disagree.
   *
   * Opening early is safe because there is nothing to do with the extra reach: before the
   * claim, brokerage is $0 and equity() excludes savings, so equity is $0 and the margin
   * cap (`marginDebt + shortfall > LEVERAGE * equity`) refuses every purchase. The only
   * action unlocked ahead of `deskOpen` is listing a symbol in a slot, which costs nothing
   * and cannot be traded until the claim flips `deskOpen` anyway.
   */
  get seedDelivered(): boolean {
    return this.state.emails.some(e => e.tag === UNCLE_TAG);
  }

  /**
   * Has the player actually taken the money? `seedDelivered` says the offer is in the
   * inbox; this says they clicked it. Clients gate on this one rather than reading
   * `flags['seedClaimed']` themselves, so the flag name stays an engine detail.
   */
  get seedClaimed(): boolean {
    return this.state.flags['seedClaimed'] === true;
  }

  /**
   * Flavor text for an asset, read from the content catalog. Lives on `InvestableDef`,
   * not on the runtime `Asset`, so the market browser has to look it up by symbol.
   */
  catalogFlavor(symbol: string): string {
    const defs = investablesJson as unknown as InvestableDef[];
    return defs.find(d => d.symbol === symbol)?.flavor ?? '';
  }

  /** Is this asset listed on the desk? Unlisted catalog assets can't be traded. */
  isListed(symbol: string): boolean {
    return this.state.slots.includes(symbol);
  }

  /**
   * Savings required for the next desk slot, or null at the top of the ladder.
   *
   * Slots are not bought (§4.8): the old brokerage price is gone and the rung is read
   * against `accounts.savings`, which is monotonic because nothing can move money back
   * out of it. Slot 1's rung is −$2,000 — the balance a new run *starts* at — so the
   * first slot is simply there when the desk opens, and rung 2 is clearing the back rent.
   */
  nextSlotThreshold(): number | null {
    const thresholds = (progressionJson as { slotThresholds?: number[] }).slotThresholds ?? [];
    return thresholds[this.state.slots.length] ?? null;
  }

  /**
   * The next rung as the player sees it: what it needs, what they have, and what is
   * missing. Null at the top of the ladder. A named accessor rather than
   * `nextSlotThreshold()` plus arithmetic in the view, because three clients draw this
   * and the "to go" figure has to mean the same thing in all of them.
   */
  /**
   * The whole desk ladder — earned slots and locked rungs alike, in order. Every client draws
   * all of them rather than only the earned ones: a list that grows downward reads as a log,
   * while a fixed set of cells reads as *slots*, and the empty ones are the thing the player
   * is climbing toward. `missing` is only meaningful for the rung the player is working on.
   *
   * `threshold` is null for a slot the rule system gifted outside the ladder, which makes the
   * length the wider of the two rather than the ladder's — a gifted slot must still draw.
   */
  get slotLadder(): { threshold: number | null; earned: boolean; missing: number }[] {
    const thresholds = (progressionJson as { slotThresholds?: number[] }).slotThresholds ?? [];
    const n = Math.max(thresholds.length, this.state.slots.length);
    const have = this.state.accounts.savings;
    const out: { threshold: number | null; earned: boolean; missing: number }[] = [];
    for (let i = 0; i < n; i++) {
      const threshold = thresholds[i] ?? null;
      out.push({
        threshold,
        earned: i < this.state.slots.length,
        missing: threshold === null ? 0 : Math.max(0, threshold - have),
      });
    }
    return out;
  }

  /**
   * The asset that BELONGS to a rung, or undefined past the end of the catalog. This is the
   * 1:1 binding and it is an accessor rather than `assets[i].symbol` scattered across the views
   * so that three clients cannot each invent their own off-by-one on it.
   *
   * Rungs are earned in order and the catalog is in ladder order, so the slot index IS the asset
   * index. Reordering `investables.json` therefore reorders the progression — which is the
   * intended lever, not a side effect to guard against.
   */
  assetForSlot(slot: number) {
    return this.state.assets[slot];
  }

  get nextSlot(): { threshold: number; have: number; missing: number } | null {
    const threshold = this.nextSlotThreshold();
    if (threshold === null) return null;
    const have = this.state.accounts.savings;
    return { threshold, have, missing: Math.max(0, threshold - have) };
  }

  /**
   * Room thresholds from progression.json, keyed by the room names `ROOMS` in the renderer
   * uses. The renderer owns the names, so the content file has to match them — a room name
   * that doesn't match silently means an open room, because an unlisted room has no rung.
   */
  private static roomThresholds(): Record<string, number> {
    return (progressionJson as { roomThresholds?: Record<string, number> }).roomThresholds ?? {};
  }

  /**
   * The rung a room opens at, or null when the player has reached it — and null for a room
   * the ladder doesn't govern at all, which is how Office / Work Room / Dock / Outgoing stay
   * open without being listed anywhere (DESIGN.md §4.2).
   *
   * Derived on read, NOT stored the way slot grants are. A slot is a thing the player owns
   * once earned, so it is granted and remembered; a room is a place, and a place that is open
   * because savings crossed a line should stay open if the number in content moves. Deriving
   * also means a save can't carry a stale lock.
   */
  roomLock(room: string): RoomLock | null {
    const threshold = GameEngine.roomThresholds()[room];
    if (threshold === undefined) return null;
    const have = this.state.accounts.savings;
    if (have >= threshold) return null;
    return { threshold, have, missing: threshold - have };
  }

  /** Every room on the ladder that is still shut. For a client that draws several at once. */
  lockedRooms(): string[] {
    return Object.keys(GameEngine.roomThresholds()).filter((r) => this.roomLock(r) !== null);
  }

  /**
   * The short-sell gate (DESIGN.md §4.1.1, tickets/T23-levels.md): opening or extending a
   * short requires savings at or above the personal-account threshold — the same monotonic
   * ladder as the slots and rooms, read the same way. Closing a short (or a long) is never
   * gated: de-risking is always allowed, the after-hours rule from a different angle.
   * Derived on read, like roomLock — the gate is a property of the ladder, not a state a
   * save can carry, so moving the threshold in content can't leave a save locked out.
   */
  /**
   * Which supply tier the bench has: 1, 2 or 3. **Derived from the ladder, never stored** —
   * the same reasoning as `roomLock` and `shortSell`, and for the same reason: a tier is a
   * fact about savings, and granting it would let a save carry a tier the ladder disagrees
   * with. Tier 1 is the room's own unlock, so before the Cleaning / Mod room is reachable
   * there is no bench at all and the answer is still 1 — the caller's room gate is what keeps
   * it out of reach, not this number.
   */
  get cleanTier(): number {
    const l = levelOf(this.state.accounts.savings);
    for (const [key, tier] of [['clean3', 3], ['clean2', 2]] as const) {
      const r = rungOfGear(key);
      if (r !== null && l >= r) return tier;
    }
    return 1;
  }

  /** The level a gear key sits on, for copy that has to NAME a rung rather than a price. */
  private gearLevelOf(key: string): number {
    const r = rungOfGear(key);
    return r === null ? -1 : r;
  }

  /** Which photo station the player has: 1 (instant camera, 3 sheets), 2 (digital), 3 (+ tripod).
   *  Same derivation as `cleanTier`; see there for why it is not stored. */
  get photoTier(): number {
    const l = levelOf(this.state.accounts.savings);
    for (const [key, tier] of [['photo3', 3], ['photo2', 2]] as const) {
      const r = rungOfGear(key);
      if (r !== null && l >= r) return tier;
    }
    return 1;
  }

  /** Fouling floor the player's current supplies can reach — `CLEAN_FOUL_FLOOR[cleanTier-1]`. */
  get cleanFloor(): number {
    return CLEAN_FOUL_FLOOR[Math.min(CLEAN_FOUL_FLOOR.length - 1, Math.max(0, this.cleanTier - 1))];
  }

  get shortSell(): { threshold: number; have: number; missing: number; unlocked: boolean } {
    const threshold = (progressionJson as { shortSellThreshold?: number }).shortSellThreshold ?? 0;
    const have = this.state.accounts.savings;
    return { threshold, have, missing: Math.max(0, threshold - have), unlocked: have >= threshold };
  }

  /**
   * May the player open NEW risk right now — the after-hours gate (T26).
   *
   * Same shape and same reasoning as `shortSell`: derived on read, never stored, so no save
   * can carry a stale lock and moving the threshold in content cannot lock a player out of
   * their own save. A separate key from `shortSellThreshold` on purpose — they ride the same
   * ladder today but the numbers are free to diverge after playtest.
   *
   * This gates BUYS only. Selling to reduce risk is never gated in or out of hours, which is
   * the rule the after-hours cap was built on and the same rule short de-risking follows.
   */
  get afterHours(): { threshold: number; have: number; missing: number; unlocked: boolean } {
    const threshold = (progressionJson as { afterHoursThreshold?: number }).afterHoursThreshold ?? 0;
    const have = this.state.accounts.savings;
    return { threshold, have, missing: Math.max(0, threshold - have), unlocked: have >= threshold };
  }

  /**
   * May the player BORROW against the account — the margin gate.
   *
   * Same shape and same reasoning as `shortSell` and `afterHours`: derived on read, never
   * stored, so no save can carry a stale lock and moving the threshold in content cannot lock
   * a player out of their own save. A separate key so the three gates can diverge after
   * playtest.
   *
   * **Buys that need to borrow only.** An order inside the cash on hand is never gated — the
   * player is not doing anything risky, they are just buying. And closing or de-risking is
   * never gated either (the after-hours rule): the one moment the player needs out of margin
   * is the moment a gate must not be standing in the doorway.
   *
   * This is a PERMISSION, not a size, which is why it refuses rather than clamps. Sizing a
   * borrow-heavy order down to the cash available would read as "that is all you can afford"
   * when the true answer is "not yet" — and the player has no way to tell those apart from
   * the desk. Same family as after-hours, which also refuses.
   */
  get margin(): { threshold: number; have: number; missing: number; unlocked: boolean } {
    const threshold = (progressionJson as { marginThreshold?: number }).marginThreshold ?? 0;
    const have = this.state.accounts.savings;
    return { threshold, have, missing: Math.max(0, threshold - have), unlocked: have >= threshold };
  }

  /**
   * How a gate names its unlock in player-facing copy: the level number when the
   * threshold is a rung of the personal-account ladder (ladder.ts, 0-indexed), the
   * money otherwise. The gates keep their own threshold keys so the numbers can
   * diverge after playtest — a diverged gate falls back to money copy instead of
   * inventing a level it does not have.
   */
  private unlockCopy(threshold: number): string {
    const lv = levelFor(threshold);
    return lv === null ? `$${threshold.toLocaleString()} in savings` : `level ${lv}`;
  }

  /**
   * The one way savings moves. Extracted when the debug level-up button landed (T40):
   * `cashOut` and the debug grant have to agree on the side effects or the debug button
   * becomes a way to stand on a rung without arming the landlord. Savings is the
   * progression currency — slots are granted from it and the back-rent gate reads it — so
   * both syncs belong on every path, not on the one that happens to be written first.
   *
   * Callers toast their own note BEFORE this, because `toast()` holds a single message
   * and the back-rent beat below is the one worth winning the slot.
   */
  private creditSavings(amount: number): void {
    const s = this.state;
    // captured before the credit: this is the crossing test, not the balance
    const wasInDebt = s.accounts.savings < 0;
    s.accounts.savings += amount;
    this.syncBillGate();
    this.syncSlotLadder();
    // The back rent is the one moment the game should say something out loud: it is
    // the first real win condition, and nothing else in the run marks it.
    if (wasInDebt && s.accounts.savings >= 0) {
      // ⚠ Clearing the debt unlocks the warehouse IF IT HAS NOT BEEN OPENED YET (2026-12-27).
      // The normal route is `onboarding-warehouse-open`, which fires on `firstRegularClose` —
      // the 16:00 close of day one — and in a played run that always lands first, because the
      // $2,000 the rent needs cannot be raised inside the opening hours. So this is a backstop,
      // not the primary path, and the backstop is reachable: a debug grant plus `cashOut` clears
      // the rent at noon on day one, a save can be loaded past a close that never fired, and a
      // future rule that pays the rent from a letter would take the same route. In each of those
      // the player clears the one milestone the game announces and is left with the second job
      // still shut, with no way to reach it and nothing saying why.
      //
      // Through `unlock()` rather than by writing the field. Two reasons, and note what the
      // second one is NOT: `unlock()` is idempotent, so the ordinary case — rent cleared after
      // the first close, warehouse already open — does nothing at all; and it fires the
      // `flagSet: warehouseUnlocked` TRIGGER, so a rule can hang off this opening and not only
      // off `firstRegularClose`. ⚠ It does NOT write `state.flags['warehouseUnlocked']` — only
      // `setFlag()` does that, and using it here would fire the trigger twice. The two names are
      // a known trap: `rampDelirium` carries a long note about reading the flag instead of the
      // field. Nothing here reads either; `unlock()` is simply the door that also tells content.
      // ⚠ ONE toast, not two, and that is the whole reason this is a ternary instead of an
      // `if` plus a line. `toast()` holds a single message, so a warehouse notice fired beside
      // BACK_RENT_CLEARED is overwritten by it within the same call — dead text that reads like
      // a working announcement. The same reasoning is why `debugLevel` toasts its rung BEFORE
      // crediting: whichever consequence is more surprising gets the screen. Here the rent is the
      // milestone and the warehouse is a consequence OF clearing it, so it rides the same line.
      this.toast(
        s.warehouseUnlocked
          ? BACK_RENT_CLEARED
          : `${BACK_RENT_CLEARED} The warehouse is open — that work keeps no market hours.`,
      );
      // Read BEFORE `unlock()`: the ternary above asks "was it already shut", and `unlock()`
      // answers that question by opening it.
      if (!s.warehouseUnlocked) this.unlock('warehouse');
    }
  }

  /**
   * Grant slots the savings ladder has already earned. Called wherever savings can move
   * (newGame, cashOut, load) rather than on a timer, so a rung is never late.
   *
   * The grant is stored, not re-derived: a rung once met keeps its slot even if the
   * threshold is later raised in content. Savings cannot fall in normal play, so this
   * is belt-and-braces — but a save loaded from an older build gets topped up here for
   * free, which is the useful half.
   */
  /**
   * T68 req. 3 (settled): how many guns the staging area holds right now. One wooden palette
   * with an open gaylord holds PALETTE_CAPACITY, and a further palette arrives on each rung in
   * PALETTE_RUNGS the player has reached.
   *
   * ⚠ THE RUNGS ARE INDEXED, NOT TYPED. The ticket asked for palettes at level 3 and level 6 and
   * recorded that "there is no level 6 — the ladder is being reworked", so this reads PALETTE_RUNGS
   * against `levelOf(savings)` rather than against a level number written in copy. On TODAY'S
   * ladder (five rungs, top index 4) that yields two palettes — 0 and 3 — and the third appears on
   * its own the day the reworked ladder has an index 6. Nothing here has to be edited then.
   */
  paletteCapacity(s: GameState): number {
    return palettesEarned(s.accounts.savings) * PALETTE_CAPACITY;
  }

  private syncSlotLadder(): void {
    const s = this.state;
    // Loop, not if: a save or a large cash-out can clear several rungs at once.
    while (true) {
      const threshold = this.nextSlotThreshold();
      if (threshold === null || s.accounts.savings < threshold) return;
      s.slots.push(null);
    }
  }

  /**
   * Hand out a slot regardless of the ladder. Only the rule system reaches this (the
   * `slots` unlock), so content can gift a slot without pretending the player earned
   * a rung they did not.
   */
  private grantSlot(): void {
    this.state.slots.push(null);
  }

  // ---- email link-actions ----

  /**
   * The link-action vocabulary. Deliberately tiny: these are **shortcuts to existing
   * commands**, not a new write path, and content that invents new UI is out of scope
   * (docs/event-system.md §7). Anything not listed here renders as plain text.
   */
  private static readonly LINK_ACTIONS = new Set(['claimSeed', 'deferBill', 'goto', 'scamLink']);

  isKnownLinkAction(name: string): boolean {
    return GameEngine.LINK_ACTIONS.has(name);
  }

  /**
   * Resolve a link-action to the command it issues. `null` = unknown, so the client
   * renders the raw token instead of a button that does nothing.
   */
  linkActionCommand(name: string, payload?: string): Command | null {
    if (!GameEngine.LINK_ACTIONS.has(name)) {
      console.warn(`[jared-sim] unknown link-action "${name}" — rendering as plain text`);
      return null;
    }
    switch (name) {
      case 'claimSeed':
        return { type: 'claimSeed' };
      case 'deferBill':
        return { type: 'deferBill' };
      case 'goto': {
        if (payload !== 'trading' && payload !== 'warehouse') {
          console.warn(`[jared-sim] link-action "goto" needs payload trading|warehouse, got "${payload}"`);
          return null;
        }
        return payload === 'warehouse' ? { type: 'goToWarehouse' } : { type: 'returnToTrading' };
      }
      // The scam. Every scam letter in mail.json carries exactly this link, and the charge is
      // computed HERE, not in the letter: a letter that said "you lose $400" would be a claim
      // about state the engine never checks. The prose quotes a PERCENTAGE and the engine owns
      // the arithmetic, so what the letter says and what it takes cannot drift apart.
      case 'scamLink':
        return { type: 'scamLink' };
      default:
        return null;
    }
  }

  /**
   * Whether a link-action can still do anything, so clients can render a *disabled* control
   * instead of letting the player click into a refusal.
   *
   * Deliberately a predicate over existing state rather than a recorded "this button was
   * clicked" list: an action is spent exactly when the command behind it would refuse, so the
   * two can never drift apart, and it survives save/load for free. It also means the grey state
   * is *informative* — a `deferBill` link greys out when a deferral isn't actually allowed,
   * which a click-history flag could not express.
   *
   * Note this is not the same question as `isKnownLinkAction`: unknown (a typo in content) and
   * spent (a real action, already used) are different states and render differently.
   */
  linkActionAvailable(name: string, payload?: string): boolean {
    if (!GameEngine.LINK_ACTIONS.has(name)) return false;
    const s = this.state;
    switch (name) {
      case 'claimSeed':
        return !s.flags['seedClaimed'];
      case 'deferBill':
        return this.canDeferBill();
      case 'scamLink':
        // A link with nothing to take is a link that would refuse, so it renders spent. The
        // account check is also why this action exists at all: an empty account would make a
        // live button that does nothing, which is the dead-control rule from the other side.
        return s.accounts.cash > 0;
      case 'goto':
        return true; // navigation is never "spent"
      default:
        // In LINK_ACTIONS but unhandled: better to show a dead-looking control than a live
        // button that does nothing. Same guard shape as linkActionCommand's default.
        console.warn(`[jared-sim] link-action "${name}" has no availability rule — rendering disabled`);
        return false;
    }
  }

  /** fire a link-action from a client; returns the command result (or a refusal) */
  runLinkAction(name: string, payload?: string): CommandResult {
    const cmd = this.linkActionCommand(name, payload);
    if (!cmd) return fail(`Unknown action "${name}"`);
    return this.dispatch(cmd);
  }

  // ---- rule conditions (read-only; a failing condition drops the rule silently) ----

  private checkCondition(cond: ConditionSpec): boolean {
    const s = this.state;
    switch (cond.cond) {
      case 'flag':
        return s.flags[cond.flag ?? ''] === true;
      case 'flagNot':
        return s.flags[cond.flag ?? ''] !== true;
      case 'phase':
        return s.phase === cond.phase;
      case 'warehouseUnlocked':
        return s.warehouseUnlocked;
      case 'balanceAtLeast':
        return s.accounts[(cond.account as AccountName) ?? 'cash'] >= (cond.amount ?? 0);
      case 'balanceBelow':
        return s.accounts[(cond.account as AccountName) ?? 'cash'] < (cond.amount ?? 0);
      case 'holdsPosition':
        return s.positions.some(p => p.symbol === cond.symbol && p.qty !== 0);
      default:
        // loader rejects unknown conditions, so this is a code bug, not content
        console.warn(`[jared-sim] rules: unhandled condition "${cond.cond}"`);
        return false;
    }
  }

  // ---- rule effects (the open code-extension registry) ----

  /**
   * Effect payloads are an open bag, so every read goes through a coercer. That also
   * means bad content yields a fallback rather than a crash mid-run — the loader is
   * what rejects nonsense, not this.
   */
  private applyEffect(effect: EffectSpec, raised?: TriggerSpec): void {
    const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
    const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);
    switch (effect.effect) {
      case 'email': {
        // `"mail": "<key>"` pulls the prose from mail.json; the inline form still works so a
        // hand-written rule is not forced through the catalog. `afterMs` stays in the rule
        // either way — the delay is pacing tied to the trigger, not writing.
        const key = str(effect['mail']);
        const mail = key
          ? fillMail(mailDef(key))
          : {
              from: str(effect['from'], '???'),
              subject: str(effect['subject']),
              body: str(effect['body']),
              delivery: (effect['delivery'] === 'silent' ? 'silent' : 'normal') as DeliveryMode,
              tag: str(effect['tag']) || undefined,
            };
        // `afterMs` queues the letter instead of delivering it. The delay is content, so
        // it is authored per-rule rather than baked into the engine: the onboarding beat
        // ("an empty inbox, then Larry") is a pacing decision, not a mechanism.
        const after = num(effect['afterMs']);
        if (after > 0) {
          this.state.pendingMail.push({
            ...mail, remainingMs: after,
            ...(key ? { mailKey: key, mailValues: {} as Record<string, string | number> } : {}),
          });
          this.notify();
        } else {
          this.email(
            mail.from, mail.subject, mail.body, mail.delivery, mail.tag,
            key ? { key, values: {} } : undefined,
          );
        }
        return;
      }
      case 'tx':
        this.tx(
          (str(effect['kind'], 'grant') as TxKind),
          num(effect['amount']),
          str(effect['label']),
          this.state.elapsedMs,
          'settled',
          (str(effect['account'], 'cash') as AccountName),
        );
        return;
      case 'setFlag':
        this.setFlag(str(effect['flag']));
        return;
      case 'modal': {
        // Raise a view-owned card by content id. The engine says *something is up*; the view
        // decides what an id looks like. One at a time on purpose: two stacked tutorial cards
        // is a bug no player can read past, and nothing in the design asks for it yet.
        const id = str(effect['id']);
        if (id === '') {
          console.warn('[jared-sim] rules: modal effect with no id');
          return;
        }
        // ⚠ The doorway that raised this rides along (T75), because a card authored once has to be
        // able to act on it — see `GameState.modal.door`. Only a DOOR trigger carries one; every
        // other trigger raises a card with no door and the view falls back to "no bar matches".
        // `TriggerSpec.door` is `string | string[]` because the RULE side is an any-of list; a
        // RAISED door is always the one leaf that swung (see `doorMatches`). The guard is for the
        // type, not for a case that occurs — a raised array would mean a caller invented one.
        const raisedDoor = raised?.trigger === 'doorOpened' ? raised.door : undefined;
        const door = typeof raisedDoor === 'string' ? raisedDoor : undefined;
        this.state.modal = { id, ...(door ? { door } : {}) };
        return;
      }
      case 'toast':
        // `tag` is optional routing for views; see GameEngine.toast(). Content can mark a
        // message as belonging to a screen that will say it diegetically instead.
        const tag = str(effect['tag']);
        this.toast(str(effect['message']), tag === '' ? undefined : tag);
        return;
      case 'raise':
        this.rules.raise({ trigger: 'raise', name: str(effect['name']) });
        return;
      case 'unlock':
        this.unlock(str(effect['what']));
        return;
      default:
        // bill/schedule/priceShock are wired separately; anything else is a bug
        console.warn(`[jared-sim] rules: no handler for effect "${effect.effect}"`);
        return;
    }
  }

  /** set a progression flag; fires `flagSet` triggers. Idempotent. */
  private setFlag(flag: string): void {
    if (!flag || this.state.flags[flag]) return;
    this.state.flags[flag] = true;
    this.rules.raise({ trigger: 'flagSet', flag });
  }

  /**
   * Progression unlocks. `deskOpen` is the onboarding gate; the rest are placeholders
   * for the §4.4 ladder. Unlocks are idempotent and fire `flagSet` too, so rules can
   * react to an unlock without knowing the unlock vocabulary.
   */
  private unlock(what: string): void {
    switch (what) {
      case 'slots':
        // Content gifting a slot directly, bypassing the savings ladder. Earned slots
        // come from syncSlotLadder(); this exists so a rule can hand one out without
        // new plumbing.
        this.grantSlot();
        return;
      case 'desk':
        if (this.state.deskOpen) return;
        this.state.deskOpen = true;
        this.rules.raise({ trigger: 'flagSet', flag: 'deskOpen' });
        return;
      case 'warehouse':
        if (this.state.warehouseUnlocked) return;
        this.state.warehouseUnlocked = true;
        this.rules.raise({ trigger: 'flagSet', flag: 'warehouseUnlocked' });
        return;
      default:
        console.warn(`[jared-sim] rules: unknown unlock "${what}"`);
        return;
    }
  }

  private apply(cmd: Command): CommandResult {
    const s = this.state;
    switch (cmd.type) {
      case 'newGame': {
        this.state = freshState(cmd.slot);
        // T46: no day-1 crates. The run opens on an already-filthy warehouse — loose,
        // fully fouled guns across the dock plus debris — and shipments only trickle in
        // afterwards (see the delivery gate in tick()).
        seedStartingStock(this.state);
        this.state.lastDeliveryDay = isoDate(this.inGameNow());
        this.scheduler.sync(EVENTS, this.state);
        this.syncEventGates();
        this.seedInbox();
        // No pending bill row here (T63). A new run has no bills yet — the scheduler spawns the
        // first one on its interval, and that bill owns its own ledger row. Writing a pending
        // row at t=0 left a "Rent & utilities" entry on the finance screen for a bill that did
        // not exist and might never, depending on the back-rent gate.
        this.syncBillGate();
        // Rung 1 of the slot ladder is at −$2,000, which is exactly the balance a new
        // run starts on — so the first desk slot exists from the outset rather than
        // being something to unlock later.
        this.syncSlotLadder();
        // NOTE: persisted by dispatch() *after* rules fire, not here — see dispatch().
        return { ok: true };
      }
      case 'loadSlot': {
        const loaded = this.save.load(cmd.slot);
        if (!loaded) return { ok: false, message: 'No save in that slot' };
        // migrate older saves that predate margin/scheduler fields
        this.state = {
          ...loaded,
          version: loaded.version + 1,
          marginDebt: loaded.marginDebt ?? 0,
          marginCall: loaded.marginCall ?? false,
          lastLiquidation: loaded.lastLiquidation ?? null,
          marketRegime: loaded.marketRegime ?? null,
          // A modal is never restored: a card raised before the reload would come back with
          // no idea how the player got there, and `once` rules will not raise it again.
          modal: null,
          scheduled: loaded.scheduled ?? [],
          // A save from before the quantity was sticky has no map at all, so every slot reads
          // the default. Not a migration in any real sense — the field is new, the fallback is
          // the value the old code always seeded, and no player loses an order they placed.
          orderQty: loaded.orderQty ?? {},
          // T63 migration. A save from before the queue has `billAmount` and no `bills`, and
          // the lenient default (standing rule for old saves) is to KEEP the debt: seed one
          // bill from the scalar so the money the player still owes is still owed, rather than
          // silently forgiving it. Its due date is the schedule's next fire, so a bill that was
          // already armed comes due when it was always going to.
          bills: this.migrateBills(loaded),
          lastSettledDay: loaded.lastSettledDay ?? '',
          // Old saves default to '', i.e. owed nothing: they are paid at their NEXT week's
          // close. Defaulting to anything else would either skip a payment or invent one.
          lastDividendDay: loaded.lastDividendDay ?? '',
          packages: loaded.packages ?? [],
          // T46: guns predate `contentId`. Repair deterministically to the catalog entry
          // whose family matches the placeholder they were drawn with — NOT randomly, so
          // reloading the same old save twice gives the same guns. An unmigrated gun would
          // otherwise read as "the model failed to load" rather than "this save is old".
          guns: (loaded.guns ?? []).map((g: Gun & { contentId?: string }) => {
            const contentId = g.contentId
              ?? (GUN_CONTENT.find(c => c.family === g.model) ?? GUN_CONTENT[0]).id;
            // `name` is persisted, so renaming a gun in the catalog does nothing to a save
            // that already has one — the run keeps showing the old brand. Re-resolve any
            // name the catalog can no longer produce. Names that ARE still valid are kept:
            // they may be variant labels (see KNOWN_LABELS), and clobbering those would
            // erase the FG 42's repro/original split from every existing save.
            const entry = gunContentById(contentId);
            if (entry && !isKnownGunLabel(g.name)) return { ...g, contentId, name: entry.label };
            return { ...g, contentId };
          }),
          trash: loaded.trash ?? [],
          lastDeliveryDay: loaded.lastDeliveryDay ?? '',
          emails: loaded.emails ?? [],
          pendingMail: Array.isArray(loaded.pendingMail) ? loaded.pendingMail : [],
          openEmailId: typeof loaded.openEmailId === 'number' ? loaded.openEmailId : null,
          // A save from before this field says nothing about where the player was. The desk
          // is the right guess for a returning player — a save old enough to lack this has
          // been past the inbox for a while — and it is also the one screen that is always
          // reachable, where `finance` would need the gate to be open to mean anything.
          dosScreen:
            typeof loaded.dosScreen === 'string' ? loaded.dosScreen : 'desk',
          transactions: loaded.transactions ?? [],
          // defaults first (inside a spread — TS2783), saved options win
          debug: { ...{ pauseOnBlur: true }, ...(loaded.debug ?? {}) },
          flags: loaded.flags ?? {},
          triggers: loaded.triggers ?? [],
          // Pre-rule saves predate onboarding entirely. Treating them as already-open
          // is the safe default: an old save keeps playing normally instead of having
          // its clock frozen forever waiting for a claim it will never see.
          deskOpen: loaded.deskOpen ?? true,
          // Pre-slot saves have no slots. Repair to an empty desk rather than
          // freezing the clock — a save with positions clearly already has one.
          slots: Array.isArray(loaded.slots) ? loaded.slots : [],
          watchlist: Array.isArray(loaded.watchlist) ? loaded.watchlist : [],
        };
        this.scheduler.sync(EVENTS, this.state);
        this.syncEventGates();
        // A letter still in the queue arrives now rather than resuming its countdown —
        // see flushMail(). Without this a reload mid-intro loses Larry's letter, and
        // Uncle Cornelius's rule waits on it, so the run soft-locks with no way forward.
        this.flushMail();
        // Older saves predate the ledger, and a migrated bill arrives without its row (T63).
        for (const b of this.state.bills) {
          if (!this.state.transactions.some(t => t.billId === b.id && t.status === 'pending')) {
            this.tx('bill', -this.owed(b), b.label, b.dueMs, 'pending', 'cash', undefined, b.id);
          }
        }
        // Top up any rungs this save never saw — a slot bought with the old money price
        // is kept, and one the ladder would have granted is simply added.
        this.syncSlotLadder();
        return { ok: true };
      }
      case 'buy': {
        const asset = s.assets.find(a => a.symbol === cmd.symbol);
        if (!asset) return fail('Unknown asset');
        if (!this.isListed(cmd.symbol)) {
          return fail(`${cmd.symbol} isn't on your desk — list it in a slot first`);
        }
        if (cmd.qty <= 0) return fail('Quantity must be positive');
        const sess = this.session();
        if (sess === 'closed') return fail('Market is closed — trading resumes 9:30 AM on the next business day');
        // T60 — size the order DOWN to what the account can carry rather than refusing it. A
        // stale QTY readout is the normal case, not an edge one: the player sets 10, watches the
        // tape, and comes back to a desk that can only carry 3. Refusing there teaches nothing
        // and makes the terminal feel broken; filling what it can is what a broker desk does.
        // Capped here and not in the view because both desks dispatch this one command.
        const cap = this.buyCap(cmd.symbol);
        let qty = cmd.qty;
        let clamped = false;
        let onboard = false;
        if (qty > cap) {
          if (cap <= 0) {
            // Two different reasons land here, and only one of them is about margin. Naming the
            // leverage cap to a player who cannot borrow and simply cannot afford a share sends
            // them looking for a feature that has nothing to do with the refusal.
            return fail(
              this.margin.unlocked
                ? `Exceeds margin limit (max debt ${MARGIN_LEVERAGE}× your equity of $${this.equity().toFixed(2)})`
                : `Can't afford ${cmd.symbol} — $${s.accounts.cash.toFixed(2)} on the account`,
              'unaffordable',
            );
          }
          // ONBOARDING (2026-12-23). The desk opens with the QTY field dialled to 10, and the
          // first thing a new player does is press the buy key without touching it — so the
          // first order that is too big is sized to ONE share rather than to the cap. The cap
          // is the largest order the account carries; one is the smallest order that teaches
          // anything, and the card that goes with it says the field was adjusted. Filling the
          // cap here would hand a newcomer a position they never asked for and never sized.
          //
          // `deskTrades` is incremented synchronously in dispatch() off a book diff, so at the
          // moment of the first buy it is still 0 and every buy after it is not. This fires ONCE
          // per run: after the first trade the plain cap takes over, which is what the card
          // promises ("in the future ... automatically capped for you").
          //
          // Deliberately NOT a cap of `min(cap, 1)` for everyone. An order that FITS is not an
          // onboarding problem, and quietly filling 1 of 10 affordable shares would be the desk
          // lying about what it did.
          if (s.deskTrades === 0) {
            qty = 1;
            onboard = true;
          } else {
            qty = cap;
          }
          clamped = true;
        }
        const cost = asset.price * qty;
        if (sess === 'after-hours') {
          // The ladder gate sits IN FRONT of the cap, not instead of it: "may you trade out
          // of hours at all" and "how much" are different questions, and folding them into
          // one check would leave AFTER_HOURS_MAX_NOTIONAL dead for everyone who passed the
          // gate. Lock first, then size the order (T26).
          const gate = this.afterHours;
          if (!gate.unlocked) {
            return fail(
              `Broker declines — after-hours trading unlocks at ${this.unlockCopy(gate.threshold)}`,
            );
          }
          if (cost > AFTER_HOURS_MAX_NOTIONAL) {
            return fail(`After-hours orders are capped at $${AFTER_HOURS_MAX_NOTIONAL.toLocaleString()}`);
          }
        }
        // stocks/crypto are purchased ONLY from the brokerage account — cash first,
        // borrowed shortfall allowed up to the margin leverage cap
        const cashShort = Math.max(0, cost - s.accounts.cash);
        if (cashShort > 0) {
          // The gate sits IN FRONT of the borrowing, not instead of the leverage cap: "may you
          // borrow at all" and "how much" are different questions, and folding them together
          // would leave MARGIN_LEVERAGE meaningless below the threshold. Same ordering as the
          // after-hours block above (T26).
          const gate = this.margin;
          if (!gate.unlocked) {
            return fail(
              `Broker declines — margin trading unlocks at ${this.unlockCopy(gate.threshold)}`,
            );
          }
          // buying swaps cash for market value — equity is unchanged by the trade,
          // so the pre-trade equity is the right basis for the leverage cap. The clamp above
          // makes this unreachable for an order that came through `dispatch`; it stays as the
          // invariant for anything that mutates equity between the two.
          if (s.marginDebt + cashShort > MARGIN_LEVERAGE * this.equity()) {
            return fail(
              `Exceeds margin limit (max debt ${MARGIN_LEVERAGE}× your equity of $${this.equity().toFixed(2)})`,
              'unaffordable',
            );
          }
          s.marginDebt += cashShort;
          s.accounts.cash -= cost - cashShort;
        } else {
          s.accounts.cash -= cost;
        }
        const pos = s.positions.find(p => p.symbol === cmd.symbol);
        if (pos) {
          // buying against a short closes it (realizes P&L); buying more lengthens it
          if (pos.qty < 0) {
            const closing = Math.min(qty, -pos.qty);
            // Covering a short below entry is a winning close, so it feeds the multiplier
            // exactly like selling a long above its cost.
            const coverGain = (pos.avgCost - asset.price) * closing;
            s.realizedPnl += coverGain;
            // The basis is what those shares cost, so the bar sees the return PERCENTAGE —
            // covering a short for 25% under entry fills a quarter of the bar either way.
            this.settleMultiplier(s, coverGain, pos.avgCost * closing);
            const remaining = qty - closing;
            if (remaining === 0) {
              s.positions = s.positions.filter(p => p !== pos);
            } else {
              pos.qty = remaining;
              pos.avgCost = asset.price;
            }
          } else {
            pos.avgCost = (pos.avgCost * pos.qty + cost) / (pos.qty + qty);
            pos.qty += qty;
          }
        } else {
          s.positions.push({ symbol: cmd.symbol, qty, avgCost: asset.price });
        }
        // `onboard` rides along so the view can tell "we sized your first order down as a
        // lesson" from "we sized your order down because the account is thin". They are the
        // same shape of event and different things to say about it: the first one adjusts the
        // QTY field to match, the second leaves the gap standing on purpose.
        return clamped ? { ok: true, filled: qty, onboard } : { ok: true };
      }
      case 'sell': {
        const asset = s.assets.find(a => a.symbol === cmd.symbol);
        const pos = s.positions.find(p => p.symbol === cmd.symbol);
        if (!asset) return fail('Unknown asset');
        if (cmd.qty <= 0) return fail('Invalid quantity');
        const sess = this.session();
        if (sess === 'closed') return fail('Market is closed — trading resumes 9:30 AM on the next business day');
        // after-hours cap limits NEW risk (buys) only — selling to reduce risk is always allowed,
        // otherwise the panic button is disabled exactly when panic strikes
        const held = pos?.qty ?? 0;
        // T60 — a sell is capped at the position it closes. Overshooting a long used to open a
        // SHORT for the remainder, so a stale QTY of 10 against 3 shares sold 3 and quietly
        // flipped the player into a bet on the price falling — a different instrument, entered
        // by a key press meant to take profit. Overshooting now fills what is held.
        //
        // Flat is NOT clamped: with no position there is nothing to close, and selling flat is
        // how a short is opened (DESIGN.md §4.1.1, ladder-gated below). So the accidental short
        // is gone while the designed one still exists.
        let qty = cmd.qty;
        let clamped = false;
        if (held > 0 && qty > held) {
          qty = held;
          clamped = true;
        }
        // selling more than held opens (or extends) a SHORT position at the current price.
        // Brokers reject shorts that would breach the maintenance threshold on open.
        if (qty > held) {
          // Short selling is gated on the personal-account ladder (T23): the broker won't
          // let a player trade in debt. Closing a short never reaches this branch.
          const gate = this.shortSell;
          if (!gate.unlocked) {
            return fail(
              `Broker declines — short selling unlocks at ${this.unlockCopy(gate.threshold)}`,
            );
          }
          const newQty = held - qty;
          let gross = Math.abs(newQty) * asset.price; // the new/extended short itself
          for (const p of s.positions) {
            if (p.symbol === cmd.symbol) continue;
            gross += Math.abs(p.qty) * (this.state.assets.find(a => a.symbol === p.symbol)?.price ?? 0);
          }
          const eq = this.equity();
          if (eq < MARGIN_MAINT_RATIO * gross) {
            return fail('Broker rejects the short — your equity is below the margin threshold for this position');
          }
        }
        const proceeds = asset.price * qty;
        // What the multiplier paid on this close, for the confirmation to quote. Zero for an
        // opening short (no close to pay on) and for a losing one (the reset pays nothing).
        let bonus = 0;
        let rate = 1;
        if (pos) {
          if (qty <= held) {
            const gain = (asset.price - pos.avgCost) * qty;
            s.realizedPnl += gain;
            const settle = this.settleMultiplier(s, gain, pos.avgCost * qty);
            bonus = settle.bonus;
            if (bonus > 0) rate = settle.rate;
            pos.qty -= qty;
            if (pos.qty === 0) s.positions = s.positions.filter(p => p !== pos);
          } else {
            // close the long leg (realizes P&L), open a short for the remainder
            const legGain = (asset.price - pos.avgCost) * held;
            s.realizedPnl += legGain;
            const settle = this.settleMultiplier(s, legGain, pos.avgCost * held);
            bonus = settle.bonus;
            if (bonus > 0) rate = settle.rate;
            pos.qty = -(qty - held);
            pos.avgCost = asset.price;
          }
        } else {
          s.positions.push({ symbol: cmd.symbol, qty: -cmd.qty, avgCost: asset.price });
        }
        // sale proceeds stay in the brokerage bucket; outstanding margin debt is
        // auto-repaid first (standard broker behavior, same bucket so no purity issue)
        const repay = Math.min(s.marginDebt, proceeds);
        s.marginDebt -= repay;
        // ⚠ T75: the GARNISHMENT takes its share of the NET, after the margin repayment. Garnishing
        // the gross would mean the ATF is paid out of money that was never the player's — it is
        // already committed to the broker — and a garnishment that could push margin debt back up
        // is a second mechanic nobody asked for. If the net is negative (an over-repaid short) it
        // passes through untouched, which `credit()` handles.
        this.credit('earnings', proceeds - repay, `${cmd.symbol} sale`);
        this.updateMargin();
        const r: CommandResult = { ok: true };
        if (clamped) r.filled = qty;
        if (bonus > 0) { r.bonus = bonus; r.bonusRate = rate; }
        return r;
      }
      // `transfer` is gone with the second account. It was the only way to move money between
      // BUSINESS and BROKERAGE, and it was free and instant, so it never constrained anything
      // -- it was a speed bump, not a mechanic. Savings stays reachable through `cashOut`
      // alone: that one writer syncs the slot ladder and fires the back-rent beat, and a
      // transfer into savings would bank money without paying for the rung it earned.
      // `transfer` is gone with the second account. It was the only way to move money between
      // BUSINESS and BROKERAGE, and it was free and instant, so it never constrained anything
      // — it was a speed bump, not a mechanic. Savings stays reachable through `cashOut` alone:
      // that one writer syncs the slot ladder and fires the back-rent beat, and a transfer into
      // savings would bank money without paying for the rung it earned.
      case 'cashOut': {
        if (cmd.amount <= 0) return fail('Amount must be positive');
        if (cmd.amount > s.accounts.cash) return fail('Insufficient funds');
        // BANKING THE BACK RENT IS A SPEND, NOT A MOVE.
        //
        // `transfer` is excluded from the P&L on purpose: moving money between accounts Jared
        // already owns earns and spends nothing, and `cashOut` writes only its outgoing leg, so
        // a transfer row cannot reconcile. That reasoning holds for a savings deposit.
        //
        // It does NOT hold while savings is negative. This is then not a move between accounts
        // — it is paying down a debt, and the money does not come back. Written as `transfer`
        // the payment left the account and the ledger column never recorded it, so the one
        // transaction a new player is working toward wrote no row anywhere they could read.
        // (The row text no longer names a source account either — there is only one.)
        // Captured BEFORE the debit, because after it `savings` may already be at or above zero.
        const wasInDebt = s.accounts.savings < 0;
        s.accounts.cash -= cmd.amount;
        this.tx(
          wasInDebt ? 'bill' : 'transfer',
          -cmd.amount,
          wasInDebt ? 'Back rent paid' : 'Cash out → savings',
        );
        this.toast(
          wasInDebt
            ? `Banked $${cmd.amount.toFixed(2)} toward the back rent`
            : `Cashed out $${cmd.amount.toFixed(2)} to savings account`,
        );
        this.creditSavings(cmd.amount);
        return { ok: true };
      }
      case 'pickupGun': {
        // T03: pickup = pick up to CARRY, not instant sale. Payment happens at the
        // SETTLEMENT_HOUR auction (fixes the pickup-vs-stage payout contradiction).
        const gun = s.guns.find(g => g.id === cmd.id);
        if (!gun || gun.pickedUp || gun.staged) return fail('Gun not available');
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        // No time gate: warehouse work is always allowed. The business calendar
        // governs deliveries (in) and settlement (out) only — see tick().
        if (s.guns.some(g => g.carried)) return fail('Already carrying a gun');
        if (s.packages.some(p => p.carried)) return fail('Hands full — carrying a package');
        gun.carried = true;
        this.toast(`Picked up ${gun.name} — clean it, photograph it, stage it`);
        return { ok: true };
      }
      case 'cleanGun': {
        const gun = s.guns.find(g => g.id === cmd.id);
        if (!gun || !gun.carried) return fail('Carry the gun to the bench first');
        const floor = this.cleanFloor;
        // ⚠ THE REGION IS OPTIONAL AND MEANS "ALL OF IT" (T77). The bench knows which third of the
        // gun is under the rag and says so; every other caller does not, and rust that grows evenly
        // is not something a non-bench caller gets to invent a part for. Uniform cleaning is the
        // pre-T77 behaviour, kept rather than re-expressed, so a caller that passes nothing gets
        // exactly what it got before.
        if (cmd.region !== undefined) {
          const f = foulOf(gun);
          if (f[cmd.region] <= floor) {
            return fail(`These supplies can’t get it cleaner — LEVEL ${this.cleanTier} is the limit`);
          }
          setFoulRegion(gun, cmd.region, Math.max(floor, f[cmd.region] - CLEAN_STEP));
          return { ok: true };
        }
        if (gun.rust <= floor) {
          return fail(`These supplies can’t get it cleaner — LEVEL ${this.cleanTier} is the limit`);
        }
        cleanAllRegions(gun, CLEAN_STEP, floor);
        return { ok: true };
      }
      case 'photographGun': {
        const gun = s.guns.find(g => g.id === cmd.id);
        if (!gun || !gun.carried) return fail('Carry the gun to the photo station');
        const tier = this.photoTier;
        // The instant camera has three sheets and a digital camera does not (T69 Q7). The budget is
        // what makes the value estimate on the review screen a DECISION rather than a loop:
        // `gunValue` is deterministic in `photo`, so unlimited retakes plus an exact number
        // was "re-shoot until it stops moving" with nothing to weigh.
        if (PHOTO_SHEETS_ENABLED && tier < 2) {
          const left = gun.shotsLeft ?? PHOTO_SHOTS_TIER1;
          if (left <= 0) {
            return fail('No film left — a digital camera unlocks at LEVEL ' + this.gearLevelOf('photo2'));
          }
          gun.shotsLeft = left - 1;
        }
        // BEST shot wins, not the last one (T69 Q10, assumption — flagged for review). Taking
        // the last would mean shot 3 could leave the gun worse off than shot 1, so a player
        // who spent a scarce resource would come out behind for spending it. It also keeps the
        // estimate honest: with "best of N" the number on screen is the number that sticks.
        // ⚠ THE TIER CAPS WHAT THIS GUN CAN BANK, not what the player achieved (PHOTO_TIER_CEIL).
        // The cap is applied HERE rather than in gunValue because `gun.photo` is the banked number
        // the review card showed and the top bar reads; capping at sale time would leave the card
        // and the bar disagreeing about the same photograph.
        const q = photoFactorOf(Math.min(1, Math.max(0.15, cmd.quality)), this.photoTier);
        gun.photo = gun.photo === null ? q : Math.max(gun.photo, q);
        this.toast(
          `${gun.name} photographed — quality ${(gun.photo * 100).toFixed(0)}%` +
            // Gated on the budget actually being in force. `gun.shotsLeft` is a SAVED field, so
            // while `PHOTO_SHEETS_ENABLED` is false a save from before the suspension still carries
            // a count that was never decremented since — and the toast was reporting sheets against
            // a camera with unlimited film. Same lie the review card used to print.
            (PHOTO_SHEETS_ENABLED && gun.shotsLeft !== undefined
              ? ` · ${gun.shotsLeft} sheet${gun.shotsLeft === 1 ? '' : 's'} left` : ''),
        );
        return { ok: true };
      }
      case 'stageGun': {
        const gun = s.guns.find(g => g.id === cmd.id);
        if (!gun || !gun.carried) return fail('Carry the gun to the outgoing zone');
        // T68 req. 2/3: the gaylord has a capacity, and it is the rungs you have reached that
        // buy more of them. Ten guns on the first palette.
        const cap = this.paletteCapacity(s);
        const n = s.guns.filter(g => g.staged).length;
        if (n >= cap) {
          return fail(
            `The gaylord holds ${cap} — clear it at the ${hourLabel(SETTLEMENT_HOUR)} settlement`,
          );
        }
        gun.carried = false;
        gun.staged = true;
        // INTO THE BOX, not onto the floor under it. The slot comes from the same layout the
        // renderer draws the furniture from, so a gun cannot land beside an empty patch of floor
        // (or inside a gaylord that is not there).
        //
        // The two classes are counted SEPARATELY: long guns take the perimeter ring, pistols take
        // the middle stack. Counting them together would let a pistol take a rifle's ring slot and
        // would shuffle the pistols every time a rifle went in after them.
        const pistol = gunContentById(gun.contentId)?.family === 'pistol';
        // Counted among the guns staged BEFORE this one, and relative to the box this one is going
        // into. ⚠ The first version filtered `!g.staged` out of a list it had just filtered TO
        // `g.staged`, so the long-gun index was permanently 0 and every rifle took slot 0.
        const box = Math.floor(n / PALETTE_CAPACITY);
        const before = s.guns.filter(g => g.staged && g.id !== gun.id);
        const inBox = before.filter((g, i) => Math.floor(i / PALETTE_CAPACITY) === box);
        const longIndex = inBox.filter(g => gunContentById(g.contentId)?.family !== 'pistol').length;
        const stackIndex = inBox.filter(g => gunContentById(g.contentId)?.family === 'pistol').length;
        const slot = stageSlot(longIndex, stackIndex, pistol, box);
        gun.x = slot.x;
        gun.y = slot.y;
        gun.z = slot.z;
        // T68 req. 1/2 (settled): staging feeds the SAME productivity bar a winning close fills.
        // One bar, two paths — the bar measures PRODUCTIVITY, and loading a pallet is work.
        // Filling it here is what makes the warehouse a second engine for the same reward.
        this.advanceMultBar(s, STAGE_MULT_FILL);
        // The hour is READ, not typed. It used to be a hardcoded `18:00`, which went stale the
        // day the settlement moved and would have told the player a wrong time in their own
        // words — and 24-hour on top of that, in a game that says 8:00 PM everywhere else.
        this.toast(`Staged ${gun.name} for auction — settles at ${hourLabel(SETTLEMENT_HOUR)}`);
        return { ok: true };
      }
      // T68 req. 2: `unstageGun` is GONE, and so is the prompt that offered it. A gun loaded
      // into the gaylord stays loaded until the settlement ships it. The player is not warned —
      // the warning was the thing that made staging feel like a trap; the fix is that the game
      // simply stops offering a key that no longer exists (never advertise a dead key).
      case 'pickupPackage': {
        const pkg = s.packages.find(p => p.id === cmd.id);
        if (!pkg || pkg.opened) return fail('Package not available');
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        if (s.guns.some(g => g.carried)) return fail('Hands full — carrying a gun');
        if (s.packages.some(p => p.carried)) return fail('Already carrying a package');
        pkg.carried = true;
        // T75: MOVING A BOX IS THE REVEAL. Not opening one, not looking at the pedestal — the brief
        // is explicit that uncovering the book is what moving a stock box does, and it is the
        // better trigger for a second reason: `pickupPackage` is a command the player already has,
        // so the discovery needs no new key and no new prompt to learn.
        //
        // ⚠ Any box in the stack uncovers it, not only the ones at LOGBOOK_POS. Restricting the
        // trigger to "a box near the pedestal" would mean a player who found the book by other
        // means got no card, and would put a distance check in the one place that has no business
        // knowing where the book is.
        const book = (s.logbook ??= makeLogBook());
        // ⚠ No `lastAssessed` baseline here any more (T75). It existed because the assessment was
        // derived from a monthKey comparison in `tick()`, and without a baseline the FIRST TICK
        // charged for the month still in progress. The audit is a scheduled event now, so the
        // calendar is what stops a partial month being priced, and a baseline written here would
        // actively HURT: it would make the next scheduled fire in that same month look already-done
        // and skip the audit entirely for a player who found the book mid-month.
        // ⚠ READ THE OLD VALUE BEFORE WRITING IT. This used to test `book.found` two lines BELOW
        // the assignment that had just set it true, so the guard could never be false: the log
        // book's INTRO card came up on every single crate the player picked up, for the rest of
        // the run. "Picking up a crate triggered the log book" — reported 2026-12-30. The reveal
        // is a DISCOVERY, and a discovery has one moment.
        const alreadyFound = book.found === true;
        if (!book.found) {
          book.found = true;
          book.foundAtMs = s.elapsedMs;
        }
        this.toast(
          pkg.holsters
            ? `Picked up a box of holster stock — and something is sitting behind where it was.`
            : `Picked up the crate (${pkg.count} guns inside) — open it anywhere to unpack`,
        );
        // The briefing gains its log-book step the moment the book is found, raised through the
        // same channel every other card uses. Guarded on `phase` because a modal in the trading
        // terminal would cover a screen that has no warehouse behind it.
        if (!alreadyFound && s.phase === 'warehouse' && !s.modal) {
          this.state.modal = { id: 'warehouse-logbook' };
          this.bus?.emit({ type: 'logbookFound' });
        }
        return { ok: true };
      }
      case 'dropPackage': {
        const pkg = s.packages.find(p => p.carried);
        if (!pkg) return fail('Not carrying a package');
        pkg.carried = false;
        // ?? guards: a caller omitting x/z would otherwise write undefined and
        // crash the renderer's Rapier setTranslation
        pkg.x = cmd.x ?? pkg.x;
        pkg.z = cmd.z ?? pkg.z;
        return { ok: true };
      }
      case 'dropGun': {
        // put-down half of the E pick-up/put-down toggle (UX decision, DESIGN §4.2)
        const gun = s.guns.find(g => g.carried);
        if (!gun) return fail('Not carrying a gun');
        gun.carried = false;
        gun.x = cmd.x ?? gun.x;
        gun.z = cmd.z ?? gun.z;
        return { ok: true };
      }
      case 'openPackage': {
        const pkg = s.packages.find(p => p.id === cmd.id);
        if (!pkg) return fail('No crate here');
        if (pkg.opened) return fail('That crate is already open');
        // open in place (F near a crate) or carry-and-open (F while carrying);
        // cmd.x/z only apply to the carried case — in-place uses the crate's spot
        const ox = pkg.carried ? cmd.x : pkg.x;
        const oz = pkg.carried ? cmd.z : pkg.z;
        pkg.carried = false;
        pkg.opened = true;
        const idx = pkg.id.replace('pkg-', '');
        let n = 0;
        for (let i = 0; i < pkg.count; i++) {
          const g = s.guns.find(gun => gun.id === `pkg${idx}-gun${i}`);
          if (g && g.packed) {
            g.packed = false;
            // row behind the opening spot — staggered in x, clear of the trash pile
            g.x = ox + (i - (pkg.count - 1) / 2) * 0.8;
            g.z = oz + 0.9;
            n++;
          }
        }
        s.trash.push({
          id: `trash-${s.trash.length}-${Math.floor(Math.random() * 1e6)}`,
          x: ox,
          z: oz,
        });
        this.toast(`Unpacked ${n} guns — packaging waste left on the floor`);
        return { ok: true };
      }
      case 'collectTrash': {
        const item = s.trash.find(t => t.id === cmd.id);
        if (!item) return fail('Nothing to clean up');
        s.trash = s.trash.filter(t => t.id !== cmd.id);
        // T70 item 3b: cleaning up is PRODUCTIVITY, on the same shared bar staging and a winning
        // close feed. It goes through `advanceMultBar` rather than touching `m.bar` so the cap, the
        // re-arm and the level-up toast are the one copy of that rule (two routes to one flag is a
        // bug waiting to disagree with itself).
        this.advanceMultBar(s, MULT_TRASH_FILL);
        return { ok: true };
      }
      case 'consumeRat': {
        const rat = (s.rats ?? []).find(r => r.id === cmd.id);
        if (!rat) return fail('No rat there');
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        s.rats = (s.rats ?? []).filter(r => r.id !== cmd.id);
        // T68 req. 5 (settled): the FIRST item in the game the player spends delirium ON PURPOSE to
        // buy cleanliness. The holster goes the other way — it spends delirium for relief — so the
        // two consumables are MIRROR IMAGES and the direction has to be legible in the words or
        // one of them reads as a bug. This one says it costs you.
        //
        // The filth drop is not a second effect to write: removing the rat is enough, because
        // `filthDensity` counts rats. What it does NOT remove is the droppings already laid — those
        // are trash now and need [E], which is the point of the trade being two-step.
        const d = (s.delirium ??= { level: 0, tier: 0, sinceSleepMs: 0 });
        const before = d.level;
        this.applySpend(d, RAT_DELIRIUM_STEPS);
        // `corrupt` is NOT touched: it is a curve on the level and only the ramp draws it.
        this.toast(
          d.level > before
            ? `Gone. One less mess on the floor — and something worse in your head.`
            : `Gone. One less mess on the floor. Your head was already past this.`,
        );
        return { ok: true };
      }
      case 'collectHolster': {
        const holster = s.holsters.find(h => h.id === cmd.id);
        if (!holster || holster.collected) return fail('Holster not available');
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        holster.collected = true;
        // Deliberately no payout. The toast says so out loud rather than letting the
        // player pick one up and wonder whether the game ignored them — a pickup that
        // silently does nothing reads as a broken game, not an unfinished one.
        // T67: THE PAYOFF. The toast that used to promise this said "their payoff needs the
        // delirium system", which was true and is now past tense — the system is here, so the
        // holster is the thing that spends it.
        // ⚠ 0.6 OF A STEP, NOT HALF A BAR (2026-12-29). It used to be `- 0.5` — half the whole
        // 0..1 bar, two of the four steps — and the toast said "Down half a bar", so the number and
        // the words agreed with each other and both were wrong about the intended size. Priced in
        // steps now, through `stepFrac`, so the unit cannot drift back.
        const d = (s.delirium ??= { level: 0, tier: 0, sinceSleepMs: 0 });
        const before = d.level;
        this.applySpend(d, -HOLSTER_DELIRIUM_STEPS);
        // No effect surgery. The corruption follows on the next tick from the level, not from here.
        // ⚠ The toast quotes NO NUMBER. It said "Down half a bar", which was true of `- 0.5` and
        // would have been false of 0.6 of a step; a fraction of a step is not a thing a player can
        // see on the bar, so naming it would trade one wrong number for an unreadable one. The bar
        // and the tier readout are the quantity; the words just say it worked.
        this.toast(
          d.level < before
            ? `The room holds still for a minute.`
            : `Nothing to come down from — the bar was already flat.`,
        );
        return { ok: true };
      }

      // ------------------------------------------------------------------
      // THE LOG BOOK (T75)
      // ------------------------------------------------------------------
      case 'logGun': {
        const gun = s.guns.find(g => g.id === cmd.id);
        if (!gun || gun.packed) return fail('Gun not available');
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        const book = s.logbook ??= makeLogBook();
        if (!book.found) return fail('There is no book here');
        if (gun.logged) return fail('Already logged in');

        // ⚠ THE ENGINE DECIDES, NOT THE PAGE. The option list the player is looking at was drawn a
        // frame ago and, under delirium, has re-rolled since. Validating `cmd.entry` against the
        // list as it stands NOW is what makes "jittering between correct and incorrect" a mechanic
        // rather than an animation: committing at the wrong moment logs the wrong line.
        const opts = this.logOptions(gun);
        const pick = opts[cmd.entry];
        if (!pick) return fail('No such line in the book');
        if (!pick.correct) {
          // An incorrect line is still a LINE — the gun is checked in, just against the wrong
          // entry. That is the failure the ATF prices as INCORRECT rather than MISSING, and the
          // distinction is why `logged` and `loggedOut` are two fields (T75 §2).
          gun.logged = true;
          this.toast(`Logged in — against a line that does not match the gun.`);
          return { ok: true };
        }
        gun.logged = true;
        this.toast(`Logged in. ${gun.name} is in the book.`);
        return { ok: true };
      }

      case 'unlogGun': {
        const gun = s.guns.find(g => g.id === cmd.id);
        if (!gun || gun.packed) return fail('Gun not available');
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        if (!gun.logged) return fail('Not logged in');
        // ⚠ Checking out NEVER jitters, at any tier. The decoys are a property of READING the page
        // — which line does this gun belong to — and leaving is not a reading. Making the exit
        // jitter too would mean a player could be unable to clear a gun at all, which is a trap
        // rather than a difficulty.
        gun.logged = false;
        gun.loggedOut = true;
        this.toast(`${gun.name} signed out of the book.`);
        return { ok: true };
      }

      /**
       * Looking at the book on its pedestal (2026-12-28). See the command's doc in `types.ts` for
       * why this exists and which part of the T75 ruling it reverses.
       */
      case 'inspectLogbook': {
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        // ⚠ The engine checks the distance itself, on the front-door split: the renderer offers the
        // prompt because it owns the camera, and this refuses because the engine owns the
        // consequence. Without it a dispatch from anywhere in the building would hand out the
        // discovery — and the discovery arms the ATF schedule, so it is not a free thing to give.
        if (s.playerX === undefined || s.playerZ === undefined) {
          return fail('Not at the log book');
        }
        const dx = s.playerX - LOGBOOK_POS[0];
        const dz = s.playerZ - LOGBOOK_POS[1];
        if (Math.hypot(dx, dz) >= LOGBOOK_RANGE) return fail('Not at the log book');

        const book = (s.logbook ??= makeLogBook());
        if (book.found) {
          // Already uncovered. Nothing to discover twice — but this is NOT a refusal, because the
          // player is standing at the book and pressing a key at it. It re-reads the page, which is
          // a thing a player does at a book they have already found.
          return { ok: true, message: 'The book is open. It is keeping its own count.' };
        }
        book.found = true;
        book.foundAtMs = s.elapsedMs;
        // ⚠ The same guard `pickupPackage` uses, for the same reason: a modal raised over the
        // trading terminal would cover a screen with no warehouse behind it.
        if (s.phase === 'warehouse' && !s.modal) {
          this.state.modal = { id: 'warehouse-logbook' };
        }
        this.bus?.emit({ type: 'logbookFound' });
        this.toast('There is a log book on the pedestal. It is not yours, and it is counting.');
        return { ok: true };
      }

      case 'returnToTrading': {
        // NO broker-goal gate. It used to refuse until `brokerEarned >= BROKER_GOAL`, which
        // made the desk a locked door early on and taught the player that the way out of the
        // warehouse is something you unlock rather than something you find. The design is
        // headed at players working the systems out for themselves, so the desk is a desk:
        // it is there when you walk up to it. `brokerEarned` stays as a running total; it no
        // longer gates anything here.
        s.phase = 'trading';
        return { ok: true };
      }
      case 'sleepAtCot': {
        // T07 stub — sleep mechanics are still TBD (DESIGN §4.8); this remains a feel probe:
        // skip to 07:30 on the next business day. What T67 added is that SLEEP IS THE RESET —
        // the night after the close is the pressure and the morning is the release, so waking up
        // clears the ramp outright rather than shaving it.
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        const target = this.inGameNow();
        const wake = wakeMinutes();
        do {
          target.setDate(target.getDate() + 1);
          target.setHours(Math.floor(wake / 60), wake % 60, 0, 0);
        } while (!isBusinessDay(target));
        s.elapsedMs = (target.getTime() - BASE_GAME_EPOCH_MS) / INGAME_SPEED;
        // SLEEP RESETS DELIRIUM (T67). Zeroed rather than eased: you slept, so the pressure is
        // gone, and a partially-relieved player who sleeps again gets no credit for it.
        const d = (s.delirium ??= { level: 0, tier: 0, sinceSleepMs: 0 });
        const wasLevel = d.level;
        d.level = 0;
        d.tier = this.tierOf(0);
        d.sinceSleepMs = 0;
        d.corrupt = 0;
        // ⚠ The exposure filter zeroes with the rest, and it has to: it is the term that CARRIES the
        // filth into the level, so leaving it standing would put a player who slept in a filthy
        // warehouse straight back up to `DELIRIUM_FILTH_WEIGHT * filthExp` on the next tick — a sleep
        // that visibly does nothing. The room is still filthy; the point of the cot is that you are
        // not carrying it. Same ruling as the level above: zeroed rather than eased.
        d.filthExp = 0;
        // ⚠ And the consumable band, for the same reason: it feeds `level`, so leaving it standing
        // would put a player who slept straight back up to wherever their rat kills had parked it,
        // and the cot would read as doing nothing.
        d.spend = 0;
        // The hour is quoted from the same definition the cot's prompt advertises, so the
        // morning the player is told about is the morning they were promised.
        this.toast(
          wasLevel > 0
            ? `Slept on the cot — up at ${wakeLabel()}. Clean slate, for now.`
            : `Slept on the cot — up at ${wakeLabel()}. No dreams, just the ceiling.`,
        );
        return { ok: true };
      }
      case 'exitOutside': {
        // "Outside Place" win route (DESIGN §4.6): walking out the front door
        // rolls credits — quitting the rat race counts as winning.
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');

        // ⚠ THIS GATE IS NEW (T74) and it reverses the "No gate" this case used to advertise.
        // The renderer stopped offering the exit at range and off-angle, but a prompt is
        // presentation: a stale build, a probe, or a future caller that dispatches the command
        // directly would still end the run from across the room, and this is the one command whose
        // refusal the player cannot undo. So the CONSEQUENCE is checked here, not only offered
        // there — the same distance the prompt uses, read from the one exported constant.
        //
        // ⚠ PROXIMITY ONLY. The look condition cannot be checked here: the engine holds no camera,
        // and `yaw` lives in the renderer. That is the split — the renderer decides what to OFFER,
        // the engine decides what to HONOUR, and only the half either of them can actually see is
        // enforced in that half.
        //
        // ⚠ An unset position REFUSES rather than passing. `debugDropGun` above already made this
        // call for the same reason; here the alternative is a command that ends the game whenever
        // nobody has said where the player is.
        if (s.playerX === undefined || s.playerZ === undefined) {
          return fail('Not at the front door');
        }
        const dx = s.playerX - FRONT_DOOR.x;
        const dz = s.playerZ - FRONT_DOOR.z;
        if (Math.hypot(dx, dz) >= FRONT_DOOR.range) {
          return fail('Not at the front door');
        }
        // ⚠ T76 — THIS NO LONGER ENDS THE RUN. It used to set `phase = 'credits'` here, which cut
        // straight from a doorway to a text screen. Now it raises the flag the walk-out cinematic
        // watches, and `enterCredits` is what actually changes phase — dispatched by the warehouse
        // component once the door has opened and the player is outside.
        //
        // The gates above are UNCHANGED and now matter more, not less: they are the only thing
        // between a mis-aimed F and an animation the player cannot interrupt.
        if (s.exiting) return fail('Already on your way out');
        s.exiting = true;
        return { ok: true };
      }
      case 'enterCredits': {
        // The far end of the walk-out. `won` is a FACT about the run and `exiting` is a MOMENT,
        // so they are set and cleared independently — see their doc comments in types.ts.
        if (!s.exiting) return fail('Not walking out');
        s.exiting = false;
        s.won = true;
        s.phase = 'credits';
        return { ok: true };
      }
      case 'backToGrind': {
        // ⚠ T76 — THE REVERSAL. Walking out used to be the one command whose consequence the
        // player could not undo, and the whole T74 proximity gate existed to protect it. It is
        // reversible now, so that gate is protecting a door rather than a decision — but it stays,
        // because a stray F should not put you in a cutscene either.
        //
        // `won` is deliberately left standing: going back to the desk is not an unwinning.
        if (s.phase !== 'credits') return fail('Not at the credits');
        s.phase = 'warehouse';
        s.entering = true;
        // Placed by the renderer on mount, which restores from these (the `posRestored` branch) —
        // the engine cannot move a camera it does not own.
        s.playerX = REENTRY_POS[0];
        s.playerZ = REENTRY_POS[1];
        return { ok: true };
      }
      case 'ackEntering': {
        // The warehouse has played the door-shutting-behind-you beat; retire the one-shot so a
        // later remount does not replay it.
        s.entering = false;
        return { ok: true };
      }
      case 'goToWarehouse': {
        // leaving the trading desk for the warehouse (T02) — no broker-goal gate;
        // the gate applies to the warehouse→trading direction (returnToTrading)
        if (!s.warehouseUnlocked) return fail('Warehouse not unlocked');
        s.phase = 'warehouse';
        // ⚠ THE FIRST WALK-IN IS WHAT MAKES FILTH MEAN anything (2026-12-30, ruling). Unlocking the
        // warehouse is an accounting event that fires at the desk; this is the player standing in the
        // room. Delirium ignores filth until then — see `rampDelirium`.
        s.warehouseVisited = true;
        return { ok: true };
      }
      case 'toMenu': {
        if (s.slot > 0) this.save.save(s.slot, s);
        s.phase = 'menu';
        return { ok: true };
      }

      // ---- debug ----
      case 'setTimeScale': {
        s.timeScale = Math.min(100, Math.max(0, cmd.value));
        return { ok: true };
      }
      case 'payBill': {
        // T63 — pay a bill by id, in whole or in part.
        //
        // PARTIAL PAYMENTS ARE ALLOWED ONLY BEFORE THE BILL IS DUE. Past its date the bill has
        // already been through the sweep: autopay has taken the remainder, or it has been
        // missed and penalised. A half-paid bill sitting past its due date is a decision the
        // player failed to make, and letting them settle it at face value afterwards would
        // make missing cost nothing but attention.
        const s = this.state;
        const bill = s.bills.find(b => b.id === cmd.billId);
        if (!bill) return fail('No such bill');
        const owed = this.owed(bill);
        if (owed <= 0) return fail(`${bill.label} is already paid`);
        if (bill.dueMs <= s.elapsedMs) {
          return fail(
            `${bill.label} is past due — it has already been ${bill.autopay ? 'collected or missed' : 'missed'}.`,
          );
        }
        // No amount means the whole remainder. An amount is clamped to it rather than refused:
        // a stale figure in the amount box is the normal case, and paying $300 against a $250
        // bill should pay the bill, not bounce.
        const want = cmd.amount ?? owed;
        if (want <= 0) return fail('Quantity must be positive');
        const pay = Math.min(owed, Math.round(want * 100) / 100);
        const liquid = s.accounts.cash;
        if (liquid < pay) {
          return fail(`Not enough liquid cash — $${liquid.toFixed(2)} available`, 'unaffordable');
        }
        // There is one account to pay from, so there is no source to choose and no overflow to
        // spill into. The affordability check above IS the whole story: `liquid < pay` refuses,
        // otherwise the money is simply gone. (It used to be two buckets with a named-source
        // refusal between them — a bill staged against the default account was refused on an
        // account that was short while `liquid` said the player could plainly afford it.)
        s.accounts.cash -= pay;

        bill.paid = Math.round((bill.paid + pay) * 100) / 100;
        const row = s.transactions.find(t => t.billId === bill.id && t.status === 'pending');
        if (row) {
          // RECOMPUTE from the bill; never adjust the stored figure.
          //
          // `row.amount` is NEGATIVE — money out — so `row.amount - pay` moved it AWAY from
          // zero. Measured, not guessed: a $250 bill paid $100 then settled landed in the
          // ledger at **-$500**, double what it cost, and the intermediate pending row read
          // -$350 against an owed of $150.
          //
          // Outstanding while part-paid, what was actually PAID once it clears. `bill.paid`
          // equals `bill.amount` at settlement, so the common one-shot payment writes exactly
          // what it always did — this only changes the case that was wrong. The defer path
          // already used this idiom (`-this.owed(bill)`); the two now agree on sign.
          row.amount =
            Math.round((this.owed(bill) > 0 ? -this.owed(bill) : -bill.paid) * 100) / 100;
          row.atMs = bill.dueMs;
        }
        if (this.owed(bill) <= 0) {
          // Fully paid early. Retired, and it counts as a bill paid — which is what carries the
          // escalation onto the next spawn and clears the "first of the run" special case.
          s.bills = s.bills.filter(b => b !== bill);
          s.billsPaid++;
          const def = this.billDef(bill);
          s.billAmount = Math.round(s.billAmount * (def?.effect.escalation ?? 1) * 100) / 100;
          if (row) {
            row.status = 'settled';
            row.atMs = s.elapsedMs;
          }
          this.toast(`Paid ${bill.label} in full — $${pay.toFixed(2)}.`);
        } else {
          this.toast(`Paid $${pay.toFixed(2)} of ${bill.label} — $${this.owed(bill).toFixed(2)} left.`);
        }
        return { ok: true };
      }
      case 'deferBill': {
        // T63 — the player pushes a bill that has NOT yet been missed. Escalating fee per bill,
        // capped by `maxDeferrals`; the bill keeps its identity and its place in the queue with
        // a later due date, which is what lets a backlog build.
        const s = this.state;
        if (s.phase === 'menu' || s.phase === 'gameover') {
          return fail('No game in progress.');
        }
        if (this.billOnHold) {
          return fail('No rent is due yet — clear the back rent first.');
        }
        // No id means "the bill I am looking at": the nearest one still ahead of its date. The
        // D key and the mail's defer link-action both arrive without one.
        const bill = cmd.billId ? s.bills.find(b => b.id === cmd.billId) : this.nearestBill();
        if (!bill) return fail('No bill is due to defer');
        if (bill.dueMs <= s.elapsedMs) {
          return fail(`${bill.label} is already past due — defer it before the date, not after.`);
        }
        if (!this.canDefer(bill)) {
          const cap = this.billDef(bill)?.maxDeferrals;
          return fail(
            `${bill.label} has been deferred ${bill.deferrals}× — the landlord will not push it ` +
              `again${cap === undefined ? '' : ` (max ${cap})`}.`,
          );
        }
        const fee = this.deferralFee(bill);
        bill.amount = Math.round((bill.amount + fee) * 100) / 100;
        bill.deferrals++;
        bill.dueMs = this.nextBillDue(this.billDef(bill), bill.dueMs);
        // the ledger row follows the bill: grown amount, pushed date
        const row = s.transactions.find(t => t.billId === bill.id && t.status === 'pending');
        if (row) {
          row.amount = -this.owed(bill);
          row.atMs = bill.dueMs;
        }
        this.toast(
          `Deferred ${bill.label} to $${this.owed(bill).toFixed(2)} (+$${fee.toFixed(2)} fee).`,
        );
        return { ok: true };
      }
      case 'toggleBillAutopay': {
        const bill = this.state.bills.find(b => b.id === cmd.billId);
        if (!bill) return { ok: false, message: `No bill "${cmd.billId}" in the queue.` };
        bill.autopay = !bill.autopay;
        this.notify();
        return {
          ok: true,
          message: bill.autopay
            ? `Autopay ON for ${bill.label}.`
            : `Autopay OFF for ${bill.label} — it will be MISSED if unpaid at due.`,
        };
      }

      case 'debugBillNow': {
        // tick() is gated on deskLive (the onboarding rule: billing time must not
        // accrue before the first listing). Forcing the schedule and then having tick()
        // bail left nextFireMs stomped to elapsedMs with the bill never firing — a
        // silent half-application that also corrupted a later defer. Refuse loudly
        // instead; a debug tool that quietly does nothing is worse than one that says no.
        if (!this.deskLive) {
          return { ok: false, message: 'Desk not live — list a first asset before testing bills.' };
        }
        // A count, because testing the queue means testing a queue: one bill cannot show
        // scrolling, ordering or the backlog at all.
        const n = Math.max(1, Math.min(50, cmd.count ?? 1));
        for (let i = 0; i < n; i++) {
          if (BILL_EVENT) this.scheduler.forceNow(s, BILL_EVENT.id);
          this.tick(0); // process the bill immediately
        }
        return { ok: true };
      }
      case 'debugDropGun': {
        // The gun viewer's "drop" button. Everything else that puts a gun in the world
        // rolls one (rollGun) or unpacks a crate, so there was no way to look at a
        // specific model in situ — the FG 42 in particular has never been seen because it
        // drops at 0.19% per gun. Ids are time-stamped so repeated drops do not collide.
        const s = this.state;
        const c = gunContentById(cmd.contentId);
        if (!c) return fail(`Unknown gun '${cmd.contentId}'`);
        // The renderer owns the player's position and writes it into state every frame;
        // the engine deliberately does not know where the spawn is (see types.ts on
        // playerX). So if the player has never been to the warehouse there is nowhere to
        // put the gun, and guessing a coordinate would drop it inside a wall.
        if (s.playerX === undefined || s.playerZ === undefined) {
          return fail('Visit the warehouse first — the player has no position yet.');
        }
        const foul = Math.max(0, Math.min(1, cmd.fouling ?? 0));
        const id = `dbg-${Date.now()}-${s.guns.length}`;
        s.guns.push(makeGun(id, { content: c, variant: null }, s.playerX, s.playerZ, false, foul));
        return { ok: true, message: `Dropped ${c.label} at your feet (fouling ${(foul * 100).toFixed(0)}%)` };
      }
      case 'debugLevelUp': {
        // Level IS savings (`levelOf` in ladder.ts) — there is no stored level to bump,
        // and adding one would create the second source of truth ladder.ts exists to
        // prevent. So "+1 level" tops savings up to the next rung, which is also what
        // actually unlocks: slots are granted off savings and rooms are derived from it.
        const s = this.state;
        const have = s.accounts.savings;
        const before = levelOf(have);
        const target = ladderRungs().find((r) => r > have);
        if (target === undefined) {
          return fail(`Already at the top rung (level ${before}, $${have.toLocaleString()}).`);
        }

        const after = levelOf(target);
        const unlocks: string[] = [];
        const slotsAt = (progressionJson as { slotThresholds?: number[] }).slotThresholds ?? [];
        const gainedSlots =
          slotsAt.filter((t) => t <= target).length - slotsAt.filter((t) => t <= have).length;
        if (gainedSlots > 0) unlocks.push(`desk slot ×${gainedSlots}`);
        for (const [room, threshold] of Object.entries(GameEngine.roomThresholds())) {
          if (threshold === target) unlocks.push(room);
        }

        // Toasted BEFORE the credit on purpose: `toast()` holds one message, and if this
        // rung crosses out of debt the back-rent beat is the more surprising consequence,
        // so creditSavings gets to overwrite this one.
        this.toast(
          `LEVEL ${after} — savings $${target.toLocaleString()}` +
            (unlocks.length ? `. Opened: ${unlocks.join(', ')}.` : '.'),
        );
        this.creditSavings(target - have);
        return { ok: true, message: `LEVEL ${after}.` };
      }
      case 'debugUnlockWarehouse': {
        s.warehouseUnlocked = true;
        if (s.phase === 'trading') s.phase = 'warehouse';
        return { ok: true };
      }
      // `debugUnlimitedSheets` is GONE with the suspension of the film budget — an override that
      // writes a flag the simulation never reads is a dead control. See PHOTO_SHEETS_ENABLED.

      // ⚠ T74 debug triggers. The rat reveal is a one-shot beat behind a locked door the player
      // has to walk to, open, and put a card down — and once `ratsUnleashed` latches it cannot be
      // seen again on that run at all. That is the wrong amount of run to get through twice while
      // tuning, so these two dispatch the REAL command rather than writing the fields beside it:
      // a debug control that pokes state the door path does not touch is a control that tests
      // nothing.
      case 'debugRatReveal': {
        if (s.phase !== 'warehouse') return fail('Not in the warehouse');
        const door = cmd.door ?? `${RAT_GATE_ROOMS[0]}|Main Work Room`;
        // Goes through `doorOpened`, so the rule, the tutorial card, the origin room and the pan
        // all fire exactly as they do for a real doorway. Writing `ratsUnleashed` here instead
        // would skip the card and the camera — the two things being tested.
        const res = this.dispatch({ type: 'doorOpened', door });
        if (!res.ok) return res;
        // ⚠ The reveal is released by `closeModal`, and the tutorial card is only up if the rule
        // has not fired before. A player re-running this on a save that already saw the card gets
        // no card and therefore no release — so release it here, which is what the dismissal would
        // have done. Guarded on the flag so a real card on screen still gets its own dismissal.
        if (s.ratsRevealPending && s.modal === null) {
          s.ratsRevealPending = false;
          this.bus.emit({ type: 'ratsReveal' });
        }
        return { ok: true, message: `RATS UNLEASHED AT ${door}` };
      }
      case 'debugRatGateReset': {
        // Clears the latch AND the rats, because the origin room is only read while
        // `rats.length < 2` — leaving the old rats in place would make the next reveal spawn
        // nowhere and look like the trigger had stopped working.
        s.ratsUnleashed = false;
        s.ratsOriginHome = undefined;
        s.ratsRevealPending = false;
        s.rats = [];
        return { ok: true, message: 'RAT GATE RESET' };
      }
      case 'doorOpened': {
        // Rules hang modals and unlocks off this, and `once: true` on a rule is what makes
        // "first" work — the fire state is persisted, so a reload cannot re-raise a beat that
        // already played.
        this.rules.raise({ trigger: 'doorOpened', door: cmd.door });

        // ⚠ THE ONE THING THIS CASE DOES MUTATE (T74). The rats' arrival is gated on the player
        // having OPENED Storage / Photo Room / Cleaning / Mod, and that is a fact about the past —
        // a door can be shut again, so no derivation over current state can recover it. Latched
        // here, in the only place that knows a leaf swung, and read by `syncRats`.
        //
        // The rule below still fires independently off the `doorOpened` trigger; this is not that
        // beat, it is the gate. Both hang off the same dispatch so the two can never disagree
        // about WHICH door did it.
        // `cmd.door` is optional on the command and a missing one must not throw here: the rules
        // matcher treats a bare `doorOpened` as "any door", and a crash in the gate would take the
        // whole dispatch down for a command the engine otherwise accepts. `?? ''` matches nothing,
        // which is the right answer for a door nobody named.
        if (!s.ratsUnleashed && RAT_GATE_ROOMS.some((room) => (cmd.door ?? '').includes(room))) {
          s.ratsUnleashed = true;
          // ⚠ WHICH room, not just that one did (T74). The rats are spawned INTO this room's rect
          // so the reveal shows them coming out of the place the player just walked into.
          // `RAT_GATE_HOME` is total over `RAT_GATE_ROOMS`, so the fallback is unreachable today —
          // it is written anyway because a room added to one list and not the other should spawn
          // rats SOMEWHERE rather than throw.
          const room = RAT_GATE_ROOMS.find((r) => (cmd.door ?? '').includes(r));
          s.ratsOriginHome = room ? RAT_GATE_HOME[room] : undefined;
          // The reveal is a camera pan, and a pan has to happen AFTER the card is read — so this
          // arms it rather than starting it. `warehouse.component.ts` drains the flag once the
          // modal is down; see `drainRatsReveal`.
          s.ratsRevealPending = true;
          // ⚠ UNLESS THERE IS NO CARD (T75). The two halves of the beat were only ever coupled by
          // sharing a trigger: the briefing card comes off a RULE (`warehouse-intro-on-first-door`)
          // and the rats off the gate above, and Storage came off that rule's door list when it came
          // off the ladder. A reveal armed with nothing to dismiss would then wait on a `closeModal`
          // that never comes — the rats would be loose and the camera would never turn. So: a card
          // up means wait for it, no card means the pan is now.
          // `Rules.raise` above is synchronous unless it is already draining, so by here the effect
          // has run and `s.modal` says whether anything actually came up.
          if (s.ratsRevealPending && s.modal === null) {
            s.ratsRevealPending = false;
            this.bus.emit({ type: 'ratsReveal' });
          }
        }
        // ⚠ THE ATF CLOCK'S ZERO (T75). The monthly audit is anchored on the first time the player
        // opens STORAGE, because the log book is behind the holster boxes in Storage: that is the
        // earliest moment they could have learned a book exists, and a deadline set before the
        // player was told about the rule is not a deadline. Latched here for the same reason the
        // rat gate is -- a door can be shut again, so nothing derived over current state recovers
        // "has this ever been opened".
        if (s.logbookAnchorMs === undefined && (cmd.door ?? '').includes(LOGBOOK_ANCHOR_ROOM)) {
          s.logbookAnchorMs = s.elapsedMs;
          this.syncAtfGate();
        }
        // ⚠ SUPPLY INVOICES START A MONTH AFTER THE ROOM IS FIRST ENTERED (2026-12-30). Not on the
        // savings threshold that unlocks the room: a room the player unlocks and never walks into
        // should not bill them for consumables, and the threshold is an accounting event that fires
        // at the desk. Same latch shape as everything above — a door can be shut again.
        for (const [room, evId] of Object.entries(SUPPLY_ROOM_EVENTS)) {
          if (s.supplyRooms[room] === undefined && (cmd.door ?? '').includes(room)) {
            s.supplyRooms[room] = s.elapsedMs;
            this.syncSupplyGates();
          }
        }
        return { ok: true };
      }
      case 'doorStates': {
        // A mirror of the renderer, not a second opinion about it. The map REPLACES the old
        // one rather than merging, because a door the ladder shut must not keep a stale
        // `true` — merging would make this the only path where a record could outlive the
        // permission that produced it. Absent keys are simply shut.
        this.state.doors = { ...cmd.open };
        return { ok: true };
      }
      case 'closeModal': {
        this.state.modal = null;
        // ⚠ The rats reveal is armed here and PLAYED here, in the sense that this is where the
        // view is told to (T74). Putting the arming in `doorOpened` and the drain in
        // `closeModal` means the ordering — card read, card down, then the pan — cannot be got
        // wrong by a view that dismisses something else while the flag is up: only putting THIS
        // card down releases it.
        if (this.state.ratsRevealPending) {
          this.state.ratsRevealPending = false;
          this.bus.emit({ type: 'ratsReveal' });
        }
        return { ok: true };
      }
      case 'raiseModal': {
        // One at a time, same as the rules effect: two stacked tutorial cards is a bug no
        // player can read past, and nothing in the design asks for it yet. A raise while one
        // is up replaces it — the clock stays held either way, so nothing can leak time.
        // Typed on the command, so no coercion helper is needed — the one place this could
        // go wrong is a view passing undefined, and that is caught rather than defaulted.
        if (!cmd.id) {
          console.warn('[jared-sim] raiseModal with no id');
          return { ok: false, message: 'NOTHING TO SHOW.' };
        }
        this.state.modal = { id: cmd.id };
        return { ok: true };
      }
      case 'debugJumpToClose': {
        // Land the clock `minutes` game-minutes before the next REGULAR close, so the
        // 16:00 beat (the close note, the after-hours gate, the business-account reveal)
        // can be tested without playing the session out. Derived from the calendar rather
        // than a hardcoded offset, because the epoch is a Monday morning and a run can be
        // any number of days in — on a weekend the next close is the following Monday.
        //
        // Side effect, not a bug: the bill scheduler sees the elapsed time jump and fires
        // anything that came due in between, with its usual escalation. That is what the
        // clock actually does; it is why this button is not the way to test bills.
        const lead = Math.max(0, cmd.minutes ?? 1);
        const target = this.nextRegularClose();
        if (target === null) return { ok: false, message: 'NO MARKET CALENDAR.' };
        const leadElapsed = (lead * 60_000) / INGAME_SPEED;
        s.elapsedMs = Math.max(0, (target.getTime() - BASE_GAME_EPOCH_MS) / INGAME_SPEED - leadElapsed);
        return { ok: true, message: `JUMPED TO ${lead} GAME-MIN BEFORE CLOSE.` };
      }
      case 'debugMarketRegime': {
        if (cmd.kind === 'off') {
          s.marketRegime = null;
          return { ok: true, message: 'REGIME CLEARED.' };
        }
        const minutes = Math.max(1, Math.round(cmd.minutes ?? REGIME_DEFAULT_MINUTES));
        s.marketRegime = { kind: cmd.kind, untilMs: s.elapsedMs + minutes * SIM_MS_PER_GAME_MINUTE };
        // Prices only move while the market is open (updatePrices is gated on the session),
        // so arming a crash at 21:00 does nothing until the open. Saying so beats leaving
        // the player watching a flat chart and assuming the button is broken.
        const closed = this.session() === 'closed';
        return {
          ok: true,
          message: `${cmd.kind === 'bull' ? 'BULL' : 'CRASH'} ARMED — ${minutes} MARKET MIN${closed ? ', BUT THE MARKET IS CLOSED' : ''}.`,
        };
      }
      case 'buySlot': {
        // Slots are earned by banking, not bought, so there is nothing to buy — and a
        // command that says "bought" while charging nothing is worse than no command.
        // Refuse loudly rather than delete the case silently, so any client still wired
        // to it hears why.
        return fail('Desk slots unlock on their own as your savings grow.');
      }
      case 'listAsset': {
        // ONE ASSET PER RUNG (DESIGN.md §4.8). The slot is named; the instrument is not chosen.
        // Slot N holds `assets[N]`, so the picker that let any asset fill any empty row is gone:
        // climbing the ladder now means climbing toward specific names, which is the whole point
        // of showing them on the locked rows.
        //
        // A named slot is still honoured rather than treated as a hint — out of range or already
        // filled is a refusal naming the row, because silently choosing another row is how a
        // caller ends up filling the wrong one.
        let empty: number;
        if (cmd.slot === undefined) {
          empty = s.slots.indexOf(null);
        } else {
          if (cmd.slot < 0 || cmd.slot >= s.slots.length) {
            return fail(`No slot ${cmd.slot + 1} on your desk`);
          }
          if (s.slots[cmd.slot] !== null) return fail(`Slot ${cmd.slot + 1} is already taken`);
          empty = cmd.slot;
        }
        if (empty === -1) {
          // Slots are earned by banking, never bought (T14) — so the refusal names the
          // rung the player is working toward instead of sending them to a control that
          // refuses. Same rule as the transfers copy fixed in T13.
          const rung = this.nextSlot;
          const why =
            rung === null
              ? 'No empty slots — bank more to earn another'
              : `No empty slots — level ${levelFor(rung.threshold)} unlocks slot ${
                  s.slots.length + 1
                } at $${rung.threshold.toLocaleString()}`;
          this.toast(why);
          return fail(why);
        }
        // The rung decides the asset, so a caller that names a different one is asking for
        // something the desk cannot do. Refuse rather than silently substituting: a line that
        // says "MOD listed" over a JRC fill is the desk lying about a trade, the same rule the
        // order confirmation follows.
        const asset = s.assets[empty];
        if (!asset) return fail(`No asset is assigned to slot ${empty + 1}`);
        if (cmd.symbol !== undefined && cmd.symbol !== asset.symbol) {
          return fail(`Slot ${empty + 1} is ${asset.symbol} — one asset per rung`);
        }
        if (s.slots.includes(asset.symbol)) {
          this.toast(`${asset.symbol} is already on your desk`);
          return fail(`${asset.symbol} is already listed`);
        }
        // Permanent by design (DESIGN.md §4.8): a listing is a decision, not a filter.
        s.slots[empty] = asset.symbol;
        this.toast(`${asset.symbol} listed — the market clock starts now`);
        return { ok: true };
      }
      case 'watchAsset': {
        if (!s.assets.some(a => a.symbol === cmd.symbol)) return fail('Unknown asset');
        if (s.watchlist.includes(cmd.symbol)) return { ok: true };
        s.watchlist.push(cmd.symbol);
        return { ok: true };
      }
      case 'unwatchAsset': {
        s.watchlist = s.watchlist.filter(x => x !== cmd.symbol);
        return { ok: true };
      }
      case 'readEmail': {
        const m = s.emails.find(e => e.id === cmd.id);
        if (!m) return fail('No such email');
        const firstRead = !m.read;
        m.read = true;
        // Reading *is* the reader being open. Kept in state so a reload or a warehouse
        // round-trip restores the letter still on screen — the `emailClosed` beat that
        // follows it is otherwise stranded if the view is torn down first.
        s.openEmailId = cmd.id;
        // emailOpened fires on *first* read only — re-opening an already-read message
        // isn't an event. (Any client that displays it marks it read, regardless of tier.)
        if (firstRead) {
          this.rules.raise({ trigger: 'emailOpened', id: m.id, tag: m.tag });
        }
        return { ok: true };
      }
      case 'markAllRead': {
        // An ENGINE command rather than the view looping `readEmail`, for one reason:
        // readEmail also sets `openEmailId`, because reading IS the reader being open.
        // N of those would leave the last letter open on screen that the player never
        // opened — and a view patching that field back would be a second writer to a
        // field the engine owns.
        //
        // `emailOpened` fires per letter, same as readEmail does. No rule keys on it
        // today, but the two paths raising different events is exactly the kind of
        // divergence that bites the first time one is added.
        let n = 0;
        for (const m of s.emails) {
          if (m.read) continue;
          m.read = true;
          n++;
          this.rules.raise({ trigger: 'emailOpened', id: m.id, tag: m.tag });
        }
        return { ok: true, message: n > 0 ? `${n} LETTER${n === 1 ? '' : 'S'} MARKED READ.` : 'NOTHING UNREAD.' };
      }
      case 'closeEmail': {
        const m = s.emails.find(e => e.id === cmd.id);
        if (!m) return fail('No such email');
        s.openEmailId = null;
        // Closing writes nothing itself. It exists so the *client* can report that the
        // player is done reading, and rules may react by writing — which they are only
        // allowed to do from here, since a component calling raise() would be a second
        // write path. Fires on every close, not just the first: "I've finished this one"
        // is the event, and `once: true` on the rule is what stops it repeating.
        this.rules.raise({ trigger: 'emailClosed', id: m.id, tag: m.tag });
        return { ok: true };
      }
      case 'claimSeed': {
        // once per run — the flag is what the desk-unlock rule listens for
        if (s.flags['seedClaimed']) return fail('You already claimed the seed money');
        // the offer has to actually be in the inbox: the grant is *because of* the email,
        // so a claim with no letter behind it is a content/state bug, not a free $1,000
        const offer = s.emails.find(e => e.tag === UNCLE_TAG);
        if (!offer) return fail('No seed-money offer in your inbox');
        s.accounts.cash += SEED_GRANT;
        // Named off the letter that offered it, not off a string in this file: the grant is
        // *because of* that email, so the email is what knows who to thank.
        const who = senderName(offer.from);
        this.tx('grant', SEED_GRANT, `Seed money \u2014 ${who}`, s.elapsedMs, 'settled', 'cash');
        this.setFlag('seedClaimed'); // fires flagSet -> onboarding-desk-unlock
        this.toast(`Claimed $${SEED_GRANT.toLocaleString()} from ${who}.`);
        return { ok: true };
      }
      case 'debugMultStep': {
        const m = s.multiplier;
        if (m.level >= MULT_LEVELS.length) {
          // multLevel is 1-BASED, so the top rung is length, not length - 1.
          return fail(`Multiplier is already capped at ${multLevel(MULT_LEVELS.length)}x — the bar stops filling there by design.`);
        }
        // A QUARTER bar, not a level. The bar is the unbanked half of the multiplier and the
        // level is the banked half; a debug button that moved both would never show the
        // level-up arriving, which is the thing this button exists to check.
        const banked = this.advanceMultBar(s, MULT_DEBUG_FILL);
        const msg = banked
          ? `Banked ${multLevel(s.multiplier.level)}x.`
          : `Multiplier bar ${Math.round(s.multiplier.bar * 100)}% at ${multLevel(s.multiplier.level)}x.`;
        // Only toast when nothing else will: a banking press is announced by advanceMultBar,
        // and row 24 is one channel, so a second toast would overwrite the good news with the
        // bookkeeping.
        if (!banked) this.toast(msg);
        return { ok: true, message: msg };
      }
      case 'debugMultClear': {
        const had = this.resetMult(s);
        const msg = `Multiplier cleared (was ${multLevel(had)}x, bar empty).`;
        // No toast: this is bookkeeping, not game news, and row 24 is one shared channel.
        // The panel readout and the STATUS row itself both show it happening.
        return { ok: true, message: msg };
      }
      case 'debugRoomSwap': {
        const d = (s.delirium ??= { level: 0, tier: 0, sinceSleepMs: 0 });
        const tier = Math.min(DELIRIUM_TIERS, Math.ceil((d.level ?? 0) * DELIRIUM_TIERS));
        // Zero the cooldown rather than lowering the tier: the gap table is indexed by tier, so a
        // player at T1 who wants to see a swap would otherwise need the tier pinned too — two debug
        // buttons to press to test one feature, and the tier pin would change every OTHER effect.
        if (!ROOM_SWAP_ENABLED) {
          return {
            ok: false,
            message: 'T78 IS DISABLED AND ABANDONED — see tickets/T78-delirium-rooms.md. ' +
              'The room swap is not wired to anything.',
          };
        }
        d.swapGapMs = 0;
        const names = ROOM_RECTS.map((r) => r.name);
        const footprints = ROOM_RECTS.map((r) => ({ width: r.x1 - r.x0, depth: r.z1 - r.z0 }));
        const inView = cmd.force ? [] : (this.roomVis ? names.filter((n) => this.roomVis!(n)) : names);
        // ⚠ The renderer's rule is the ONE rule, used to CHOOSE rather than to veto afterwards.
        // It used to be a veto here, and that was the bug that made every button look dead:
        // `roomsMayExchange` picks from six dimension-compatible pairs, four of which the geometry
        // cannot carry, so two presses in three died on "No legal pair" while a swap sat among the
        // candidates. Asking the owner which pairs exist makes every press that can move something
        // move it.
        const can = this.roomCanSwap;
        const pair = pickRoomPair(
          names, footprints, inView, Math.random,
          can ? (i, j) => can(names[i], names[j]) : undefined,
        );
        if (!pair) {
          return {
            ok: false,
            message: cmd.force
              ? `No legal pair (tier ${tier}). The Main Work Room is exempt and pairs must share a row.`
              : `Refused — every legal pair is in view (tier ${tier}). Walk somewhere the rooms are not visible.`,
          };
        }
        const [ai, bi] = pair;
        const moved = applyRoomSwap(s, names[ai], names[bi]);
        if (!moved) {
          return { ok: false, message: `Refused — ${names[ai]} / ${names[bi]} is not a movable pair.` };
        }
        d.swapCount = (d.swapCount ?? 0) + 1;
        this.bus.emit({ type: 'deliriumRoomSwap', ids: moved, rooms: [names[ai], names[bi]] });
        return {
          ok: true,
          // ⚠ The count of things moved is in the message on purpose. "Swapped Storage ↔ Photo Room"
          // is indistinguishable from "nothing happened" when both rooms happen to be empty, and a
          // button that looks dead is the one report that cannot be triaged from the readout.
          message: moved.length
            ? `Swapped ${names[ai]} ↔ ${names[bi]}: ${moved.length} gun${moved.length === 1 ? '' : 's'} moved${cmd.force ? ' (gate BYPASSED)' : ''}. Swaps: ${d.swapCount}.`
            : `Swapped ${names[ai]} ↔ ${names[bi]}: NOTHING was in either room, so nothing moved. Try another press${cmd.force ? ' (gate BYPASSED)' : ''}.`,
        };
      }
      case 'debugDelirium': {
        // Pin or release the LEVEL. Everything downstream still goes through the ramp on the next
        // tick — tier derived from the pinned level, effects drawn and dropped, bar redrawn — so
        // this cannot strand a tier-4 effect on a player the ramp would have called calm.
        const d = (s.delirium ??= { level: 0, tier: 0, sinceSleepMs: 0 });
        // `?? undefined`, not the value as-is: the field is `hold?: number`, and storing a literal
        // `null` would satisfy the ramp's `!== undefined` test and pin to nothing.
        d.hold = cmd.level ?? undefined;
        const msg = cmd.level === null
          ? 'Delirium released back to the ramp.'
          : `Delirium pinned to ${cmd.level.toFixed(2)} — the ramp is not driving it.`;
        // No toast: bookkeeping, not game news, and row 24 is one shared channel. The STATUS bar
        // and the panel readout both show it happening.
        return { ok: true, message: msg };
      }
      case 'debugTx': {
        // Rows go through `tx()` rather than being pushed by hand, so a synthetic row
        // carries exactly the shape a real one does — id sequencing included.
        const n = Math.max(0, Math.min(200, cmd.count ?? 20));
        const labels = [
          'Auction settlement', 'Gun sale', 'Broker fee', 'Crate delivery',
          'Ammo sale', 'Commission', 'Warehouse lease', 'Repair bill',
          'Mod sale', 'Transfer to savings',
        ];
        for (let i = 0; i < n; i++) {
          const kind: TxKind = i % 7 === 6 ? 'transfer' : i % 2 === 0 ? 'earnings' : 'expense';
          // Amounts span four orders of magnitude on purpose. The account strip abbreviates
          // past a million and the ledger truncates long labels; a filler that only ever
          // made $40 would never reach either, so the view would look tested and be not.
          const mag = 10 ** (2 + (i % 6) * 2); // 100 … 1e12
          const amount =
            (i % 2 === 0 ? 1 : -1) * Math.round(mag * (1 + (i % 5) * 0.37) * 100) / 100;
          this.tx(kind, amount, labels[i % labels.length], this.state.elapsedMs - i * 60_000);
        }
        const pend = Math.max(0, Math.min(50, cmd.pending ?? 0));
        for (let i = 0; i < pend; i++) {
          this.tx(
            'earnings',
            500 + i * 250,
            'Unsettled trade',
            this.state.elapsedMs - i * 1_000,
            'pending',
          );
        }
        return { ok: true, message: `Added ${n} ledger row${n === 1 ? '' : 's'}.` };
      }

      case 'scamLink': {
        // ⚠ A percentage of CASH ON HAND, not of savings. Savings hold the rung ladder and the
        // back-rent backstop, so taking from there would strip a LEVEL — and a scam that costs you
        // your clearance is not a scam, it is a different game. The reserve that is actually
        // spendable is the one that gets robbed.
        const take = Math.floor(s.accounts.cash * SCAM_LOSS_PCT);
        if (take <= 0) {
          // The letter promised something. An empty account means there was nothing to take, and
          // saying "you lost $0" out loud would be a joke the player is not in on.
          return fail('Nothing to transfer.');
        }
        s.accounts.cash -= take;
        this.toast(`Transfer failed — $${take.toFixed(2)} lost to fees.`);
        this.notify();
        return { ok: true };
      }
      case 'debugAddFunds': {
        s.accounts[cmd.account] += cmd.amount;
        return { ok: true };
      }
      case 'debugSetOption': {
        s.debug ??= { pauseOnBlur: true };
        s.debug[cmd.option] = cmd.value;
        return { ok: true };
      }
    }
  }

  /** The SETTLEMENT_HOUR close on a business day: staged guns auto-sell at auction. */
  /**
   * Has the `marginStarted` trigger been raised since the player last went flat? Session state,
   * not save state — the save already records which once-only rules have fired, and a second
   * copy of that fact is one that can disagree with the first. See `syncMarginStarted`.
   */
  private marginStartedSeen = false;

  private settleAuction(dayKey: string): void {
    const s = this.state;
    s.lastSettledDay = dayKey;
    const staged = s.guns.filter(g => g.staged && !g.pickedUp);
    if (staged.length === 0) {
      // Tagged: this is a report about the GUN side of the game, and the DOS desk has no
      // auction on it at all. It used to arrive untagged, so the terminal printed it on its
      // status line as news about a thing the player could not see or act on there.
      this.toast('🔨 Auction closed — nothing staged, nothing sold.', 'auction');
      return;
    }
    let total = 0;
    for (const gun of staged) {
      // T70 item 7: the roll. Applied HERE and nowhere else — `gunValue` stays the estimate the
      // carry bar and the station card read, so nothing on screen jitters while the player watches.
      const value = this.gunValue(gun) * (1 + (Math.random() * 2 - 1) * SETTLE_JITTER);
      total += value;
      gun.pickedUp = true;
      gun.staged = false;
      gun.carried = false;
      // T75: the gun's exit timestamp, and the ONE place a gun leaves the building. The monthly
      // ATF assessment is a window over these, so a gun with no stamp is a gun no window can see.
      gun.soldAtMs = s.elapsedMs;
      s.brokerEarned += value;
      // ⚠ Through `credit()`, NOT `s.accounts.cash += value`. The auction is the single largest
      // positive transaction in the game and the ATF's garnishment lives at that chokepoint; a
      // site that pays itself is a site the garnishment silently misses. `credit` returns the NET
      // but the ledger row stays GROSS, so `total` below adds `value` and not `net` — the withheld
      // share gets its own `atf` row rather than vanishing into a smaller earnings row.
      this.credit('earnings', value, `auction sale`);
    }
    this.tx('earnings', total, `Auction settlement — ${staged.length} gun${staged.length > 1 ? 's' : ''}`);
    this.mail('auction-settlement', {
      count: staged.length,
      // the whole word, because JSON cannot pluralise: "{count} consignments" reads wrong
      // for one and "{consignments}" reads wrong if someone edits the template
      consignments: staged.length > 1 ? 'consignments' : 'consignment',
      amount: `$${total.toFixed(2)}`,
    });
  }

  /**
   * Pay the week's dividends. Once per week, on the market's last trading day at SETTLEMENT_HOUR
   * — the caller owns that cadence (`isLastTradingDayOfWeek`), this only decides who is paid.
   *
   * ⚠ SHORTS ARE EXCLUDED, and the exclusion is the first line of the loop rather than a
   * consequence of the arithmetic (ruled 2026-12-27). A short does not receive a dividend. It
   * also does not PAY one, which is the less realistic half of the real-world rule: charging a
   * short for a dividend it never received is a second mechanic, invisible on the position row,
   * and it would make shorting the safest asset the safest thing to lose money on for reasons
   * the desk never mentions. If that ever becomes a design, it is its own ticket — not a line
   * added here.
   *
   * Paid into CASH, not savings, because savings is the progression currency and the ladder is
   * derived from it (ladder.ts): a dividend that moved savings would unlock slots and rooms on
   * a schedule the player did not earn, on a week they did not choose.
   */
  private payDividends(dayKey: string): void {
    const s = this.state;
    s.lastDividendDay = dayKey;
    let total = 0;
    const paid: string[] = [];
    for (const p of s.positions) {
      // ⚠ `<= 0` and not `!== 0`: a short is out, and so is a flat row that never got cleaned
      // up. Only a long is paid.
      if (p.qty <= 0) continue;
      const asset = s.assets.find(a => a.symbol === p.symbol);
      const yieldPerWeek = asset?.dividendYield;
      if (!yieldPerWeek || yieldPerWeek <= 0) continue;
      total += p.qty * asset!.price * yieldPerWeek;
      paid.push(p.symbol);
    }
    if (total <= 0) return;
    this.tx('earnings', total, `Dividend — ${paid.join(', ')}`);
    // T75: ledger row first at GROSS, then the money through the chokepoint — same order and same
    // split as `settleAuction`, so a garnished dividend reads as two reconciling rows.
    this.credit('earnings', total, 'dividend');
    this.toast(`💵 Dividend paid — $${total.toFixed(2)} on ${paid.join(', ')}`);
  }

  gunValue(gun: Gun): number {
    // DELEGATES, so the sale price and the bar cannot disagree about the same gun. They used to be
    // two expressions of the same product and every change had to be made twice.
    return this.gunValueParts(gun).total;
  }

  /**
   * The two SERVICES behind a gun's value, each 0..1, for the top bar's compound read.
   *
   * They MULTIPLY into `gunValue`, so they are NOT two slices of one pie — the bar draws them
   * adjacently as "how much of each service is banked", and the price after it is the real total.
   * Reading a compound bar as an additive decomposition would be wrong here, which is why the
   * number is on the same row rather than left to the segments alone.
   */
  gunValueParts(gun: Gun): { condition: number; photo: number; total: number; latent: number } {
    // ⚠ IN DOLLARS, AND THEY ADD UP TO `gunValue` EXACTLY. The two services multiply into the price,
    // so a bar that drew them as two independent fractions could never sum to the total — and the
    // ask was for the cyan to STACK against the brown on one shared total. Splitting the product
    // into "the part condition is responsible for" and "the part the photograph added on top of it"
    // is what makes them additive: condition$ + photo$ === gunValue(gun), by construction.
    //
    // A gun with no photo has an EMPTY cyan segment — the bar reports work done, not work owed.
    const clean = Math.max(0, 1 - RUST_VALUE_LOSS * gun.rust);
    // ⚠ TWO ADDITIVE SHARES OF LATENT, NEITHER MULTIPLIED BY THE OTHER: a 65/35 split in which
    // condition owns the larger half.
    //
    //   condition$ = base × clean × CONDITION_SHARE          0.65 of latent, spotless
    //   photo$     = base × (gun.photo ?? 0) × PHOTO_SHARE  0.35 of latent, on a tier-3 perfect shot
    //
    // Spotless + perfect is `0.65b + 0.35b = b` exactly, so full latent still needs BOTH services.
    //
    // ⚠ WHY THE PHOTOGRAPH IS NOT MULTIPLIED BY CONDITION. The old `base × clean × pf` multiplied
    // the photo's gain by condition too, so on a fully fouled gun (clean 0.05) a 72% photograph of a
    // $1,300 rifle added **$13** over staging it unphotographed — thirteen dollars for the walk, the
    // F press, two knobs and a review card. No amount of skill at the minigame could outrun a 0.05.
    // *"ANY photo should be worth something… always worth the time to take one compared to just
    // banking the guns."* An additive share also removes the CLIFF that made a 0.48 shot worth less
    // than no shot at all: there is no longer a threshold to fall below.
    //
    // ⚠ The consequence, stated rather than hidden: on a FILTHY gun the photograph is the larger of
    // the two (condition is near nothing), and a perfect print on a filthy gun outvalues a cleaned
    // but unphotographed one. That is the intended reading of "part of the core loop" — but it does
    // make the camera the stronger service in practice, and it is a flag, not an oversight.
    const condition = gun.baseValue * clean * CONDITION_SHARE;
    const photo = gun.baseValue * Math.max(0, gun.photo ?? 0) * PHOTO_SHARE;
    return {
      condition,
      photo,
      total: condition + photo,
      latent: gun.baseValue,
    };
  }

  /** current in-game date/time (derived from elapsed game time — pausable, save-safe) */
  inGameNow(): Date {
    return this.inGameDate(this.state.elapsedMs);
  }

  /**
   * The calendar date at an arbitrary elapsed-ms. Split out of `inGameNow` because the scheduler
   * host is handed an elapsed-ms it did not choose (a cron match is a DATE, not "now"), and the
   * ATF audit fires against that date rather than against whatever the clock happens to read when
   * the tick lands -- the two differ at a high time-scale.
   */
  private inGameDate(elapsedMs: number): Date {
    return new Date(BASE_GAME_EPOCH_MS + elapsedMs * INGAME_SPEED);
  }

  /**
   * The in-game date a number of milliseconds FROM NOW falls on.
   *
   * Public because a view has to name a future date and must not be the one doing the conversion:
   * `elapsedMs` runs at INGAME_SPEED, so a component that multiplied by 60 would be re-implementing
   * the engine's clock, and one that multiplied by 1 would print a date 60× too near. This is the
   * same seam `billDueInMs` sits behind — the view asks a question, the engine owns the unit.
   */
  inGameDateFromNow(ms: number): Date {
    return this.inGameDate(this.state.elapsedMs + ms);
  }

  /** current market session: regular / after-hours / closed */
  session(): Session {
    return marketSession(this.inGameNow());
  }

  /**
   * The next moment the regular session closes at 16:00, searching forward by day. Used
   * by the debug clock jump; returns null only if the calendar somehow has no business day
   * ahead, which should not happen and is reported rather than guessed at.
   */
  private nextRegularClose(): Date | null {
    const start = this.inGameNow();
    for (let day = 0; day < 400; day++) {
      const probe = new Date(start.getTime());
      probe.setDate(probe.getDate() + day);
      if (!isBusinessDay(probe)) continue;
      const close = new Date(probe.getFullYear(), probe.getMonth(), probe.getDate(), 16, 0, 0, 0);
      if (close.getTime() > start.getTime()) return close;
    }
    return null;
  }

  /**
   * Cash the player can actually lay their hands on: the gun book plus the brokerage. Position
   * market value is NOT in here — an unrealised gain is not money you can hand to anyone.
   * This is the same sum `fireBill` pays a bill with and the same one the game-over message
   * quotes, so the FINANCE gate cannot disagree with the engine about what the player has.
   */
  get liquid(): number {
    const s = this.state;
    return s.accounts.cash;
  }

  /**
   * Whether FINANCE is open. It opens on FACTS ABOUT STATE rather than on which screen the
   * player is standing at, so the unlock lands whichever view they reach it in — the DOS
   * terminal and the modern desk read this one getter and cannot drift apart:
   *
   * **One condition, by ruling: they can pay the landlord back.** `liquid >= STARTING_DEBT` —
   * the back rent IS the $2,000 savings debt, and liquid cash is the only thing that can clear
   * it. Derived from the debt constant rather than written as a second 2000, so retuning the
   * debt moves the goal with it.
   *
   * It used to also open on `warehouseUnlocked`, on `phase === 'gameover'`, and on
   * `firstRegularClose`. All three are gone; see `financeEarned` for what each one was doing and
   * why it went. The warehouse route in particular made the screen appear on the way back from
   * being kicked for losing money — a reason the player could not connect to it, arriving before
   * there was anything to decide there.
   *
   * Savings is deliberately NOT the test. It starts at −STARTING_DEBT and `cashOut` is its
   * only writer, and cash-out lives inside FINANCE — gating on it would soft-lock the game:
   * the player could never unlock the screen they need in order to reach the threshold.
   *
   * **The `liquid >= STARTING_DEBT` term is the sandbox, and it is settled, not an oversight.**
   * Confusing this screen with "the screen that pays the rent is locked until you can nearly
   * pay it" reads like a funnel bug, and was raised as one. It is not. Until the player can
   * cover the back rent there is no money decision to make on this screen — the accounts are
   * one figure and the only route is the one the game is about to hand them anyway — so the
   * opening minutes are deliberately the **basic loop** (read mail → list an asset → trade),
   * with no money hub competing for attention. FINANCE appears at the moment it becomes
   * actionable, which is also the moment `desk-debt-goal` fires and points at F4: the two are
   * keyed on the same fact, so the screen and the advertisement arrive together by construction
   * rather than by coincidence. Same principle as "a gate that unlocks nothing is not a gate"
   * (§4.9), which is why finance is **hidden rather than greyed** here too.
   */
  get financeOpen(): boolean {
    return this.state.flags['financeUnlocked'] === true || this.financeEarned();
  }

  /**
   * The conditions themselves — ONE definition, read by the getter and latched by
   * `syncFinanceGate`, so the two cannot drift into disagreeing about what earned access.
   *
   * ONE condition, ruled: FINANCE opens when liquid cash covers the back rent, and for no other
   * reason. It had three others and they were all routes to the same screen that had nothing to
   * do with money:
   *
   *  - `warehouseUnlocked` — the reported bug. Being kicked into the warehouse for losing money
   *    opened the accounts screen on the way back, so the screen arrived for a reason the player
   *    could not connect to it, and it arrived BEFORE there was anything to decide there.
   *  - `phase === 'gameover'` — dead. `financeOpen` is read only by the trading desk, which is
   *    not mounted at that phase (app.html renders `<app-gameover>` instead), so the term could
   *    never be observed. Its stated justification was the broke kick, and the kick is gone.
   *  - `firstRegularClose` — a genuine route, and removed because it contradicts the ruling: it
   *    opened the screen after the first close with no cash at all. It was the escape hatch from
   *    the onboarding stall; the stall is now handled by the debt card, which fires on this same
   *    threshold and points at the key.
   *
   * `liquid` IS `accounts.cash` (T65's one spendable account), so this reads as the ruling
   * says: at least STARTING_DEBT in cash.
   */
  private financeEarned(): boolean {
    return this.liquid >= STARTING_DEBT;
  }

  /**
   * Latch FINANCE open for the rest of the run.
   *
   * WITHOUT THIS THE GATE IS REVOCABLE, and it revokes in front of the player. `financeOpen`
   * read `liquid >= STARTING_DEBT` live, so the sequence was: cash reaches $2,000 → the gate
   * opens → the `debtAffordable` card fires and its ENTER walks the player to FINANCE → they
   * bank the back rent, which SPENDS the $2,000 → `liquid` is $91 → the gate closes → **the tab
   * for the screen they are standing on disappears from the menu bar.** The milestone the whole
   * funnel exists to produce is the thing that takes the screen away, and the player is left on
   * a screen with no route to it and no route off it by tab.
   *
   * ⚠ This is the opposite of `syncDebtGoal`, which deliberately RESETS its latch when the
   * player can no longer afford the debt. That is right for a TRANSITION (the card must be
   * able to fire again on a later rise) and wrong for ACCESS, which once granted is never
   * withdrawn. Same shape as `warehouseUnlocked` and `firstRegularClose` for the same reason.
   *
   * A save from before the latch needs no migration: `financeOpen` still returns true through
   * `financeEarned()` while the conditions hold, and the next tick writes the flag.
   */
  /**
   * The delirium ramp (T67). Two inputs, both already-existing facts, and NO new state to keep
   * in sync: time since the last cot sleep, and how much litter is on the floor.
   *
   * **It is inert until the player has been kicked into the warehouse.** `warehouseUnlocked` is
   * the durable flag for that, and DESIGN §5 already names "first warehouse kick happened" as a
   * condition. So a player who never loses never goes delirious — which is right, because the
   * filth the ramp reads lives in the warehouse.
   *
   * Crossing a tier DRAWS one effect from that tier's pool, so the same tier reads differently
   * across runs. Dropping back a tier removes the effects the higher tiers drew, which is what
   * makes sleep and a holster feel like relief rather than a partial demotion.
   *
   * ⚠ `level` is set to the target, not eased toward it. That is deliberate for the first
   * iteration: an eased ramp would need a rate constant nobody has chosen, and a JUMP is honest
   * about the inputs while the numbers are still guesses (T67 §8.2).
   */
  /**
   * T68 req. 5/6 — the rat population for the current filth, and the dropping cadence.
   *
   * ARRIVAL is gated on the first ladder room opening (Storage / Photo Room / Cleaning-Mod), which
   * is DERIVED here from `lockedRooms()` rather than stored as a flag: a room is open because
   * savings crossed a line, so "at least one door has opened" is true or false the moment you ask.
   * No latch to go stale, and no second way to say it.
   *
   * POPULATION grows with filth, which is req. 5's "the rats will show up quicker" — and because
   * rats lay droppings on a cadence that ALSO shortens with filth, the room has a real feedback
   * loop: filth breeds rats, rats breed filth. `F CONSUME RAT` is the only lever the player gets
   * over it, and it costs delirium.
   *
   * ⚠ The cadence and the caps below are PROTOTYPE TUNING, unplaytested, like every other number
   * in this ticket.
   */
  /**
   * T70 item 6 — rats MOVE. A dart, a pause, a dart: the pause is the half that makes it read as
   * a rat rather than a sliding sprite, so a rat that reached its target stops rather than
   * turning on the spot.
   *
   * ⚠ THE ENGINE OWNS THIS, NOT THE RENDERER. `consumeRat` is aimed with `nearby()`, which ranks
   * a rat by its `state` position and line of sight; a renderer-side jitter would leave the
   * player pressing E at an empty patch of floor. Presentation follows the simulation here for
   * the same reason the door leaf does.
   *
   * ⚠ CONSEQUENCE, FLAGGED: a moving rat is a moving TARGET. Eating one now means leading it,
   * which is a real change to a mechanic that was a standing shot. If that reads as fiddly the
   * lever is `RAT_SPEED_M_PER_S`, not the interaction range.
   */
  private wanderRats(s: GameState, dt: number): void {
    const rats = s.rats ?? [];
    if (rats.length === 0) return;
    const secs = dt / 1000;
    const maxStep = RAT_ACCEL_M_PER_S2 * secs; // speed change available this frame
    for (const r of rats) {
      const home = RAT_HOMES[r.home ?? 0] ?? RAT_HOMES[0];
      const x0 = home.x0 + RAT_ROAM_INSET;
      const x1 = home.x1 - RAT_ROAM_INSET;
      const z0 = home.z0 + RAT_ROAM_INSET;
      const z1 = home.z1 - RAT_ROAM_INSET;

      // ⚠ A target is picked AWAY from the rat, at least `RAT_DART_MIN_M`. Picking uniformly was
      // the twitch: a target 0.3 m off is a half-second dart followed by a pause, and at a 400 ms
      // floor that is a 2.5 Hz vibration. Few tries and then accept whatever came up, because a
      // rect smaller than the minimum distance has no legal target and a rejection loop would
      // spin here forever.
      if (r.tx === undefined || r.tz === undefined) {
        let bx = r.x;
        let bz = r.z;
        let bestD = -1;
        for (let tries = 0; tries < 4; tries += 1) {
          const cx = x0 + Math.random() * Math.max(0.01, x1 - x0);
          const cz = z0 + Math.random() * Math.max(0.01, z1 - z0);
          const cd = Math.hypot(cx - r.x, cz - r.z);
          if (cd > bestD) {
            bestD = cd;
            bx = cx;
            bz = cz;
          }
          if (cd >= RAT_DART_MIN_M) break;
        }
        r.tx = bx;
        r.tz = bz;
        r.waitMs = inRange(RAT_PAUSE_MS);
      }

      const waiting = (r.waitMs ?? 0) > 0;
      if (waiting) {
        r.waitMs = (r.waitMs ?? 0) - dt;
        // ⚠ Braking, not freezing. A rat that stops instantly at the end of a dart and starts
        // instantly at the next one is the whole "decimated" complaint; the pause is still a real
        // pause, it is just decelerated into.
        r.sp = Math.max(0, (r.sp ?? 0) - maxStep);
        if ((r.sp ?? 0) > 0.001) {
          // Keep gliding on the heading it already had, so the stop lands where the body is
          // pointing rather than at a right angle to it.
          const hd = r.hd ?? 0;
          r.x += Math.cos(hd) * r.sp * secs;
          r.z += -Math.sin(hd) * r.sp * secs;
        }
        continue;
      }

      const dx = r.tx - r.x;
      const dz = r.tz - r.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-4) {
        // Arrived. Clear the target so the next frame picks a fresh one — a rat that kept it
        // would stand here forever, and one that re-used it would oscillate between two points.
        r.tx = undefined;
        r.tz = undefined;
        r.waitMs = inRange(RAT_PAUSE_MS);
        continue;
      }

      // Heading, and whether this frame can reach the target. The turn itself is eased in the
      // RENDERER (it owns the mesh); the engine only needs the direction to travel in.
      const wantHd = Math.atan2(-dz, dx);
      r.hd = wantHd;
      const arrive = Math.min(1, d / RAT_DART_MIN_M); // ease off near the target
      const wantSpeed = RAT_SPEED_M_PER_S * Math.max(RAT_ARRIVE_FLOOR, arrive);
      r.sp = Math.min(wantSpeed, (r.sp ?? 0) + maxStep);

      const step = r.sp * secs;
      if (d <= step) {
        r.x = r.tx;
        r.z = r.tz;
        r.sp = 0;
        r.tx = undefined;
        r.tz = undefined;
        r.waitMs = inRange(RAT_PAUSE_MS);
      } else {
        r.x += Math.cos(wantHd) * step;
        r.z += -Math.sin(wantHd) * step;
      }
    }
  }

  private syncRats(s: GameState): void {
    // ⚠ Gated on the player having OPENED one of the three rooms, not on a room being UNLOCKED
    // (T74). This used to count `roomThresholds` against `lockedRooms()` and read "at least one
    // door has opened" from that — but a room unlocks the moment savings crosses its rung, which
    // happens at the desk while the player is looking at a chart. The rats could therefore already
    // be running before the player had ever walked into a locked room, and the reveal the beat is
    // built around had already happened off-screen.
    //
    // The latch is STORED rather than derived because a door can be shut again: `state.doors` is a
    // mirror of what is open NOW, and "has this ever been opened" is a different question. It is
    // set in the `doorOpened` case, which is the only path that knows a door swung.
    if (!s.ratsUnleashed) return;
    const rats = (s.rats ??= []);
    const frac = this.filthFrac(s);
    // Two rats on a clean-ish building, up to six in a filthy one. Filth buys rats faster, not
    // more rats forever — the cap is what keeps the loop from ending the game.
    const want = Math.min(RAT_MAX, 2 + Math.floor(frac * (RAT_MAX - 2)));
    // ⚠ THE FIRST BATCH COMES OUT OF THE ROOM WHOSE DOOR WAS OPENED (T74). Everything before this
    // picked a home at random across the dock and the work room whatever door had swung, so a
    // player who opened Storage and watched the camera pan down saw an empty room — the gate named
    // a room and the rats ignored it.
    //
    // Only the FIRST batch. Beyond that the building is being lived in, and six rats all in one
    // locked room would read as a set piece rather than an infestation; the spread across all five
    // homes is the older behaviour and it is still right once the reveal is over.
    const originHome = s.ratsOriginHome;
    while (rats.length < want) {
      const revealing = rats.length < 2;
      const home =
        revealing && originHome !== undefined && RAT_HOMES[originHome]
          ? originHome
          : Math.floor(Math.random() * RAT_HOMES.length);
      const hr = RAT_HOMES[home];
      rats.push({
        id: `rat-${rats.length}-${Math.floor(Math.random() * 1e6)}`,
        x: hr.x0 + RAT_ROAM_INSET + Math.random() * (hr.x1 - hr.x0 - 2 * RAT_ROAM_INSET),
        z: hr.z0 + RAT_ROAM_INSET + Math.random() * (hr.z1 - hr.z0 - 2 * RAT_ROAM_INSET),
        bornMs: s.elapsedMs,
        home,
      });
    }
    // Droppings. The interval SHORTENS as the room gets filthier (req. 5), down to a fifth of the
    // base cadence at maximum filth.
    const interval = RAT_DROP_MS * (1 - 0.8 * frac);
    for (const r of rats) {
      const from = r.lastDropMs ?? r.bornMs;
      if (s.elapsedMs - from < interval) continue;
      r.lastDropMs = s.elapsedMs;
      s.trash.push({
        id: `rat-drop-${r.id}-${Math.floor(Math.random() * 1e6)}`,
        x: r.x + (Math.random() - 0.5) * 1.5,
        z: r.z + (Math.random() - 0.5) * 1.5,
        kind: 'droppings',
      });
    }
  }

  /**
   * T68 req. 4 — the 0..1 filth reading EVERY consumer shares: the delirium ramp and the HUD's
   * meter. One method, so what the player sees and what the engine feels cannot drift apart — the
   * same rule that put FILTH_MAX in one place in T67.
   *
   * The meter pegs at FILTH_BAD_DENSITY while `filthDensity` itself keeps climbing. That asymmetry
   * is the ruling: the bar shows an arbitrary "bad" threshold, the simulation does not cap.
   */
  filthFrac(s: GameState): number {
    return Math.min(1, this.filthDensity(s) / FILTH_BAD_DENSITY);
  }


  /**
   * T68 req. 4 (settled) — filth is a DENSITY over the whole map, not a count against a ceiling.
   *
   * What counts: every trash item, every gun, and every rat — EXCEPT anything on the sale floor
   * (the staging area IS the sale floor, so a staged gun has left the dirty part of the building)
   * and except holsters, which are equipment rather than mess.
   *
   * Two consequences worth stating rather than discovering later:
   * 1. **Shipping is cleaning.** Staged guns stop counting, so the daily settlement is the single
   *    biggest filth drop in the game. That falls out of the geometry, not from a rule added for it.
   * 2. **"Averaged across the whole map" is the user's wording and it is ONE number.** A filthy
   *    corner and a clean one average out, so the player cannot fix one room and watch the bar
   *    move much. Recorded as a choice.
   *
   * UNBOUNDED, as ruled — nothing here clamps. The clamp lives in `filthFrac`.
   */
  /**
   * The lines the book currently offers for `gun`, in display order. ONE entry at delirium tier 0,
   * always the correct one; `1 + tier` above it, of which exactly one is correct.
   *
   * ⚠ ORDER IS PART OF THE ANSWER and is re-derived from a seed that changes on the jitter
   * re-roll, so the correct line MOVES as well as being joined by decoys. A view that caches the
   * list across frames will show a page that no longer matches `logGun`'s idea of it.
   *
   * Deterministic per (gun, re-roll) rather than random per call: the view draws this every frame
   * and a fresh shuffle each frame would be unreadable noise instead of a page.
   */
  logOptions(gun: Gun): { entry: number; label: string; correct: boolean }[] {
    const s = this.state;
    const book = s.logbook;
    const tier = s.delirium?.tier ?? 0;
    const count = book?.found ? 1 + Math.max(0, tier) : 1;
    // ⚠ Seeded off `page`, NOT off `jitterMs` — the sawtooth resets to 0 each re-roll, so anything
    // derived from it recycles through the same arrangements, and read as an integer while it climbs
    // it reshuffles the page every single frame.
    const seed = (book?.page ?? 0) | 0;
    // ⚠ Seeded off the jitter counter and the gun, NOT off `Math.random()`. The view draws this
    // list every frame, so a fresh shuffle per call would be unreadable noise; and a constant seed
    // would make the "jitter" a fixed permutation the player could simply learn. This gives the
    // first and the second: one stable page per re-roll, a different page each re-roll.
    let seedState = (seed ^ (gun.id.length * 2654435761)) >>> 0;
    if (seedState === 0) seedState = 0x9e3779b9;
    // ⚠ xorshift32, NOT an LCG. The first pass used `seed * 1103515245 + 12345` and its shuffle was
    // measurably broken: over twelve generations the correct line visited only TWO of three
    // positions, so a decoy sitting at the third could never become right and a player who learned
    // that position was never wrong. An LCG's low bits are short-cycle and `& 0x7fffffff` truncates
    // further; xorshift mixes all 32 bits per step.
    //
    // Declared AFTER its seed and BEFORE any call, so nothing reads it in its TDZ.
    const pick = (n: number) => {
      seedState ^= seedState << 13;
      seedState ^= seedState >>> 17;
      seedState ^= seedState << 5;
      seedState >>>= 0;
      return seedState % n;
    };

    const correctLabel = gun.name;
    const decoys: string[] = [];
    for (let i = 0; i < count - 1; i++) {
      decoys.push(LOG_DECOY_LABELS[(pick(LOG_DECOY_LABELS.length) + i) % LOG_DECOY_LABELS.length]);
    }
    const all = [correctLabel, ...decoys];
    // Fisher-Yates on the seeded generator: which line is correct is a function of the re-roll.
    for (let i = all.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [all[i], all[j]] = [all[j], all[i]];
    }
    return all.map((label, entry) => ({ entry, label, correct: label === correctLabel }));
  }

  /**
   * Non-compliance since `sinceMs`, split the way the fine is. `handled` counts every gun that
   * has been through the building in the window; the other two are the failures.
   *
   * ⚠ A gun still sitting ON THE FLOOR is not handled — only one that has been sold or staged.
   * Counting stock as missing would make the fine grow merely because the player is slow, which
   * is the opposite of the incentive.
   */
  logCompliance(sinceMs: number): { handled: number; missing: number; incorrect: number; proper: number } {
    const s = this.state;
    let handled = 0;
    let missing = 0;
    let incorrect = 0;
    let proper = 0;
    for (const g of s.guns) {
      if (!g.pickedUp) continue;
      // ⚠ A gun with no `soldAtMs` is SKIPPED, not defaulted to 0. Defaulting would fold the
      // entire pre-discovery run into every window, which is the exact unfairness T75 §3 rules out.
      if (g.soldAtMs === undefined || g.soldAtMs < sinceMs) continue;
      handled++;
      if (g.loggedOut) proper++;
      else if (g.logged) incorrect++;
      else missing++;
    }
    return { handled, missing, incorrect, proper };
  }

  /**
   * Non-compliance over the WHOLE run. ⚠ This is the figure the ATF CHARGES (T75 §7a, 2026-12-27);
   * it used to be `logCompliance(logbook.foundAtMs)`, which excluded everything before discovery.
   *
   * It is kept as its own method rather than inlined because the two windows are still worth being
   * able to measure apart, and a test holds both so nobody collapses them: the discovery window is
   * the diagnostic that answers "is the player improving since they learned about the book", and a
   * session-start fine alone cannot answer that. What changed is which one becomes a letter.
   */
  logComplianceAll(): { handled: number; missing: number; incorrect: number; proper: number } {
    return this.logCompliance(Number.NEGATIVE_INFINITY);
  }

  /** `year * 12 + month` — a month identity with no Date arithmetic at the call site. */
  private monthKey(d: Date): number {
    return d.getFullYear() * 12 + d.getMonth();
  }

  /**
   * DISARM the ATF audit until the player has opened Storage, then arm it a month out. This is
   * `syncBillGate` with a different key, and it is the same trick for the same reason: a schedule
   * that exists in the catalog starts ARMED, and an armed audit would fine a player who has never
   * been told there is a book. Disarming rather than blocking at fire time matters here more than
   * it does for the rent, because a blocked audit still consumes its occurrence.
   *
   * ⚠ Idempotent, and called every tick from `tick()` as well as from the door that sets the
   * anchor: a loaded save can hold an anchor with the schedule still disarmed, and a guard that
   * only runs on the writer's own path does not cover the load path.
   */
  /**
   * ⚠ EVERY GATE, AFTER EVERY SYNC (2026-12-30). `scheduler.sync()` ARMS every def it adds with
   * its next natural fire time, and each gate below only fills in an entry that is already
   * `!Number.isFinite` — so a sync that is not followed by a gate sync leaves a gated event live
   * with a date the player has not earned.
   *
   * That is not theoretical. The constructor disarmed the audit by hand for exactly this reason,
   * and `newGame` then replaced the state and re-synced WITHOUT re-gating: a fresh run held a
   * finite audit date from tick zero and would have been assessed before the player had ever seen
   * a log book. The only other disarm was in `tick()`, which is gated on `deskLive` — so on a run
   * that had not listed an asset yet, nothing disarmed it at all. Measured: `logbookAnchorMs`
   * `undefined` with `atf-audit` armed at Feb 02.
   *
   * One call, after every sync, rather than a gate per sync site: the bug was never a missing
   * gate, it was a gate that had to be remembered at three call sites.
   */
  private syncEventGates(): void {
    this.syncBillGate();
    this.syncAtfGate();
    this.syncSupplyGates();
  }

  /**
   * Arm a supply invoice a month after its room was first opened, and keep it disarmed until then.
   * Idempotent, and called from every gate sync — the same shape as `syncAtfGate`, for the same
   * reason: a loaded save can arrive with a latch set and the schedule still disarmed.
   */
  private syncSupplyGates(): void {
    for (const [room, evId] of Object.entries(SUPPLY_ROOM_EVENTS)) {
      const entry = this.state.scheduled.find(e => e.id === evId);
      if (!entry) {
        // ⚠ Loud, not silent. `SUPPLY_ROOM_EVENTS` names a content id, and content can be renamed;
        // a missing entry otherwise means the door latch sets forever and no invoice ever arrives,
        // which reads as "the billing is broken" rather than as "the id moved".
        console.warn(`[jared-sim] events.json: no event "${evId}" for the ${room} supply bill`);
        continue;
      }
      const openedAt = this.state.supplyRooms?.[room];
      if (openedAt === undefined) {
        entry.nextFireMs = Infinity;      // room never entered — nothing to bill for
        continue;
      }
      // Once it has fired the schedule is live and left alone, so this never resurrects a stopped
      // bill — the same condition the rent and ATF gates use.
      if (entry.occurrences === 0 && !Number.isFinite(entry.nextFireMs)) {
        const def = EVENTS.find(e => e.id === evId);
        entry.nextFireMs = def?.schedule.cron
          ? this.scheduler.nextFire(def, openedAt + SUPPLY_GRACE_DAYS * GAME_DAY_MS)
          : openedAt + SUPPLY_GRACE_DAYS * GAME_DAY_MS;
      }
    }
  }

  private syncAtfGate(): void {
    const event = ATF_EVENT;
    if (!event) return;
    const entry = this.state.scheduled.find(e => e.id === event.id);
    if (!entry) return;
    const anchor = this.state.logbookAnchorMs;
    if (anchor === undefined) {
      entry.nextFireMs = Infinity;
      return;
    }
    // Once anything has fired the schedule is live and left alone, so this never resurrects a
    // stopped audit -- the same condition the rent gate uses.
    if (entry.occurrences === 0 && !Number.isFinite(entry.nextFireMs)) {
      entry.nextFireMs = this.armAtfSchedule(anchor);
    }
  }

  /**
   * When the audit first fires, given the elapsed-ms Storage was opened at.
   *
   * A month of grace, then the first business day of a month after that -- the rent's rule with
   * `businessDay` on top. Open Storage on 5 January and the first audit is 3 February (the 1st is a
   * Saturday); open it on 20 January and it is 2 February; the grace floor is what stops a player
   * who opens Storage on the 2nd from being audited on the 3rd for two days of work.
   */
  private armAtfSchedule(armedAt: number): number {
    const event = ATF_EVENT!;
    const sch = event.schedule;
    if (sch.cron) {
      return this.scheduler.nextFire(event, armedAt, {
        notBeforeMs: armedAt + BILL_FIRST_GRACE_DAYS * GAME_DAY_MS,
      });
    }
    return armedAt + (sch.afterMs ?? sch.everyMs ?? 0);
  }

  filthDensity(s: GameState): number {
    let items = 0;
    for (const t of s.trash) if (!inRect(OUTGOING_ZONE, t.x, t.z)) items += 1;
    for (const g of s.guns) {
      if (g.staged) continue;
      if (!inRect(OUTGOING_ZONE, g.x, g.z)) items += 1;
    }
    for (const r of s.rats ?? []) if (!inRect(OUTGOING_ZONE, r.x, r.z)) items += 1;
    return items / FILTH_AREA_M2;
  }

  /**
   * Move the consumable band and re-derive what it does to the level. Both consumables go through
   * here, because the arithmetic they need is the arithmetic the ramp also needs.
   *
   * ⚠ They CANNOT write `d.level` and be done: `rampDelirium` owns that field and recomputes it
   * every tick. Measured before this existed -- a holster took the bar 0.500 -> 0.350 and the next
   * tick restored 0.000, so the relief was real for one frame and then gone. `spend` is the part
   * the ramp reads, so it is the part that has to carry the effect.
   */
  private applySpend(d: Delirium, steps: number): void {
    const delta = stepFrac(steps);
    d.spend = Math.max(-DELIRIUM_SPEND_BAND, Math.min(DELIRIUM_SPEND_BAND, (d.spend ?? 0) + delta));
    // The level moves immediately so the HUD is honest on THIS frame rather than one tick behind;
    // the ramp re-derives the same figure from `spend` and that is the one that survives.
    d.level = Math.min(1, Math.max(0, d.level + delta));
    d.tier = this.tierOf(d.level);
  }

  /**
   * Level → tier, in ONE place. Four call sites used to carry this arithmetic
   * (`ceil(level * TIERS)` clamped to 0..4) and each one had to be right; the first version of the
   * ramp additionally clamped the floor to 1, which parked a tier-1 effect on a clean, well-rested
   * player forever. `ceil(0 * 4)` is already 0 — the clamp was fighting the arithmetic.
   *
   * 0..4, and tier 0 is NOT reserved for the gate: a player who cleans the floor and sleeps has to
   * be able to come back to it, or the tier sticks.
   */
  /**
   * T78 — "can the player see this room right now?", injected by the warehouse component from
   * the renderer. The engine has no scene, so it cannot answer this itself.
   *
   * ⚠ Absent means UNKNOWN, and unknown is treated as VISIBLE by `roomVisible`'s fail-safe, so an
   * unwired build simply never swaps rather than swapping blind.
   */
  roomVis: ((name: string) => boolean) | null = null;
  /**
   * T78 — "may these two rooms exchange places?", injected from the renderer.
   *
   * ⚠ Without this the engine and the renderer disagree about what is possible, and the engine reports
   * success for swaps the geometry refuses. That disagreement WAS the "nothing happens" bug: the button
   * said `Swapped Storage ↔ Loading Dock: 34 guns moved` and the renderer turned around and refused it.
   *
   * Absent means the engine falls back to its own geometric guess, which admits more pairs than the map
   * can carry.
   */
  roomCanSwap: ((a: string, b: string) => boolean) | null = null;

  private tierOf(level: number): number {
    return level <= 0 ? 0 : Math.min(DELIRIUM_TIERS, Math.ceil(level * DELIRIUM_TIERS));
  }

  private rampDelirium(dt: number): void {
    const s = this.state;
    if (!s || s.phase === 'menu' || s.phase === 'gameover') return;
    // THE GATE. Before the first kick there is no delirium at all — no ramp, no bar, no effects.
    // ⚠ The FIELD, not the rule flag. There are two things called `warehouseUnlocked` in this
    // engine: `state.warehouseUnlocked` (the real boolean, and what `goToWarehouse` gates on)
    // and `state.flags['warehouseUnlocked']` (a rule-trigger namespace entry raised by
    // `rules.raise({trigger:'flagSet', …})` for content conditions). The first version of this
    // gate read the FLAG, and the flag is only set on the `flagSet` path — so the debug unlock
    // and the unpayable-bill path, which write the field directly, left delirium permanently
    // inert. Two ways to say one thing is exactly the trap; read the one with a type on it.
    if (s.warehouseUnlocked !== true) return;
    const d = (s.delirium ??= { level: 0, tier: 0, sinceSleepMs: 0 });
    d.sinceSleepMs += dt;

    // A pinned level (debug) replaces the DERIVATION, not the system: the tier below is still
    // computed from whatever `level` is, effects are still drawn and dropped, and `sinceSleepMs`
    // still accrues — so releasing the pin resumes from a coherent state rather than a stale one.
    if (d.hold !== undefined) {
      d.level = Math.min(1, Math.max(0, d.hold));
    } else {
      // ⚠ THE AWAKE TERM KEYS OFF THE CLOCK, from 8pm — not off a 14-hour grace. The old shape
      // (`GRACE 14` / `FULL 40` game hours against a 24-hour day) meant the term contributed NOTHING
      // for the first 14 hours and only reached full at 40, so any session shorter than 14 game
      // hours was driven by filth alone and the awake ramp was invisible. That is not a milder
      // version of the design; it is the design not arriving. Now it builds across the night from
      // 20:00 and sleeps reset it.
      const now = this.inGameNow();
      const hourOfDay = now.getHours() + now.getMinutes() / 60;
      // ⚠ The night SPANS MIDNIGHT, so `hourOfDay >= 20` alone was wrong: at 02:00 the hour is 2,
      // the test fails, and the ramp falls back to zero — a delirium that resets every night at
      // midnight instead of building through it. Hours-since-20:00 taken modulo the day, gated to
      // the 10-hour night (20:00 → 06:00) so 19:00 does not read as 23 hours into it.
      const since8raw = ((hourOfDay - DELIRIUM_NIGHT_START_H) + 24) % 24;
      const since8pm = since8raw <= DELIRIUM_NIGHT_SPAN_H + 4 ? since8raw : 0;
      // Clamped by time since sleep so "until the user sleeps" holds: a player who slept two hours
      // ago cannot have banked four hours of night.
      const hoursAwake = d.sinceSleepMs / DELIRIUM_GAME_HOUR_MS;
      const nightH = Math.min(since8pm, hoursAwake);
      const wake = Math.min(1, Math.max(0, nightH / DELIRIUM_NIGHT_SPAN_H));
      // ⚠ THE FILTH TERM IS THE EXPOSURE FILTER, NOT THE METER (2026-12-31 ruling: "the magnitude of
      // the filth should drive the delirium speed generally, so it shouldn't matter where it starts").
      // The room's absolute reading is the DESTINATION; `d.filthExp` travels toward it and delirium
      // is weighted by where the travel has got to. Weighting the meter directly put the player at
      // 0.443 / TIER 2 the tick they stepped out of the Office, because the seeded stock already
      // reads 0.985 — the pressure arrived instead of building. See `DELIRIUM_FILTH_HALF_LIFE_MS`.
      //
      // ⚠ This is why `level` and the HUD's FILTH bar are NOT the same number, and they should not
      // be. One says "how dirty is this room", the other says "how much of it has soaked in". An
      // earlier pass made them the same figure on the argument that two readings of one fact could
      // drift; that was solving the wrong problem, and the drift it feared is the whole point.
      //
      // ⚠ The gate SURVIVES: `warehouseUnlocked` is an accounting event that fires at the desk, so
      // nothing counts before the player has ever stood in the room.
      const target = s.warehouseVisited ? this.filthFrac(s) : 0;
      const cur = d.filthExp ?? 0;
      // One-pole with the exact step for a variable dt. Written as `1 - exp` rather than `dt / TAU`
      // because the latter overshoots on a long frame and a stalled tab can hand us seconds.
      d.filthExp = cur + (target - cur) * (1 - Math.exp(-dt / (DELIRIUM_FILTH_HALF_LIFE_MS / Math.LN2)));
      // ⚠ The consumable band is a THIRD term, and it has to be read here rather than written to
      // `level` by the consumables themselves: this line runs every tick and would otherwise erase
      // them. See `Delirium.spend`.
      d.level = Math.min(1, Math.max(0,
        DELIRIUM_WAKE_WEIGHT * wake
          + DELIRIUM_FILTH_WEIGHT * (d.filthExp ?? 0)
          + (d.spend ?? 0)));
    }

    const tier = this.tierOf(d.level);
    d.tier = tier;

    // The continuous effect, derived from the level and nothing else. It ramps across tiers 1..4
    // rather than switching on at 1: §3a calls it "progressive", and a corruption that snapped on
    // would be a switch the player could learn to ignore.
    //
    // Computed from `level`, not from `tier`, so the four tier steps do not turn into four audible
    // jumps inside a bar that is drawn continuously.
    d.corrupt = Math.min(1, Math.max(0, (d.level - 1 / DELIRIUM_TIERS) / (1 - 1 / DELIRIUM_TIERS)));

    // A timed effect already running keeps running: it is counted down BEFORE anything is rolled,
    // and nothing new starts on top of it. One slot means one effect at a time, and the ordering
    // matters — rolling first would let a new burst overwrite the last one's remaining time and
    // every burst would look like it lasted exactly as long as its own roll said.
    if (d.fx) {
      d.fx.leftMs -= dt;
      if (d.fx.leftMs <= 0) {
        d.fx = undefined;
      } else if (d.fx.phaseLeftMs !== undefined) {
        // The strobe runs on the burst's own clock, so a paused world holds the picture it was on
        // rather than continuing to flash at something frozen.
        d.fx.phaseLeftMs -= dt;
        if (d.fx.phaseLeftMs <= 0) {
          d.fx.on = !d.fx.on;
          d.fx.phaseLeftMs = cgaPhaseMs(d.fx.on);
        }
      }
    }

    if (tier === 0) return;

    // Event effects. Rolled against real dt, every tick, at whatever the current tier makes them
    // worth — so an effect's own prevalence climbs with the bar and a long stay at tier 4 sees more
    // of them than a brief one, which is what "prevalence" is supposed to mean.
    const dtHours = dt / DELIRIUM_GAME_HOUR_MS;
    const prev = DELIRIUM_PREVALENCE[Math.min(tier, DELIRIUM_PREVALENCE.length) - 1];
    for (const e of DELIRIUM_EFFECTS) {
      if (e.kind !== 'event' || e.rate === undefined || e.tier > tier || d.fx) continue;
      // Poisson-ish: p = rate * dtHours, clamped. At 0.2/hour and a 60× clock a tick is nowhere
      // near the rate, so the clamp is a guard against a stalled frame, not part of the model.
      const p = Math.min(0.5, e.rate * prev * dtHours);
      if (!(p > 0) || Math.random() >= p) continue;
      if (e.dur) {
        // The upper bound carries the tier, which is where §3a's "mid-to-long" at tier 4 lives.
        const span = e.dur[1] - e.dur[0];
        d.fx = { id: e.id, leftMs: e.dur[0] + span * Math.random() * (tier - e.tier + 1) };
        if (e.flicker) {
          // Starts ON, and says so: the player has to be able to tell the effect began. A burst
          // that opens on a dark phase reads as nothing having happened for the first second.
          d.fx.on = true;
          d.fx.phaseLeftMs = cgaPhaseMs(true);
        }
      } else if (e.id === 'ding') {
        this.bus.emit({ type: 'sfx', name: 'ding' });
      }
    }

    this.rollDeliriumDoor(s, dt, tier);
    // ⚠ T78 IS ABANDONED — see `ROOM_SWAP_ENABLED`. Nothing below runs while it is false.
    if (ROOM_SWAP_ENABLED) {
      // T78 — the room swap. Same real-time cadence, but gated on whether the player can watch it.
    //
    // ⚠ The moved ids go out on the bus because the RENDERER owns the gun transforms: a body is built
    // once from `gun.x/gun.z` and is dynamic thereafter, so state is only ever a SEED. Moving the state
    // position without teleporting the body changed two numbers and nothing on screen — which is
    // exactly how this feature looked inert when it was first wired.
      const swap = rollRoomSwap(s, dt, tier, this.roomVis ?? null, this.roomCanSwap ?? null);
      if (swap) this.bus.emit({ type: 'deliriumRoomSwap', ids: swap.ids, rooms: swap.rooms });
    }
  }

  /**
   * A door swinging on its own. Deliberately NOT in `DELIRIUM_EFFECTS`.
   *
   * That table is a pool you draw from when crossing a tier, with one shared `d.fx` slot and a
   * Poisson rate per game hour. This effect wants the opposite of all three: it must be able to fire
   * repeatedly in a session, it must not compete with the CGA for the single slot, and its cadence is
   * a real-time gap because the thing being protected is "the player's attention", not a rate per
   * game hour. Folding it in would mean widening `fx` to a set and re-deriving a rate that the gap
   * already states.
   *
   * ⚠ **The gap is a floor, not a probability, and that is the point.** A rate can cluster — two
   * doors in four seconds reads as the building falling down. A cooldown cannot, so "it shouldn't
   * ever happen nonstop" is structural here rather than a number somebody has to keep checking.
   *
   * It does NOT take the `d.fx` slot, so a door can move during a CGA burst. That is intended: two
   * channels of the same hallucination overlapping is more convincing than either alone.
   */
  private rollDeliriumDoor(s: GameState, dt: number, tier: number): void {
    if (tier < 1) return;
    const d = s.delirium!;
    const gap = DELIRIUM_DOOR_GAP_MS[Math.min(tier, DELIRIUM_DOOR_GAP_MS.length - 1)];
    d.doorGapMs = Math.max(0, (d.doorGapMs ?? gap) - dt);
    if (d.doorGapMs > 0) return;
    // ⚠ JITTERED, and the first version was not. Re-arming to exactly `gap` made every interval
    // identical — a door on a metronome, every 150.000 s forever — which is the predictability the
    // text corruption had to be fixed for, arriving in a new place. The test caught it by reading
    // the gaps rather than counting them: eight bursts, every gap exactly 150000 ms.
    //
    // The floor survives the jitter: 0.75× is the shortest possible interval, so "never nonstop"
    // is still structural rather than probable. 0.75–1.5× keeps the mean near `gap` while making
    // the next one unguessable.
    d.doorGapMs = gap * (0.75 + Math.random() * 0.75);
    this.bus.emit({ type: 'deliriumDoor' });
  }

  private syncFinanceGate(): void {
    if (this.financeEarned()) this.setFlag('financeUnlocked');
  }

  /**
   * The largest order of `symbol` the account can carry RIGHT NOW — cash plus whatever the
   * margin leverage allows on top of it. Whole shares, 0 when the account cannot carry one.
   *
   * Uses PRE-trade equity, which is the same basis the leverage cap itself uses: buying swaps
   * cash for market value and leaves equity unchanged, so the cap does not shrink as the order
   * fills. Deriving the ceiling here rather than re-deriving it inside the buy case keeps the
   * clamp and the refusal reading one number — a view that computed its own would drift the
   * first time leverage moved.
   */
  buyCap(symbol: string): number {
    const s = this.state;
    const asset = s.assets.find(a => a.symbol === symbol);
    if (!asset || asset.price <= 0) return 0;
    // The borrowing leg counts only while the player is ALLOWED to borrow. This number is the
    // ceiling the clamp sizes an order against, so including leverage while the gate is shut
    // lets an oversized order sail past the clamp and then die at the borrowing gate — a
    // PERMISSION refusal standing in for a SIZE clamp. The player asks for 20 with cash for
    // 10 and is told about a locked feature instead of being handed the 10.
    const borrow = this.margin.unlocked ? MARGIN_LEVERAGE * this.equity() : 0;
    const room = s.accounts.cash + borrow - s.marginDebt;
    return Math.max(0, Math.floor(room / asset.price));
  }

  /** net account equity: cash − margin debt + net position market value */
  equity(): number {
    const s = this.state;
    let mv = 0;
    for (const pos of s.positions) {
      mv += pos.qty * this.assetPrice(pos.symbol);
    }
    return s.accounts.cash - s.marginDebt + mv;
  }

  private assetPrice(symbol: string): number {
    return this.state.assets.find(a => a.symbol === symbol)?.price ?? 0;
  }

  /**
   * Gross exposure: the absolute value of everything held, shorts counted the same way
   * as longs. This was computed inline inside updateMargin(); it is a method now because the
   * DOS desk needs the SAME number to draw a liquidation gauge from, and two copies of a
   * margin ratio diverge the first time one is retuned.
   */
  grossExposure(): number {
    let gross = 0;
    for (const p of this.state.positions) gross += Math.abs(p.qty) * this.assetPrice(p.symbol);
    return gross;
  }

  /**
   * How close the account is to having its positions closed out, for the STATUS gauge.
   *
   * DERIVED, never stored — the same rule as shortSell() and afterHours(). A stored ratio
   * survives into a save and then disagrees with the constants, which is how a retune of
   * MARGIN_MAINT_RATIO would quietly lock somebody out of trading.
   *
   * `frac` is 1.0 at or above the maintenance line and 0.0 at the liquidation line, so it
   * reads like the multiplier bar: FULL IS GOOD, and it spends as the account dies. It is
   * deliberately the distance BETWEEN the two published lines rather than a share of equity,
   * because the maintenance line is where the broker starts shouting and the liquidation
   * line is where the book gets sold — a gauge that started measuring at zero would sit
   * empty for the entire healthy range.
   *
   * `active` is false for a cash long-only account, which has no liquidation risk at all:
   * updateMargin() returns early without debt or shorts, so the machinery this describes
   * does not exist for that player and the row should not imply otherwise.
   */
  marginRisk(): { active: boolean; equity: number; gross: number; frac: number; called: boolean } {
    const s = this.state;
    const gross = this.grossExposure();
    const hasShorts = s.positions.some(p => p.qty < 0);
    const active = s.marginDebt > 0 || hasShorts;
    if (!active || gross <= 0) {
      return { active: false, equity: this.equity(), gross, frac: 1, called: !!s.marginCall };
    }
    const ratio = this.equity() / gross;
    const span = MARGIN_MAINT_RATIO - MARGIN_LIQ_RATIO;
    const frac = span > 0 ? (ratio - MARGIN_LIQ_RATIO) / span : 1;
    return {
      active: true,
      equity: this.equity(),
      gross,
      frac: Math.max(0, Math.min(1, frac)),
      called: !!s.marginCall,
    };
  }

  /**
   * Raise `marginStarted` on the moment margin machinery first EXISTS — the instant the LIQ bar
   * has something to measure.
   *
   * This is the earliest honest moment to warn. The margin call itself is too late by design: by
   * the time the broker calls, the position is already being closed out, so the warning has no
   * decision attached to it. Here the player has bought on margin, the gauge has appeared, and
   * nothing has been taken yet — the warning is still actionable.
   *
   * A TRANSITION rather than "while active", so the trigger means an event and not a state.
   * Reset on the way out, so a player who de-levers and leverages up again is met by the trigger
   * again; the rule carrying it is `once: true`, so they are only ever *shown* the card once,
   * and the fire state is persisted like every other once-only rule.
   *
   * Deliberately NOT a state field: it is a fact about the rules bus, the save already carries
   * which once-only rules have fired, and a second copy of that fact is one that can disagree.
   */
  /**
   * Raise `debtAffordable` on the moment liquid cash first covers the back rent — the instant
   * the debt stops being a fact about the past and becomes something the player can ACT on.
   *
   * Deliberately the moment of ABILITY, not of payment. Paying it is a `cashOut` into savings,
   * and `creditSavings` already toasts when that crossing lands; a card there would be news
   * after the decision. Here the player can see the number they need, and FINANCE is the next
   * thing worth doing, so the card can point at a key.
   *
   * Keyed on `liquid`, the same getter the back-rent gate and `financeOpen` read, rather than
   * on brokerage alone: "can I pay this" is a question about liquid cash, and a second
   * definition of the threshold is one that can disagree with the gate it is announcing.
   *
   * A TRANSITION with the latch reset on the way out, exactly as `marginStarted` is — the
   * trigger means an event, and `once: true` on the rule is what makes the card appear once.
   */
  private syncDebtGoal(): void {
    const s = this.state;
    const affordable = this.liquid >= STARTING_DEBT;
    if (affordable && !this.debtGoalSeen) {
      this.debtGoalSeen = true;
      this.rules.raise({ trigger: 'debtAffordable' });
    } else if (!affordable) {
      this.debtGoalSeen = false;
    }
  }

  /** See `syncDebtGoal`. Session state, not save state: the save records which once-only
   *  rules fired, and a second copy of that fact is one that can disagree with the first. */
  private debtGoalSeen = false;

  private syncMarginStarted(active: boolean): void {
    if (active && !this.marginStartedSeen) {
      this.marginStartedSeen = true;
      this.rules.raise({ trigger: 'marginStarted' });
    } else if (!active) {
      this.marginStartedSeen = false;
    }
  }

  /** margin interest, maintenance check, and forced liquidation — runs after price updates */
  /**
   * The landlord's grace period, expressed as mechanics instead of prose: while the
   * back-rent deficit stands, the rent schedule is DISARMED (nextFireMs = Infinity) so the
   * bill never fires and never escalates. Banking past zero arms it with the normal
   * first-fire delay, which is what starts the economy running.
   *
   * Disarming rather than blocking-at-fire-time matters: a bill allowed to fire and be
   * waived would eat its waiver and reset the amount, and the catch-up guard would keep
   * re-entering. There is no rent to collect from someone who hasn't started paying rent.
   *
   * Savings has exactly one write path (cashOut), so this only has to run there plus at
   * the two arm points — no polling needed to notice the crossing.
   */
  private syncBillGate(): void {
    if (!BILL_EVENT) return;
    const s = this.state;
    const entry = s.scheduled.find(e => e.id === BILL_EVENT.id);
    if (!entry) return;
    if (s.accounts.savings < 0) {
      entry.nextFireMs = Infinity;
      return;
    }
    // Gate just opened and nothing has fired yet: arm it. Once occurrences > 0 the
    // schedule is live and left alone, so this never resurrects a stopped bill.
    if (entry.occurrences === 0 && !Number.isFinite(entry.nextFireMs)) {
      entry.nextFireMs = this.armBillSchedule(s.elapsedMs);
    }
  }

  /**
   * When the rent schedule first fires, given the elapsed-ms it was armed at.
   *
   * An INTERVAL schedule is arithmetic: `afterMs` later. A CALENDAR schedule is not — the next
   * 1st could be tomorrow — so it goes through the scheduler, which owns the date math. Both paths
   * are here rather than in the scheduler because WHICH bill gets which rule is the engine's call,
   * not the catalog's.
   *
   * ⚠ THE FIRST RENT IS THE NEXT 1ST, WITH NO GRACE (2026-12-30 ruling: "if the date is less than
   * the 15th, just schedule it for the next first. it should show up immediately").
   *
   * This used to floor the first fire a month out (`BILL_FIRST_GRACE_DAYS = 30`) and THEN take the
   * next 1st, which stacked: armed on 5 January, grace reached 4 February, the next 1st was 1 March —
   * **55 game days**, about half a day of real play, before the landlord collected anything. The row
   * could only ever have said "54D 21H", which is indistinguishable from not being scheduled.
   *
   * ⚠ The grace constant is KEPT and still governs the ATF audit (`armAtfSchedule`). That one has a
   * reason rent does not: an audit is assessed on the log book, and a player who opens Storage on
   * the 2nd should not be fined on the 3rd for two days of work. Rent is the economy starting to run,
   * and a month of silence at the start is not grace, it is an absent landlord.
   */
  private armBillSchedule(armedAt: number): number {
    const sch = BILL_EVENT!.schedule;
    if (sch.cron) {
      // No `notBeforeMs`: the scheduler's own cron answers "the next 1st at 09:00 after now",
      // which is at most a month away and is the date the player can see on the calendar.
      return this.scheduler.nextFire(BILL_EVENT!, armedAt);
    }
    return armedAt + (sch.afterMs ?? sch.everyMs ?? 0);
  }

  private updateMargin(): void {
    const s = this.state;
    const hasShorts = s.positions.some(p => p.qty < 0);
    this.syncMarginStarted(s.marginDebt > 0 || hasShorts);
    if (s.marginDebt <= 0 && !hasShorts) {
      s.marginCall = false;
      return;
    }
    if (s.marginDebt > 0) s.marginDebt *= 1 + MARGIN_RATE_PER_TICK;

    // The gauge on the desk reads grossExposure(), which is the one definition of this
    // number; an inline copy here would drift the first time it is retuned, and the two
    // would then disagree about whether the player is being liquidated.
    const gross = this.grossExposure();
    if (gross <= 0) {
      s.marginCall = false;
      return;
    }
    const eq = this.equity();
    if (eq < MARGIN_LIQ_RATIO * gross) {
      // liquidation executes in the regular session only — after-hours breaches
      // hold the call (interest still accrues) and the open is the reckoning
      if (this.session() === 'regular') {
        this.forceLiquidate('maintenance breach');
      } else if (!s.marginCall) {
        s.marginCall = true;
        this.toast(
          '⚠️ MARGIN CALL — below the liquidation line. The broker will close you out at the next market open. Deposit funds now.',
          'margin',
        );
      }
    } else if (eq < MARGIN_MAINT_RATIO * gross) {
      if (!s.marginCall) {
        s.marginCall = true;
        this.toast('⚠️ MARGIN CALL — equity too low. Deposit funds or your positions get liquidated.', 'margin');
      }
    } else {
      s.marginCall = false;
    }
  }

  /** broker closes everything at market; proceeds settle against margin debt */
  private forceLiquidate(reason: string): void {
    const s = this.state;
    const before = s.realizedPnl;
    for (const pos of s.positions) {
      const price = this.assetPrice(pos.symbol);
      // signed: longs collect proceeds, shorts pay buy-back cost
      s.realizedPnl += (price - pos.avgCost) * pos.qty;
      // ⚠ SIGNED on purpose. A short's buy-back is a DEBIT and `credit()` passes debits straight
      // through; routing it here rather than only at the positive sites is what keeps "every credit
      // goes through one door" true instead of "every door someone remembered".
      this.credit('earnings', price * pos.qty, 'forced liquidation');
    }
    // The notice the desk draws in place of the positions that just went away: what
    // happened, why, and what it cost. Recorded on state so a reload does not erase the
    // only explanation of an empty book.
    s.lastLiquidation = {
      reason,
      atMs: s.elapsedMs,
      realized: s.realizedPnl - before,
    };
    s.positions = [];
    const repay = Math.min(s.marginDebt, Math.max(0, s.accounts.cash));
    s.marginDebt -= repay;
    s.accounts.cash -= repay;
    s.marginCall = false;
    this.toast(`🔨 FORCED LIQUIDATION (${reason}) — all positions closed at market.`, 'margin');
    // Raised here, after the positions and margin are already settled: the rules read state, and
    // the state this card explains is the state just made.
    //
    // (This used to say "BEFORE checkKick", because the kick could move the player to the
    // warehouse and a card raised after it would describe a phase that had already changed.
    // The broke kick is gone — `firstRegularClose` is the onboarding reveal and `unpayableBill`
    // the fail route — so the ordering note described a race that no longer exists.)
    // No payload: the card is static prose (`modals.json` carries no tokens), so the reason is
    // already in the toast and the STATUS box. A trigger that carried a field no rule could
    // match on would only be a second place for the wording to live.
    this.rules.raise({ trigger: 'liquidated' });
  }

  // ---- simulation tick (driven by GameClock) ----

  private tick(dt: number): void {
    const s = this.state;
    // Mail delays are pumped here, ABOVE every gate, and they run on wall-clock dt.
    //
    // Both halves matter. The intro arrives while the game clock is frozen (the deskLive
    // gate below), so anything scheduled on game time would never fire — the same trap
    // that silently stopped autosave during onboarding. And `pendingMail` has to drain
    // even in a phase that skips the simulation, or a queued letter is stranded.
    this.pumpMail(dt);
    if (s.phase === 'menu' || s.phase === 'gameover' || s.phase === 'credits') return;
    // Onboarding gate: the clock does not run until the player has actually chosen a
    // first asset. Onboarding time is unbounded by nature (a reader reads slowly, and
    // choosing a first asset is the whole decision), so billing and market time must
    // not accrue against it. docs/event-system.md §10, DESIGN.md §4.8.
    if (!this.deskLive) return;

    // A modal the game raised holds the clock. A card is an invitation to stop and read, and a
    // clock that keeps running under it charges the player for reading — the liquidation card
    // asks them to understand a loss while the market moves on the book that caused it.
    //
    // ABOVE the multiplier drain as well as above the simulation, so neither clock runs: the bar
    // is real time and would otherwise bleed away while the player is reading a card the game
    // itself put in front of them.
    //
    // ⚠ This is a hard gate on engine state, so every view that can be on screen when a modal
    // is up has to DRAW it and offer a way down. A view that ignores `state.modal` freezes the
    // game with no visible cause — the DOS view reads it through `activeNote`, the warehouse
    // through its own card path.
    if (s.modal) return;

    // The performance bar drains on REAL time, and that is why this sits above the
    // time-scale multiply rather than below it. It is a rhythm mechanic about how
    // consistently the player is trading; at INGAME_SPEED 60 a 15-second GAME window is a
    // quarter of a real second, which is not a window a hand can act in. Below the gate too:
    // a bar should not bleed away while the desk is not live or the player is in a menu.
    // The hold first: while it runs, the bar stands still. It is the same real-time clock as
    // the drain (both above the time-scale multiply) so a debug time-scale change moves the
    // grace and the bleed together rather than letting one outrun the other.
    const m = s.multiplier;
    if (m.hold > 0) {
      m.hold = Math.max(0, m.hold - dt);
    } else if (m.bar > 0) {
      m.bar = Math.max(0, m.bar - dt / MULT_BAR_MS);
    }

    // debug time scaling — everything downstream (rust, bills, market, autosave) runs faster/slower
    // ⚠ THE LOG BOOK'S DECOY RE-ROLL (T75), and it is ABOVE the time-scale multiply on purpose: the
    // jitter is a thing a HAND does. At the debug 20x a 2.5 s page turn would become 125 ms, which
    // is not a page a player can read — so this runs on the same real-time clock as the multiplier
    // bar's drain and the hold, and a time-scale change moves both rather than one of them.
    {
      const book = s.logbook;
      if (book?.found) {
        book.jitterMs += dt;
        if (book.jitterMs >= LOG_JITTER_MS) {
          book.jitterMs -= LOG_JITTER_MS;
          // ⚠ THE RE-ROLL IS THE COUNTER, not the sawtooth. See LogBook.page.
          book.page += 1;
        }
      }
    }

    dt *= s.timeScale;

    s.elapsedMs += dt;

    // ⚠ All the gates, not just the ATF's (2026-12-30). The anchors are latches and a loaded save
    // can arrive with one set and the schedule still disarmed — but the same is true of savings for
    // the rent and of each supply room, and a gate that only runs on its own writer's path does
    // not cover the load path. See `syncEventGates`.
    this.syncEventGates();

    // daily auction settlement (T03) — staged guns sell, payment lands here. SETTLEMENT_HOUR
    // is 20:00; it was 18:00 until 2026-12-22. Runs BEFORE the shipment gate below, so on the
    // evening tick the batch sells first and the next morning's crate is a separate event.
    const now = this.inGameNow();
    const dayKey = isoDate(now);
    if (
      isBusinessDay(now) &&
      now.getHours() >= SETTLEMENT_HOUR &&
      s.lastSettledDay !== dayKey
    ) {
      this.settleAuction(dayKey);
    }

    // Weekly dividends — the market's LAST trading day, at the settlement hour, right after the
    // auction closes. Two of those three are load-bearing and both were chosen rather than
    // defaulted:
    //
    //   LAST TRADING DAY, not "Friday": a Friday-only gate loses the entire week's payment on a
    //   holiday Friday and tells the player nothing. `isLastTradingDayOfWeek` derives the week's
    //   end from the same `isBusinessDay` the rest of the calendar uses.
    //   SETTLEMENT_HOUR, not the 16:00 close: a dividend and the day's auction close are the same
    //   kind of event — the market shutting — and one beat is one toast instead of two events the
    //   player has to learn are different.
    if (
      isLastTradingDayOfWeek(now) &&
      now.getHours() >= SETTLEMENT_HOUR &&
      s.lastDividendDay !== dayKey
    ) {
      this.payDividends(dayKey);
    }

    // Shipments (T46 retool). While the OPENING STOCK is still on the floor the player is
    // already drowning, so deliveries TRICKLE — one crate every TRICKLE_DAYS, not daily.
    // Once that stock is cleared the normal daily cadence resumes (§4.2: the delivery is
    // the pressure, the out-settlement is the release).
    const stockLeft = startingStockLeft(s);
    // DELIVERY_HOUR is 08:00 — the morning. Twelve hours later SETTLEMENT_HOUR closes the
    // auction on whatever was staged, so a gun worked today sells tonight.
    const dueNow =
      isBusinessDay(now) && now.getHours() >= DELIVERY_HOUR && s.lastDeliveryDay !== dayKey;
    // ⚠ NO TOAST (2026-12-29, playtest: "remove the package delivery notification from the '>'
    // status bar in dos"). The crate is announced by the MAIL tab and nothing else. Two reasons it was
    // wrong here and not merely redundant: the status bar is the one channel the player reads while
    // WORKING, so a notification about a room they are not in interrupts the job it is interrupting
    // for; and the toast fires on the game clock, which runs in every phase, so it lands while the
    // player is at the desk and cannot be actioned — it is news with no possible response until
    // they walk back to the warehouse, by which point the line has scrolled.
    // The MAIL tab is the right home for it: it is a record you consult, and `email` mail is what
    // chimes the mailbox. The dock keeps its own `ding` — audible without looking at anything, which
    // is the one thing an inbox entry cannot do.
    // ⚠ THE HOLSTERS RESTOCK ON THE SAME BEAT AS THE CRATE (2026-12-29: "make sure the holsters are
    // similarly replenished"). They are the only relief valve on the delirium bar, so a run that
    // spent them all had no way back down except the cot — and the cot is in the warehouse, which
    // makes "sleep to clear delirium" and "collect holsters to clear delirium" the same errand.
    // Restored wholesale rather than trickled: there are four, they are found in a heap, and a
    // half-restocked heap reads as a bug. `collected` is the ONLY field that changes, so a holster
    // the player never touched keeps its identity and its position.
    // ⚠ THE DAY KEY IS STAMPED ONCE, FOR THE WHOLE BEAT, AND THE CRATE BRANCHES NEST INSIDE IT.
    // The first cut of the holster restock was a separate `if (dueNow)` above the two crate branches,
    // each of which stamped `lastDeliveryDay` itself — and there is a state where dueNow is true and
    // NEITHER crate branch fires (opening stock still on the floor on a non-trickle day), so the
    // holsters restocked, the key was never written, and the restock fired again on the NEXT TICK.
    // A once-a-day rule that lives outside the stamp that makes it once-a-day is not once a day.
    // Caught by the same-day negative control in test-delirium §12, not by the happy path.
    if (dueNow) {
      // ⚠ THE HOLSTERS RESTOCK ON THE SAME BEAT AS THE CRATE (2026-12-29: "make sure the holsters are
      // similarly replenished"). They are the only relief valve on the delirium bar, so a run that
      // spent them all had no way back down except the cot — and the cot is in the warehouse, which
      // makes "sleep to clear delirium" and "collect holsters to clear delirium" the same errand.
      // Restored wholesale rather than trickled: there are four, they are found in a heap, and a
      // half-restocked heap reads as a bug. `collected` is the ONLY field that changes, so a holster
      // the player never touched keeps its identity and its position.
      for (const h of s.holsters) h.collected = false;
      s.lastDeliveryDay = dayKey;
      if (!stockLeft) {
        const pkg = spawnDelivery(s);
        this.mail('delivery-full', { count: pkg.count });
        this.bus.emit({ type: 'sfx', name: 'ding' });
      } else if (dayIndex(now) % TRICKLE_DAYS === 0) {
        const pkg = spawnDelivery(s);
        this.mail('delivery-partial', { count: pkg.count });
        this.bus.emit({ type: 'sfx', name: 'ding' });
      }
    }

    // rust ticks everywhere, in every phase — time keeps running;
    // paused while a gun is carried, being handled, staged, or still packed (T04 tunes the rest)
    let rusted = false;
    for (const gun of s.guns) {
      if (gun.pickedUp || gun.carried || gun.staged || gun.packed) continue;
      if (growFoul(gun, dt, RUST_FULL_MS)) rusted = true;
    }

    // Delirium ramps on the same continuous beat as rust (T67): it is a function of how long
    // it has been, not of anything the player does, so it needs one call site rather than one
    // per command that could change sleep or filth.
    this.syncRats(s);
    this.wanderRats(s, dt);
    this.rampDelirium(dt);

    // calendar events (bills etc.) fire in every phase — the landlord doesn't care where you are
    this.scheduler.update(s);

    // market ticks — on the GAME clock, once per in-game minute, on the minute boundary.
    // `elapsedMs * INGAME_SPEED` is game-ms since the epoch, and the epoch sits on a minute
    // boundary (09:30:00), so `gameMinute` flips exactly when the top-bar clock's minute
    // rolls over: the market moves in step with the displayed time, on the same timer.
    const gameMinute = Math.floor((s.elapsedMs * INGAME_SPEED) / GAME_MINUTE_MS);
    if (gameMinute !== this.lastMarketMinute) {
      this.lastMarketMinute = gameMinute;
      // prices only move while the market is open; margin machinery still runs
      const sess = this.session();
      if (sess !== 'closed') this.updatePrices();
      // Onboarding tracking: record the first END OF THE REGULAR SESSION, once,
      // persisted. The desk's "clock in at the warehouse" note keys off this flag, and
      // rules.json (onboarding-warehouse-open) unlocks the warehouse on it. It is the
      // end of the *regular* session, not session()==='closed' (20:00): a new player
      // does not know after-hours exists yet, so 16:00 is when "the trading day is
      // done" actually reads. Set from the calendar itself because no trigger fires on
      // session change; `setFlag` raises `flagSet` so rules hook it declaratively.
      if (this.lastSession === 'regular' && sess !== 'regular') {
        if (!s.flags['firstRegularClose']) this.setFlag('firstRegularClose');
      }
      this.lastSession = sess;

      // A new CALENDAR day resets the multiplier — midnight, not the 16:00 close.
      //
      // This rode the session change, which read as "a trading day" and was one. But the
      // regular session ends at 16:00, and 16:00 is also the moment the desk clocks the
      // player out to the warehouse, so the two landed on the same beat and the bar vanished
      // exactly when the player was being sent somewhere else. From the chair it did not
      // read as the day ending; it read as the game throwing the progress away on the way
      // out the door.
      //
      // Midnight is the boundary the word actually means. The bar measures consistency over a
      // day, and the day runs to midnight — a player who works the after-hours session, or
      // who is out in the warehouse at midnight, has still played the same day.
      //
      // Compared on the CALENDAR date rather than as a millisecond count, because the epoch
      // sits at 09:30 local: `elapsed / 86_400_000` would roll over at 09:30 and reset the
      // bar mid-morning, which is the same bug with a different offset.
      const now = this.inGameNow();
      const dayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
      if (this.lastGameDay !== null && dayKey !== this.lastGameDay) {
        // Bar and level both go; the toast is deliberately quiet about it, because losing it
        // to the calendar is not the same news as losing it to a loss.
        s.multiplier.level = 1;
        s.multiplier.bar = 0;
        s.multiplier.hold = 0;
      }
      this.lastGameDay = dayKey;
      // BEFORE anything that can spend the cash. `sweepBills` collects autopay bills out of the
      // account, so latching after it would let a tick both earn and revoke the gate in one
      // beat — the exact race that hid the tab.
      this.syncFinanceGate();
      this.updateMargin(); // interest + margin-call / liquidation check ride on price moves
      // The bill queue rides the same beat (T63): one sweep per market minute sees every path
      // that moves money, without a call site on each command that could change liquid.
      this.sweepBills();
      // The debt-goal crossing rides the same beat: it is a fact about money the player just
      // moved, and checking it here catches every path that moves it without a second call
      // site on each command.
      this.syncDebtGoal();
    }

    // autosave
    this.saveAcc += dt;
    if (this.saveAcc >= AUTOSAVE_MS) {
      this.saveAcc = 0;
      if (s.slot > 0) this.save.save(s.slot, s);
    }

    // throttle UI notifications
    this.uiAcc += dt;
    if (rusted || this.uiAcc >= UI_NOTIFY_MS) {
      this.uiAcc = 0;
      this.notify();
    }
  }

  /** ms until the next bill fires (UI countdown) */
  billDueInMs(): number {
    // The queue, not the scheduler (T63). The scheduler's next fire is when the NEXT bill
    // appears, which is a different question — reading it here put a countdown on the screen
    // for a bill that did not exist yet and was not the one the player was looking at.
    const bill = this.nearestBill();
    if (!bill) return Infinity;
    return Math.max(0, bill.dueMs - this.state.elapsedMs);
  }

  /**
   * Until the next bill SPAWNS — a different question from `billDueInMs()`, which is the
   * nearest bill already IN the queue. With an empty queue the status line has to say
   * "next bill in …"; printing a due date for a bill that does not exist yet is a lie, and
   * printing "—" next to an amount reads as "this bill has no due date".
   */
  nextBillSpawnInMs(): number {
    if (!BILL_EVENT) return Infinity;
    const entry = this.state.scheduled.find(e => e.id === BILL_EVENT.id);
    if (!entry || !Number.isFinite(entry.nextFireMs)) return Infinity;
    return Math.max(0, entry.nextFireMs - this.state.elapsedMs);
  }

  /**
   * Is rent held back by the back-rent deficit? The UI must read this rather than infer
   * it from billDueInMs() === Infinity: "no date" also means "no bill catalog entry",
   * and printing a countdown from Infinity is how a readout ends up saying "InfinityD".
   */
  get billOnHold(): boolean {
    if (!BILL_EVENT) return false;
    const entry = this.state.scheduled.find(e => e.id === BILL_EVENT.id);
    return entry != null && !Number.isFinite(entry.nextFireMs) && entry.occurrences === 0;
  }

  /**
   * How much back rent stands, as a positive number. Zero once savings is clear, so a UI
   * can render "owes nothing" without special-casing the sign of the account balance.
   */
  get debtOutstanding(): number {
    return Math.max(0, -this.state.accounts.savings);
  }

  /** can the player defer the current bill right now? (for UI) */
  canDeferBill(): boolean {
    // A held bill cannot be deferred: there is no due date to push. Reporting it as
    // deferable would invite a command that inflates the bill and changes nothing else.
    if (this.billOnHold) return false;
    const bill = this.nearestBill();
    return bill ? this.canDefer(bill) : false;
  }

  /**
   * The next due date for a bill of `def`, strictly after `afterMs`.
   *
   * Every reschedule site goes through here. An interval bill is pushed by its interval; a
   * CALENDAR bill has no interval to push by, and `dueMs += everyMs ?? 0` would have added
   * nothing at all — a deferral or a miss that leaves the date untouched, which is worse than
   * refusing either because the fee has already been charged.
   */
  private nextBillDue(def: CalendarEventDef | undefined, afterMs: number): number {
    if (def?.schedule.cron) return this.scheduler.nextFire(def, afterMs, { exclusive: true });
    return afterMs + (def?.schedule.everyMs ?? 60_000);
  }

  /** what deferring the bill on screen would cost, in dollars (for UI) */
  deferBillCost(): number {
    const bill = this.nearestBill();
    return bill ? this.deferralFee(bill) : 0;
  }

  /** what MISSING the bill on screen would cost, in dollars (for UI) */
  missBillCost(): number {
    const bill = this.nearestBill();
    return bill ? this.missFee(bill) : 0;
  }

  // ==========================================================================
  // The bill queue (T63)
  // ==========================================================================
  //
  // Bills are INSTANCES in `state.bills`, not a scalar. The scheduler still owns "when does
  // the next bill come into existence" and stays one entry per event definition — putting a
  // queue inside `CalendarScheduler` would mean reworking its catch-up guard and
  // maxOccurrences for every event type in the game to serve one mechanic.
  //
  // Two penalties, deliberately different instruments:
  //   DEFER — the player pushes a bill they have not yet missed. Escalating per bill, cheap
 //            at first. A planned cost.
  //   MISS  — the due date passed unpaid. Flat and heavy. Forgetting rent costs more than
  //            planning to pay it late, or the distinction is decoration.
  //
  // Both are percentages of what is STILL OWED, not of the face amount: the fee is for pushing
  // the money you have not handed over, so a bill paid down to $25 does not carry a $50 fee.

  /**
   * Rebuild `state.bills` for a save that predates the queue (T63).
   *
   * Returns `loaded.bills` untouched when it has them. Otherwise seeds ONE bill from the old
   * scalar, but only if a bill was actually armed — a save sitting in the back-rent grace has
   * `nextFireMs: Infinity` and no debt to owe, and inventing a bill there would hand the player
   * a rent demand the design deliberately withheld.
   */
  private migrateBills(loaded: GameState): Bill[] {
    if (Array.isArray(loaded.bills)) return loaded.bills;
    if (!BILL_EVENT || loaded.billAmount <= 0) return [];
    const entry = loaded.scheduled?.find(e => e.id === BILL_EVENT.id);
    if (!entry || !Number.isFinite(entry.nextFireMs)) return [];
    return [
      {
        id: `${BILL_EVENT.id}@migrated`,
        defId: BILL_EVENT.id,
        label: BILL_EVENT.label ?? 'Rent & utilities',
        amount: loaded.billAmount,
        paid: 0,
        dueMs: entry.nextFireMs,
        createdMs: entry.lastFireMs ?? loaded.elapsedMs,
        deferrals: 0,
        misses: 0,
        autopay: BILL_EVENT.autopay !== false,
      },
    ];
  }

  /** the events.json definition a bill instance came from */
  private billDef(bill: Bill): CalendarEventDef | undefined {
    return EVENTS.find(e => e.id === bill.defId);
  }

  /** what is left to pay on a bill, never negative */
  owed(bill: Bill): number {
    return Math.max(0, Math.round((bill.amount - bill.paid) * 100) / 100);
  }

  /**
   * What deferring THIS bill costs right now.
   *
   * Indexed by the deferrals this bill has already taken, so the fee escalates per bill rather
   * than per run — deferring one bill twice is dearer than deferring two bills once, which is
   * the difference between a price and a habit. `deferralPenalties` wins when present and
   * `delayPenalty` is the flat fallback for content that has not been migrated; the last entry
   * REPEATS, so a long-handed bill keeps its top fee instead of quietly falling back to 3%.
   */
  private deferralFee(bill: Bill): number {
    const def = this.billDef(bill);
    if (!def) return 0;
    const owed = this.owed(bill);
    const sched = def.deferralPenalties;
    if (sched && sched.length > 0) {
      return owed * sched[Math.min(bill.deferrals, sched.length - 1)];
    }
    return owed * (def.delayPenalty ?? 0);
  }

  /** What MISSING this bill costs right now — same escalation shape, higher numbers. */
  private missFee(bill: Bill): number {
    const def = this.billDef(bill);
    const sched = def?.missPenalties;
    if (!sched || sched.length === 0) return 0;
    return this.owed(bill) * sched[Math.min(bill.misses, sched.length - 1)];
  }

  /**
   * The bill the player is looking at: the one due soonest that is not yet past its date.
   * Null when the queue is empty or everything in it has already been missed.
   */
  nearestBill(): Bill | null {
    const s = this.state;
    let best: Bill | null = null;
    for (const b of s.bills) {
      if (b.dueMs <= s.elapsedMs) continue;
      if (!best || b.dueMs < best.dueMs) best = b;
    }
    return best;
  }

  /** may the player defer this bill? A cap the escalating fee has not reached yet. */
  canDefer(bill: Bill): boolean {
    const def = this.billDef(bill);
    if (!def?.canDelay) return false;
    const cap = def.maxDeferrals;
    return cap === undefined || bill.deferrals < cap;
  }

  /**
   * Bring a new bill into existence. Called by the scheduler on its interval.
   *
   * It comes due `leadMs` OUT rather than instantly. A bill due the moment it spawns has no
   * "coming due", so nothing can be ordered by urgency and nothing can be decided about before
   * the landlord takes it — the queue would be a receipt printer, and partial payments would
   * have no window to happen in.
   */
  private spawnBill(def: CalendarEventDef, nowMs: number): Bill {
    const s = this.state;
    const lead = def.leadMs ?? def.schedule.everyMs ?? 0;
    // The FIRST bill of a run is the one that teaches the mechanic, so it is never autopaid:
    // autopaying the single bill designed to introduce rent would hide it. Decided here rather
    // than in content, so the content file does not have to know it is the tutorial.
    const firstOfRun = s.billsPaid === 0 && s.bills.length === 0;
    const bill: Bill = {
      id: `${def.id}@${Math.round(nowMs)}`,
      defId: def.id,
      label: def.label ?? 'Rent & utilities',
      // ⚠ EACH DEF OWNS ITS OWN PRICE (2026-12-30). This read `s.billAmount` unconditionally,
      // which is the RENT's escalating scalar — so the first supply bill added would have spawned
      // at $1,000, the rent's price, and called itself "Cleaning supplies". Only the rent keeps the
      // scalar, because only the rent escalates on payment; the supplies are flat content.
      amount: def === BILL_EVENT ? s.billAmount : (def.effect?.amount ?? 0),
      paid: 0,
      dueMs: nowMs + lead,
      createdMs: nowMs,
      deferrals: 0,
      misses: 0,
      autopay: firstOfRun ? false : def.autopay !== false,
    };
    s.bills.push(bill);
    // The landlord's letter rides the SPAWN, not the collection: with a lead time the bill is
    // known before it is due, and a statement that arrives after the money has already left is
    // a receipt, not a notice. `def.text` still wins; mail.json's body is the fallback.
    if (def.text || mailDef('rent-due')) {
      const rent = fillMail(mailDef('rent-due'), { amount: `$${bill.amount.toFixed(2)}` });
      this.email('Landlord Larry', rent.subject, def.text ?? rent.body, rent.delivery, undefined, {
        key: 'rent-due', values: { amount: `$${bill.amount.toFixed(2)}` }, bodyOverride: def.text,
      });
    }
    // One ledger row per bill, attached by id. The old single-pending-row lookup stops being
    // unique the moment a queue exists.
    this.tx('bill', -bill.amount, bill.label, bill.dueMs, 'pending', 'cash', undefined,
            bill.id);
    return bill;
  }

  /**
   * Collect or miss everything that has come due. Rides the same beat as the margin sweep, so
   * it sees every path that moves money without a call site per command.
   */
  private sweepBills(): void {
    const s = this.state;
    for (const bill of [...s.bills]) {
      if (bill.dueMs > s.elapsedMs) continue;
      if (bill.autopay && this.liquid >= this.owed(bill)) {
        this.collectBill(bill);
      } else {
        this.missBill(bill);
      }
    }
  }

  /** take a bill's remainder and retire it */
  private collectBill(bill: Bill): void {
    const s = this.state;
    const def = this.billDef(bill);
    const due = this.owed(bill);
    // brokerage first, overflow from business — the order `fireBill` always used, kept so the
    // fail-state money still balances the same way.
    s.accounts.cash -= due;

    s.billsPaid++;
    // ⚠ ONLY THE RENT ESCALATES, AND ONLY THE RENT'S SCALAR (2026-12-30). This multiplied
    // `s.billAmount` by whatever the PAID bill's def said, so settling a $500 supply invoice would
    // have raised the rent for the month — a cross-charge with no line on the ledger to show for
    // it, and one that compounds every time the player pays supplies.
    if (def === BILL_EVENT) {
      s.billAmount = Math.round(s.billAmount * (def?.effect.escalation ?? 1) * 100) / 100;
    }
    s.bills = s.bills.filter(b => b !== bill);
    this.settleBillTx(bill, -due, bill.label);
    this.toast(`Paid the $${due.toFixed(2)} bill. Next one: $${s.billAmount.toFixed(2)}`);
  }

  /**
   * A bill blew past its due date unpaid.
   *
   * The penalty lands and the bill comes back one interval out — it is NOT retired, which is
   * what lets a backlog exist and makes the death spiral visible: each miss makes the next one
   * dearer. The run only ends on the OLD rule, verbatim from DESIGN.md §4.5: unpayable is
   * death. A miss with the money available is a cost; a miss without it is the end.
   */
  private missBill(bill: Bill): void {
    const s = this.state;
    const def = this.billDef(bill);
    const fee = this.missFee(bill);
    bill.amount = Math.round((bill.amount + fee) * 100) / 100;
    bill.misses++;
    bill.dueMs = this.nextBillDue(def, s.elapsedMs);
    this.settleBillTx(bill, -fee, `${bill.label} — MISSED`);
    // keep the pending row alive for the rescheduled bill
    this.tx('bill', -this.owed(bill), bill.label, bill.dueMs, 'pending', 'cash', undefined,
            bill.id);

    if (this.liquid >= this.owed(bill)) {
      // Two things this string used to get wrong. It printed `$${bill.label}`, so the rent read
      // "Missed the $Rent & utilities payment" — a dollar sign bolted to a noun. And it always
      // quoted a penalty figure, which on a schedule with no `missPenalties` is a "$0.00
      // penalty": a fee announced that was never charged. The rent is a HARD hurdle now, so the
      // no-fee branch has to say so rather than print a zero.
      this.toast(
        fee > 0
          ? `Missed the ${bill.label} payment — $${fee.toFixed(2)} penalty. ` +
              `Now due $${this.owed(bill).toFixed(2)}.`
          : `Missed the ${bill.label} payment — no fee. Now due $${this.owed(bill).toFixed(2)}.`,
      );
      return;
    }
    this.unpayableBill(bill);
  }

  /**
   * DESIGN.md §4.5, unchanged: the first collapse waives the bill and kicks the player to the
   * warehouse rather than killing them, because escalating bills jump over $0 and a hard
   * "broke = dead" rule could end a run before the player ever meets the warehouse.
   */
  private unpayableBill(bill: Bill): void {
    const s = this.state;
    const def = this.billDef(bill);
    if (!s.warehouseUnlocked) {
      s.warehouseUnlocked = true;
      s.phase = 'warehouse';
      s.billAmount = def?.effect.amount ?? s.billAmount;
      const entry = s.scheduled.find(e => e.id === bill.defId);
      if (entry) {
        // Re-armed through the same path the back-rent gate uses, so a cron rent comes back on
        // the 1st rather than at `elapsedMs + afterMs` — a field a cron schedule does not have.
        // Left as the old expression this resolved to `elapsedMs + Infinity`, which stopped the
        // rent schedule for the rest of the run while the comment below claimed it renewed.
        entry.nextFireMs =
          def && def.id === BILL_EVENT?.id
            ? this.armBillSchedule(s.elapsedMs)
            : def
              ? this.scheduler.nextFire(def, s.elapsedMs)
              : Infinity;
      }
      // the waiver retires THIS bill and renews the schedule a full grace period out
      s.bills = s.bills.filter(b => b !== bill);
      this.settleBillTx(bill, 0, `${bill.label} — waived (warehouse kick)`);
      if (def) this.spawnBill(def, entry ? entry.nextFireMs : s.elapsedMs);
      this.toast(
        `Couldn't pay the $${s.billAmount.toFixed(2)} bill! The landlord changed the locks — ` +
          `turns out Jared has a warehouse job after all.`,
      );
      return;
    }
    s.phase = 'gameover';
    s.gameOverReason =
      `Couldn't pay the $${this.owed(bill).toFixed(2)} bill with only $${this.liquid.toFixed(2)} in liquid accounts.`;
  }

  /** point a bill's pending ledger row at its new amount/due date, or settle it outright */
  private settleBillTx(bill: Bill, delta: number, label?: string): void {
    const row = this.state.transactions.find(t => t.billId === bill.id && t.status === 'pending');
    if (!row) return;
    if (delta !== 0) {
      row.amount = Math.round((row.amount + delta) * 100) / 100;
    }
    if (label !== undefined) row.label = label;
    row.status = 'settled';
    row.atMs = this.state.elapsedMs;
  }

  private updatePrices(): void {
    const s = this.state;
    if (s.marketRegime && s.elapsedMs > s.marketRegime.untilMs) s.marketRegime = null;
    // A regime is a bias added to the walk, not a replacement for it: a trend with no noise
    // in it looks like a spreadsheet, and the noise is what makes a margin call arrive on an
    // unpredictable minute rather than exactly the 30th one.
    const bias = s.marketRegime
      ? s.marketRegime.kind === 'bull'
        ? REGIME_BIAS
        : -REGIME_BIAS
      : 0;
    for (const asset of s.assets) {
      // Random walk with occasional shock, and BOTH extra terms scale with the asset's own
      // volatility. They used not to:
      //
      //   const shock = Math.random() < 0.03 ? (Math.random() - 0.5) * 6 : 0;
      //   const drift = (Math.random() - 0.5) * 2 * asset.volatility + shock * 0.1 + bias;
      //
      // `shock * 0.1` was a FLAT ±30% that hit every asset identically, so it was 86% of
      // ModStock's variance and 3% of MemeCorp's — the authored `volatility` described only
      // the asset-specific part of the risk, and the content file's 9x spread between safest
      // and riskiest actually arrived as 3.3x. Scaling it makes the number mean what it says.
      //
      // The drift term is the other half of the ramp and it did not exist at all: with no
      // bias outside a debug regime, every asset was a ZERO-drift walk, so climbing the slot
      // ladder bought more positions and more variance but never a better expected return.
      // Risk without reward is not a ramp. Drift is keyed to the same volatility so one
      // authored number per asset drives both halves, and the ladder order carries the rest.
      const shock =
        Math.random() < SHOCK_CHANCE
          ? (Math.random() - 0.5) * 2 * SHOCK_VOL_MULT * asset.volatility
          : 0;
      const drift =
        (Math.random() - 0.5) * 2 * asset.volatility +
        shock +
        asset.volatility * DRIFT_PER_VOL +
        bias;
      asset.price = Math.max(0.01, asset.price * (1 + drift));
    }
  }


  /**
   * @param tag optional routing hint for views. `'margin'` marks the broker's risk
   *   warnings, which the DOS desk draws diegetically instead (see `lastLiquidation` /
   *   `marginCall`) — a floating notice over a screen that already has the context to
   *   explain it is worse than the notice itself.
   */
  private toast(message: string, tag?: string): void {
    this.bus.emit(tag ? { type: 'toast', message, tag } : { type: 'toast', message });
  }

  // ---- unified notifications & finance ledger (DESIGN.md §4.3.3) ----

  /**
   * Post an inbox message — the durable notification record. `delivery` controls
   * whether a toast also fires: 'normal' = toast + inbox, 'silent' = inbox only.
   * Player-initiated confirmations stay toast-only; this is for system notifications.
   */
  /**
   * Advance queued mail by wall-clock milliseconds. Public because the headless suites
   * have no rAF: a delay that only a frame loop can move forward is a delay no test can
   * assert, and `tick()` is the one caller the tests never run.
   */
  pumpMail(dtMs: number): void {
    const q = this.state.pendingMail;
    if (q.length === 0) return;
    for (const m of q) m.remainingMs -= dtMs;
    const due = q.filter((m) => m.remainingMs <= 0);
    if (due.length === 0) return;
    // Queue order, so two letters authored with the same delay still arrive in the
    // order the content was written.
    this.state.pendingMail = q.filter((m) => m.remainingMs > 0);
    for (const m of due) {
      this.email(m.from, m.subject, m.body, m.delivery, m.tag,
        m.mailKey ? { key: m.mailKey, values: m.mailValues ?? {} } : undefined);
    }
    this.notify();
  }

  /**
   * Deliver everything still queued, now. Used on load: the deadline is wall-clock and
   * does not survive a reload, and the onboarding chain is keyed on the letter it
   * carries (`emailClosed{landlord-back-rent}` → Uncle Cornelius), so dropping queued mail
   * would soft-lock the run rather than merely repeating a beat.
   */
  private flushMail(): void {
    const q = this.state.pendingMail;
    if (q.length === 0) return;
    this.state.pendingMail = [];
    for (const m of q) this.email(m.from, m.subject, m.body, m.delivery, m.tag);
  }

  /**
   * Newsletter and scam cadences, both ⚠ PROVISIONAL and both content-owned: the def names the
   * letters, mail.json names what they say.
   *
   * The scam amount is FAKE on purpose — a letter promising a refund of {amount} is quoting a
   * number the scammer invented, not the player's balance. It is drawn from the balance so it
   * reads like it knows something about them, which is the entire craft of the genre, but it is
   * never what is actually taken.
   */
  private sendCatalogMail(def: CalendarEventDef): void {
    const keys = def.mailKeys ?? [];
    if (keys.length === 0) {
      console.warn(`[jared-sim] event "${def.id}" has no mailKeys — nothing to send`);
      return;
    }
    const entry = this.state.scheduled.find(e => e.id === def.id);
    const key = keys[(entry?.occurrences ?? 0) % keys.length];
    const md = mailDef(key);
    const s = this.state;
    // ONE set of values, passed to both the fill and the stored reference — computing them twice
    // would resolve the delivered text from one number and re-resolve it from another.
    const values: Record<string, string | number> = {
      // ⚠ a scam quotes an amount it invents, drawn from the balance so it reads like it knows
      // something about them. That is the whole craft of the genre, and it is NOT what is taken.
      amount: Math.max(1, Math.round(s.accounts.cash * (0.2 + Math.random() * 1.6))).toFixed(2),
      percent: Math.round(SCAM_LOSS_PCT * 100),
    };
    const filled = fillMail(md, values);
    this.email(filled.from, filled.subject, filled.body, filled.delivery, md.tag ?? def.type, {
      key,
      values,
    });
  }

  /**
   * Push the next scam out by a random 0–2 days, so they land "roughly every day" rather than
   * on a fixed grid. Idempotent and cheap: it only ever ADDS, so a save loaded mid-gap keeps
   * the gap instead of re-rolling it.
   */
  private jitterScamSchedule(): void {
    const sc = this.state.scheduled.find(e => e.id === 'scam-mail');
    if (!sc || !Number.isFinite(sc.nextFireMs)) return;
    const extra = Math.floor(Math.random() * (SCAM_JITTER_MAX_HOURS + 1)) * DELIRIUM_GAME_HOUR_MS;
    sc.nextFireMs += extra;
  }

  /** Send a letter whose prose lives in mail.json. Numbers are passed in, never authored. */
  private mail(key: string, values: Record<string, string | number> = {}, bodyOverride?: string): void {
    const def = mailDef(key);
    const m = fillMail(def, values);
    this.email(m.from, m.subject, m.body, m.delivery, m.tag, { key, values, bodyOverride });
  }

  private email(
    from: string,
    subject: string,
    body: string,
    delivery: DeliveryMode = 'normal',
    tag?: string,
    /** set when the prose came from mail.json, so the view can re-resolve it later */
    ref?: { key: string; values: Record<string, string | number>; bodyOverride?: string },
  ): void {
    const s = this.state;
    const id = s.emails.reduce((m, e) => Math.max(m, e.id), 0) + 1;
    // The resolved strings are still stored: they are the fallback for an old save, for a
    // letter whose key vanishes, and for anything that reads the inbox without resolving.
    s.emails.push({
      id, from, subject, body, atMs: s.elapsedMs, read: false, tag,
      ...(ref ? { mailKey: ref.key, mailValues: ref.values, bodyOverride: ref.bodyOverride } : {}),
    });
    // The engine never makes a sound — it reports that mail arrived and the
    // presentation layer decides what to do with that. `silent` mail announces
    // nothing at all: the bill's own toast carries that moment, so the chime has
    // to gate on the same field rather than beep for every letter in the world.
    this.bus.emit({ type: 'email', from, delivery });
    if (delivery === 'normal') this.toast(`${from}: ${subject}`);
    // Mail is content the player has to be able to come back to, and a letter can gate
    // something: the uncle's offer carries the seed grant, so a player who closed the tab
    // before the next command or the 30 s autosave lost the letter *and* the arc with it
    // (T15). Delivering mail is rare — a handful of letters a run — so it writes, rather
    // than waiting to be borrowed against the autosave.
    this.persist();
  }

  /** append a ledger row; engine fields stay authoritative, this is the record */
  private tx(
    kind: TxKind,
    amount: number,
    label: string,
    atMs = this.state.elapsedMs,
    status: TxStatus = 'settled',
    account?: AccountName,
    to?: AccountName,
    billId?: string,
  ): Transaction {
    const s = this.state;
    const id = s.transactions.reduce((m, t) => Math.max(m, t.id), 0) + 1;
    const row: Transaction = { id, kind, status, amount, label, atMs, account, to, billId };
    s.transactions.push(row);
    return row;
  }

  /**
   * THE GARNISHMENT CHOKEPOINT (T75). Every positive movement of money goes through here while the
   * ATF is owed something, and `ATF_GARNISH_RATE` of it is taken before the account sees it.
   *
   * WHY A METHOD AND NOT A HOOK AT THE CALL SITES: there are five places that pay the player
   * (auction settlement, broker close, multiplier bonus, dividend, trade proceeds) and a garnishment
   * written at the call sites is a garnishment that is wrong at whichever site someone adds sixth.
   * One method is the only shape where "each positive transaction" stays true.
   *
   * ⚠ It takes from BROKER credits as well as gun sales, which is the literal reading of the brief
   * and is recorded as open question 3 in the ticket rather than settled: the consequence is that a
   * good trading month pays the ATF faster, and the player feels a gun-store penalty at the desk.
   *
   * ⚠ It writes NO row for the income itself. The caller keeps writing its own ledger row at GROSS
   * (see `settleAuction`), and this writes only the `atf` collection — so the ledger reconciles as
   * `gross income row` + `atf row = net landed`, rather than an income row that silently is not the
   * amount that arrived.
   *
   * ⚠ Negative amounts pass straight through untouched. A garnishment is a claim on money IN; taking
   * a share of a bill would be a refund, and a "percentage taken from each transaction" that also
   * reduced the player's debts is a different mechanic that nobody asked for.
   */
  private credit(kind: TxKind, gross: number, label: string, account: AccountName = 'cash'): number {
    const s = this.state;
    const book = s.logbook;
    if (gross <= 0 || !book || book.owed <= 0) {
      s.accounts[account] += gross;
      return gross;
    }
    const take = Math.min(book.owed, gross * ATF_GARNISH_RATE);
    const net = gross - take;
    s.accounts[account] += net;
    if (take > 0) {
      book.owed = Math.max(0, book.owed - take);
      book.paid += take;
      this.tx('atf', -take, `ATF garnishment — ${label}`, s.elapsedMs, 'settled', account);
    }
    return net;
  }

  /**
   * THE MONTHLY ATF ASSESSMENT (T75). Runs on the calendar's month boundary, over the guns that
   * left the building since the book was found.
   *
   * The fine is priced on the PERCENTAGE of incorrect-or-missing logs, as asked, and scaled by the
   * volume handled — so a careless month with 20 guns costs more than a careless month with 2, and
   * a spotless month costs nothing at all.
   *
   * ⚠ Idempotent on `lastAssessed`. The clock can cross a month boundary inside a single tick, and
   * at a high time-scale it can cross several; without the guard one month would be assessed once
   * per tick it straddled, which at 20× is not a penalty but a confiscation.
   */
  private assessAtf(now: Date): void {
    const s = this.state;
    const book = s.logbook;
    if (!book || !book.found) return;
    const key = this.monthKey(now);
    // ⚠ A DOUBLE-FIRE GUARD, NOT THE TRIGGER. The audit is a scheduled event (T75), so the calendar
    // decides WHEN it runs and this line only stops the same month being charged twice -- which the
    // scheduler's catch-up loop can do when a debug time-jump straddles two ticks of one month.
    //
    // It used to BE the trigger: a monthKey comparison inside `tick()`, which meant the assessment
    // landed on whatever tick happened to cross the boundary, on any day of the month, including
    // the 1st when the 1st was a Saturday. It also needed a `lastAssessed === 0` baseline branch to
    // stop the first tick charging for the month still in progress -- a branch that only existed
    // because there was no schedule to be late against, and which is GONE now that there is one.
    // A fresh book holds 0, which matches no real month, so the first scheduled fire assesses.
    if (book.lastAssessed === key) return;
    book.lastAssessed = key;

    // ⚠ THE WHOLE RUN, NOT SINCE DISCOVERY (2026-12-27, T75 §7a). This used to read
    // `logCompliance(book.foundAtMs)`, on the argument that fining a player for a rule they were
    // never told is unfair. That argument was about the LOCKED ROOM, not about ignorance: Storage sat
    // at savings $0, so a player could burn game-days physically unable to reach the book and be fined
    // for it. With Storage off the ladder there is no period of incapability left, so the window is
    // the session -- which is what the brief asked for from the start ("track all guns NOT properly
    // logged from the session start").
    //
    // ⚠ Still gated on `book.found` above. That gate is not about fairness any more, it is about the
    // letter having something to say: assessing a run where the player never learned a book exists
    // produces a fine and no way to act on it. See ticket §7a.
    const c = this.logComplianceAll();
    if (c.handled === 0) return;
    const bad = c.missing + c.incorrect;
    if (bad === 0) {
      this.toast(`📋 ATF month closed — every consignment matched a line in the book.`);
      return;
    }
    const frac = bad / c.handled;
    const fine = frac * ATF_FINE_PER_GUN * c.handled;
    book.owed += fine;
    // ⚠ SETTLED, not pending. `pending` means "has a due date and can be missed", which is what a
    // bill is; the finance panel filters the ledger to settled rows, so a pending assessment would
    // be written and then be invisible forever. The claim is immediate — the outstanding part lives
    // in `logbook.owed`, which the accounts strip reads, not in a row nobody can pay.
    this.tx('atf', -fine, `ATF assessment — ${bad} of ${c.handled} consignments unmatched`,
      s.elapsedMs, 'settled');
    this.toast(
      `🚨 ATF FINES — ${Math.round(frac * 100)}% of your consignments could not be matched. ` +
      `$${fine.toFixed(2)} owed, ${Math.round(ATF_GARNISH_RATE * 100)}% garnished off everything you earn.`,
      'atf',
    );
    this.mail('atf-fine', {
      percent: Math.round(frac * 100),
      unmatched: bad,
      handled: c.handled,
      amount: `$${fine.toFixed(2)}`,
    });
  }

  /**
   * The opening inbox is deliberately EMPTY. Every opening message is now content in
   * rules.json, sequenced by the trigger system: the landlord's back-rent letter fires on
   * `newGame`, and Uncle Cornelius's seed letter fires when that letter is *read*. Flavour mail
   * (Broker Bob, MemeCorp, Mom) is saved for later — shipping it alongside the onboarding
   * letters would compete with the one thing the player has to read.
   *
   * The landlord letter's tag lives in rules.json, not here: the engine no longer knows
   * which letters exist, only that reading any of them raises `emailOpened`.
   */
  private seedInbox(): void {
    // no-op by design; kept so newGame's call site documents that the inbox is intentional
  }

  private notify(): void {
    this.state.version++;
    this.bus.emit({ type: 'state' });
  }
}

function fail(message: string, code?: string): CommandResult {
  return code ? { ok: false, message, code } : { ok: false, message };
}

// re-exported for convenience
export type { Position };

/**
 * The building's rooms, as RECTS AND NAMES ONLY.
 *
 * ⚠ Moved here from the renderer so the delirium room swap (T78) can relocate contents between two
 * rooms — which needs the rects, and the engine cannot reach into `src/render/`. The renderer imports
 * this table like every other shared fact it uses (`FRONT_DOOR`, `SALE_FLOOR`), so there is still one
 * copy.
 *
 * `color` stays with the renderer: it is a rendering concern and the engine has no materials.
 */
export const ROOM_RECTS: readonly { name: string; x0: number; x1: number; z0: number; z1: number }[] = [
  { name: 'Office', x0: 3, x1: 17, z0: -12, z1: -2 },
  { name: 'Photo Room', x0: -5, x1: 3, z0: -12, z1: -2 },
  { name: 'Storage', x0: -17, x1: -5, z0: -12, z1: -2 },
  { name: 'Loading Dock', x0: -17, x1: -5, z0: -2, z1: 12 },
  { name: 'Main Work Room', x0: -5, x1: 17, z0: -2, z1: 12 },
  { name: 'Cleaning / Mod', x0: -5, x1: 5, z0: 12, z1: 19 },
  { name: 'Outgoing (sale floor)', x0: SALE_FLOOR.x0, x1: SALE_FLOOR.x1, z0: SALE_FLOOR.z0, z1: SALE_FLOOR.z1 },
];

/** The renderer's floor colours, index-aligned with `ROOM_RECTS`. */
export const ROOM_COLORS: readonly number[] = [
  0x3d4654, 0x3a4a44, 0x4a4438, 0x453f38, 0x3a3f47, 0x3f4a3c, 0x3d4a54,
];

/**
 * T78 — swap the CONTENTS of two rooms, and record the swap so it survives a save.
 *
 * ⚠ This moves what is IN the rooms; it does not move the walls. The building's outline is unchanged
 * (both rooms are on the same row — see §8.2), but the dividers still stand where they were built, so
 * a swap relocates the guns and the filth and leaves the walls for the phase that rebuilds them.
 * Shipping the half is honest; it is observable (the crates are somewhere else) and it is the
 * irreversible half — geometry can be rebuilt from the layout, contents cannot be recovered once
 * they are in the wrong place twice.
 *
 * Positions are MAPPED, not shuffled: a thing at 40% across room A lands at 40% across room B, on the
 * same depth. That keeps the two rooms' contents looking placed rather than scattered, and it is
 * orientation-free — a gun does not come out rotated.
 */
export function applyRoomSwap(s: GameState, a: string, b: string): string[] | null {
  if (a === b) return null;
  // ⚠ `station-rigs` owns this constant and the engine cannot import app/, so it is spelled here.
  if (roomIsExempt(a) || roomIsExempt(b)) return null;
  const ra = ROOM_RECTS.find((r) => r.name === a);
  const rb = ROOM_RECTS.find((r) => r.name === b);
  if (!ra || !rb) return null;

  const map = (x: number, z: number, from: typeof ra, to: typeof ra): [number, number] => {
    const fx = (x - from.x0) / (from.x1 - from.x0);
    const fz = (z - from.z0) / (from.z1 - from.z0);
    return [
      Math.max(to.x0 + 0.6, Math.min(to.x1 - 0.6, to.x0 + fx * (to.x1 - to.x0))),
      Math.max(to.z0 + 0.6, Math.min(to.z1 - 0.6, to.z0 + fz * (to.z1 - to.z0))),
    ];
  };

  const movedIds: string[] = [];
  // ⚠ `as any` is the projection the rest of this file already uses to reach the render-side props.
  const props = (s as any).props as Record<string, { x: number; z: number }> | undefined;

  for (const g of s.guns) {
    const inA = inRect(ra, g.x, g.z);
    const inB = inRect(rb, g.x, g.z);
    if (inA) { const [x, z] = map(g.x, g.z, ra, rb); g.x = x; g.z = z; movedIds.push(g.id); }
    else if (inB) { const [x, z] = map(g.x, g.z, rb, ra); g.x = x; g.z = z; movedIds.push(g.id); }
    if (props?.[`gun:${g.id}`]) {
      const pr = props[`gun:${g.id}`];
      const [x, z] = inA ? map(pr.x, pr.z, ra, rb) : inB ? map(pr.x, pr.z, rb, ra) : [pr.x, pr.z];
      pr.x = x; pr.z = z;
    }
  }
  for (const t of s.trash) {
    const inA = inRect(ra, t.x, t.z);
    const inB = inRect(rb, t.x, t.z);
    if (inA) { const [x, z] = map(t.x, t.z, ra, rb); t.x = x; t.z = z; }
    else if (inB) { const [x, z] = map(t.x, t.z, rb, ra); t.x = x; t.z = z; }
  }
  for (const r of s.rats ?? []) {
    const inA = inRect(ra, r.x, r.z);
    const inB = inRect(rb, r.x, r.z);
    if (inA) { const [x, z] = map(r.x, r.z, ra, rb); r.x = x; r.z = z; }
    else if (inB) { const [x, z] = map(r.x, r.z, rb, ra); r.x = x; r.z = z; }
  }

  const moved = movedIds;
  // ⚠ Deliberately does NOT write `delirium.layout`: the caller owns the permutation (it is the thing
  // `pickRoomPair` decided), and writing an identity here would overwrite it with a lie.
  return moved;
}


/**
 * ⚠ T78 — THE DELIRIUM ROOM SWAP IS **DISABLED AND ABANDONED**. Do not re-enable without reading
 * `tickets/T78-delirium-rooms.md`, which carries the whole record.
 *
 * What it was meant to be: at T3+, out of the player's sight, the rooms of the warehouse rearrange
 * themselves — contents, then walls, then the wall graph. What it became: seven commits of patches, each
 * one uncovering the next layer. Moving the walls moved the building (three doors on one wall, rooms
 * bleeding together); moving the rooms without their contents put an office desk behind a "Photo Room"
 * sign; the contents registry then misfiled everything on a wall, double-moved every gun, and let the
 * exempt Loading Dock slip through; and the slots are all different sizes, so nothing ever fitted.
 *
 * **The disorienting half already works without it** — self-moving doors, relabelling signs, text
 * corruption, filth and the CGA cadence are all live and none of them depend on a room moving.
 *
 * The helpers below are left in place and still tested, because they are pure and the findings they
 * encode are worth more than the feature. They are UNREACHABLE while this is false.
 */
export const ROOM_SWAP_ENABLED = false;

/**
 * T78 — the room swap's cooldown floor, ms of REAL time, indexed by delirium tier.
 *
 * Nothing at T1 or T2: the swap is the loudest thing delirium does, and at the bottom of the ladder it
 * would read as the game being broken rather than as a hallucination. It starts at T3, when the player
 * is already getting door bursts and text corruption to contextualise it.
 *
 * ⚠ A COOLDOWN, not a rate, for the same reason as the doors — and the jitter is applied by the caller
 * so the floor stays the floor.
 */
export const DELIRIUM_SWAP_GAP_MS = [0, 0, 0, 240_000, 180_000];

/** How long to wait before retrying after a swap was refused because a room was in view. */
export const DELIRIUM_SWAP_RETRY_MS = 20_000;

/**
 * T78 — propose a room swap, but only if the player cannot watch it happen.
 *
 * The ruling: a rearrangement seen happening is not a hallucination, it is a bug with good production
 * values. So the visibility gate is not an optimisation, it is the feature — the predicate is injected
 * from the renderer, because the engine cannot reach the scene.
 *
 * ⚠ `dt` COUNTDOWN, matching `rollDeliriumDoor` rather than a wall clock. Same reason: the cadence is
 * real-time frame time, and a countdown is what the doors already proved out.
 *
 * ⚠ A REFUSAL RE-ARMS SOON rather than waiting out the whole gap. Waiting 240 s because the player
 * happened to be standing in the right room when the timer fired would make the effect rare for a
 * reason unrelated to the tier, and the tier would stop meaning anything.
 */
export function rollRoomSwap(
  s: GameState,
  dt: number,
  tier: number,
  visible: ((name: string) => boolean) | null,
  canSwap: ((a: string, b: string) => boolean) | null = null,
): { ids: string[]; rooms: [string, string] } | null {
  const d = s.delirium;
  if (!d) return null;
  const gap = DELIRIUM_SWAP_GAP_MS[Math.min(tier, DELIRIUM_SWAP_GAP_MS.length - 1)];
  if (gap <= 0) return null;
  d.swapGapMs = Math.max(0, (d.swapGapMs ?? gap) - dt);
  if (d.swapGapMs > 0) return null;

  const names = ROOM_RECTS.map((r) => r.name);
  const footprints = ROOM_RECTS.map((r) => ({ width: r.x1 - r.x0, depth: r.z1 - r.z0 }));
  const inView = visible ? names.filter((n) => visible(n)) : names;
  // ⚠ The renderer's rule is the ONE rule, and it CHOOSES rather than vetting: see the debug path for
  // why a veto here left two presses in three doing nothing.
  const pair = pickRoomPair(
    names, footprints, inView, Math.random,
    canSwap ? (i, j) => canSwap(names[i], names[j]) : undefined,
  );
  if (!pair) { d.swapGapMs = DELIRIUM_SWAP_RETRY_MS; return null; }
  const moved = applyRoomSwap(s, names[pair[0]], names[pair[1]]);
  if (!moved) { d.swapGapMs = DELIRIUM_SWAP_RETRY_MS; return null; }
  d.swapCount = (d.swapCount ?? 0) + 1;
  const rooms: [string, string] = [names[pair[0]], names[pair[1]]];
  // Jittered the way the door cadence is, for the same reason: re-arming to exactly `gap` gives
  // identical intervals, and an identical interval is a metronome the player learns.
  d.swapGapMs = gap * (0.75 + Math.random() * 0.75);
  return { ids: moved, rooms };
}

/**
 * ⚠ Moved here from `station-rigs.ts` so `maybeRoomSwap` can call it: the engine cannot import
 * `src/app/`. `station-rigs` re-exports these for its own callers.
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
 * Every room that may NEVER take part in a swap, on either side of a pair.
 *
 * ⚠ The Main Work Room, because the Outside Place hangs off it and §4.8c rules the outside stays static.
 *
 * ⚠ THE LOADING DOCK, for a different reason: it holds `DELIVERY_ZONE` (-15..-7 x 0..10, which sits
 * inside the dock's -17..-5 x -2..12) and the entire seeded stock — a fresh run puts ~34 guns there.
 * Those are engine anchors and world constants that do NOT move with a room (§16.3 of the ticket), so
 * relocating the dock would leave the delivery crates and the start stock behind in the room the dock
 * used to be. It is exempt until the anchors move, and when they do this entry should be re-litigated
 * rather than inherited.
 *
 * A set and not two constants because the two rooms are exempt for DIFFERENT reasons, and folding them
 * into one name would hide that — the next person to add an exemption would not know which rule applies.
 */
export const IMMUTABLE_ROOM_NAMES: ReadonlySet<string> = new Set<string>([
  IMMUTABLE_ROOM_NAME,
  'Loading Dock',
]);

/** May this room take part in a swap at all? */
export function roomIsExempt(name: string): boolean {
  return IMMUTABLE_ROOM_NAMES.has(name);
}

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
  /**
   * What makes a pair legal. Defaults to `roomsMayExchange`, which is the DIMENSION rule; the game
   * passes the renderer's own `canSwap`, because it owns the geometry and is the only authority on
   * what can actually move.
   *
   * ⚠ THIS EXISTS BECAUSE THE TWO RULES DISAGREED. `roomsMayExchange` asks only whether two rooms share
   * a dimension, so it calls Office↔Storage legal — and the renderer refuses it, because they are not in
   * the same row. Wiring only the renderer's veto on the APPLY path left the engine choosing pairs it
   * could not perform, and **65% of presses returned "No legal pair"** while the one pair that always
   * worked (the sale-floor annex) sat among six candidates. The fix is not a veto here: it is to ask the
   * owner which pairs exist, so a press that CAN move something always does.
   */
  /** By INDEX, because the caller's rule usually wants the names. */
  rng: () => number = Math.random,
  /**
   * ⚠ LAST, not before `rng` — inserting it ahead of `rng` silently reinterpreted every existing
   * positional call: `pickRoomPair(names, fp, [], () => 0)` passed the RNG as the predicate, so `may()`
   * returned 0, every pair read illegal, and the chooser returned null. Caught by test-roomlayout, which
   * was passing a seeded RNG in that slot.
   */
  legal?: (i: number, j: number) => boolean,
): [number, number] | null {
  if (names.length !== footprints.length) return null;
  const may = legal ?? ((i: number, j: number) => roomsMayExchange(footprints[i], footprints[j]));
  const seen = new Set(visible);
  const pairs: [number, number][] = [];
  for (let i = 0; i < names.length; i++) {
    // The exempt room is excluded from BOTH sides of every pair, and a room the player can see is
    // excluded the same way — a pair is only legal if neither half may move.
    if (roomIsExempt(names[i])) continue;
    if (seen.has(names[i])) continue;
    for (let j = i + 1; j < names.length; j++) {
      if (roomIsExempt(names[j])) continue;
      if (seen.has(names[j])) continue;
      pairs.push([i, j]);
    }
  }
  const legalPairs = pairs.filter(([i, j]) => may(i, j));
  if (legalPairs.length === 0) return null;
  return legalPairs[Math.floor(rng() * legalPairs.length)];
}
