#!/usr/bin/env node
// @ts-check
/**
 * Sample data generator.
 *
 * Produces everything a developer or a UAT box needs to see a populated
 * dashboard:
 *
 *   seed-accounts.sql   customers, logins, demat accounts, security master
 *   snapshots.sql       UAT-only trend backfill (see the note below)
 *   inbound/*.psv       the five batch files, via generate-batch-files.js
 *
 * All SQL is idempotent (`ON CONFLICT ... DO UPDATE`), so re-running it against
 * a populated database updates rather than fails. That matters because this is
 * the script an engineer runs repeatedly while debugging.
 *
 * THE SNAPSHOT BACKFILL LIVES HERE, NOT IN MIGRATION 0005.
 * LLD 9.5 places it in the migration, switched by environment. A SQL migration
 * cannot read the environment, and branching on a session GUC would make the
 * schema state depend on how `migrate` was invoked — the same non-determinism
 * HLD 13.4 rejects for auto-migration. So it is generated here and applied
 * explicitly for UAT.
 *
 * `--profile dev` writes NO snapshots. That is deliberate: BRD FR-26's empty
 * trend state must be genuinely exercised during development rather than
 * assumed to work.
 *
 * Usage:
 *   node scripts/generate-sample-data.js [options]
 *
 *   --accounts N             Accounts to create        (default: 3)
 *   --holdings-per-account N Holdings each             (default: 12)
 *   --days N                 Snapshot backfill days    (default: 60, uat only)
 *   --profile dev|uat        Backfill switch           (default: dev)
 *   --out DIR                SQL output directory      (default: ../data/generated)
 *   --inbound DIR            Batch file directory      (default: INBOUND_DIR)
 *   --seed N                 PRNG seed                 (default: 20260813)
 *   --password PASS          Pilot password            (default: Portgate@123)
 *   --apply                  Execute the SQL against DATABASE_URL
 *   --skip-files             Do not generate the batch files
 *
 * @module scripts/generate-sample-data
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Decimal } from 'decimal.js';
import argon2 from 'argon2';

import config, { APP_ROOT } from '../src/shared/config/index.js';
import { getPool, closePool } from '../src/shared/db/index.js';
import { isoDate, addDays, isWeekend, amount } from './lib/psv.js';
import { makeRng, makeAccounts, makeHoldings, priceWalk, SECURITY_UNIVERSE } from './lib/synthetic.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param {string[]} argv
 * @returns {Record<string, string|boolean>}
 */
function parseArgs(argv) {
  /** @type {Record<string, string|boolean>} */
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

const accountCount = Number(args.accounts ?? 3);
const holdingsPerAccount = Number(args['holdings-per-account'] ?? 12);
const backfillDays = Number(args.days ?? 60);
const profile = args.profile === 'uat' ? 'uat' : 'dev';
const seed = Number(args.seed ?? 20260813);
const password = typeof args.password === 'string' ? args.password : 'Portgate@123';
const outDir = typeof args.out === 'string' ? path.resolve(args.out) : path.resolve(APP_ROOT, '..', 'data', 'generated');
const inboundDir = typeof args.inbound === 'string' ? path.resolve(args.inbound) : config.batch.inboundDir;
const apply = Boolean(args.apply);
const skipFiles = Boolean(args['skip-files']);

/**
 * Escape a value for a single-quoted SQL literal.
 *
 * These files are developer artefacts built from a fixed synthetic universe, so
 * the input is not attacker-controlled — but doubling quotes costs nothing and
 * means a security name containing an apostrophe does not silently produce a
 * broken file.
 *
 * @param {string|null} value
 * @returns {string}
 */
function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

const rng = makeRng(seed);
const accounts = makeAccounts(accountCount);
const asOf = new Date();

/** @type {Map<string, ReturnType<typeof makeHoldings>>} */
const holdingsByAccount = new Map();
for (const account of accounts) {
  holdingsByAccount.set(account.customerRef, makeHoldings(rng, holdingsPerAccount, asOf));
}

// ---------------------------------------------------------------------------
// seed-accounts.sql
// ---------------------------------------------------------------------------

console.log(`Hashing ${accounts.length} passwords with Argon2id...`);
/** @type {Map<string, string>} */
const hashes = new Map();
for (const account of accounts) {
  // Each user gets its OWN salt. Reusing one hash across users would be faster
  // and would also mean one cracked password is every password.
  hashes.set(account.customerRef, await argon2.hash(password, { type: argon2.argon2id }));
}

const seedSql = `-- ===========================================================================
-- PortGate — generated pilot data
--
-- Generated by scripts/generate-sample-data.js
--   accounts=${accountCount} holdings/account=${holdingsPerAccount} seed=${seed} profile=${profile}
--
-- Synthetic data only (BRD DR-05, AS-05).
-- Password for every account below: ${password}
--
-- Idempotent: safe to re-run. ON CONFLICT updates rather than fails.
-- ===========================================================================

BEGIN;

-- --- Customers -------------------------------------------------------------
INSERT INTO customer (customer_ref, full_name) VALUES
${accounts.map((a) => `    (${sqlLiteral(a.customerRef)}, ${sqlLiteral(a.fullName)})`).join(',\n')}
ON CONFLICT (customer_ref) DO UPDATE SET full_name = EXCLUDED.full_name, updated_at = now();

-- --- Logins — one per customer (uq_app_user_customer) -----------------------
INSERT INTO app_user (customer_id, username, password_hash)
SELECT c.id, v.username, v.password_hash
FROM (VALUES
${accounts.map((a) => `    (${sqlLiteral(a.customerRef)}, ${sqlLiteral(a.username)}, ${sqlLiteral(hashes.get(a.customerRef) ?? '')})`).join(',\n')}
) AS v(customer_ref, username, password_hash)
JOIN customer c ON c.customer_ref = v.customer_ref
ON CONFLICT (customer_id) DO UPDATE
    SET username = EXCLUDED.username, password_hash = EXCLUDED.password_hash;

-- --- Demat accounts — 1:1 with customer in R1 (LLD LA-05) ------------------
INSERT INTO demat_account (customer_id, bo_account_number, depository, opened_date)
SELECT c.id, v.bo_account_number, v.depository, v.opened_date::DATE
FROM (VALUES
${accounts.map((a) => `    (${sqlLiteral(a.customerRef)}, ${sqlLiteral(a.boAccountNumber)}, ${sqlLiteral(a.depository)}, ${sqlLiteral(a.openedDate)})`).join(',\n')}
) AS v(customer_ref, bo_account_number, depository, opened_date)
JOIN customer c ON c.customer_ref = v.customer_ref
ON CONFLICT (customer_id) DO UPDATE
    SET bo_account_number = EXCLUDED.bo_account_number, depository = EXCLUDED.depository;

-- --- Security master --------------------------------------------------------
-- Normally maintained by the Operations file feed (LLD 10.5). Seeded here so a
-- developer can query the database before running a single batch.
INSERT INTO security_master (isin, security_name, trading_symbol, asset_class, sector) VALUES
${SECURITY_UNIVERSE.map((s) => `    (${sqlLiteral(s.isin)}, ${sqlLiteral(s.name)}, ${sqlLiteral(s.symbol)}, ${sqlLiteral(s.assetClass)}, ${sqlLiteral(s.sector)})`).join(',\n')}
ON CONFLICT (isin) DO UPDATE
    SET security_name  = EXCLUDED.security_name,
        trading_symbol = EXCLUDED.trading_symbol,
        asset_class    = EXCLUDED.asset_class,
        sector         = EXCLUDED.sector,
        updated_at     = now();

COMMIT;
`;

fs.mkdirSync(outDir, { recursive: true });
const seedPath = path.join(outDir, 'seed-accounts.sql');
fs.writeFileSync(seedPath, seedSql, 'utf8');

// ---------------------------------------------------------------------------
// snapshots.sql — UAT only
// ---------------------------------------------------------------------------

let snapshotPath = null;
let snapshotRowCount = 0;

if (profile === 'uat') {
  // Business dates, oldest first, ending yesterday.
  /** @type {Date[]} */
  const dates = [];
  let cursor = addDays(asOf, -1);
  while (dates.length < backfillDays) {
    if (!isWeekend(cursor)) dates.unshift(new Date(cursor.getTime()));
    cursor = addDays(cursor, -1);
  }

  /** @type {Map<string, Decimal[]>} */
  const walks = new Map();
  for (const security of SECURITY_UNIVERSE) {
    walks.set(security.isin, priceWalk(rng, security.basePrice, dates.length));
  }

  /** @type {string[]} */
  const values = [];
  for (const account of accounts) {
    const holdings = holdingsByAccount.get(account.customerRef) ?? [];
    dates.forEach((date, dayIndex) => {
      const total = holdings.reduce((acc, holding) => {
        const price = walks.get(holding.security.isin)?.[dayIndex] ?? new Decimal(holding.security.basePrice);
        return acc.plus(holding.quantity.times(price));
      }, new Decimal(0));
      values.push(`    (${sqlLiteral(account.boAccountNumber)}, ${sqlLiteral(isoDate(date))}, ${amount(total)})`);
    });
  }
  snapshotRowCount = values.length;

  const snapshotSql = `-- ===========================================================================
-- PortGate — UAT trend backfill (BRD FR-24, FR-26; LLD 9.5)
--
-- ${backfillDays} business days of portfolio valuations per account, so the trend chart
-- is demonstrable as a working feature at UAT rather than an empty box the
-- business owner is talked past.
--
-- HONESTY NOTE FOR THE BUSINESS OWNER: this is backfilled SYNTHETIC history.
-- On the first production day the chart will show a SINGLE POINT. That is
-- expected behaviour per BRD FR-26, not a regression.
--
-- Do NOT run this against a Dev database — FR-26's empty state must be
-- genuinely exercised during development.
-- ===========================================================================

BEGIN;

INSERT INTO portfolio_valuation_snapshot (demat_account_id, as_of_date, total_current_value)
SELECT d.id, v.as_of_date::DATE, v.total_current_value
FROM (VALUES
${values.join(',\n')}
) AS v(bo_account_number, as_of_date, total_current_value)
JOIN demat_account d ON d.bo_account_number = v.bo_account_number
-- The unique constraint is the batch's idempotency backstop (LLD 6.13). Here it
-- simply means a re-run refreshes the series instead of doubling it.
ON CONFLICT (demat_account_id, as_of_date) DO UPDATE
    SET total_current_value = EXCLUDED.total_current_value;

COMMIT;
`;

  snapshotPath = path.join(outDir, 'snapshots.sql');
  fs.writeFileSync(snapshotPath, snapshotSql, 'utf8');
}

// ---------------------------------------------------------------------------
// Batch files
// ---------------------------------------------------------------------------

let fileResult = null;
if (!skipFiles) {
  const generator = path.join(HERE, 'generate-batch-files.js');
  fileResult = spawnSync(
    process.execPath,
    [
      generator,
      '--accounts', String(accountCount),
      '--holdings', String(holdingsPerAccount),
      '--seed', String(seed),
      '--out', inboundDir,
    ],
    { encoding: 'utf8' },
  );
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

let applied = null;
if (apply) {
  const pool = getPool();
  try {
    await pool.query(seedSql);
    applied = 'seed-accounts.sql';
    if (snapshotPath) {
      await pool.query(fs.readFileSync(snapshotPath, 'utf8'));
      applied += ' + snapshots.sql';
    }
    const { rows } = await pool.query(`
      SELECT
        (SELECT count(*) FROM customer)        AS customers,
        (SELECT count(*) FROM app_user)        AS users,
        (SELECT count(*) FROM demat_account)   AS accounts,
        (SELECT count(*) FROM security_master) AS securities,
        (SELECT count(*) FROM portfolio_valuation_snapshot) AS snapshots
    `);
    applied += ` -> ${rows[0].customers} customers, ${rows[0].accounts} accounts, ${rows[0].securities} securities, ${rows[0].snapshots} snapshots`;
  } finally {
    await closePool();
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

console.log('\nPortGate sample data generation');
console.log('='.repeat(78));
console.log(`  profile            ${profile}${profile === 'dev' ? '  (no snapshots — FR-26 empty state stays exercised)' : `  (${backfillDays} day trend backfill)`}`);
console.log(`  accounts           ${accountCount}`);
console.log(`  holdings/account   ${holdingsPerAccount}`);
console.log(`  seed               ${seed}`);
console.log(`  password           ${password}`);
console.log('-'.repeat(78));
console.log(`  SQL   ${seedPath}  (${(fs.statSync(seedPath).size / 1024).toFixed(1)} KB)`);
if (snapshotPath) {
  console.log(`  SQL   ${snapshotPath}  (${snapshotRowCount} rows)`);
}
if (fileResult) {
  const ok = fileResult.status === 0;
  console.log(`  FILES ${inboundDir}  ${ok ? 'generated and self-verified' : 'GENERATION FAILED'}`);
  if (!ok) console.log(fileResult.stdout || fileResult.stderr);
}
if (applied) {
  console.log('-'.repeat(78));
  console.log(`  APPLIED  ${applied}`);
} else {
  console.log('-'.repeat(78));
  console.log('  Not applied. Re-run with --apply, or:');
  console.log(`    psql "$DATABASE_URL" -f ${seedPath}`);
}
console.log('='.repeat(78));
console.log('');

console.log('Logins:');
for (const account of accounts.slice(0, 5)) {
  console.log(`  ${account.username.padEnd(20)} ${password}   ${account.fullName} (${account.boAccountNumber})`);
}
if (accounts.length > 5) console.log(`  ... and ${accounts.length - 5} more`);
console.log('');

process.exit(fileResult && fileResult.status !== 0 ? 1 : 0);
