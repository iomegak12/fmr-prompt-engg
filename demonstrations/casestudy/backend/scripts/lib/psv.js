// @ts-check
/**
 * Pipe-delimited file writer for the four inbound feeds (LLD 10.1).
 *
 * Every file shares one structure:
 *
 *   H|<file_type>|<as_of_date YYYYMMDD>|<generated_at YYYYMMDDHHMMSS>|<source_id>
 *   D|<field>|<field>|...
 *   T|<detail_record_count>|<control_total>
 *
 * The control total is summed with `decimal.js`, never with `+`. The batch
 * recomputes it the same way and VR-10 requires an EXACT match to 4dp — a
 * generator that summed in floating point would emit trailers that fail
 * validation on a large file, and the failure would look like a batch defect
 * rather than a generator defect.
 *
 * @module scripts/lib/psv
 */

import fs from 'node:fs';
import path from 'node:path';
import { Decimal } from 'decimal.js';

/** Scale used for every control total and every monetary field (LLD 10.1). */
export const SCALE = 4;

/**
 * `YYYYMMDD` — the date format every inbound file uses.
 *
 * @param {Date} date
 * @returns {string}
 */
export function yyyymmdd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * `YYYYMMDDHHMMSS` — the header's generated-at stamp.
 *
 * @param {Date} date
 * @returns {string}
 */
export function yyyymmddhhmmss(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyymmdd(date)}${hh}${mi}${ss}`;
}

/**
 * `YYYY-MM-DD` — the ISO form used in SQL and log output.
 *
 * @param {Date} date
 * @returns {string}
 */
export function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Add days to a date without mutating it. Uses local time deliberately: the
 * business date is an IST calendar date, not an instant.
 *
 * @param {Date} date
 * @param {number} days
 * @returns {Date}
 */
export function addDays(date, days) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * True for Saturday and Sunday. Price files are produced on trading days only,
 * so a generated 60-day history should skip weekends or the trend chart shows
 * flat weekend steps that no real market produces.
 *
 * @param {Date} date
 * @returns {boolean}
 */
export function isWeekend(date) {
  const day = date.getDay();
  return day === 0 || day === 6;
}

/**
 * Format a decimal to the file scale.
 *
 * @param {Decimal.Value} value
 * @returns {string}
 */
export function amount(value) {
  return new Decimal(value).toFixed(SCALE);
}

/**
 * Sum a column exactly.
 *
 * @param {Decimal.Value[]} values
 * @returns {Decimal}
 */
export function sum(values) {
  return values.reduce(
    /** @param {Decimal} acc @param {Decimal.Value} v */
    (acc, v) => acc.plus(new Decimal(v)),
    new Decimal(0),
  );
}

/**
 * @typedef {object} PsvFile
 * @property {string} fileType     header file_type, e.g. `HOLDINGS`
 * @property {Date}   asOfDate     header as_of_date; must match the filename
 * @property {string} sourceId     header source_id, e.g. `CDSL`
 * @property {string[][]} rows     detail rows WITHOUT the leading `D`
 * @property {Decimal.Value} controlTotal trailer control total
 * @property {Date} [generatedAt]
 */

/**
 * Render a complete file to a string.
 *
 * @param {PsvFile} file
 * @returns {string}
 */
export function renderPsv(file) {
  const generatedAt = file.generatedAt ?? new Date();
  const lines = [
    `H|${file.fileType}|${yyyymmdd(file.asOfDate)}|${yyyymmddhhmmss(generatedAt)}|${file.sourceId}`,
    ...file.rows.map((r) => `D|${r.join('|')}`),
    `T|${file.rows.length}|${amount(file.controlTotal)}`,
  ];
  // Trailing newline: POSIX text-file convention, and `csv-parse` treats a
  // final line without one as a record either way.
  return `${lines.join('\n')}\n`;
}

/**
 * Write a file to disk, creating the directory if needed.
 *
 * @param {string} filePath
 * @param {PsvFile} file
 * @returns {{ path: string, records: number, controlTotal: string, bytes: number }}
 */
export function writePsv(filePath, file) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = renderPsv(file);
  // UTF-8, no BOM (LLD 10.1). Node writes no BOM unless asked, but the
  // requirement is explicit so the absence is deliberate rather than incidental.
  fs.writeFileSync(filePath, content, { encoding: 'utf8' });
  return {
    path: filePath,
    records: file.rows.length,
    controlTotal: amount(file.controlTotal),
    bytes: Buffer.byteLength(content, 'utf8'),
  };
}

/**
 * Parse a rendered file back and re-derive its control total.
 *
 * This is the generator's self-check: if a file it produced cannot satisfy
 * VR-09 and VR-10 when read back, the fixture is wrong and every downstream
 * test built on it would be testing the wrong thing.
 *
 * @param {string} content
 * @param {(row: string[]) => Decimal.Value} totalOf per-row contribution
 * @returns {{ ok: boolean, declaredCount: number, actualCount: number, declaredTotal: string, actualTotal: string }}
 */
export function verifyPsv(content, totalOf) {
  const lines = content.split('\n').filter((l) => l.length > 0);
  const details = lines.filter((l) => l.startsWith('D|')).map((l) => l.split('|').slice(1));
  const trailer = lines[lines.length - 1].split('|');

  const declaredCount = Number(trailer[1]);
  const declaredTotal = trailer[2];
  const actualTotal = amount(sum(details.map(totalOf)));

  return {
    ok: declaredCount === details.length && declaredTotal === actualTotal,
    declaredCount,
    actualCount: details.length,
    declaredTotal,
    actualTotal,
  };
}
