// @ts-check
/**
 * Session management (BRD NFR-08, NFR-13; LLD 13).
 *
 * Server-side sessions in PostgreSQL via `connect-pg-simple`, so a session
 * survives an application restart — a customer mid-way through reviewing their
 * portfolio is not logged out by a deployment.
 *
 * SLIDING 5-MINUTE IDLE EXPIRY. `rolling: true` re-issues the cookie on every
 * response and `express-session` calls `store.touch()` to push the stored row's
 * expiry forward. That combination is what makes the timeout idle-based rather
 * than absolute.
 *
 * `GET /auth/session` must opt OUT of that (LLD 14): the SPA polls it to
 * position the idle-warning modal, and a poll that refreshed the session would
 * mean the timeout could never fire.
 *
 * HOW THE OPT-OUT WORKS, AND WHY NOT THE OBVIOUS WAY.
 * The obvious approach — read `session.cookie.expires` at the start of the
 * request and write it back afterwards — is WRONG, and wrong in the dangerous
 * direction. `store.touch()` advances the `expire` COLUMN without rewriting the
 * serialised `cookie.expires` inside the session row, so the two legitimately
 * disagree. Restoring from the stale serialised value therefore drags the
 * expiry BACKWARDS on every poll, shortening the session instead of preserving
 * it. Measured: a poll moved expiry from 08:32:14 back to 08:32:11.
 *
 * The touch is suppressed at the store instead, using `AsyncLocalStorage` so
 * the flag travels with the request without mutating the session object (any
 * mutation would itself trigger a save).
 *
 * @module modules/bff/session
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';

import config from '../../shared/config/index.js';
import { getPool } from '../../shared/db/index.js';
import { childLogger } from '../../shared/logging/index.js';

const log = childLogger('bff.session');

/** @type {AsyncLocalStorage<{ noTouch: boolean }>} */
const requestContext = new AsyncLocalStorage();

/**
 * Build the session middleware.
 *
 * @returns {import('express').RequestHandler}
 */
export function createSessionMiddleware() {
  const PgStore = connectPgSimple(session);

  const store = new PgStore({
    pool: getPool(),
    tableName: 'session',
    // The table is created by migration 0004 so the schema has ONE owner and
    // `migrate` stays the single gate before startup.
    createTableIfMissing: false,
    // Sweep expired rows periodically; the index on `expire` serves this.
    pruneSessionInterval: 60,
  });

  store.on('error', (/** @type {unknown} */ err) => {
    // A session-store error must not take the process down. It degrades login,
    // which surfaces as a 500 on the auth route rather than a crash loop.
    log.error({ err }, 'session store error');
  });

  // Suppress the sliding refresh for requests that opted out. Wrapping `touch`
  // is the only interception point that does not involve mutating the session.
  const originalTouch = store.touch.bind(store);
  /**
   * @param {string} sid
   * @param {any} sess
   * @param {(err?: unknown) => void} callback
   */
  store.touch = (sid, sess, callback) => {
    if (requestContext.getStore()?.noTouch) return callback();
    return originalTouch(sid, sess, callback);
  };

  log.info(
    { idleMinutes: config.session.idleMinutes, secure: config.session.cookieSecure },
    'session middleware configured',
  );

  return /** @type {import('express').RequestHandler} */ (
    session({
      store,
      name: config.session.name,
      secret: config.session.secret,
      resave: false,
      saveUninitialized: false,
      // Sliding expiry: every response re-stamps the cookie and touches the row.
      rolling: true,
      proxy: true,
      cookie: {
        httpOnly: true,
        // Env-driven: a Secure cookie is silently dropped over plain HTTP, which
        // in local Docker would look like "login succeeds but nothing works".
        secure: config.session.cookieSecure,
        sameSite: 'strict',
        maxAge: config.session.idleMs,
        path: '/',
      },
    })
  );
}

/**
 * Opt this request out of the sliding refresh.
 *
 * Mounted on `GET /auth/session` only.
 *
 * @returns {import('express').RequestHandler}
 */
export function preserveIdleTimer() {
  return (_req, _res, next) => {
    requestContext.run({ noTouch: true }, () => next());
  };
}
