/**
 * The build number, in the one place it is written.
 *
 * WHY THIS EXISTS. `2.1` was a string literal in the splash canvas AND another in the save-slot
 * footer, which is two chances to update one and one guaranteed way for the boot screen and the
 * menu to disagree about what they are. Same reasoning as `src/engine/ladder.ts` being the single
 * source of the rung numbering: a number that is derived from one place cannot be half-updated.
 *
 * ⚠ This is a DISPLAY string, not a save-format version. Saves carry their own schema handling in
 * `SaveSystem.migrate()`, and nothing here should ever be read to decide whether a save loads.
 */
export const GAME_VERSION = '0.2';