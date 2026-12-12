# T01 — Gray-box multi-room map

**Spec:** DESIGN.md §4.2 (room table + "one contiguous map" settled)
**Status:** ✅ done (2026-12-10) · **Depends on:** —

## What

Replace the single 30×20 room with a contiguous walkable map containing all six zones
from the spec: office/computer room, loading dock, storage room (holsters), main work
room, photography room, outgoing/"out" area — plus an exterior wall reserved for the
front door (T06). Gray-box only: walls, doorways, floor labels. No props yet beyond
what exists (gun/holster pickups).

## Prototype decisions (flag, don't spec)

- Outgoing area as **room vs. work-room zone** is an open design choice — pick one for
  the prototype and mark it as a playtest question.
- Metrics/layout are explicitly TBD in the spec; any numbers here are prototype-only.

## What was built (as-built notes)

- 34×24 m footprint (`WarehouseRenderer.ts`): Office / Photo Room / Storage (north row,
  z −12..−2), Loading Dock / Main Work Room (south), Outgoing = **green floor zone inside
  the work room** (the room-vs-zone playtest question — chose zone).
- Walls generated from a data table (`WALLS`) with door gaps + lintels; per-axis AABB
  collision (slide along walls). Gun pile moved to work room, holsters to Storage.
- Room labels = canvas-texture sprites; front door = frame + "OUTSIDE PLACE" sign prop
  on the south wall (mechanics = T06). HUD shows current room (`onRoomChange`).
- Dev hooks (prototype-only): `window.__engine`, `window.__warehouse`.
- Smoke test: `prototype/smoke-t01.mjs` (7 steps: spawn room, zone walk, wall blocks ×2,
  doorway ×2) — all passing. Playwright imported via absolute path from a sibling
  project (NODE_PATH doesn't work for ESM).

## Known issues (not bugs for this ticket)

- **Old saves load with pre-map gun/holster coordinates** (guns can end up inside walls).
  No save schema versioning in SaveSystem. Playtests start new games; revisit only if
  it bites (candidate backlog item: schema version + coordinate migration).

## Done when

- Player can walk from every room to every other room without teleporting or clipping. ✅
- HUD shows the current room name (cheap: zone AABB check). ✅
- Trading computer sits in the office; holsters in storage; dock has floor space for
  a delivery pile (T05 will use it). ✅ (holsters moved; computer prop = T02)
- `npx ng build` passes; Playwright smoke walk recorded via screenshot workflow. ✅
  (`smoke-t01.mjs`, screenshots in /tmp/t01-*.png)
