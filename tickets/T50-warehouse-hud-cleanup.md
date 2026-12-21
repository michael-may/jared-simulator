# T50 — Warehouse HUD cleanup

**Status:** ✅ done · all five pieces, plus three consequences the request did not mention
(listed at the end rather than silently resolved)

Requested as a UI pass on the warehouse DOS view, in five pieces. All five are done; three of
them turned out to have consequences the request did not mention, which are listed at the end
rather than silently resolved.

## What changed

### 1. Debug keys out of the user key legend

`G COORDS` and `` ` PERF `` came off the bottom bar. They were advertising a developer's
toolkit to a player; the legend is a promise about what the game expects you to press. Both
still work and both are still findable — double `` ` `` opens the debug panel, which has the
Coords overlay switch in it (T49).

### 2. Status box → top bar, two rows

The 44×8 box in the top-left corner became a full-width top bar. Four of those eight rows were
border and rule around six lines of numbers, and the box sat over the room taking up a quadrant
to say what one line can.

```
 MAIN WORK ROOM                                     Mon, Jan 5 · 09:30 AM
─────────────────────────────────────────────────────────────────────────
 BUSINESS 0.00               │BROKERAGE 0.00       │SAVINGS -2,000.00
```

**The accounts are divided into fixed thirds**, so a figure changing length does not shove the
accounts after it sideways. Packed left, `BUSINESS` growing from `0.00` to `1,234.00` moved
`BROKERAGE` and `SAVINGS` across the screen on every tick.

Within a third the label sits at the left edge and the value straight after it — **not**
right-aligned to the third's right edge. Right-aligning is the textbook choice for a column of
figures and it fixes the trailing edge, but it makes the *gap* between label and value change
width, and that gap moving is the very shift this exists to remove. Left-aligned, the only thing
that moves is the tail of the number itself, which is the number growing. Verified across
`0.00` → `1,234.56` → `12,345,678.90`: every label and every separator stays in its column.

The horizontal rule is the one element carried over from the old status box. Two blocks of grey
text with nothing between them read as one block that had wrapped badly rather than as two
fields; `C.dgrey` matches the vertical `│` separators, so the bar's rules are all one weight.

The rule is **CSS, not a Term row**, and that is most of the saving. A Term row is exactly as
tall as the font, so a 2 px `─` stroke was buying 21 px of empty grey above it and 16 px below —
the "mid section is still too padded" report, measured off a crop of it. The bar is now two
one-row buffers with `.hud-rule` between them: **50.8 px instead of 82 px** at 1280x800.

`.hud-rule` needs `position: relative`, and that is not about stacking with the text. A Term
paints its background field on **inline** spans, and an inline's background box is the font's
content area, which at `line-height: 1` is *taller* than the line box it sits in — so each row's
grey overflows its own 24 px and lands on the next one. The rule measured perfectly (2.19 px at
y 24.31, right colour, right width) and **painted nothing**: a 6 px red test rule showed only
rows 26-27 of 24-29, the rest eaten by the row above. Positioned, it paints above the earlier
siblings' overflowing backgrounds — same test, all six rows. Verified by differential (swap the
rule's colour, don't remove it: removing it moves the accounts row and confounds the diff):
rows 24-26 go 168 → 88, exactly `#585858`.

The line height is **1**, not the desk's 1.12, which left a lot of air around that divider. **Not lower.** The glyph box of this font is about the
font size, so below a line height of 1 the glyphs are taller than their own line box and the bar's
`overflow: hidden` starts eating the tops of them. Measured, the ink sits 4 px below the top of
the bar at 1.0, 3 px at 0.92 and 2 px at 0.85; the last two are close enough to "touching" that
the 5 and 10 px of bar height they save are not worth it.

**Two rows, always.** Not because one row would not fit at the opening balance — it would — but
because **the accounts grow**. Savings starts at -$2,000 and the run's whole arc is that number
getting longer. A layout that only fits the first balance breaks later, and the failure mode is a
clipped figure, which is the one field on this screen nobody can reconstruct from context. Row 1
carries ~45 columns of slack, so the room name and the date grow into that rather than into the
figures.

The bar is **DOM-wrapped, Term-painted**: a `Term`'s column count is fixed by its font size, so
the buffer can never span the viewport on its own. `.hud-topbar` carries the field across
`right: 0` and the `<pre>` inside it is sized to the bar's column capacity. Same split as the
bottom key bar, which is already plain DOM for the same reason.

Row 1 right-aligns the clock, so the buffer's width *is* the bar's capacity and the grey lands
flush with the right edge. The room is the field that gets truncated (`strFit`), because it is the
field that varies and the clock is not. `LONGEST_ROOM` and the give-way ladder it fed are gone with
the one-row experiment — a two-row bar has nothing to arbitrate.

### 3. Character advance is measured, and measured off a probe

The bar needs to know how many columns it has. It measures the advance off a **fixed-width hidden
probe** — a 20-character span, sub-pixel `getBoundingClientRect().width / 20`, cached and
invalidated on resize — not off the painted bar.

Two reasons the probe has to be a separate element, both learned the hard way:

- **Feedback.** Once the bar's width became its capacity, measuring the advance off the painted
  line closed a loop: capacity → width → advance → capacity, drifting a column per frame.
- **The font's own metrics are the wrong way to find this out.** This codebase has already been
  burned by assuming an advance width (see the chart probe note in ARCHITECTURE.md).

And two traps inside the measurement itself:

- `offsetWidth` is an **integer**. Its rounding made the advance read a hair *smaller* than the
  real one, which bought a column of capacity that was not there and clipped the last account.
  Sub-pixel rects fix that.
- The font size is `min(1.9vw, 3.3vh)`, so **whenever the font is width-governed the bar has the
  same ~87 columns at every window size** — measured 87 at 1280×800, 1024×768 and 1440×900, and 89
  at 1920×1080. That is not an edge case; it is every window wider than about 1.7:1.

A one-column safety margin used to sit on the capacity, against that integer-rounding hazard. Once
the measurement went sub-pixel it was pure cost: the right-aligned clock sat 25 px short of the
right edge of a 1280 px bar. It is gone, and the remaining gap is the unavoidable sub-column
residue — 8–16 px, never an overshoot.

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

1. **The compass bearing is gone.** It was on the box, and the one-row layout could not afford it
   — 98 columns against ~87. The two-row layout can: row 1 uses ~42 of ~87. It is not in the
   requested layout, so it was not added, but the reason it was dropped has gone away and it now
   costs nothing. It would sit next to the room.
2. ~~`Outgoing (sale floor)` truncates.~~ **Fixed by the second row.** It was only a problem while
   everything shared one line; on row 1 by itself it fits in full with room to spare. The name is
   load-bearing (`nearby()` tests it for the stage auction) and was not touched.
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
- `/tmp/hud-flush.mjs` sweeps window shapes and reports the advance, the column count, the
  bar/buffer width gap and the last glyph on row 1 — which is how the 25 px right-edge gap was
  found, and how the residue was confirmed never to overshoot.
- `/tmp/hud-why.mjs` exposes `charW` and capacity off the component instance, which is how the
  one-row pinning was traced to `LONGEST_ROOM = 21` instead of being guessed at.
- ⚠ Sweeping several viewports in ONE browser makes the 4th page time out on `glbsReady` —
  swiftshader resource exhaustion in the probe, not the app. One browser per viewport.