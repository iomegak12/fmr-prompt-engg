// @ts-check
/**
 * Synthetic portfolio model.
 *
 * All randomness runs through a SEEDED generator. Two runs with the same
 * `--seed` produce byte-identical files, which is what makes a fixture usable
 * in a test: a regression must be a code change, never yesterday's dice.
 *
 * All data is synthetic (BRD DR-05, AS-05). The security names are real Indian
 * listed instruments because a plausible security master is what makes the UAT
 * dashboard legible to the business owner; the prices, quantities and
 * transactions are invented.
 *
 * @module scripts/lib/synthetic
 */

import { Decimal } from 'decimal.js';

/**
 * Deterministic PRNG (mulberry32). Small, fast, and — unlike `Math.random` —
 * reproducible from a seed.
 *
 * @param {number} seed
 * @returns {() => number} uniform in [0, 1)
 */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Integer in [min, max].
 *
 * @param {() => number} rng
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Pick one element.
 *
 * @template T
 * @param {() => number} rng
 * @param {T[]} items
 * @returns {T}
 */
export function pick(rng, items) {
  return items[Math.floor(rng() * items.length)];
}

/**
 * The reference universe. The first fourteen match migration 0005 exactly, so a
 * generated SECMASTER file upserts over the seed rather than conflicting with
 * it. `basePrice` seeds the random walk; it is not a real quotation.
 *
 * A NULL sector on the two ETFs is deliberate — BRD FR-27 requires them to be
 * grouped under "Unclassified", and a dataset without that case cannot prove
 * the requirement is met.
 */
export const SECURITY_UNIVERSE = [
  { isin: 'INE002A01018', name: 'Reliance Industries Ltd',        symbol: 'RELIANCE',   assetClass: 'EQUITY', sector: 'Energy',                 basePrice: 2895.75 },
  { isin: 'INE467B01029', name: 'Tata Consultancy Services Ltd',  symbol: 'TCS',        assetClass: 'EQUITY', sector: 'Information Technology', basePrice: 3655.20 },
  { isin: 'INE009A01021', name: 'Infosys Ltd',                    symbol: 'INFY',       assetClass: 'EQUITY', sector: 'Information Technology', basePrice: 1544.60 },
  { isin: 'INE040A01034', name: 'HDFC Bank Ltd',                  symbol: 'HDFCBANK',   assetClass: 'EQUITY', sector: 'Financial Services',     basePrice: 1642.35 },
  { isin: 'INE090A01021', name: 'ICICI Bank Ltd',                 symbol: 'ICICIBANK',  assetClass: 'EQUITY', sector: 'Financial Services',     basePrice: 1189.90 },
  { isin: 'INE237A01028', name: 'Kotak Mahindra Bank Ltd',        symbol: 'KOTAKBANK',  assetClass: 'EQUITY', sector: 'Financial Services',     basePrice: 1755.05 },
  { isin: 'INE030A01027', name: 'Hindustan Unilever Ltd',         symbol: 'HINDUNILVR', assetClass: 'EQUITY', sector: 'Consumer Goods',         basePrice: 2470.15 },
  { isin: 'INE154A01025', name: 'ITC Ltd',                        symbol: 'ITC',        assetClass: 'EQUITY', sector: 'Consumer Goods',         basePrice: 442.80 },
  { isin: 'INE021A01026', name: 'Asian Paints Ltd',               symbol: 'ASIANPAINT', assetClass: 'EQUITY', sector: 'Consumer Goods',         basePrice: 2905.40 },
  { isin: 'INE585B01010', name: 'Maruti Suzuki India Ltd',        symbol: 'MARUTI',     assetClass: 'EQUITY', sector: 'Automobile',             basePrice: 12480.00 },
  { isin: 'INE733E01010', name: 'NTPC Ltd',                       symbol: 'NTPC',       assetClass: 'EQUITY', sector: 'Energy',                 basePrice: 358.65 },
  { isin: 'INE397D01024', name: 'Bharti Airtel Ltd',              symbol: 'BHARTIARTL', assetClass: 'EQUITY', sector: 'Telecommunication',      basePrice: 1598.25 },
  { isin: 'INF204KB14I2', name: 'Nippon India ETF Nifty 50 BeES', symbol: 'NIFTYBEES',  assetClass: 'ETF',    sector: null,                     basePrice: 271.40 },
  { isin: 'INF204KB17I5', name: 'Nippon India ETF Gold BeES',     symbol: 'GOLDBEES',   assetClass: 'ETF',    sector: null,                     basePrice: 64.85 },
  // Beyond the seeded fourteen. Present so `--holdings-per-account` can exceed
  // 14 without repeating an ISIN, which uq_position_natural would reject.
  { isin: 'INE018A01030', name: 'Larsen & Toubro Ltd',            symbol: 'LT',         assetClass: 'EQUITY', sector: 'Capital Goods',          basePrice: 3620.55 },
  { isin: 'INE062A01020', name: 'State Bank of India',            symbol: 'SBIN',       assetClass: 'EQUITY', sector: 'Financial Services',     basePrice: 812.30 },
  { isin: 'INE075A01022', name: 'Wipro Ltd',                      symbol: 'WIPRO',      assetClass: 'EQUITY', sector: 'Information Technology', basePrice: 292.15 },
  { isin: 'INE860A01027', name: 'HCL Technologies Ltd',           symbol: 'HCLTECH',    assetClass: 'EQUITY', sector: 'Information Technology', basePrice: 1834.70 },
  { isin: 'INE044A01036', name: 'Sun Pharmaceutical Ind Ltd',     symbol: 'SUNPHARMA',  assetClass: 'EQUITY', sector: 'Healthcare',             basePrice: 1782.90 },
  { isin: 'INE089A01023', name: 'Dr Reddys Laboratories Ltd',     symbol: 'DRREDDY',    assetClass: 'EQUITY', sector: 'Healthcare',             basePrice: 1268.45 },
  { isin: 'INE192A01025', name: 'Tata Consumer Products Ltd',     symbol: 'TATACONSUM', assetClass: 'EQUITY', sector: 'Consumer Goods',         basePrice: 1094.20 },
  { isin: 'INE296A01024', name: 'Bajaj Finance Ltd',              symbol: 'BAJFINANCE', assetClass: 'EQUITY', sector: 'Financial Services',     basePrice: 6890.75 },
  { isin: 'INE213A01029', name: 'Oil & Natural Gas Corp Ltd',     symbol: 'ONGC',       assetClass: 'EQUITY', sector: 'Energy',                 basePrice: 246.55 },
  { isin: 'INE752E01010', name: 'Power Grid Corp of India Ltd',   symbol: 'POWERGRID',  assetClass: 'EQUITY', sector: 'Energy',                 basePrice: 318.90 },
  { isin: 'INF109K012R6', name: 'ICICI Prudential Nifty ETF',     symbol: 'ICICINIFTY', assetClass: 'ETF',    sector: null,                     basePrice: 268.30 },
  { isin: 'INF247L01536', name: 'Mirae Asset Nifty 50 ETF',       symbol: 'MAN50ETF',   assetClass: 'ETF',    sector: null,                     basePrice: 265.75 },
];

/** Depositories, alternating so both CHECK values are exercised. */
const DEPOSITORIES = /** @type {const} */ (['CDSL', 'NSDL']);

/**
 * The three pilot identities from migration 0005, extended deterministically.
 * Index 0-2 MUST match the seed so a generated dataset lines up with the
 * migration rather than duplicating it.
 */
const PILOT_NAMES = [
  'Rohan Mehta',
  'Ananya Iyer',
  'Vikram Shah',
  'Meera Nair',
  'Arjun Rao',
  'Priya Deshpande',
  'Kabir Chawla',
  'Sneha Kulkarni',
  'Aditya Verma',
  'Divya Menon',
];

/**
 * @typedef {object} Account
 * @property {number} index
 * @property {string} customerRef
 * @property {string} fullName
 * @property {string} username
 * @property {string} boAccountNumber
 * @property {'CDSL'|'NSDL'} depository
 * @property {string} openedDate ISO
 */

/**
 * Build the account list. Deterministic — account n is always the same account.
 *
 * @param {number} count
 * @returns {Account[]}
 */
export function makeAccounts(count) {
  /** @type {Account[]} */
  const accounts = [];
  for (let i = 0; i < count; i += 1) {
    const fullName = PILOT_NAMES[i] ?? `Pilot Customer ${String(i + 1).padStart(2, '0')}`;
    const username = fullName.toLowerCase().replace(/\s+/g, '.');
    // The first three MUST match migration 0005 exactly. They do not simply
    // alternate: 0005 seeds CDSL, CDSL, NSDL. Alternating here would make the
    // generator's ON CONFLICT DO UPDATE silently rewrite the seeded depository,
    // and the two sources of pilot data would quietly disagree.
    const depository = i < 3 ? /** @type {'CDSL'|'NSDL'} */ (['CDSL', 'CDSL', 'NSDL'][i]) : DEPOSITORIES[i % 2];
    accounts.push({
      index: i,
      customerRef: `CUST-PILOT-${String(i + 1).padStart(4, '0')}`,
      fullName,
      username,
      // The first three reproduce migration 0005's numbers exactly.
      boAccountNumber:
        i === 0 ? '1208160012345678'
        : i === 1 ? '1208160087654321'
        : i === 2 ? 'IN30012345678901'
        : depository === 'CDSL'
          ? `12081600${String(10000000 + i).slice(-8)}`
          : `IN3001${String(2345678901 + i).slice(-10)}`,
      depository,
      openedDate: `20${18 + (i % 6)}-0${1 + (i % 9)}-1${i % 10}`,
    });
  }
  return accounts;
}

/**
 * @typedef {object} Lot
 * @property {string} buyDate ISO
 * @property {Decimal} quantity
 * @property {Decimal} price
 */

/**
 * @typedef {object} Holding
 * @property {typeof SECURITY_UNIVERSE[number]} security
 * @property {Decimal} quantity total held, equal to the sum of its lots
 * @property {Lot[]} lots oldest first
 */

/**
 * Build one account's holdings and their buy lots.
 *
 * Lot quantities sum EXACTLY to the position quantity. That is not a
 * simplification — BRD DR-01/DR-14 make the depository quantity authoritative,
 * and the FIFO engine reconciles lots to it. A dataset where they disagree
 * would exercise a reconciliation path R1 does not have.
 *
 * @param {() => number} rng
 * @param {number} holdingsCount
 * @param {Date} asOfDate
 * @returns {Holding[]}
 */
export function makeHoldings(rng, holdingsCount, asOfDate) {
  const universe = [...SECURITY_UNIVERSE];
  // Fisher-Yates against the seeded rng, so the selection is reproducible.
  for (let i = universe.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [universe[i], universe[j]] = [universe[j], universe[i]];
  }

  const chosen = universe.slice(0, Math.min(holdingsCount, universe.length));

  return chosen.map((security) => {
    const lotCount = randInt(rng, 1, 4);
    /** @type {Lot[]} */
    const lots = [];

    for (let l = 0; l < lotCount; l += 1) {
      // Buys spread over the preceding two years, oldest first after sorting.
      const daysAgo = randInt(rng, 30, 730);
      const buyDate = new Date(asOfDate.getTime());
      buyDate.setDate(buyDate.getDate() - daysAgo);

      // LLD LA-04: Indian equity and ETF demat quantities are whole numbers in
      // R1. The schema permits fractional units so R2 needs no migration, but
      // the generator emits whole numbers because that is what a depository
      // extract actually carries.
      const quantity = new Decimal(randInt(rng, 5, 120));

      // Historic cost drifts around the base price by up to +/-35%.
      const drift = new Decimal(rng() * 0.7 - 0.35).plus(1);
      const price = new Decimal(security.basePrice).times(drift).toDecimalPlaces(4);

      lots.push({
        buyDate: `${buyDate.getFullYear()}-${String(buyDate.getMonth() + 1).padStart(2, '0')}-${String(buyDate.getDate()).padStart(2, '0')}`,
        quantity,
        price,
      });
    }

    lots.sort((a, b) => a.buyDate.localeCompare(b.buyDate));

    const quantity = lots.reduce((acc, lot) => acc.plus(lot.quantity), new Decimal(0));
    return { security, quantity, lots };
  });
}

/**
 * A bounded random walk of previous-close prices, oldest first.
 *
 * Bounded to +/-45% of base: an unbounded walk over 60 days occasionally
 * produces a price near zero, and a near-zero close makes the movers panel
 * show a -99% loser that looks like a defect during a UAT demo.
 *
 * @param {() => number} rng
 * @param {number} basePrice
 * @param {number} days
 * @returns {Decimal[]}
 */
export function priceWalk(rng, basePrice, days) {
  const base = new Decimal(basePrice);
  const floor = base.times(0.55);
  const ceiling = base.times(1.45);

  /** @type {Decimal[]} */
  const series = [];
  let current = base.times(new Decimal(rng() * 0.2 - 0.1).plus(1));

  for (let d = 0; d < days; d += 1) {
    // Daily move of up to +/-2.5%, which is a plausible Indian large-cap range.
    const move = new Decimal(rng() * 0.05 - 0.025).plus(1);
    current = current.times(move);
    if (current.lessThan(floor)) current = floor;
    if (current.greaterThan(ceiling)) current = ceiling;
    series.push(current.toDecimalPlaces(4));
  }

  return series;
}
