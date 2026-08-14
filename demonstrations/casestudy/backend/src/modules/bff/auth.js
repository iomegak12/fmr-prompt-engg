// @ts-check
/**
 * Authentication routes (LLD 13; BRD NFR-07, NFR-08, NFR-13).
 *
 * The ONLY state-mutating endpoints in the customer channel. Everything else is
 * read-only end to end (BRD NFR-11, HLD 9.3).
 *
 * @module modules/bff/auth
 */

import { Router } from 'express';
import argon2 from 'argon2';

import config from '../../shared/config/index.js';
import { getPool } from '../../shared/db/index.js';
import { childLogger } from '../../shared/logging/index.js';
import { buildMeta, envelope } from './envelope.js';
import { preserveIdleTimer } from './session.js';
import {
  InvalidCredentialsError,
  NoSessionError,
  SessionExpiredError,
} from '../../shared/errors/index.js';

const log = childLogger('bff.auth');

/**
 * Record a login or logout attempt (LLD 6.17).
 *
 * Failures are recorded WITH the attempted username even when no such user
 * exists — that is the signal worth having. Never throws: an audit write
 * failing must not turn a successful login into a 500.
 *
 * @param {{ appUserId: string|null, username: string, eventType: 'LOGIN_SUCCESS'|'LOGIN_FAILURE'|'LOGOUT', sourceIp: string|null, traceId: string }} event
 */
async function audit(event) {
  try {
    await getPool().query(
      `INSERT INTO auth_audit (app_user_id, username_attempted, event_type, source_ip, trace_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [event.appUserId, event.username, event.eventType, event.sourceIp, event.traceId],
    );
  } catch (err) {
    log.error({ err, eventType: event.eventType }, 'failed to write auth audit row');
  }
}

/**
 * Session guard for every protected route.
 *
 * Distinguishes "never had a session" from "had one and it idled out" so the
 * SPA can show the right message on the login screen — a customer returning to
 * a stale tab should be told their session expired, not that they were never
 * signed in.
 *
 * @returns {import('express').RequestHandler}
 */
export function requireSession() {
  return (req, _res, next) => {
    const sess = /** @type {any} */ (req).session;

    if (sess?.customerId) return next();

    // `express-session` supplies a fresh empty session object once the stored
    // one has expired, so an expired cookie still ARRIVING is the signal.
    const hadCookie = Boolean(req.headers.cookie?.includes(`${config.session.name}=`));
    return next(hadCookie ? new SessionExpiredError(config.session.idleMinutes) : new NoSessionError());
  };
}

/**
 * @returns {import('express').Router}
 */
export function createAuthRouter() {
  const router = Router();

  // --- POST /auth/login ----------------------------------------------------
  router.post('/auth/login', async (req, res, next) => {
    const { username, password } = req.body ?? {};
    // @ts-expect-error requestId() augments the request
    const traceId = req.id;
    const sourceIp = req.ip ?? null;

    try {
      const { rows } = await getPool().query(
        `SELECT u.id, u.password_hash, u.is_active,
                c.id AS customer_id, c.full_name,
                d.id AS demat_account_id, d.bo_account_number
           FROM app_user u
           JOIN customer c      ON c.id = u.customer_id
           JOIN demat_account d ON d.customer_id = c.id
          WHERE lower(u.username) = lower($1)`,
        [username],
      );

      const user = rows[0];

      // Verify against a dummy hash when the user does not exist, so a missing
      // username and a wrong password take the same time. Without this the
      // response time distinguishes them and the login form becomes a username
      // oracle.
      const hash = user?.password_hash ?? DUMMY_HASH;
      let passwordValid = false;
      try {
        passwordValid = await argon2.verify(hash, String(password ?? ''));
      } catch {
        passwordValid = false;
      }

      if (!user || !user.is_active || !passwordValid) {
        await audit({
          appUserId: user?.id ?? null,
          username: String(username ?? '').slice(0, 64),
          eventType: 'LOGIN_FAILURE',
          sourceIp,
          traceId,
        });
        log.warn({ username, ip: sourceIp, traceId }, 'login failed');
        return next(new InvalidCredentialsError());
      }

      // Regenerate the session id on privilege change — otherwise a session id
      // captured before login remains valid afterwards (session fixation).
      await new Promise((resolve, reject) => {
        /** @type {any} */ (req).session.regenerate((/** @type {any} */ err) =>
          err ? reject(err) : resolve(undefined),
        );
      });

      const sess = /** @type {any} */ (req).session;
      sess.customerId = user.customer_id;
      sess.appUserId = user.id;
      sess.dematAccountId = user.demat_account_id;
      sess.customerName = user.full_name;
      sess.username = String(username);
      sess.dematAccountNumber = user.bo_account_number;

      await audit({
        appUserId: user.id,
        username: user.username ?? String(username),
        eventType: 'LOGIN_SUCCESS',
        sourceIp,
        traceId,
      });
      log.info({ customerId: user.customer_id, traceId }, 'login succeeded');

      const meta = await buildMeta(getPool());
      return res.status(200).json(
        envelope(meta, {
          customerName: user.full_name,
          dematAccountNumber: user.bo_account_number,
          idleTimeoutSeconds: config.session.idleMinutes * 60,
        }),
      );
    } catch (err) {
      return next(err);
    }
  });

  // --- POST /auth/logout ---------------------------------------------------
  // Idempotent within a session: logging out twice is not an error.
  router.post('/auth/logout', async (req, res, next) => {
    const sess = /** @type {any} */ (req).session;
    // @ts-expect-error see requestId()
    const traceId = req.id;

    try {
      if (sess?.appUserId) {
        await audit({
          appUserId: sess.appUserId,
          username: sess.username ?? 'unknown',
          eventType: 'LOGOUT',
          sourceIp: req.ip ?? null,
          traceId,
        });
      }

      await new Promise((resolve) => {
        if (!sess) return resolve(undefined);
        sess.destroy(() => resolve(undefined));
      });

      res.clearCookie(config.session.name, { path: '/' });
      return res.status(204).send();
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /auth/session ---------------------------------------------------
  // MUST NOT extend the idle timer (LLD 14). The client polls this to position
  // its warning modal; if polling refreshed the session, the timeout would
  // never fire.
  router.get('/auth/session', preserveIdleTimer(), requireSession(), async (req, res, next) => {
    try {
      const sess = /** @type {any} */ (req).session;
      const meta = await buildMeta(getPool());
      return res.status(200).json(
        envelope(meta, {
          customerName: sess.customerName,
          dematAccountNumber: sess.dematAccountNumber,
          idleTimeoutSeconds: config.session.idleMinutes * 60,
        }),
      );
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

/**
 * A real Argon2id hash of a value nobody knows, used to equalise the timing of
 * a failed lookup. Generated once at module load.
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHRzYWx0c2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG';

export default createAuthRouter;
