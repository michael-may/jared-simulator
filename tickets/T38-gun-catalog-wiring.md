# T38 — Wiring the real gun models into the warehouse

**Status:** ✅ closed — **folded into [T46](T46-gun-economy-retool.md)**, which settled the content decision and shipped all 17 models. Nothing here is outstanding.
**Depends on:** T29–T36 · **Family:** engine + render

> **Why closed rather than done.** The decision this ticket was blocked on (how the archetypes become content) was made inside T46, which also grew the catalog from 8 to 17 and wired `gun-content.ts` as the single source. The checklist below is kept because two of its claims are now **false**, and a false claim in a closed ticket is worse than no ticket:
>
> - *"a missing `GUN_COLLIDER` entry is a silent zero-extent collider"* — no longer true. Colliders are measured from each loaded model’s bounding box (`gunColliders.set(gun.id, size/2)` in `WarehouseRenderer.ts`), with `GUN_COLLIDER` demoted to a per-**class** fallback (`pistol|rifle|shotgun`). A missing per-id entry degrades to its class box, never to zero.
> - *"At least one of the eight real models is visible"* — superseded; all seventeen are.
> - The DESIGN.md Decisions Log row was written by T46, not here.

## The situation

T29–T36 build eight archetypes. **Nothing spawns them.** `GunModel` is a three-member union
(`'pistol' | 'shotgun' | 'rifle'`), `MODEL_CYCLE` in `GameEngine.ts` cycles exactly those three,
and gun names come from the hardcoded `GUN_NAMES` array ("Rusty Revolver", "Negotiation Helper", …).
`GUN_COLLIDER` in `WarehouseRenderer.ts` is `Record<GunModel, …>`, so the union is load-bearing for
physics too. So the eight GLBs are inert until this ticket, and this ticket is a **content**
decision, not a plumbing one.

## The decision needed (three options, cheapest first)

1. **Dev hook only.** A debug-menu entry (double-`` ` ``) that spawns one chosen archetype at the
   player's feet. Nothing about the game changes; the models become *lookable*. Prototype-only,
   throwaway, and enough for an art review pass.
2. **Extend the cycle.** Add the eight ids to `GunModel` + `MODEL_CYCLE` + `GUN_COLLIDER` and swap
   `GUN_NAMES` for real names. Fast, but it puts a Mosin-Nagant and an FG 42 into the same pile as
   the Rusty Revolver with no weighting, and hardcodes content in the engine again.
3. **Data-driven gun catalog** — `src/assets/game/guns.json` (name, model, base-value range,
   rarity), loaded and validated like `investables.json`. This is the direction DESIGN.md §2
   already points at ("the same treatment for guns/holsters" as the investable catalog) and the one
   the proper build wants, but it is a real ticket of its own: it decides rarity, values, and how
   the pile's mix drifts over a run.

**Recommendation: 1 now, 3 when the pile's mix is actually designed.** Option 2 is the trap — it
looks like the cheap middle and instead buys content decisions nobody made.

## Done when

- [ ] The chosen option is decided and recorded in DESIGN.md's Decisions Log.
- [ ] At least one of the eight real models is visible in the warehouse by a route a player or
      reviewer can take, without editing code.
- [ ] `GUN_COLLIDER` covers every id that can spawn (a missing entry is a silent zero-extent
      collider, not an error).
