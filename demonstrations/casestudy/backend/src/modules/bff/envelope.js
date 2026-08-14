// @ts-check
/**
 * The response envelope (LLD 12.3).
 *
 * Every successful response is `{ meta, data }`. `meta` carries the As-Of date
 * and freshness on EVERY endpoint, so no client can consume portfolio data
 * without having seen its freshness state. That makes BRD FR-35 a property of
 * the contract rather than a UI behaviour.
 *
 * There is deliberately no `GET /freshness` endpoint (LLD 14.3): it would
 * create a race in which a client reads CURRENT, then fetches holdings after
 * the batch flipped to STALE, and labels stale data as current.
 *
 * @module modules/bff/envelope
 */

import * as freshness from '../freshness/index.js';
import { NoDataLoadedError } from '../../shared/errors/index.js';

/**
 * ISO 8601 with the local offset, e.g. `2026-08-13T09:14:22+05:30`.
 *
 * `toISOString()` would emit UTC with a `Z`, which is correct but reads as the
 * wrong day to an operator in IST looking at an early-morning batch window.
 *
 * @param {Date} date
 * @returns {string}
 */
export function toOffsetIso(date) {
  const pad = (/** @type {number} */ n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const offset = `${sign}${pad(offsetMinutes / 60)}:${pad(offsetMinutes % 60)}`;

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset}`
  );
}

/**
 * Build `meta` from current system state.
 *
 * Throws 503 before the first successful run. That is the honest answer to the
 * cold-start condition: there is no As-Of date to report, and inventing one
 * would be the silent-staleness failure FR-35 forbids.
 *
 * @param {import('pg').Pool | import('pg').PoolClient} db
 * @returns {Promise<{ asOfDate: string, freshness: 'CURRENT'|'STALE', generatedAt: string }>}
 */
export async function buildMeta(db) {
  const state = await freshness.current(db);

  if (!state.asOfDate) {
    throw new NoDataLoadedError();
  }

  return {
    asOfDate: state.asOfDate,
    freshness: state.freshness,
    generatedAt: toOffsetIso(new Date()),
  };
}

/**
 * Wrap a payload in the envelope.
 *
 * @template T
 * @template {{ asOfDate: string, freshness: string, generatedAt: string }} M
 * @param {M} meta
 * @param {T} data
 * @returns {{ meta: M, data: T }}
 */
export function envelope(meta, data) {
  return { meta, data };
}
