// @ts-check
/**
 * Exception taxonomy and RFC 9457 problem mapping (LLD 27).
 *
 * Every error leaving the HTTP boundary is `application/problem+json`. The
 * taxonomy exists so a handler throws a meaningful type and the boundary — not
 * the handler — decides the status code and the wire shape. That keeps the
 * status/shape decision in exactly one place, which is what makes the OpenAPI
 * response validator in LLD 4.5 able to police it.
 *
 * @module shared/errors
 */

/**
 * Base class for every error PortGate raises deliberately.
 * Anything that is NOT an `AppError` is treated as a bug and reported as 500
 * with its detail suppressed.
 */
export class AppError extends Error {
  /**
   * @param {object} params
   * @param {string} params.code stable machine-readable code (EC-nn family)
   * @param {string} params.title short human summary
   * @param {number} params.status HTTP status
   * @param {string} [params.detail] instance-specific explanation
   * @param {Record<string, unknown>} [params.extensions] extra problem members
   * @param {unknown} [params.cause]
   */
  constructor({ code, title, status, detail, extensions, cause }) {
    super(detail ?? title, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
    this.title = title;
    this.status = status;
    this.detail = detail;
    this.extensions = extensions ?? {};
    Error.captureStackTrace?.(this, new.target);
  }
}

/** 400 — the request itself is malformed or fails schema validation. */
export class ValidationError extends AppError {
  /**
   * @param {string} detail
   * @param {Record<string, unknown>} [extensions]
   */
  constructor(detail, extensions) {
    super({ code: 'EC-VALIDATION', title: 'Request validation failed', status: 400, detail, extensions });
  }
}

/** 401 — no valid session. */
export class UnauthorizedError extends AppError {
  /** @param {string} [detail] */
  constructor(detail = 'Authentication is required') {
    super({ code: 'EC-UNAUTHORIZED', title: 'Unauthorized', status: 401, detail });
  }
}

/** 403 — authenticated, but not permitted to see this resource. */
export class ForbiddenError extends AppError {
  /** @param {string} [detail] */
  constructor(detail = 'Access to this resource is not permitted') {
    super({ code: 'EC-FORBIDDEN', title: 'Forbidden', status: 403, detail });
  }
}

/** 404 — the resource does not exist for this customer. */
export class NotFoundError extends AppError {
  /** @param {string} [detail] */
  constructor(detail = 'Resource not found') {
    super({ code: 'EC-NOT-FOUND', title: 'Not Found', status: 404, detail });
  }
}

/** 429 — the client exceeded the rolling request budget. */
export class RateLimitError extends AppError {
  /**
   * @param {string} detail
   * @param {number} retryAfterSeconds
   */
  constructor(detail, retryAfterSeconds) {
    super({
      code: 'EC-RATE-LIMIT',
      title: 'Too Many Requests',
      status: 429,
      detail,
      extensions: { retryAfterSeconds },
    });
  }
}

/**
 * 503 — no successful batch run has published data yet, or the dependency the
 * request needs is unreachable. Distinct from 500: the service is correct, the
 * data is simply not there yet (the cold-start condition in LLD 6.16).
 */
export class DataUnavailableError extends AppError {
  /** @param {string} [detail] */
  constructor(detail = 'No published portfolio data is available') {
    super({ code: 'EC-DATA-UNAVAILABLE', title: 'Service Unavailable', status: 503, detail });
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
    super({ code: 'EC-BATCH', title: 'Batch stage failed', status: 500, detail, extensions: { stage }, cause });
    this.stage = stage;
  }
}

/**
 * Convert any thrown value into an RFC 9457 problem document.
 *
 * @param {unknown} err
 * @param {{ instance: string, traceId?: string, exposeInternal?: boolean }} context
 * @returns {{ status: number, body: Record<string, unknown> }}
 */
export function toProblem(err, context) {
  const isApp = err instanceof AppError;

  const status = isApp ? err.status : 500;
  const code = isApp ? err.code : 'EC-INTERNAL';
  const title = isApp ? err.title : 'Internal Server Error';

  // An unexpected error's message may carry a query fragment or a file path.
  // It is logged in full, never returned.
  const detail = isApp
    ? err.detail
    : context.exposeInternal && err instanceof Error
      ? err.message
      : 'An unexpected error occurred. Quote the traceId when reporting this.';

  return {
    status,
    body: {
      type: `https://portgate.internal/problems/${code.toLowerCase()}`,
      title,
      status,
      detail,
      instance: context.instance,
      code,
      traceId: context.traceId,
      ...(isApp ? err.extensions : {}),
    },
  };
}
