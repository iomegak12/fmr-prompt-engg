// @ts-check
/**
 * Aggregate persistence — summary band, allocations and movers.
 *
 * All three are DERIVED and pre-computed so the serving path issues no SUM,
 * AVG or COUNT (LLD 20.3). The movers are pre-RANKED so the ordering cannot
 * vary between requests.
 *
 * @module modules/aggregation/repository
 */

/** @typedef {import('pg').PoolClient} Tx */

/**
 * @param {Tx} tx
 * @param {{ dematAccountId: string, asOfDate: string, totals: import('../valuation/ValuationEngine.js').PortfolioTotals }[]} perAccount
 */
export async function replaceSummaries(tx, perAccount) {
  await tx.query('DELETE FROM portfolio_summary');
  if (perAccount.length === 0) return 0;

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  perAccount.forEach((a, i) => {
    const b = i * 7;
    values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`);
    params.push(
      a.dematAccountId,
      a.asOfDate,
      a.totals.totalCurrentValue.toStorage(),
      a.totals.totalInvestedCost.toStorage(),
      a.totals.totalUnrealisedPnlAmount.toStorage(),
      a.totals.holdingCount,
      a.totals.excludedHoldingCount,
    );
  });

  const { rowCount } = await tx.query(
    `INSERT INTO portfolio_summary
       (demat_account_id, as_of_date, total_current_value, total_invested_cost,
        total_unrealised_pnl_amount, holding_count, excluded_holding_count)
     VALUES ${values.join(', ')}`,
    params,
  );
  return rowCount ?? 0;
}

/**
 * @param {Tx} tx
 * @param {{ dematAccountId: string, asOfDate: string, allocationType: 'ASSET_CLASS'|'SECTOR', slices: import('./AllocationBuilder.js').AllocationSlice[] }[]} groups
 */
export async function replaceAllocations(tx, groups) {
  await tx.query('DELETE FROM allocation_aggregate');

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  let index = 0;

  for (const group of groups) {
    for (const slice of group.slices) {
      const b = index * 7;
      values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`);
      params.push(
        group.dematAccountId,
        group.asOfDate,
        group.allocationType,
        slice.label,
        slice.currentValue.toStorage(),
        slice.percent.toStorage(),
        slice.holdingCount,
      );
      index += 1;
    }
  }

  if (index === 0) return 0;

  const { rowCount } = await tx.query(
    `INSERT INTO allocation_aggregate
       (demat_account_id, as_of_date, allocation_type, label, current_value, percent, holding_count)
     VALUES ${values.join(', ')}`,
    params,
  );
  return rowCount ?? 0;
}

/**
 * @param {Tx} tx
 * @param {{ dematAccountId: string, asOfDate: string, movers: import('./MoverSelector.js').MoverResult }[]} perAccount
 */
export async function replaceMovers(tx, perAccount) {
  await tx.query('DELETE FROM mover_ranking');

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  let index = 0;

  for (const account of perAccount) {
    /** @type {[('GAINER'|'LOSER'), import('./MoverSelector.js').Mover[]][]} */
    const directions = [
      ['GAINER', account.movers.gainers],
      ['LOSER', account.movers.losers],
    ];

    for (const [direction, list] of directions) {
      for (const mover of list) {
        const b = index * 7;
        values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`);
        params.push(
          account.dematAccountId,
          account.asOfDate,
          direction,
          mover.rank,
          mover.isin,
          mover.unrealisedPnlPercent.toStorage(),
          mover.unrealisedPnlAmount.toStorage(),
        );
        index += 1;
      }
    }
  }

  if (index === 0) return 0;

  // The same ISIN may appear as GAINER rank n AND LOSER rank m on a portfolio
  // of fewer than ten holdings. uq_mover_natural is on (direction, rank), never
  // on isin, precisely to permit that.
  const { rowCount } = await tx.query(
    `INSERT INTO mover_ranking
       (demat_account_id, as_of_date, direction, rank, isin,
        unrealised_pnl_percent, unrealised_pnl_amount)
     VALUES ${values.join(', ')}`,
    params,
  );
  return rowCount ?? 0;
}
