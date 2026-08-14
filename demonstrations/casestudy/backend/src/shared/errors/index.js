// @ts-check
/**
 * Exception taxonomy and RFC 9457 problem mapping (LLD 16, 27).
 *
 * The wire shape is fixed by `openapi.yaml`:
 *
 *   required            type, title, status, errorCode, traceId
 *   optional            detail, instance
 *   additionalProperties FALSE
 *
 * That last line is why nothing here attaches ad-hoc extension members: with
 * response validation enabled (LLD 4.5) an extra field is a hard failure, which
 * is exactly the drift-detection the gate exists to provide. `Retry-After`
 * therefore travels as a HEADER, not as a body member.
 *
 * `errorCode` is the stable identifier clients branch on. `type` and `title`
 * are for humans.
 *
 * @module shared/errors
 */

/**
 * The catalogue. Format `PG-<DOMAIN>-<HTTP STATUS>-<SEQUENCE>`, matching the
 * contract's pattern exactly.
 */
export const ERROR_CODES = /** @type {const} */ ({
  INVALID_CREDENTIALS: 'PG-AUTH-401-01',
  NO_SESSION: 'PG-AUTH-401-02',
  SESSION_EXPIRED: 'PG-AUTH-401-03',
  VALIDATION: 'PG-VAL-400-01',
  INVALID_DATE_RANGE: 'PG-VAL-400-02',
  NOT_FOUND: 'PG-RES-404-01',
  INTERNAL: 'PG-SRV-500-01',
  NO_DATA_LOADED: 'PG-SRV-503-01',
});

/** Problem type URIs, derived from the code so the two cannot drift apart. */
const TYPE_BASE = 'https://portgate.internal/problems';

/**
 * Base class for every error PortGate raises deliberately. Anything that is NOT
 * an `AppError` is treated as a bug: reported as 500 with its detail suppressed.
 */
export class AppError extends Error {
  /**
   * @param {object} params
   * @param {string} params.errorCode from ERROR_CODES
   * @param {string} params.title short, stable, human summary
   * @param {number} params.status
   * @param {string} [params.detail] occurrence-specific explanation
   * @param {string} [params.typeSlug] URI slug; defaults to the lower-cased code
   * @param {unknown} [params.cause]
   */
  constructor({ errorCode, title, status, detail, typeSlug, cause }) {
    super(detail ?? title, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.errorCode = errorCode;
    this.title = title;
    this.status = status;
    this.detail = detail;
    this.typeSlug = typeSlug ?? errorCode.toLowerCase();
    Error.captureStackTrace?.(this, new.target);
  }
}

/** 400 — the request is malformed or fails schema validation. */
export class ValidationError extends AppError {
  /**
   * @param {string} detail
   * @param {string} [errorCode]
   */
  constructor(detail, errorCode = ERROR_CODES.VALIDATION) {
    super({ errorCode, title: 'Request validation failed', status: 400, detail, typeSlug: 'validation-failed' });
  }
}

/** 400 — `from` is later than `to` on the trend window. */
export class InvalidDateRangeError extends AppError {
  /** @param {string} detail */
  constructor(detail) {
    super({
      errorCode: ERROR_CODES.INVALID_DATE_RANGE,
      title: 'Invalid date range',
      status: 400,
      detail,
      typeSlug: 'invalid-date-range',
    });
  }
}

/** 401 — credentials rejected. */
export class InvalidCredentialsError extends AppError {
  constructor() {
    super({
      errorCode: ERROR_CODES.INVALID_CREDENTIALS,
      title: 'Invalid credentials',
      status: 401,
      // Deliberately does NOT say which of the two was wrong. Distinguishing
      // them turns the login form into a username oracle.
      detail: 'The username or password supplied is not valid.',
      typeSlug: 'invalid-credentials',
    });
  }
}

/** 401 — no session cookie at all. */
export class NoSessionError extends AppError {
  constructor() {
    super({
      errorCode: ERROR_CODES.NO_SESSION,
      title: 'No active session',
      status: 401,
      detail: 'Authentication is required to access this resource.',
      typeSlug: 'no-session',
    });
  }
}

/** 401 — the session existed but idled out (BRD NFR-08). */
export class SessionExpiredError extends AppError {
  /** @param {number} idleMinutes */
  constructor(idleMinutes) {
    super({
      errorCode: ERROR_CODES.SESSION_EXPIRED,
      title: 'Session expired',
      status: 401,
      detail: `The session ended after ${idleMinutes} minutes of inactivity.`,
      typeSlug: 'session-expired',
    });
  }
}

/** 404 — the resource does not exist for this customer. */
export class NotFoundError extends AppError {
  /** @param {string} detail */
  constructor(detail = 'Resource not found.') {
    super({ errorCode: ERROR_CODES.NOT_FOUND, title: 'Not found', status: 404, detail, typeSlug: 'not-found' });
  }
}

/**
 * 503 — no successful batch run has published data yet (the cold-start
 * condition in LLD 6.16), or a dependency the request needs is unreachable.
 *
 * Distinct from 500: the service is correct, the data is simply not there.
 */
export class NoDataLoadedError extends AppError {
  /** @param {string} [detail] */
  constructor(detail = 'No successful daily load has completed yet. Contact Operations.') {
    super({
      errorCode: ERROR_CODES.NO_DATA_LOADED,
      title: 'No data loaded',
      status: 503,
      detail,
      typeSlug: 'no-data-loaded',
    });
  }
}

/**
 * 429 — the client exceeded the rolling request budget.
 *
 * Not declared in the contract: rate limiting is a platform policy applied in
 * front of the API, not part of the customer-facing resource model. The retry
 * hint travels as a `Retry-After` header so the body stays contract-shaped.
 */
export class RateLimitError extends AppError {
  /**
   * @param {string} detail
   * @param {number} retryAfterSeconds
   */
  constructor(detail, retryAfterSeconds) {
    super({
      errorCode: ERROR_CODES.VALIDATION,
      title: 'Too many requests',
      status: 429,
      detail,
      typeSlug: 'rate-limit-exceeded',
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Raised inside the batch. Never reaches the HTTP boundary. */
export class BatchError extends AppError {
  /**
   * @param {string} stage stage name from LLD 23.1
   * @param {string} detail
   * @param {unknown} [cause]
   */
  constructor(stage, detail, cause) {
    super({
      errorCode: ERROR_CODES.INTERNAL,
      title: 'Batch stage failed',
      status: 500,
      detail,
      typeSlug: 'batch-failed',
      cause,
    });
    this.stage = stage;
  }
}

/**
 * Convert any thrown value into an RFC 9457 problem document matching the
 * contract exactly.
 *
 * @param {unknown} err
 * @param {{ instance: string, traceId: string, exposeInternal?: boolean }} context
 * @returns {{ status: number, body: Record<string, unknown>, retryAfterSeconds?: number }}
 */
export function toProblem(err, context) {
  const isApp = err instanceof AppError;

  const status = isApp ? err.status : 500;
  const errorCode = isApp ? err.errorCode : ERROR_CODES.INTERNAL;
  const title = isApp ? err.title : 'Internal server error';
  const typeSlug = isApp ? err.typeSlug : 'internal-error';

  // An unexpected error's message may carry a query fragment or a file path. It
  // is logged in full, never returned outside development.
  const detail = isApp
    ? err.detail
    : context.exposeInternal && err instanceof Error
      ? err.message
      : 'An unexpected error occurred. Quote the traceId when reporting this.';

  /** @type {Record<string, unknown>} */
  const body = {
    type: `${TYPE_BASE}/${typeSlug}`,
    title,
    status,
    instance: context.instance,
    errorCode,
    traceId: context.traceId,
  };

  // `detail` is optional in the contract; omitted rather than sent as null.
  if (detail) body.detail = detail;

  return {
    status,
    body,
    retryAfterSeconds: err instanceof RateLimitError ? err.retryAfterSeconds : undefined,
  };
}
