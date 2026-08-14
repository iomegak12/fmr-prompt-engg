// @ts-check
/**
 * BR-01 to BR-17 — the golden calculation catalogue (LLD 35).
 *
 * These engines are pure by design (LLD 21.3) precisely so this file can test
 * them without a database. That is what closes RSK-12.
 *
 * Every figure below is hand-checkable. Where a number looks arbitrary, the
 * arithmetic is written out in a comment so a reviewer can verify it without
 * running the code.
 */

import { describe, it, expect } from 'vitest';

import { Money } from '../../src/shared/money/index.js';
import { buildLots, deriveAverageCost } from '../../src/modules/lots/FifoEngine.js';
import {
  valueHolding,
  computeTotals,
  valuePortfolio,
} from '../../src/modules/valuation/ValuationEngine.js';
import { byAssetClass, bySector, UNCLASSIFIED } from '../../src/modules/aggregation/AllocationBuilder.js';
import { select } from '../../src/modules/aggregation/MoverSelector.js';

/**
 * @param {string} date
 * @param {string} qty
 * @param {string} price
 * @param {number} line
 */
const buy = (date, qty, price, line) => ({
  isin: 'INE002A01018',
  transactionType: /** @type {'BUY'} */ ('BUY'),
  transactionDate: date,
  quantity: Money.of(qty),
  price: Money.of(price),
  sourceLineNumber: line,
});

// ===========================================================================
// BR-01, BR-05 — FIFO lot construction
// ===========================================================================

describe('BR-01 / BR-05 — FIFO lots are built oldest first', () => {
  it('consumes buys in date order', () => {
    const result = buildLots(
      [buy('2025-03-04', '50', '2471.00', 2), buy('2024-11-19', '100', '2380.00', 1)],
      Money.of('150'),
    );

    expect(result.lots).toHaveLength(2);
    expect(result.lots[0].buyDate).toBe('2024-11-19'); // oldest first
    expect(result.lots[0].lotSequence).toBe(1);
    expect(result.lots[1].buyDate).toBe('2025-03-04');
    expect(result.lots[1].lotSequence).toBe(2);
    expect(result.shortfall.isZero()).toBe(true);
  });

  it('splits the final lot when it overshoots the held quantity', () => {
    // Holding 120 against buys of 100 + 50: the second lot contributes 20.
    const result = buildLots(
      [buy('2024-11-19', '100', '2380.00', 1), buy('2025-03-04', '50', '2471.00', 2)],
      Money.of('120'),
    );

    expect(result.lots).toHaveLength(2);
    expect(result.lots[1].quantity.toStorage()).toBe('20.0000');
    // 100 x 2380 + 20 x 2471 = 238000 + 49420 = 287420
    expect(result.investedCost.toStorage()).toBe('287420.0000');
  });

  it('ignores buys beyond the held quantity — those shares are no longer held', () => {
    const result = buildLots(
      [buy('2024-01-01', '100', '100.00', 1), buy('2024-02-01', '100', '200.00', 2)],
      Money.of('100'),
    );
    expect(result.lots).toHaveLength(1);
    expect(result.investedCost.toStorage()).toBe('10000.0000');
  });

  it('breaks a same-date tie by source line number, so lot order is stable', () => {
    // Without the tiebreak these two order non-deterministically, and the lot
    // sequence is displayed in the security modal (BRD FR-16).
    const forward = buildLots(
      [buy('2025-01-01', '10', '111.00', 1), buy('2025-01-01', '10', '222.00', 2)],
      Money.of('20'),
    );
    const reversed = buildLots(
      [buy('2025-01-01', '10', '222.00', 2), buy('2025-01-01', '10', '111.00', 1)],
      Money.of('20'),
    );

    expect(forward.lots.map((l) => l.buyPrice.toApi())).toEqual(['111.00', '222.00']);
    expect(reversed.lots.map((l) => l.buyPrice.toApi())).toEqual(['111.00', '222.00']);
  });

  it('warns when the holding exceeds documented history (LLD 24.2)', () => {
    // Legitimate: the SOD file is authoritative for quantity (DR-14) while the
    // historical file is a one-time load (DR-13).
    const result = buildLots([buy('2024-11-19', '100', '2380.00', 1)], Money.of('150'));

    expect(result.shortfall.toStorage()).toBe('50.0000');
    expect(result.warnings[0].category).toBe('HOLDING_EXCEEDS_HISTORY');
    expect(result.warnings[0].message).toMatch(/overstated/);
  });

  it('produces no lots for a corporate-action-excluded security (BRD DR-11)', () => {
    const result = buildLots([], Money.of('60'));
    expect(result.lots).toHaveLength(0);
    expect(result.investedCost.isZero()).toBe(true);
    expect(result.shortfall.toStorage()).toBe('60.0000');
  });
});

// ===========================================================================
// BR-02, BR-03 — cost basis
// ===========================================================================

describe('BR-02 / BR-03 — invested cost and average cost', () => {
  it('sums lot invested cost exactly (BR-02)', () => {
    const result = buildLots(
      [buy('2024-11-19', '100', '2380.00', 1), buy('2025-03-04', '50', '2471.00', 2)],
      Money.of('150'),
    );
    // 238000 + 123550 = 361550 — matches the LLD 10.3 worked example
    expect(result.investedCost.toStorage()).toBe('361550.0000');
  });

  it('derives average cost as invested cost / quantity (BR-03)', () => {
    // 361550 / 150 = 2410.3333...
    const average = deriveAverageCost(Money.of('361550'), Money.of('150'));
    expect(average.toStorage()).toBe('2410.3333');
    expect(average.toApi()).toBe('2410.33');
  });

  it('refuses a zero quantity rather than returning a plausible figure', () => {
    expect(() => deriveAverageCost(Money.of('100'), Money.zero())).toThrow(RangeError);
  });
});

// ===========================================================================
// BR-04, BR-09 — valuation and P&L
// ===========================================================================

describe('BR-04 / BR-09 — current value and unrealised P&L', () => {
  it('computes value, amount and percent', () => {
    const { valuation } = valueHolding({
      isin: 'INE002A01018',
      quantity: Money.of('150'),
      investedCost: Money.of('361550'),
      price: Money.of('2895.75'),
    });

    // 150 x 2895.75 = 434362.50
    expect(valuation.currentValue?.toStorage()).toBe('434362.5000');
    // 434362.50 - 361550 = 72812.50
    expect(valuation.unrealisedPnlAmount?.toStorage()).toBe('72812.5000');
    // 72812.50 / 361550 x 100 = 20.1389...
    expect(valuation.unrealisedPnlPercent?.toApi()).toBe('20.14');
    expect(valuation.priceAvailable).toBe(true);
    expect(valuation.excludedFromRanking).toBe(false);
  });

  it('reports a loss as a negative amount and percent', () => {
    const { valuation } = valueHolding({
      isin: 'INE154A01025',
      quantity: Money.of('100'),
      investedCost: Money.of('50000'),
      price: Money.of('400'),
    });
    expect(valuation.unrealisedPnlAmount?.toApi()).toBe('-10000.00');
    expect(valuation.unrealisedPnlPercent?.toApi()).toBe('-20.00');
  });
});

// ===========================================================================
// BR-12 — price unavailable
// ===========================================================================

describe('BR-12 — a holding with no previous close', () => {
  const { valuation, warnings } = valueHolding({
    isin: 'INE296A01024',
    quantity: Money.of('40'),
    investedCost: Money.of('250000'),
    price: null,
  });

  it('nulls every price-dependent figure', () => {
    expect(valuation.priceAvailable).toBe(false);
    expect(valuation.currentPrice).toBeNull();
    expect(valuation.currentValue).toBeNull();
    expect(valuation.unrealisedPnlAmount).toBeNull();
    expect(valuation.unrealisedPnlPercent).toBeNull();
    expect(valuation.portfolioWeightPercent).toBeNull();
  });

  it('keeps quantity, cost and average cost — those do not need a price', () => {
    expect(valuation.quantity.toStorage()).toBe('40.0000');
    expect(valuation.investedCost.toStorage()).toBe('250000.0000');
    expect(valuation.averageCost.toStorage()).toBe('6250.0000');
  });

  it('excludes it from ranking and logs PRICE_UNAVAILABLE', () => {
    expect(valuation.excludedFromRanking).toBe(true);
    expect(warnings[0].category).toBe('PRICE_UNAVAILABLE');
  });
});

// ===========================================================================
// VR-23 — zero invested cost
// ===========================================================================

describe('VR-23 — zero invested cost must not abort the batch', () => {
  const { valuation, warnings } = valueHolding({
    isin: 'INE040A01034',
    quantity: Money.of('60'),
    investedCost: Money.zero(),
    price: Money.of('1642.35'),
  });

  it('yields a null percent rather than Infinity or a division error', () => {
    // Decimal.div(0) is Infinity, which would rank first in top gainers.
    // PostgreSQL raises 22012 and aborts the whole all-or-nothing daily load.
    expect(valuation.unrealisedPnlPercent).toBeNull();
  });

  it('still values the holding — it can be priced, it just has no cost basis', () => {
    // 60 x 1642.35 = 98541
    expect(valuation.currentValue?.toStorage()).toBe('98541.0000');
    expect(valuation.unrealisedPnlAmount?.toStorage()).toBe('98541.0000');
  });

  it('excludes it from ranking and logs ZERO_INVESTED_COST', () => {
    expect(valuation.excludedFromRanking).toBe(true);
    expect(warnings[0].category).toBe('ZERO_INVESTED_COST');
  });
});

// ===========================================================================
// BR-10, BR-11 — totals and weights
// ===========================================================================

describe('BR-10 / BR-11 — portfolio totals and weights', () => {
  const portfolio = valuePortfolio([
    { isin: 'AAA', quantity: Money.of('100'), investedCost: Money.of('100000'), price: Money.of('1200') },
    { isin: 'BBB', quantity: Money.of('50'),  investedCost: Money.of('50000'),  price: Money.of('900')  },
    { isin: 'CCC', quantity: Money.of('40'),  investedCost: Money.of('250000'), price: null },
  ]);

  it('totals only the valued holdings (BR-10)', () => {
    // 120000 + 45000 = 165000
    expect(portfolio.totals.totalCurrentValue.toStorage()).toBe('165000.0000');
    expect(portfolio.totals.holdingCount).toBe(2);
    expect(portfolio.totals.excludedHoldingCount).toBe(1);
  });

  it('excludes the SAME set from invested cost — the gap the BRD left open', () => {
    // 100000 + 50000 = 150000. CCC's 250000 is excluded.
    // Retaining it would give -85000 P&L on a portfolio actually up 15000 —
    // a loss shown on a gaining portfolio (LLD 6.10, 24.4).
    expect(portfolio.totals.totalInvestedCost.toStorage()).toBe('150000.0000');
    expect(portfolio.totals.totalUnrealisedPnlAmount.toStorage()).toBe('15000.0000');
    expect(portfolio.totals.totalUnrealisedPnlAmount.isNegative()).toBe(false);
  });

  it('weights the valued holdings to 100% (BR-11)', () => {
    const [aaa, bbb, ccc] = portfolio.holdings;
    // 120000/165000 = 72.7272..., 45000/165000 = 27.2727...
    expect(aaa.portfolioWeightPercent?.toApi()).toBe('72.73');
    expect(bbb.portfolioWeightPercent?.toApi()).toBe('27.27');
    expect(ccc.portfolioWeightPercent).toBeNull();

    // Non-null by construction: both were asserted non-null immediately above.
    const total = /** @type {Money} */ (aaa.portfolioWeightPercent).plus(
      /** @type {Money} */ (bbb.portfolioWeightPercent),
    );
    expect(total.toApi()).toBe('100.00');
  });

  it('leaves weights null when nothing can be valued', () => {
    const none = valuePortfolio([
      { isin: 'AAA', quantity: Money.of('10'), investedCost: Money.of('1000'), price: null },
    ]);
    expect(none.totals.totalCurrentValue.isZero()).toBe(true);
    expect(none.holdings[0].portfolioWeightPercent).toBeNull();
  });

  it('totals an empty portfolio to zero rather than failing', () => {
    const empty = computeTotals([]);
    expect(empty.totalCurrentValue.toStorage()).toBe('0.0000');
    expect(empty.holdingCount).toBe(0);
  });
});

describe('LLD 25.4 — weights may display as 99.99 or 100.01', () => {
  it('records the consequence rather than hiding it', () => {
    // Three equal thirds: 33.3333% each, each rounding to 33.33.
    const holdings = valuePortfolio(
      ['AAA', 'BBB', 'CCC'].map((isin) => ({
        isin,
        quantity: Money.of('1'),
        investedCost: Money.of('100'),
        price: Money.of('100'),
      })),
    ).holdings;

    const displayed = holdings.map((h) => h.portfolioWeightPercent?.toApi());
    expect(displayed).toEqual(['33.33', '33.33', '33.33']);
    // Sums to 99.99, not 100.00. LR-05 — a UAT talking point, not a defect.
    const shown = /** @type {string[]} */ (displayed).reduce((a, b) =>
      Money.of(a).plus(Money.of(b)).toApi(),
    );
    expect(shown).toBe('99.99');
  });
});

// ===========================================================================
// FR-22, FR-23, FR-27 — allocations
// ===========================================================================

describe('FR-22 / FR-23 / FR-27 — allocations', () => {
  const securities = new Map([
    ['AAA', { assetClass: 'EQUITY', sector: 'Energy' }],
    ['BBB', { assetClass: 'EQUITY', sector: 'Energy' }],
    ['CCC', { assetClass: 'ETF', sector: null }],
    ['DDD', { assetClass: 'EQUITY', sector: '' }],
    ['EEE', { assetClass: 'EQUITY', sector: 'Energy' }],
  ]);

  const holdings = valuePortfolio([
    { isin: 'AAA', quantity: Money.of('10'), investedCost: Money.of('500'),  price: Money.of('60') },
    { isin: 'BBB', quantity: Money.of('10'), investedCost: Money.of('300'),  price: Money.of('40') },
    { isin: 'CCC', quantity: Money.of('10'), investedCost: Money.of('700'),  price: Money.of('80') },
    { isin: 'DDD', quantity: Money.of('10'), investedCost: Money.of('100'),  price: Money.of('20') },
    { isin: 'EEE', quantity: Money.of('10'), investedCost: Money.of('9999'), price: null },
  ]).holdings;

  it('groups by asset class and sums to 100%', () => {
    const slices = byAssetClass(holdings, securities);
    // Valued total = 600 + 400 + 800 + 200 = 2000. EEE has no price.
    expect(slices.map((s) => s.label)).toEqual(['EQUITY', 'ETF']);
    expect(slices[0].currentValue.toStorage()).toBe('1200.0000');
    expect(slices[0].percent.toApi()).toBe('60.00');
    expect(slices[1].percent.toApi()).toBe('40.00');
  });

  it('groups a null sector under Unclassified rather than dropping it (FR-27)', () => {
    const slices = bySector(holdings, securities);
    const labels = slices.map((s) => s.label);
    expect(labels).toContain(UNCLASSIFIED);

    const unclassified = slices.find((s) => s.label === UNCLASSIFIED);
    // CCC (null sector, 800) + DDD (empty sector, 200) = 1000
    expect(unclassified?.currentValue.toStorage()).toBe('1000.0000');
    expect(unclassified?.holdingCount).toBe(2);
  });

  it('excludes price-unavailable holdings from both allocations', () => {
    const slices = bySector(holdings, securities);
    const energy = slices.find((s) => s.label === 'Energy');
    // AAA 600 + BBB 400 = 1000. EEE is excluded despite being an Energy holding.
    expect(energy?.currentValue.toStorage()).toBe('1000.0000');
    expect(energy?.holdingCount).toBe(2);
  });

  it('orders slices by value, breaking ties on label for a total ordering', () => {
    const tied = valuePortfolio([
      { isin: 'AAA', quantity: Money.of('1'), investedCost: Money.of('1'), price: Money.of('100') },
      { isin: 'CCC', quantity: Money.of('1'), investedCost: Money.of('1'), price: Money.of('100') },
    ]).holdings;
    const slices = byAssetClass(tied, securities);
    // Equal values: EQUITY before ETF by label, deterministically.
    expect(slices.map((s) => s.label)).toEqual(['EQUITY', 'ETF']);
  });
});

// ===========================================================================
// BR-14 to BR-17 — movers
// ===========================================================================

describe('BR-14 to BR-17 — top gainers and bottom losers', () => {
  /**
   * @param {string} isin
   * @param {string} percent
   * @param {string} amount
   */
  const mover = (isin, percent, amount) => ({
    isin,
    quantity: Money.of('1'),
    investedCost: Money.of('100'),
    averageCost: Money.of('100'),
    priceAvailable: true,
    currentPrice: Money.of('100'),
    currentValue: Money.of('100'),
    unrealisedPnlAmount: Money.of(amount),
    unrealisedPnlPercent: Money.of(percent),
    portfolioWeightPercent: Money.of('10'),
    excludedFromRanking: false,
  });

  it('ranks the top five by P&L percent descending (BR-14)', () => {
    const result = select([
      mover('A', '5', '50'),
      mover('B', '30', '300'),
      mover('C', '-10', '-100'),
      mover('D', '20', '200'),
      mover('E', '12', '120'),
      mover('F', '-25', '-250'),
      mover('G', '8', '80'),
    ]);

    expect(result.gainers.map((m) => m.isin)).toEqual(['B', 'D', 'E', 'G', 'A']);
    expect(result.gainers[0].rank).toBe(1);
    expect(result.gainers[0].unrealisedPnlPercent.toApi()).toBe('30.00');
  });

  it('ranks the bottom five ascending (BR-15)', () => {
    const result = select([
      mover('A', '5', '50'),
      mover('B', '30', '300'),
      mover('C', '-10', '-100'),
      mover('D', '20', '200'),
      mover('E', '12', '120'),
      mover('F', '-25', '-250'),
      mover('G', '8', '80'),
    ]);
    expect(result.losers.map((m) => m.isin)).toEqual(['F', 'C', 'A', 'G', 'E']);
  });

  it('returns all candidates when there are fewer than five (BR-17)', () => {
    const result = select([mover('A', '5', '50'), mover('B', '3', '30')]);
    expect(result.gainers).toHaveLength(2);
    expect(result.losers).toHaveLength(2);
  });

  it('lets one ISIN appear in BOTH lists below ten holdings (BR-14/BR-15)', () => {
    // Correct behaviour on a small portfolio, not a bug. The mover_ranking
    // unique constraint is on (direction, rank), never on isin, to permit it.
    const result = select([mover('A', '5', '50'), mover('B', '3', '30'), mover('C', '1', '10')]);
    const both = result.gainers.map((m) => m.isin).filter((i) => result.losers.some((l) => l.isin === i));
    expect(both.length).toBeGreaterThan(0);
  });

  it('breaks a percent tie by amount, then ISIN — a total ordering', () => {
    // Without the tiebreaks these reorder between page loads on identical data.
    const result = select([
      mover('ZZZ', '10', '100'),
      mover('AAA', '10', '100'),
      mover('MMM', '10', '500'),
    ]);
    // Same percent: higher amount first, then ISIN ascending.
    expect(result.gainers.map((m) => m.isin)).toEqual(['MMM', 'AAA', 'ZZZ']);
  });

  it('is stable across repeated calls on identical input', () => {
    const input = [mover('ZZZ', '10', '100'), mover('AAA', '10', '100')];
    const first = select(input).gainers.map((m) => m.isin);
    const second = select([...input].reverse()).gainers.map((m) => m.isin);
    expect(first).toEqual(second);
  });

  it('excludes zero-cost and price-unavailable holdings, and counts them', () => {
    const excluded = { ...mover('X', '0', '0'), excludedFromRanking: true };
    const noPrice = {
      ...mover('Y', '0', '0'),
      priceAvailable: false,
      unrealisedPnlPercent: null,
      unrealisedPnlAmount: null,
      excludedFromRanking: true,
    };

    const result = select([mover('A', '5', '50'), excluded, noPrice]);
    expect(result.gainers.map((m) => m.isin)).toEqual(['A']);
    expect(result.excludedCount).toBe(2);
  });

  it('returns empty panels when nothing can be ranked', () => {
    const result = select([]);
    expect(result.gainers).toEqual([]);
    expect(result.losers).toEqual([]);
    expect(result.excludedCount).toBe(0);
  });
});

// ===========================================================================
// End-to-end through the whole chain
// ===========================================================================

describe('lots -> valuation -> aggregation, end to end', () => {
  it('reproduces the LLD 10.3 worked example', () => {
    const lots = buildLots(
      [buy('2024-11-19', '100', '2380.00', 1), buy('2025-03-04', '50', '2471.00', 2)],
      Money.of('150'),
    );

    const { valuation } = valueHolding({
      isin: 'INE002A01018',
      quantity: Money.of('150'),
      investedCost: lots.investedCost,
      price: Money.of('2895.75'),
    });

    expect(lots.investedCost.toApi()).toBe('361550.00');
    expect(valuation.averageCost.toApi()).toBe('2410.33');
    expect(valuation.currentValue?.toApi()).toBe('434362.50');
    expect(valuation.unrealisedPnlAmount?.toApi()).toBe('72812.50');
    expect(valuation.unrealisedPnlPercent?.toApi()).toBe('20.14');
  });

  it('keeps a corporate-action-excluded holding visible but unranked (LLD 24.7)', () => {
    const lots = buildLots([], Money.of('60')); // excluded from the historical load
    const portfolio = valuePortfolio([
      { isin: 'HDFC', quantity: Money.of('60'), investedCost: lots.investedCost, price: Money.of('1642.35') },
      { isin: 'TCS',  quantity: Money.of('10'), investedCost: Money.of('30000'), price: Money.of('3655.20') },
    ]);

    const excluded = portfolio.holdings[0];
    expect(excluded.investedCost.toApi()).toBe('0.00');
    expect(excluded.averageCost.toApi()).toBe('0.00');
    expect(excluded.unrealisedPnlPercent).toBeNull();
    expect(excluded.currentValue?.toApi()).toBe('98541.00'); // still priced
    expect(excluded.excludedFromRanking).toBe(true);

    // It contributes value but no cost, so total P&L is overstated by its full
    // current value. A known consequence of DR-11 / RSK-02, recorded as LR-04.
    expect(portfolio.totals.totalCurrentValue.toApi()).toBe('135093.00');
    expect(portfolio.totals.totalInvestedCost.toApi()).toBe('30000.00');

    expect(select(portfolio.holdings).gainers.map((m) => m.isin)).toEqual(['TCS']);
  });
});
