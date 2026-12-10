# T01 — Gray-box multi-room map

**Spec:** DESIGN.md §4.2 (room table + "one contiguous map" settled)
**Status:** todo · **Depends on:** —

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

## Done when
- Player can walk from every room to every other room without teleporting or clipping.
- HUD shows the current room name (cheap: zone AABB check).
- Trading computer sits in the office; holsters in storage; dock has floor space for
  a delivery pile (T05 will use it).
- `npx ng build` passes; Playwright smoke walk (dock→office→work room) recorded via
  the existing screenshot workflow.