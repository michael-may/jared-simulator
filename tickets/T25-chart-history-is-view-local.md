# T25 — The chart's history is view-local fiction: every view swap re-rolls the past

**Status:** todo · **Depends on:** — · **Found:** chart review, 2026-08-14

> **Re-checked 2026-12-21: the defect is still live.** `SEED_BARS = 90` is still in
> `src/app/trading/trading.component.ts:29` and still fabricates history in the view, so every
> view swap re-rolls the past. This ticket has **no checklist at all**, which is why it read as
> empty. Overlaps [T11](T11-persistence.md), which carries "`SEED_BARS` fabrication is gone or
> explicitly marked as non-real backstory" and the axis decision — one of the two should own it
> before either is picked up.

## The symptom the player reported

> "It normally looks accurate, but sometimes there appear to be random flips or adjustments to some
> of the data points… sometimes I'll see a green block turn red or drop down or rise one unit while
> the rest of the graph stays in the same general place."

## What was measured (2026-08-14, headless chrome, `?modern=1`, real onboarding arc)

**Ruled out first**, because the obvious suspects are clean:

- **Historical candles never mutate in place.** Spied the component's bar map and diffed it every
  500 ms for 20 s: **zero** changes to any bar that was not the live (rightmost) one. `pushCandles()`
  only ever touches `bars[bars.length - 1]`, which the diff confirms.
- **No out-of-order data.** lightweight-charts logs a warning when `series.update()` is handed a time
  at or before the last bar; the console was silent.
- **The engine has exactly one price writer.** `updatePrices()` (`GameEngine.ts`), called from one
  site. Nothing rewrites `asset.price` on load, session change or liquidation.

So the "random adjustments" are **not** the chart corrupting its own data. What it is:

**The whole history is re-synthesized whenever the chart component is re-created.**
`TradingComponent.seedHistory()` runs in `ngOnInit` and invents 90 random bars
(`close = asset.price * (0.9 + Math.random() * 0.2)`, random walk from there). `app-trading` sits
behind `@if (dosView()) { <app-trading-dos /> } @else { <app-trading /> }` in `app.html`, so
**toggling DOS ⇄ modern destroys it and builds a new one — with a different random backstory.**

Measured: toggled to the DOS view and back, then diffed JRC's bars at every timestamp present in both
snapshots. **91 of 91 historical bars changed**, at identical timestamps, while the engine's live
price never moved:

```
t=1797387465   before 40.44|41.84|39.80|41.20
               after  49.36|49.79|48.43|48.98     <- same instant, different history
```

That is precisely the reported symptom: the bars stay in the same general price region (the seed is
anchored to the live price ±10%) and the same timestamps, so "the rest of the graph stays in the
same general place" — but the shape underneath is new, so individual candles flip colour or shift a
unit. The player is not imagining it; **the past is being rewritten under them.**

The warehouse half was **inferred** for a while. It is now **measured**: `debugUnlockWarehouse`
moves the phase to `warehouse`, the DOS chart stops existing while there, and coming back by the
real `returnToTrading` command yields a series sharing **0 of 42** samples with the one held on the
other side. The view swap was re-measured the same way and agrees — **0 of 42** shared.

## Re-probe: the drawing side is sound (2026-12-14)

Re-measured after the LO/HI-window and per-sample-colour fixes, because the complaint came back in
different words. Three things, all measured with a throwaway Playwright probe reading
`TradingDosComponent.closes` through `ng.getComponent` — no hooks in shipped code:

| Claim | Result |
|---|---|
| The historical series is never rewritten | ✅ 0 of 40 polls changed any existing sample |
| A sample's own colour never changes | ✅ 0 of 40 polls — colour is a pure function of its neighbours |
| The chart re-seeds on a view swap / warehouse visit | ❌ **0 of 42 shared** both ways — still true |

So **no individual data point is being recoloured or moved.** What still moves under the player is
the **viewport**, and there are two distinct mechanisms:

1. **The normalisation window slides.** `LO`/`HI` are computed over the *visible* window
   (`bars.slice(-(BW-2))`), so every append re-maps every visible column. Measured: the window
   changed on 4 of 20 polls. This one is intentional and `term.area()` does it deliberately
   (window first, then normalise over that window).
2. **The series scrolls.** `bars` is always the *last* 29 samples, so an append drops the oldest and
   shifts everything one column left. Column `i` now shows the sample that was at `i+1`. On a noisy
   series that reads as individual blocks flipping colour while the overall shape holds — which is
   the report, and it is **not** the T25 rewrite.

Mechanism 2 is worth a design answer even after the state-ownership fix: the DOS sparkline has **no
time axis and no gridlines**, so a scroll that moves one column per game minute (≈ one column per
real second at 60×) has nothing for the eye to hold onto. Options are a slower cadence, an axis, or
a window that rescales less often. Not decided here — this ticket owns state, not chart ergonomics.

**Control for the measurement itself:** the same probe run against an untouched component shows
append-only growth (42 → 45 samples, all 42 shared), so "0 of 42" is not a broken reader.

## Why this is worse than a cosmetic bug

1. **The DOS view and the modern view keep two independent buffers.** The DOS chart draws from
   `TradingDosComponent.closes` (a 240-sample sparkline, seeded by its own `seedHistory()`); the
   modern chart draws from `TradingComponent.candles` (90 seed bars + OHLC). They are seeded at
   different moments from different random walks, so **the two views show different histories for the
   same asset at the same instant.** Switch views and the price shape changes.
2. **It is unfalsifiable fiction.** Positions, `avgCost`, realized P&L and cash all live in the
   engine and survive a view swap — `smoke-t13` asserts "switching views preserves positions." The
   chart is the one thing on screen that does *not* survive, so the player's own trade history is
   drawn against a tape that contradicts it.

## What the ticket must decide (open — do NOT guess in code)

1. **Where does chart history live?** Candidates: engine state (saved, consistent, but it is the
   largest blob in the save and the prototype's saves are already fragile); a singleton Angular
   service that outlives view swaps (survives toggles, not reloads); or derived deterministically
   from a per-run seed (survives everything, but "history" then has to be a function of game time and
   the real price path, which is a real design task). **This is a state-ownership decision, not a
   rendering one — it belongs to the §3.3 GameState design pass.**
2. **Does history belong in the save at all?** If the engine owns it, a loaded run restores its tape.
   If it is regenerated, a loaded run gets a new past. Both are defensible; they are not the same game.
3. **One history or two?** Whichever owns it should feed **both** views, or the two charts keep
   disagreeing. That means the DOS sparkline and the modern candles read one series — the DOS view
   would need OHLC or a close-only contract that satisfies both.
4. **Is synthetic backstory still wanted?** `seedHistory()` exists so "the chart isn't empty". If
   history becomes engine-owned, the first minutes of a run are genuinely empty and the chart starts
   flat/short. Decide whether an empty chart at run start is acceptable, or whether the seed moves
   into the engine as an explicit "opening print".

## Smaller defects found alongside (mechanical, no design call needed — fix or fold in as suits)

- **`changePct()` in the modern view compares against a fabricated number.**
  `seedHistory()` ends with `this.sessionOpen.set(asset.symbol, bars[0].open)` — `bars[0]` is the
  **oldest of the 90 synthesized bars**, not the session open. So the headline % change is measured
  against a random price from ~7 minutes ago. The DOS component has a comment saying exactly why this
  is wrong and deliberately scopes its window to `CHG_WINDOW = 29` ("the seed is a synthetic random
  walk, so an all-history figure is meaningless noise — it read +12.7% on a flat market"). **The
  modern view does the thing the DOS view was fixed to avoid.** Whatever replaces the seed should
  also give `sessionOpen` a real definition.
- **Degenerate zero-range bars.** `pushCandles()` opens a new bar with `open = last.close` and
  `high/low = max/min(open, price)`; if no price tick landed inside the new bucket it is
  `open === high === low === close`, which lightweight-charts draws as a dash. Measured in a frame:
  `o36.46 h36.46 l36.46 c36.46`. Harmless but it reads as a stray mark.
- **Stale comment.** `BAR_SEC`'s `/** one candle per 5s of wall-clock time (~2.5 market ticks) */`
  is out of date since the market moved onto the game-minute grid (ARCHITECTURE.md §3.1): a tick is
  now ~1 real second, so it is ~5 market ticks per candle.
- **Two clocks for one picture.** Bars bucket on **wall-clock** `Date.now()` while prices move on the
  **game** clock. The comment at `seedHistory()` says the wall-clock axis is deliberate
  ("lightweight-charts requires ascending positive times"), which is fine for the axis — but it means
  the chart's time axis and the game's clock are unrelated, and the top bar can read 09:40 while the
  chart's axis reads 02:20. Decide whether that is acceptable or whether the axis should carry game
  time.

## How we'll know it's done

- **The reported symptom is gone and provable:** toggle DOS ⇄ modern (and visit the warehouse and
  back) and the chart's history is **byte-identical** before and after — the same assertion this
  ticket's probe made, kept as a test rather than deleted. Today that test fails 91/91.
- **The two views agree:** at the same instant, the DOS sparkline and the modern chart show the same
  price path for the same symbol.
- `changePct()` no longer reads a synthesized bar; if it is windowed, the window is named and stated.
- A decision (not a code comment) on where chart history lives lands in DESIGN.md/ARCHITECTURE.md,
  with a Decisions Log row.