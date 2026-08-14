// @ts-check
/**
 * Freshness state (LLD 26.1; BRD FR-32 to FR-36).
 *
 * The single most safety-critical piece of state in the system. FR-35 forbids
 * stale data being presented silently, and `system_state` carries
 * CHECK (id = 1) so "the current freshness" can never be ambiguous.
 *
 * PUBLISH IS THE LAST DATABASE WRITE OF A RUN (LLD 23.2). Publishing the As-Of
 * date before the derived data is complete would expose a half-built portfolio
 * as current.
 *
 * @module modules/freshness
 */

/** @typedef {import('pg').PoolClient} Tx */

/**
 * Current freshness — read by the serving path and by VR-12.
 *
 * @param {import('pg').Pool | Tx} db
 * @returns {Promise<{ asOfDate: string|null, freshness: 'CURRENT'|'STALE', lastSuccessfulRunId: string|null }>}
 */
export async function current(db) {
  const { rows } = await db.query(
    `SELECT to_char(published_as_of_date, 'YYYY-MM-DD') AS as_of_date,
            freshness,
            last_successful_run_id
       FROM system_state
      WHERE id = 1`,
  );

  if (rows.length === 0) {
    // Migration 0005 guarantees this row exists. Its absence means the database
    // was built without the seed — and STALE is the honest answer, not an error.
    return { asOfDate: null, freshness: 'STALE', lastSuccessfulRunId: null };
  }

  return {
    asOfDate: rows[0].as_of_date,
    freshness: rows[0].freshness,
    lastSuccessfulRunId: rows[0].last_successful_run_id,
  };
}

/**
 * Publish a completed run. The last write inside the batch transaction.
 *
 * @param {Tx} tx
 * @param {{ asOfDate: string, batchRunId: string }} params
 */
export async function publish(tx, { asOfDate, batchRunId }) {
  const { rowCount } = await tx.query(
    `UPDATE system_state
        SET published_as_of_date   = $1,
            freshness              = 'CURRENT',
            last_successful_run_id = $2,
            updated_at             = now()
      WHERE id = 1`,
    [asOfDate, batchRunId],
  );

  // An UPDATE that matches nothing is a SILENT no-op, and this particular
  // no-op means the run reports SUCCESS while the data it just built is never
  // published — customers keep seeing yesterday's figures with no banner and no
  // error anywhere. Asserting the row count converts the most dangerous
  // possible outcome into a loud rollback.
  if (rowCount !== 1) {
    throw new Error(
      `freshness.publish() updated ${rowCount} rows, expected exactly 1. ` +
        `The system_state singleton is missing — the database was not seeded by ` +
        `migration 0005, or the row was deleted. Refusing to report a successful ` +
        `run whose data was never published (BRD FR-35).`,
    );
  }
}

/**
 * Mark the published data stale WITHOUT changing which date is published.
 *
 * This is the heart of BRD FR-32 and FR-36: a failed run must leave the
 * previous successful load serving, behind a banner, rather than taking the
 * dashboard down. `published_as_of_date` is deliberately untouched.
 *
 * Called on a POOL connection, outside the rolled-back transaction. Running it
 * inside would mean the rollback undid the very flag that tells customers the
 * data is old — the exact silent-staleness failure FR-35 forbids.
 *
 * @param {import('pg').Pool | Tx} db
 */
export async function markStale(db) {
  const { rowCount } = await db.query(
    `UPDATE system_state SET freshness = 'STALE', updated_at = now() WHERE id = 1`,
  );

  // Same reasoning as publish(), inverted: failing to mark data stale means a
  // customer sees old figures labelled current, which BRD FR-35 forbids
  // outright. This runs on the failure path, so it reports rather than throws —
  // masking the original batch error with a second one helps nobody.
  if (rowCount !== 1) {
    return { marked: false, reason: `expected 1 row, updated ${rowCount}` };
  }
  return { marked: true };
}
