// @ts-check
/**
 * Validation rule catalogue VR-01 to VR-23 (LLD 11.1).
 *
 * Three passes, in order. **A file failing any FATAL rule is not loaded, and
 * the previous successful load is retained in full** (BRD DR-04).
 *
 *   Pass 1  structural  — is this a well-formed H/D/T file?
 *   Pass 2  control     — does it agree with its own trailer, and is its date sane?
 *   Pass 3  referential — do the values resolve, and are they in range?
 *
 * Severity is the whole design here:
 *   FATAL  reject the file; nothing is written; freshness goes STALE
 *   WARN   skip the record or flag the holding; the load PROCEEDS
 *   INFO   note it; the load proceeds unchanged
 *
 * Getting a severity wrong is how a missing price turns into a total outage,
 * or how a genuinely corrupt file gets loaded anyway.
 *
 * PURE — no database, no filesystem. Referential checks take the reference sets
 * as arguments so this file stays testable without a connection.
 *
 * @module modules/ingestion/FileValidator
 */

import { Decimal } from 'decimal.js';
import { EXPECTED_FIELD_COUNT, parseFileName } from './PipeFileParser.js';

/** @typedef {'FATAL'|'WARN'|'INFO'} Severity */

/**
 * @typedef {object} Finding
 * @property {string} rule VR-nn
 * @property {Severity} severity
 * @property {string} category data_quality_log category
 * @property {string} message
 * @property {string} [isin]
 * @property {number} [lineNumber]
 */

/**
 * @typedef {object} ValidationResult
 * @property {boolean} accepted false when any FATAL finding was raised
 * @property {Finding[]} findings
 * @property {number[]} skippedLines detail lines a WARN removed from the load
 */

/** ISIN format, identical to the CHECK constraint on `security_master`. */
const ISIN_PATTERN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/** `YYYYMMDD`. */
const DATE_PATTERN = /^\d{8}$/;

/**
 * @param {string} yyyymmdd
 * @returns {Date | null}
 */
function toDate(yyyymmdd) {
  if (!DATE_PATTERN.test(yyyymmdd)) return null;
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  const date = new Date(year, month - 1, day);
  // Rejects 20260231: the Date constructor rolls it forward to March.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}

/**
 * Positive-decimal test that never converts to a JavaScript number (MC-03).
 *
 * @param {string} value
 * @returns {boolean}
 */
function isPositiveDecimal(value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    const decimal = new Decimal(value);
    return decimal.isFinite() && decimal.greaterThan(0);
  } catch {
    return false;
  }
}

/**
 * The control-total contribution of one detail row, per file type (LLD 10).
 *
 * @param {string} fileType
 * @param {string[]} fields
 * @returns {Decimal}
 */
function controlContribution(fileType, fields) {
  switch (fileType) {
    case 'HOLDINGS':
      return new Decimal(fields[2] || '0');
    case 'HISTTXN':
      return new Decimal(fields[4] || '0').times(new Decimal(fields[5] || '0'));
    case 'PRICES':
      return new Decimal(fields[2] || '0');
    // SECMASTER and CAEXCL carry no numeric amount; the trailer repeats the
    // record count instead (LLD 10.5).
    default:
      return new Decimal(1);
  }
}

/**
 * @typedef {object} ValidationContext
 * @property {Set<string>} knownAccounts BO account numbers in `demat_account`
 * @property {Set<string>} knownIsins ISINs in `security_master`
 * @property {string | null} publishedAsOfDate ISO, or null before the first run
 * @property {Date} [now] injectable clock, for testing future-date rules
 * @property {boolean} [allowReplay] Operations override for VR-12
 */

/**
 * Run the full catalogue against a parsed file.
 *
 * @param {import('./PipeFileParser.js').ParsedFile} file
 * @param {ValidationContext} context
 * @returns {ValidationResult}
 */
export function validate(file, context) {
  /** @type {Finding[]} */
  const findings = [];
  /** @type {number[]} */
  const skippedLines = [];
  const now = context.now ?? new Date();

  /**
   * @param {string} rule
   * @param {Severity} severity
   * @param {string} category
   * @param {string} message
   * @param {{ isin?: string, lineNumber?: number }} [extra]
   */
  const add = (rule, severity, category, message, extra = {}) => {
    findings.push({ rule, severity, category, message, ...extra });
  };

  const fatal = () => findings.some((f) => f.severity === 'FATAL');

  // =========================================================================
  // Pass 1 — Structural
  // =========================================================================

  if (file.lineCount === 0) {
    add('VR-01', 'FATAL', 'FILE_REJECTED', 'File is empty or could not be parsed');
    return { accepted: false, findings, skippedLines };
  }

  if (!file.encodingValid) {
    add('VR-08', 'FATAL', 'FILE_REJECTED', 'File is not valid UTF-8');
  }

  if (!file.header) {
    add('VR-02', 'FATAL', 'FILE_REJECTED', 'First record is not a header (type H)');
  }

  if (!file.trailer) {
    add('VR-03', 'FATAL', 'FILE_REJECTED', 'Last record is not a trailer (type T)');
  }

  const fromName = parseFileName(file.fileName);
  if (!fromName) {
    add(
      'VR-04',
      'FATAL',
      'FILE_REJECTED',
      `Filename "${file.fileName}" does not match PORTGATE_<TYPE>_<YYYYMMDD>.psv`,
    );
  }

  // Everything below needs a header and a recognisable filename.
  if (!file.header || !fromName) {
    return { accepted: false, findings, skippedLines };
  }

  const header = file.header;
  const declaredType = fromName.fileType;

  if (header.fileType !== declaredType) {
    add(
      'VR-04',
      'FATAL',
      'FILE_REJECTED',
      `Header file_type "${header.fileType}" does not match the filename type "${declaredType}"`,
    );
  }

  if (header.asOfDate !== fromName.asOfDate) {
    add(
      'VR-05',
      'FATAL',
      'FILE_REJECTED',
      `Header as_of_date "${header.asOfDate}" does not match the filename date "${fromName.asOfDate}"`,
    );
  }

  // Every intermediate record must be a detail record.
  const intermediate = file.recordTypes.slice(1, file.trailer ? -1 : undefined);
  const stray = intermediate.findIndex((t) => t !== 'D');
  if (stray !== -1) {
    add(
      'VR-06',
      'FATAL',
      'FILE_REJECTED',
      `Record ${stray + 2} has type "${intermediate[stray]}"; every intermediate record must be D`,
    );
  }

  const expectedFields = EXPECTED_FIELD_COUNT[/** @type {keyof typeof EXPECTED_FIELD_COUNT} */ (declaredType)];
  if (expectedFields !== undefined) {
    for (const detail of file.details) {
      if (detail.fields.length !== expectedFields) {
        add(
          'VR-07',
          'FATAL',
          'FILE_REJECTED',
          `Detail record has ${detail.fields.length} fields; ${declaredType} requires ${expectedFields}`,
          { lineNumber: detail.lineNumber },
        );
        break; // one report is enough to reject the file
      }
    }
  }

  if (fatal()) return { accepted: false, findings, skippedLines };

  // =========================================================================
  // Pass 2 — Control
  // =========================================================================

  const trailer = /** @type {import('./PipeFileParser.js').ParsedTrailer} */ (file.trailer);

  if (Number(trailer.recordCount) !== file.details.length) {
    add(
      'VR-09',
      'FATAL',
      'FILE_REJECTED',
      `Trailer declares ${trailer.recordCount} records; the file contains ${file.details.length}`,
    );
  }

  // Compared as a STRING at 4dp. Comparing as numbers would reintroduce exactly
  // the float drift the whole design exists to avoid (LLD 4.4).
  try {
    const recomputed = file.details
      .reduce((acc, d) => acc.plus(controlContribution(declaredType, d.fields)), new Decimal(0))
      .toFixed(4);
    const declared = new Decimal(trailer.controlTotal || '0').toFixed(4);
    if (recomputed !== declared) {
      add(
        'VR-10',
        'FATAL',
        'FILE_REJECTED',
        `Trailer control total ${declared} does not match the recomputed total ${recomputed}`,
      );
    }
  } catch {
    add('VR-10', 'FATAL', 'FILE_REJECTED', `Trailer control total "${trailer.controlTotal}" is not numeric`);
  }

  const asOf = toDate(header.asOfDate);
  if (!asOf) {
    add('VR-11', 'FATAL', 'FILE_REJECTED', `Header as_of_date "${header.asOfDate}" is not a valid date`);
  } else {
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    if (asOf.getTime() > endOfToday.getTime()) {
      add('VR-11', 'FATAL', 'FILE_REJECTED', `Header as_of_date ${header.asOfDate} is in the future`);
    }

    // VR-12 prevents a stale file re-processing and silently rolling the book of
    // record BACKWARDS. An intentional replay of an older date is an Operations
    // action performed with an explicit override.
    if (context.publishedAsOfDate) {
      const published = new Date(`${context.publishedAsOfDate}T00:00:00`);
      if (asOf.getTime() < published.getTime()) {
        if (context.allowReplay) {
          add(
            'VR-12',
            'INFO',
            'REPLAY_OVERRIDE',
            `As-Of ${header.asOfDate} precedes the published date ${context.publishedAsOfDate}; ` +
              `loaded under an explicit Operations replay override`,
          );
        } else {
          add(
            'VR-12',
            'FATAL',
            'FILE_REJECTED',
            `Header as_of_date ${header.asOfDate} is older than the published As-Of date ` +
              `${context.publishedAsOfDate}. Re-processing would roll the book of record backwards. ` +
              `Use the Operations replay override if this is intentional.`,
          );
        }
      }
    }
  }

  if (fatal()) return { accepted: false, findings, skippedLines };

  // =========================================================================
  // Pass 3 — Referential and domain
  // =========================================================================

  for (const detail of file.details) {
    const f = detail.fields;
    const line = detail.lineNumber;

    switch (declaredType) {
      case 'HOLDINGS': {
        const [account, isin, quantity] = f;

        if (!context.knownAccounts.has(account)) {
          add('VR-13', 'FATAL', 'FILE_REJECTED', `BO account "${account}" is not a known demat account`, { lineNumber: line });
          break;
        }
        if (!ISIN_PATTERN.test(isin)) {
          add('VR-14', 'FATAL', 'FILE_REJECTED', `ISIN "${isin}" fails the format check`, { isin, lineNumber: line });
          break;
        }
        // WARN, not FATAL: an unknown ISIN costs one holding, not the day.
        if (!context.knownIsins.has(isin)) {
          add('VR-15', 'WARN', 'ISIN_NOT_IN_MASTER', `ISIN ${isin} is absent from the security master; record skipped`, { isin, lineNumber: line });
          skippedLines.push(line);
          break;
        }
        if (!isPositiveDecimal(quantity)) {
          add('VR-16', 'FATAL', 'FILE_REJECTED', `Quantity "${quantity}" is not a number greater than zero`, { isin, lineNumber: line });
        }
        break;
      }

      case 'HISTTXN': {
        const [account, isin, type, txnDate, quantity, price] = f;

        if (!context.knownAccounts.has(account)) {
          add('VR-13', 'FATAL', 'FILE_REJECTED', `BO account "${account}" is not a known demat account`, { lineNumber: line });
          break;
        }
        if (!ISIN_PATTERN.test(isin)) {
          add('VR-14', 'FATAL', 'FILE_REJECTED', `ISIN "${isin}" fails the format check`, { isin, lineNumber: line });
          break;
        }
        if (!context.knownIsins.has(isin)) {
          add('VR-15', 'WARN', 'ISIN_NOT_IN_MASTER', `ISIN ${isin} is absent from the security master; record skipped`, { isin, lineNumber: line });
          skippedLines.push(line);
          break;
        }
        if (type !== 'BUY') {
          add('VR-14', 'FATAL', 'FILE_REJECTED', `Transaction type "${type}" is not BUY; R1 has no sell feed (BRD DR-13)`, { isin, lineNumber: line });
          break;
        }
        if (!isPositiveDecimal(quantity)) {
          add('VR-16', 'FATAL', 'FILE_REJECTED', `Quantity "${quantity}" is not a number greater than zero`, { isin, lineNumber: line });
          break;
        }
        if (!isPositiveDecimal(price)) {
          add('VR-17', 'FATAL', 'FILE_REJECTED', `Price "${price}" is not a number greater than zero`, { isin, lineNumber: line });
          break;
        }
        {
          const parsed = toDate(txnDate);
          const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
          if (!parsed || parsed.getTime() > endOfToday.getTime()) {
            add('VR-18', 'FATAL', 'FILE_REJECTED', `Transaction date "${txnDate}" is invalid or in the future`, { isin, lineNumber: line });
          }
        }
        break;
      }

      case 'PRICES': {
        const [isin, priceDate, close] = f;

        if (!ISIN_PATTERN.test(isin)) {
          add('VR-14', 'FATAL', 'FILE_REJECTED', `ISIN "${isin}" fails the format check`, { isin, lineNumber: line });
          break;
        }
        if (!context.knownIsins.has(isin)) {
          add('VR-15', 'WARN', 'ISIN_NOT_IN_MASTER', `Price supplied for unknown ISIN ${isin}; record skipped`, { isin, lineNumber: line });
          skippedLines.push(line);
          break;
        }
        if (!toDate(priceDate)) {
          add('VR-18', 'FATAL', 'FILE_REJECTED', `Price date "${priceDate}" is not a valid date`, { isin, lineNumber: line });
          break;
        }
        if (!isPositiveDecimal(close)) {
          add('VR-17', 'FATAL', 'FILE_REJECTED', `Close price "${close}" is not a number greater than zero`, { isin, lineNumber: line });
        }
        break;
      }

      case 'SECMASTER': {
        const [isin, , , assetClass, sector] = f;

        if (!ISIN_PATTERN.test(isin)) {
          add('VR-14', 'FATAL', 'FILE_REJECTED', `ISIN "${isin}" fails the format check`, { isin, lineNumber: line });
          break;
        }
        if (assetClass !== 'EQUITY' && assetClass !== 'ETF') {
          add('VR-19', 'FATAL', 'FILE_REJECTED', `Asset class "${assetClass}" is not EQUITY or ETF`, { isin, lineNumber: line });
          break;
        }
        // INFO, not WARN. An unclassified sector is legitimate (BRD FR-27); the
        // log entry exists so Operations can see the backlog, not to flag a fault.
        if (!sector || sector.trim() === '') {
          add('VR-22', 'INFO', 'SECTOR_MISSING', `Security ${isin} has no sector; presented as "Unclassified"`, { isin, lineNumber: line });
        }
        break;
      }

      case 'CAEXCL': {
        const [isin] = f;
        if (!ISIN_PATTERN.test(isin)) {
          add('VR-14', 'FATAL', 'FILE_REJECTED', `ISIN "${isin}" fails the format check`, { isin, lineNumber: line });
        }
        break;
      }

      default:
        break;
    }
  }

  // VR-20 — duplicate (account, ISIN) within one holdings file.
  if (declaredType === 'HOLDINGS') {
    const seen = new Set();
    for (const detail of file.details) {
      const key = `${detail.fields[0]}|${detail.fields[1]}`;
      if (seen.has(key)) {
        add(
          'VR-20',
          'FATAL',
          'FILE_REJECTED',
          `Duplicate (account, ISIN) pair ${key} within the holdings file`,
          { isin: detail.fields[1], lineNumber: detail.lineNumber },
        );
        break;
      }
      seen.add(key);
    }
  }

  return { accepted: !fatal(), findings, skippedLines };
}

export default { validate };
