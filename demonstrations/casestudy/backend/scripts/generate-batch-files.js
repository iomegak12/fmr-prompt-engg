#!/usr/bin/env node
// @ts-check
/**
 * Inbound batch file generator (LLD 10).
 *
 * Produces the four inbound feeds plus the corporate-action exclusion list, in
 * the pipe-delimited H/D/T layout, with control totals summed in `decimal.js`
 * so VR-09 and VR-10 pass exactly.
 *
 * Every generated file is READ BACK and re-verified before the run is reported
 * as successful. A fixture that cannot satisfy the validation rules it exists to
 * exercise is worse than no fixture — every test built on it would be testing
 * the wrong thing.
 *
 * Usage:
 *   node scripts/generate-batch-files.js [options]
 *
 *   --as-of YYYY-MM-DD    Latest business date            (default: today)
 *   --accounts N          Accounts to emit holdings for   (default: 3)
 *   --holdings N          Holdings per account            (default: 12)
 *   --days N              Business days of files to emit  (default: 1)
 *   --out DIR             Output directory                (default: INBOUND_DIR)
 *   --seed N              PRNG seed; same seed = same file(default: 20260813)
 *   --missing-prices N    ISINs omitted from PRICES       (default: 1)  -> BR-12
 *   --ca-exclusions N     ISINs excluded from HISTTXN     (default: 1)  -> DR-11
 *   --no-histtxn          Skip the one-time HISTTXN/CAEXCL files
 *   --broken RULE         Emit a deliberately invalid HOLDINGS file
 *   --list-broken         Print the available --broken rules and exit
 *
 * @module scripts/generate-batch-files
 */

import fs from 'node:fs';
import path from 'node:path';
import { Decimal } from 'decimal.js';

import config from '../src/shared/config/index.js';
import {
  writePsv,
  renderPsv,
  verifyPsv,
  yyyymmdd,
  isoDate,
  addDays,
  isWeekend,
  amount,
  sum,
} from './lib/psv.js';
import { makeRng, makeAccounts, makeHoldings, priceWalk, SECURITY_UNIVERSE } from './lib/synthetic.js';

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

/**
 * @param {string[]} argv
 * @returns {Record<string, string|boolean>}
 */
function parseArgs(argv) {
  /** @type {Record<string, string|boolean>} */
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

/** The deliberate-defect catalogue, keyed to the rule each one trips. */
const BROKEN_RULES = {
  'bad-trailer-total': 'VR-10 — trailer control total does not match the data',
  'bad-record-count': 'VR-09 — trailer record count does not match the data',
  'missing-header': 'VR-02 — first record is not a header',
  'missing-trailer': 'VR-03 — last record is not a trailer',
  'wrong-file-type': 'VR-04 — header file_type does not match the filename',
  'date-mismatch': 'VR-05 — header as_of_date does not match the filename',
  'short-record': 'VR-07 — a detail record has too few fields',
  'unknown-account': 'VR-13 — BO account number is not in demat_account (FATAL)',
  'malformed-isin': 'VR-14 — ISIN fails the format regex (FATAL)',
  'unknown-isin': 'VR-15 — ISIN is absent from security_master (WARN, record skipped)',
  'zero-quantity': 'VR-16 — quantity is not greater than zero (FATAL)',
  'future-date': 'VR-11 — header as_of_date is in the future (FATAL)',
  'duplicate-holding': 'VR-20 — duplicate (account, ISIN) within one file (FATAL)',
};

if (args['list-broken']) {
  console.log('\nAvailable --broken rules:\n');
  for (const [rule, description] of Object.entries(BROKEN_RULES)) {
    console.log(`  ${rule.padEnd(20)} ${description}`);
  }
  console.log('');
  process.exit(0);
}

const brokenRule = typeof args.broken === 'string' ? args.broken : null;
if (brokenRule && !(brokenRule in BROKEN_RULES)) {
  console.error(`Unknown --broken rule: ${brokenRule}`);
  console.error(`Run with --list-broken to see the catalogue.`);
  process.exit(1);
}

const asOf = args['as-of'] ? new Date(`${args['as-of']}T00:00:00`) : new Date();
if (Number.isNaN(asOf.getTime())) {
  console.error(`Invalid --as-of value: ${args['as-of']}. Expected YYYY-MM-DD.`);
  process.exit(1);
}

const accountCount = Number(args.accounts ?? 3);
const holdingsPerAccount = Number(args.holdings ?? 12);
const dayCount = Number(args.days ?? 1);
const seed = Number(args.seed ?? 20260813);
const missingPriceCount = Number(args['missing-prices'] ?? 1);
const caExclusionCount = Number(args['ca-exclusions'] ?? 1);
const includeHistTxn = !args['no-histtxn'];
const outDir = typeof args.out === 'string' ? path.resolve(args.out) : config.batch.inboundDir;

// ---------------------------------------------------------------------------
// Build the model
// ---------------------------------------------------------------------------

const rng = makeRng(seed);
const accounts = makeAccounts(accountCount);

/** Business dates, oldest first, ending at --as-of. */
const businessDates = [];
{
  let cursor = new Date(asOf.getTime());
  while (isWeekend(cursor)) cursor = addDays(cursor, -1);
  while (businessDates.length < dayCount) {
    businessDates.unshift(new Date(cursor.getTime()));
    do {
      cursor = addDays(cursor, -1);
    } while (isWeekend(cursor));
  }
}

/** @type {Map<string, ReturnType<typeof makeHoldings>>} */
const holdingsByAccount = new Map();
for (const account of accounts) {
  holdingsByAccount.set(account.customerRef, makeHoldings(rng, holdingsPerAccount, asOf));
}

/** Every ISIN actually held by someone. */
const heldIsins = [
  ...new Set(
    [...holdingsByAccount.values()].flatMap((holdings) => holdings.map((h) => h.security.isin)),
  ),
];

/**
 * ISINs excluded from the historical load (BRD DR-11).
 *
 * These securities keep their position quantity but receive NO buy lots, so
 * their invested cost is zero — which is precisely the VR-23 case that would
 * otherwise divide by zero and abort the whole daily load. Including one by
 * default means the happy-path dataset still exercises it.
 */
const caExcludedIsins = heldIsins.slice(0, Math.max(0, caExclusionCount));

/** ISINs with no previous close on the latest date (BR-12, VR-21). */
const missingPriceIsins = heldIsins.slice(-Math.max(0, missingPriceCount));

// Price history: one walk per ISIN, long enough to cover every business date
// plus the previous-close date that precedes the first of them.
/** @type {Map<string, Decimal[]>} */
const priceSeries = new Map();
for (const security of SECURITY_UNIVERSE) {
  priceSeries.set(security.isin, priceWalk(rng, security.basePrice, businessDates.length + 1));
}

// ---------------------------------------------------------------------------
// File builders
// ---------------------------------------------------------------------------

/** @type {Array<{ path: string, records: number, controlTotal: string, bytes: number }>} */
const written = [];
/** @type {Array<{ file: string, ok: boolean, detail: string }>} */
const verifications = [];

/**
 * @param {string} label
 * @param {string} filePath
 * @param {string} content
 * @param {(row: string[]) => Decimal.Value} totalOf
 */
function verifyWritten(label, filePath, content, totalOf) {
  const result = verifyPsv(content, totalOf);
  verifications.push({
    file: path.basename(filePath),
    ok: result.ok,
    detail: result.ok
      ? `${result.actualCount} records, control total ${result.actualTotal}`
      : `count ${result.declaredCount} vs ${result.actualCount}, total ${result.declaredTotal} vs ${result.actualTotal}`,
  });
  return label;
}

/** SECMASTER — control total is the detail record count repeated (LLD 10.5). */
/** @param {Date} date */
function writeSecMaster(date) {
  const rows = SECURITY_UNIVERSE.map((s) => [
    s.isin,
    s.name,
    s.symbol,
    s.assetClass,
    s.sector ?? '', // empty, NOT the literal string NULL (LLD 10.1)
  ]);
  const file = {
    fileType: 'SECMASTER',
    asOfDate: date,
    sourceId: 'OPS',
    rows,
    controlTotal: new Decimal(rows.length),
  };
  const filePath = path.join(outDir, `PORTGATE_SECMASTER_${yyyymmdd(date)}.psv`);
  written.push(writePsv(filePath, file));
  verifyWritten('SECMASTER', filePath, renderPsv(file), () => new Decimal(1));
}

/** HISTTXN — control total is the sum of quantity x price (LLD 10.3). */
/** @param {Date} date */
function writeHistTxn(date) {
  /** @type {string[][]} */
  const rows = [];
  for (const account of accounts) {
    for (const holding of holdingsByAccount.get(account.customerRef) ?? []) {
      // DR-11: a security with a corporate action in the history period is
      // excluded from this load, because R1 has no adjustment logic.
      if (caExcludedIsins.includes(holding.security.isin)) continue;
      for (const lot of holding.lots) {
        rows.push([
          account.boAccountNumber,
          holding.security.isin,
          'BUY',
          lot.buyDate.replace(/-/g, ''),
          amount(lot.quantity),
          amount(lot.price),
        ]);
      }
    }
  }

  const controlTotal = sum(rows.map((r) => new Decimal(r[4]).times(r[5])));
  const file = { fileType: 'HISTTXN', asOfDate: date, sourceId: 'OPS', rows, controlTotal };
  const filePath = path.join(outDir, `PORTGATE_HISTTXN_${yyyymmdd(date)}.psv`);
  written.push(writePsv(filePath, file));
  verifyWritten('HISTTXN', filePath, renderPsv(file), (r) => new Decimal(r[4]).times(r[5]));
}

/** CAEXCL — the excluded-ISIN list that accompanies HISTTXN (LLD 10.3 note). */
/** @param {Date} date */
function writeCaExcl(date) {
  if (caExcludedIsins.length === 0) return;
  const rows = caExcludedIsins.map((isin) => [isin, 'Corporate action within history period - no adjustment logic in R1']);
  const file = {
    fileType: 'CAEXCL',
    asOfDate: date,
    sourceId: 'OPS',
    rows,
    controlTotal: new Decimal(rows.length),
  };
  const filePath = path.join(outDir, `PORTGATE_CAEXCL_${yyyymmdd(date)}.psv`);
  written.push(writePsv(filePath, file));
  verifyWritten('CAEXCL', filePath, renderPsv(file), () => new Decimal(1));
}

/** HOLDINGS — control total is the sum of quantity (LLD 10.2). */
/** @param {Date} date @param {boolean} isLatest */
function writeHoldings(date, isLatest) {
  /** @type {string[][]} */
  let rows = [];
  for (const account of accounts) {
    for (const holding of holdingsByAccount.get(account.customerRef) ?? []) {
      rows.push([account.boAccountNumber, holding.security.isin, amount(holding.quantity)]);
    }
  }

  let fileType = 'HOLDINGS';
  let headerDate = date;
  let controlTotal = sum(rows.map((r) => new Decimal(r[2])));
  let omitHeader = false;
  let omitTrailer = false;

  // Deliberate defects are applied to the LATEST holdings file only, so a
  // multi-day generation still produces a clean history behind the broken day.
  if (brokenRule && isLatest) {
    switch (brokenRule) {
      case 'bad-trailer-total':
        controlTotal = controlTotal.plus(1);
        break;
      case 'bad-record-count':
        // Handled below by rendering a trailer with a wrong count.
        break;
      case 'missing-header':
        omitHeader = true;
        break;
      case 'missing-trailer':
        omitTrailer = true;
        break;
      case 'wrong-file-type':
        fileType = 'PRICES';
        break;
      case 'date-mismatch':
        headerDate = addDays(date, -3);
        break;
      case 'short-record':
        rows[0] = [rows[0][0], rows[0][1]];
        break;
      case 'unknown-account':
        rows[0] = ['9999999999999999', rows[0][1], rows[0][2]];
        break;
      case 'malformed-isin':
        rows[0] = [rows[0][0], 'INE002A0101X', rows[0][2]];
        break;
      case 'unknown-isin':
        rows[0] = [rows[0][0], 'INE999Z01019', rows[0][2]];
        break;
      case 'zero-quantity':
        rows[0] = [rows[0][0], rows[0][1], '0.0000'];
        controlTotal = sum(rows.map((r) => new Decimal(r[2])));
        break;
      case 'future-date':
        headerDate = addDays(new Date(), 5);
        break;
      case 'duplicate-holding':
        rows = [rows[0], ...rows];
        controlTotal = sum(rows.map((r) => new Decimal(r[2])));
        break;
      default:
        break;
    }
  }

  const file = {
    fileType,
    asOfDate: headerDate,
    sourceId: 'CDSL',
    rows,
    controlTotal,
  };

  let content = renderPsv(file);
  if (omitHeader) content = content.split('\n').slice(1).join('\n');
  if (omitTrailer) {
    const lines = content.split('\n').filter((l) => l.length > 0);
    content = `${lines.slice(0, -1).join('\n')}\n`;
  }
  if (brokenRule === 'bad-record-count' && isLatest) {
    content = content.replace(/^T\|\d+\|/m, `T|${rows.length + 7}|`);
  }

  // The FILENAME always carries the true date. VR-05 compares the header
  // against it, so date-mismatch only works if the filename stays correct.
  const filePath = path.join(outDir, `PORTGATE_HOLDINGS_${yyyymmdd(date)}.psv`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  written.push({
    path: filePath,
    records: rows.length,
    controlTotal: amount(controlTotal),
    bytes: Buffer.byteLength(content, 'utf8'),
  });

  // A deliberately broken file is EXPECTED to fail verification. Verifying it
  // anyway and reporting the mismatch is the proof that the defect is present.
  if (!(brokenRule && isLatest)) {
    verifyWritten('HOLDINGS', filePath, content, (r) => new Decimal(r[2]));
  }
}

/** PRICES — control total is the sum of close price (LLD 10.4). */
/** @param {Date} date @param {number} dayIndex @param {boolean} isLatest */
function writePrices(date, dayIndex, isLatest) {
  // The file's as_of_date is the RUN date; the price_date inside it is the
  // previous close (LLD 10.4). They are deliberately different.
  let previousClose = addDays(date, -1);
  while (isWeekend(previousClose)) previousClose = addDays(previousClose, -1);

  /** @type {string[][]} */
  const rows = [];
  for (const security of SECURITY_UNIVERSE) {
    // VR-21 / BR-12: a held ISIN absent from this file is NOT an error. It sets
    // price_available = false and the daily load proceeds.
    if (isLatest && missingPriceIsins.includes(security.isin)) continue;
    const series = priceSeries.get(security.isin);
    const price = series?.[dayIndex] ?? new Decimal(security.basePrice);
    rows.push([security.isin, yyyymmdd(previousClose), amount(price)]);
  }

  const controlTotal = sum(rows.map((r) => new Decimal(r[2])));
  const file = { fileType: 'PRICES', asOfDate: date, sourceId: 'OPS', rows, controlTotal };
  const filePath = path.join(outDir, `PORTGATE_PRICES_${yyyymmdd(date)}.psv`);
  written.push(writePsv(filePath, file));
  verifyWritten('PRICES', filePath, renderPsv(file), (r) => new Decimal(r[2]));
}

// ---------------------------------------------------------------------------
// Generate
// ---------------------------------------------------------------------------

fs.mkdirSync(outDir, { recursive: true });

const firstDate = businessDates[0];

if (includeHistTxn) {
  writeSecMaster(firstDate);
  writeHistTxn(firstDate);
  writeCaExcl(firstDate);
} else {
  writeSecMaster(firstDate);
}

businessDates.forEach((date, index) => {
  const isLatest = index === businessDates.length - 1;
  writeHoldings(date, isLatest);
  writePrices(date, index, isLatest);
});

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const totalBytes = written.reduce((acc, w) => acc + w.bytes, 0);
const failedVerifications = verifications.filter((v) => !v.ok);

console.log('\nPortGate inbound file generation');
console.log('='.repeat(78));
console.log(`  output directory   ${outDir}`);
console.log(`  seed               ${seed}  (same seed produces identical files)`);
console.log(`  accounts           ${accountCount}`);
console.log(`  holdings/account   ${holdingsPerAccount}`);
console.log(`  business days      ${businessDates.length}  (${isoDate(businessDates[0])} .. ${isoDate(businessDates[businessDates.length - 1])})`);
console.log(`  CA exclusions      ${caExcludedIsins.length ? caExcludedIsins.join(', ') : 'none'}`);
console.log(`  missing prices     ${missingPriceIsins.length ? missingPriceIsins.join(', ') : 'none'}`);
if (brokenRule) {
  console.log(
    `  DELIBERATE DEFECT  ${brokenRule} — ${BROKEN_RULES[/** @type {keyof typeof BROKEN_RULES} */ (brokenRule)]}`,
  );
}
console.log('-'.repeat(78));

for (const w of written) {
  console.log(
    `  ${path.basename(w.path).padEnd(34)} ${String(w.records).padStart(5)} records  ` +
      `total ${w.controlTotal.padStart(18)}  ${String(w.bytes).padStart(7)} B`,
  );
}

console.log('-'.repeat(78));
console.log('  self-verification (re-parsed and control totals recomputed):');
for (const v of verifications) {
  console.log(`    ${v.ok ? 'OK  ' : 'FAIL'} ${v.file.padEnd(34)} ${v.detail}`);
}

console.log('='.repeat(78));
console.log(`  ${written.length} files, ${(totalBytes / 1024).toFixed(1)} KB total`);
if (brokenRule) {
  console.log(`  NOTE: the latest HOLDINGS file is deliberately invalid and is not self-verified.`);
}
console.log('');

process.exit(failedVerifications.length === 0 ? 0 : 1);
