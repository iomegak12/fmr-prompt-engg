// @ts-check
/**
 * Startup banner.
 *
 * Printed to stdout before the service accepts traffic. Its job is to make the
 * running configuration obvious at a glance — an operator reading a container
 * log should be able to answer "which environment, which database, which
 * As-Of timezone" without exec-ing into the box.
 *
 * Secrets are never printed. The database line shows host, port, name and user;
 * the password is not read by this module at all.
 *
 * @module bootstrap/banner
 */

import chalk from 'chalk';
import figlet from 'figlet';
import config from '../shared/config/index.js';

/** Width of the framed block, in characters. */
const WIDTH = 78;
const LABEL_WIDTH = 22;

/** Per-environment accent, so a production banner never looks like a dev one. */
const ENV_STYLE = {
  development: { colour: chalk.cyan, tag: 'DEVELOPMENT' },
  test: { colour: chalk.magenta, tag: 'TEST' },
  uat: { colour: chalk.yellow, tag: 'UAT' },
  production: { colour: chalk.red.bold, tag: 'PRODUCTION' },
};

/**
 * @param {string} text
 * @returns {string}
 */
function renderFiglet(text) {
  try {
    return figlet.textSync(text, { font: 'Standard', horizontalLayout: 'default' });
  } catch {
    return text.toUpperCase();
  }
}

/**
 * Strip ANSI codes so padding maths counts visible characters, not escapes.
 *
 * @param {string} value
 * @returns {number}
 */
function visibleLength(value) {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b\[[0-9;]*m/g, '').length;
}

/**
 * @param {string} content
 * @returns {string}
 */
function frameLine(content) {
  const pad = Math.max(0, WIDTH - visibleLength(content));
  return `${chalk.gray('│')} ${content}${' '.repeat(pad)} ${chalk.gray('│')}`;
}

/**
 * @param {string} label
 * @param {string|number|boolean} value
 * @param {(s: string) => string} [valueStyle]
 * @returns {string}
 */
function row(label, value, valueStyle = chalk.white) {
  const key = chalk.gray(`${label}`.padEnd(LABEL_WIDTH, ' '));
  return frameLine(`${key}${valueStyle(String(value))}`);
}

/**
 * @param {string} title
 * @returns {string}
 */
function section(title) {
  return frameLine(chalk.gray.bold(title.toUpperCase()));
}

/**
 * @param {boolean} on
 * @returns {string}
 */
function flag(on) {
  return on ? chalk.green('enabled') : chalk.gray('disabled');
}

/**
 * Render the banner for a given runtime mode.
 *
 * @param {'serve'|'batch'|'migrate'} mode
 * @param {{ extra?: Array<[string, string|number|boolean]> }} [options]
 * @returns {string}
 */
export function renderBanner(mode, options = {}) {
  const env = ENV_STYLE[config.service.env] ?? ENV_STYLE.development;
  const top = chalk.gray(`╭${'─'.repeat(WIDTH + 2)}╮`);
  const mid = chalk.gray(`├${'─'.repeat(WIDTH + 2)}┤`);
  const bottom = chalk.gray(`╰${'─'.repeat(WIDTH + 2)}╯`);

  const modeLabel = { serve: 'SERVING API', batch: 'BATCH RUNNER', migrate: 'MIGRATION RUNNER' }[
    mode
  ];

  /** @type {string[]} */
  const lines = [];

  lines.push('');
  lines.push(
    renderFiglet('PortGate')
      .split('\n')
      .map((l) => env.colour(l))
      .join('\n'),
  );
  lines.push(chalk.gray(`  ${config.service.description}`));
  lines.push('');
  lines.push(top);

  lines.push(section('service'));
  lines.push(row('Name', config.service.name, chalk.white.bold));
  lines.push(row('Version', config.service.version));
  lines.push(row('Mode', modeLabel, chalk.white.bold));
  lines.push(row('Environment', env.tag, env.colour));
  lines.push(row('Owner', config.service.owner || '—'));
  lines.push(row('Support', config.service.supportEmail || '—'));

  lines.push(mid);
  lines.push(section('runtime'));
  lines.push(row('Node', process.version));
  lines.push(row('Platform', `${process.platform}/${process.arch}`));
  lines.push(row('Process ID', process.pid));
  lines.push(row('Timezone', config.service.timezone, chalk.white.bold));
  lines.push(row('Local time', new Date().toString()));

  if (mode === 'serve') {
    lines.push(mid);
    lines.push(section('endpoints'));
    const origin = `http://localhost:${config.service.port}`;
    lines.push(row('Listening on', `${config.service.host}:${config.service.port}`, chalk.white.bold));
    lines.push(row('API base', `${origin}${config.service.basePath}`, chalk.cyan));
    lines.push(row('Health', `${origin}/health`, chalk.cyan));
    lines.push(row('Readiness', `${origin}/health/ready`, chalk.cyan));
    if (config.docs.enabled) {
      lines.push(row('OpenAPI', `${origin}${config.docs.openapiPath}`, chalk.cyan));
      lines.push(row('Swagger UI', `${origin}${config.docs.docsPath}`, chalk.cyan));
    }
    if (config.observability.metricsEnabled) {
      lines.push(row('Metrics', `${origin}${config.observability.metricsPath}`, chalk.cyan));
    }

    lines.push(mid);
    lines.push(section('policy'));
    lines.push(
      row(
        'Rate limit',
        `${config.rateLimit.max} req / ${config.rateLimit.windowMs / 1000}s per IP ` +
          `(${config.rateLimit.bucketMs / 1000}s buckets)`,
      ),
    );
    lines.push(row('Session idle', `${config.session.idleMinutes} min sliding`));
    lines.push(row('Secure cookie', flag(config.session.cookieSecure)));
    lines.push(row('Request validation', flag(config.contract.validateRequests)));
    lines.push(row('Response validation', flag(config.contract.validateResponses)));
  }

  if (mode === 'batch') {
    lines.push(mid);
    lines.push(section('batch'));
    lines.push(row('Inbound', config.batch.inboundDir));
    lines.push(row('Archive', config.batch.archiveDir));
    lines.push(row('Reject', config.batch.rejectDir));
    lines.push(row('Scheduler', flag(config.batch.schedulerEnabled)));
    if (config.batch.schedulerEnabled) lines.push(row('Cron', config.batch.cron));
    lines.push(row('Watchdog cut-off', `${config.batch.watchdogCutoff} IST`));
    lines.push(row('Alerts to', config.alerting.to));
  }

  lines.push(mid);
  lines.push(section('dependencies'));
  lines.push(
    row('PostgreSQL', `${config.database.host}:${config.database.port}/${config.database.name}`),
  );
  lines.push(row('DB user', config.database.user));
  lines.push(row('DB pool max', config.database.poolMax));
  lines.push(row('SMTP', `${config.alerting.smtpHost}:${config.alerting.smtpPort}`));
  lines.push(
    row(
      'OpenTelemetry',
      config.observability.otelEnabled ? config.observability.otelEndpoint : 'disabled',
      config.observability.otelEnabled ? chalk.white : chalk.gray,
    ),
  );
  lines.push(row('Log level', config.log.level));

  if (options.extra?.length) {
    lines.push(mid);
    lines.push(section('run'));
    for (const [label, value] of options.extra) lines.push(row(label, value));
  }

  lines.push(bottom);
  lines.push('');

  return lines.join('\n');
}

/**
 * Print the banner. Written directly to stdout rather than through `pino`,
 * because a multi-line ASCII block inside a JSON log line helps nobody.
 *
 * @param {'serve'|'batch'|'migrate'} mode
 * @param {{ extra?: Array<[string, string|number|boolean]> }} [options]
 */
export function printBanner(mode, options = {}) {
  process.stdout.write(`${renderBanner(mode, options)}\n`);
}

export default printBanner;
