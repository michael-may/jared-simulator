# T28 — "First door open" is not a thing the game can hang an event on

**Status:** ✅ shipped · **Resolved by:** the door-triggered modal channel (`doorOpened` trigger,
`modal` effect, `once: true`) · **Found:** doors-stay-shut pass, 2026-12-18 · **Closed:** same day

> **The half that shipped first:** doors no longer open themselves. `applyRoomLocks()` used to set
> `d.open = true` the moment the ladder took a doorway off its lock list, snapped rather than
> swung. It now stops at `d.locked = false` and leaves the leaf shut — **unlocking is not
> opening**. Verified: all six doorways are `open=false t=0.00` on entry and stay shut after
> savings crosses every rung; locked doors still refuse `toggleDoor()` (`null`) and unlocked ones
> still open (`false→true`).

## The answer that unblocked it

This ticket asked "what is a first door open *for*?" and listed three candidates — onboarding
beat, per-room reveal, scheduled consequence — as mutually exclusive, each implying a different
implementation. **The decision was to not choose.** A doorway now raises a trigger, and content
decides per door what it means, so the three candidates are no longer competing implementations
but three rules in `rules.json`.

The question was the wrong shape. It assumed the trigger's purpose had to be settled before the
trigger could exist.

## What shipped

- **`doorOpened { door }`** — a trigger. `toggleDoor()` returns whether the leaf went
  `closed → open`; the component dispatches it; the engine raises it on the bus. No state, because
  the event *is* the fact.
- **Door keys** — the doorway's two room names, sorted, joined with `|`:
  `"Main Work Room|Office"`. Computed once at door creation from the `roomAt()` labels either side
  of the wall, exposed as `WarehouseRenderer.doorKey(id)`. Content never types a wall coordinate,
  the key is symmetric from both sides, and it cannot drift from the door signs.
- **`modal { id }`** — an effect that writes `GameState.modal`. One at a time, never restored by
  `loadSlot`, drawn by the view (`MODAL_CARDS`), with an unknown id drawing a named
  unknown-card rather than nothing.
- **`once: true`** is what makes "first" true. Fire state is persisted by the existing rule
  machinery, so it survives a reload with no per-door flag and no save-format change.
- The warehouse briefing is now `warehouse-intro-on-first-door` on `"Main Work Room|Office"`, so
  it arrives when the player opens the office door mid-play rather than at the lock gate.

**`markSeen` was removed.** It was the previous answer to the same problem — a one-shot-UI-state
command latching a `warehouseIntro` flag from the gate card. With the briefing moved onto the
trigger, every caller was gone and the command survived only in its own tests.

## What is still open

1. **The other five doorways have nothing wired to them.** The channel works; only one rule uses
   it. Storage is the stated candidate for the rodent loop, but that mechanic is not designed
   (see T23 open questions) — so this is waiting on content, not on plumbing.
2. **Door state is still not in `GameState`.** The event answers *when a door opened*. It does not
   answer *is the Storage door open right now*, which would be state, persisted, and a save-format
   decision. Nothing needs it yet. Do not add it speculatively — the event was the cheap half for
   a reason.
3. **An unrecognised door key is silent.** The door opens, no rule fires, nothing errors. The
   shipped rule's key is pinned by a test asserting `rules.json` contains it, which catches a typo
   in that string but not one added later. If a second doorway rule lands, the test should grow to
   check every `door` value in `rules.json` against the real key set.
4. **The first-thirty-seconds question is now different but not settled.** The briefing no longer
   blocks arrival, so the player opens the office door and is interrupted by it. Whether that
   reads as a good beat or as an interruption is a playtest, not a code question.
