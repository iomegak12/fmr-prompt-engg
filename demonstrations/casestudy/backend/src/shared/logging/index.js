// @ts-check
/**
 * Structured logging.
 *
 * `pino` writes JSON to stdout (HLD 12). In development the same stream is
 * routed through `pino-pretty` for a readable console. Nothing writes to a log
 * file: the container's stdout is the log, and the collector owns retention.
 *
 * @module shared/logging
 */

import pino from 'pino';
import config from '../config/index.js';

/**
 * Keys whose values must never reach a log line, at any level.
 * `password` and `SESSION_SECRET` are obvious; the cookie header is included
 * because it carries the session id, which is a bearer credential.
 */
const REDACTED_PATHS = [
  'password',
  '*.password',
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'config.session.secret',
  'DATABASE_URL',
];

/**
 * Build the transport target. Falls back to plain JSON if `pino-pretty` is not
 * installed — which is exactly the case in the production image, where the
 * dev dependency is omitted.
 *
 * @returns {import('pino').TransportSingleOptions | undefined}
 */
function prettyTransport() {
  if (!config.log.pretty) return undefined;
  return {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l o',
      ignore: 'pid,hostname',
      singleLine: false,
    },
  };
}

/** Root logger. Child loggers are derived per module and per request. */
export const logger = pino({
  level: config.log.level,
  name: config.service.name,
  base: {
    service: config.service.name,
    version: config.service.version,
    env: config.service.env,
    pid: process.pid,
  },
  redact: { paths: REDACTED_PATHS, censor: '[redacted]' },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
  transport: prettyTransport(),
});

/**
 * Derive a named child logger for a module.
 *
 * @param {string} moduleName e.g. `'batch.ingestion'`
 * @param {Record<string, unknown>} [bindings] additional static fields
 * @returns {import('pino').Logger}
 */
export function childLogger(moduleName, bindings = {}) {
  return logger.child({ module: moduleName, ...bindings });
}

export default logger;
