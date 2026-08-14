// @ts-check
/**
 * FIFO lot persistence.
 *
 * `fifo_lot` is DERIVED: deleted and rebuilt in full on every run (HLD ADR-05).
 * Nothing outside the batch ever writes it.
 *
 * @module modules/lots/repository
 */

import { Money } from '../../shared/money/index.js';

/** @typedef {import('pg').PoolClient} Tx */

/**
 * Buy transactions for the whole book, grouped by account and ISIN.
 *
 * Money columns arrive as strings and go straight into `Money.fromNumeric`,
 * which throws if `pg-types` was ever misconfigured (MC-02).
 *
 * @param {Tx} tx
 * @returns {Promise<Map<string, import('./FifoEngine.js').BuyTransaction[]>>} keyed `accountId|isin`
 */
export async function loadBuyTransactions(tx) {
  const { rows } = await tx.query(
    `SELECT demat_account_id, isin, transaction_type,
            to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
            quantity, price, source_line_number
       FROM historical_transaction
      ORDER BY demat_account_id, isin, transaction_date, source_line_number`,
  );

  /** @type {Map<string, import('./FifoEngine.js').BuyTransaction[]>} */
  const grouped = new Map();

  for (const row of rows) {
    const key = `${row.demat_account_id}|${row.isin}`;
    const list = grouped.get(key) ?? [];
    list.push({
      isin: row.isin,
      transactionType: row.transaction_type,
      transactionDate: row.transaction_date,
      quantity: Money.fromNumeric(row.quantity, 'historical_transaction.quantity'),
      price: Money.fromNumeric(row.price, 'historical_transaction.price'),
      sourceLineNumber: row.source_line_number,
    });
    grouped.set(key, list);
  }

  return grouped;
}

/**
 * Positions to value, as (account, ISIN, quantity) for the As-Of date.
 *
 * @param {Tx} tx
 * @param {string} asOfDate ISO
 * @returns {Promise<{ dematAccountId: string, isin: string, quantity: Money }[]>}
 */
export async function loadPositions(tx, asOfDate) {
  const { rows } = await tx.query(
    `SELECT demat_account_id, isin, quantity
       FROM daily_position
      WHERE as_of_date = $1
      ORDER BY demat_account_id, isin`,
    [asOfDate],
  );

  return rows.map((r) => ({
    dematAccountId: r.demat_account_id,
    isin: r.isin,
    quantity: Money.fromNumeric(r.quantity, 'daily_position.quantity'),
  }));
}

/**
 * Rebuild the whole lot set.
 *
 * DELETE, never TRUNCATE (LLD 8.1) — TRUNCATE takes an ACCESS EXCLUSIVE lock
 * and would hang every dashboard reader for its duration.
 *
 * @param {Tx} tx
 * @param {{ dematAccountId: string, isin: string, asOfDate: string, lots: import('./FifoEngine.js').Lot[] }[]} perHolding
 * @returns {Promise<number>} lots written
 */
export async function replaceLots(tx, perHolding) {
  await tx.query('DELETE FROM fifo_lot');

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  let index = 0;

  for (const holding of perHolding) {
    for (const lot of holding.lots) {
      const b = index * 7;
      values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`);
      params.push(
        holding.dematAccountId,
        holding.isin,
        holding.asOfDate,
        lot.lotSequence,
        lot.buyDate,
        lot.quantity.toStorage(),
        lot.buyPrice.toStorage(),
      );
      index += 1;
    }
  }

  if (index === 0) return 0;

  // invested_cost is recomputed by the database from the same two columns the
  // engine used, so the stored figure cannot drift from quantity x price.
  const { rowCount } = await tx.query(
    `INSERT INTO fifo_lot
       (demat_account_id, isin, as_of_date, lot_sequence, buy_date, quantity, buy_price, invested_cost)
     SELECT v.account_id::BIGINT, v.isin, v.as_of_date::DATE, v.lot_sequence::INTEGER,
            v.buy_date::DATE, v.quantity::NUMERIC(18,4), v.buy_price::NUMERIC(19,4),
            (v.quantity::NUMERIC(18,4) * v.buy_price::NUMERIC(19,4))
       FROM (VALUES ${values.join(', ')})
         AS v(account_id, isin, as_of_date, lot_sequence, buy_date, quantity, buy_price)`,
    params,
  );

  return rowCount ?? 0;
}
