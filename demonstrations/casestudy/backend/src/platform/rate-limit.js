// @ts-check
/**
 * IP-based request throttling.
 *
 * Org policy: 100 requests per minute per client IP, over a ROLLING window.
 *
 * A fixed one-minute bucket would let a client send 100 requests at 11:00:59
 * and another 100 at 11:01:00 — 200 requests in two seconds while technically
 * never breaching "100 per minute". The window here slides in 30-second
 * sub-buckets instead: the counter is the sum of the buckets overlapping the
 * last 60 seconds, and the oldest bucket ages out on its own schedule.
 *
 * State is in-process. That is correct for R1's single serving container; a
 * second replica would each carry their own budget, and the store would need to
 * move to Postgres or Redis. Recorded as a known limit rather than solved
 * speculatively.
 *
 * @module platform/rate-limit
 */

import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';
import { RateLimitError } from '../shared/errors/index.js';

const log = childLogger('platform.rate-limit');

/**
 * @typedef {object} ClientWindow
 * @property {Map<number, number>} buckets bucket index → request count
 * @property {number} lastSeen epoch ms, used only for eviction
 */

/**
 * The rolling counter. Exported as a class so tests can drive it with an
 * injected clock rather than by waiting a real minute.
 */
export class SlidingWindowCounter {
  /**
   * @param {object} params
   * @param {number} params.max requests permitted per window
   * @param {number} params.windowMs rolling window length
   * @param {number} params.bucketMs sub-bucket granularity
   * @param {() => number} [params.now] injectable clock
   */
  constructor({ max, windowMs, bucketMs, now = () => Date.now() }) {
    this.max = max;
    this.windowMs = windowMs;
    this.bucketMs = bucketMs;
    this.now = now;
    this.bucketsPerWindow = Math.ceil(windowMs / bucketMs);
    /** @type {Map<string, ClientWindow>} */
    this.clients = new Map();
  }

  /**
   * Record a request and report whether it is permitted.
   *
   * @param {string} key client identifier, normally the IP
   * @returns {{ allowed: boolean, count: number, remaining: number, resetMs: number }}
   */
  hit(key) {
    const nowMs = this.now();
    const currentBucket = Math.floor(nowMs / this.bucketMs);
    const oldestBucket = currentBucket - this.bucketsPerWindow + 1;

    let client = this.clients.get(key);
    if (!client) {
      client = { buckets: new Map(), lastSeen: nowMs };
      this.clients.set(key, client);
    }
    client.lastSeen = nowMs;

    // Age out buckets that have slid past the window.
    for (const bucket of client.buckets.keys()) {
      if (bucket < oldestBucket) client.buckets.delete(bucket);
    }

    let count = 0;
    for (const c of client.buckets.values()) count += c;

    // `resetMs` is when the OLDEST retained bucket expires — the moment the
    // caller's budget actually frees up, not a flat window length.
    const earliest = client.buckets.size > 0 ? Math.min(...client.buckets.keys()) : currentBucket;
    const resetMs = Math.max(0, (earliest + this.bucketsPerWindow) * this.bucketMs - nowMs);

    if (count >= this.max) {
      return { allowed: false, count, remaining: 0, resetMs };
    }

    client.buckets.set(currentBucket, (client.buckets.get(currentBucket) ?? 0) + 1);
    return {
      allowed: true,
      count: count + 1,
      remaining: Math.max(0, this.max - (count + 1)),
      resetMs,
    };
  }

  /**
   * Drop clients that have been silent for longer than a full window, so the
   * map does not grow without bound across a long-running container.
   *
   * @returns {number} evicted client count
   */
  sweep() {
    const cutoff = this.now() - this.windowMs * 2;
    let evicted = 0;
    for (const [key, client] of this.clients) {
      if (client.lastSeen < cutoff) {
        this.clients.delete(key);
        evicted += 1;
      }
    }
    return evicted;
  }

  /** @returns {number} tracked client count */
  get size() {
    return this.clients.size;
  }
}

/** Paths that must never be throttled. */
const EXEMPT_PREFIXES = ['/health', config.observability.metricsPath];

/**
 * Build the rate-limiting middleware.
 *
 * @param {{ onReject?: (key: string) => void }} [hooks] metrics callback
 * @returns {import('express').RequestHandler}
 */
export function createRateLimiter(hooks = {}) {
  const counter = new SlidingWindowCounter({
    max: config.rateLimit.max,
    windowMs: config.rateLimit.windowMs,
    bucketMs: config.rateLimit.bucketMs,
  });

  // Unref'd: a housekeeping timer must never be the reason the process stays up.
  const sweeper = setInterval(() => {
    const evicted = counter.sweep();
    if (evicted > 0) log.debug({ evicted, tracked: counter.size }, 'swept idle rate-limit clients');
  }, config.rateLimit.windowMs);
  if (typeof sweeper.unref === 'function') sweeper.unref();

  return (req, res, next) => {
    if (EXEMPT_PREFIXES.some((p) => req.path.startsWith(p))) return next();

    // `req.ip` honours `trust proxy`, so this is the real client behind NGINX.
    const key = req.ip ?? 'unknown';
    const { allowed, remaining, resetMs } = counter.hit(key);

    res.setHeader('RateLimit-Limit', String(config.rateLimit.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(resetMs / 1000)));

    if (allowed) return next();

    const retryAfterSeconds = Math.max(1, Math.ceil(resetMs / 1000));
    hooks.onReject?.(key);
    log.warn({ ip: key, path: req.path, retryAfterSeconds }, 'rate limit exceeded');

    return next(
      new RateLimitError(
        `Rate limit of ${config.rateLimit.max} requests per ` +
          `${config.rateLimit.windowMs / 1000} seconds exceeded for this client`,
        retryAfterSeconds,
      ),
    );
  };
}

export default createRateLimiter;
