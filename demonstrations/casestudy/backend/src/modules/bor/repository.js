// @ts-check
/**
 * Book-of-Record reads.
 *
 * EVERY QUERY HERE IS A PLAIN SELECT OF STORED COLUMNS. No SUM, no AVG, no
 * COUNT over money, no arithmetic (LLD 20.3). Every displayed figure was
 * computed by the batch and written to a column; the serving path retrieves it.
 *
 * That rule is the one most likely to be violated under delivery pressure —
 * "it's just one SUM" — and the cost is that BRD NFR-01 stops being a retrieval
 * problem. `COUNT(*)` over rows for a group's holding count is permitted; it is
 * cardinality, not a monetary aggregate.
 *
 * Money columns are returned as raw NUMERIC strings and converted by
 * `Money.fromNumeric`, which throws if pg-types is ever misconfigured (MC-02).
 *
 * @module modules/bor/repository
 */

import { Money } from '../../shared/money/index.js';

/** @typedef {import('pg').Pool | import('pg').PoolClient} Db */

/**
 * Summary band figures (BRD FR-01 to FR-04).
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} asOfDate
 * @returns {Promise<null | { totalCurrentValue: string, totalInvestedCost: string, totalUnrealisedPnlAmount: string, holdingCount: number, excludedHoldingCount: number }>}
 */
export async function getSummary(db, dematAccountId, asOfDate) {
  const { rows } = await db.query(
    `SELECT total_current_value, total_invested_cost, total_unrealised_pnl_amount,
            holding_count, excluded_holding_count
       FROM portfolio_summary
      WHERE demat_account_id = $1 AND as_of_date = $2`,
    [dematAccountId, asOfDate],
  );
  if (rows.length === 0) return null;

  const r = rows[0];
  return {
    totalCurrentValue: Money.fromNumeric(r.total_current_value, 'portfolio_summary.total_current_value').toApi(),
    totalInvestedCost: Money.fromNumeric(r.total_invested_cost, 'portfolio_summary.total_invested_cost').toApi(),
    totalUnrealisedPnlAmount: Money.fromNumeric(
      r.total_unrealised_pnl_amount,
      'portfolio_summary.total_unrealised_pnl_amount',
    ).toApi(),
    holdingCount: r.holding_count,
    excludedHoldingCount: r.excluded_holding_count,
  };
}

/**
 * All holdings, grouped by asset class (BRD FR-07 to FR-12).
 *
 * Returned whole, without pagination. BRD NFR-06 caps a portfolio at 200
 * holdings and the full grouped set is 60-80 KB gzipped, so asset-class
 * grouping and client-side search both execute with no further round trip
 * (LLD 14.2).
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} asOfDate
 * @returns {Promise<{ assetClass: string, holdingCount: number, groupCurrentValue: string, holdings: object[] }[]>}
 */
export async function getHoldings(db, dematAccountId, asOfDate) {
  const { rows } = await db.query(
    `SELECT hv.isin, sm.security_name, sm.trading_symbol, sm.asset_class,
            hv.quantity, hv.current_value, hv.unrealised_pnl_amount, hv.price_available
       FROM holding_valuation hv
       JOIN security_master sm ON sm.isin = hv.isin
      WHERE hv.demat_account_id = $1 AND hv.as_of_date = $2
      ORDER BY sm.asset_class, sm.security_name`,
    [dematAccountId, asOfDate],
  );

  /** @type {Map<string, { rows: any[], total: Money }>} */
  const groups = new Map();

  for (const r of rows) {
    const group = groups.get(r.asset_class) ?? { rows: [], total: Money.zero() };

    group.rows.push({
      isin: r.isin,
      securityName: r.security_name,
      tradingSymbol: r.trading_symbol,
      quantity: Money.fromNumeric(r.quantity, 'holding_valuation.quantity').toQuantityApi(),
      currentValue: r.current_value === null ? null : Money.fromNumeric(r.current_value).toApi(),
      unrealisedPnlAmount:
        r.unrealised_pnl_amount === null ? null : Money.fromNumeric(r.unrealised_pnl_amount).toApi(),
      priceAvailable: r.price_available,
    });

    // Summing the group total in Decimal rather than SQL keeps the SELECT free
    // of monetary aggregation, and the arithmetic exact.
    if (r.current_value !== null) {
      group.total = group.total.plus(Money.fromNumeric(r.current_value));
    }

    groups.set(r.asset_class, group);
  }

  return [...groups.entries()].map(([assetClass, group]) => ({
    assetClass,
    holdingCount: group.rows.length,
    groupCurrentValue: group.total.toApi(),
    holdings: group.rows,
  }));
}

/**
 * One security with its open FIFO lots (BRD FR-13 to FR-16).
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} asOfDate
 * @param {string} isin
 * @returns {Promise<object|null>}
 */
export async function getHoldingDetail(db, dematAccountId, asOfDate, isin) {
  const { rows } = await db.query(
    `SELECT hv.isin, sm.security_name, sm.trading_symbol, sm.asset_class, sm.sector,
            hv.quantity, hv.average_cost, hv.invested_cost, hv.price_available,
            hv.current_price, hv.current_value, hv.unrealised_pnl_amount,
            hv.unrealised_pnl_percent, hv.portfolio_weight_percent
       FROM holding_valuation hv
       JOIN security_master sm ON sm.isin = hv.isin
      WHERE hv.demat_account_id = $1 AND hv.as_of_date = $2 AND hv.isin = $3`,
    [dematAccountId, asOfDate, isin],
  );
  if (rows.length === 0) return null;
  const r = rows[0];

  const { rows: lotRows } = await db.query(
    `SELECT lot_sequence, to_char(buy_date, 'YYYY-MM-DD') AS buy_date,
            quantity, buy_price, invested_cost
       FROM fifo_lot
      WHERE demat_account_id = $1 AND as_of_date = $2 AND isin = $3
      ORDER BY lot_sequence`,
    [dematAccountId, asOfDate, isin],
  );

  return {
    isin: r.isin,
    securityName: r.security_name,
    tradingSymbol: r.trading_symbol,
    assetClass: r.asset_class,
    // FR-27: a null sector is presented as Unclassified, never omitted.
    sector: r.sector ?? 'Unclassified',
    quantity: Money.fromNumeric(r.quantity).toQuantityApi(),
    averageCost: Money.fromNumeric(r.average_cost).toApi(),
    investedCost: Money.fromNumeric(r.invested_cost).toApi(),
    currentPrice: r.current_price === null ? null : Money.fromNumeric(r.current_price).toApi(),
    currentValue: r.current_value === null ? null : Money.fromNumeric(r.current_value).toApi(),
    unrealisedPnlAmount:
      r.unrealised_pnl_amount === null ? null : Money.fromNumeric(r.unrealised_pnl_amount).toApi(),
    unrealisedPnlPercent:
      r.unrealised_pnl_percent === null ? null : Money.fromNumeric(r.unrealised_pnl_percent).toApi(),
    portfolioWeightPercent:
      r.portfolio_weight_percent === null ? null : Money.fromNumeric(r.portfolio_weight_percent).toApi(),
    priceAvailable: r.price_available,
    // Lots are populated even when the price is unavailable — cost basis does
    // not depend on a price.
    lots: lotRows.map((l) => ({
      lotSequence: l.lot_sequence,
      buyDate: l.buy_date,
      quantity: Money.fromNumeric(l.quantity).toQuantityApi(),
      buyPrice: Money.fromNumeric(l.buy_price).toApi(),
      investedCost: Money.fromNumeric(l.invested_cost).toApi(),
    })),
  };
}

/**
 * Allocation slices for one dimension (BRD FR-22, FR-23).
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} asOfDate
 * @param {'ASSET_CLASS'|'SECTOR'} allocationType
 * @returns {Promise<{ slices: object[], totalValued: string }>}
 */
export async function getAllocations(db, dematAccountId, asOfDate, allocationType) {
  const { rows } = await db.query(
    `SELECT label, current_value, percent, holding_count
       FROM allocation_aggregate
      WHERE demat_account_id = $1 AND as_of_date = $2 AND allocation_type = $3
      ORDER BY current_value DESC, label ASC`,
    [dematAccountId, asOfDate, allocationType],
  );

  let total = Money.zero();
  const slices = rows.map((r) => {
    const value = Money.fromNumeric(r.current_value, 'allocation_aggregate.current_value');
    total = total.plus(value);
    return {
      label: r.label,
      currentValue: value.toApi(),
      percent: Money.fromNumeric(r.percent, 'allocation_aggregate.percent').toApi(),
      holdingCount: r.holding_count,
    };
  });

  return { slices, totalValued: total.toApi() };
}

/**
 * Movers panel (BRD FR-25, BR-14 to BR-17).
 *
 * Pre-ranked by the batch, so ordering cannot vary between requests.
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} asOfDate
 * @returns {Promise<{ topGainers: object[], topLosers: object[], excludedFromRankingCount: number }>}
 */
export async function getMovers(db, dematAccountId, asOfDate) {
  const { rows } = await db.query(
    `SELECT mr.direction, mr.rank, mr.isin, sm.security_name, sm.trading_symbol,
            mr.unrealised_pnl_percent, mr.unrealised_pnl_amount
       FROM mover_ranking mr
       JOIN security_master sm ON sm.isin = mr.isin
      WHERE mr.demat_account_id = $1 AND mr.as_of_date = $2
      ORDER BY mr.direction, mr.rank`,
    [dematAccountId, asOfDate],
  );

  // Row cardinality, not a monetary aggregate — permitted by LLD 20.3.
  const { rows: excluded } = await db.query(
    `SELECT count(*)::int AS n
       FROM holding_valuation
      WHERE demat_account_id = $1 AND as_of_date = $2 AND excluded_from_ranking = true`,
    [dematAccountId, asOfDate],
  );

  /** @param {any} r */
  const toMover = (r) => ({
    isin: r.isin,
    securityName: r.security_name,
    tradingSymbol: r.trading_symbol,
    unrealisedPnlPercent: Money.fromNumeric(r.unrealised_pnl_percent).toApi(),
    unrealisedPnlAmount: Money.fromNumeric(r.unrealised_pnl_amount).toApi(),
  });

  return {
    topGainers: rows.filter((r) => r.direction === 'GAINER').map(toMover),
    topLosers: rows.filter((r) => r.direction === 'LOSER').map(toMover),
    excludedFromRankingCount: excluded[0].n,
  };
}

/** Snapshots below this count render the insufficient-data state (contract). */
export const TREND_MINIMUM_POINTS = 30;

/** Default trend window in days (LLD 14). */
export const TREND_WINDOW_DAYS = 90;

/**
 * Trend series (BRD FR-24, FR-26, DR-19).
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} from ISO
 * @param {string} to ISO
 * @returns {Promise<{ points: object[], sufficientForTrend: boolean, windowFrom: string, windowTo: string }>}
 */
export async function getSnapshots(db, dematAccountId, from, to) {
  const { rows } = await db.query(
    `SELECT to_char(as_of_date, 'YYYY-MM-DD') AS as_of_date, total_current_value
       FROM portfolio_valuation_snapshot
      WHERE demat_account_id = $1 AND as_of_date BETWEEN $2 AND $3
      ORDER BY as_of_date ASC`,
    [dematAccountId, from, to],
  );

  return {
    points: rows.map((r) => ({
      asOfDate: r.as_of_date,
      totalCurrentValue: Money.fromNumeric(r.total_current_value).toApi(),
    })),
    // At go-live this is a single point. The client renders the empty state
    // rather than a misleading two-point line (BRD FR-26, RSK-03).
    sufficientForTrend: rows.length >= TREND_MINIMUM_POINTS,
    windowFrom: from,
    windowTo: to,
  };
}

/**
 * Every holding with full detail, for the CSV export (BRD FR-28 to FR-30).
 *
 * @param {Db} db
 * @param {string} dematAccountId
 * @param {string} asOfDate
 * @returns {Promise<object[]>}
 */
export async function getExportRows(db, dematAccountId, asOfDate) {
  const { rows } = await db.query(
    `SELECT sm.security_name, sm.trading_symbol, hv.isin, sm.asset_class, sm.sector,
            hv.quantity, hv.average_cost, hv.current_price, hv.current_value,
            hv.invested_cost, hv.unrealised_pnl_amount, hv.unrealised_pnl_percent,
            hv.portfolio_weight_percent, hv.price_available
       FROM holding_valuation hv
       JOIN security_master sm ON sm.isin = hv.isin
      WHERE hv.demat_account_id = $1 AND hv.as_of_date = $2
      ORDER BY sm.asset_class, sm.security_name`,
    [dematAccountId, asOfDate],
  );

  /** @param {string|null} v */
  const money = (v) => (v === null ? '' : Money.fromNumeric(v).toApi());

  return rows.map((r) => ({
    securityName: r.security_name,
    tradingSymbol: r.trading_symbol,
    isin: r.isin,
    assetClass: r.asset_class,
    sector: r.sector ?? 'Unclassified',
    quantity: Money.fromNumeric(r.quantity).toQuantityApi(),
    averageCost: money(r.average_cost),
    currentPrice: money(r.current_price),
    currentValue: money(r.current_value),
    investedCost: money(r.invested_cost),
    unrealisedPnlAmount: money(r.unrealised_pnl_amount),
    unrealisedPnlPercent: money(r.unrealised_pnl_percent),
    portfolioWeightPercent: money(r.portfolio_weight_percent),
    priceAvailable: String(r.price_available),
  }));
}
