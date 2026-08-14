// @ts-check
/**
 * Batch metrics, sourced from the database at scrape time.
 *
 * WHY THIS FILE EXISTS. `batch_run_duration_seconds`, `batch_last_run_timestamp_seconds`,
 * `portgate_data_freshness` and the data-quality counters describe a process
 * that has already EXITED by the time Prometheus comes to scrape. The batch is
 * a one-shot container (decision D-06): setting a gauge inside it writes a
 * value into a registry that is destroyed seconds later, so those series were
 * declared, never populated, and every panel and alert built on them was
 * permanently blank. `BatchDidNotRun` and `DataIsStale` in
 * `ops/prometheus/rules/portgate.yml` could not fire at all.
 *
 * The usual answer is a Pushgateway. That would mean another container, another
 * failure mode, and a second copy of state that can disagree with the database.
 * `batch_run`, `data_quality_log` and `system_state` ALREADY hold every one of
 * these figures, and the serving API is a long-lived process that Prometheus
 * already scrapes — so the API reads them at scrape time instead.
 *
 * The consequence worth stating: these metrics describe the DATABASE, not this
 * process. That is exactly what an operator wants to know about a batch, and it
 * stays true no matter which host ran the job.
 *
 * @module platform/batch-metrics
 */

import client from 'prom-client';

import { childLogger } from '../shared/logging/index.js';
import { getPool } from '../shared/db/index.js';
import { registry } from './metrics.js';

const log = childLogger('platform.batch-metrics');

/**
 * How long the collected snapshot is reused.
 *
 * Prometheus scrapes every 15s and several gauges share one query; without a
 * short cache a single scrape would issue one round trip per metric. The batch
 * runs once a day, so even a badly stale cache would be accurate.
 */
const CACHE_MS = 10_000;

/** @type {{ at: number, data: Snapshot | null }} */
const cache = { at: 0, data: null };

/**
 * @typedef {object} Snapshot
 * @property {number} freshness 1 CURRENT, 0 STALE
 * @property {Record<string, number>} lastRunAt unix seconds, keyed by status
 * @property {number | null} lastDurationSeconds
 * @property {number | null} lastRowsLoaded
 * @property {Array<{ severity: string, category: string, count: number }>} findings
 * @property {number} failedRuns7d
 */

/**
 * Read every batch-derived figure in one round trip.
 *
 * @returns {Promise<Snapshot>}
 */
async function readSnapshot() {
  const pool = getPool();

  const [state, runs, findings] = await Promise.all([
    pool.query(`SELECT freshness FROM system_state WHERE id = 1`),
    pool.query(`
      SELECT status,
             extract(epoch FROM max(run_completed_at))::float8 AS last_at,
             max(extract(epoch FROM (run_completed_at - run_started_at)))::float8 AS last_duration,
             max(positions_loaded)::float8 AS last_rows,
             count(*) FILTER (WHERE run_completed_at > now() - interval '7 days')::int AS runs_7d
        FROM batch_run
       WHERE run_completed_at IS NOT NULL
       GROUP BY status
    `),
    // Findings for the MOST RECENT run only. A cumulative count across all
    // history would make yesterday's resolved warnings look like today's.
    pool.query(`
      SELECT severity, category, count(*)::int AS n
        FROM data_quality_log
       WHERE batch_run_id = (
               SELECT id FROM batch_run WHERE run_completed_at IS NOT NULL ORDER BY id DESC LIMIT 1
             )
       GROUP BY severity, category
    `),
  ]);

  /** @type {Record<string, number>} */
  const lastRunAt = {};
  let lastDurationSeconds = null;
  let lastRowsLoaded = null;
  let failedRuns7d = 0;

  for (const row of runs.rows) {
    lastRunAt[row.status] = Number(row.last_at);
    if (row.status === 'SUCCESS') {
      lastDurationSeconds = row.last_duration === null ? null : Number(row.last_duration);
      lastRowsLoaded = row.last_rows === null ? null : Number(row.last_rows);
    }
    if (row.status === 'FAILED') failedRuns7d = Number(row.runs_7d);
  }

  return {
    freshness: state.rows[0]?.freshness === 'CURRENT' ? 1 : 0,
    lastRunAt,
    lastDurationSeconds,
    lastRowsLoaded,
    failedRuns7d,
    findings: findings.rows.map((r) => ({
      severity: r.severity,
      category: r.category,
      count: Number(r.n),
    })),
  };
}

/**
 * @returns {Promise<Snapshot | null>}
 */
async function snapshot() {
  const now = Date.now();
  if (cache.data && now - cache.at < CACHE_MS) return cache.data;

  try {
    cache.data = await readSnapshot();
    cache.at = now;
  } catch (err) {
    // A scrape must never FAIL because the database is briefly unavailable —
    // that would blank the whole dashboard including the HTTP panels, which are
    // still perfectly valid. The previous snapshot is served instead, and if
    // there is none, `null` propagates and every gauge below removes itself.
    log.warn({ err }, 'could not refresh batch metrics; serving the previous snapshot');
  }

  return cache.data;
}

// --- Collected gauges -------------------------------------------------------
// `collect()` runs on every scrape, so these are read from the database rather
// than pushed from anywhere.

export const dataFreshnessGauge = new client.Gauge({
  name: 'portgate_data_freshness',
  help: 'Published data freshness: 1 = CURRENT, 0 = STALE',
  registers: [registry],
  async collect() {
    const data = await snapshot();
    // `reset()` REMOVES the series rather than leaving it at prom-client's
    // default of 0. That default is actively dangerous here: 0 means STALE, so
    // an unreadable database would publish a confident "data is stale" it has
    // no basis for — and `DataIsStale` would fire on the strength of it. An
    // absent series shows as "No data" and fires nothing.
    if (!data) return void this.reset();
    this.set(data.freshness);
  },
});

export const batchLastRunGauge = new client.Gauge({
  name: 'batch_last_run_timestamp_seconds',
  help: 'Unix timestamp of the last completed batch run, by status',
  labelNames: /** @type {const} */ (['status']),
  registers: [registry],
  async collect() {
    const data = await snapshot();
    this.reset();
    if (!data) return;
    for (const [status, at] of Object.entries(data.lastRunAt)) {
      this.set({ status }, at);
    }
  },
});

export const batchLastDurationGauge = new client.Gauge({
  name: 'batch_last_run_duration_seconds',
  help: 'Wall-clock duration of the last SUCCESSFUL batch run',
  registers: [registry],
  async collect() {
    const data = await snapshot();
    // Absent rather than 0 — see the note on `dataFreshnessGauge`. A run that
    // took no time is a very different claim from a run nobody can find.
    if (data?.lastDurationSeconds === null || data?.lastDurationSeconds === undefined) {
      return void this.reset();
    }
    this.set(data.lastDurationSeconds);
  },
});

export const batchLastRowsGauge = new client.Gauge({
  name: 'batch_last_run_positions_loaded',
  help: 'Positions loaded by the last successful batch run',
  registers: [registry],
  async collect() {
    const data = await snapshot();
    if (data?.lastRowsLoaded === null || data?.lastRowsLoaded === undefined) {
      return void this.reset();
    }
    this.set(data.lastRowsLoaded);
  },
});

export const batchFailedRunsGauge = new client.Gauge({
  name: 'batch_failed_runs_7d',
  help: 'Batch runs that ended FAILED in the last 7 days',
  registers: [registry],
  async collect() {
    const data = await snapshot();
    if (!data) return void this.reset();
    this.set(data.failedRuns7d);
  },
});

/**
 * Data-quality findings from the MOST RECENT run, by severity and category.
 *
 * A gauge rather than a counter, deliberately: this is the standing state of
 * the current load, not a rate. "Three holdings have no price today" is the
 * question Operations asks; "how many price warnings since the process started"
 * is not, and a counter in a long-lived API process would answer neither.
 */
export const dataQualityFindings = new client.Gauge({
  name: 'batch_data_quality_findings',
  help: 'Data quality findings recorded by the most recent batch run',
  labelNames: /** @type {const} */ (['severity', 'category']),
  registers: [registry],
  async collect() {
    const data = await snapshot();
    if (!data) return;
    // Reset first: a category that no longer appears must drop to zero rather
    // than freeze at yesterday's value.
    this.reset();
    for (const finding of data.findings) {
      this.set({ severity: finding.severity, category: finding.category }, finding.count);
    }
  },
});

log.debug('batch metrics registered — collected from the database at scrape time');

export default {
  dataFreshnessGauge,
  batchLastRunGauge,
  batchLastDurationGauge,
  batchLastRowsGauge,
  batchFailedRunsGauge,
  dataQualityFindings,
};
