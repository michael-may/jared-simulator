# T11 — Persistence rework: SaveBackend port, hot/cold split, candle lifecycle

**Spec:** [docs/persistence.md](../docs/persistence.md)
**Status:** todo (Part B **blocked**) · **Depends on:** — for Part A; chart time-axis spike for Part B

> **Checked against the tree (2026-12-14): this ticket is accurate** — the only one so far whose
> claims all survived. `SaveBackend` appears nowhere in `src/`; `SaveSystem.save()` still swallows
> quota failures in a bare `catch {}` (`SaveSystem.ts:43`); `meta()` still `JSON.parse`s and
> migrates a full state per slot to draw a list (`:65`); `state.assets` is still in the snapshot
> (`types.ts:177`); `SEED_BARS = 90` is still fabricating backstory (`trading.component.ts:23`).
>
> **One thing has got worse since this was written.** Part A item 4 complains that autosave is "a
> full `JSON.stringify` of the whole state on the main thread every 30 game-sec". Since `90a192f`
> that is no longer the only stringify: `dispatch()` calls `persist()` after **every accepted
> command** (`GameEngine.ts:392`), so a player clicking through the desk stringifies the entire
> state — catalog, ledger, inbox, guns, crates — once per click. The fix that made saves trustworthy
> made this cost more frequent. It does not change Part A's plan (logs leaving the snapshot and IDB's
> structured clone both remove the string entirely), but the number to beat is now per-command, not
> per-30-seconds.

## Why split this ticket

Part A is unglamorous and removes every current failure mode. Part B is the visible work but is
**gated on an unresolved dependency** (the chart time axis, spec §7) — filing it as one ticket would
commit us to a build order built on an open question. Do A, spike the axis, then B.

---

## Part A — storage & snapshot (unblocked)

1. **`SaveBackend` port.** Storage becomes swappable; the engine stays synchronous and persistence
   is async at the `EngineService` boundary. **This is the prerequisite that makes every later
   choice cheap** — do it first even though nothing visibly changes.
2. **IndexedDB via the `idb` wrapper** for anything that grows. SQLite deliberately deferred
   (spec §1) — a save is a snapshot document, not a database.
3. **Split hot snapshot from append-only logs.** Bounded snapshot (one record per slot) vs
   ledger / inbox / event log. **One DB with a `slot` discriminator** on every record.
4. **Fix the four known bugs** (spec §6), independent of backend:
   - `SaveSystem.save()` swallows quota failures in `catch {}` — a player can lose a save and be
     told nothing. Surface it.
   - `meta()` re-parses six full states to draw a slot list — store slot metadata separately.
   - Autosave is a full `JSON.stringify` of the whole state on the main thread every 30 game-sec.
     Logs leaving the snapshot shrinks this; IDB's structured clone removes the string entirely.
   - `assets[]` writes static catalog config into every save. Only `price` is dynamic.
5. **`navigator.storage.persist()`** — Safari ITP evicts site data after ~7 days without user
   interaction. This is the real threat to a browser-game save.

## Part B — candles & backstory (BLOCKED on the axis spike)

6. **Spike the chart time axis first** (spec §7). Prices only move while the market is open, so
   game-time bars have overnight/weekend gaps. Candidates: `elapsedMs` (gaps show as voids),
   lightweight-charts **business-day format** (current lean), or an ordinal axis with custom labels.
   **Needs a spike, not a paper decision.** Current code dodges this with a wall-clock axis _and_
   fabricated `SEED_BARS` backstory — both are load-bearing fictions that must come out.
7. **Candles become engine state on `elapsedMs`** (currently component-local, wall-clock bucketed):
   - fine = 1 tick (2 game-min), keep **last 3 trading days** (~585 bars/asset, ≈ today's
     `MAX_BARS = 600`, so no loss in chart feel)
   - **daily OHLC forever** (~1,250 rows/year for the whole catalog)
   - compress at **session close**; drop fine data beyond the window. The coarsest level _is_ the
     archive — no separate cold tier.
   - keep full **OHLC**, not high/low or close alone — same cost, strictly more information.
8. **Decouple sim from display.** The §4.4.1 automation thresholds must evaluate on **live ticks,
   not bars**, or compressing old data changes bot behavior. The naive implementation couples them.
9. **`InvestableDef` characterization + deterministic backstory** (spec §5). Generate the initial
   chart history from the asset's characterization, terminated at the live price. **It must stay
   consistent with the asset's real volatility/drift model** — otherwise players learn to read
   charts that don't match the live tape, which defeats the "read the news for alpha" skill.

## Done when

**Part A**

- [ ] `SaveBackend` port in place; engine still synchronous and headless-testable.
- [ ] Logs live outside the snapshot; old saves still load (migration test).
- [ ] Quota failure is **visible to the player** — test by filling storage.
- [ ] Slot list renders without parsing full states.
- [ ] Autosave no longer stringifies the whole state on the main thread.

**Part B**

- [ ] Axis decision made and recorded before any candle work starts.
- [ ] `SEED_BARS` fabrication is gone or explicitly marked as non-real backstory.
- [ ] Candle history survives a reload; fine data drops past 3 trading days; daily bars persist.
- [ ] Compression at session close produces correct daily OHLC (headless test).
- [ ] Automation-threshold evaluation is provably independent of retention (test: compress hard,
      confirm bot fires at the same tick).

## Explicitly NOT in this ticket

- **Event sourcing.** The event log is a record, never a replayable source of truth (spec §3).
- **Deriving history from a seeded RNG.** System events break it — history stops being a pure
  function of `(seed, tickIndex)`. (Seeding the _simulation_ RNG is a separate, optional idea;
  it does not complicate events. See ARCHITECTURE.md §6.)
- **Investable slots** (DESIGN.md §4.8) — captured but undesigned; four forks open.
- SQLite, unless a native/desktop build is on the table.

## Notes / risks

- Part A step 1 looks like pure plumbing and is easy to skip. Don't — it's what keeps every later
  storage decision reversible.
- Part B step 6 is the only genuine unknown. If the business-day format fights us, fall back to
  the ordinal axis rather than forcing `elapsedMs` gaps.
- Retention numbers (3 trading days) are **prototype tuning**, not design authority.
- **Found and fixed outside this ticket: the intro arc was never saved.** A player reported that a
  reload kept the net worth but not opened mail or desk positions. The engine round-trips fine in
  isolation, which is the tell that the problem was _when_ we save, not _what_: the only automatic
  saves were `newGame` and a 30 s autosave inside `tick()`, and `tick()` returns at the onboarding
  gate until the desk is live. Whole-state snapshots are atomic, so a partially-lost save is
  impossible — a save that looks half-empty is a save from an earlier moment. Fixed in `90a192f`
  (per-command save, phase guard, account validation); invariants in ARCHITECTURE.md §3.5, the
  remaining unload bound in docs/persistence.md §6 item 5. Covered by `prototype/smoke-save.mjs`.
- **When a save looks "partial", suspect the write time before the serializer.** JSON round-trips
  a whole state or it round-trips nothing; the only way to lose _some_ of it is to have written a
  different, earlier state.
