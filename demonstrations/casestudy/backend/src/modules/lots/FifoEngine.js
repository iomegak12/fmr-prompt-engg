// @ts-check
/**
 * FIFO lot construction (LLD 24.2, BRD BR-01, BR-05).
 *
 * PURE. Takes data, returns data, touches neither the database nor the clock.
 * That is what makes the BR-01..BR-17 golden data set in LLD 35 able to test it
 * directly, which is what closes RSK-12.
 *
 * @module modules/lots/FifoEngine
 */

import { sum } from '../../shared/money/index.js';

/**
 * Type-only import. `Money` is referenced throughout the JSDoc below but is not
 * constructed here — the engine only ever combines values its caller supplies.
 *
 * @typedef {import('../../shared/money/Money.js').Money} Money
 */

/**
 * @typedef {object} BuyTransaction
 * @property {string} isin
 * @property {'BUY'} transactionType
 * @property {string} transactionDate ISO `YYYY-MM-DD`
 * @property {Money} quantity
 * @property {Money} price
 * @property {number} sourceLineNumber
 */

/**
 * @typedef {object} Lot
 * @property {number} lotSequence 1-based, oldest first — the FIFO order
 * @property {string} buyDate
 * @property {Money} quantity
 * @property {Money} buyPrice
 * @property {Money} investedCost
 */

/**
 * @typedef {object} LotBuildResult
 * @property {Lot[]} lots
 * @property {Money} shortfall unmatched held quantity; zero in the normal case
 * @property {Money} investedCost sum over the built lots (BR-02)
 * @property {{ category: string, message: string }[]} warnings for data_quality_log
 */

/**
 * Total ordering for buys: transaction date, then source line number.
 *
 * The tiebreak is NOT cosmetic. Two buys on the same date with no secondary key
 * order non-deterministically, producing different lot sequences on different
 * runs of identical data — and the lot sequence is displayed in the security
 * detail modal (BRD FR-16). A customer refreshing the page would see the rows
 * rearrange.
 *
 * @param {BuyTransaction} a
 * @param {BuyTransaction} b
 * @returns {number}
 */
function byDateThenLine(a, b) {
  if (a.transactionDate !== b.transactionDate) {
    return a.transactionDate < b.transactionDate ? -1 : 1;
  }
  return a.sourceLineNumber - b.sourceLineNumber;
}

/**
 * Build open FIFO lots for one security in one account.
 *
 * The held quantity from the depository file is AUTHORITATIVE (BRD DR-01,
 * DR-14). Lots are consumed oldest-first until that quantity is covered; a buy
 * that would overshoot is split, and buys beyond the held quantity are ignored
 * — they represent shares no longer held.
 *
 * @param {BuyTransaction[]} transactions all transactions for this (account, ISIN)
 * @param {Money} heldQuantity from `daily_position`
 * @returns {LotBuildResult}
 */
export function buildLots(transactions, heldQuantity) {
  /** @type {{ category: string, message: string }[]} */
  const warnings = [];

  // R1 has no sell feed (BRD DR-13) and the CHECK constraint on
  // historical_transaction permits only BUY — but the filter stays, because the
  // first R2 migration widens that constraint and this function must not
  // silently treat a SELL as a purchase on the day it arrives.
  const buys = transactions.filter((t) => t.transactionType === 'BUY').sort(byDateThenLine);

  /** @type {Lot[]} */
  const lots = [];
  let remaining = heldQuantity;
  let sequence = 1;

  for (const buy of buys) {
    if (remaining.isZero()) break;

    // Split the lot when the buy exceeds what is still held.
    const take = buy.quantity.comparedTo(remaining) <= 0 ? buy.quantity : remaining;

    lots.push({
      lotSequence: sequence,
      buyDate: buy.transactionDate,
      quantity: take,
      buyPrice: buy.price,
      investedCost: take.times(buy.price), // BR-02
    });

    sequence += 1;
    remaining = remaining.minus(take);
  }

  // This branch is real, not defensive padding. The SOD file is authoritative
  // for quantity (DR-14) while the historical file is a ONE-TIME load (DR-13),
  // so a holding can legitimately exceed its documented history. Logged rather
  // than silently truncated, because it means invested cost is understated and
  // the customer's P&L is therefore OVERSTATED. Not named in the BRD.
  if (remaining.isPositive()) {
    warnings.push({
      category: 'HOLDING_EXCEEDS_HISTORY',
      message:
        `Held quantity exceeds documented buy history by ${remaining.toStorage()} units. ` +
        `Invested cost covers only the documented portion and is understated; ` +
        `unrealised P&L is correspondingly overstated.`,
    });
  }

  return {
    lots,
    shortfall: remaining,
    investedCost: sum(lots.map((l) => l.investedCost)),
    warnings,
  };
}

/**
 * Average cost (BR-03).
 *
 * The caller must have established a non-zero quantity. `daily_position` carries
 * `CHECK (quantity > 0)` and VR-16 rejects a zero-quantity record, so a zero
 * here means a defect upstream — and failing loudly beats returning a figure
 * that looks like a price.
 *
 * @param {Money} investedCost
 * @param {Money} quantity
 * @returns {Money}
 */
export function deriveAverageCost(investedCost, quantity) {
  if (quantity.isZero()) {
    throw new RangeError(
      'deriveAverageCost(): quantity is zero. daily_position enforces quantity > 0 (LLD 6.7) ' +
        'and VR-16 rejects zero-quantity records, so this indicates an upstream defect.',
    );
  }
  return investedCost.dividedBy(quantity);
}

export default { buildLots, deriveAverageCost };
