// @ts-check
/**
 * Service bootstrap.
 *
 * `main.js` delegates here so the entrypoint stays a two-line file and every
 * decision about startup order lives in `src/`.
 *
 * @module bootstrap
 */

import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';
import { printBanner } from './banner.js';
import { installShutdownHandlers, registerHttpServer, onShutdown } from './shutdown.js';
import { createApp } from './app.js';
import { stopTelemetry } from '../shared/telemetry/index.js';
import { closePool, registerDatabaseReadiness } from '../shared/db/index.js';

const log = childLogger('bootstrap');

/**
 * Start the serving process.
 *
 * @returns {Promise<import('node:http').Server>}
 */
export async function startService() {
  installShutdownHandlers();
  printBanner('serve');

  // Registered first so it closes LAST: spans emitted while other resources are
  // shutting down still reach the collector.
  onShutdown('telemetry', stopTelemetry);

  // Readiness reports the database, liveness does not. A database outage must
  // not make the orchestrator kill a process that is itself healthy.
  registerDatabaseReadiness();
  onShutdown('database', closePool);

  const app = createApp();

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(config.service.port, config.service.host);
    s.once('listening', () => resolve(s));
    s.once('error', reject);
  });

  // Registered after `listening` so a port-in-use failure surfaces as a startup
  // error rather than a shutdown hook closing a server that never opened.
  registerHttpServer(server);

  log.info(
    {
      host: config.service.host,
      port: config.service.port,
      env: config.service.env,
      timezone: config.service.timezone,
    },
    'service ready',
  );

  return server;
}

export default startService;
