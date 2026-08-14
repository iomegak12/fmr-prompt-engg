// @ts-check
/**
 * Express application assembly.
 *
 * Middleware order is load-bearing. Stated once, here, because every later
 * phase adds to this list and the ordering rationale must not be rediscovered:
 *
 *   1.  trust proxy        `req.ip` is the client, not NGINX
 *   2.  requestId          every line below can correlate; reuses the trace id
 *   3.  metrics            wraps everything, so rejections are measured too
 *   4.  accessLog          observes the final status of everything below
 *   5.  security headers   before any body is produced
 *   6.  health             exempt from every policy below — a probe must work
 *                          when the limiter is saturated
 *   7.  metrics endpoint   likewise exempt
 *   8.  docs + openapi     no rate limit; developer documentation is not
 *                          customer traffic
 *   9.  rate limiter       first policy a customer request meets
 *   10. body parsing       only after the request is known to be permitted
 *   11. contract validator requests and responses against openapi.yaml
 *   12. (phase 8)          session, auth, business routes
 *   13. notFound           terminal 404 in problem+json
 *   14. contract errors    validator shape → PortGate taxonomy
 *   15. errorHandler       the single place a thrown value becomes a response
 *
 * @module bootstrap/app
 */

import express from 'express';
import helmet from 'helmet';

import config from '../shared/config/index.js';
import { createHealthRouter } from '../platform/health.js';
import { createMetricsRouter, metricsMiddleware, rateLimitRejections } from '../platform/metrics.js';
// Imported for its side effect: it registers the gauges that read batch state
// from the database on every scrape. Only the SERVING process imports it — the
// batch container exits before any scrape could reach it, which is the whole
// reason those metrics are collected here rather than pushed from there. The
// import itself touches no connection; `collect()` does, at scrape time.
import '../platform/batch-metrics.js';
import { createDocsRouter } from '../platform/openapi.js';
import { createRateLimiter } from '../platform/rate-limit.js';
import { createContractValidator, contractErrorHandler } from '../platform/contract.js';
import {
  requestId,
  accessLog,
  notFoundHandler,
  errorHandler,
} from '../shared/http/middleware.js';
import { createSessionMiddleware } from '../modules/bff/session.js';
import { createAuthRouter } from '../modules/bff/auth.js';
import { createBorRouter } from '../modules/bor/routes.js';
import { createBffRouter } from '../modules/bff/routes.js';

/**
 * Security headers.
 *
 * Swagger UI needs inline script and style, which a strict CSP forbids. Rather
 * than weaken the policy for the whole API, the relaxed policy is scoped to the
 * documentation path and everything else keeps helmet's defaults.
 *
 * @returns {import('express').RequestHandler}
 */
function securityHeaders() {
  const strict = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    // The SPA is served from a different container by NGINX, which owns HSTS.
    hsts: config.session.cookieSecure,
    crossOriginEmbedderPolicy: false,
  });

  const forDocs = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
      },
    },
    hsts: false,
  });

  return (req, res, next) =>
    req.path.startsWith(config.docs.docsPath) ? forDocs(req, res, next) : strict(req, res, next);
}

/**
 * Build the Express application. Pure assembly — it binds no port, so tests can
 * drive it in-process without a listening socket.
 *
 * @returns {import('express').Express}
 */
export function createApp() {
  const app = express();

  // Behind NGINX. Without this every client shares the proxy's IP and the
  // per-IP limiter would throttle the whole pilot as a single caller.
  app.set('trust proxy', config.rateLimit.trustProxyHops);
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use(requestId());
  if (config.observability.metricsEnabled) app.use(metricsMiddleware());
  app.use(accessLog());
  app.use(securityHeaders());

  // --- Platform endpoints: outside the customer contract and every policy ---
  app.use(createHealthRouter());
  if (config.observability.metricsEnabled) app.use(createMetricsRouter());
  app.use(createDocsRouter());

  // --- Customer traffic -----------------------------------------------------
  app.use(createRateLimiter({ onReject: () => rateLimitRejections.inc() }));

  // The only request body in this API is the login credential pair.
  app.use(express.json({ limit: '16kb' }));

  for (const mw of createContractValidator()) app.use(mw);

  // --- Session and business routes -----------------------------------------
  // Mounted AFTER the contract validator so a malformed login body is rejected
  // by the contract before it ever reaches a password comparison.
  app.use(createSessionMiddleware());

  // Auth first: it owns the only two state-mutating endpoints and the only
  // unauthenticated one.
  app.use(config.service.basePath, createAuthRouter());
  // The BFF aggregate and the CSV export.
  app.use(config.service.basePath, createBffRouter());
  // Generic Book-of-Record resources.
  app.use(config.service.basePath, createBorRouter());

  app.use(notFoundHandler());
  app.use(contractErrorHandler());
  app.use(errorHandler());

  return app;
}

export default createApp;
