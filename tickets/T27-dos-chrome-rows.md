# T27 — The DOS bottom three rows have no contract

**Status:** ✅ done (display only, as scoped) · **Depends on:** T13 (DOS terminal view), T24 (market-closed signals) · **Found:** playtest, 2026-08

> Found from four screenshots of rows 22–24 across MAIL (list), MAIL (reader), FINANCE and DESK.
> The complaint was "we're mixing status items with actions/hints", which turned out to be the
> mildest of five separate problems in the same three rows.

## What's wrong

The DOS terminal has three persistent rows under the box: **22** (inverse-video bar), **23** (dim
hint line), **24** (the `>` message line). Nothing defines what belongs in which, so each app's
branch of `drawStatusBar()` fills them differently:

| | row 22 (inverse bar) | row 23 (dim) | row 24 |
|---|---|---|---|
| **MAIL list** | `MAIL` · `1/1 About the rent` · `CASH` | keys + `F3 FINANCE F4 DESK` | `> READY.` |
| **MAIL reader** | `READING` · **keys** · `CASH` | **status** (`READ THE MAIL`) | `> READY.` |
| **FINANCE** | `FINANCE` · `BILL $250 D —` · `EQUITY` | keys + `F3 FINANCE F4 DESK` | `> STAYING ON FINANCE.` |
| **DESK** | `DESK ORDER` · order preview · `CASH EQ` | keys + **status** (`· MARKET CLOSED`) | `> READY.` |
| **HELP** | `HELP` · **topic on the right** | keys | `> ` |

1. **Hints live in the loudest row.** The mail reader's entire middle segment is key hints, drawn
   in inverse video with accent colour — shouting "press keys" louder than the letter it describes.
   Every other app puts *state* there.
2. **Row 23 is a junk drawer.** Key hints, app navigation (`F3 FINANCE F4 DESK`) and system status
   (`· MARKET CLOSED`, `· BUYS LOCKED OUT OF HOURS`) concatenated into one undifferentiated dim
   string, with no column separating them.
3. **Two message systems.** `READ THE MAIL` is a nudge sitting in the hint row while `> READY.` is
   the actual message line one row below. One of them is wrong.
4. **Redundant encoding.** Market-closed is signalled three ways at once: the red bar, the
   `· MARKET CLOSED` text, and the order label changing.
5. **Accounts are inconsistent and hand-placed.** `CASH` on mail, `CASH`+`EQ` on desk, `EQUITY` on
   finance — same money, three labels. Every branch also places its own columns at magic offsets
   (1, 7, 11, 17), and HELP right-aligns its content where everyone else centres theirs.

## The fix — one job per row

- **Row 22 — identity + state. Never keys.** `APP` label · contextual noun-phrase (accent) ·
  accounts right-aligned. The reader becomes `READING` · `MESSAGE 2/2  For Jared` · *(nothing)*.
- **Row 23 — keys only on the left, ambient flags right-aligned.** Navigation stays here, because
  `F3 FINANCE` *is* a key. Grammar is strictly `KEY VERB`, two-space separated. The right end is a
  reserved slot so a flag never collides with a long key list.
- **Row 24 — message.** Unchanged. `READ THE MAIL` moves here.

Implementation shape: `drawStatusBar()` computes a `BarModel` —
`{ label, state, keys[], flags[], accounts? }` — from one switch per app, and a single renderer
paints it against the column contract. That deletes five hand-placed branches and, more importantly,
**formalises a rule the code already follows by hand**: T24 established that a footer must not
advertise a key the engine will refuse (the picker, the closed market, `B` out of hours). Modelling
hints as a *filtered list* rather than string literals makes that rule structural instead of a
convention each new branch has to remember.

## Settled

1. **Accounts appear on the DESK row only.** Mail and finance drop `CASH`/`EQUITY`. The desk is
   where money is spent; on the inbox a balance is noise.
2. **The red bar keeps carrying market-closed, and the desk still says `MARKET CLOSED` in words.**
   Colour alone is not a signal (and the red is desk-only per T24), but the right-end flag slot on
   row 23 exists so the words stop being concatenated into the key list.
3. **Row 23 is blank when there are no keys** (HELP). An empty row is honest; recycling it for
   something else is how it became a junk drawer. *(Decided by the implementer, not the user —
   flag if this reads wrong on screen.)*
4. **`EQ`, not `EQUITY`** — saves a column on the only row that carries accounts.
5. **`READ THE MAIL` is dropped, not moved to row 24.** The ticket proposed moving it, but on
   reflection it is a nudge to do the thing the player is already doing — it only ever appeared on
   the reader screen, in the one case where nav keys were unavailable. Row 24 already owns messages
   (`> READY.`), and a second nudge competing with it is the two-message-systems problem again.
6. **Row 22's state column is a fixed 15, not derived from the label.** Derived-at-11 made
   ` DESK  ORDER ` (13 cols) run straight into the order quote. A fixed column is also the point:
   every screen lines up with every other screen.

## Open

- Whether `· BUYS LOCKED OUT OF HOURS` earns its length in the right-end slot, or wants to be
  shorter (`· BUYS LOCKED`) now that it has a reserved column and cannot crowd the keys.
- ~~Whether the reader's state should show the subject.~~ Settled on the way in: the subject is
  already the first line inside the letter, so the reader's state is `MESSAGE n OF m` instead.
  Worth a look at whether even that earns the column — the box title above it says ` MESSAGE n `.