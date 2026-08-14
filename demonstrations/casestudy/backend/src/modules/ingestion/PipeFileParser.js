// @ts-check
/**
 * Pipe-delimited inbound file parser (LLD 10.1).
 *
 * Every inbound file shares one structure:
 *
 *   H|<file_type>|<as_of_date YYYYMMDD>|<generated_at YYYYMMDDHHMMSS>|<source_id>
 *   D|<field>|<field>|...
 *   T|<detail_record_count>|<control_total>
 *
 * Pipe delimiting was chosen over CSV because Indian security names routinely
 * contain commas, and the trailer carries the record count and control total in
 * the SAME file as the data — so BRD DR-03's three checks are satisfiable
 * without a companion `.ctl` file that could arrive late, arrive stale, or not
 * arrive at all.
 *
 * This module only PARSES. It makes no judgement about whether the content is
 * acceptable — that is `FileValidator`'s job, and keeping them apart is what
 * lets a structurally broken file still produce a precise diagnostic.
 *
 * @module modules/ingestion/PipeFileParser
 */

import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

/**
 * @typedef {object} ParsedHeader
 * @property {string} fileType
 * @property {string} asOfDate raw `YYYYMMDD`
 * @property {string} generatedAt raw `YYYYMMDDHHMMSS`
 * @property {string} sourceId
 */

/**
 * @typedef {object} ParsedDetail
 * @property {string[]} fields without the leading `D`
 * @property {number} lineNumber 1-based line in the source file
 */

/**
 * @typedef {object} ParsedTrailer
 * @property {string} recordCount raw, unparsed
 * @property {string} controlTotal raw, unparsed — compared as a STRING to 4dp
 */

/**
 * @typedef {object} ParsedFile
 * @property {string} filePath
 * @property {string} fileName
 * @property {ParsedHeader | null} header null when the first record is not `H`
 * @property {ParsedDetail[]} details
 * @property {ParsedTrailer | null} trailer null when the last record is not `T`
 * @property {string[]} recordTypes the leading character of every record, in order
 * @property {boolean} encodingValid
 * @property {number} lineCount
 */

/** The five inbound file types (LLD 10.2 to 10.5). */
export const FILE_TYPES = /** @type {const} */ ({
  HOLDINGS: 'HOLDINGS',
  HISTTXN: 'HISTTXN',
  CAEXCL: 'CAEXCL',
  PRICES: 'PRICES',
  SECMASTER: 'SECMASTER',
});

/** Expected detail field count per file type, used by VR-07. */
export const EXPECTED_FIELD_COUNT = {
  HOLDINGS: 3, // bo_account, isin, quantity
  HISTTXN: 6, // bo_account, isin, type, date, quantity, price
  CAEXCL: 2, // isin, reason
  PRICES: 3, // isin, price_date, close_price
  SECMASTER: 5, // isin, name, symbol, asset_class, sector
};

/**
 * `PORTGATE_<TYPE>_<YYYYMMDD>.psv`
 *
 * The filename is authoritative for the business date. VR-05 compares the
 * header against it, so a mismatch is detectable only because the two are
 * independent sources of the same fact.
 */
const FILENAME_PATTERN = /^PORTGATE_([A-Z]+)_(\d{8})\.psv$/i;

/**
 * Extract the declared type and date from a filename.
 *
 * @param {string} fileName
 * @returns {{ fileType: string, asOfDate: string } | null}
 */
export function parseFileName(fileName) {
  const match = FILENAME_PATTERN.exec(fileName);
  if (!match) return null;
  return { fileType: match[1].toUpperCase(), asOfDate: match[2] };
}

/**
 * Detect invalid UTF-8 (VR-08).
 *
 * Node's decoder substitutes U+FFFD for any byte sequence it cannot decode, so
 * the presence of that character in a file that should be plain ASCII-ish
 * security data is the signal. Checked against the RAW buffer rather than the
 * decoded string, because a legitimately-encoded U+FFFD would otherwise be
 * indistinguishable from a decoding failure.
 *
 * @param {Buffer} buffer
 * @returns {boolean}
 */
export function isValidUtf8(buffer) {
  const decoded = buffer.toString('utf8');
  return Buffer.compare(Buffer.from(decoded, 'utf8'), buffer) === 0;
}

/**
 * Parse a file from disk.
 *
 * Never throws on malformed content — a structurally broken file must reach the
 * validator so it produces a named VR failure rather than a stack trace.
 *
 * @param {string} filePath
 * @returns {ParsedFile}
 */
export function parseFile(filePath) {
  const fileName = path.basename(filePath);
  const buffer = fs.readFileSync(filePath);
  const encodingValid = isValidUtf8(buffer);

  // Strip a UTF-8 BOM if present. LLD 10.1 specifies "no BOM", but a BOM left
  // by a Windows editor would otherwise corrupt the first field of the header
  // and surface as a baffling VR-02 failure rather than an encoding problem.
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  /** @type {string[][]} */
  let rows = [];
  try {
    rows = parse(text, {
      delimiter: '|',
      // The data is positional, not quoted. Disabling quote handling means a
      // stray double-quote in a security name is data, not a parse error.
      quote: null,
      escape: null,
      relax_column_count: true,
      skip_empty_lines: true,
      trim: false,
      bom: false,
    });
  } catch {
    // A parse failure still yields an empty ParsedFile; VR-01/VR-02 report it.
    rows = [];
  }

  /** @type {ParsedHeader | null} */
  let header = null;
  /** @type {ParsedTrailer | null} */
  let trailer = null;
  /** @type {ParsedDetail[]} */
  const details = [];
  /** @type {string[]} */
  const recordTypes = [];

  rows.forEach((row, index) => {
    const type = row[0] ?? '';
    recordTypes.push(type);

    if (index === 0 && type === 'H') {
      header = {
        fileType: (row[1] ?? '').toUpperCase(),
        asOfDate: row[2] ?? '',
        generatedAt: row[3] ?? '',
        sourceId: row[4] ?? '',
      };
      return;
    }

    if (index === rows.length - 1 && type === 'T') {
      trailer = { recordCount: row[1] ?? '', controlTotal: row[2] ?? '' };
      return;
    }

    if (type === 'D') {
      details.push({ fields: row.slice(1), lineNumber: index + 1 });
    }
  });

  return {
    filePath,
    fileName,
    header,
    details,
    trailer,
    recordTypes,
    encodingValid,
    lineCount: rows.length,
  };
}

export default { parseFile, parseFileName, isValidUtf8, FILE_TYPES, EXPECTED_FIELD_COUNT };
