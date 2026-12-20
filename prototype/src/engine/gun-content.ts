import gunsJson from '../assets/game/guns.json';

/**
 * Gun content loading (src/assets/game/guns.json) — identity, economy grade, MSRP,
 * material and the FG 42's repro/original variants.
 *
 * WHY A MODULE AND NOT INLINE CONSTANTS. The catalog is content, so it lives in a data
 * file next to investables/progression/rules/events (ARCHITECTURE.md §5.2); this module
 * is the only reader, so the weighting and the variant roll are defined once and the
 * debug viewer, the renderer and the engine can never disagree about what a gun is worth.
 *
 * Two rolls, deliberately separate:
 *  1. **which gun** — weighted by the gun's grade drop weight, so rarity tracks value;
 *  2. **which variant** (FG 42 only) — repro vs original, rolled at spawn.
 *
 * ⚠ The FG 42's grade-5 weight is 0.3 against a total of ~155, i.e. about 0.2% per gun.
 * That is deliberately "exceedingly low" and with no pity timer it will usually never
 * fire in a session — the user's call (T46), not an oversight. See the ticket before
 * "fixing" it by raising the weight.
 */

export type GunMaterial = 'polymer' | 'wood' | 'steel' | 'blued' | 'stainless';
export type GunFamily = 'pistol' | 'shotgun' | 'rifle';

export interface GunVariant {
  id: string;
  label: string;
  weight: number;
  baseValue: number;
  msrp: number;
  note: string;
}

export interface GunContent {
  id: string;
  label: string;
  glb: string;
  family: GunFamily;
  grade: number;
  msrp: number;
  baseValue: number;
  material: GunMaterial;
  fullAuto: boolean;
  tell: string;
  variants?: GunVariant[];
}

interface GradeDef {
  grade: number;
  name: string;
  dropWeight: number;
}

const RAW = gunsJson as unknown as { grades: GradeDef[]; guns: GunContent[] };

/** The catalog, in file order. */
export const GUN_CONTENT: readonly GunContent[] = RAW.guns;

/**
 * Every name the catalog can currently produce — each gun's label plus each variant's.
 *
 * The save migration needs this to tell two cases apart. A persisted gun whose name is
 * NOT in this set predates a rename and should be re-resolved ("BCM Recce 16" is one).
 * A name that IS still valid must be left alone, because it may be a VARIANT label: the
 * FG 42 rolls repro vs original at spawn and `makeGun` stores the variant's label as the
 * gun's name, so overwriting every name with the catalog label would silently flatten
 * both variants to "FG 42" and the $14k/$110k distinction would vanish from old saves.
 */
const KNOWN_LABELS: ReadonlySet<string> = (() => {
  const set = new Set<string>();
  for (const c of RAW.guns) {
    set.add(c.label);
    for (const v of c.variants ?? []) set.add(v.label);
  }
  return set;
})();

/** True if `name` is a label the current catalog can still produce. */
export function isKnownGunLabel(name: string): boolean {
  return KNOWN_LABELS.has(name);
}


const GRADE_WEIGHT = new Map<number, number>(RAW.grades.map(g => [g.grade, g.dropWeight]));

export function gradeName(grade: number): string {
  return RAW.grades.find(g => g.grade === grade)?.name ?? `Grade ${grade}`;
}

export function gradeWeight(grade: number): number {
  return GRADE_WEIGHT.get(grade) ?? 0;
}

/** How many guns share a grade — a grade's weight is split evenly across them. */
function gunsInGrade(grade: number): number {
  return GUN_CONTENT.filter(g => g.grade === grade).length;
}

/** Per-gun weight: the grade's drop weight divided by its member count, so grade
 *  *totals* equal the authored grade weights and every gun in a grade is equally likely. */
function gunWeight(g: GunContent): number {
  const n = gunsInGrade(g.grade);
  return n > 0 ? gradeWeight(g.grade) / n : 0;
}

/** Total weight across the catalog — exposed so tests can state a drop rate exactly. */
export const TOTAL_DROP_WEIGHT = GUN_CONTENT.reduce((sum, g) => sum + gunWeight(g), 0);

export function dropChance(id: string): number {
  const g = GUN_CONTENT.find(c => c.id === id);
  return g ? gunWeight(g) / TOTAL_DROP_WEIGHT : 0;
}

/** A resolved spawn: which gun, and which variant if it has one. */
export interface GunSpawn {
  content: GunContent;
  /** null for every gun but the FG 42 */
  variant: GunVariant | null;
}

/** Roll a variant for a gun that has them, weighted. */
export function rollVariant(content: GunContent, rnd: () => number = Math.random): GunVariant | null {
  const vs = content.variants;
  if (!vs || vs.length === 0) return null;
  const total = vs.reduce((s, v) => s + v.weight, 0);
  let r = rnd() * total;
  for (const v of vs) {
    r -= v.weight;
    if (r <= 0) return v;
  }
  return vs[vs.length - 1];
}

/**
 * Roll a gun from the whole catalog by grade weight, then roll its variant.
 * `rnd` is injectable so a probe can seed the rolls instead of hoping.
 */
export function rollGun(rnd: () => number = Math.random): GunSpawn {
  const total = TOTAL_DROP_WEIGHT;
  let r = rnd() * total;
  let picked = GUN_CONTENT[0];
  for (const g of GUN_CONTENT) {
    r -= gunWeight(g);
    if (r <= 0) {
      picked = g;
      break;
    }
  }
  return { content: picked, variant: rollVariant(picked, rnd) };
}

export function gunContentById(id: string): GunContent | undefined {
  return GUN_CONTENT.find(g => g.id === id);
}