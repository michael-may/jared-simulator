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
- `blender-asset-builders.py` — verified low-poly gun GLB generators (pistol / shotgun / AR-15): bpy-only, run in Blender or via the mcp-for-blender `execute_code` handler; header documents export conventions + gotchas
