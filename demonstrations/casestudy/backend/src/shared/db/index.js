// @ts-check
/**
 * PostgreSQL access.
 *
 * Two things here are correctness controls, not plumbing:
 *
 * MC-02 (LLD 4.4) — `NUMERIC` (OID 1700) is parsed as a STRING, never a float.
 * `pg` will happily hand back a JavaScript number, and 1234567.89 as an
 * IEEE-754 double is a plausible but wrong rupee figure on a customer's screen.
 * The parser is overridden here, once, for the whole process.
 *
 * LLD 20.4 — every batch-side function receives an explicit transaction client
 * rather than acquiring its own connection. A module that grabbed its own pool
 * connection would commit independently and silently break the all-or-nothing
 * guarantee in LLD 23.3.
 *
 * @module shared/db
 */

import pg from 'pg';

import config from '../config/index.js';
import { childLogger } from '../logging/index.js';
import { registerReadinessCheck } from '../../platform/health.js';

const log = childLogger('shared.db');

/** PostgreSQL type OIDs whose values must stay strings. */
const OID = {
  NUMERIC: 1700,
  INT8: 20,
};

/**
 * Install the type parsers. Called once at module load, before any pool exists,
 * so no query can ever observe the default float behaviour.
 */
function installTypeGuards() {
  // MC-02. The identity function is the entire point: keep the exact decimal
  // text PostgreSQL sent, and let decimal.js decide what it means.
  pg.types.setTypeParser(OID.NUMERIC, (value) => value);

  // BIGINT exceeds Number.MAX_SAFE_INTEGER. Identity columns will not reach
  // that in R1, but the failure mode is silent truncation, so it is guarded.
  pg.types.setTypeParser(OID.INT8, (value) => value);
}

installTypeGuards();

/** @type {pg.Pool | null} */
let pool = null;

/**
 * The process-wide connection pool, created on first use.
 *
 * @returns {pg.Pool}
 */
export function getPool() {
  if (pool) return pool;

  pool = new pg.Pool({
    connectionString: config.database.url,
    max: config.database.poolMax,
    // A query that hangs must not hold a batch transaction open indefinitely.
    statement_timeout: config.database.statementTimeoutMs,
    application_name: config.service.name,
  });

  pool.on('error', (err) => {
    // An idle client erroring is a pool-level event, not a query failure. It
    // must be logged, but it must not take the process down.
    log.error({ err }, 'idle client error in the connection pool');
  });

  log.debug(
    { host: config.database.host, database: config.database.name, max: config.database.poolMax },
    'connection pool created',
  );

  return pool;
}

/**
 * Verify the database is reachable. Used by the readiness probe and by the
 * batch before it starts a run.
 *
 * @returns {Promise<void>}
 */
export async function ping() {
  const result = await getPool().query('SELECT 1 AS ok');
  if (result.rows[0]?.ok !== 1) throw new Error('unexpected response from SELECT 1');
}

/**
 * Run a function inside a single transaction, on a single client.
 *
 * This is what makes LLD 23.3's all-or-nothing batch possible: the same `tx` is
 * threaded through every stage, so a failure at stage 9 rolls back stage 4.
 *
 * @template T
 * @param {(tx: pg.PoolClient) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // The rollback itself failing means the connection is broken. Report it,
      // but surface the ORIGINAL error — that is the one that explains the run.
      log.error({ err: rollbackErr }, 'ROLLBACK failed after a transaction error');
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Close the pool. Registered as a shutdown hook by the bootstrap.
 *
 * @returns {Promise<void>}
 */
export async function closePool() {
  if (!pool) return;
  await pool.end();
  pool = null;
  log.debug('connection pool closed');
}

/**
 * Register the database as a readiness dependency. Called by the serving
 * bootstrap; the batch does not need it.
 */
export function registerDatabaseReadiness() {
  registerReadinessCheck('postgres', ping);
}
