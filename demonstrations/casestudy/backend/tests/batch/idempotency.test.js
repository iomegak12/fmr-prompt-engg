// @ts-check
/**
 * TC-BATCH-01 (idempotency) and the reject path (BRD DR-04, SU-03).
 *
 * Needs a running Postgres and an inbound directory:
 *
 *     docker compose up -d
 *     npm run test:integration
 *
 * The batch runs IN PROCESS here rather than through `docker compose run`, so
 * the suite needs Docker for the database only.
 *
 * A NOTE ON HOW THIS TEST CAN LIE. The idempotency assertion compares an md5
 * fingerprint of the derived tables across two runs. An earlier version of this
 * fingerprint concatenated a bigint with a date without casting, which threw
 * inside the aggregate and produced an EMPTY string for every run — so two
 * empty strings compared equal and the test passed while proving nothing. Every
 * column below is cast to `::text` explicitly, and the test asserts the
 * fingerprint is non-empty and that the tables actually hold rows before it
 * compares anything.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.resolve(HERE, '../..');

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://portgate:portgate@localhost:5432/portgate';

/** @type {import('pg').Pool} */
let pool;

/**
 * Run a script from `backend/`, returning its exit code instead of throwing.
 *
 * @param {string[]} args
 * @returns {{ code: number, output: string }}
 */
function run(args) {
  try {
    const output = execFileSync(process.execPath, args, {
      cwd: BACKEND,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL, LOG_LEVEL: 'warn' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output };
  } catch (err) {
    const e = /** @type {{ status?: number, stdout?: string, stderr?: string }} */ (err);
    return { code: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const generateGoodFiles = () => run(['scripts/generate-batch-files.js']);
const generateBrokenFiles = (/** @type {string} */ rule) =>
  run(['scripts/generate-batch-files.js', '--broken', rule]);
const runBatch = () => run(['src/entrypoints/batch.js']);

/**
 * md5 of every derived row, ordered deterministically.
 *
 * EVERY column is cast to text before concatenation. Without the casts a type
 * error inside the aggregate yields an empty result that compares equal to
 * another empty result — a test that always passes.
 *
 * @returns {Promise<{ fingerprint: string, counts: Record<string, number> }>}
 */
async function fingerprint() {
  const { rows } = await pool.query(`
    WITH lots AS (
      SELECT string_agg(
               demat_account_id::text || '|' || isin::text || '|' || lot_sequence::text || '|' ||
               buy_date::text || '|' || quantity::text || '|' || buy_price::text || '|' ||
               invested_cost::text, E'\\n' ORDER BY demat_account_id, isin, lot_sequence) AS s
        FROM fifo_lot
    ),
    valuations AS (
      SELECT string_agg(
               demat_account_id::text || '|' || isin::text || '|' || as_of_date::text || '|' ||
               quantity::text || '|' || coalesce(current_value::text, 'NULL') || '|' ||
               coalesce(unrealised_pnl_amount::text, 'NULL') || '|' || price_available::text,
               E'\\n' ORDER BY demat_account_id, isin) AS s
        FROM holding_valuation
    ),
    summaries AS (
      SELECT string_agg(
               demat_account_id::text || '|' || as_of_date::text || '|' ||
               total_current_value::text || '|' || total_invested_cost::text || '|' ||
               total_unrealised_pnl_amount::text || '|' || holding_count::text || '|' ||
               excluded_holding_count::text, E'\\n' ORDER BY demat_account_id) AS s
        FROM portfolio_summary
    ),
    allocations AS (
      SELECT string_agg(
               demat_account_id::text || '|' || as_of_date::text || '|' ||
               allocation_type::text || '|' || label::text || '|' ||
               current_value::text || '|' || percent::text,
               E'\\n' ORDER BY demat_account_id, allocation_type, label) AS s
        FROM allocation_aggregate
    ),
    movers AS (
      SELECT string_agg(
               demat_account_id::text || '|' || as_of_date::text || '|' || direction::text || '|' ||
               rank::text || '|' || isin::text || '|' || unrealised_pnl_percent::text,
               E'\\n' ORDER BY demat_account_id, direction, rank) AS s
        FROM mover_ranking
    )
    SELECT md5(
             coalesce(lots.s, '') || coalesce(valuations.s, '') || coalesce(summaries.s, '') ||
             coalesce(allocations.s, '') || coalesce(movers.s, '')
           ) AS fingerprint,
           (SELECT count(*) FROM fifo_lot)             AS lots,
           (SELECT count(*) FROM holding_valuation)    AS valuations,
           (SELECT count(*) FROM portfolio_summary)    AS summaries,
           (SELECT count(*) FROM allocation_aggregate) AS allocations,
           (SELECT count(*) FROM mover_ranking)        AS movers,
           (SELECT count(*) FROM portfolio_valuation_snapshot) AS snapshots
      FROM lots, valuations, summaries, allocations, movers
  `);

  const row = rows[0];
  return {
    fingerprint: row.fingerprint,
    counts: {
      lots: Number(row.lots),
      valuations: Number(row.valuations),
      summaries: Number(row.summaries),
      allocations: Number(row.allocations),
      movers: Number(row.movers),
      snapshots: Number(row.snapshots),
    },
  };
}

/** @returns {Promise<{ asOfDate: string | null, freshness: string }>} */
async function systemState() {
  const { rows } = await pool.query(
    `SELECT to_char(published_as_of_date, 'YYYY-MM-DD') AS as_of_date, freshness
       FROM system_state WHERE id = 1`,
  );
  return { asOfDate: rows[0]?.as_of_date ?? null, freshness: rows[0]?.freshness };
}

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
  try {
    await pool.query('SELECT 1');
  } catch {
    throw new Error(
      `Postgres is not reachable at ${DATABASE_URL.replace(/:[^:@]+@/, ':***@')}. ` +
        `Start it with "docker compose up -d postgres" before running the batch suite.`,
    );
  }
}, 30_000);

afterAll(async () => {
  // Leave the workspace in a demonstrable state whatever happened above: good
  // files loaded, freshness CURRENT.
  generateGoodFiles();
  runBatch();
  await pool?.end();
}, 180_000);

// ---------------------------------------------------------------------------

describe('TC-BATCH-01 — the batch is idempotent', () => {
  it('produces identical derived data on a re-run of the same inputs', async () => {
    expect(generateGoodFiles().code).toBe(0);
    const first = runBatch();
    expect(first.code, first.output.slice(-800)).toBe(0);

    const before = await fingerprint();

    // The fingerprint must be a fingerprint OF SOMETHING. Without this the
    // comparison below could be two empty strings agreeing with each other.
    expect(before.fingerprint).toMatch(/^[0-9a-f]{32}$/);
    expect(before.counts.lots).toBeGreaterThan(0);
    expect(before.counts.valuations).toBeGreaterThan(0);
    expect(before.counts.allocations).toBeGreaterThan(0);
    expect(before.counts.movers).toBeGreaterThan(0);

    // The first run archives its inputs, so the same files are regenerated.
    // Same seed, same bytes.
    expect(generateGoodFiles().code).toBe(0);
    const second = runBatch();
    expect(second.code, second.output.slice(-800)).toBe(0);

    const after = await fingerprint();

    expect(after.fingerprint).toBe(before.fingerprint);
    expect(after.counts).toEqual(before.counts);
  });

  it('does not accumulate snapshot rows for the same As-Of date', async () => {
    // `uq_snapshot_natural` is the backstop, but the batch must not rely on a
    // constraint violation to stay correct — it deletes the day's rows first.
    const before = await fingerprint();

    expect(generateGoodFiles().code).toBe(0);
    expect(runBatch().code).toBe(0);

    const after = await fingerprint();
    expect(after.counts.snapshots).toBe(before.counts.snapshots);
  });

  it('records every run in batch_run, successes and all', async () => {
    const { rows } = await pool.query(
      `SELECT status, count(*)::int AS n FROM batch_run GROUP BY status`,
    );
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.n]));

    expect(byStatus['SUCCESS']).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------

describe('the reject path retains the previous load (BRD DR-04, SU-03)', () => {
  it('leaves the published data untouched and flips freshness to STALE', async () => {
    // Establish a known-good published state first.
    expect(generateGoodFiles().code).toBe(0);
    expect(runBatch().code).toBe(0);

    const goodState = await systemState();
    const goodData = await fingerprint();
    expect(goodState.freshness).toBe('CURRENT');
    expect(goodData.counts.valuations).toBeGreaterThan(0);

    // Now a holdings file whose trailer control total does not match its data.
    expect(generateBrokenFiles('bad-trailer-total').code).toBe(0);
    const rejected = runBatch();

    // The run must FAIL. A batch that swallows a corrupt file and reports
    // success is the single worst outcome available to this system.
    expect(rejected.code).not.toBe(0);

    const afterState = await systemState();
    const afterData = await fingerprint();

    // The As-Of date does not move: yesterday's portfolio is still the truth.
    expect(afterState.asOfDate).toBe(goodState.asOfDate);
    expect(afterState.freshness).toBe('STALE');
    // And the data behind it is byte-for-byte the load that was already there.
    expect(afterData.fingerprint).toBe(goodData.fingerprint);
  });

  it('writes the rejection to data_quality_log so Operations can see why', async () => {
    // NOTE FOR THE ARCHITECTURE TEAM: `data_quality_log` stores the rule id
    // inside the free-text message rather than in a column, so "how often does
    // VR-10 fire?" is a LIKE scan rather than a GROUP BY. That is a reporting
    // limitation, not a defect — recorded here because this test has to match
    // on the message to find the rule.
    // The table stores FATAL findings as `ERROR`: its CHECK constraint permits
    // only INFO / WARN / ERROR, and the validator's FATAL is mapped on write.
    const { rows } = await pool.query(
      `SELECT severity, category, message
         FROM data_quality_log
        WHERE batch_run_id = (SELECT id FROM batch_run WHERE status = 'FAILED' ORDER BY id DESC LIMIT 1)
        ORDER BY id DESC`,
    );

    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => String(r.message).includes('control total'))).toBe(true);
    expect(rows.every((r) => r.category)).toBe(true);
    expect(rows.some((r) => r.category === 'FILE_REJECTED')).toBe(true);
    expect(rows.some((r) => r.severity === 'ERROR')).toBe(true);
  });

  it('marks the failed run FAILED in batch_run', async () => {
    const { rows } = await pool.query(
      `SELECT status FROM batch_run ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0].status).toBe('FAILED');
  });

  it('recovers on the next good file', async () => {
    // The stale state must be a pause, not a trap: one clean delivery restores
    // service without operator intervention.
    expect(generateGoodFiles().code).toBe(0);
    expect(runBatch().code).toBe(0);

    const state = await systemState();
    expect(state.freshness).toBe('CURRENT');
  });
});
