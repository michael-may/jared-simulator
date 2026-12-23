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
 * ⚠ These MUST straddle the supply-tier floors in `CLEAN_FOUL_FLOOR` (GameEngine, T69):
 * **[0.45, 0.25, 0.0]**. The old [0.34, 0.67] put the baseline floor *below* the first break,
 * so a gun cleaned with the free water-and-paper-towels rendered spotless while `gunValue`
 * still charged it 23.75% — a discount the player could see no reason for. With [0.12, 0.5]
 * the top two floors land inside stage 1: a wipe leaves the gun *lightly soiled*, and only the
 * solvent tier reaches spotless.
 *
 * If any floor moves, re-check that it sits strictly between these two.
 *
 * ⚠ KNOWN FLATNESS, recorded rather than fixed: with three stages and floors at 0.45 / 0.25 /
 * 0.0, **tier 1 and tier 2 render the same** — both land in stage 1 — so a brake-cleaner pass
 * looks like no pass at all until the value readout changes. A fourth break between 0.25 and
 * 0.45 would fix it, but "stage 2" is hard-coded as the stink gate (`WarehouseRenderer`
 * `stage === 2`) so inserting a break silently moves which stage stinks. That is a real edit
 * to the art pass, not a constant, and it is left for a later pass on purpose.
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

// ---------------------------------------------------------------------------
// T47 — RUST NODULES. The tint alone cannot read as dirty: it darkens and hue-shifts
// a surface but leaves the silhouette identical, so a fouled gun and a clean one are the
// same object wearing a different shirt. Nodules are small lumps that break the
// silhouette, and they go where rust actually goes — the JOINTS, where two parts meet
// and moisture and grime collect. That doubles as "residue in the crevices": the crevice
// test below is how spots are chosen, not a second system.
// ---------------------------------------------------------------------------

/**
 * A candidate spot on the gun's actual SURFACE, as measured by the renderer from the
 * mesh's own vertices.
 *
 * ⚠ This replaced a bounding-box version, and the reason matters. The first attempt
 * looked for overlapping part boxes and put a lump where two parts met — but `join_export`
 * writes each gun as ONE mesh with material groups, so the only "boxes" available were
 * the unions of everything sharing a material. "All metal" intersected "all wood" is not
 * a joint, it is wherever those two sets of parts happen to overlap, which can be empty
 * air. Real vertices are the only honest source of surface here.
 *
 * `rank` says how *interior* the point is: 0 sits on the outer hull of its own mesh's
 * bounds, 1 is deep inside them. Detail lives inside — a sight, a trigger guard, a bolt,
 * the seam where a barrel meets a receiver — while a barrel's mid-span is thin and stays
 * near 0. So rust preferentially crusts the joints without a separate joint-finding pass.
 */
export interface NoduleCandidate {
  x: number;
  y: number;
  z: number;
  /** 0 = outer hull, 1 = deep interior detail */
  rank: number;
  /** the GLB material this vertex belongs to, so the lump can be coloured to match */
  mat: string;
}

/** One rust lump. `mat` is the GLB material it sits on, so the renderer can colour it
 *  with that material's own tint — no second colour table to drift out of sync. */
export interface NoduleSpot {
  x: number;
  y: number;
  z: number;
  /** radius, metres */
  s: number;
  mat: string;
}

/**
 * How many nodules each dirty stage carries. Stage 1 is a few crusts on the major joints;
 * stage 2 covers the crevices too. Kept small on purpose — at 34 guns in the opening pile
 * this is the difference between a few hundred instances and a few thousand.
 */
export const NODULE_COUNT: readonly [number, number] = [5, 11];

/**
 * Minimum distance between two lumps, in metres. Without it the greedy pick above can
 * land several nodules on adjacent vertices of the same facet, which reads as one smear
 * rather than several crusts. The renderer derives it from the gun's own size.
 */
export function noduleSpacing(sizeX: number, sizeY: number, sizeZ: number): number {
  const smallest = Math.max(Math.min(sizeX, sizeY, sizeZ), 0.02);
  return smallest * 0.55;
}

/** Hash of a position, so ordering never depends on how the vertices arrived. */
function posKey(x: number, y: number, z: number): number {
  let h = 2166136261;
  for (const v of [x, y, z]) { h ^= Math.round(v * 1e4); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Stable integer hash → [-1, 1]. Same inputs, same answer, every time. */
function hashUnit(a: number, b: number, salt: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263) ^ Math.imul(salt + 1, 2246822519);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  return ((h >>> 0) % 2001) / 1000 - 1;
}

/**
 * Where a gun collects rust, derived from its own bounding boxes.
 *
 * Two rules do all the work:
 *  1. **Overlapping boxes are joints.** Rust collects where parts meet, so every pair with
 *     a real intersection contributes a spot at the centre of that intersection, scored by
 *     its volume.
 *  2. **Boxes a few millimetres apart are crevices.** Separated along exactly one axis but
 *     aligned along the other two, they form a seam — a gap water sits in. Pairs separated
 *     along two or more axes are not touching and contribute nothing, which is what stops
 *     a rifle from growing nodules in mid-air between the stock and the muzzle.
 *
 * The result is ORDERED: biggest joints first, crevices last. Taking the first N for
 * stage 1 and the first M for stage 2 (M > N) therefore makes stage 1's spots a strict
 * SUBSET of stage 2's, so rusting grows nodules and cleaning removes them from the end of
 * the list backwards — the fine crevice crusts clear first and the deep joint lumps are
 * the last to go. That is the "removed in order" behaviour, and it falls out of the sort
 * rather than needing its own bookkeeping.
 *
 * `seed` is the gun id so a given gun always grows the same lumps; a fresh random
 * placement per frame would boil.
 *
 * Two properties the renderer and the design both depend on:
 *  - **Order is independent of the count.** The sort and the greedy spacing pass never
 *    look at how many are still wanted, so stage 1's list is a strict prefix of stage 2's
 *    for the same gun and the same spacing. Rusting therefore grows lumps, and cleaning
 *    sheds them from the tail: the fine crusts go first and the deep joint lumps are last.
 *  - **Spacing is caller-supplied**, in metres, because the same constant is meaningless
 *    across a 0.15 m Makarov and a 1.24 m Mosin.
 */
export function noduleSpots(
  cands: NoduleCandidate[],
  seed: number,
  stage: 1 | 2,
  spacing: number,
): NoduleSpot[] {
  const want = NODULE_COUNT[stage - 1];
  if (cands.length === 0 || want === 0) return [];
  // rank first, then a stable hash tie-break — never input order, or a re-ordered GLB
  // would silently rearrange every gun's rust
  // Tie-break off the POSITION, not the array index. Hashing the index means a GLB whose
  // vertices happen to be emitted in a different order grows a different pattern — the
  // probe caught that by simply reversing the input. Coordinates are the invariant.
  const order = cands
    .map(c => ({ c, k: -c.rank + (posKey(c.x, c.y, c.z) % 2001) / 2000 * 0.001 }))
    .sort((a, b) => a.k - b.k);
  const out: NoduleSpot[] = [];
  const sp2 = spacing * spacing;
  for (const { c } of order) {
    if (out.length >= want) break;
    let clear = true;
    for (const p of out) {
      const dx = c.x - p.x, dy = c.y - p.y, dz = c.z - p.z;
      if (dx * dx + dy * dy + dz * dz < sp2) { clear = false; break; }
    }
    if (!clear) continue;
    out.push({
      x: c.x,
      y: c.y,
      z: c.z,
      // radius varies by hash but is deterministic, and stage 2 lumps run a touch bigger
      s: (0.006 + (hashUnit(out.length, seed, 53) + 1) * 0.004) * (stage === 2 ? 1.15 : 1),
      mat: c.mat,
    });
  }
  return out;
}

/**
 * Nodule colour for a material, derived from the SAME tint table the surface uses, so the
 * lumps can never disagree with the finish they sit on. Darkened so a crust reads as
 * something growing out of the metal rather than a bead of paint laid on it.
 *
 * ⚠ The darkening is a UNIFORM scale, and it has to be. This was first written as
 * per-channel (r*0.85, g*0.80, b*0.70) to add saturation, which silently broke the one
 * rule the tint table went to real trouble to establish: the stainless stage-2 target is
 * (0.30, 0.295, 0.29), deliberately neutral with red only just below green. Multiply red
 * by 0.85 and green by 0.80 and the ordering flips — stainless grows RUST-COLOURED
 * nodules, the exact thing that family must never do. A scale that differs per channel
 * can reorder a near-tie, so it may not be used on a target chosen to be a near-tie.
 * The T47 probe caught this on the first run; the surface tint had already been bitten
 * by the same trap once in T46.
 *
 * ⚠ And uniform scaling is STILL not enough, for a subtler reason. The stainless targets
 * are (0.40,0.39,0.37) and (0.30,0.295,0.29) — red is *above* green in both. That is
 * harmless on the surface, where the cool stainless base dominates the mix and the
 * result stays neutral; the T46 probe verified the APPLIED colour, not the target. A
 * nodule has no base to dominate: its colour IS the target. So the family rule is
 * enforced here as well, on the value that actually reaches the screen.
 */
export function noduleColor(family: FoulingFamily, stage: FoulingStage): [number, number, number] | null {
  if (stage === 0 || family === 'inert') return null;
  const t = TINTS[family][stage - 1];
  const K = 0.82;
  const out: [number, number, number] = [t.r * K, t.g * K, t.b * K];
  // stainless tarnishes; it does not rust. Never let a nodule on it go warm.
  if (family === 'stainless' && out[0] > out[1]) out[0] = out[1];
  return out;
}

// ---------------------------------------------------------------------------
// T47 — THE STINK LAYER. Stage 2 only. A gun this far gone has been rained on, left in
// a damp trailer and, per playtest, possibly relieved on by somebody; the read has to be
// immediate and a little comic. Green haze plus drifting motes, both animated by the
// renderer. These are presentation numbers only — nothing here touches price.
// ---------------------------------------------------------------------------

/** Motes per stinking gun. Small: this is a cue, not a particle system. Raised from 14
 *  when the motes became the MAIN element of the effect and the aura was demoted to a
 *  backing haze — squares read as fewer, denser things than soft blobs did. */
export const STINK_MOTES = 18;

/** The stink green. Cool and slightly yellow — a bog, not a radioactive hazard. */
export const STINK_COLOR: [number, number, number] = [0.34, 0.62, 0.22];

/**
 * Deterministic starting state for one stink mote, in the gun's local space.
 * `i` is the mote index, `seed` the gun id, so a given gun's cloud never reshuffles.
 * Returns a start height in 0..1 (the renderer maps that onto the gun's bounding box).
 */
export function stinkMote(i: number, seed: number): { x: number; z: number; phase: number; rise: number } {
  return {
    x: hashUnit(i, seed, 67),
    z: hashUnit(i, seed, 71),
    phase: (hashUnit(i, seed, 79) + 1) / 2,
    rise: 0.55 + (hashUnit(i, seed, 83) + 1) * 0.25,
  };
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