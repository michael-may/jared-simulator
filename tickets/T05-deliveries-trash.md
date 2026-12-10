# T05 — Deliveries, carryable packages, trash

**Spec:** DESIGN.md §4.2 (deliveries in; packages carryable; trash feeds infestation —
infestation itself is backlog)
**Status:** todo · **Depends on:** T01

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