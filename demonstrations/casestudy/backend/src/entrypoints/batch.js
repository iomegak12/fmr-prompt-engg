// @ts-check
/**
 * Batch-mode entrypoint (LLD 20.1).
 *
 * Executes the twelve stages of LLD 23.1 inside a single transaction. The
 * stages themselves are delivered in Phase 7; this file currently establishes
 * the entrypoint, the banner and the exit-code contract that the host scheduler
 * and the Compose service depend on.
 *
 * Exit codes are part of the operational contract:
 *   0  run completed, data published
 *   1  run failed — previous published data is retained, freshness is STALE
 *   2  not implemented in this build
 *
 * @module entrypoints/batch
 */

import { childLogger } from '../shared/logging/index.js';
import { printBanner } from '../bootstrap/banner.js';
import { installShutdownHandlers } from '../bootstrap/shutdown.js';
import { closePool } from '../shared/db/index.js';
import { onShutdown } from '../bootstrap/shutdown.js';

const log = childLogger('batch');

installShutdownHandlers();
onShutdown('database', closePool);

printBanner('batch');

log.warn(
  'Batch stages are not implemented in this build (delivered in Phase 7). ' +
    'Exiting 2 so a scheduler does not record a false success.',
);

process.exit(2);
