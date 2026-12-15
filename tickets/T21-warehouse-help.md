# T21 — help does not cover the warehouse

**Status:** todo · **Depends on:** T13 (the help screen) · **Found:** `af9eb7f`, when help was
made a real screen on F1

## The gap

`dos-help.ts` has a topic per **terminal** screen: `menu`, `mail`, `finance`, `desk`, plus the
global `keys` topic. **The warehouse has none**, so a player standing in a 30 × 40 building with
crates, guns, a cot, a bench and three locked doorways has no way to ask what the keys do —
and the warehouse is where the controls are least guessable (it is the only view with a
free-look camera and a carry state).

This is the drift class we keep hitting, in its other direction: **"an omission from help is
the same drift as a false promise."** The desk topic used to advertise a key that wasn't bound
(`L LIST`); the warehouse advertises _nothing_, which reads to a player the same way — the
controls they can't see are the controls the game won't answer.

Compounding it: the warehouse's key legend **is** in the DOS HUD (`E` interact, `F1` help…),
so the information exists and is one screen away from being wrong rather than missing.

## What it needs

- [ ] A `warehouse` topic. Its rows are **state-dependent** (what `E` does depends on what you
      are standing at: crate → carry, loose gun → pick up, doorway → open or name the rung,
      bench/camera → open the pipeline, cot → sleep). That is exactly what `HelpFlags`
      (`canDeferBill`, `deskReachable`, `xferRoutes`) exists for, so the fix is a few more
      flags read from `nearby()`, not a new mechanism.
- [ ] Decide whether `F1` inside the warehouse opens the terminal's help overlay or a distinct
      warehouse help. **Today `F1` does nothing in the warehouse** — the HUD prints `F1 HELP`,
      which is a false promise in pixels, the one we already refused to ship in prose. Either
      wire it or stop printing it. (`smoke-help`'s "warehouse HUD prints the help key" is the
      assertion that will notice.)
- [ ] `smoke-help`: a positive control that the warehouse topic exists and lists the interact
      key, plus a negative that it does not advertise a key the warehouse refuses.
- [ ] `docs/` or DESIGN.md: the rule that **every view that prints a key legend has a help
      topic**, so the next view doesn't reintroduce this.

## Why it is not urgent-but-not-optional

It needs no design decision beyond the `F1` question above, which is why it can sit next to
T13 rather than behind a playtest. But it should land **before** T09's feedback pass: a
playtest where players can't find the controls produces feedback about the controls, not
about the game.
