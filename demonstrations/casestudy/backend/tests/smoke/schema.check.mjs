// ============================================================================
// Phase 4 schema verification.
//
// Asserts the things that would silently produce wrong money if they were
// wrong, rather than merely counting tables:
//
//   1. every table and index from LLD 6 and 7 exists
//   2. MC-02 — NUMERIC comes back as a STRING, never a float
//   3. the snapshot idempotency backstop actually rejects a duplicate
//   4. the BR-12 price-availability CHECK cannot be violated
//   5. system_state genuinely cannot hold a second row
//   6. the BUY-only constraint rejects a SELL
//   7. the seed left the system in the honest cold-start state
//
// Run:  node tests/smoke/schema.check.mjs
// ============================================================================
import { getPool, closePool } from '../../src/shared/db/index.js';

const pool = getPool();
const results = [];

/**
 * @param {string} label
 * @param {boolean} ok
 * @param {string} [detail]
 */
function record(label, ok, detail = '') {
  results.push({ label, ok, detail });
}

/** Assert that a statement fails, and that it fails for the RIGHT reason. */
async function expectRejection(label, sql, expectedSqlState) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('ROLLBACK');
    record(label, false, 'statement was ACCEPTED but should have been rejected');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    const ok = err.code === expectedSqlState;
    record(label, ok, ok ? `rejected with ${err.code}` : `rejected with ${err.code}, expected ${expectedSqlState}`);
  } finally {
    client.release();
  }
}

// --- 1. Structure ------------------------------------------------------------
const EXPECTED_TABLES = [
  'allocation_aggregate', 'app_user', 'auth_audit', 'batch_run', 'customer',
  'daily_position', 'data_quality_log', 'demat_account', 'fifo_lot',
  'historical_transaction', 'holding_valuation', 'mover_ranking',
  'pgmigrations', 'portfolio_summary', 'portfolio_valuation_snapshot',
  'security_master', 'security_price', 'session', 'system_state',
];

const EXPECTED_INDEXES = [
  'uq_customer_ref', 'uq_app_user_username', 'uq_app_user_customer',
  'uq_demat_customer', 'uq_demat_bo_number', 'uq_security_isin',
  'idx_security_asset_class', 'uq_price_isin_date', 'idx_price_date',
  'idx_hist_txn_lookup', 'uq_position_natural', 'uq_lot_natural',
  'uq_holding_val_natural', 'idx_holding_val_account_date', 'uq_summary_natural',
  'uq_allocation_natural', 'uq_mover_natural', 'uq_snapshot_natural',
  'idx_snapshot_range', 'idx_batch_run_date', 'idx_dq_log_run',
  'idx_auth_audit_user',
];

const { rows: tableRows } = await pool.query(
  `SELECT table_name FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
);
const actualTables = tableRows.map((r) => r.table_name);
const missingTables = EXPECTED_TABLES.filter((t) => !actualTables.includes(t));
record(
  `tables present (${actualTables.length})`,
  missingTables.length === 0,
  missingTables.length ? `missing: ${missingTables.join(', ')}` : actualTables.join(', '),
);

const { rows: indexRows } = await pool.query(
  `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
);
const actualIndexes = indexRows.map((r) => r.indexname);
const missingIndexes = EXPECTED_INDEXES.filter((i) => !actualIndexes.includes(i));
record(
  `LLD 7 indexes present (${EXPECTED_INDEXES.length} named)`,
  missingIndexes.length === 0,
  missingIndexes.length ? `missing: ${missingIndexes.join(', ')}` : 'all named indexes found',
);

// --- 2. MC-02: NUMERIC must arrive as a string -------------------------------
// The failure this guards against is not a crash. It is 1234567.89 becoming a
// double and rendering as a plausible but wrong rupee figure.
const { rows: numRows } = await pool.query(
  `SELECT 1234567.8912::NUMERIC(19,4) AS money, 150.0000::NUMERIC(18,4) AS qty, 42::BIGINT AS big`,
);
const money = numRows[0].money;
record(
  'MC-02 NUMERIC returned as string',
  typeof money === 'string',
  `typeof=${typeof money} value=${JSON.stringify(money)}`,
);
record(
  'MC-02 NUMERIC preserves exact scale',
  money === '1234567.8912',
  `got ${JSON.stringify(money)}`,
);
record('MC-02 BIGINT returned as string', typeof numRows[0].big === 'string', `typeof=${typeof numRows[0].big}`);

// --- 3. Seed state -----------------------------------------------------------
const { rows: seed } = await pool.query(`
  SELECT
    (SELECT count(*) FROM customer)        AS customers,
    (SELECT count(*) FROM app_user)        AS users,
    (SELECT count(*) FROM demat_account)   AS accounts,
    (SELECT count(*) FROM security_master) AS securities,
    (SELECT count(*) FROM security_master WHERE sector IS NULL) AS unclassified,
    (SELECT count(*) FROM portfolio_valuation_snapshot)         AS snapshots
`);
const s = seed[0];
record('seed: 3 customers / 3 users / 3 accounts',
  s.customers === '3' && s.users === '3' && s.accounts === '3',
  `${s.customers}/${s.users}/${s.accounts}`);
record('seed: 14 securities, 2 with NULL sector (FR-27 case exists)',
  s.securities === '14' && s.unclassified === '2',
  `${s.securities} securities, ${s.unclassified} unclassified`);
record('seed: Dev has NO snapshots so FR-26 empty state is exercised',
  s.snapshots === '0', `${s.snapshots} snapshots`);

const { rows: state } = await pool.query(`SELECT published_as_of_date, freshness FROM system_state WHERE id = 1`);
record('seed: cold-start state is honest (NULL date, STALE)',
  state[0].published_as_of_date === null && state[0].freshness === 'STALE',
  `date=${state[0].published_as_of_date} freshness=${state[0].freshness}`);

// --- 4. The correctness constraints must actually bite -----------------------
const { rows: acct } = await pool.query(`SELECT id FROM demat_account ORDER BY id LIMIT 1`);
const accountId = acct[0].id;

// 23505 unique_violation — the idempotency backstop (LLD 6.13).
await expectRejection(
  'snapshot duplicate (account, as_of_date) is rejected',
  `INSERT INTO portfolio_valuation_snapshot (demat_account_id, as_of_date, total_current_value)
   VALUES (${accountId}, DATE '2026-08-13', 100000.0000),
          (${accountId}, DATE '2026-08-13', 200000.0000)`,
  '23505',
);

// 23514 check_violation — BR-12 cannot be lied about.
await expectRejection(
  'holding_valuation cannot claim price_available with a NULL price',
  `INSERT INTO holding_valuation
     (demat_account_id, isin, as_of_date, quantity, invested_cost, average_cost, price_available)
   VALUES (${accountId}, 'INE002A01018', DATE '2026-08-13', 10, 1000, 100, true)`,
  '23514',
);

await expectRejection(
  'system_state cannot hold a second row',
  `INSERT INTO system_state (id, freshness) VALUES (2, 'CURRENT')`,
  '23514',
);

await expectRejection(
  'historical_transaction rejects SELL (no sell feed in R1)',
  `INSERT INTO historical_transaction
     (demat_account_id, isin, transaction_type, transaction_date, quantity, price, source_line_number)
   VALUES (${accountId}, 'INE002A01018', 'SELL', DATE '2025-01-01', 10, 100, 1)`,
  '23514',
);

// Fixture note: 'NOTANISIN123' looks wrong to a human but MATCHES the pattern
// (2 letters, 9 alphanumerics, trailing digit) and is correctly accepted. The
// cases below are genuinely malformed in the three ways the regex guards.
await expectRejection(
  'security_master rejects an ISIN not ending in a check digit',
  `INSERT INTO security_master (isin, security_name, trading_symbol, asset_class)
   VALUES ('INE002A0101X', 'Bad', 'BAD', 'EQUITY')`,
  '23514',
);

await expectRejection(
  'security_master rejects an ISIN without a 2-letter country prefix',
  `INSERT INTO security_master (isin, security_name, trading_symbol, asset_class)
   VALUES ('1NE002A01018', 'Bad', 'BAD', 'EQUITY')`,
  '23514',
);

await expectRejection(
  'security_master rejects a short ISIN (CHAR(12) pads, regex then fails)',
  `INSERT INTO security_master (isin, security_name, trading_symbol, asset_class)
   VALUES ('INE002A', 'Bad', 'BAD', 'EQUITY')`,
  '23514',
);

await expectRejection(
  'mover_ranking rejects rank 6 (top-5 only)',
  `INSERT INTO mover_ranking (demat_account_id, as_of_date, direction, rank, isin, unrealised_pnl_percent, unrealised_pnl_amount)
   VALUES (${accountId}, DATE '2026-08-13', 'GAINER', 6, 'INE002A01018', 1, 1)`,
  '23514',
);

// The SAME isin as GAINER and LOSER must be ALLOWED — below ten holdings this
// is correct behaviour, not a bug (BRD BR-14/BR-15).
{
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO mover_ranking (demat_account_id, as_of_date, direction, rank, isin, unrealised_pnl_percent, unrealised_pnl_amount)
       VALUES ($1, DATE '2026-08-13', 'GAINER', 1, 'INE002A01018', 5.5, 500),
              ($1, DATE '2026-08-13', 'LOSER',  1, 'INE002A01018', 5.5, 500)`,
      [accountId],
    );
    await client.query('ROLLBACK');
    record('same ISIN may be both GAINER and LOSER (BR-14/BR-15)', true, 'accepted, as intended');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    record('same ISIN may be both GAINER and LOSER (BR-14/BR-15)', false, `wrongly rejected: ${err.code}`);
  } finally {
    client.release();
  }
}

// Case-insensitive username uniqueness (LLD 7).
await expectRejection(
  'username uniqueness is case-insensitive',
  `INSERT INTO app_user (customer_id, username, password_hash)
   SELECT (SELECT id FROM customer WHERE customer_ref = 'CUST-PILOT-0001'), 'ROHAN.MEHTA', 'x'`,
  '23505',
);

// --- Report ------------------------------------------------------------------
let failed = 0;
console.log('\nPortGate schema verification\n' + '='.repeat(74));
for (const r of results) {
  if (!r.ok) failed += 1;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label}`);
  if (r.detail) console.log(`      ${r.detail}`);
}
console.log('='.repeat(74));
console.log(`${results.length - failed}/${results.length} checks passed\n`);

await closePool();
process.exit(failed === 0 ? 0 : 1);
