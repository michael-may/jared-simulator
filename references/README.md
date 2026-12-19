# references/ — semi-durable snippet store

Code and style snippets worth **keeping even if the prototype gets wiped**. This is the middle ground between:

- **Prototype code** (disposable — see AGENTS.md)
- **Specs** (`DESIGN.md` / `ARCHITECTURE.md` — the durable record of *decisions*)

Here lives verified *implementations*: chart setups, renderer patterns, tricky fixes, CSS themes — the "how it was done" that would otherwise be re-derived from scratch during the proper build.

## Rules
- **Only save things that were verified working** (built + playtested), not aspirational code.
- Each snippet is a small standalone file (`.ts`, `.scss`, or `.html`) **plus a short header comment**: what it does, where it came from, what it depends on, and any gotchas.
- Name files descriptively: `candlestick-chart-setup.ts`, `pointer-lock-fps-controls.ts`.
- If a snippet encodes a *decision* (not just an implementation), also note it in the specs — specs stay the source of truth.
- Snippets may rot; the header comment should say enough that future-us can judge whether it still applies.

## Contents
- `candlestick-chart-setup.ts` — lightweight-charts v5 dark-theme candlestick config + 5s bar aggregation (from the trading UI rewrite)
- `trading-platform-layout.scss` — watchlist | chart | order-ticket grid layout, TradingView-style palette
- `glb-bounds.mjs` — prints a GLB's bounding box straight off its JSON chunk (no three.js, no deps). Written because the glTF export **mirrors Y** (`glTF.z = −Blender.y`), so the debug turntable's camera at glTF +Z is always looking at a gun's RIGHT flank — which is how the FG 42's left-side magazine got reported as still wrong twice while sitting where it belongs. Header documents the axis mapping and how to read it.
- `blender-asset-builders.py` — verified low-poly gun GLB generators (pistol / shotgun / AR-15): bpy-only, run in Blender or via the mcp-for-blender `execute_code` handler; header documents export conventions + gotchas
- `blender-gun-model-pass.py` — the seventeen named guns + holster prop (tickets T29–T37, T42, T44), same conventions plus the **check-render harness** the older file lacked: ortho, subject-isolated, two views per gun, written to a scratch dir. Header documents the `Ry(θ)` sign rule (grips vs stocks), why check renders must be ortho and isolated, and the cylinder-in-profile trap. Runs clean end-to-end via `blender --background --python` (re-verified 2026-12-19). Python grip was reworked the same day after the T39 turntable showed it as a flat plank — five raked segments, not one box; see the ticket. Later the same day ([T41](../tickets/T41-second-review-pass.md)) it gained two harness upgrades that are the reason to keep it: **`check_floating()`**, which warns about any mesh island whose bounding box touches no other island's (found two detached parts nobody had reported), and **both-flank check renders** — with +X the muzzle and +Z up the gun's right side is **−Y** (`right = forward × up`), and two builders had it inverted with the view labels inverted alongside, so mirrored guns looked correct on screen. [T42](../tickets/T42-smgs-and-pistols.md) added the four SMGs and three pistols and one more harness fix: `render_check` framed by the widest axis only, so `ortho_scale` covered the horizontal and every **pistol came back cropped** at muzzle and mag floor — a crop that reads as a modelling fault. It now fits both axes against the render's aspect (`spans[2] * 1.15 * w / h` — **w/h**, not h/w; the inverted version reproduces the same crop). [T44](../tickets/T44-p90-ps90.md) added the P90/PS90 pair from one builder with a `ps90` flag, and is the ticket for reading a reference as **fractions of overall length** rather than recalling the gun — the remembered magazine length was 30% of the body where the photo says 51%. It also notes the Commons `generator=search` endpoint rate-limits: a 75 s pause cleared a 429 where the `pageimages` endpoint never did
