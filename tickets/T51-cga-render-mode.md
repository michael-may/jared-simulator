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

2a. **"We're not using much of the palette" — confirmed, and the metric is not the cause.**
    Measured, not eyeballed (`/tmp/cga-histo.mjs`, `/tmp/cga-why.mjs`): the CRT container's
    `filter: blur(1px)`, its scanline `::after` and the whole `.dos-hud-grid` are neutralised
    first — the HUD was the entire off-palette tail (1821 unique colours down to 190, and the
    remaining 190 are ±1 rounding from Chromium's screenshot colour conversion, e.g. `#a7a8a7`).
    Nearest-entry folding is immune to that.

    > ⚠ **A first pass of this measurement was invalid and has been replaced.** It ran under
    > swiftshader, which silently blanks procedural canvas textures: 5 of 7 room floors and the
    > wall sheetrock rendered with **no albedo at all** (AGENTS.md, verification workflow). Half
    > the warehouse was black, and the numbers below it describe that, not the game. Corrected
    > measurement from the user's machine (M1 Pro, Safari), main work room, HUD excluded from the
    > sample:
    >
    > | region | CGA distribution |
    > |---|---|
    > | floor band | `#545454` 76.6%, `#a8a8a8` 14.0%, `#a85400` 7.8%, everything else 1.5% |
    > | walls + upper scene | `#545454` 51.3%, `#a8a8a8` 43.2%, `#a85400` 4.2%, everything else 1.1% |
    >
    > The *shape* of the original conclusion survives — two greys plus one brown carry the frame —
    > but the **cause attribution does not**. It is not "grey concrete in dim light":
    >
    > - **Near-white and near-grey by design.** Wall sheetrock `#eae9d9` → 15, ceiling `#b0b4ba`
    >   → 7, linoleum grout `#8e8b71` and tile `#c2c4a2` → both 7. Three surfaces, three greys.
    > - **The one surface designed to carry colour is too muted to survive quantisation.** The
    >   carpet's burnt-red base `#6e2a1c` sits 74.7 from `#545454` and 76.9 from `#a80000` — a
    >   coin-flip, and it loses. Its mustard diamond `#d5ad51` lands 88 from `#fcfc54` and 97
    >   from `#fc5454`, and which wins flips depending on which pixel you sample.
    > - So the carpet contributes **7.8% of the floor, all of it `#a85400` brown**, and the red
    >   never appears at all. The complaint "mostly white/grey and the orange/brown" is literally
    >   accurate: greys 7/8 at 90.6%, brown 6 at 7.8%.

    The cause is upstream of the quantiser. **66–99.5% of every pose is near-grey** (max–min
    channel spread under 24/255), and **6–72% of it is dark** (mean channel under 40) — the dock,
    office, storage and front-door poses are 46–72% near-black. The warehouse is grey concrete in
    dim light. There is no colour in the source to distribute.

    Re-quantising the SAME captured frames under four metrics settles it (measured on the invalid
    scene above; the conclusion is about the quantiser's behaviour on grey pixels, so it is
    unaffected by the correction):

    | metric | entries used | top-4 share |
    |---|---|---|
    | A plain euclidean (current) | 15/16 | 99.9% |
    | B luma-weighted | 14/16 | 99.9% |
    | C saturation boost 1.8x first | 16/16 | 98.6% |
    | D chroma-aware | 15/16 | 99.9% |

    B and D are byte-identical to A. C buys 1.3% of the frame and spends it on `#a80000`, which
    is not obviously an improvement. **No distance metric can find colour in pixels that do not
    have any**, so a better metric is not the fix.

    What the measurement does point at: the frame is four long grey RAMPS (black → `#545454` →
    `#a8a8a8` → `#fcfcfc`), which is exactly the case ordered dithering exists for, and exactly
    what a 16-colour machine did instead of shading. Dithering will not add colour either — it
    uses *pairs* of entries to fake a gradient. So the two honest levers are dither (better
   -looking greys) or a source with colour in it (a different room, or the exterior).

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

## Built: the flat-lens half of the preset

`DebugFlags.flatLens` + `WarehouseRenderer.setFlatLens(on)` + a `Flat lens (no fisheye/CA/grain)`
checkbox. Zeroes `caStrength`, `fisheye`, `grain` **and `grainChroma`**, and restores the shipped
values exactly on untick (the four defaults are now named constants `LENS_CA`, `LENS_FISHEYE`,
`LENS_GRAIN`, `LENS_GRAIN_CHROMA` rather than inline literals, because a restore that re-types
them is a restore that drifts).

**Deliberately a second checkbox, not folded into `cga`.** The palette snap and the flat shading
are two different hypotheses about what reads as CGA; evaluating them wants to see them apart as
well as together. Ticking both is the full preset.

### `grain: 0` does not turn the grain off

The shader adds `nL * grain + chroma * grainChroma` — the chroma term is **independent** of
`grain`, so zeroing `grain` alone leaves residual per-channel noise at full strength. The comment
in `LensGrainShader` claiming "grain=0 gives clean flat quantisation" was wrong and is corrected.
This is the kind of thing that reads as "the toggle half-works" and gets blamed on the renderer.

### Verified

9/9 assertions through the **real checkbox** (`/tmp/flatlens.mjs`): baseline equals the shipped
defaults; flat zeroes all four; flat does not touch `cga`; the two compose; `grainChroma` stays 0
with the palette on; untick restores all four exactly and clears the snap.

Visually confirmed at the front door (`debugPose(14, 4, -PI/2, 0)`, `/tmp/fl-off.png` vs
`/tmp/fl-on.png`): with the lens on, the ceiling/wall junction bows and the top corners carry
colour fringing; with it off, both are straight and the grain speckle is gone.

**Note:** the debug panel does not reliably reopen after `Escape` — backtick-backtick worked on a
cold panel and failed on a reopened one, twice. Minor, and it is a debug panel, but it will bite
any probe that toggles a second time.

## SETTLED: the preset works

The user played with the three sliders and the verdict was **"this is actually very good"**.

**The shipped CGA preset is now `exposure 2.0 · fluorescents 1.0 · CGA chroma 1.4`, with the flat
lens on**, and ticking 🎨 CGA palette applies all four at once (`DebugFlags.setCga`). Leaving the
box restores whatever the knobs were beforehand, rather than stranding the user at exposure 2 with
the palette off. 5/5 through the real checkbox, including the uniform actually reaching the shader.

(The first pass landed at exposure 2.3 · chroma 2.0, with chroma pinned at the top of its range.
2.0 / 1.4 is the settled value — lower chroma, and no longer pressed against the ceiling.)

Measured on the 2.3 / 2.0 frame:

Measured on that frame, scene region only (below the browser tabs, above the HUD bar), 564,300
samples, nearest-entry:

| entry | share | raw mean actually stored |
|---|---|---|
| 15 white | 70.9% | `251,251,251` |
| 7 grey | 21.2% | `165,166,165` |
| 12 light red | 2.0% | `232,96,91` |
| 6 brown | 1.8% | `156,88,30` |
| 14 yellow | 1.6% | `243,245,110` |
| 0 black | 1.1% | `4,4,5` |
| 8 grey | 0.9% | `84,86,82` |
| 4 red | 0.3% | `154,30,19` |

**12 of 16 entries, 5.9% chromatic.** The carpet reads as a red field with yellow diamonds plus
brown and grey accents — the "should be using 4 or 12" ask, met from a shader knob. The Mossberg
reads brown wood / yellow / grey metal.

Two things the frame does *not* settle:

- **70.9% white is the exposure, not the chroma.** The grade never clips a near-white pixel at any
  k — checked arithmetically: wall `229,227,217` lands at `234,228,195` at k=2.3 and snaps to 15
  either way; ceiling stays 7. So the blowout is exposure 2.3 doing its job. Whether high-key white
  *with* chromatic accents beats mid-grey mush is an eye question, and the answer here was yes.
- ~~Chroma sat on the slider ceiling.~~ Resolved: the settled value is 1.4, inside the range.
  The slider max stays at 2.0.

The grade's real mechanism, for the record: a warm mid-tone like linoleum under light
`200,180,150` sits at grey 7 at k=0 and flips to **yellow 14** at k=2.0.

## ⚠ Retraction: the screenshot measurements were colour-managed

Every Safari screenshot in this thread carries an `iCCP` profile and a `cICP` chunk. Their raw
values are **not sRGB**. Neutrals are profile-invariant and read exactly, which is why the grey
shares held up — but every chromatic entry reads shifted:

| entry | palette sRGB | what is actually stored |
|---|---|---|
| 12 light red | `252,84,84` | `232,96,91` |
| 6 brown | `168,84,0` | `156,88,30` |
| 14 yellow | `252,252,84` | `243,245,110` |
| 4 red | `168,0,0` | `154,30,19` |

Verified present on the three earlier screenshots too, so every screenshot-derived number below
needs this caveat.

**The inference in "The proof" section directly under this one is withdrawn.** It called
`rgb(252,252,114)` "palette entry 14 to within 30/255 on one channel" and built the light-quantity
argument on that 30. It is most likely the profile shift, not a near-miss. The conclusion may still
be right, but it is no longer *proved*, and the "90.6% grey" figure from the corrected table is
suspect for the same reason: nearest-entry matching mis-assigns shifted chromatic pixels.

The **albedo** numbers are unaffected — those came from in-browser `getImageData`, which is sRGB
by definition.

## The proof, found in the user's own screenshot

The flat-lens CGA screenshots (paused, looking down at the main work room carpet) contain a
tight cluster of `rgb(252,252,114)` — **6932 px in a 255x35 box at x 678-933, y 1083-1118**,
i.e. one fluorescent pool.

`rgb(252,252,114)` is **palette entry 14, `#fcfc54`**, to within 30/255 on one channel. The same
carpet mustard, unlit, renders `rgb(69,42,21)` and folds to grey 8 at distance 77.

**Same material, same albedo. Lit, it lands exactly on a chromatic entry; unlit, it lands on
grey.** The ceiling of this pipeline is therefore at least palette 14, and the thing between the
scene and the palette is **light quantity, not art and not the quantiser**.

Two supporting numbers:

- The carpet base `rgb(69,42,21)` sits **77** from grey 8 and **83** from black — a 6-unit margin.
  It is effectively a coin-flip between the two, which is why the floor measures as a 70/30 split
  rather than one flat colour. Brightening it commits it; nothing else will.
- The lit cluster is **0.30% of the frame**. One light pool. That is the whole current chromatic
  budget of the main room.

Caveat worth keeping: these frames were captured **while paused**, and pausing appears to darken
the scene (70% black here vs 76% grey 8 in the earlier unpaused shot). The palette-14 hit is
unambiguous regardless, but any *share* measured from a paused frame understates the live one.

**Direction this points at:** raise and even out the light so more of the frame reaches the
chromatic entries. Not a texture set, not a better distance metric.

## Two evaluation controls built while testing this

### Light sliders (the hypothesis test)

`DebugFlags.lightExposure` / `lightPoints` + `WarehouseRenderer.setLightTest(exposure, points)`
+ two sliders in the debug panel. Verified 8/8 through the real controls: **24 PointLights, all
at intensity 22**, exposure 1.0; the fluorescents slider leaves exposure alone and vice versa;
back to 1.0 restores exactly (the base is captured once, so repeated moves do not compound).

Exposure and fluorescents are separate on purpose — if only the pools grow the blocker is local
light, if everything has to grow the whites blow out first and the fix is fill.

**The hemisphere light is not scaled, and cannot be:** `applyDoorEscalation` rewrites
`hemi.intensity` every frame, so anything set elsewhere is overwritten before the next render.
That also means the `0.45` in the `HemisphereLight` constructor is dead code.

### 🔓 Ignore pointer lock

The reason this whole thread needed console snippets at all. Screenshotting or opening devtools
blurs the window, the browser releases pointer lock, and the `@else if (!locked())` overlay
paints a `[PAUSED]` card over the view — so the thing you wanted to capture is covered by the
thing that stopped you capturing it.

**`state.debug.pauseOnBlur` does not fix this.** It gates `clock.pause()`; the card is gated on
the lock alone. Verified: with it off, a synthetic blur raised no card *and* raised none with it
on — the probe had no discriminating power, so the cause was traced in the template instead.
`DebugFlags.ignoreLock` removes the overlay outright (not just the card text). 3/3.

Mouse look still needs a real lock, so position with `debugPose` while it is on.

**Reproducible, not chased:** the debug panel does not reopen after `Escape`. Backtick-backtick
works on a cold panel and fails on a reopened one — three separate probes hit it. Likely
interaction with `WarehouseRenderer.onKeyDown`, which calls `togglePerf()` on *every*
backquote, not just the doubled one.

## Predicted, before anyone looks at it: `cgaChroma`

`LensGrainShader` gained a `cgaChroma` uniform, applied inside the `cga` branch *before* the
nearest-entry loop — `col = clamp(mix(vec3(luma), col, 1.0 + k), 0.0, 1.0)`, Rec.709 luma.
Gated inside the branch so it cannot leak into the shipped look. Driven by a `CGA chroma`
slider. Plumbing verified 5/5; defaults to 0; chroma alone does not enable the snap.

Because the local renderer cannot produce correct pixels *and* correct textures (swiftshader
blanks the canvases, Metal renders black), the effect was predicted offline instead: the same
transform applied in Python to the user's full-colour carpet frame, 256500 px, then folded to
the palette.

| chroma | 4 `#a80000` | 6 `#a85400` | 7 | 8 `#545454` | 12 | 14 `#fcfc54` | entries used |
|---|---|---|---|---|---|---|---|
| 0.0 | 0.0% | 0.8% | 15.7% | **82.9%** | 0.1% | 0.0% | 3 |
| 0.5 | 2.4% | 44.9% | 1.4% | 39.8% | 3.5% | 7.4% | 7 |
| **1.0** | **7.9%** | 63.5% | 0.0% | 20.2% | 0.7% | **7.1%** | 7 |
| 1.5 | 15.5% | 59.2% | 0.0% | 19.5% | 0.1% | 4.9% | 6 |
| 2.0 | 24.6% | 50.1% | 0.0% | 18.3% | 0.4% | 5.4% | 6 |

**This is the first thing in the whole thread that puts red 4 on the carpet.** At chroma 0 the
floor is 82.9% grey 8; at 1.0 it is 20.2% grey, with red 4 at 7.9% and yellow 14 at 7.1%. The
original complaint — "the carpet should be using 4 or 12, not 6 or 14" — is reachable from a
shader knob with no art, material or lighting change.

Note this also **voids the ticket's earlier "a saturation boost buys 1.3% and spends it on red"
finding**, which was measured on the swiftshader scene with blank floors and walls.

Caveat to check by eye: the chroma grade runs *after* the grain is added, so at k=1.0 the grain's
own chroma is doubled too. The frame may read noisier, not just colourier. `grain: 0` via the
flat-lens switch is the clean comparison.

**Resolved:** the verdict came back "very good" at k=2.0, so the doubled grain chroma is not a
problem at the working setting. The clean `grain: 0` comparison was never needed to settle it.

## Direction (stated, unproven)

The goal is to evaluate whether there is a **path to an old CGA-mode game** using the modern
pipeline — not to commit to one. Two things settled about that goal:

- **Adjusting the art for full colour is a later pass.** It is not what this mode is for.
- **A separate, CGA-native texture set is acceptable — as an option.** Palette-native art is a
  legitimate shape for this. But it is **not proven to work**, and the measurement above says a
  texture set alone is marginal: even a perfect `#a80000` albedo renders through this lighting to
  roughly `rgb(148,42,28)`, which is a **tie** between entry 4 and entry 6. Art cannot beat the
  lighting; it can only cooperate with it.

The blocker, stated plainly: **every chromatic entry in the palette is at full brightness, and
the warehouse renders everything at 55–75% of albedo.** No pixel in the main room is bright enough
to reach 4, 12 or 14. Until something addresses that, no texture set will produce colour — it
will only produce grey more efficiently.

> ⚠ **Partly falsified by the settled preset.** At exposure 2.3 + chroma 2.0 the frame does reach
> 4, 12 and 14 (0.3% / 2.0% / 1.6%). The claim survives only in its narrower form: at **exposure
> 1.0** nothing reaches them. "Art cannot beat the lighting" is still true; "no texture set can
> produce colour" was too strong, because the chroma grade reaches those entries without any art
> change at all.

## Captured, not designed: CGA mode as a delirium effect

> "Let's also consider that the 'CGA Mode' may become a delirium effect, but i think we'll still
> need to tune the style a little."

**Recorded as an open question, not a decision.** Nothing here is settled, so nothing is specced:
the mode may stay a debug presentation switch, or it may become the visual expression of delirium
(DESIGN.md §4.8 — sleep debt expresses itself exclusively as delirium, and the delirium bar is
already expected to take the `GOAL` row T50 freed in the DOS HUD).

What the measurements say about that idea, for whenever it is picked up:

- **The quantiser is the right shape for it.** It is purely post-processing — the last thing in
  `LensGrainShader`, after `OutputPass`, touching no material, geometry or albedo. Driving it from
  a delirium value is a uniform write, not a rendering change.
- **But the settled look is not delirium-shaped yet.** Exposure 2.3 blows 70.9% of the frame to
  white 15. That reads as *overexposed*, which is arguably right for a drug state and wrong for a
  palette. "Tune the style a little" is the user's own phrase and it is doing real work here.
- **It would need a ramp, and the pipeline has no partial state for one.** `cga` is a `> 0.5`
  branch: the frame is either full 16-colour or untouched. A delirium effect wants to cross-fade —
  a Bayer/ordered-dither threshold, or a chroma bleed before the snap, would both give a
  graduated state. `cgaChroma` is already a continuous knob in exactly that spirit and is the
  obvious place to start.

**Do not promote any of this to DESIGN.md until the user lands it.**

## Chroma 2.0, and the wood as a second tone

**Chroma default 1.4 → 2.0.** Measured first, at the user's standing pose. The wall was already
flat white 15 at 1.0 and 2.0 — the quantiser cannot make a 14-unit surface carry more colour — but
the floor went from three greys to a red/brown/yellow mix. 2.0 does nothing to the greys and adds
colour everywhere else, so there is no downside to take.

**Finding that reframed the rest: the paneling was red, not brown.** `#aa5f2d` lands on **light
red 12** across almost the whole light range, and dimming alone does not fix it — it walks toward
`RED 4`, still red. The user's read was right, and so was the diagnosis.

Why: the grade `L + (v-L)*(1+k)` **pushes chromatic colours further from the luma**, so a saturated
albedo amplifies its own hue. To fold to `BROWN 6` at every light level the albedo has to be
olive-leaning and *desaturated*: `rgb(105,85,20)` holds 6 from light 0.3 to 1.5 at chroma 0, 1.0
and 2.0. Every brighter, warmer candidate loses red 12 or yellow 14 somewhere in that range.

**So no single wood albedo can be brown under CGA and look like oak in full colour.** Oak is
`rgb(150,110,70)`; its R-G gap is too small to survive the grade and it folds to grey 8 at most
light levels — a grey stripe. CGA mode therefore gets **two tones**, swapped on `setCgaMode`
alongside the quantiser:

| mode | base | what it has to do |
|---|---|---|
| shipped | `#aa5f2d` | read as oak under white light |
| CGA | `#695514` | fold to `BROWN 6` at every light level, at any chroma |

The rail swaps too (`0x7a4020` → `0x554410`). **This is the one part of CGA mode that is not
post-processing** — quantiser, exposure and chroma are uniform writes, but an albedo is scene data.
Right trade for a debug presentation mode: a debug-only material costs one texture and one swap,
while re-toning the world's real wood to satisfy a 16-colour quantiser would change the game for
every player who never turns CGA on.

**The office computer screen is now OFF** — phosphor `0.9 → 0`, power LED `1.4 → 0`, emissive maps
retained so it is one number to re-light if the screen ever becomes a game-state object. It was a
self-lit white rectangle in an otherwise grey frame: exactly the kind of pixel that snaps to
white 15.

**Verified 12/12** (`/tmp/cga2.mjs`, metal): both wood canvases drawn and different, the map and
rail swap on CGA mode and revert exactly, the preset carries chroma 2.0 with exposure 2 / points 1
/ flat lens still in place, the 2.0 reaches the `cgaChroma` uniform, and nothing on the office desk
glows.

⚠ **Two of the first run's failures were the probe's fault, not the code's**, and both were
confirmed against the object before any code was touched:
- the map-swap assertion re-read `panelMat.map` **after** switching CGA back off, so it compared
  the restored value with itself and reported "no swap" for a swap that worked;
- the uniform assertion read `cgaChroma` in the same `evaluate()` that set the flag. The renderer
  is updated by an Angular `effect()`, which runs on a later turn, so the uniform was still 0.

**Unjudged: how the olive-leaning wood looks.** `rgb(105,85,20)` is chosen because of what it folds
to, and the maths has been right before — but it is a colour, and only the eye settles a colour.

## To check by eye

- Whether the warehouse's flat walls band badly enough to want the Bayer matrix.
- Whether the grain-turned-dither reads as texture or as noise. `grain: 0` is the clean answer.
- Whether the SSAO and the stink motes survive quantisation — a faint green mote against a
  green-adjacent palette entry may simply vanish.