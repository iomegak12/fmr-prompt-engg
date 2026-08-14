// @ts-check
/**
 * Operations alerting (LLD 26.5; BRD FR-34, HLD 8.5).
 *
 * SMTP is a BEST-EFFORT channel. An unreachable mail server is logged as ERROR
 * and does NOT change the batch outcome — the external watchdog (LLD 26.4) is
 * the independent backstop precisely because SMTP can itself be down, and a
 * batch that succeeded must not be reported as failed because a mail relay
 * hiccuped.
 *
 * @module modules/alerting
 */

import nodemailer from 'nodemailer';

import config from '../../shared/config/index.js';
import { childLogger } from '../../shared/logging/index.js';

const log = childLogger('alerting');

/** @type {ReturnType<typeof nodemailer.createTransport> | null} */
let transporter = null;

/**
 * @returns {ReturnType<typeof nodemailer.createTransport>}
 */
function getTransporter() {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: config.alerting.smtpHost,
    port: config.alerting.smtpPort,
    secure: config.alerting.smtpSecure,
    // Mailpit accepts anything; a real relay would carry credentials here.
    tls: { rejectUnauthorized: false },
  });
  return transporter;
}

/**
 * Summarise the data quality log by category, for the alert body.
 *
 * LLD 11.3 requires this so a RECURRING warning is visible without anyone
 * querying the database.
 *
 * @param {{ severity: string, category: string }[]} findings
 * @returns {string}
 */
export function summariseFindings(findings) {
  if (findings.length === 0) return '  (none)';

  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const f of findings) {
    const key = `${f.severity} ${f.category}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `  ${String(count).padStart(5)}  ${key}`)
    .join('\n');
}

/**
 * Send an alert. Never throws.
 *
 * @param {{ subject: string, body: string }} message
 * @returns {Promise<boolean>} true when the message was accepted by the relay
 */
export async function send({ subject, body }) {
  try {
    const info = await getTransporter().sendMail({
      from: config.alerting.from,
      to: config.alerting.to,
      subject,
      text: body,
    });
    log.info({ messageId: info.messageId, to: config.alerting.to, subject }, 'alert sent');
    return true;
  } catch (err) {
    // Deliberately swallowed. See the module note: the batch outcome is
    // unaffected by an SMTP failure.
    log.error(
      { err, host: config.alerting.smtpHost, port: config.alerting.smtpPort },
      'SMTP unreachable — alert not delivered. The watchdog is the backstop (LLD 26.4).',
    );
    return false;
  }
}

/**
 * Failure alert (BRD FR-34).
 *
 * @param {{ runId: string, stage: string, reason: string, asOfDate: string|null, findings: { severity: string, category: string }[], traceId: string }} params
 * @returns {Promise<boolean>}
 */
export async function alertFailure({ runId, stage, reason, asOfDate, findings, traceId }) {
  const body = [
    `PortGate daily batch FAILED.`,
    ``,
    `  Run id      : ${runId}`,
    `  Stage       : ${stage}`,
    `  As-Of date  : ${asOfDate ?? '(not established)'}`,
    `  Trace id    : ${traceId}`,
    ``,
    `Reason:`,
    `  ${reason}`,
    ``,
    `IMPACT`,
    `  The previous successful load is STILL BEING SERVED and the dashboard`,
    `  remains available. Customers see the stale-data banner with the effective`,
    `  As-Of date (BRD FR-32, FR-33, FR-36). No customer-facing outage.`,
    ``,
    `Data quality findings this run:`,
    summariseFindings(findings),
    ``,
    `Rejected files are in the reject directory, retained for inspection.`,
  ].join('\n');

  return send({
    subject: `[PortGate] Batch FAILED at ${stage} — previous load still serving`,
    body,
  });
}

/**
 * Success alert carrying the data quality summary.
 *
 * Sent only when the run produced WARN or ERROR findings — a clean run needs no
 * mail, and an inbox that fills with routine success messages is an inbox
 * nobody reads when the failure arrives.
 *
 * @param {{ runId: string, asOfDate: string, positionsLoaded: number, lotsBuilt: number, findings: { severity: string, category: string }[] }} params
 * @returns {Promise<boolean>}
 */
export async function alertDataQuality({ runId, asOfDate, positionsLoaded, lotsBuilt, findings }) {
  const notable = findings.filter((f) => f.severity === 'WARN' || f.severity === 'ERROR');
  if (notable.length === 0) return false;

  const body = [
    `PortGate daily batch completed with data quality findings.`,
    ``,
    `  Run id      : ${runId}`,
    `  As-Of date  : ${asOfDate}`,
    `  Positions   : ${positionsLoaded}`,
    `  Lots built  : ${lotsBuilt}`,
    ``,
    `The load SUCCEEDED and data is published. The findings below did not`,
    `prevent the load and are reported so a recurring issue stays visible.`,
    ``,
    `Findings by category:`,
    summariseFindings(findings),
    ``,
    `Read data_quality_log as a CURRENT-STATE SNAPSHOT, not a ledger. It is`,
    `regenerated every run, so a warning that disappears next run means the`,
    `underlying issue was resolved.`,
  ].join('\n');

  return send({
    subject: `[PortGate] Batch succeeded for ${asOfDate} — ${notable.length} data quality finding(s)`,
    body,
  });
}
