# Persistence & Data Lifecycle

**Status:** design settled for v1; **not yet implemented**. Several items are explicitly flagged
as open (§8) — don't treat this as a build spec until those are resolved.
**Relates to:** ARCHITECTURE.md §3.5 (SaveSystem), DESIGN.md §4.1 (investables), §4.3 (events).

---

## 1. Storage backend: IndexedDB

**Decision:** IndexedDB (via the `idb` wrapper) for anything that grows. SQLite considered and
deferred.

Why not SQLite _now_:

- **A save is a snapshot document, not a database.** The engine reads `state.accounts.business`,
  never queries. SQLite earns its keep on indexes, partial reads, and joins — a save has none.
- **The engine is synchronous and headless-testable** (ARCHITECTURE §1, §3.4). SQLite-in-browser is
  WASM (~1 MB) and async-loads; letting that reach `GameEngine` costs us the fake-clock tests.
- **SQLite in the browser still sits on a browser storage backend** (wa-sqlite → OPFS, sql.js →
  you persist the bytes yourself). It's a layer above, not an alternative to.
- **Our query workload doesn't need SQL.** "Sum settled bills" and "every bill I ever missed" are
  five-line reduces over data small enough that scans are fine.

Revisit SQLite if any of these become true: **(a)** a native/desktop build (where `node:sqlite` is
native and free), **(b)** ad-hoc cross-run analytics become a real feature, **(c)** hand-rolled
migrations actually bite.

IndexedDB notes worth remembering:

- `put()` is insert-or-replace by primary key — that _is_ the upsert.
- Only primary-key or index lookups; anything else is a cursor scan. `index.get()` returns the
  **first** match only — a silent bug if you assume uniqueness.
- **Auto-commit footgun:** an IDB transaction commits when no requests are pending. Never `await`
  a non-IDB promise inside a transaction block.
- Schema changes happen in `onupgradeneeded`; renaming an index = delete + recreate.
- **Safari ITP evicts site data after ~7 days without user interaction.** This is the real threat
  to a browser-game save, not any deprecation — IndexedDB is not deprecated. Use
  `navigator.storage.persist()`. _(Vendor roadmap claims here are from memory; verify against
  caniplus before relying on them.)_

---

## 2. Data categories

Sorted by access pattern, because that's what determines the store:

| Category                    | Contents                                                                                                                           | Growth              | Access                    | Store                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------- | -------------------------------- |
| **Snapshot (hot)**          | accounts, prices, positions, margin state, world objects (guns/packages/trash/holsters), flags, `scheduled[]`, `triggers[]`, debug | **bounded**         | load whole, replace whole | one record per slot              |
| **Ledger** (append-only)    | `transactions`                                                                                                                     | unbounded           | time range, kind/status   | IDB, index `(slot, atMs)`        |
| **Inbox** (append-only)     | `emails`                                                                                                                           | unbounded           | time range, tag           | IDB                              |
| **Event log** (append-only) | rules fired, triggers raised, news                                                                                                 | unbounded           | time range, type          | IDB                              |
| **Candles**                 | see §4                                                                                                                             | bounded + tiny tail | range per symbol          | IDB                              |
| **Static config**           | investables, events, holidays                                                                                                      | fixed               | read once at load         | bundled assets — **never saved** |

**One DB, with a `slot` discriminator** on every record, so cross-run queries stay possible and
slot deletion is `deleteByIndex('slot')`.

### Logs out of the snapshot reduces migration pain

`loadSlot` currently hand-repairs missing `emails`/`transactions` and a missing pending-bill row.
That logic exists _because_ they live in the snapshot and churn with it. Append-only records
tolerate missing optional fields far better, so pulling them out concentrates schema churn in the
snapshot, where a real version field belongs.

This is safe because **ARCHITECTURE.md §3.6 already settled that the ledger is a record, not the
source of truth** — engine fields are authoritative. So snapshot and logs need no cross-store
atomic transaction; the snapshot may simply be ahead.

---

## 3. Not event sourcing

The event log is a **record**, not a replayable source of truth. Rebuilding `GameState` by
replaying events would be elegant and would fight "GameState is the authoritative object"
(ARCHITECTURE §3.3). Recorded as a deliberate non-goal so it isn't re-proposed.

---

## 4. Candle lifecycle

### The real numbers (measured, not estimated)

- `MARKET_TICK_MS = 2_000` is in **elapsedMs**, and `dt` is real time × `timeScale` — so a price
  tick is every **2 real seconds = 2 game-minutes**.
- Session 9:30–16:00 = 390 game-min = **390 real seconds** → **195 ticks per asset per session**.
- **5 assets.** A full trading day is 975 ticks across the catalog.

There is **no capacity problem here.** A year of raw ticks is ~244k points ≈ 2 MB as typed arrays.
This is a _resolution and legibility_ design, not a storage one.

### The scheme (settled)

```
live tick (2 game-min)  →  fine candles, last 3 trading days  →  daily OHLC, forever
```

| Level     | Period              | Bars/asset/session | Retention                                            |
| --------- | ------------------- | ------------------ | ---------------------------------------------------- |
| **Fine**  | 1 tick (2 game-min) | 195                | **last 3 trading days** (585/asset, rolling)         |
| **Daily** | 1 session           | 1                  | **forever** (~1,250 rows/year for the whole catalog) |

- **3 trading days ≈ 585 bars**, which is essentially the current `MAX_BARS = 600` chart window —
  we lose nothing in how the chart feels today.
- **Keep full OHLC**, not "high/low" or "close" alone. OHLC is four numbers, the same storage cost,
  and strictly more information — dropping open or close breaks the ability to draw a coherent
  candle series when zooming back.
- **Compression trigger: session close (16:00).** Roll the session's ticks into a daily bar, drop
  fine data beyond the 3-day window. `MarketCalendar` already knows sessions, so this is not new
  machinery.
- **The archive question answers itself.** The coarsest level _is_ the archive — daily bars for a
  year are 250 rows/asset. Don't build a separate cold-archive tier for data that's already tiny.
  The only reason to would be tick-level replay of an old period; nothing needs that.

### Irreversibility is a deliberate cost

Once fine bars are dropped they're gone. Accepted because nothing in the design needs intraday
replay. Write this down so it isn't rediscovered as a bug later.

### Bars are display; the simulation is not

DESIGN.md §4.4.1's automation ladder (thresholds → auto-trade bot → professional broker) must
evaluate thresholds against **live ticks, not bars**. Otherwise the bot fires up to a bar-period
late, and compressing old data would change bot behavior. Keep retention purely about chart window
and review. The naive implementation couples these — don't.

### Known extension, not built

Fine→daily is a ~390× resolution jump, which may feel jarring on zoom-out. A 30-minute intermediate
level (~13 bars/asset/day) is cheap if it turns out to matter. **Don't build it until playtests say
so.**

---

## 5. Synthetic backstory from asset characterization

The chart needs history before the player has any. Today it **fabricates** it — see §7.

**Decision:** each `InvestableDef` carries a performance characterization, and the initial history
is **generated deterministically** from it, terminated at the live price so there's no visual
discontinuity.

- `InvestableDef` already has `flavor?` — the natural hook. Add characterization fields (e.g.
  `drift`, and possibly `backfillDays` / `historySeed`).
- MEME gets a violent pump-and-dump backstory; GUN gets a flat, boring one. This is **content**, so
  it belongs in the JSON catalog like everything else.
- Costs nothing to store and is stable across reloads.

**Trap to avoid:** DESIGN.md §4.3 says the player learns to read the news for alpha, and that
reading skill is the point. If chart history is synthetic and decoupled from real price dynamics,
players learning to read charts are learning a lie. The generated backstory must be **consistent
with the asset's actual volatility/drift model**, not merely plausible-looking.

Rejected alternative: **deriving history from a seeded PRNG instead of storing it.** This is what
system events break — once a news shock intervenes, history is no longer a pure function of
`(seed, tickIndex)`, and regenerating it means replaying the event log in lockstep. Event sourcing
for prices is more machinery than the problem is worth.

Note this is _different from_ seeding the simulation RNG, which does **not** complicate events at
all (events still mutate prices directly) and would buy reproducibility for debugging. That option
remains open (§8) — it's a nice-to-have, not load-bearing.

---

## 6. Known problems to fix, independent of backend

1. **Quota failure is silently swallowed.** `SaveSystem.save()` ends in `catch {}`. A player can
   lose a save and the game says nothing. Surface it.
2. **`meta()` re-parses six full states** to render the slot list — browsing is O(total save size),
   not O(slots). Slot metadata must be stored separately.
3. **Autosave is a full `JSON.stringify` of the entire state on the main thread**, every 30 game-
   seconds. As logs grow out of the snapshot this hitch shrinks; it's write amplification, not
   capacity, and IndexedDB's structured clone sidesteps it (store the object, no string).
4. **`assets[]` is written into the save** but is static catalog config plus one dynamic field. Only
   `price` belongs in the snapshot; name/category/volatility are duplicated into every save for
   nothing.
5. **Nothing is written on unload, so tick-driven drift since the last write is still lost.** The
   per-command save (ARCHITECTURE.md §3.5) covers everything the _player_ did, and rule-delivered
   mail now writes on delivery; prices moving, rust accruing or a bill firing between commands are
   still only covered by the 30 s autosave. Close the tab 5 s after a bill paid and the bill is
   un-paid again on reload.

   The obvious fix — save on `pagehide` — is not free, because the menu deletes slots _outside_ the
   command path (`save.remove()`). A game still in memory keeps its slot number, so any command
   dispatched after a delete would rewrite the file the player just deleted. Unload-saving needs the
   menu to drop the in-memory slot first; until then the bound stands.

   Note this is the _opposite_ failure from the one that was fixed here: losing 30 s of market drift
   is annoying, losing the whole intro arc is a broken game. The first is a tuning problem, the
   second was a correctness one.

---

## 7. Chart-axis problem (open — needs a spike)

Prices only move while the market is open, so game-time bars have enormous gaps: overnight,
weekends, holidays. lightweight-charts requires ascending positive times and renders gaps as empty
space.

The prototype currently dodges this two ways, both of which are load-bearing fictions:

- The axis is **wall clock** (`Date.now()`), not `elapsedMs` — because elapsedMs is ~0 on a fresh
  game and the lib requires ascending positive times. This is the known gotcha in AGENTS.md.
- `trading.component.ts` **synthesizes `SEED_BARS` of random-walk backstory** on every load
  (`// synthesize a little backstory so the chart isn't empty`), unseeded, and not reliably
  connected to the live price.

So "historical trade data" today isn't missing — it's **invented, and different every reload.** Any
feature built on it inherits that. §5 replaces the fiction with designed, deterministic backstory;
the axis itself still needs deciding:

- **(a)** `elapsedMs` as the axis — monotonic and unique, but overnight/weekend gaps show as voids
- **(b)** lightweight-charts **business-day format** — the library handles session gaps natively;
  this is what it's for. **Current lean.**
- **(c)** **ordinal axis** (bar sequence) with custom labels — bulletproof, loses natural zoom, but
  this is a game chart, not a Bloomberg terminal

Needs a spike, not a paper decision.

---

## 8. Open questions

- **Time axis** — (a)/(b)/(c) above. Spike required. _(Highest priority: it gates §4 and §5.)_
- **Seeded simulation RNG** — reproducible playtests and debuggable bugs, and it does _not_
  complicate system events. Optional; not load-bearing.
- **Backstory seed scope** — per-asset (identical MEME history every run) or per-slot (varies)?
  Leaning per-slot.
- **Retention tuning** — "3 trading days" and the daily-forever tail are settled in shape but the
  numbers are prototype tuning, not design authority.
- **Log retention policy** — cap the inbox? Prune event logs? Keep the ledger forever (smallest)?
  Unbounded growth needs a rule per category, not just a store.
- **Do fine candles persist across reloads** — yes, presumably (otherwise a reload wipes the
  intraday chart), but confirm the flush cadence.

---

## 9. Shape of the change

1. `SaveBackend` port — storage becomes swappable; engine stays synchronous, persistence is async
   at the `EngineService` boundary. **This is the prerequisite that makes every later choice cheap.**
2. Split hot snapshot from append-only logs; fix §6 items 1–4.
3. Candle engine state on `elapsedMs` (fine + daily), session-close compression.
4. Time-axis spike (§7), then chart rewiring.
5. `InvestableDef` characterization + deterministic backstory generation.

Steps 1–2 are unglamorous and remove every current failure mode. Steps 3–5 are the visible work.
