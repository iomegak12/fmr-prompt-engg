// @ts-check
/**
 * Batch-mode entrypoint (LLD 20.1).
 *
 * Two modes, selected by configuration (decision D-06):
 *
 *   SCHEDULER_ENABLED=false  one-shot. Runs once and exits. The HOST scheduler
 *                            owns timing, which is what LLD 26.3 specifies.
 *   SCHEDULER_ENABLED=true   in-container cron at BATCH_CRON (06:00 IST by
 *                            default). Convenient for a demo box.
 *
 * Exit codes are part of the operational contract:
 *   0  run completed, data published
 *   1  run failed — previous published data retained, freshness STALE
 *
 * A FAILED run exits 1 so the host scheduler records it, but the dashboard
 * stays up throughout (BRD FR-32, FR-36).
 *
 * Usage:
 *   node src/entrypoints/batch.js [--as-of YYYYMMDD] [--allow-replay]
 *
 * @module entrypoints/batch
 */

import cron from 'node-cron';

import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';
import { printBanner } from '../bootstrap/banner.js';
import { installShutdownHandlers, onShutdown } from '../bootstrap/shutdown.js';
import { closePool } from '../shared/db/index.js';
import { run } from '../modules/ingestion/BatchRunner.js';

const log = childLogger('batch');

/**
 * @param {string[]} argv
 * @returns {{ asOfDate: string|null, allowReplay: boolean }}
 */
function parseArgs(argv) {
  const asOfIndex = argv.indexOf('--as-of');
  return {
    asOfDate: asOfIndex !== -1 ? (argv[asOfIndex + 1] ?? null) : null,
    allowReplay: argv.includes('--allow-replay'),
  };
}

const args = parseArgs(process.argv.slice(2));

installShutdownHandlers();
onShutdown('database', closePool);

printBanner('batch', {
  extra: [
    ['Mode', config.batch.schedulerEnabled ? 'scheduled' : 'one-shot'],
    ['Requested As-Of', args.asOfDate ?? '(latest available)'],
    ['Replay override', args.allowReplay ? 'ENABLED' : 'no'],
  ],
});

if (args.allowReplay) {
  // VR-12 exists to stop a stale file rolling the book of record backwards.
  // Overriding it is an Operations decision and is recorded loudly.
  log.warn(
    'REPLAY OVERRIDE ENABLED — VR-12 will not reject an As-Of date older than the published one. ' +
      'This is an Operations action and is recorded on the batch run.',
  );
}

/**
 * Execute one run and report.
 *
 * @returns {Promise<number>} exit code
 */
async function executeOnce() {
  const started = process.hrtime.bigint();
  const result = await run({ asOfDate: args.asOfDate, allowReplay: args.allowReplay });
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;

  const warnings = result.findings.filter((f) => f.severity === 'WARN').length;
  const infos = result.findings.filter((f) => f.severity === 'INFO').length;

  log.info(
    {
      status: result.status,
      runId: result.runId,
      asOfDate: result.asOfDate,
      stage: result.stage,
      positionsLoaded: result.positionsLoaded,
      lotsBuilt: result.lotsBuilt,
      warnings,
      infos,
      durationSeconds: Number(seconds.toFixed(2)),
    },
    result.status === 'SUCCESS'
      ? 'batch completed'
      : 'batch failed — dashboard continues to serve the previous load',
  );

  return result.status === 'SUCCESS' ? 0 : 1;
}

if (config.batch.schedulerEnabled) {
  if (!cron.validate(config.batch.cron)) {
    log.fatal({ cron: config.batch.cron }, 'BATCH_CRON is not a valid cron expression');
    process.exit(1);
  }

  log.info(
    { cron: config.batch.cron, timezone: config.service.timezone },
    'scheduler enabled — waiting for the next scheduled run',
  );

  let running = false;
  const task = cron.schedule(
    config.batch.cron,
    async () => {
      // A run that overruns its window must not have a second run started on
      // top of it: both would delete the same derived rows inside competing
      // transactions and one would block until the other committed.
      if (running) {
        log.warn('previous run still in progress — skipping this scheduled trigger');
        return;
      }
      running = true;
      try {
        await executeOnce();
      } finally {
        running = false;
      }
    },
    { timezone: config.service.timezone },
  );

  onShutdown('scheduler', () => task.stop());
} else {
  const code = await executeOnce();
  await closePool();
  process.exit(code);
}
