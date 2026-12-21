# T50 — Warehouse HUD cleanup

Requested as a UI pass on the warehouse DOS view, in five pieces. All five are done; three of
them turned out to have consequences the request did not mention, which are listed at the end
rather than silently resolved.

## What changed

### 1. Debug keys out of the user key legend

`G COORDS` and `` ` PERF `` came off the bottom bar. They were advertising a developer's
toolkit to a player; the legend is a promise about what the game expects you to press. Both
still work and both are still findable — double `` ` `` opens the debug panel, which has the
Coords overlay switch in it (T49).

### 2. Status box → top bar

The 44×8 box in the top-left corner became a full-width bar. Four of those eight rows were
border and rule around six lines of numbers, and the box sat over the room taking up a
quadrant to say what one line can.

The bar is **DOM-wrapped, Term-painted**: a `Term`'s column count is fixed by its font size,
so the buffer can never span the viewport on its own. `.hud-topbar` carries the field across
`right: 0` and the `<pre>` inside it is only as wide as its text. Same split as the bottom
key bar, which is already plain DOM for the same reason.

It lays itself out to fit rather than clipping, because the content does not always fit. The
ladder, in the order things are given up:

1. the compass bearing goes (least load-bearing item on the line);
2. the room name takes an ellipsis;
3. a second row appears, but only for windows where a first row is arithmetically impossible
   at any room name.

**Height is stable by construction.** An earlier version chose the shape from
`LONGEST_ROOM`, which pinned the bar to two rows on every window because one room out of seven
has a parenthetical in its name (`Outgoing (sale floor)`, 21 columns). Before that it chose the
shape from the *live* room, which made the bar gain and lose a row on the walk from Office to
Main Work Room. Both are worse than any compromise the ladder exists to make.

### 3. Character advance is measured, never assumed

The bar needs to know how many columns it has. `getBoundingClientRect().width` of the painted
line, divided by the column count it was painted with, cached and invalidated on resize.

Not the font's metrics — this codebase has already been burned by assuming an advance width
(see the chart probe note in ARCHITECTURE.md). Two traps found the hard way:

- `offsetWidth` is an **integer**, and at the boundary that rounding made the measured advance
  a hair smaller than the real one, which read a column of capacity that was not there and
  clipped the last account. Sub-pixel `getBoundingClientRect` fixes it, and the capacity still
  carries a deliberate one-column margin because a column of grey at the right edge is free
  and a clipped `SAVINGS` figure is not.
- The font size is `min(1.9vw, 3.3vh)`, so **whenever the font is width-governed the bar has
  the same ~87 columns at every window size**. That is not an edge case: it is every window
  wider than about 1.7:1, i.e. all of them.

### 4. Bottom-left meters

`GOAL` came off — the broker goal is a trading-side number and this is the shift panel. The
row is reserved for the delirium bar. `F scrub · F shoot` came off too: it restated the `F`
key the bottom bar already labels `USE`, and it named two rooms you have to find anyway. The
panel is now three rows, sized to what it shows.

`DIRT` → `FILTH`. Everything in this warehouse is dirty, so "dirt" was not telling you which of
several things it meant.

### 5. Chrome matched to the desk

Grey top bar with black ink, blue bottom bar with white ink. The desk already had this chrome
and the warehouse was not using it: `t.bar(0, C.grey, C.black)` in `trading-dos.component.ts`
for the menu bar, and `{ fg: C.white, bg: C.blue }` for the selected tab.

Grey states facts; blue marks what is active. The key legend is the active thing — it describes
what your hands can do right now — so it gets the blue.

The first pass of the top bar kept the old box's colour coding (amber clock, cyan room,
light-green figures) on a black field. That was the part that read as foreign: two bars of
different colours framing one screen is not a thing a text-mode program does. Uniform ink also
removes the argument about which of five colours matters most, which the box never settled.

## Consequences the request did not mention — flagged, not resolved

1. **The compass bearing is gone at 16:10.** It was on the box. With tight separators and the
   full date, the line with the bearing is 98 columns against ~87 available, so rung 1 of the
   ladder fires and it is dropped everywhere. It returns on ultrawide. To keep it at 16:10 the
   clock has to lose the weekday (`Jan 5 · 09:30 AM`, 16 columns) **and** the sale floor has to
   lose its parenthetical — either one alone is not enough.
2. **`Outgoing (sale floor)` is the one room that truncates**, to `OUTGOING (SALE …`. The other
   six fit in full. Renaming it to `Outgoing` would fix that and would also let the compass
   come back, but the parenthetical is informative and the string is load-bearing — `nearby()`
   tests it for the stage auction — so it was left alone.
3. **The broker goal is no longer in the DOS HUD at all.** It was the `GOAL` meter. The
   modern (`?modern=1`) view still shows it, and the computer's prompt still gates the
   return-to-trading, but a DOS player now has no progress readout for the run's headline
   objective. If the delirium bar takes that row, something should carry the goal.
4. **The modern view was not touched.** `DIRT`, `GOAL` and the absence of a top bar are all
   still there under `?modern=1`. This was a DOS-view pass.

## Verification

- `npx tsc --noEmit` clean; `npx ng build` clean apart from the standing budget warnings.
- `/tmp/hud-shot.mjs` reads the geometry of every HUD element: the bar spans 1280 px at a
  1280 px viewport, the carrying line sits at the bar's measured height (not a hardcoded
  `8 * 1.12em`), and both room-name cases are printed.
- `/tmp/hud-why.mjs` exposes `charW` / `topCols` / `cap` off the component instance, which is
  how the two-row pinning was traced to `LONGEST_ROOM = 21` instead of being guessed at.
- `/tmp/hud-cap.mjs` sweeps window shapes.