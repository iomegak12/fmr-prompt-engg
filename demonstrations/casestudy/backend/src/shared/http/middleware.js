// @ts-check
/**
 * HTTP cross-cutting middleware.
 *
 * @module shared/http/middleware
 */

import { randomUUID } from 'node:crypto';
import config from '../config/index.js';
import { logger } from '../logging/index.js';
import { toProblem, NotFoundError } from '../errors/index.js';
import { currentTraceId } from '../telemetry/index.js';

/** Header carrying the correlation id across the SPA, NGINX and the API. */
export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Render an OpenTelemetry trace id in canonical UUID form.
 *
 * Both are 128-bit values, but OTel emits 32 unhyphenated hex characters while
 * the contract declares `traceId` as `format: uuid`. Hyphenating preserves the
 * correlation to the span exactly — the same bits — while satisfying the
 * contract. Returning the raw form would be a response-validation failure the
 * moment format assertion is switched on.
 *
 * @param {string | undefined} traceId
 * @returns {string | undefined}
 */
function asUuid(traceId) {
  if (!traceId || !/^[0-9a-f]{32}$/i.test(traceId)) return undefined;
  return (
    `${traceId.slice(0, 8)}-${traceId.slice(8, 12)}-${traceId.slice(12, 16)}-` +
    `${traceId.slice(16, 20)}-${traceId.slice(20)}`
  );
}

/**
 * Attach a correlation id to every request and echo it back. An id supplied by
 * NGINX or the SPA is honoured so a single trace spans the whole hop chain;
 * otherwise one is minted here.
 *
 * @returns {import('express').RequestHandler}
 */
export function requestId() {
  return (req, res, next) => {
    // Precedence: an id supplied upstream (NGINX or the SPA) wins, so one id
    // spans the whole hop chain. Otherwise the active trace id is reused, which
    // makes a log line and its span searchable by the same value. Only when
    // tracing is off is an id minted here.
    const incoming = req.get(REQUEST_ID_HEADER);
    const id = incoming && incoming.length <= 64 ? incoming : (asUuid(currentTraceId()) ?? randomUUID());
    // @ts-expect-error augmenting the request is the documented Express pattern
    req.id = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
  };
}

/**
 * One structured line per completed request. Health and metrics probes are
 * skipped — at a 10-second scrape interval they would be 90% of the log volume
 * and would bury the lines that matter.
 *
 * @returns {import('express').RequestHandler}
 */
export function accessLog() {
  const skip = new Set(['/health', '/health/live', '/health/ready', config.observability.metricsPath]);

  return (req, res, next) => {
    if (skip.has(req.path)) return next();

    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      // @ts-expect-error see requestId()
      const id = req.id;
      const line = {
        requestId: id,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
        ip: req.ip,
      };
      if (res.statusCode >= 500) logger.error(line, 'request failed');
      else if (res.statusCode >= 400) logger.warn(line, 'request rejected');
      else logger.info(line, 'request completed');
    });

    next();
  };
}

/**
 * Terminal 404. Mounted after every route so an unmatched path produces the
 * same problem+json shape as any other error, rather than Express's HTML page.
 *
 * @returns {import('express').RequestHandler}
 */
export function notFoundHandler() {
  return (req, _res, next) => {
    next(new NotFoundError(`No route matches ${req.method} ${req.path}`));
  };
}

/**
 * Terminal error handler. The only place that turns a thrown value into a
 * response body.
 *
 * @returns {import('express').ErrorRequestHandler}
 */
export function errorHandler() {
  // Internal messages are surfaced outside production only; in UAT and
  // production the traceId is the handle Operations uses instead.
  const exposeInternal = !config.service.isProduction;

  return (err, req, res, _next) => {
    // @ts-expect-error see requestId()
    const traceId = req.id;
    const { status, body, retryAfterSeconds } = toProblem(err, {
      instance: req.originalUrl,
      traceId,
      exposeInternal,
    });

    // A 4xx is an expected outcome of a client mistake. Logging its stack
    // trace would bury the 5xx traces that actually need reading.
    if (status >= 500) {
      logger.error({ requestId: traceId, path: req.originalUrl, status, err }, 'unhandled error');
    } else {
      logger.warn(
        { requestId: traceId, path: req.originalUrl, status, errorCode: body.errorCode, detail: body.detail },
        'request error',
      );
    }

    if (res.headersSent) {
      // The response already started; the only honest thing left is to cut it.
      res.destroy();
      return;
    }

    // Carried as a HEADER, never as a body member: the contract declares
    // `additionalProperties: false` on Problem, so an extra field would fail
    // response validation — and the header is what clients actually obey.
    if (retryAfterSeconds !== undefined) {
      res.setHeader('Retry-After', String(retryAfterSeconds));
    }

    res.status(status).type('application/problem+json').json(body);
  };
}
