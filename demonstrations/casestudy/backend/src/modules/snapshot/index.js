// @ts-check
/**
 * Portfolio valuation snapshots (LLD 6.13, 23.4; BRD FR-24, DR-19).
 *
 * The only accumulating table, and the one HLD 8.3 and 14.5 both single out as
 * the highest-probability correctness defect in the design — and one that is
 * invisible to inspection. If a re-run APPENDS rather than REPLACES, the trend
 * chart double-counts silently.
 *
 * Two controls, deliberately overlapping:
 *   1. this module deletes by (account, as_of_date) before inserting;
 *   2. `uq_snapshot_natural` aborts the run loudly if it ever fails to.
 *
 * @module modules/snapshot
 */

/** @typedef {import('pg').PoolClient} Tx */

/**
 * Replace this date's snapshot for one account. Never appends.
 *
 * @param {Tx} tx
 * @param {{ dematAccountId: string, asOfDate: string, totalCurrentValue: string }} snapshot
 */
export async function persist(tx, { dematAccountId, asOfDate, totalCurrentValue }) {
  // Scoped to THIS date and THIS account. A blanket DELETE would destroy the
  // very history the trend chart exists to show.
  await tx.query(
    'DELETE FROM portfolio_valuation_snapshot WHERE demat_account_id = $1 AND as_of_date = $2',
    [dematAccountId, asOfDate],
  );

  await tx.query(
    `INSERT INTO portfolio_valuation_snapshot (demat_account_id, as_of_date, total_current_value)
     VALUES ($1, $2, $3)`,
    [dematAccountId, asOfDate, totalCurrentValue],
  );
}
