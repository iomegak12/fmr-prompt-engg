// @ts-check
/**
 * Serving-mode entrypoint (LLD 20.1).
 *
 * Runs the HTTP API. Never imports `lots`, `valuation`, `aggregation` or
 * `ingestion` — the batch/serving boundary in LLD 20.3 is enforced by ESLint,
 * and this file is where a violation would start.
 *
 * @module entrypoints/serve
 */

import { startService } from '../bootstrap/index.js';

await startService();
