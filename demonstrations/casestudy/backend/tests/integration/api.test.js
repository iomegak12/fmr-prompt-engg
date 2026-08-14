// @ts-check
/**
 * API integration tests (LLD 14, 16; plan Phase 10).
 *
 * These run against a RUNNING stack and are not part of `npm test`:
 *
 *     docker compose up -d
 *     docker compose run --rm batch
 *     npm run test:integration
 *
 * THEY FAIL LOUDLY WHEN THE STACK IS ABSENT rather than skipping. A suite that
 * silently skips reads as a suite that passed, and that is exactly how a
 * vacuous green build happens.
 *
 * Everything here goes over HTTP with a real cookie jar, so it exercises the
 * session store, the contract validator and the error handler together — the
 * parts that unit tests deliberately cut out.
 */

import { describe, it, expect, beforeAll } from 'vitest';

const BASE = process.env.PORTGATE_BASE_URL ?? 'http://localhost:8787/api/v1';
const ROOT = BASE.replace(/\/api\/v1$/, '');
const USERNAME = process.env.PORTGATE_TEST_USER ?? 'rohan.mehta';
const PASSWORD = process.env.PORTGATE_TEST_PASSWORD ?? 'Portgate@123';

/** Cookie jar. One session shared across the read-only assertions. */
let cookie = '';

/**
 * @param {string} path
 * @param {RequestInit & { auth?: boolean }} [options]
 * @returns {Promise<{ status: number, headers: Headers, body: any }>}
 */
async function call(path, options = {}) {
  const { auth = true, headers, ...rest } = options;
  const response = await fetch(`${BASE}${path}`, {
    ...rest,
    headers: {
      ...(auth && cookie ? { cookie } : {}),
      ...headers,
    },
    redirect: 'manual',
  });

  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];

  const contentType = response.headers.get('content-type') ?? '';
  const body = contentType.includes('json')
    ? await response.json()
    : await response.text();

  return { status: response.status, headers: response.headers, body };
}

/** Every endpoint that returns the `{ meta, data }` envelope. */
const ENVELOPE_ENDPOINTS = [
  '/dashboard',
  '/portfolio/summary',
  '/holdings',
  '/allocations/asset-class',
  '/allocations/sector',
  '/movers',
  '/snapshots',
];

beforeAll(async () => {
  let reachable = false;
  try {
    const probe = await fetch(`${ROOT}/health`);
    reachable = probe.ok;
  } catch {
    reachable = false;
  }

  if (!reachable) {
    throw new Error(
      `PortGate is not reachable at ${ROOT}. Start it with "docker compose up -d" ` +
        `and load data with "docker compose run --rm batch" before running the ` +
        `integration suite, or point PORTGATE_BASE_URL elsewhere.`,
    );
  }
});

// ---------------------------------------------------------------------------
// Authentication (LLD 13)
// ---------------------------------------------------------------------------

describe('authentication', () => {
  it('refuses an unauthenticated read with PG-AUTH-401-02', async () => {
    cookie = '';
    const { status, body } = await call('/holdings', { auth: false });

    expect(status).toBe(401);
    expect(body.errorCode).toBe('PG-AUTH-401-02');
    // "no session" and "session expired" are different situations for the
    // person reading the login page.
    expect(body.errorCode).not.toBe('PG-AUTH-401-03');
  });

  it('rejects a wrong password with PG-AUTH-401-01 and no username oracle', async () => {
    const wrongPassword = await call('/auth/login', {
      auth: false,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: USERNAME, password: 'definitely-not-it' }),
    });

    const noSuchUser = await call('/auth/login', {
      auth: false,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'nobody.here', password: 'definitely-not-it' }),
    });

    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.errorCode).toBe('PG-AUTH-401-01');
    // Identical response for a missing user: the login form must not be usable
    // to enumerate accounts (LLD 13.1).
    expect(noSuchUser.status).toBe(401);
    expect(noSuchUser.body.errorCode).toBe(wrongPassword.body.errorCode);
    expect(noSuchUser.body.detail).toBe(wrongPassword.body.detail);
  });

  it('rejects a malformed login body with a 400, not a 500', async () => {
    const { status, body } = await call('/auth/login', {
      auth: false,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: USERNAME }),
    });

    expect(status).toBe(400);
    expect(String(body.errorCode)).toMatch(/^PG-VAL-400-/);
  });

  it('signs in and returns the server-owned idle window', async () => {
    cookie = '';
    const { status, body, headers } = await call('/auth/login', {
      auth: false,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
    });

    expect(status).toBe(200);
    expect(body.data.customerName).toBeTruthy();
    // Supplied so no client hardcodes five minutes (LLD 13.3).
    expect(body.data.idleTimeoutSeconds).toBeGreaterThan(0);

    const setCookie = headers.get('set-cookie') ?? '';
    // The SPA never reads the cookie; it must be unreadable to script.
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).toContain('samesite=strict');
  });

  it('serves the session without extending it (LLD 13.2)', async () => {
    const { status, body } = await call('/auth/session');

    expect(status).toBe(200);
    expect(body.data.customerName).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// The envelope (LLD 12.3)
// ---------------------------------------------------------------------------

describe('every successful response carries the freshness envelope', () => {
  it.each(ENVELOPE_ENDPOINTS)('%s returns { meta, data }', async (path) => {
    const { status, body } = await call(path);

    expect(status).toBe(200);
    // Exactly two members: `additionalProperties: false` in the contract.
    expect(Object.keys(body).sort()).toEqual(['data', 'meta']);
    expect(Object.keys(body.meta).sort()).toEqual(['asOfDate', 'freshness', 'generatedAt']);
    expect(body.meta.asOfDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(['CURRENT', 'STALE']).toContain(body.meta.freshness);
  });

  it('reports one As-Of date consistently across every endpoint', async () => {
    // Quantities and prices are aligned to a single date (BRD DR-16). Two
    // endpoints disagreeing would mean the screen mixes two business days.
    const results = await Promise.all(ENVELOPE_ENDPOINTS.map((p) => call(p)));
    const dates = new Set(results.map((r) => r.body.meta.asOfDate));

    expect(dates.size).toBe(1);
  });

  it('exposes no `GET /freshness` endpoint (LLD 14.3)', async () => {
    // Its existence would let a client read CURRENT, have the batch flip to
    // STALE, then fetch holdings and label stale data as current.
    const { status } = await call('/freshness');
    expect(status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Money representation (LLD 12.4, MC-01/MC-02)
// ---------------------------------------------------------------------------

describe('money crosses the wire as pre-rounded strings', () => {
  it('summary figures are 2dp strings, never JSON numbers', async () => {
    const { body } = await call('/portfolio/summary');

    for (const field of [
      'totalCurrentValue',
      'totalInvestedCost',
      'totalUnrealisedPnlAmount',
    ]) {
      // A JSON number would become an IEEE-754 double in every client.
      expect(typeof body.data[field], field).toBe('string');
      expect(body.data[field]).toMatch(/^-?\d+\.\d{2}$/);
    }
    expect(typeof body.data.holdingCount).toBe('number');
  });

  it('a price-unavailable holding reports null, never zero', async () => {
    const { body } = await call('/holdings');
    const rows = body.data.groups.flatMap((/** @type {any} */ g) => g.holdings);
    const unpriced = rows.filter((/** @type {any} */ h) => !h.priceAvailable);

    for (const holding of unpriced) {
      // `0.00` would assert a value the system does not have (BR-12).
      expect(holding.currentValue).toBeNull();
      expect(holding.unrealisedPnlAmount).toBeNull();
      expect(holding.quantity).toMatch(/^\d+\.\d{4}$/);
    }
  });

  it('allocation percentages are strings the client prints verbatim', async () => {
    const { body } = await call('/allocations/sector');

    for (const slice of body.data.slices) {
      expect(typeof slice.percent).toBe('string');
      expect(slice.percent).toMatch(/^-?\d+\.\d{2}$/);
    }
  });
});

// ---------------------------------------------------------------------------
// TC-API-03 — the aggregate introduces no figure of its own (LLD 14.1)
// ---------------------------------------------------------------------------

describe('TC-API-03 — the dashboard aggregate adds nothing', () => {
  it('is byte-identical to the generic resources it composes', async () => {
    // The aggregate exists for latency, not for content. If it could differ, a
    // Phase 2 mobile client built on the generic resources would show different
    // numbers from the web app for the same account and date.
    const dashboard = (await call('/dashboard')).body;

    const [summary, holdings, assetAllocation, sectorAllocation, movers, snapshots] =
      await Promise.all([
        call('/portfolio/summary'),
        call('/holdings'),
        call('/allocations/asset-class'),
        call('/allocations/sector'),
        call('/movers'),
        call('/snapshots'),
      ]);

    const sections = /** @type {const} */ ([
      ['summary', dashboard.data.summary, summary.body.data],
      ['holdings', dashboard.data.holdings.groups, holdings.body.data.groups],
      ['assetAllocation', dashboard.data.assetAllocation, assetAllocation.body.data],
      ['sectorAllocation', dashboard.data.sectorAllocation, sectorAllocation.body.data],
      ['movers', dashboard.data.movers, movers.body.data],
      ['trend', dashboard.data.trend, snapshots.body.data],
    ]);

    for (const [name, fromAggregate, fromResource] of sections) {
      expect(JSON.stringify(fromAggregate), name).toBe(JSON.stringify(fromResource));
    }
  });
});

// ---------------------------------------------------------------------------
// Errors (LLD 16)
// ---------------------------------------------------------------------------

describe('errors are RFC 9457 problem documents', () => {
  /** The only members the contract permits. */
  const ALLOWED = new Set(['type', 'title', 'status', 'detail', 'instance', 'errorCode', 'traceId']);

  it('an unheld ISIN is a 404 with PG-RES-404-01', async () => {
    const { status, body, headers } = await call('/holdings/INE000000001');

    expect(status).toBe(404);
    expect(headers.get('content-type')).toContain('application/problem+json');
    expect(body.errorCode).toBe('PG-RES-404-01');
    for (const key of Object.keys(body)) {
      expect(ALLOWED.has(key), `unexpected member "${key}"`).toBe(true);
    }
  });

  it('an inverted date range is a 400 with PG-VAL-400-02', async () => {
    const { status, body } = await call('/snapshots?from=2026-08-14&to=2026-01-01');

    expect(status).toBe(400);
    expect(body.errorCode).toBe('PG-VAL-400-02');
  });

  it('traceId is a UUID, so it can be quoted and searched', async () => {
    // The contract declares `format: uuid`. A raw 32-hex OpenTelemetry trace id
    // carries the same bits and fails validation.
    const { body } = await call('/holdings/INE000000001');

    expect(body.traceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});

// ---------------------------------------------------------------------------
// CSV export (BRD FR-29, FR-30)
// ---------------------------------------------------------------------------

describe('CSV export', () => {
  it('is self-describing and matches the JSON figures exactly', async () => {
    const { status, headers, body } = await call('/exports/holdings.csv');
    const asOfDate = headers.get('x-portgate-as-of');

    expect(status).toBe(200);
    expect(headers.get('content-type')).toContain('text/csv');
    // A file sitting in a downloads folder for a week must still say what it is.
    expect(headers.get('content-disposition')).toContain(String(asOfDate));

    const lines = String(body).split('\n');
    expect(lines[0]).toContain('PortGate Holdings Export');
    expect(lines[1]).toContain(String(asOfDate));

    // The export and the screen cannot disagree: both carry the same
    // pre-rounded strings, so a spot check is a string comparison.
    const detail = (await call('/holdings')).body.data.groups
      .flatMap((/** @type {any} */ g) => g.holdings)
      .find((/** @type {any} */ h) => h.priceAvailable);

    const row = lines.find((l) => l.includes(detail.isin));
    expect(row, `no CSV row for ${detail.isin}`).toBeTruthy();
    expect(String(row)).toContain(detail.currentValue);
  });
});

// ---------------------------------------------------------------------------
// Platform endpoints (organisation policy)
// ---------------------------------------------------------------------------

describe('platform endpoints', () => {
  it('exposes liveness and readiness separately', async () => {
    const live = await fetch(`${ROOT}/health`);
    const ready = await fetch(`${ROOT}/health/ready`);

    expect(live.status).toBe(200);
    // Readiness checks Postgres and the migration ledger; liveness must not,
    // or a database blip would have the orchestrator restart a healthy process.
    expect(ready.status).toBe(200);
  });

  it('serves the contract and Swagger UI unauthenticated', async () => {
    const spec = await fetch(`${ROOT}/openapi.json`);
    const docs = await fetch(`${ROOT}/docs/`);

    expect(spec.status).toBe(200);
    const contract = /** @type {{ openapi: string }} */ (await spec.json());
    expect(contract.openapi).toMatch(/^3\./);
    expect(docs.status).toBe(200);
  });

  it('exposes Prometheus metrics', async () => {
    const metrics = await fetch(`${ROOT}/metrics`);
    const text = await metrics.text();

    expect(metrics.status).toBe(200);
    expect(text).toContain('http_request_duration_seconds');
  });
});

// ---------------------------------------------------------------------------
// Logout — last, because it ends the shared session
// ---------------------------------------------------------------------------

describe('logout', () => {
  it('destroys the session server-side', async () => {
    const out = await call('/auth/logout', { method: 'POST' });
    expect(out.status).toBe(204);

    // The cookie may still be presented; what matters is that it no longer works.
    const after = await call('/holdings');
    expect(after.status).toBe(401);
  });

  it('is idempotent within a session', async () => {
    const again = await call('/auth/logout', { method: 'POST' });
    expect(again.status).toBe(204);
  });
});
