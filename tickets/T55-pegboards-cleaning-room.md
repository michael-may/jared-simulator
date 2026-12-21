# T55 — Pegboards in the cleaning / mod room

**Status:** ✅ done (2026-12-21) · **Area:** render

*"Add pegboards to the back wall in the cleaning/mod room. Brown rectangles with a uniform grid
of holes."*

## Why

The cleaning / mod room is where fouling comes off a gun, and it is the emptiest room in the
building: one bench against the south wall and nothing on the walls. A tool wall is what says
"workshop" rather than "empty room with a table".

## What "back wall" means here

Cleaning / Mod is `x -5..5, z 12..19`; the door is at `x = 0` on the `z = 12` wall, so you walk
in heading south. The bench (`BENCH_POS = [0, 18]`) sits against the **south** wall at `z = 19`.
The back wall is therefore the south wall — the one behind the bench, which is also the wall a
tool board belongs on.

## Design

Brown boards on the south wall with a uniform grid of holes. Boxes only, per the standing rule —
the holes are dark inset boxes, the same trick as the two-slot floor plug in T53: **a box cannot
cut a hole, so the inset is the hole.**

Hole grids are merged geometry, not one mesh per hole.

## Acceptance

- Boards sit on the south wall, not floating in front of it.
- The hole grid is uniform in both axes.
- Mesh count stays sane (merged, not per-hole).

## What landed

Three 1.6 x 1.0 boards on the south wall, centred at x = -2.4 / 0 / 2.4, with a uniform 0.16 m
grid of 0.05 m holes — 10 x 6 = 60 per board. **A box cannot cut a hole**, so each hole is a dark
box standing 6 mm proud of the board face: coplanar would z-fight, and sunk inside the brown box
would be invisible. All 180 holes are **merged into one mesh** (`pegboard-holes`); at 0.16 m pitch
that is 4,320 vertices in one draw call rather than 180.

Board placement is derived, not typed: the wall's inner face comes off the ROOMS bound
(`z1 - WALL_T/2`), and the height off the dado (`PANEL_H + RAIL_H + 0.08 + BOARD_H/2`).

## The overlap the render almost hid

The first pass put the boards at a typed `y = 1.7`, spanning 1.2..2.2. The wood dado runs to
`PANEL_H` and the cap rail to `PANEL_H + RAIL_H = 1.57`, and **both occupy the same z band as the
boards** — so the lower 0.37 m of every board interpenetrated the paneling, two coplanar surfaces
in one band. It rendered without an obvious artifact at that angle, which is exactly why it needed
a number rather than an eye. The height is now derived off the paneling constants, so a change to
either moves the boards instead of quietly reintroducing the overlap.

Verified `/tmp/t5558.mjs` 20/20, including an explicit "boards clear the cap rail" assertion.
