// @ts-check
/**
 * Health endpoints.
 *
 * Two distinct questions, deliberately separated:
 *
 * - `/health`      liveness. "Is this process alive?" Never touches a
 *                  dependency, so a database outage does not cause the
 *                  orchestrator to kill and restart a healthy process.
 * - `/health/ready` readiness. "Can this process serve traffic?" Runs every
 *                  registered dependency check.
 *
 * Both are exempt from rate limiting (LLD org policy) — a probe must not be
 * able to exhaust a customer's request budget, and vice versa.
 *
 * @module platform/health
 */

import { Router } from 'express';
import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';

const log = childLogger('platform.health');

/**
 * @typedef {object} ReadinessCheck
 * @property {string} name
 * @property {() => Promise<void>} check throws or rejects when unhealthy
 */

/** @type {ReadinessCheck[]} */
const readinessChecks = [];

/**
 * Register a dependency that must be reachable before the service is ready.
 * Called by the module that owns the dependency (the pool registers itself),
 * so this file never imports the database.
 *
 * @param {string} name
 * @param {() => Promise<void>} check
 */
export function registerReadinessCheck(name, check) {
  readinessChecks.push({ name, check });
}

/** Test seam. */
export function resetReadinessChecks() {
  readinessChecks.length = 0;
}

/**
 * Static identity block, shared by both endpoints.
 *
 * @returns {Record<string, unknown>}
 */
function identity() {
  return {
    service: config.service.name,
    version: config.service.version,
    environment: config.service.env,
    timezone: config.service.timezone,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}

/**
 * @returns {import('express').Router}
 */
export function createHealthRouter() {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({ status: 'UP', ...identity() });
  });

  router.get('/health/live', (_req, res) => {
    res.status(200).json({ status: 'UP', ...identity() });
  });

  router.get('/health/ready', async (_req, res) => {
    /** @type {Record<string, { status: string, error?: string, durationMs: number }>} */
    const results = {};
    let healthy = true;

    for (const { name, check } of readinessChecks) {
      const started = process.hrtime.bigint();
      try {
        await check();
        results[name] = {
          status: 'UP',
          durationMs: Number(process.hrtime.bigint() - started) / 1e6,
        };
      } catch (err) {
        healthy = false;
        results[name] = {
          status: 'DOWN',
          error: err instanceof Error ? err.message : String(err),
          durationMs: Number(process.hrtime.bigint() - started) / 1e6,
        };
        log.warn({ dependency: name, err }, 'readiness check failed');
      }
    }

    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'UP' : 'DOWN',
      ...identity(),
      checks: results,
    });
  });

  return router;
}

export default createHealthRouter;
