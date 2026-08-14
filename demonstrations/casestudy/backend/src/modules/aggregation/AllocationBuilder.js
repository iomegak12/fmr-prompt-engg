// @ts-check
/**
 * Asset-class and sector allocation (LLD 24.5; BRD FR-22, FR-23, FR-27).
 *
 * PURE — no database, no clock.
 *
 * Price-unavailable holdings are excluded from BOTH allocations, consistently
 * with the summary band. Including them would require a current value they do
 * not have.
 *
 * @module modules/aggregation/AllocationBuilder
 */

import { Money, sum, ONE_HUNDRED } from '../../shared/money/index.js';

/** The label a security with no sector is presented under (BRD FR-27). */
export const UNCLASSIFIED = 'Unclassified';

/**
 * @typedef {object} AllocationSlice
 * @property {string} label
 * @property {Money} currentValue
 * @property {Money} percent
 * @property {number} holdingCount
 */

/**
 * Group valued holdings by a label and compute each slice's share.
 *
 * @param {import('../valuation/ValuationEngine.js').HoldingValuation[]} holdings
 * @param {(isin: string) => string} labelOf
 * @returns {AllocationSlice[]}
 */
function buildSlices(holdings, labelOf) {
  const valued = holdings.filter((h) => h.priceAvailable && h.currentValue !== null);
  const total = sum(valued.map((h) => /** @type {Money} */ (h.currentValue)));

  /** @type {Map<string, { value: Money, count: number }>} */
  const groups = new Map();

  for (const holding of valued) {
    const label = labelOf(holding.isin);
    const existing = groups.get(label) ?? { value: Money.zero(), count: 0 };
    groups.set(label, {
      value: existing.value.plus(/** @type {Money} */ (holding.currentValue)),
      count: existing.count + 1,
    });
  }

  const slices = [...groups.entries()].map(([label, group]) => ({
    label,
    currentValue: group.value,
    // A zero portfolio total means every slice is zero too; percent is reported
    // as zero rather than dividing.
    percent: total.isZero() ? Money.zero() : group.value.dividedBy(total).times(ONE_HUNDRED),
    holdingCount: group.count,
  }));

  // Descending by value, then label ascending. The label tiebreak gives a TOTAL
  // ordering: two equal-valued slices would otherwise swap between runs and the
  // donut's legend would reorder on refresh for no reason.
  slices.sort((a, b) => {
    const byValue = b.currentValue.comparedTo(a.currentValue);
    return byValue !== 0 ? byValue : a.label.localeCompare(b.label);
  });

  return slices;
}

/**
 * Allocation by asset class — EQUITY / ETF (BRD FR-22, SC-03).
 *
 * @param {import('../valuation/ValuationEngine.js').HoldingValuation[]} holdings
 * @param {Map<string, { assetClass: string, sector: string | null }>} securities keyed by ISIN
 * @returns {AllocationSlice[]}
 */
export function byAssetClass(holdings, securities) {
  return buildSlices(holdings, (isin) => securities.get(isin)?.assetClass ?? 'UNKNOWN');
}

/**
 * Allocation by sector (BRD FR-23).
 *
 * A null sector becomes `Unclassified` rather than being omitted (FR-27). The
 * schema keeps the column nullable precisely so this distinction survives:
 * "genuinely unclassified" and "Operations has not filled this in yet" look the
 * same on screen but are different problems, and RSK-05's mitigation depends on
 * being able to see the difference in the data quality log.
 *
 * @param {import('../valuation/ValuationEngine.js').HoldingValuation[]} holdings
 * @param {Map<string, { assetClass: string, sector: string | null }>} securities
 * @returns {AllocationSlice[]}
 */
export function bySector(holdings, securities) {
  return buildSlices(holdings, (isin) => {
    const sector = securities.get(isin)?.sector;
    // Empty string is treated as absent too: the SECMASTER file expresses a
    // missing sector as two consecutive pipes (LLD 10.1), which parses to ''.
    return sector === null || sector === undefined || sector === '' ? UNCLASSIFIED : sector;
  });
}

export default { byAssetClass, bySector, UNCLASSIFIED };
