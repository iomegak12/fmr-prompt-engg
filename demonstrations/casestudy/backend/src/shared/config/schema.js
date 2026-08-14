// @ts-check
/**
 * Environment variable schema.
 *
 * This is the single place that knows what a valid PortGate environment looks
 * like. Validation is strict and fail-fast: the process must not reach the
 * listening state with a half-configured session secret or a missing database
 * URL, because both fail later as a customer-visible error rather than a
 * startup error.
 *
 * @module shared/config/schema
 */

import Joi from 'joi';

/** Environments the service recognises. */
export const ENVIRONMENTS = /** @type {const} */ (['development', 'test', 'uat', 'production']);

/**
 * Joi schema for `process.env`. Unknown keys are permitted — the OS supplies
 * plenty of its own — but every key PortGate reads must appear here.
 */
export const envSchema = Joi.object({
  // --- Service identity ----------------------------------------------------
  SERVICE_NAME: Joi.string().min(1).default('portgate-api'),
  SERVICE_DESCRIPTION: Joi.string().allow('').default(''),
  SERVICE_VERSION: Joi.string().default('0.0.0'),
  SERVICE_ENV: Joi.string()
    .valid(...ENVIRONMENTS)
    .default('development'),
  SERVICE_PORT: Joi.number().port().default(8787),
  SERVICE_HOST: Joi.string().default('0.0.0.0'),
  SERVICE_BASE_PATH: Joi.string()
    .pattern(/^\/[\w\-/]*$/)
    .default('/api/v1'),
  SERVICE_OWNER: Joi.string().allow('').default(''),
  SERVICE_SUPPORT_EMAIL: Joi.string().allow('').default(''),

  // LLD 26.3 / 26.4 express every schedule in IST. Anything else shifts the
  // batch window and the watchdog cut-off without any visible symptom.
  TZ: Joi.string().default('Asia/Kolkata'),

  // --- Logging -------------------------------------------------------------
  LOG_LEVEL: Joi.string()
    .valid('trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent')
    .default('info'),
  LOG_PRETTY: Joi.boolean().default(false),

  // --- Database ------------------------------------------------------------
  DATABASE_URL: Joi.string().uri({ scheme: ['postgres', 'postgresql'] }).required(),
  DATABASE_POOL_MAX: Joi.number().integer().min(1).max(100).default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: Joi.number().integer().min(0).default(15000),

  // --- Session (BRD NFR-08) ------------------------------------------------
  SESSION_SECRET: Joi.string().min(16).required().messages({
    'string.min': 'SESSION_SECRET must be at least 16 characters',
  }),
  SESSION_NAME: Joi.string().default('portgate.sid'),
  SESSION_IDLE_MINUTES: Joi.number().integer().min(1).default(5),
  SESSION_COOKIE_SECURE: Joi.boolean().default(false),

  // --- Rate limiting -------------------------------------------------------
  RATE_LIMIT_MAX: Joi.number().integer().min(1).default(100),
  RATE_LIMIT_WINDOW_MS: Joi.number().integer().min(1000).default(60000),
  RATE_LIMIT_BUCKET_MS: Joi.number().integer().min(100).default(30000),
  TRUST_PROXY_HOPS: Joi.number().integer().min(0).max(10).default(1),

  // --- API documentation ---------------------------------------------------
  DOCS_ENABLED: Joi.boolean().default(true),
  DOCS_PATH: Joi.string().pattern(/^\//).default('/docs'),
  OPENAPI_PATH: Joi.string().pattern(/^\//).default('/openapi.json'),

  // --- Observability -------------------------------------------------------
  METRICS_ENABLED: Joi.boolean().default(true),
  METRICS_PATH: Joi.string().pattern(/^\//).default('/metrics'),
  OTEL_ENABLED: Joi.boolean().default(false),
  OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string().uri().default('http://localhost:4318'),
  OTEL_SERVICE_NAME: Joi.string().default('portgate-api'),

  // --- Contract enforcement (LLD 4.5) --------------------------------------
  VALIDATE_REQUESTS: Joi.boolean().default(true),
  VALIDATE_RESPONSES: Joi.boolean().default(true),

  // --- Batch ---------------------------------------------------------------
  // Relative paths resolve against the back-end package root. `../data/...`
  // puts them at the repository root, which is what docker-compose bind-mounts
  // into the batch container — so a local run and a container run read the same
  // drop directory rather than two that merely look alike.
  INBOUND_DIR: Joi.string().default('../data/inbound'),
  ARCHIVE_DIR: Joi.string().default('../data/archive'),
  REJECT_DIR: Joi.string().default('../data/reject'),
  SCHEDULER_ENABLED: Joi.boolean().default(false),
  BATCH_CRON: Joi.string().default('0 6 * * *'),
  BATCH_WATCHDOG_CUTOFF: Joi.string()
    .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default('08:00'),

  // --- Alerting ------------------------------------------------------------
  SMTP_HOST: Joi.string().default('localhost'),
  SMTP_PORT: Joi.number().port().default(1025),
  SMTP_SECURE: Joi.boolean().default(false),
  ALERT_FROM: Joi.string().default('portgate-batch@example.internal'),
  ALERT_TO: Joi.string().default('portgate-ops@example.internal'),

  // --- Shutdown ------------------------------------------------------------
  SHUTDOWN_TIMEOUT_MS: Joi.number().integer().min(1000).default(10000),
})
  .unknown(true)
  .prefs({ abortEarly: false, convert: true });

/**
 * Rules that cannot be expressed per-key, checked after the schema passes.
 *
 * @param {Record<string, any>} env validated environment
 * @returns {string[]} human-readable problems; empty when the environment is sound
 */
export function crossFieldIssues(env) {
  /** @type {string[]} */
  const issues = [];

  if (env.RATE_LIMIT_BUCKET_MS > env.RATE_LIMIT_WINDOW_MS) {
    issues.push('RATE_LIMIT_BUCKET_MS must not exceed RATE_LIMIT_WINDOW_MS');
  }

  if (env.RATE_LIMIT_WINDOW_MS % env.RATE_LIMIT_BUCKET_MS !== 0) {
    issues.push('RATE_LIMIT_WINDOW_MS must be a whole multiple of RATE_LIMIT_BUCKET_MS');
  }

  if (env.SERVICE_ENV === 'production') {
    if (env.SESSION_SECRET.includes('change-me') || env.SESSION_SECRET.includes('local-dev')) {
      issues.push('SESSION_SECRET still carries a placeholder value in a production environment');
    }
    if (env.SESSION_COOKIE_SECURE !== true) {
      issues.push('SESSION_COOKIE_SECURE must be true in a production environment');
    }
  }

  return issues;
}
