// @ts-check
/**
 * Holding valuation persistence.
 *
 * `holding_valuation` is DERIVED and is the table the serving path reads for
 * every figure the dashboard displays. Nothing is computed at read time
 * (HLD ADR-04) — which is only true if every column here is written by the
 * batch.
 *
 * @module modules/valuation/repository
 */

/** @typedef {import('pg').PoolClient} Tx */

/**
 * Replace the whole valuation set.
 *
 * @param {Tx} tx
 * @param {{ dematAccountId: string, asOfDate: string, holdings: import('./ValuationEngine.js').HoldingValuation[] }[]} perAccount
 * @returns {Promise<number>}
 */
export async function replaceValuations(tx, perAccount) {
  await tx.query('DELETE FROM holding_valuation');

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  let index = 0;

  for (const account of perAccount) {
    for (const h of account.holdings) {
      const b = index * 13;
      values.push(
        `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, ` +
          `$${b + 8}, $${b + 9}, $${b + 10}, $${b + 11}, $${b + 12}, $${b + 13})`,
      );
      params.push(
        account.dematAccountId,
        h.isin,
        account.asOfDate,
        h.quantity.toStorage(),
        h.investedCost.toStorage(),
        h.averageCost.toStorage(),
        h.priceAvailable,
        // Nulls are preserved as nulls, never coerced to zero. The CHECK
        // constraint on this table would reject a row claiming a price is
        // available while carrying a null price (LLD 6.9).
        h.currentPrice?.toStorage() ?? null,
        h.currentValue?.toStorage() ?? null,
        h.unrealisedPnlAmount?.toStorage() ?? null,
        h.unrealisedPnlPercent?.toStorage() ?? null,
        h.portfolioWeightPercent?.toStorage() ?? null,
        h.excludedFromRanking,
      );
      index += 1;
    }
  }

  if (index === 0) return 0;

  const { rowCount } = await tx.query(
    `INSERT INTO holding_valuation
       (demat_account_id, isin, as_of_date, quantity, invested_cost, average_cost,
        price_available, current_price, current_value, unrealised_pnl_amount,
        unrealised_pnl_percent, portfolio_weight_percent, excluded_from_ranking)
     VALUES ${values.join(', ')}`,
    params,
  );

  return rowCount ?? 0;
}
