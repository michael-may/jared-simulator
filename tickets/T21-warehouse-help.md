# T21 — help does not cover the warehouse

**Status:** 🔒 closed — **not fixed, deliberately out of scope.** Warehouse teaching moves to
**realtime in-world onboarding** rather than a help menu. **Depends on:** T13 (the help screen) ·
**Found:** `af9eb7f`, when help was made a real screen on F1

> **Closure reason (2026-12-21).** The gap was real when this ticket was closed and is still real:
> `dos-help.ts` covers mail / finance / desk only, and `F1` does nothing in the warehouse — a view
> with eight controls, free-look and a carry state that explains none of them. Verified against
> `src/app/dos/dos-help.ts` (no warehouse section) and `warehouse.component.ts:43` (the legend is
> still one string, `E GRAB`).
>
> The direction instead is **in-world, on demand**: teach at the moment the control matters rather
> than in a screen the player has to find beforehand. The door-opening modal behaviour is part of
> that same move — a modal that explains the thing you just tried to do, at the thing you just
> tried to do. A static key list cannot be placed at the moment of need, which is the whole reason
> it does not work here.
>
> **Do not read this as "the warehouse is explained".** It is not. Whoever builds the realtime
> onboarding inherits this ticket's observation.
>
> **⚠ RETRACTED (2026-12-21, same day): this ticket's closure note claimed the HUD legend still
> mislabels `E` as GRAB. It does not.** `E` picks up guns and packages and puts them down, so
> "GRAB" is accurate as far as it goes; the drop half is covered by the context prompt
> (`[E] DROP …`), and `promptKey()` returns `E` for guns/packages and `F` for everything else,
> which matches the handler exactly. `F USE` for interact is a fair label too. The legend is
> **defensible, not wrong** — the only real defect here is that `F1` does nothing in this view.
> The false claim came from conflating an AGENTS.md gotcha about *probe authoring* ("a probe that
> presses `E` at a doorway gets silence") into evidence that the legend mislabels the door key.
> It never claims `E` opens doors. **The gap that is real is the missing `F1`, and nothing else.**

> **Checked against the tree (2026-12-14): the gap is real, two supporting claims were not.**
>
> - **"The warehouse's key legend is in the DOS HUD (`E` interact, `F1` help…)" — false.** The legend
>   is one string, `warehouse.component.ts:33`:
>   ``WASD MOVE   SHIFT SPRINT   C CROUCH   E GRAB   F USE   MOUSE LOOK   ` PERF``. There is no
>   `F1` in it, and `E` is labelled **GRAB**, not interact.
> - **"Today `F1` does nothing in the warehouse — the HUD prints `F1 HELP`, which is a false promise
>   in pixels" — half false.** `F1` genuinely does nothing there, but the HUD never printed `F1
HELP`, so **the false promise was never shipped**. `F1` is advertised only inside the terminal
>   (`dos-help.ts:200`, and the help screen's own footer). That removes the "or stop printing it"
>   half of the second checklist item: there is nothing to stop printing. What is left is the honest
>   version of the same complaint — the warehouse is a view with eight controls, a free-look camera
>   and a carry state, and it explains none of them.
> - **"`smoke-help`'s 'warehouse HUD prints the help key' is the assertion that will notice" — false.**
>   `smoke-help.mjs` contains no warehouse assertion at all. Nothing is currently watching this.
>
> The ticket's thesis is unaffected — an unexplained view is still drift, and the fix is still a
> `warehouse` topic fed by `HelpFlags` — but the urgency argument changes: this is a missing screen,
> not a lying one.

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
      warehouse help. **Today `F1` does nothing in the warehouse and says nothing** — it is not in
      the key legend, so this is a gap rather than a false promise (see the correction at the top).
      Wiring it is the cheap half; the question is whether a first-person view should open a
      text-mode overlay at all, or whether the legend is enough once it is complete.
- [ ] `smoke-help`: a positive control that the warehouse topic exists and lists the interact key,
      plus a negative that it does not advertise a key the warehouse refuses. **Note: nothing in
      `smoke-help` covers the warehouse today** — this is a new assertion, not a correction to an
      existing one, so it needs an A/B (delete the topic and watch it fail).
- [ ] `docs/` or DESIGN.md: the rule that **every view that prints a key legend has a help
      topic**, so the next view doesn't reintroduce this.

## Why it is not urgent-but-not-optional

It needs no design decision beyond the `F1` question above, which is why it can sit next to
T13 rather than behind a playtest. But it should land **before** T09's feedback pass: a
playtest where players can't find the controls produces feedback about the controls, not
about the game.
