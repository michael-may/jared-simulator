# T05 — Deliveries, carryable packages, trash

**Spec:** DESIGN.md §4.2 (deliveries in; packages carryable; trash feeds infestation —
infestation itself is backlog)
**Status:** ✅ done (2026-12-10) · **Depends on:** T01

## What

- Each business day a **shipment arrives at the loading dock** (stack of box props from
  the gun GLB pipeline or plain crates — placeholders fine).
- Packages are **carryable**: pick up from the dock, carry anywhere, drop.
- **Opening** a package (interact) spawns its guns into the world at the opening spot
  and leaves **trash on the floor**.
- Trash: visible mess + a **dirtiness meter** in the HUD. No health effect, no
  infestation coupling yet (backlog) — the meter exists so playtests can see the
  management consequence.

## Done when

- Day 1 shipment spawns at the dock; carrying + opening works anywhere.
- Opened packages leave trash where they were opened (dock vs. work room visibly differs).
- Dirtiness meter rises with un-cleared trash (cleanup mechanic itself can be as simple
  as hold-interact to pick up trash).

## What was built (as-built notes)

- **Engine**: `Package` + `TrashItem` types; `Gun.packed` flag (sealed in a crate,
  hidden in-world, fouling paused). `spawnDelivery()` drops a crate (2–3 random
  guns) inside `DELIVERY_ZONE` at the Loading Dock; day-1 crate spawns in `newGame`,
  then one per business day ≥ 08:00 via `lastDeliveryDay` (same once-per-day guard
  as settlement; save-migrated with `?? []` / `?? ''`).
- **Commands**: `pickupPackage` (exclusive with carrying a gun and vice versa),
  `dropPackage {x,z}`, `openPackage {id,x,z}` (unpacks guns in a row 0.9 m behind
  the opening spot, leaves one trash pile at the spot), `collectTrash {id}`.
- **Renderer**: crate prop (box + lid + tape), crumpled-trash dodecahedrons, crate
  view-model while carried; nearby targets `package` / `openpkg` (carrying wins over
  everything) / `trash`; packed guns hidden.
- **HUD**: carrying-crate row (E — open here · Q — set down) + **Dirt meter**
  (`trash.length / 12`, capped); trash cleaned with a single E press.
- Renderer `pos` made public so the component can pass player position into
  position-parameterized commands.
- Verified by `prototype/smoke-t05.mjs` (10 steps, all PASS) + screenshot of the
  crate on the dock.

## Known issues

- **Fixed during build**: odd-count crates originally spawned the middle gun exactly
  on top of the trash pile (nearest-target tie went to the gun); guns now sit in a
  row behind the opening spot.
- Nearest-target-wins means trash under a gun row can need a step back to clean —
  acceptable; watch in playtests whether trash management gets ignored (T09 question).
