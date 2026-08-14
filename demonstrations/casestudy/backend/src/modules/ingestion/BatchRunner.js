// @ts-check
/**
 * The daily batch — twelve stages, one transaction (LLD 23).
 *
 * ORDERING CONSTRAINTS (LLD 23.2), all load-bearing:
 *   4 precedes 5, 6, 7   the security master must exist before any ISIN is referenced
 *   6 precedes 7         valuation needs invested cost from the lots
 *   7 precedes 8         aggregation needs valued holdings
 *   8 precedes 9         the snapshot records the summary total
 *   10 is LAST among database writes — publishing before the derived data is
 *                        complete would expose a half-built portfolio as current
 *   12 is OUTSIDE the transaction — filesystem moves are not transactional
 *
 * TRANSACTION BOUNDARY (LLD 23.3): stages 4 to 11 execute inside ONE
 * transaction, committed once. This implements BRD DR-04 literally — a file
 * that fails validation is not loaded and the previous successful load is
 * retained. A failure at any stage rolls back everything, and readers never
 * observe a partial state because PostgreSQL MVCC serves them the previous
 * committed snapshot throughout.
 *
 * @module modules/ingestion/BatchRunner
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import config from '../../shared/config/index.js';
import { childLogger } from '../../shared/logging/index.js';
import { Money } from '../../shared/money/index.js';
import { getPool, withTransaction } from '../../shared/db/index.js';
import { BatchError } from '../../shared/errors/index.js';

import { parseFile, parseFileName } from './PipeFileParser.js';
import { validate } from './FileValidator.js';
import * as ingestionRepo from './repository.js';
import * as securityMaster from '../securitymaster/index.js';
import * as lotsRepo from '../lots/repository.js';
import * as valuationRepo from '../valuation/repository.js';
import * as aggregationRepo from '../aggregation/repository.js';
import * as snapshot from '../snapshot/index.js';
import * as freshness from '../freshness/index.js';
import * as alerting from '../alerting/index.js';

import { buildLots } from '../lots/FifoEngine.js';
import { valuePortfolio } from '../valuation/ValuationEngine.js';
import { byAssetClass, bySector } from '../aggregation/AllocationBuilder.js';
import { select as selectMovers } from '../aggregation/MoverSelector.js';

const log = childLogger('batch.runner');

/** The twelve stages, in order (LLD 23.1). */
export const STAGES = /** @type {const} */ ([
  'ACQUIRE',
  'PARSE',
  'VALIDATE',
  'LOAD_REFERENCE',
  'LOAD_POSITIONS',
  'REBUILD_LOTS',
  'VALUE',
  'AGGREGATE',
  'SNAPSHOT',
  'PUBLISH',
  'LOG',
  'ARCHIVE',
]);

/**
 * @param {string} yyyymmdd
 * @returns {string} ISO `YYYY-MM-DD`
 */
function toIso(yyyymmdd) {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

/**
 * Stage 1 — ACQUIRE.
 *
 * Finds the newest complete file set in the inbound directory. A holdings file
 * is required; everything else is optional, because a missing price file is not
 * an error condition (BR-12) and the security master arrives only on change.
 *
 * @param {string} inboundDir
 * @param {string | null} requestedDate `YYYYMMDD`, or null for the latest
 * @returns {{ asOfDate: string, files: Map<string, string> }}
 */
export function acquire(inboundDir, requestedDate = null) {
  if (!fs.existsSync(inboundDir)) {
    throw new BatchError('ACQUIRE', `Inbound directory does not exist: ${inboundDir}`);
  }

  /** @type {Map<string, Map<string, string>>} date -> (type -> path) */
  const byDate = new Map();

  for (const name of fs.readdirSync(inboundDir)) {
    const parsed = parseFileName(name);
    if (!parsed) continue;
    const set = byDate.get(parsed.asOfDate) ?? new Map();
    set.set(parsed.fileType, path.join(inboundDir, name));
    byDate.set(parsed.asOfDate, set);
  }

  const candidates = [...byDate.keys()]
    .filter((d) => (requestedDate ? d === requestedDate : true))
    .filter((d) => byDate.get(d)?.has('HOLDINGS'))
    .sort();

  if (candidates.length === 0) {
    // A missing file is NOT an error condition per BRD DR-04. The caller marks
    // the data stale, alerts Operations, and leaves the previous load serving.
    throw new BatchError(
      'ACQUIRE',
      requestedDate
        ? `No holdings file found for ${requestedDate} in ${inboundDir}`
        : `No holdings file found in ${inboundDir}`,
    );
  }

  const asOfDate = candidates[candidates.length - 1];
  return { asOfDate, files: /** @type {Map<string, string>} */ (byDate.get(asOfDate)) };
}

/**
 * Move processed files to the archive, or a rejected set to the reject
 * directory. Stage 12, deliberately OUTSIDE the transaction.
 *
 * An archive failure after a successful commit is a WARN and does not fail the
 * run: the data is correct and re-archiving is an Operations action (LLD 23.2).
 *
 * @param {Map<string, string>} files
 * @param {string} targetDir
 * @param {string} asOfDate
 * @returns {{ moved: number, failures: string[] }}
 */
export function moveFiles(files, targetDir, asOfDate) {
  const destination = path.join(targetDir, asOfDate);
  /** @type {string[]} */
  const failures = [];
  let moved = 0;

  try {
    fs.mkdirSync(destination, { recursive: true });
  } catch (err) {
    return { moved: 0, failures: [`mkdir ${destination}: ${String(err)}`] };
  }

  for (const filePath of files.values()) {
    const target = path.join(destination, path.basename(filePath));
    try {
      fs.renameSync(filePath, target);
      moved += 1;
    } catch (err) {
      // EXDEV: inbound and archive are SEPARATE bind mounts in the container,
      // so they are different devices and rename(2) cannot span them. Copy then
      // unlink is the portable equivalent. Not a fallback for convenience — it
      // is the only thing that works in the deployed topology.
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'EXDEV') {
        try {
          fs.copyFileSync(filePath, target);
          fs.unlinkSync(filePath);
          moved += 1;
          continue;
        } catch (copyErr) {
          failures.push(`${path.basename(filePath)}: ${String(copyErr)}`);
          continue;
        }
      }
      failures.push(`${path.basename(filePath)}: ${String(err)}`);
    }
  }

  return { moved, failures };
}

/**
 * Run the batch.
 *
 * @param {{ asOfDate?: string|null, allowReplay?: boolean, now?: Date }} [options]
 * @returns {Promise<{ status: 'SUCCESS'|'FAILED', runId: string, asOfDate: string|null, positionsLoaded: number, lotsBuilt: number, findings: import('./FileValidator.js').Finding[], stage: string }>}
 */
export async function run(options = {}) {
  const traceId = randomUUID();
  const pool = getPool();
  const runLog = log.child({ traceId });

  const runId = await ingestionRepo.startRun(pool, traceId);
  runLog.info({ runId }, 'batch run started');

  /** @type {import('./FileValidator.js').Finding[]} */
  const findings = [];
  let stage = 'ACQUIRE';
  /** @type {string | null} */
  let asOfIso = null;
  let positionsLoaded = 0;
  let lotsBuilt = 0;
  /** @type {Map<string, string>} */
  let files = new Map();
  let asOfRaw = '';
  /** The previous-close date carried inside this run's PRICES file. */
  /** @type {string | null} */
  let priceDateForRun = null;

  try {
    // === Stage 1: ACQUIRE ==================================================
    const acquired = acquire(config.batch.inboundDir, options.asOfDate ?? null);
    asOfRaw = acquired.asOfDate;
    asOfIso = toIso(asOfRaw);
    files = acquired.files;
    runLog.info({ asOfDate: asOfIso, files: [...files.keys()] }, 'stage ACQUIRE complete');

    // Stages 4-11 in ONE transaction (LLD 23.3).
    const result = await withTransaction(async (tx) => {
      // === Stage 2: PARSE ==================================================
      stage = 'PARSE';
      /** @type {Map<string, import('./PipeFileParser.js').ParsedFile>} */
      const parsed = new Map();
      for (const [type, filePath] of files) {
        parsed.set(type, parseFile(filePath));
      }
      runLog.info({ parsed: [...parsed.keys()] }, 'stage PARSE complete');

      // === Stage 3: VALIDATE ===============================================
      stage = 'VALIDATE';
      const knownAccounts = new Set((await ingestionRepo.loadAccounts(tx)).keys());
      const published = await freshness.current(tx);

      // The security master is validated and applied FIRST, so a holdings file
      // referencing a newly-listed ISIN validates against the master that
      // arrived with it rather than yesterday's.
      const order = ['SECMASTER', 'CAEXCL', 'HISTTXN', 'PRICES', 'HOLDINGS'];
      /** @type {Map<string, import('./FileValidator.js').ValidationResult>} */
      const validations = new Map();

      for (const type of order) {
        const file = parsed.get(type);
        if (!file) continue;

        // Re-read the ISIN set each time: SECMASTER is applied inside this
        // transaction before HOLDINGS is validated against it.
        const knownIsins = await ingestionRepo.loadKnownIsins(tx);

        const result = validate(file, {
          knownAccounts,
          knownIsins,
          publishedAsOfDate: published.asOfDate,
          now: options.now,
          allowReplay: options.allowReplay,
        });

        validations.set(type, result);
        findings.push(...result.findings);

        if (!result.accepted) {
          const fatalFinding = result.findings.find((f) => f.severity === 'FATAL');
          throw new BatchError(
            'VALIDATE',
            `${file.fileName} rejected: [${fatalFinding?.rule}] ${fatalFinding?.message}`,
          );
        }

        // === Stage 4: LOAD_REFERENCE (SECMASTER / PRICES) ==================
        if (type === 'SECMASTER') {
          stage = 'LOAD_REFERENCE';
          const skipped = new Set(result.skippedLines);
          const securities = file.details
            .filter((d) => !skipped.has(d.lineNumber))
            .map((d) => ({
              isin: d.fields[0],
              securityName: d.fields[1],
              tradingSymbol: d.fields[2],
              assetClass: d.fields[3],
              sector: d.fields[4] || null,
            }));
          const count = await securityMaster.upsertSecurities(tx, securities);
          runLog.info({ securities: count }, 'security master upserted');
        }

        if (type === 'PRICES') {
          stage = 'LOAD_REFERENCE';
          const skipped = new Set(result.skippedLines);
          const prices = file.details
            .filter((d) => !skipped.has(d.lineNumber))
            .map((d) => ({
              isin: d.fields[0],
              priceDate: toIso(d.fields[1]),
              closePrice: d.fields[2],
            }));

          // The file's as_of_date is the RUN date; the price_date INSIDE it is
          // the previous close (LLD 10.4), and the two are deliberately
          // different. Valuation must look up by the price_date the file
          // declared — looking up by the As-Of date finds nothing and silently
          // marks every holding price-unavailable.
          priceDateForRun = prices.reduce(
            (latest, p) => (latest === null || p.priceDate > latest ? p.priceDate : latest),
            /** @type {string | null} */ (null),
          );

          const count = await securityMaster.upsertPrices(tx, prices);
          runLog.info({ prices: count, priceDate: priceDateForRun }, 'prices loaded');
        }

        // === Stage 4b: one-time historical transaction load ================
        if (type === 'HISTTXN') {
          stage = 'LOAD_REFERENCE';
          const alreadyLoaded = await ingestionRepo.hasHistoricalTransactions(tx);
          if (alreadyLoaded) {
            // Immutable after load (HLD 6.2). Re-inserting would duplicate the
            // cost basis of every holding.
            runLog.info('historical transactions already loaded — file ignored');
          } else {
            const accounts = await ingestionRepo.loadAccounts(tx);
            const skipped = new Set(result.skippedLines);
            const transactions = file.details
              .filter((d) => !skipped.has(d.lineNumber))
              .map((d) => ({
                dematAccountId: /** @type {string} */ (accounts.get(d.fields[0])),
                isin: d.fields[1],
                transactionDate: toIso(d.fields[3]),
                quantity: d.fields[4],
                price: d.fields[5],
                sourceLineNumber: d.lineNumber,
              }));
            const count = await ingestionRepo.loadHistoricalTransactions(tx, transactions);
            runLog.info({ transactions: count }, 'historical transactions loaded');
          }
        }
      }

      // Corporate-action exclusions (BRD DR-11, DR-12). Recorded as INFO
      // findings so Operations can see what was withheld and why.
      /** @type {Set<string>} */
      const caExcluded = new Set();
      const caFile = parsed.get('CAEXCL');
      if (caFile) {
        for (const detail of caFile.details) {
          caExcluded.add(detail.fields[0]);
          findings.push({
            rule: 'DR-11',
            severity: 'INFO',
            category: 'CORPORATE_ACTION_EXCLUSION',
            isin: detail.fields[0],
            message: detail.fields[1] || 'Excluded from the historical load',
          });
        }
      }

      // === Stage 5: LOAD_POSITIONS =========================================
      stage = 'LOAD_POSITIONS';
      const holdingsFile = /** @type {import('./PipeFileParser.js').ParsedFile} */ (parsed.get('HOLDINGS'));
      const holdingsValidation = /** @type {import('./FileValidator.js').ValidationResult} */ (validations.get('HOLDINGS'));
      const accounts = await ingestionRepo.loadAccounts(tx);
      const skippedHoldings = new Set(holdingsValidation.skippedLines);

      const positions = holdingsFile.details
        .filter((d) => !skippedHoldings.has(d.lineNumber))
        .map((d) => ({
          dematAccountId: /** @type {string} */ (accounts.get(d.fields[0])),
          isin: d.fields[1],
          asOfDate: /** @type {string} */ (asOfIso),
          quantity: d.fields[2],
        }));

      positionsLoaded = await ingestionRepo.replacePositions(tx, positions);
      runLog.info({ positions: positionsLoaded }, 'stage LOAD_POSITIONS complete');

      // === Stage 6: REBUILD_LOTS ===========================================
      stage = 'REBUILD_LOTS';
      const buysByHolding = await lotsRepo.loadBuyTransactions(tx);
      const heldPositions = await lotsRepo.loadPositions(tx, /** @type {string} */ (asOfIso));

      /** @type {{ dematAccountId: string, isin: string, asOfDate: string, lots: any[] }[]} */
      const lotSets = [];
      /** @type {Map<string, Money>} */
      const investedByHolding = new Map();

      for (const position of heldPositions) {
        const key = `${position.dematAccountId}|${position.isin}`;
        // An excluded ISIN keeps its position but receives NO lots, so invested
        // cost is zero and VR-23 governs it downstream (LLD 24.1).
        const buys = caExcluded.has(position.isin) ? [] : (buysByHolding.get(key) ?? []);

        const built = buildLots(buys, position.quantity);
        lotSets.push({
          dematAccountId: position.dematAccountId,
          isin: position.isin,
          asOfDate: /** @type {string} */ (asOfIso),
          lots: built.lots,
        });
        investedByHolding.set(key, built.investedCost);

        for (const warning of built.warnings) {
          findings.push({
            rule: 'LLD-24.2',
            severity: 'WARN',
            category: warning.category,
            isin: position.isin,
            message: warning.message,
          });
        }
      }

      lotsBuilt = await lotsRepo.replaceLots(tx, lotSets);
      runLog.info({ lots: lotsBuilt }, 'stage REBUILD_LOTS complete');

      // === Stage 7: VALUE ==================================================
      stage = 'VALUE';
      // No PRICES file at all means no previous close for anything. That is not
      // an error (BRD DR-04) — every holding becomes price-unavailable under
      // BR-12 and the load proceeds.
      const prices = priceDateForRun
        ? await securityMaster.loadPricesForDate(tx, priceDateForRun)
        : new Map();
      if (!priceDateForRun) {
        runLog.warn('no price file in this run — every holding will be price-unavailable (BR-12)');
      }
      const securityRefs = await securityMaster.loadSecurityRefs(tx);

      /** @type {Map<string, typeof heldPositions>} */
      const positionsByAccount = new Map();
      for (const position of heldPositions) {
        const list = positionsByAccount.get(position.dematAccountId) ?? [];
        list.push(position);
        positionsByAccount.set(position.dematAccountId, list);
      }

      /** @type {{ dematAccountId: string, asOfDate: string, holdings: any[], totals: any }[]} */
      const valuedAccounts = [];

      for (const [dematAccountId, accountPositions] of positionsByAccount) {
        const inputs = accountPositions.map((position) => {
          const key = `${dematAccountId}|${position.isin}`;
          // The price file carries the PREVIOUS close; it is keyed here by the
          // price_date the file declared, which the loader mapped to the row.
          const raw = prices.get(position.isin);
          return {
            isin: position.isin,
            quantity: position.quantity,
            investedCost: investedByHolding.get(key) ?? Money.zero(),
            price: raw === undefined ? null : Money.fromNumeric(raw, 'security_price.close_price'),
          };
        });

        const valued = valuePortfolio(inputs);
        findings.push(
          ...valued.warnings.map((w) => ({
            rule: w.category === 'PRICE_UNAVAILABLE' ? 'VR-21' : 'VR-23',
            severity: /** @type {'WARN'} */ ('WARN'),
            category: w.category,
            isin: w.isin,
            message: w.message,
          })),
        );

        valuedAccounts.push({
          dematAccountId,
          asOfDate: /** @type {string} */ (asOfIso),
          holdings: valued.holdings,
          totals: valued.totals,
        });
      }

      await valuationRepo.replaceValuations(tx, valuedAccounts);
      runLog.info({ accounts: valuedAccounts.length }, 'stage VALUE complete');

      // === Stage 8: AGGREGATE ==============================================
      stage = 'AGGREGATE';
      await aggregationRepo.replaceSummaries(
        tx,
        valuedAccounts.map((a) => ({
          dematAccountId: a.dematAccountId,
          asOfDate: a.asOfDate,
          totals: a.totals,
        })),
      );

      /** @type {any[]} */
      const allocationGroups = [];
      /** @type {any[]} */
      const moverGroups = [];

      for (const account of valuedAccounts) {
        allocationGroups.push({
          dematAccountId: account.dematAccountId,
          asOfDate: account.asOfDate,
          allocationType: 'ASSET_CLASS',
          slices: byAssetClass(account.holdings, securityRefs),
        });
        allocationGroups.push({
          dematAccountId: account.dematAccountId,
          asOfDate: account.asOfDate,
          allocationType: 'SECTOR',
          slices: bySector(account.holdings, securityRefs),
        });
        moverGroups.push({
          dematAccountId: account.dematAccountId,
          asOfDate: account.asOfDate,
          movers: selectMovers(account.holdings),
        });
      }

      await aggregationRepo.replaceAllocations(tx, allocationGroups);
      await aggregationRepo.replaceMovers(tx, moverGroups);
      runLog.info({ accounts: valuedAccounts.length }, 'stage AGGREGATE complete');

      // === Stage 9: SNAPSHOT ===============================================
      stage = 'SNAPSHOT';
      for (const account of valuedAccounts) {
        await snapshot.persist(tx, {
          dematAccountId: account.dematAccountId,
          asOfDate: account.asOfDate,
          totalCurrentValue: account.totals.totalCurrentValue.toStorage(),
        });
      }
      runLog.info({ snapshots: valuedAccounts.length }, 'stage SNAPSHOT complete');

      // === Stage 10: PUBLISH ===============================================
      // LAST among database writes.
      stage = 'PUBLISH';
      await freshness.publish(tx, { asOfDate: /** @type {string} */ (asOfIso), batchRunId: runId });
      runLog.info({ asOfDate: asOfIso }, 'stage PUBLISH complete');

      // === Stage 11: LOG ===================================================
      stage = 'LOG';
      await ingestionRepo.writeDataQualityLog(
        tx,
        runId,
        findings.map((f) => ({
          severity: f.severity === 'FATAL' ? 'ERROR' : f.severity,
          category: f.category,
          isin: f.isin ?? null,
          message: f.message,
        })),
      );
      runLog.info({ findings: findings.length }, 'stage LOG complete');

      return { valuedAccounts: valuedAccounts.length };
    });

    // === Stage 12: ARCHIVE ================================================
    // Outside the transaction — filesystem moves are not transactional.
    stage = 'ARCHIVE';
    const archived = moveFiles(files, config.batch.archiveDir, asOfRaw);
    if (archived.failures.length > 0) {
      // WARN, not a failure. The data is committed and correct; re-archiving is
      // an Operations action (LLD 23.2).
      runLog.warn({ failures: archived.failures }, 'archive incomplete — data is committed and correct');
    }

    await ingestionRepo.completeRun(pool, runId, { asOfDate: asOfIso, positionsLoaded, lotsBuilt });
    runLog.info(
      { runId, asOfDate: asOfIso, positionsLoaded, lotsBuilt, accounts: result.valuedAccounts },
      'batch run SUCCESS',
    );

    await alerting.alertDataQuality({ runId, asOfDate: /** @type {string} */ (asOfIso), positionsLoaded, lotsBuilt, findings });

    return { status: 'SUCCESS', runId, asOfDate: asOfIso, positionsLoaded, lotsBuilt, findings, stage };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const failedStage = err instanceof BatchError ? err.stage : stage;

    // The transaction has already rolled back. Everything below runs on the
    // POOL so it survives that rollback — otherwise the FAILED row and the
    // STALE flag would be undone with the data.
    await ingestionRepo.failRun(pool, runId, { stage: failedStage, reason, asOfDate: asOfIso });

    // Persist the findings that explain the rejection.
    //
    // Stage 11 writes these INSIDE the transaction, which is right for a run
    // that commits and useless for one that does not: the rollback discards
    // them, leaving `data_quality_log` empty in precisely the case it exists to
    // explain. Operations would have the alert email and the application log,
    // and nothing in the table the LLD points them at. Written on the POOL so
    // it survives the rollback, exactly like the FAILED row above.
    if (findings.length > 0) {
      try {
        await ingestionRepo.writeDataQualityLog(
          pool,
          runId,
          findings.map((f) => ({
            severity: f.severity === 'FATAL' ? 'ERROR' : f.severity,
            category: f.category,
            isin: f.isin ?? null,
            message: f.message,
          })),
        );
      } catch (logErr) {
        // Never let diagnostics failure mask the original fault.
        runLog.error({ err: logErr }, 'could not record data quality findings for the failed run');
      }
    }

    const staleResult = await freshness.markStale(pool);
    if (!staleResult.marked) {
      // Worse than the original failure: data may now be presented as current
      // when it is not (BRD FR-35).
      runLog.fatal(
        { reason: staleResult.reason },
        'COULD NOT MARK DATA STALE — stale figures may be presented as current. Investigate system_state immediately.',
      );
    }

    // Move the offending set to the reject directory for Operations.
    if (files.size > 0 && asOfRaw) {
      const rejected = moveFiles(files, config.batch.rejectDir, asOfRaw);
      runLog.info({ moved: rejected.moved }, 'files moved to the reject directory');
    }

    runLog.error(
      { runId, stage: failedStage, reason },
      'batch run FAILED — previous published load is retained and still serving',
    );

    await alerting.alertFailure({ runId, stage: failedStage, reason, asOfDate: asOfIso, findings, traceId });

    return { status: 'FAILED', runId, asOfDate: asOfIso, positionsLoaded, lotsBuilt, findings, stage: failedStage };
  }
}

export default { run, acquire, moveFiles, STAGES };
