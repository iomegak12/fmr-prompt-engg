// @ts-check
/**
 * Ingestion persistence.
 *
 * Every function takes an explicit transaction client `tx` (LLD 20.4). None
 * acquires its own connection — a module that did would commit independently
 * and silently break the all-or-nothing guarantee in LLD 23.3.
 *
 * @module modules/ingestion/repository
 */

/** @typedef {import('pg').PoolClient} Tx */

/**
 * BO account number -> demat_account id, for VR-13 and every load below.
 *
 * @param {Tx} tx
 * @returns {Promise<Map<string, string>>}
 */
export async function loadAccounts(tx) {
  const { rows } = await tx.query('SELECT id, bo_account_number FROM demat_account');
  return new Map(rows.map((r) => [r.bo_account_number, r.id]));
}

/**
 * ISINs currently in the security master, for VR-15.
 *
 * @param {Tx} tx
 * @returns {Promise<Set<string>>}
 */
export async function loadKnownIsins(tx) {
  const { rows } = await tx.query('SELECT isin FROM security_master');
  return new Set(rows.map((r) => r.isin));
}

/**
 * Open a batch run row. Written OUTSIDE the main transaction by the caller, so
 * a rolled-back run still leaves an auditable FAILED record.
 *
 * @param {import('pg').Pool | Tx} db
 * @param {string} traceId
 * @returns {Promise<string>} batch_run id
 */
export async function startRun(db, traceId) {
  const { rows } = await db.query(
    `INSERT INTO batch_run (run_started_at, status, trace_id)
     VALUES (now(), 'RUNNING', $1) RETURNING id`,
    [traceId],
  );
  return rows[0].id;
}

/**
 * @param {import('pg').Pool | Tx} db
 * @param {string} runId
 * @param {{ asOfDate?: string|null, positionsLoaded?: number, lotsBuilt?: number }} outcome
 */
export async function completeRun(db, runId, outcome) {
  await db.query(
    `UPDATE batch_run
        SET status = 'SUCCESS', run_completed_at = now(),
            as_of_date = $2, positions_loaded = $3, lots_built = $4
      WHERE id = $1`,
    [runId, outcome.asOfDate ?? null, outcome.positionsLoaded ?? null, outcome.lotsBuilt ?? null],
  );
}

/**
 * @param {import('pg').Pool | Tx} db
 * @param {string} runId
 * @param {{ stage: string, reason: string, asOfDate?: string|null }} failure
 */
export async function failRun(db, runId, failure) {
  await db.query(
    `UPDATE batch_run
        SET status = 'FAILED', run_completed_at = now(),
            failure_stage = $2, failure_reason = $3, as_of_date = $4
      WHERE id = $1`,
    [runId, failure.stage, failure.reason, failure.asOfDate ?? null],
  );
}

/**
 * Replace the data quality log for this run.
 *
 * REGENERATED PER RUN, never accumulated (HLD 12). Operations must read it as
 * current state: a WARN that disappears next run means the underlying issue was
 * RESOLVED, not that it was missed.
 *
 * @param {import('pg').Pool | Tx} tx the transaction on a successful run, or the
 *   POOL on a failed one — the findings that explain a rejection must survive
 *   the rollback that discards everything else
 * @param {string} runId
 * @param {{ severity: string, category: string, isin?: string|null, lineNumber?: number|null, message: string }[]} entries
 */
export async function writeDataQualityLog(tx, runId, entries) {
  await tx.query('DELETE FROM data_quality_log');
  if (entries.length === 0) return;

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  entries.forEach((e, i) => {
    const b = i * 5;
    values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5})`);
    params.push(runId, e.severity, e.category, e.isin ?? null, e.message);
  });

  await tx.query(
    `INSERT INTO data_quality_log (batch_run_id, severity, category, isin, message)
     VALUES ${values.join(', ')}`,
    params,
  );
}

/**
 * Replace start-of-day positions (LLD 8: DELETE all, then INSERT).
 *
 * DELETE, never TRUNCATE. TRUNCATE takes an ACCESS EXCLUSIVE lock that blocks
 * readers for its duration; a customer loading the dashboard during a manual
 * Operations re-run would hang. DELETE inside a transaction relies on MVCC —
 * readers see the previous committed state throughout and switch atomically at
 * COMMIT (LLD 8.1).
 *
 * @param {Tx} tx
 * @param {{ dematAccountId: string, isin: string, asOfDate: string, quantity: string }[]} positions
 * @returns {Promise<number>}
 */
export async function replacePositions(tx, positions) {
  await tx.query('DELETE FROM daily_position');
  if (positions.length === 0) return 0;

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  positions.forEach((p, i) => {
    const b = i * 4;
    values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4})`);
    params.push(p.dematAccountId, p.isin, p.asOfDate, p.quantity);
  });

  const { rowCount } = await tx.query(
    `INSERT INTO daily_position (demat_account_id, isin, as_of_date, quantity)
     VALUES ${values.join(', ')}`,
    params,
  );
  return rowCount ?? 0;
}

/**
 * Load the one-time historical transaction file (BRD DR-10).
 *
 * Immutable after load (HLD 6.2), so this is a no-op when rows already exist —
 * re-running the batch must not duplicate the cost basis of every holding.
 *
 * @param {Tx} tx
 * @param {{ dematAccountId: string, isin: string, transactionDate: string, quantity: string, price: string, sourceLineNumber: number }[]} transactions
 * @returns {Promise<number>} rows inserted
 */
export async function loadHistoricalTransactions(tx, transactions) {
  if (transactions.length === 0) return 0;

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  transactions.forEach((t, i) => {
    const b = i * 6;
    values.push(`($${b + 1}, $${b + 2}, 'BUY', $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`);
    params.push(t.dematAccountId, t.isin, t.transactionDate, t.quantity, t.price, t.sourceLineNumber);
  });

  const { rowCount } = await tx.query(
    `INSERT INTO historical_transaction
       (demat_account_id, isin, transaction_type, transaction_date, quantity, price, source_line_number)
     VALUES ${values.join(', ')}
     ON CONFLICT ON CONSTRAINT uq_hist_txn_natural DO NOTHING`,
    params,
  );
  return rowCount ?? 0;
}

/**
 * @param {Tx} tx
 * @returns {Promise<boolean>} true when the one-time load has already happened
 */
export async function hasHistoricalTransactions(tx) {
  const { rows } = await tx.query('SELECT EXISTS (SELECT 1 FROM historical_transaction) AS present');
  return rows[0].present === true;
}
