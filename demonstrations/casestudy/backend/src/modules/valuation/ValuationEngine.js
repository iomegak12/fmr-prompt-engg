// @ts-check
/**
 * Valuation and P&L (LLD 24.4; BRD BR-04, BR-08 to BR-12).
 *
 * PURE — no database, no clock.
 *
 * Two branches in here are load-bearing and neither is defensive padding:
 *
 *   BR-12  price unavailable -> every price-dependent figure is NULL, and the
 *          holding is excluded from totals, weights, allocations and movers.
 *   VR-23  invested cost zero -> P&L percent is NULL and the holding leaves the
 *          rankings. Without it, PostgreSQL raises division_by_zero (22012) and
 *          aborts the ENTIRE all-or-nothing daily load for every pilot user;
 *          computing in decimal.js instead yields Infinity, which would then
 *          rank first in the top gainers panel. Neither outcome is acceptable.
 *
 * @module modules/valuation/ValuationEngine
 */

import { Money, sum, ONE_HUNDRED } from '../../shared/money/index.js';

/**
 * @typedef {object} HoldingInput
 * @property {string} isin
 * @property {Money} quantity from `daily_position` — authoritative (BRD DR-14)
 * @property {Money} investedCost sum of open lot cost (BR-02)
 * @property {Money | null} price previous close, or null when absent
 */

/**
 * @typedef {object} HoldingValuation
 * @property {string} isin
 * @property {Money} quantity
 * @property {Money} investedCost
 * @property {Money} averageCost
 * @property {boolean} priceAvailable
 * @property {Money | null} currentPrice
 * @property {Money | null} currentValue
 * @property {Money | null} unrealisedPnlAmount
 * @property {Money | null} unrealisedPnlPercent
 * @property {Money | null} portfolioWeightPercent
 * @property {boolean} excludedFromRanking
 */

/**
 * @typedef {object} PortfolioTotals
 * @property {Money} totalCurrentValue
 * @property {Money} totalInvestedCost
 * @property {Money} totalUnrealisedPnlAmount
 * @property {number} holdingCount
 * @property {number} excludedHoldingCount
 */

/**
 * @typedef {object} ValuationResult
 * @property {HoldingValuation[]} holdings
 * @property {PortfolioTotals} totals
 * @property {{ category: string, isin: string, message: string }[]} warnings
 */

/**
 * Value a single holding. Weight is NOT set here — it needs the portfolio total,
 * which is only known after every holding has been valued.
 *
 * @param {HoldingInput} holding
 * @returns {{ valuation: HoldingValuation, warnings: { category: string, isin: string, message: string }[] }}
 */
export function valueHolding(holding) {
  /** @type {{ category: string, isin: string, message: string }[]} */
  const warnings = [];

  // Average cost is defined whether or not a price exists — it derives from
  // cost and quantity alone (BR-03).
  const averageCost = holding.quantity.isZero()
    ? Money.zero()
    : holding.investedCost.dividedBy(holding.quantity);

  // --- BR-12: no previous close for this ISIN on this As-Of date -----------
  if (holding.price === null) {
    warnings.push({
      category: 'PRICE_UNAVAILABLE',
      isin: holding.isin,
      message: `No previous close available; holding excluded from valuation totals (BR-12).`,
    });

    return {
      valuation: {
        isin: holding.isin,
        quantity: holding.quantity,
        investedCost: holding.investedCost,
        averageCost,
        priceAvailable: false,
        currentPrice: null,
        currentValue: null,
        unrealisedPnlAmount: null,
        unrealisedPnlPercent: null,
        portfolioWeightPercent: null,
        excludedFromRanking: true,
      },
      warnings,
    };
  }

  const currentValue = holding.quantity.times(holding.price); // BR-09
  const unrealisedPnlAmount = currentValue.minus(holding.investedCost); // BR-04

  // --- VR-23: zero invested cost -------------------------------------------
  let unrealisedPnlPercent = null;
  let excludedFromRanking = false;

  if (holding.investedCost.isZero()) {
    excludedFromRanking = true;
    warnings.push({
      category: 'ZERO_INVESTED_COST',
      isin: holding.isin,
      message:
        `Invested cost is zero, so unrealised P&L percent is undefined. ` +
        `Excluded from the movers ranking (VR-23). Usually a corporate-action ` +
        `exclusion from the historical load (BRD DR-11).`,
    });
  } else {
    unrealisedPnlPercent = unrealisedPnlAmount.dividedBy(holding.investedCost).times(ONE_HUNDRED);
  }

  return {
    valuation: {
      isin: holding.isin,
      quantity: holding.quantity,
      investedCost: holding.investedCost,
      averageCost,
      priceAvailable: true,
      currentPrice: holding.price,
      currentValue,
      unrealisedPnlAmount,
      unrealisedPnlPercent,
      portfolioWeightPercent: null, // assigned by computeWeights
      excludedFromRanking,
    },
    warnings,
  };
}

/**
 * Portfolio totals over the VALUED holdings only (LLD 24.4).
 *
 * All three totals exclude the SAME set. This closes a gap the BRD left open:
 * BR-12 excludes a price-unavailable holding from "valuation totals" but says
 * nothing about its invested cost. Retaining the cost while removing the value
 * would understate total unrealised P&L by exactly that holding's invested cost
 * — on a large holding, enough to show a LOSS on a portfolio that is actually
 * gaining.
 *
 * @param {HoldingValuation[]} holdings
 * @returns {PortfolioTotals}
 */
export function computeTotals(holdings) {
  const valued = holdings.filter((h) => h.priceAvailable);

  const totalCurrentValue = sum(valued.map((h) => /** @type {Money} */ (h.currentValue)));
  const totalInvestedCost = sum(valued.map((h) => h.investedCost));

  return {
    totalCurrentValue,
    totalInvestedCost,
    totalUnrealisedPnlAmount: totalCurrentValue.minus(totalInvestedCost),
    holdingCount: valued.length,
    excludedHoldingCount: holdings.length - valued.length,
  };
}

/**
 * Assign portfolio weights (BR-11).
 *
 * Computed over the same valued set as the totals, so the weights sum to 100.00
 * — subject to the ±0.01 display consequence in LLD 25.4.
 *
 * A zero portfolio total leaves every weight null rather than dividing. That is
 * reachable: a portfolio in which every holding is price-unavailable has a total
 * of zero and no weights to express.
 *
 * @param {HoldingValuation[]} holdings
 * @param {Money} totalCurrentValue
 * @returns {HoldingValuation[]} new array; inputs are not mutated
 */
export function computeWeights(holdings, totalCurrentValue) {
  if (totalCurrentValue.isZero()) {
    return holdings.map((h) => ({ ...h, portfolioWeightPercent: null }));
  }

  return holdings.map((h) => {
    if (!h.priceAvailable || h.currentValue === null) {
      return { ...h, portfolioWeightPercent: null };
    }
    return {
      ...h,
      portfolioWeightPercent: h.currentValue.dividedBy(totalCurrentValue).times(ONE_HUNDRED),
    };
  });
}

/**
 * Value a whole portfolio: per-holding valuation, totals, then weights.
 *
 * The order is fixed — weights need the total, and the total needs every
 * holding valued.
 *
 * @param {HoldingInput[]} holdings
 * @returns {ValuationResult}
 */
export function valuePortfolio(holdings) {
  /** @type {{ category: string, isin: string, message: string }[]} */
  const warnings = [];
  /** @type {HoldingValuation[]} */
  const valued = [];

  for (const holding of holdings) {
    const result = valueHolding(holding);
    valued.push(result.valuation);
    warnings.push(...result.warnings);
  }

  const totals = computeTotals(valued);
  const weighted = computeWeights(valued, totals.totalCurrentValue);

  return { holdings: weighted, totals, warnings };
}

export default { valueHolding, computeTotals, computeWeights, valuePortfolio };
