# T20 — a transfer's ledger row carries no account

**Status:** todo — narrowed on re-check, see below · **Depends on:** — · **Found:** walking T18's
picker and re-reading `tx()`

> **Checked against the tree (2026-12-14): the headline claim was wrong.** This ticket said
> `Transaction.account` / `.to` have "**no code ever set**… Grep for a writer: there is none."
> There are **two writers of `account`**:
>
> - the rule `tx` effect (`GameEngine.ts:706`) passes `account`, defaulting to `brokerage`;
> - the seed claim (`GameEngine.ts:1291`) passes `'brokerage'` explicitly.
>
> So the fields are not dead, and consequence 1 below is weaker than written — a grant _is_
> attributable today. What is actually true, and still worth doing:
>
> - **`to` has no writer anywhere.** Zero call sites. That half of the defect stands exactly as filed.
> - **The two transfer writers attribute nothing** (`:958`, `:974`) — the destination lives only in
>   the label string, which is the real cost.
> - Consequence 2 stands: `smoke-ledger` asserts the P&L _view_ filters transfers, not that the rows
>   carry accounts, so a transfer that vanished entirely would still pass.
>
> The fix is smaller than the ticket implies (two call sites, no new fields) and the fork below is
> still a fork. Left visible rather than deleted, because "the fields are dead" would have talked the
> next reader out of using them.

## The defect

`GameEngine` writes one ledger row for a transfer and one for a cash-out:

```ts
this.tx("transfer", -cmd.amount, `Transfer ${from} → ${to}`);
this.tx("transfer", -cmd.amount, `Cash out ${from} → savings`);
```

The destination is in the **label string** and nowhere else. `Transaction` has the right
fields — `account?: AccountName` ("the account whose balance changed") and `to?: AccountName`
("two-leg movements only (transfer, cash-out): the receiving account") — and **no code ever
sets either**. Grep for a writer: there is none. They are dead fields describing a record
the engine does not write.

Consequences, in the order they'll hurt:

1. **Any per-account view of the ledger is impossible** — "what moved through my brokerage
   account" can only be answered by string-matching a label. Labels are copy; they change
   whenever copy changes.
2. **`smoke-ledger` proves the rows are dropped from the P&L, not that they are recorded.**
   A transfer that vanished entirely would pass the same checks, because the assertion is
   about the view.
3. The save/load path has no idea either, so an old save's transfer rows can't be migrated
   onto a new scheme — only rewritten or left unattributed.

## The fork (small, but it is a fork)

`types.ts` describes a **single row carrying both accounts** (`account` + `to`). The
alternative is **two matched rows** (−$2,000 business, +$2,000 brokerage), which is what a
bank prints. The single-row form was chosen at the time because DESIGN.md §4.4 dropped the
_pair_ from the P&L view — but that was about **display**, and the rows are filtered by kind
either way, so it does not actually argue for one row in the data.

**Proposed:** write the fields the type already declares — one row, `account` = source,
`to` = destination — because it needs no new display logic and no migration of the _count_
of rows. Say so if you prefer the two-row form; it's the kind of decision that should be
made once, in the Decisions Log, rather than implied by whichever call site was edited.

## Done looks like

- [ ] Both **transfer** writers pass `account` and `to`. (`account` already has two other writers —
      the `tx` rule effect and the seed claim — so "the type's doc comment is true" is already half
      satisfied; what's missing is the two-leg rows.)
- [ ] A `smoke-ledger` assertion that reads the row **back out of state** and checks the
      accounts, with a negative control: a row from a different kind (a buy) has no `to`.
- [ ] A save → load → compare round-trip so the fields survive.
- [ ] If the two-row form wins instead: update `types.ts`'s comment and DESIGN.md §4.4, which
      currently describes single rows.

## Not this ticket

Whether the P&L view should ever show transfers again — DESIGN.md §4.4 settled that, and
revisit is tied to a real cost basis.
