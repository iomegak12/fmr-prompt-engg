// @ts-check
/**
 * Prometheus metrics.
 *
 * Prometheus scrapes `/metrics` directly (decision D-05). Metric names follow
 * the OpenMetrics convention — base unit in the name, `_total` on counters —
 * so the Grafana dashboards in `ops/` need no per-metric translation.
 *
 * Route labels use the Express route TEMPLATE (`/holdings/:isin`), never the
 * concrete path. Labelling by concrete path would mint a new time series per
 * ISIN and, at 200 holdings across 50 accounts, turn a small dashboard into a
 * cardinality problem.
 *
 * @module platform/metrics
 */

import { Router } from 'express';
import client from 'prom-client';

import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';

const log = childLogger('platform.metrics');

/** Dedicated registry — never the global default, so tests can build their own. */
export const registry = new client.Registry();

registry.setDefaultLabels({
  service: config.service.name,
  version: config.service.version,
  environment: config.service.env,
});

client.collectDefaultMetrics({ register: registry });

/** Latency and volume for every HTTP request. The RED dashboard is built on this. */
export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: /** @type {const} */ (['method', 'route', 'status']),
  // Bucket edges bracket NFR-01's 2-second P95 target, so the SLO is readable
  // straight off the histogram without interpolation across a wide bucket.
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});

export const httpRequestsInFlight = new client.Gauge({
  name: 'http_requests_in_flight',
  help: 'Number of HTTP requests currently being served',
  registers: [registry],
});

export const rateLimitRejections = new client.Counter({
  name: 'rate_limit_rejections_total',
  help: 'Requests rejected by the per-IP rolling rate limiter',
  registers: [registry],
});

export const contractViolations = new client.Counter({
  name: 'contract_violations_total',
  help: 'Requests or responses that failed OpenAPI validation',
  labelNames: /** @type {const} */ (['kind']),
  registers: [registry],
});

// --- Batch metrics. Written by the batch process, read by the same dashboard.
export const batchRunDuration = new client.Histogram({
  name: 'batch_run_duration_seconds',
  help: 'End-to-end duration of a batch run',
  labelNames: /** @type {const} */ (['status']),
  buckets: [1, 5, 15, 30, 60, 120, 300, 600],
  registers: [registry],
});

export const batchStageDuration = new client.Histogram({
  name: 'batch_stage_duration_seconds',
  help: 'Duration of an individual batch stage (LLD 23.1)',
  labelNames: /** @type {const} */ (['stage']),
  buckets: [0.1, 0.5, 1, 5, 15, 30, 60, 120],
  registers: [registry],
});

export const batchRowsWritten = new client.Counter({
  name: 'batch_rows_written_total',
  help: 'Rows written by the batch, by target table',
  labelNames: /** @type {const} */ (['table']),
  registers: [registry],
});

export const batchLastRunTimestamp = new client.Gauge({
  name: 'batch_last_run_timestamp_seconds',
  help: 'Unix timestamp of the last completed batch run, by status',
  labelNames: /** @type {const} */ (['status']),
  registers: [registry],
});

export const dataFreshness = new client.Gauge({
  name: 'portgate_data_freshness',
  help: 'Published data freshness: 1 = CURRENT, 0 = STALE',
  registers: [registry],
});

/**
 * Resolve a low-cardinality route label.
 *
 * Express only populates `req.route` once a handler matches, so this is read at
 * response time. Unmatched paths collapse to a single `unmatched` series —
 * without that, a scanner probing random URLs would create one series per probe.
 *
 * @param {import('express').Request} req
 * @returns {string}
 */
function routeLabel(req) {
  const route = /** @type {any} */ (req).route?.path;
  if (!route) return 'unmatched';
  const base = req.baseUrl ?? '';
  return `${base}${route === '/' ? '' : route}` || '/';
}

/**
 * Observe every request. Mounted early so it wraps the whole downstream stack,
 * including the rate limiter's rejections.
 *
 * @returns {import('express').RequestHandler}
 */
export function metricsMiddleware() {
  return (req, res, next) => {
    if (req.path === config.observability.metricsPath) return next();

    const started = process.hrtime.bigint();
    httpRequestsInFlight.inc();

    res.on('finish', () => {
      httpRequestsInFlight.dec();
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      httpRequestDuration.observe(
        { method: req.method, route: routeLabel(req), status: String(res.statusCode) },
        seconds,
      );
    });

    // `finish` never fires on an aborted connection; without this the in-flight
    // gauge would drift upward and never come back down.
    res.on('close', () => {
      if (!res.writableEnded) httpRequestsInFlight.dec();
    });

    next();
  };
}

/**
 * The scrape endpoint.
 *
 * @returns {import('express').Router}
 */
export function createMetricsRouter() {
  const router = Router();

  router.get(config.observability.metricsPath, async (_req, res, next) => {
    try {
      res.set('Content-Type', registry.contentType);
      res.send(await registry.metrics());
    } catch (err) {
      next(err);
    }
  });

  log.debug({ path: config.observability.metricsPath }, 'metrics endpoint mounted');
  return router;
}

export default createMetricsRouter;
