import progressionJson from '../assets/game/progression.json';

/**
 * The personal-account progression ladder, numbered. One track, one numbering
 * (tickets/T23-levels.md): every rung gated on savings — desk slots AND locked
 * rooms — lives on the same list, sorted, and **levels are 0-indexed**: level 0
 * is the first rung, so a fresh run (savings at −$2,000, exactly rung 0) starts
 * at LEVEL 0, clearing the back rent is LEVEL 1, and so on.
 *
 * This module is the only place the numbering lives. Engine getters, the save
 * screen and every player-facing readout map thresholds to levels through here,
 * so a rung added in progression.json can never be named two ways at once — the
 * same drift the stage grid had (ARCHITECTURE.md §4.3), avoided by construction.
 *
 * Feature gates (short selling, after-hours) keep their own threshold keys on
 * purpose so the numbers can diverge after playtest; `levelFor` simply returns
 * null for a threshold that is not a rung of this ladder, and callers fall back
 * to money copy in that case.
 */
export function ladderRungs(): number[] {
  const j = progressionJson as {
    slotThresholds?: number[];
    roomThresholds?: Record<string, number>;
    gearThresholds?: Record<string, number>;
  };
  const set = new Set<number>([
    ...(j.slotThresholds ?? []),
    ...Object.values(j.roomThresholds ?? {}),
    // Gear rungs (T69) are on the ladder or they are not levels at all. Including them
    // here is what makes `levelFor` able to NAME them; left out, a gear threshold falls
    // through to the money-copy fallback and the player is told "$5,000 in savings"
    // instead of "LEVEL 5" — and the station tiers would be keyed to numbers no readout
    // could explain.
    ...Object.values(j.gearThresholds ?? {}),
  ]);
  return [...set].sort((a, b) => a - b);
}

/**
 * Which rung a gear key sits on, or null when the key is missing from content.
 *
 * The station tiers are DERIVED from the ladder rather than granted and stored, for the
 * same reason room locks are: a rung is a fact about savings, and storing it would let a
 * save carry a tier the ladder no longer agrees with. `cleanTier()`/`photoTier()` in the
 * engine are the only readers.
 */
export function rungOfGear(key: string): number | null {
  const j = progressionJson as { gearThresholds?: Record<string, number> };
  const t = j.gearThresholds?.[key];
  return t === undefined ? null : ladderRungs().indexOf(t);
}

/**
 * Which rung a staging pallet (T68) sits on, or null when the key is missing from content.
 *
 * The same shape as `rungOfGear` and for the same reason: the pallet thresholds live in
 * `progression.json` as SAVINGS values, and the rung index is derived here. They used to be a
 * hardcoded `PALETTE_RUNGS = [0, 3, 6]` in the engine — rung INDICES with no content file behind
 * them, which made the pallet ladder the one place the numbers could drift from the ladder they
 * claim to ride.
 */
export function rungOfPalette(key: string): number | null {
  const j = progressionJson as { paletteThresholds?: Record<string, number> };
  const t = j.paletteThresholds?.[key];
  return t === undefined ? null : ladderRungs().indexOf(t);
}

/**
 * Every pallet rung the content defines, as rung INDICES, ascending — WITHOUT the first pallet.
 *
 * The first palette is not a rung: it is always there, because an empty staging area still needs
 * somewhere to put the first gun. So this list is the EXTRA pallets, and a caller adds 1.
 *
 * ⚠ Sorted by their rung, not by key string: `"10"` sorts before `"2"` lexicographically, and a
 * tenth pallet would silently come before the second.
 */
export function paletteRungs(): number[] {
  const j = progressionJson as { paletteThresholds?: Record<string, number> };
  const out: number[] = [];
  for (const key of Object.keys(j.paletteThresholds ?? {})) {
    const r = rungOfPalette(key);
    if (r !== null && r >= 0) out.push(r);
  }
  return out.sort((a, b) => a - b);
}

/**
 * The player's level: the index of the highest rung they have reached. A run
 * that has reached no rung yet (savings below the first) still reads 0 — there
 * is no level −1 to show, and the first rung is the balance a run starts on.
 */
export function levelOf(savings: number): number {
  const rungs = ladderRungs();
  let level = 0;
  for (let i = 0; i < rungs.length; i++) if (savings >= rungs[i]) level = i;
  return level;
}

/**
 * The level a threshold names, or null when the threshold is not a rung of this
 * ladder (a feature gate that has diverged). Callers fall back to money copy.
 */
export function levelFor(threshold: number): number | null {
  const i = ladderRungs().indexOf(threshold);
  return i === -1 ? null : i;
}