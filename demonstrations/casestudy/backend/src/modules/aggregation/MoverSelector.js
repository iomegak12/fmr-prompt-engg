// @ts-check
/**
 * Top gainers and bottom losers (LLD 24.6; BRD BR-14 to BR-17).
 *
 * PURE — no database, no clock.
 *
 * Three rules here are NOT in the BRD and were added at design time. Each closes
 * a real defect:
 *
 *   1. Exclude zero invested cost   — otherwise division by zero aborts the whole
 *                                     batch, or an Infinity% tops the gainers list.
 *   2. Exclude price-unavailable    — otherwise a holding footnoted "excluded,
 *                                     price unavailable" in the summary band
 *                                     simultaneously headlines as worst performer.
 *   3. Tie-break by amount then ISIN — PostgreSQL guarantees NO ordering for equal
 *                                     sort keys, so the panel would reorder between
 *                                     page loads on identical data. Synthetic data
 *                                     makes ties MORE likely, not less: generated
 *                                     portfolios cluster on round numbers.
 *
 * @module modules/aggregation/MoverSelector
 */

/** Movers panel size (BRD BR-14, BR-15). */
export const MOVER_LIMIT = 5;

/**
 * @typedef {object} Mover
 * @property {string} isin
 * @property {number} rank 1-based
 * @property {import('../../shared/money/Money.js').Money} unrealisedPnlPercent
 * @property {import('../../shared/money/Money.js').Money} unrealisedPnlAmount
 */

/**
 * @typedef {object} MoverResult
 * @property {Mover[]} gainers
 * @property {Mover[]} losers
 * @property {number} excludedCount holdings that could not be ranked
 */

/**
 * Descending by P&L percent, then amount, then ISIN ascending.
 *
 * The third key is what makes the ordering TOTAL. Without it two holdings with
 * identical percent and amount have no defined relative order, and the panel
 * shuffles between requests on unchanged data.
 *
 * @param {import('../valuation/ValuationEngine.js').HoldingValuation} a
 * @param {import('../valuation/ValuationEngine.js').HoldingValuation} b
 * @returns {number}
 */
function byPerformanceDesc(a, b) {
  const percentA = /** @type {import('../../shared/money/Money.js').Money} */ (a.unrealisedPnlPercent);
  const percentB = /** @type {import('../../shared/money/Money.js').Money} */ (b.unrealisedPnlPercent);

  const byPercent = percentB.comparedTo(percentA);
  if (byPercent !== 0) return byPercent;

  const amountA = /** @type {import('../../shared/money/Money.js').Money} */ (a.unrealisedPnlAmount);
  const amountB = /** @type {import('../../shared/money/Money.js').Money} */ (b.unrealisedPnlAmount);

  const byAmount = amountB.comparedTo(amountA);
  if (byAmount !== 0) return byAmount;

  return a.isin.localeCompare(b.isin);
}

/**
 * Select the movers panels.
 *
 * Below ten candidates a holding may legitimately appear in BOTH lists. That is
 * the literal reading of BR-14 and BR-15 — each asks for a top or bottom five of
 * the same set — and the `mover_ranking` unique constraint is on
 * `(direction, rank)` rather than on ISIN precisely to permit it. It is correct
 * behaviour on a small portfolio, not a bug to be filtered away.
 *
 * @param {import('../valuation/ValuationEngine.js').HoldingValuation[]} holdings
 * @returns {MoverResult}
 */
export function select(holdings) {
  const candidates = holdings.filter(
    (h) => !h.excludedFromRanking && h.unrealisedPnlPercent !== null && h.unrealisedPnlAmount !== null,
  );

  const sorted = [...candidates].sort(byPerformanceDesc);

  /**
   * @param {import('../valuation/ValuationEngine.js').HoldingValuation[]} list
   * @returns {Mover[]}
   */
  const toMovers = (list) =>
    list.slice(0, MOVER_LIMIT).map((h, index) => ({
      isin: h.isin,
      rank: index + 1,
      unrealisedPnlPercent: /** @type {import('../../shared/money/Money.js').Money} */ (h.unrealisedPnlPercent),
      unrealisedPnlAmount: /** @type {import('../../shared/money/Money.js').Money} */ (h.unrealisedPnlAmount),
    }));

  return {
    // Fewer than five candidates returns all of them (BR-17); `slice` handles
    // that without a special case.
    gainers: toMovers(sorted),
    // Reversing the SAME total ordering keeps the two lists mutually consistent:
    // the worst performer is exactly the last element of the gainers ordering,
    // never a separately-sorted list that could disagree on a tie.
    losers: toMovers([...sorted].reverse()),
    excludedCount: holdings.length - candidates.length,
  };
}

export default { select, MOVER_LIMIT };
