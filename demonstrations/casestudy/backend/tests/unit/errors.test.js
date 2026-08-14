// @ts-check
/**
 * The error taxonomy and its RFC 9457 rendering (LLD 16, 27).
 *
 * WHY THIS IS WORTH TESTING. The contract declares `additionalProperties: false`
 * on `Problem`, so any extra member makes the response fail its own validator —
 * and the failure surfaces as a 500 replacing the error the customer was
 * supposed to see. The `errorCode` pattern is likewise enforced by the
 * contract. Both are the kind of thing that looks right until a client parses it.
 */

import { describe, it, expect } from 'vitest';

import {
  AppError,
  ERROR_CODES,
  InvalidCredentialsError,
  InvalidDateRangeError,
  NoDataLoadedError,
  NoSessionError,
  NotFoundError,
  RateLimitError,
  SessionExpiredError,
  ValidationError,
  toProblem,
} from '../../src/shared/errors/index.js';

const CONTEXT = {
  instance: '/api/v1/holdings',
  traceId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
};

/** Exactly the member names the contract's `Problem` schema permits. */
const ALLOWED_MEMBERS = new Set([
  'type',
  'title',
  'status',
  'detail',
  'instance',
  'errorCode',
  'traceId',
]);

describe('the error code catalogue', () => {
  it('every code matches the contract pattern', () => {
    // `^PG-[A-Z]{3,4}-[0-9]{3}-[0-9]{2}$` — copied from openapi.yaml.
    for (const code of Object.values(ERROR_CODES)) {
      expect(code).toMatch(/^PG-[A-Z]{3,4}-[0-9]{3}-[0-9]{2}$/);
    }
  });

  it('the status embedded in each code matches the status it is raised with', () => {
    // A code that says 404 on a 500 response is worse than no code at all: it
    // is the identifier clients branch on.
    const cases = [
      [new InvalidCredentialsError(), 401],
      [new NoSessionError(), 401],
      [new SessionExpiredError(5), 401],
      [new ValidationError('bad'), 400],
      [new InvalidDateRangeError('bad range'), 400],
      [new NotFoundError('nope'), 404],
      [new NoDataLoadedError(), 503],
    ];

    for (const [error, status] of cases) {
      const embedded = Number(/** @type {AppError} */ (error).errorCode.split('-')[2]);
      expect(embedded, /** @type {AppError} */ (error).errorCode).toBe(status);
      expect(/** @type {AppError} */ (error).status).toBe(status);
    }
  });

  it('codes are unique', () => {
    const values = Object.values(ERROR_CODES);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('toProblem produces a contract-shaped document', () => {
  it('emits no member outside the permitted set', () => {
    // `additionalProperties: false` means one stray field turns a clean 404
    // into a 500 from the response validator.
    for (const error of [
      new InvalidCredentialsError(),
      new NotFoundError('ISIN not held'),
      new NoDataLoadedError(),
      new InvalidDateRangeError('from is after to'),
    ]) {
      const { body } = toProblem(error, CONTEXT);
      for (const key of Object.keys(body)) {
        expect(ALLOWED_MEMBERS.has(key), `unexpected member "${key}"`).toBe(true);
      }
    }
  });

  it('always carries the five required members', () => {
    const { body } = toProblem(new NotFoundError('nope'), CONTEXT);

    for (const required of ['type', 'title', 'status', 'errorCode', 'traceId']) {
      expect(body[required], required).toBeTruthy();
    }
    expect(body['type']).toMatch(/^https:\/\//);
    expect(body['traceId']).toBe(CONTEXT.traceId);
    expect(body['instance']).toBe(CONTEXT.instance);
  });

  it('omits `detail` rather than sending it as null', () => {
    // The contract types `detail` as a string. `null` is not a string, and an
    // explicit null would fail validation where absence is legal.
    const { body } = toProblem(new AppError({
      errorCode: ERROR_CODES.INTERNAL,
      title: 'No detail here',
      status: 500,
      typeSlug: 'internal-error',
    }), CONTEXT);

    expect('detail' in body).toBe(false);
  });

  it('distinguishes "never signed in" from "signed in and idled out"', () => {
    // The SPA branches on exactly this to decide whether to say anything on the
    // login page. Telling someone who simply typed the URL that their session
    // expired is a small lie the interceptor would otherwise tell.
    expect(toProblem(new NoSessionError(), CONTEXT).body['errorCode']).toBe(
      ERROR_CODES.NO_SESSION,
    );
    expect(toProblem(new SessionExpiredError(5), CONTEXT).body['errorCode']).toBe(
      ERROR_CODES.SESSION_EXPIRED,
    );
  });
});

describe('unexpected errors are contained', () => {
  it('a plain Error becomes a 500 with its message suppressed', () => {
    // An unexpected message may carry a SQL fragment or a filesystem path.
    const { status, body } = toProblem(
      new Error('relation "app_user" does not exist at /app/src/modules/bff/auth.js:88'),
      CONTEXT,
    );

    expect(status).toBe(500);
    expect(body['errorCode']).toBe(ERROR_CODES.INTERNAL);
    expect(String(body['detail'])).not.toContain('app_user');
    expect(String(body['detail'])).toContain('traceId');
  });

  it('exposes the real message only when explicitly asked to', () => {
    const { body } = toProblem(new Error('boom'), { ...CONTEXT, exposeInternal: true });
    expect(body['detail']).toBe('boom');
  });

  it('a non-Error thrown value still yields a valid problem document', () => {
    // `throw 'oops'` is legal JavaScript and must not crash the error handler.
    const { status, body } = toProblem('oops', CONTEXT);

    expect(status).toBe(500);
    expect(body['errorCode']).toBe(ERROR_CODES.INTERNAL);
    for (const key of Object.keys(body)) {
      expect(ALLOWED_MEMBERS.has(key)).toBe(true);
    }
  });
});

describe('rate limiting stays outside the contract body', () => {
  it('carries the retry hint beside the body, never inside it', () => {
    // 429 is a platform policy, not part of the resource model. The hint
    // travels as a `Retry-After` HEADER; putting `retryAfterSeconds` in the
    // body would violate `additionalProperties: false`.
    const { status, body, retryAfterSeconds } = toProblem(
      new RateLimitError('Rate limit exceeded', 42),
      CONTEXT,
    );

    expect(status).toBe(429);
    expect(retryAfterSeconds).toBe(42);
    expect('retryAfterSeconds' in body).toBe(false);
    for (const key of Object.keys(body)) {
      expect(ALLOWED_MEMBERS.has(key)).toBe(true);
    }
  });

  it('reports no retry hint for anything that is not a rate limit', () => {
    expect(toProblem(new NotFoundError('nope'), CONTEXT).retryAfterSeconds).toBeUndefined();
  });
});
