# T51 — a CGA render mode for the WebGL view

**Status:** ✅ done (first cut)
**Requested:** 2026-12-17 — *"another thing i'd like to try that's really stupid: render modes
for webgl. i'd like to keep our current render mode as default, but add some sort of
shader/filter that will render the scene in only the expanded cga palette"*

## The ask

Keep the lens pass as the default. Add a mode that snaps the 3D view to the 16-colour
CGA/EGA palette.

## Decisions

**The palette is the `Term`'s palette, not a second copy.** `PALETTE` in
`prototype/src/app/dos/term.ts` is already the standard CGA/EGA 16 in CGA order. The whole
point of the mode is that the 3D view and the DOS HUD look like one machine, so a second
hardcoded set of sixteen hexes in the renderer would be wrong even when it matched on the day
— the two would drift the first time either was retuned. `PALETTE` moved to
`prototype/src/palette.ts` (a module neither layer owns) and `term.ts` re-exports it, so every
existing importer is untouched and the renderer no longer reaches into `app/`.

**Quantisation is a uniform on the existing lens pass, not a fifth pass.** `LensGrainShader` is
already the last pass with `renderToScreen`, so `cga: 0|1` costs one branch and no extra
full-screen blit. A separate `ShaderPass` would be cleaner architecture and would cost a blit
every frame to serve a switch that is off most of the time.

**It runs AFTER the grain.** The literal ask is "only the palette", so the last thing the
fragment shader does is pick the nearest of sixteen. The consequence is worth knowing rather
than discovering: grain at its default 0.26 is ±66/255, which is larger than the gap between
many palette entries, so the grain becomes an **ordered dither** — pixels near a boundary flip
between two palette colours frame to frame. That is period-correct (a 16-colour machine has no
film grain, it has dither) but it is not what the grain slider was tuned for. Set `grain` to 0
for clean flat quantisation. The two knobs stay orthogonal on purpose.

**Nearest colour is measured in display space**, because the pass runs after `OutputPass` and
so `tDiffuse` is already sRGB-encoded, which is the space the palette hexes are written in.
Comparing against linear values here would have biased every pick toward black.

**Plain nearest, no dither matrix.** One knob. If the flat walls band, an ordered Bayer offset
is the next step, not a rewrite.

**Toggle lives in `DebugFlags`, like `coords`.** Not game state, not saved, and the debug panel
is already the findable home for switches that were taken off the user legend. If it earns its
place it can be promoted to a real presentation option later.

## What is wired

- `prototype/src/palette.ts` — `PALETTE` moved here; `term.ts` re-exports.
- `LensGrainShader` — `cga` (0/1) and `pal[16]` uniforms; nearest-of-16 as the final step.
- `WarehouseRenderer` — fills `pal` from `PALETTE` once at construction, so the shader never
  holds its own copy.
- `DebugFlags.cga`, a `🎨 CGA palette` checkbox in the debug panel, and an `effect()` in the
  warehouse component that writes the uniform.

## Deliberately not done

- **No resolution change.** CGA was 320×200 or 160×100; the view is not. The mode is a palette
  mode only. `RES_SCALE` already halves the render, which is a separate lever.
- **No 4-colour mode.** "Expanded" here is read as the full 16, not one of CGA's 4-colour
  palettes.
- **Not in `?modern=1` differently** — the flag drives the renderer, so it applies wherever the
  warehouse renders. The DOS HUD is already palette-coloured and is DOM, so it is unaffected
  either way.
- **No keyboard shortcut.** Debug switches stay off the user legend (T50).

## What it looks like

Screenshotted at the Loading Dock gun pile (T46's pose), three ways: default lens, CGA with the
default grain, CGA with grain 0.

**It works, and it costs nothing** — the palette measures `pal7 = 0.659` (`#a8a8a8`) out of the
shader, the checkbox drives the uniform 0 → 1 → 0 through the real debug-panel path, and no page
errors.

Two things it does NOT do, both worth a decision before this is more than an experiment:

1. **Plain nearest-colour crushes the colour out of the scene.** The brown door is gone — it
   quantises to grey. Only a handful of the sixteen entries ever get picked, mostly the greys,
   because a dim lit 3D scene sits near the black-to-white diagonal and every entry off that
   diagonal is further away than the nearest grey. A real CGA game had artists choosing palette
   colours by hand; this is a lit scene being forced through a 16-colour sieve. The levers, in
   order of how little they change: an ordered Bayer dither (more entries get used, and the
   gradients stop banding), a luma-weighted distance (picks more saturated entries), or a
   saturation boost before the snap.

2. **The grain becomes noise, not texture.** At its default 0.26 the grain is wider than the gap
   between many palette entries, so pixels flicker between two colours frame to frame. It reads
   as static. `grain: 0` gives clean flat quantisation with visible banding on the wall gradient.
   Neither is obviously right; that is a look decision.

## Two process findings on the way

**`npx tsc --noEmit` compiles zero files** in this project — the root `tsconfig.json` is a
solution config (`"files": []` plus references), so it always exits 0. Two real errors went past
it: `TS2362` on `new THREE.Vector3(..) / 255` and `TS2341` reading a private renderer field from
the component. Recorded in AGENTS.md.

**A failed build looks exactly like a stale dev server.** The shader half of this change reached
the served bundle and the constructor half did not, which is the signature of the stale-`ng serve`
trap in AGENTS.md. I restarted the server chasing it and the symptom did not move; the actual
cause was the red build above. Check the server log before believing staleness.

## To check by eye

- Whether the warehouse's flat walls band badly enough to want the Bayer matrix.
- Whether the grain-turned-dither reads as texture or as noise. `grain: 0` is the clean answer.
- Whether the SSAO and the stink motes survive quantisation — a faint green mote against a
  green-adjacent palette entry may simply vanish.