# T48 — stink motes: smaller squares, and stop culling them in plain sight

**Status: open — not started. Filed from a playtest report, 2026-12-18.**

Two faults in the stage-2 stink layer, both reported by eye rather than measured.

## 1. The motes are too big

Current sizing, `WarehouseRenderer.ts` ~line 2599:

```ts
size: THREE.MathUtils.clamp(span * 0.1, 0.05, 0.11)
```

The clamp already exists because the first version sized motes off the gun's **length**, so
a 2 m Mosin got 40 cm pixels and a pistol got 5 cm ones — the same effect looked like two
different systems across the opening pile. The clamp is the right shape; the ceiling is too
high. At 0.11 m a mote is roughly the size of a pistol's slide, and a screen full of them
reads as confetti rather than as emitted particles.

- Lower the ceiling (0.11 → ~0.06) and re-check the floor so the two do not collapse into
  each other — a clamp whose bounds are close is just a constant with extra steps.
- `STINK_MOTES = 18` may need to go **up** once they are smaller, or the cloud thins out.
  Decide after looking, not before: fewer, smaller motes may read *better* than more.
- The aura sprite is a separate element and is not part of this. It was demoted to backing
  haze on purpose when the motes were promoted to the main read.

## 2. The 6 m cull is too tight — motes vanish in plain sight

Current cull, `WarehouseRenderer.ts` ~line 2629:

```ts
const far = world.distanceTo(camPos) > 6;
```

A hard 6 m against a warehouse room whose far wall is well past that. A filthy rifle is
obviously filthy at 10 m and its cloud simply is not there, which reads as a bug rather
than as a budget decision.

- Raise it, or scale it with something meaningful. The original reason for a cull was cost
  and the viewmodel, **not** a designed behaviour, so treat 6 as an unvalidated number
  rather than a tuned one.
- ⚠ **Do not reintroduce the one-way cull.** The loop must keep testing intent
  (`d.stinkWanted`) and state (`d.stink.visible`) separately. The first version tested its
  own `visible` flag, which made the cull permanent — see the comment at the loop and
  ARCHITECTURE.md. Any change here re-opens that trap.
- Check the cost at the new distance before committing to it. The dressings map is keyed
  `id@world` / `id@carried`, so a whole room of stinkers is now live at once; the frame
  loop walks every one of them.
- The carried viewmodel is a special case: it gets motes but **no aura**, because the
  camera sits 0.72 m out and a pushed-clear aura lands behind the camera. That asymmetry
  is deliberate and should survive this pass.

## Verification

- `node /tmp/probe-t47.ts` covers the stink layer's stage gating (40 assertions, currently
  green). It tests *whether* a gun stinks, not mote size or cull radius — those need a
  screenshot, per the standing rule that geometry changes are checked with `look`.
- Shot to compare: `/tmp/shot-t47b.mjs` / `shot-t47c.mjs` (pile view, `dressings` +
  `stinking&visible` counts are already logged by the harness).
- The thing that must not regress: **walking back toward the pile re-shows the clouds.**
  That was a real bug, not a hypothetical.