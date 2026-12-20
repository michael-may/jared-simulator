/**
 * Fouling APPEARANCE (T46 / DESIGN §4.2) — one rust number in, a per-material look out.
 *
 * The mechanic is a single 0..1 fouling value that price, cleaning and decay all read.
 * This module is the presentation half: it decides what that number LOOKS like on a
 * given gun, and it does so per material, because a steel gun and a polymer gun do not
 * degrade the same way.
 *
 * The rule that matters is the negative space: **stainless must never turn red and
 * polymer must never go grey.** A single universal rust tint (which is what this file
 * replaced) reads as a bug on the Colt Python and the P90.
 *
 * Deliberately THREE-free — it returns plain RGB multipliers, so it can be probed
 * headlessly without a WebGL context. The renderer owns applying them.
 */

/** Three visible stages, per DESIGN §4.2: clean → soiled → ruined. */
export type FoulingStage = 0 | 1 | 2;

/**
 * Stage boundaries on the 0..1 fouling value.
 *
 * ⚠ These MUST straddle `CLEAN_CAP_BASELINE` (0.25, GameEngine). The old [0.34, 0.67] put
 * that floor *below* the first break, so a gun cleaned with the free water-and-paper-towels
 * rendered spotless while `gunValue` still charged it 23.75% — a discount the player could
 * see no reason for. With [0.12, 0.5] the baseline floor lands inside stage 1: a baseline
 * wipe leaves it *lightly soiled*, and only the solvent tier (§4.4.1) reaches spotless.
 * If `CLEAN_CAP_BASELINE` ever moves, re-check that it sits strictly between these two.
 */
export const FOUL_STAGE_BREAKS = [0.12, 0.5] as const;

export function foulingStage(rust: number): FoulingStage {
  if (rust < FOUL_STAGE_BREAKS[0]) return 0;
  if (rust < FOUL_STAGE_BREAKS[1]) return 1;
  return 2;
}

/**
 * How a GLB material name degrades. Keys are the material names the Blender pass emits
 * (`references/blender-gun-model-pass.py`, the `MAT` table) — NOT the Python key, so a
 * rename there shows up here as 'other' rather than silently tinting nothing.
 */
export type FoulingFamily = 'oxidising' | 'stainless' | 'wood' | 'polymer' | 'inert';

const FAMILY_BY_MAT: Record<string, FoulingFamily> = {
  // rusts
  Gun_Blued: 'oxidising',
  Gun_Metal: 'oxidising',
  // tarnishes, never rusts
  Gun_Stainless: 'stainless',
  Gun_Brass: 'stainless',
  // greys and swells, never rusts
  Gun_Wood: 'wood',
  Gun_WoodDark: 'wood',
  Gun_Mahogany: 'wood',
  // grimy and scuffs, never rusts and never greys out
  Gun_Polymer: 'polymer',
  Gun_Grip: 'polymer',
  Gun_FDE: 'polymer',
  Gun_MagBody: 'polymer',
  Gun_ODGreen: 'polymer',
  Gun_GripRed: 'polymer',
  Gun_ARBlack: 'polymer',
  // a lens is a lens — leave it alone
  Gun_Optic: 'inert',
  Gun_Lens: 'inert',
};

export function foulingFamily(matName: string): FoulingFamily {
  return FAMILY_BY_MAT[matName] ?? 'inert';
}

/**
 * How a material changes at a stage. TWO operations, because neither alone works:
 * a multiply darkens but cannot add the orange of rust, and a lerp toward rust turns a
 * near-black polymer into the same brown as everything else. So darken first, then pull
 * partway toward the family's hue.
 *
 * `inert` families return null: no change at all — a lens is a lens.
 * Numbers are prototype tuning, unplaytested (T46).
 */
export interface FoulingTint {
  /** multiply on the base colour — grime darkens everything */
  mul: number;
  /** how far to pull toward the hue target below */
  mix: number;
  r: number;
  g: number;
  b: number;
  /** added to the material's roughness — grime and rust are rougher than clean metal */
  rough: number;
}

const TINTS: Record<Exclude<FoulingFamily, 'inert'>, [FoulingTint, FoulingTint]> = {
  // stage 1 = grime haze, stage 2 = heavy rust bloom (the only family that goes orange)
  oxidising: [
    { mul: 0.75, mix: 0.22, r: 0.3, g: 0.27, b: 0.23, rough: 0.18 },
    { mul: 0.72, mix: 0.6, r: 0.46, g: 0.23, b: 0.1, rough: 0.4 },
  ],
  // dulling water spots, then heavy tarnish — grey-brown, NEVER orange. The stage-2
  // target is deliberately NEUTRAL-to-cool: a "grey-brown" tarnish target warm enough to
  // matter (0.31,0.29,0.26) actually pushed red above green on a cool stainless base, which
  // is the one thing this family must not do. The probe caught it.
  stainless: [
    { mul: 0.86, mix: 0.15, r: 0.4, g: 0.39, b: 0.37, rough: 0.16 },
    { mul: 0.62, mix: 0.42, r: 0.3, g: 0.295, b: 0.29, rough: 0.34 },
  ],
  // dry and dull, then swollen and dark
  wood: [
    { mul: 0.8, mix: 0.2, r: 0.36, g: 0.33, b: 0.28, rough: 0.12 },
    { mul: 0.58, mix: 0.44, r: 0.2, g: 0.16, b: 0.12, rough: 0.28 },
  ],
  // scuffed, then loaded with grime
  polymer: [
    { mul: 0.82, mix: 0.16, r: 0.31, g: 0.3, b: 0.28, rough: 0.1 },
    { mul: 0.64, mix: 0.4, r: 0.24, g: 0.21, b: 0.17, rough: 0.26 },
  ],
};

/** The tint to apply, or null when this material does not change (stage 0, or inert). */
export function foulingTint(family: FoulingFamily, stage: FoulingStage): FoulingTint | null {
  if (stage === 0 || family === 'inert') return null;
  return TINTS[family][stage - 1];
}

/**
 * Per-mesh roughness jitter. A uniform roughness bump makes a fouled gun look uniformly
 * MATTE — coated, not dirty — so the stage bump is spread across meshes instead. Hashed
 * off the mesh index so it is STABLE: a fresh random value per frame would shimmer, and a
 * hash keeps the same mesh gritty the same way every time.
 *
 * Stage 2 spreads roughly 2.4x wider than stage 1, so heavy fouling reads as rougher as
 * well as darker.
 */
export function foulingRoughnessJitter(index: number, stage: FoulingStage): number {
  if (stage === 0) return 0;
  let h = Math.imul(index + 1, 2654435761);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  const unit = ((h >>> 0) % 1000) / 500 - 1; // [-1, 1]
  return unit * (stage === 1 ? 0.07 : 0.17);
}

/**
 * Apply a tint to a base colour, returning a NEW colour — callers keep the base so a
 * gun can be re-tinted when its stage changes without having tinted the tint.
 */
export function applyTintTo(base: { r: number; g: number; b: number }, tint: FoulingTint): { r: number; g: number; b: number } {
  return {
    r: (base.r * tint.mul) * (1 - tint.mix) + tint.r * tint.mix,
    g: (base.g * tint.mul) * (1 - tint.mix) + tint.g * tint.mix,
    b: (base.b * tint.mul) * (1 - tint.mix) + tint.b * tint.mix,
  };
}