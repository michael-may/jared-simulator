# T48 — stink motes: smaller squares, and stop culling them in plain sight

**Status: DONE — 2026-12-20. Both faults fixed, plus a third the ticket did not know about
(§3) which turned out to be the larger half of the problem.**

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

---

# What landed

## 1. Mote size: a constant, not a clamped fraction

```ts
const STINK_MOTE_M = 0.045;   // was clamp(span * 0.1, 0.05, 0.11)
```

The ticket asked for a ~0.06 ceiling and warned that "a clamp whose bounds are close is just a
constant with extra steps". Measured, the warning was understated: with **any** ceiling under
~0.084, every gun above ~0.5 m of span pins to it, so the `span` term does nothing but make the
line harder to read. The pistols were the only guns the term ever affected, and they hit the
floor. So the term is gone rather than retuned.

0.045 m is ~10 px at the 2.4 m a player stands to inspect a rifle, ~26 px standing over it, and
~4 px across the room. The old 0.11 m was 24 px at that same 2.4 m — a tile, not a mote.

`STINK_MOTES` stays at **18**. The ticket floated raising it; looking first says no — 34 guns ×
18 = 612 motes already reads as a field in the pile shot, and more would thicken exactly the
fog the cull exists to prevent.

## 2. Cull: 6 m → 10 m, and the cost argument was never real

```ts
const STINK_CULL_M = 10;
```

Measured cost with **all 34 opening-pile clouds visible at once** (612 motes animating):
**0.0517 ms per frame**. That is 0.3% of a 16.7 ms budget, so the cull was never buying CPU —
it was buying legibility, which is what the radius is actually for.

Verified it does not wash the pile out at the new radius: standing in the dock with all 34 live,
the guns and crates are still readable and the motes read as a garnish.

**The regression the ticket warned about does not recur** — intent (`stinkWanted`) and state
(`visible`) are still separate, and measured:

| camera | visible clouds |
| --- | --- |
| in the pile (−11, 8) | 34 / 34 |
| 6 m out (−11, 14) | 20 / 34 |
| 12 m out (−11, 20) | 2 / 34 |
| away entirely (−11, −10) | 0 / 34 |
| **walked back to (−11, 8)** | **34 / 34** |

The carried viewmodel still gets motes and no aura. Untouched.

## 3. NEW — the cloud's HEIGHT was driven by the gun's length

The ticket only reported the squares as too big. They were also scattered over a volume several
times the gun's own height, and that was the larger half of the "confetti across the room" read:

```ts
const climb = span * 0.55 + Math.max(bounds.max.y - bounds.min.y, 0.05);
```

`span` is the longest **horizontal** axis, so a gun lying flat on the floor threw its motes
straight up in proportion to how long it was:

| gun | world length | cloud rose |
| --- | --- | --- |
| Colt Python | 0.49 m | 0.31 m |
| AK-47 | 1.34 m | 0.71 m |
| Mosin-Nagant | 1.98 m | **1.31 m** |
| FG 42 | 1.87 m | **1.33 m** |

A stink rises a short way off whatever it is coming off; the gun's length does not change that.
Now `STINK_CLIMB_BASE + height * STINK_CLIMB_HEIGHT` (0.12 + 0.5, in root-local metres), so the
rise is 0.30–0.39 m across the whole catalog and only a bulky receiver gets a deeper cloud than
a pistol. The horizontal spread stays tied to the gun's footprint — a long gun *should* stink
along its length.

## 4. Two traps worth keeping

- **`PointsMaterial.size` is a uniform in the point shader and is NOT multiplied by the parent's
  transform**, while the mote positions are — the gun root carries `GUN_SCALE` 1.6. So `size` is
  already in world metres and must not be pre-divided or post-multiplied by the scale. Doing
  either "to match" moves every mote by 60%.
- **A pixel diff cannot compare two frames of an animated scene.** My first aura A/B measured
  53% of the frame changed and I read that as "the aura is a huge wash". It was the animated
  motes and the lens grain, both of which differ every frame. Zeroing the grain did not help;
  the mote motion was the confound. **Compare rendered frames only with the animation frozen,
  or look at the picture.**

## 5. Left alone, deliberately

The aura sprite. It is a 2.27 × 1.39 m additive sprite at opacity 0.16 and it does read — as a
very faint broad lightening of the floor around the gun, not as green haze. The ticket already
demoted it to backing haze on purpose when the motes became the main read, so it stays.

## Verification

- `node /tmp/probe-t47.ts` covers the stink layer's stage gating (40 assertions, currently
  green). It tests *whether* a gun stinks, not mote size or cull radius — those need a
  screenshot, per the standing rule that geometry changes are checked with `look`.
- Shot to compare: `/tmp/shot-t47b.mjs` / `shot-t47c.mjs` (pile view, `dressings` +
  `stinking&visible` counts are already logged by the harness).
- The thing that must not regress: **walking back toward the pile re-shows the clouds.**
  That was a real bug, not a hypothetical.