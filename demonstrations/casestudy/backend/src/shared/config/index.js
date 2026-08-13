// @ts-check
/**
 * Configuration loader.
 *
 * Loads `.env`, validates it against the schema, and exposes one deeply frozen
 * object. This is the ONLY module in the codebase permitted to read
 * `process.env` — everything else imports `config`. That rule is what makes
 * the startup banner an honest report of how the process is actually running.
 *
 * @module shared/config
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

import { envSchema, crossFieldIssues } from './schema.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path to the back-end package root (`backend/`). */
export const APP_ROOT = path.resolve(HERE, '../../..');

/**
 * Thrown when the environment cannot produce a usable configuration.
 * Carries every problem at once so a misconfigured deployment is fixed in one
 * pass rather than one restart per missing key.
 */
export class ConfigError extends Error {
  /**
   * @param {string[]} issues
   */
  constructor(issues) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Resolve a possibly-relative path from `.env` against the package root, so the
 * batch behaves identically whichever directory it is launched from.
 *
 * @param {string} value
 * @returns {string}
 */
function resolveFromRoot(value) {
  return path.isAbsolute(value) ? value : path.resolve(APP_ROOT, value);
}

/**
 * Recursively freeze an object graph.
 *
 * @template T
 * @param {T} obj
 * @returns {Readonly<T>}
 */
function deepFreeze(obj) {
  for (const value of Object.values(/** @type {any} */ (obj))) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) deepFreeze(value);
  }
  return Object.freeze(obj);
}

/**
 * Redact the password from a Postgres URL so it can be logged and bannered.
 *
 * @param {string} url
 * @returns {{ host: string, port: string, database: string, user: string, safeUrl: string }}
 */
export function describeDatabaseUrl(url) {
  try {
    const parsed = new URL(url);
    const database = parsed.pathname.replace(/^\//, '') || '(none)';
    const safe = new URL(url);
    if (safe.password) safe.password = '****';
    return {
      host: parsed.hostname,
      port: parsed.port || '5432',
      database,
      user: parsed.username || '(none)',
      safeUrl: safe.toString(),
    };
  } catch {
    return { host: '(unparseable)', port: '-', database: '-', user: '-', safeUrl: '(redacted)' };
  }
}

/**
 * @typedef {ReturnType<typeof buildConfig>} AppConfig
 */

/**
 * Shape the validated flat environment into the nested object the application
 * consumes.
 *
 * @param {Record<string, any>} env
 */
function buildConfig(env) {
  const db = describeDatabaseUrl(env.DATABASE_URL);

  return deepFreeze({
    service: {
      name: env.SERVICE_NAME,
      description: env.SERVICE_DESCRIPTION,
      version: env.SERVICE_VERSION,
      env: /** @type {'development'|'test'|'uat'|'production'} */ (env.SERVICE_ENV),
      port: env.SERVICE_PORT,
      host: env.SERVICE_HOST,
      basePath: env.SERVICE_BASE_PATH,
      owner: env.SERVICE_OWNER,
      supportEmail: env.SERVICE_SUPPORT_EMAIL,
      timezone: env.TZ,
      isProduction: env.SERVICE_ENV === 'production',
      isDevelopment: env.SERVICE_ENV === 'development',
    },
    log: {
      level: env.LOG_LEVEL,
      pretty: env.LOG_PRETTY,
    },
    database: {
      url: env.DATABASE_URL,
      safeUrl: db.safeUrl,
      host: db.host,
      port: db.port,
      name: db.database,
      user: db.user,
      poolMax: env.DATABASE_POOL_MAX,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    session: {
      secret: env.SESSION_SECRET,
      name: env.SESSION_NAME,
      idleMinutes: env.SESSION_IDLE_MINUTES,
      idleMs: env.SESSION_IDLE_MINUTES * 60_000,
      cookieSecure: env.SESSION_COOKIE_SECURE,
    },
    rateLimit: {
      max: env.RATE_LIMIT_MAX,
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      bucketMs: env.RATE_LIMIT_BUCKET_MS,
      trustProxyHops: env.TRUST_PROXY_HOPS,
    },
    docs: {
      enabled: env.DOCS_ENABLED,
      docsPath: env.DOCS_PATH,
      openapiPath: env.OPENAPI_PATH,
    },
    observability: {
      metricsEnabled: env.METRICS_ENABLED,
      metricsPath: env.METRICS_PATH,
      otelEnabled: env.OTEL_ENABLED,
      otelEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
      otelServiceName: env.OTEL_SERVICE_NAME,
    },
    contract: {
      validateRequests: env.VALIDATE_REQUESTS,
      validateResponses: env.VALIDATE_RESPONSES,
    },
    batch: {
      inboundDir: resolveFromRoot(env.INBOUND_DIR),
      archiveDir: resolveFromRoot(env.ARCHIVE_DIR),
      rejectDir: resolveFromRoot(env.REJECT_DIR),
      schedulerEnabled: env.SCHEDULER_ENABLED,
      cron: env.BATCH_CRON,
      watchdogCutoff: env.BATCH_WATCHDOG_CUTOFF,
    },
    alerting: {
      smtpHost: env.SMTP_HOST,
      smtpPort: env.SMTP_PORT,
      smtpSecure: env.SMTP_SECURE,
      from: env.ALERT_FROM,
      to: env.ALERT_TO,
    },
    shutdown: {
      timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    },
    runtime: {
      node: process.version,
      pid: process.pid,
      platform: `${process.platform}/${process.arch}`,
      startedAt: new Date().toISOString(),
    },
  });
}

/**
 * Load and validate configuration.
 *
 * @param {{ envFile?: string, source?: Record<string, any> }} [options]
 * @returns {AppConfig}
 * @throws {ConfigError} when the environment is unusable
 */
export function loadConfig(options = {}) {
  const envFile = options.envFile ?? path.join(APP_ROOT, '.env');
  if (!options.source && fs.existsSync(envFile)) {
    dotenv.config({ path: envFile });
  }

  const source = options.source ?? process.env;
  const { value, error } = envSchema.validate(source);

  if (error) {
    throw new ConfigError(error.details.map((d) => d.message));
  }

  const issues = crossFieldIssues(value);
  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  // Node reads TZ once, at first Date use. Setting it here — before anything
  // has formatted a date — is what makes Asia/Kolkata effective in-process.
  process.env.TZ = value.TZ;

  return buildConfig(value);
}

/** The process-wide configuration. Frozen; import it, never re-read `process.env`. */
export const config = loadConfig();

export default config;
