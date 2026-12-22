# T62 — Managing the funnel to FINANCE

**Status:** 🔶 open (raised 2026-12-22) · **Area:** trading desk, onboarding, finance

The "YOU CAN PAY THE LANDLORD BACK" card now becomes a **trip**, not just advice — but the trip
has edges we decided to walk into rather than settle, and this ticket is where they live.

## What shipped

One rule, two triggers, because the card and the desk are not always on screen together:

- **In DOS**, ENTER on the card walks you to FINANCE. Locked clock to locked clock — no market
  moves in between, so nothing is lost by the interruption.
- **Raised in the warehouse**, the card is dismissed like any other and the player is left alone.
  `tick()` only bails on `menu`/`gameover`/`credits`, so prices keep moving while they walk about
  and the crossing fires there too. The next time the desk is constructed, `funnelToDebtGoal()`
  takes them to FINANCE instead.

Keyed on **facts about state** — `liquid >= STARTING_DEBT && savings < 0` — not on "the card was
dismissed", because the thing worth acting on is that the rent is still owed and the money to
clear it is finally there. A card the player never saw, or saw and ignored, leaves that fact
true. Latched by `flags.debtFunnel` so it fires once.

## The open question

**The warehouse case can be ignored indefinitely.** The player closes the card, sells forty guns,
and never sits back down at the computer. The funnel is waiting, correct, and invisible.

Possibilities, none chosen:

- **Let it wait.** It is not urgent — the debt has a schedule and the card already said it once.
  The funnel is a nudge, and a nudge that arrives late is still a nudge. *(Leaning this way.)*
- **Re-raise the card on desk entry** instead of silently switching screens, so the player is
  told *why* they landed on FINANCE. Costs a second card for news they may already have read.
- **Expire it.** If the rent is paid some other way, or a bill fires, stop funneling. `savings < 0`
  already handles the paid case; nothing handles "the player moved on".
- **Make it declinable.** Right now there is no way to say "not now" — the only exit is to pay.
  A funnel with no refusal is a screen the game owns, which is the opposite of what a desk should feel like.

## Also open

- **The modern view has no funnel.** `<app-trading>` has a Finance tab and none of this logic;
  only the DOS component got it. Same rule as the modal one — *every view that can be on screen
  owes it a drawing* — applied late.
- **The funnel fires from the constructor**, so it only runs when the component is *built*. An
  in-session `@switch` on `phase` remounts it, which is the real path; anything that changes the
  money without remounting the desk will not trip it. Worth knowing before the finance screen is
  reworked, because that rework may move when the component mounts.
- **The card's copy is still first-draft.** Tracked separately under "Revise ALL modal copy
  before alpha"; the trip does not depend on the wording.

## Verification

`/tmp/funnel.mjs`, 13/13 — ENTER lands on FINANCE and latches; the warehouse card does not yank
the player out; the next desk entry funnels; a latched funnel does not hijack; cleared rent means
no trip.

Two fixture traps cost most of the time here, both reading as broken features:

- Writing `state.phase` by hand does **not** bump `engine.version()`, so the `@switch` never
  re-renders and the component never constructs. Drive `returnToTrading` instead.
- Reloading the page to "simulate coming back" lands on the **mail** screen, not the desk, and
  any state written after construction is invisible to the constructor that already ran.