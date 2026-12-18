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
  };
  const set = new Set<number>([
    ...(j.slotThresholds ?? []),
    ...Object.values(j.roomThresholds ?? {}),
  ]);
  return [...set].sort((a, b) => a - b);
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