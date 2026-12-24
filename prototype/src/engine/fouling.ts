/**
 * Per-region fouling (T77).
 *
 * A gun used to have ONE filth number. That was fine while cleaning was "hold the button until the
 * bar empties", and it stopped being fine the moment the bench became a two-hands minigame with a
 * rag you aim: a single number cannot answer *where* the rag is, so scrubbing the stock of a
 * Mossberg cleaned its muzzle, and the Mossberg — 1.07 m of gun in a 0.5 m frame — could be finished
 * without the player ever directing attention at any part of it. That is the bug this file exists
 * for, and it is a DESIGN bug rather than an aiming bug: the aim was never the problem, the number
 * behind it was.
 *
 * ⚠ `gun.rust` SURVIVES as the MEAN of the three regions, not as a fourth field. Everything that
 * reads fouling today — `gunValue`, `foulingStage`'s tint breaks, the HUD meter, the debug drop —
 * keeps working untouched, and a save written before this file has no `foul` at all and needs no
 * migration: `foulOf` fills it in from `rust`, uniformly, the first time anything asks.
 *
 * ⚠ THE REGIONS ARE A BENCH CONCEPT, NOT A PROPERTY OF THE GUN'S VALUE. Rust grows uniformly across
 * all three and value reads the mean; only cleaning discriminates, because only cleaning is something
 * a player does with their hands in a particular place. A gun that has been cleaned region by region
 * is worth the same as one cleaned uniformly to the same mean — the work was the same work.
 */
import type { Gun } from './types';

/**
 * Front, middle, rear along the gun's longest axis.
 *
 * ⚠ Named for a RIFLE and used for every gun, so "stock" is the rear third whatever the rear third
 * is — a pistol's grip, a receiverless SMG's magazine well. The alternative was a per-archetype
 * region table in the catalog, which would have made `guns.json` a geometry file and bought nothing:
 * the player never sees the word, only the bar.
 */
export type FoulRegion = 'muzzle' | 'action' | 'stock';

/** Ordered FRONT to REAR. The bench reads this order for its labels; nothing depends on it. */
export const FOUL_REGIONS: readonly FoulRegion[] = ['muzzle', 'action', 'stock'] as const;

export type FoulMap = Record<FoulRegion, number>;

/**
 * The gun's fouling, filling it in from `rust` on first ask.
 *
 * ⚠ MUTATES. `gun.foul` is optional so that a save from before T77 loads without a migration step,
 * and the cost of that choice is that reading the map can write to it. Every call site here goes
 * through this function rather than touching `gun.foul` directly, so there is exactly one place
 * where "absent" is resolved.
 */
export function foulOf(gun: Gun): FoulMap {
  if (!gun.foul) {
    const v = gun.rust;
    gun.foul = { muzzle: v, action: v, stock: v };
  }
  return gun.foul;
}

/** Push the map back into the scalar. Call after ANY write to a region. */
export function syncRust(gun: Gun): void {
  const f = foulOf(gun);
  gun.rust = (f.muzzle + f.action + f.stock) / FOUL_REGIONS.length;
}

/** One region to a clamped 0..1, and the mean with it. */
export function setFoulRegion(gun: Gun, region: FoulRegion, v: number): void {
  const f = foulOf(gun);
  f[region] = Math.max(0, Math.min(1, v));
  syncRust(gun);
}

/**
 * Every region down by `step`, floored. The pre-T77 clean, kept because rust does not discriminate
 * and neither should the callers that are not a pair of hands at a bench.
 */
export function cleanAllRegions(gun: Gun, step: number, floor: number): boolean {
  const f = foulOf(gun);
  let moved = false;
  for (const r of FOUL_REGIONS) {
    const next = Math.max(floor, f[r] - step);
    if (next !== f[r]) { f[r] = next; moved = true; }
  }
  if (moved) syncRust(gun);
  return moved;
}

/** Rust grows everywhere at once: damp, time and neglect do not pick a part of a gun. */
export function growFoul(gun: Gun, dt: number, fullMs: number): boolean {
  const f = foulOf(gun);
  const before = gun.rust;
  for (const r of FOUL_REGIONS) f[r] = Math.min(1, f[r] + dt / fullMs);
  syncRust(gun);
  return gun.rust !== before;
}

/** The dirtiest region — what a "worst case" readout or an AI would point at. */
export function worstRegion(gun: Gun): { region: FoulRegion; value: number } {
  const f = foulOf(gun);
  let region: FoulRegion = FOUL_REGIONS[0];
  let value = f[region];
  for (const r of FOUL_REGIONS) {
    if (f[r] > value) { region = r; value = f[r]; }
  }
  return { region, value };
}

/** True when no region is above the floor, i.e. there is nothing left these supplies can reach. */
export function isCleanTo(gun: Gun, floor: number): boolean {
  const f = foulOf(gun);
  return FOUL_REGIONS.every(r => f[r] <= floor);
}