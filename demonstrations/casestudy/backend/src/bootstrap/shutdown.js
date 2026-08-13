// @ts-check
/**
 * Graceful shutdown.
 *
 * Ctrl+C (`SIGINT`) and `docker stop` (`SIGTERM`) must both drain cleanly:
 * stop accepting new connections, let in-flight requests finish, then close the
 * database pool and flush the telemetry exporter. An abrupt exit during the
 * batch would leave a `batch_run` row stuck in `RUNNING`, which is exactly what
 * the watchdog (LLD 26.4) reports as a failure the next morning.
 *
 * Hooks run in reverse registration order — last registered, first closed —
 * so a resource always shuts down before the resource it depends on.
 *
 * @module bootstrap/shutdown
 */

import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';

const log = childLogger('bootstrap.shutdown');

/**
 * @typedef {object} ShutdownHook
 * @property {string} name human-readable, appears in the shutdown log
 * @property {() => Promise<void>|void} close
 */

/** @type {ShutdownHook[]} */
const hooks = [];

/** Guards against a second signal re-entering the sequence. */
let shuttingDown = false;

/** Set once installed, so tests and repeat entrypoints do not double-register. */
let installed = false;

/**
 * Register a resource to be closed on shutdown.
 *
 * @param {string} name
 * @param {() => Promise<void>|void} close
 */
export function onShutdown(name, close) {
  hooks.push({ name, close });
}

/**
 * Close an HTTP server, refusing new connections and dropping idle keep-alives
 * so the close callback is not held open by a browser tab.
 *
 * @param {import('node:http').Server} server
 */
export function registerHttpServer(server) {
  onShutdown('http-server', () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      // Node 18.2+. Idle keep-alive sockets would otherwise hold `close` open
      // for the full keep-alive timeout, turning a 200ms shutdown into 5s.
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    }),
  );
}

/**
 * Run every hook, tolerating individual failures.
 *
 * @returns {Promise<number>} count of hooks that failed
 */
async function runHooks() {
  let failures = 0;
  for (const hook of [...hooks].reverse()) {
    try {
      await hook.close();
      log.info({ hook: hook.name }, 'closed');
    } catch (err) {
      failures += 1;
      log.error({ hook: hook.name, err }, 'hook failed to close cleanly');
    }
  }
  return failures;
}

/**
 * Begin shutdown. Idempotent: a second signal while draining force-exits
 * rather than starting a second sequence.
 *
 * @param {string} reason
 * @param {number} [exitCode]
 * @returns {Promise<void>}
 */
export async function shutdown(reason, exitCode = 0) {
  if (shuttingDown) {
    log.warn({ reason }, 'second shutdown signal received — exiting immediately');
    process.exit(exitCode === 0 ? 130 : exitCode);
  }
  shuttingDown = true;

  log.info({ reason, hooks: hooks.length, timeoutMs: config.shutdown.timeoutMs }, 'shutting down');

  // A hook that hangs must not hold the container open forever; the timer is
  // unref'd so it never itself keeps the process alive.
  const timer = setTimeout(() => {
    log.fatal({ reason }, 'shutdown timed out — forcing exit');
    process.exit(1);
  }, config.shutdown.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  const failures = await runHooks();
  clearTimeout(timer);

  log.info({ reason, failures }, 'shutdown complete');
  process.exit(failures > 0 && exitCode === 0 ? 1 : exitCode);
}

/**
 * Install signal and fatal-error handlers. Safe to call more than once.
 */
export function installShutdownHandlers() {
  if (installed) return;
  installed = true;

  process.on('SIGINT', () => {
    // Newline first: Ctrl+C echoes `^C` and the log line would otherwise
    // start mid-column.
    process.stdout.write('\n');
    void shutdown('SIGINT', 130);
  });

  process.on('SIGTERM', () => void shutdown('SIGTERM', 143));

  process.on('uncaughtException', (err) => {
    log.fatal({ err }, 'uncaught exception');
    void shutdown('uncaughtException', 1);
  });

  process.on('unhandledRejection', (reason) => {
    log.fatal({ err: reason }, 'unhandled promise rejection');
    void shutdown('unhandledRejection', 1);
  });
}

/** Test seam: forget every registered hook. */
export function resetShutdownHooks() {
  hooks.length = 0;
  shuttingDown = false;
}
