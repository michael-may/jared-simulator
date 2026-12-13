import type { Transaction, TxKind } from '../engine/types';

/**
 * Ledger kinds that are not profit-and-loss.
 *
 * A transfer moves money between accounts Jared already owns — cashing out to
 * savings, or shuffling business to brokerage. Nothing was earned and nothing
 * was spent, so a P&L that counts them overstates both. It also cannot reconcile:
 * `cashOut` writes only its outgoing leg, so a savings cash-out reads as $50 of
 * loss while no account that the P&L shows actually lost it.
 *
 * Both the terminal's finance panel and the modern ledger go through `isPnl()`,
 * because the two views are supposed to say the same thing and this rule is
 * exactly the kind that drifts when it is written down twice.
 *
 * The rows stay in `state.transactions` — the record is complete, only the P&L
 * view is narrower. Revisit when the P&L grows a real cost basis (what a crate
 * cost, what a gun fetched), because at that point "which accounts count as
 * income" needs an answer rather than a kind filter.
 */
export const NOT_PNL: readonly TxKind[] = ['transfer'];

/** True when a ledger row is an earning or a spend rather than a move. */
export function isPnl(tx: Transaction): boolean {
  return !NOT_PNL.includes(tx.kind);
}