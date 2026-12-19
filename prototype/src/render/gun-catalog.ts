/**
 * The gun/prop catalog — one list of what the Blender pass built, so the names, the
 * asset URLs and the placeholder families live in exactly one place.
 *
 * WHY THIS EXISTS. Before T39 the only list of guns was `GUN_NAMES` in GameEngine.ts
 * (random flavour text) plus `GunModel` (`'pistol' | 'shotgun' | 'rifle'`) and
 * `GUN_COLLIDER: Record<GunModel, …>` in the renderer. The eight real models from
 * T29–T36 could not be expressed anywhere: adding one to `GunModel` changes the shape
 * of a saved game. So the catalog is deliberately NOT wired to the game yet — T38 owns
 * that decision (and is blocked on a content call). This file is the inventory the
 * debug viewer reads today and T38 will consume, which keeps the ticket from having to
 * re-derive nine filenames and nine labels.
 *
 * Conventions the models follow (ARCHITECTURE.md §5.1): metres, +X is the muzzle, one
 * joined mesh, origin at the grip/base. `family` is which placeholder the model stands
 * in for; `'prop'` is not a gun and has no placeholder.
 */

/** Which existing placeholder an archetype stands in for, if any. */
export type GunFamily = 'pistol' | 'shotgun' | 'rifle' | 'prop';

export interface GunArchetype {
  /** GLB filename stem, and the key the debug viewer lists by. */
  id: string;
  /** Player-facing name. Same strings the warehouse HUD would use. */
  label: string;
  /** Served path — `angular.json` copies `src/assets/models/**` to `/models`. */
  url: string;
  family: GunFamily;
  /** One line on what makes the silhouette this gun, shown in the viewer. */
  tell: string;
}

/**
 * The GLBs from the model pass, in roughly increasing order of length. T29–T37 built
 * the first nine; T43 added four submachine guns and three more 9mm pistols.
 */
export const GUN_ARCHETYPES: readonly GunArchetype[] = [
  {
    id: 'makarov',
    label: 'Makarov PM',
    url: '/models/guns/makarov.glb',
    family: 'pistol',
    tell: 'Blunt slide front, exposed hammer, round guard, maroon grips',
  },
  {
    id: 'p365',
    label: 'SIG P365',
    url: '/models/guns/p365.glb',
    family: 'pistol',
    tell: 'Micro-compact — barely any gun ahead of the hand, serrations both ends',
  },
  {
    id: 'glock19',
    label: 'Glock 19',
    url: '/models/guns/glock19.glb',
    family: 'pistol',
    tell: 'Slab slide, no hammer and no rail, lever in the trigger face',
  },
  {
    id: 'fn_five_seven',
    label: 'FN Five-seven MRD',
    url: '/models/guns/fn_five_seven.glb',
    family: 'pistol',
    tell: 'FDE over the whole gun — the only non-black polymer in the set',
  },
  {
    id: 'colt_python',
    label: 'Colt Python',
    url: '/models/guns/colt_python.glb',
    family: 'pistol',
    tell: 'Full underlug to the muzzle, fluted drum, red ramp',
  },
  {
    id: 'uzi',
    label: 'Uzi',
    url: '/models/guns/uzi.glb',
    family: 'rifle',
    tell: 'Shallow box receiver, ribbed foregrip, magazine out of the grip floor',
  },
  {
    id: 'skorpion',
    label: 'Skorpion vz. 61',
    url: '/models/guns/skorpion.glb',
    family: 'rifle',
    tell: 'Long low receiver, tall wooden grip, wire stock folded over the top',
  },
  {
    id: 'p90',
    label: 'FN P90',
    url: '/models/guns/p90.glb',
    family: 'rifle',
    tell: 'Top-mounted pale magazine, slab body with two holes through it, no grip',
  },
  {
    id: 'mp5',
    label: 'HK MP5',
    url: '/models/guns/mp5.glb',
    family: 'rifle',
    tell: 'Tube receiver under a long forend, near-straight mag, drum rear sight',
  },
  {
    id: 'cmmg_banshee',
    label: 'CMMG Banshee (short)',
    url: '/models/guns/cmmg_banshee.glb',
    family: 'rifle',
    tell: 'Forward pistol grip: magazine ahead of the hand, side-folding stock',
  },
  {
    id: 'ps90',
    label: 'FN PS90',
    url: '/models/guns/ps90.glb',
    family: 'rifle',
    tell: 'The P90 receiver on a 16" barrel — handguard, scope rail, no front sight',
  },
  {
    id: 'springfield_hellion',
    label: 'Springfield Hellion',
    url: '/models/guns/springfield_hellion.glb',
    family: 'rifle',
    tell: 'Bullpup — skeleton grip frame, thumbhole foregrip, side ejection',
  },
  {
    id: 'ak47',
    label: 'AK-47',
    url: '/models/guns/ak47.glb',
    family: 'rifle',
    tell: 'Banana magazine curving forward, wood furniture, long dust cover',
  },
  {
    id: 'bcm_recce16',
    label: 'BCM Recce 16',
    url: '/models/guns/bcm_recce16.glb',
    family: 'rifle',
    tell: 'A2 carry handle over a quad rail, vertical grip, brake',
  },
  {
    id: 'mossberg_500',
    label: 'Mossberg 500',
    url: '/models/guns/mossberg_500.glb',
    family: 'shotgun',
    tell: 'Tube under the barrel, ghost-ring sight, red shell-carrier slide',
  },
  {
    id: 'fg42',
    label: 'FG 42',
    url: '/models/guns/fg42.glb',
    family: 'rifle',
    tell: 'Side-mounted magazine, side-folding stock, perforated shroud',
  },
  {
    id: 'mosin_nagant',
    label: 'Mosin-Nagant',
    url: '/models/guns/mosin_nagant.glb',
    family: 'rifle',
    tell: 'Long thin barrel, down-turned bolt, sling bands',
  },
  {
    id: 'holster',
    label: 'Holster (Storage prop)',
    url: '/models/props/holster.glb',
    family: 'prop',
    tell: 'Squared shell, swept top edge, two strapped bands, empty',
  },
 ] as const;

/**
 * The three placeholders the renderer draws today, kept here so the viewer can list
 * what is actually in the game next to what was built. Order matches the boot's
 * `PRELOAD_URLS`. Not a `GunArchetype[]` — a placeholder has no `tell` and is not part
 * of the model pass, and pretending otherwise is how a debug list starts lying about
 * what ships.
 */
export const PLACEHOLDER_MODELS: readonly { id: string; label: string; url: string }[] = [
  { id: 'pistol', label: 'Pistol placeholder', url: '/models/guns/pistol_placeholder.glb' },
  { id: 'shotgun', label: 'Shotgun placeholder', url: '/models/guns/shotgun_placeholder.glb' },
  { id: 'ar15', label: 'AR-15 placeholder', url: '/models/guns/ar15_placeholder.glb' },
] as const;