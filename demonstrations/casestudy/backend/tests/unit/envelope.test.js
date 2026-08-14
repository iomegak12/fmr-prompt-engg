// @ts-check
/**
 * The response envelope (LLD 12.3, 14.3).
 *
 * `meta` rides on EVERY successful response, which is what makes BRD FR-35 a
 * property of the contract rather than a UI behaviour: no client can consume
 * portfolio data without having been handed its freshness alongside.
 *
 * There is deliberately no `GET /freshness` endpoint. A client could read
 * CURRENT from it, the batch could flip to STALE, and the holdings fetched a
 * moment later would be labelled with the earlier answer.
 */

import { describe, it, expect } from 'vitest';

import { buildMeta, envelope, toOffsetIso } from '../../src/modules/bff/envelope.js';
import { NoDataLoadedError } from '../../src/shared/errors/index.js';

/**
 * A `pg`-shaped stub. Only `query` is used.
 *
 * @param {Array<Record<string, unknown>>} rows
 */
function fakeDb(rows) {
  return { query: async () => ({ rows }) };
}

describe('toOffsetIso', () => {
  it('emits the LOCAL offset, not UTC', () => {
    // `toISOString()` would be correct and unreadable: an operator in IST
    // looking at an 06:00 batch would see the previous day's 00:30Z and wonder
    // which run they were looking at.
    const stamped = toOffsetIso(new Date(2026, 7, 13, 9, 14, 22));

    expect(stamped).toMatch(/^2026-08-13T09:14:22[+-]\d{2}:\d{2}$/);
    expect(stamped.endsWith('Z')).toBe(false);
  });

  it('zero-pads every component', () => {
    expect(toOffsetIso(new Date(2026, 0, 5, 3, 4, 9))).toMatch(/^2026-01-05T03:04:09/);
  });

  it('round-trips back to the same instant', () => {
    const original = new Date(2026, 7, 13, 9, 14, 22);
    expect(new Date(toOffsetIso(original)).getTime()).toBe(original.getTime());
  });
});

describe('buildMeta', () => {
  it('returns the published date and freshness', async () => {
    const meta = await buildMeta(
      /** @type {any} */ (fakeDb([{ as_of_date: '2026-08-13', freshness: 'CURRENT' }])),
    );

    expect(meta.asOfDate).toBe('2026-08-13');
    expect(meta.freshness).toBe('CURRENT');
    expect(meta.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('carries STALE through untouched', async () => {
    // The server owns this determination (LLD 26.2). Nothing here re-derives
    // staleness by comparing the As-Of date to today — a Monday morning would
    // light that up for every customer after a perfectly healthy Friday load.
    const meta = await buildMeta(
      /** @type {any} */ (fakeDb([{ as_of_date: '2026-08-13', freshness: 'STALE' }])),
    );

    expect(meta.freshness).toBe('STALE');
    expect(meta.asOfDate).toBe('2026-08-13');
  });

  it('throws 503 at cold start rather than inventing an As-Of date', async () => {
    // Before the first successful run there IS no date to report. Substituting
    // today's would be exactly the silent staleness FR-35 exists to prevent.
    await expect(
      buildMeta(/** @type {any} */ (fakeDb([{ as_of_date: null, freshness: 'STALE' }]))),
    ).rejects.toBeInstanceOf(NoDataLoadedError);
  });

  it('throws 503 when the system_state row is missing entirely', async () => {
    await expect(buildMeta(/** @type {any} */ (fakeDb([])))).rejects.toBeInstanceOf(
      NoDataLoadedError,
    );
  });
});

describe('envelope', () => {
  it('wraps data under `data` and leaves meta alongside it', () => {
    const meta = { asOfDate: '2026-08-13', freshness: 'CURRENT', generatedAt: 'x' };
    const wrapped = envelope(meta, { totalCurrentValue: '100.00' });

    expect(Object.keys(wrapped).sort()).toEqual(['data', 'meta']);
    expect(wrapped.meta).toBe(meta);
    expect(wrapped.data).toEqual({ totalCurrentValue: '100.00' });
  });

  it('does not clone or coerce the payload', () => {
    // Money arrives as strings that were rounded exactly once, server-side. Any
    // transformation here is a second opportunity to get it wrong.
    const data = { totalCurrentValue: '4175029.35' };
    const wrapped = envelope({ asOfDate: 'x', freshness: 'CURRENT', generatedAt: 'y' }, data);

    expect(wrapped.data).toBe(data);
    expect(wrapped.data.totalCurrentValue).toBe('4175029.35');
  });
});
