// @ts-check
/**
 * BFF endpoints — the dashboard aggregate and the CSV export (LLD 14).
 *
 * WHY A HYBRID GRANULARITY (LLD 14.1):
 *   A single aggregate ONLY would shape the entire contract around one screen,
 *   and BRD DR-02 requires the contract to survive a back-office replacement.
 *   Granular resources ONLY would mean six parallel round trips on page load
 *   against the 2-second NFR-01 target, with six loading states in the SPA.
 *
 * The aggregate exists purely for latency and orchestration. IT INTRODUCES NO
 * FIGURE that cannot be obtained from the generic resources, so a mobile client
 * using only those sees identical numbers. That is a design constraint, not an
 * accident, and TC-API-03 asserts it.
 *
 * @module modules/bff/routes
 */

import { Router } from 'express';
import { stringify } from 'csv-stringify/sync';

import config from '../../shared/config/index.js';
import { getPool } from '../../shared/db/index.js';
import { childLogger } from '../../shared/logging/index.js';
import { buildMeta, envelope } from './envelope.js';
import { requireSession } from './auth.js';
import * as repo from '../bor/repository.js';

const log = childLogger('bff.routes');

/** CSV column order, matching the contract's example exactly (LLD 15). */
const EXPORT_COLUMNS = [
  'securityName',
  'tradingSymbol',
  'isin',
  'assetClass',
  'sector',
  'quantity',
  'averageCost',
  'currentPrice',
  'currentValue',
  'investedCost',
  'unrealisedPnlAmount',
  'unrealisedPnlPercent',
  'portfolioWeightPercent',
  'priceAvailable',
];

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
export function createBffRouter() {
  const router = Router();
  router.use(requireSession());

  // --- GET /dashboard ------------------------------------------------------
  router.get('/dashboard', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const sess = /** @type {any} */ (req).session;
      const accountId = sess.dematAccountId;
      const from = shiftDays(meta.asOfDate, -repo.TREND_WINDOW_DAYS);

      // Issued concurrently. Each call reads the same committed snapshot, and
      // none of them computes anything — this is six retrievals, not six
      // calculations (HLD ADR-04).
      const [summary, holdingGroups, assetAllocation, sectorAllocation, movers, trend] =
        await Promise.all([
          repo.getSummary(db, accountId, meta.asOfDate),
          repo.getHoldings(db, accountId, meta.asOfDate),
          repo.getAllocations(db, accountId, meta.asOfDate, 'ASSET_CLASS'),
          repo.getAllocations(db, accountId, meta.asOfDate, 'SECTOR'),
          repo.getMovers(db, accountId, meta.asOfDate),
          repo.getSnapshots(db, accountId, from, meta.asOfDate),
        ]);

      // A published As-Of date with no summary row means the batch published a
      // portfolio this customer has no holdings in. Zeroes are the honest
      // representation; inventing a 404 would break the whole first paint.
      const summaryData = summary ?? {
        totalCurrentValue: '0.00',
        totalInvestedCost: '0.00',
        totalUnrealisedPnlAmount: '0.00',
        holdingCount: 0,
        excludedHoldingCount: 0,
      };

      return res.status(200).json(
        envelope(meta, {
          session: {
            customerName: sess.customerName,
            dematAccountNumber: sess.dematAccountNumber,
            idleTimeoutSeconds: config.session.idleMinutes * 60,
          },
          summary: summaryData,
          holdings: { groups: holdingGroups },
          assetAllocation,
          sectorAllocation,
          movers,
          trend,
        }),
      );
    } catch (err) {
      return next(err);
    }
  });

  // --- GET /exports/holdings.csv -------------------------------------------
  router.get('/exports/holdings.csv', async (req, res, next) => {
    try {
      const db = getPool();
      const meta = await buildMeta(db);
      const sess = /** @type {any} */ (req).session;
      const rows = await repo.getExportRows(db, sess.dematAccountId, meta.asOfDate);

      // The export carries EVERY field in the security detail modal, not merely
      // the visible grid columns (BRD FR-29). Values are the same pre-rounded
      // strings the JSON endpoints serve, so the export and the screen cannot
      // disagree.
      const body = stringify(rows, { header: true, columns: EXPORT_COLUMNS });

      // The As-Of date appears in the content AND the filename (BRD FR-30), so
      // a file that has been sitting in a downloads folder for a week is still
      // self-describing.
      const preamble =
        `# PortGate Holdings Export\n` +
        `# As Of,${meta.asOfDate}\n` +
        `# Freshness,${meta.freshness}\n`;

      res.status(200);
      res.type('text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="portgate-holdings-${meta.asOfDate}.csv"`);
      res.setHeader('X-PortGate-As-Of', meta.asOfDate);
      log.info({ rows: rows.length, asOfDate: meta.asOfDate }, 'CSV export served');
      return res.send(`${preamble}${body}`);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createBffRouter;
