// @ts-check
/**
 * Book-of-Record read endpoints (LLD 14, endpoints 5 to 11).
 *
 * Generic resources, not screen-shaped. BRD DR-02 requires the contract to
 * survive a back-office replacement, and HLD RSK-07 warns that a screen-shaped
 * contract would force a Phase 2 mobile client to define a second one.
 *
 * There is no POST, PUT, PATCH or DELETE anywhere in this module. The system is
 * read-only end to end (BRD NFR-11, HLD 9.3).
 *
 * @module modules/bor/routes
 */

import { Router } from 'express';

import { getPool } from '../../shared/db/index.js';
import { buildMeta, envelope } from '../bff/envelope.js';
import { requireSession } from '../bff/auth.js';
import { NotFoundError, InvalidDateRangeError } from '../../shared/errors/index.js';
import * as repo from './repository.js';

/**
 * The account this session may read. R1 is 1:1 customer-to-account, so the
 * session carries it and no request parameter selects it — a customer cannot
 * ask for someone else's portfolio because there is nowhere to say whose.
 *
 * @param {import('express').Request} req
 * @returns {{ dematAccountId: string, customerName: string, dematAccountNumber: string }}
 */
function sessionAccount(req) {
  const sess = /** @type {any} */ (req).session;
  return {
    dematAccountId: sess.dematAccountId,
    customerName: sess.customerName,
    dematAccountNumber: sess.dematAccountNumber,
  };
}

/**
 * @param {string} iso
 * @param {number} days
 * @returns {string}
 */
function shiftDays(iso, days) {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * @returns {import('express').Router}
 */
export function createBorRouter() {
  const router = Router();
  router.use(requireSession());

  // --- GET /portfolio/summary ---------------------------------------------
  router.get('/portfolio/summary', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);
      const summary = await repo.getSummary(db, dematAccountId, meta.asOfDate);

      if (!summary) throw new NotFoundError('No portfolio summary exists for the published As-Of date.');
      return res.status(200).json(envelope(meta, summary));
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /holdings -------------------------------------------------------
  router.get('/holdings', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);
      const groups = await repo.getHoldings(db, dematAccountId, meta.asOfDate);
      return res.status(200).json(envelope(meta, { groups }));
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /holdings/{isin} ------------------------------------------------
  router.get('/holdings/:isin', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);
      const detail = await repo.getHoldingDetail(db, dematAccountId, meta.asOfDate, req.params.isin);

      if (!detail) {
        throw new NotFoundError(`ISIN ${req.params.isin} is not held in this portfolio.`);
      }
      return res.status(200).json(envelope(meta, detail));
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /allocations/asset-class ---------------------------------------
  router.get('/allocations/asset-class', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);
      const data = await repo.getAllocations(db, dematAccountId, meta.asOfDate, 'ASSET_CLASS');
      return res.status(200).json(envelope(meta, data));
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /allocations/sector ---------------------------------------------
  router.get('/allocations/sector', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);
      const data = await repo.getAllocations(db, dematAccountId, meta.asOfDate, 'SECTOR');
      return res.status(200).json(envelope(meta, data));
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /movers ---------------------------------------------------------
  router.get('/movers', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);
      const data = await repo.getMovers(db, dematAccountId, meta.asOfDate);
      return res.status(200).json(envelope(meta, data));
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /snapshots ------------------------------------------------------
  router.get('/snapshots', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const { dematAccountId } = sessionAccount(req);

      // The snapshot store is the only unbounded table (HLD 6.2), so a default
      // window is applied rather than returning the full history.
      const to = typeof req.query.to === 'string' ? req.query.to : meta.asOfDate;
      const from =
        typeof req.query.from === 'string' ? req.query.from : shiftDays(to, -repo.TREND_WINDOW_DAYS);

      if (from > to) {
        throw new InvalidDateRangeError("Parameter 'from' must not be later than 'to'.");
      }

      const data = await repo.getSnapshots(db, dematAccountId, from, to);
      return res.status(200).json(envelope(meta, data));
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createBorRouter;
