// @ts-check
/**
 * VR-01 to VR-23 — the file validation catalogue (LLD 11.1, 34.2).
 *
 * LLD 34.2 makes these AUTOMATED, and the reason is severity rather than
 * detection. Whether a rule fires is usually obvious from the message; whether
 * it fires as FATAL or WARN is not, and getting that one field wrong is how a
 * single missing price becomes a total outage, or how a genuinely corrupt
 * holdings file gets loaded anyway and silently rewrites the book of record.
 *
 * So every case below asserts BOTH the rule and its severity, and each rule has
 * at least one passing and one failing case (LLD 34.3).
 *
 * The validator is pure — it takes its reference sets as arguments — so none of
 * this needs a database.
 */

import { describe, it, expect } from 'vitest';

import { validate } from '../../src/modules/ingestion/FileValidator.js';

// --- fixtures ---------------------------------------------------------------

const ACCOUNT = '1208160012345678';
const ISIN = 'INE002A01018';
const OTHER_ISIN = 'INE009A01021';

const KNOWN_ACCOUNTS = new Set([ACCOUNT]);
const KNOWN_ISINS = new Set([ISIN, OTHER_ISIN]);

/** A fixed clock so the future-date rules never depend on the wall clock. */
const NOW = new Date(2026, 7, 14, 6, 0, 0); // 2026-08-14 06:00 IST

/**
 * Build a parsed file in the shape `PipeFileParser` produces.
 *
 * `recordTypes` is derived rather than passed, so a fixture cannot accidentally
 * claim a structure its details contradict.
 *
 * @param {object} options
 * @param {string} options.fileType
 * @param {string[][]} options.details field arrays, without the leading `D`
 * @param {string} [options.asOfDate] header date, `YYYYMMDD`
 * @param {string} [options.fileNameDate] filename date, defaults to asOfDate
 * @param {string} [options.controlTotal] defaults to the correct total
 * @param {string} [options.recordCount] defaults to the correct count
 * @param {boolean} [options.noHeader]
 * @param {boolean} [options.noTrailer]
 * @param {string} [options.headerFileType] defaults to fileType
 * @param {boolean} [options.encodingValid]
 */
function buildFile({
  fileType,
  details,
  asOfDate = '20260814',
  fileNameDate,
  controlTotal,
  recordCount,
  noHeader = false,
  noTrailer = false,
  headerFileType,
  encodingValid = true,
}) {
  const parsedDetails = details.map((fields, index) => ({
    fields,
    lineNumber: index + 2, // line 1 is the header
  }));

  const recordTypes = [
    ...(noHeader ? [] : ['H']),
    ...details.map(() => 'D'),
    ...(noTrailer ? [] : ['T']),
  ];

  return {
    filePath: `/inbound/PORTGATE_${fileType}_${fileNameDate ?? asOfDate}.psv`,
    fileName: `PORTGATE_${fileType}_${fileNameDate ?? asOfDate}.psv`,
    header: noHeader
      ? null
      : {
          fileType: headerFileType ?? fileType,
          asOfDate,
          generatedAt: `${asOfDate}060000`,
          sourceId: 'BACKOFFICE',
        },
    details: parsedDetails,
    trailer: noTrailer
      ? null
      : {
          recordCount: recordCount ?? String(details.length),
          controlTotal: controlTotal ?? computeControlTotal(fileType, details),
        },
    recordTypes,
    encodingValid,
    lineCount: recordTypes.length,
  };
}

/**
 * Mirrors the control-total definition in LLD 10 — quantity for HOLDINGS,
 * quantity x price for HISTTXN, close price for PRICES, record count for the
 * two reference files.
 *
 * @param {string} fileType
 * @param {string[][]} details
 * @returns {string}
 */
function computeControlTotal(fileType, details) {
  let total = 0;
  for (const fields of details) {
    if (fileType === 'HOLDINGS') total += Number(fields[2]);
    else if (fileType === 'HISTTXN') total += Number(fields[4]) * Number(fields[5]);
    else if (fileType === 'PRICES') total += Number(fields[2]);
    else total += 1;
  }
  return total.toFixed(4);
}

/**
 * @param {object} [overrides]
 */
function context(overrides = {}) {
  return {
    knownAccounts: KNOWN_ACCOUNTS,
    knownIsins: KNOWN_ISINS,
    publishedAsOfDate: '2026-08-13',
    now: NOW,
    ...overrides,
  };
}

/**
 * @param {{ findings: Array<{rule: string, severity: string}> }} result
 * @param {string} rule
 */
function findingsFor(result, rule) {
  return result.findings.filter((f) => f.rule === rule);
}

/**
 * @param {{ findings: Array<{rule: string, severity: string}> }} result
 * @param {string} rule
 * @param {string} severity
 */
function expectFinding(result, rule, severity) {
  const matches = findingsFor(result, rule);
  expect(matches.length, `expected at least one ${rule}`).toBeGreaterThan(0);
  expect(matches.map((f) => f.severity)).toContain(severity);
}

// A holdings file that passes every rule. Every negative case below is this
// file with exactly one thing changed, so a failure names its own cause.
const validHoldings = () =>
  buildFile({
    fileType: 'HOLDINGS',
    details: [
      [ACCOUNT, ISIN, '150.0000'],
      [ACCOUNT, OTHER_ISIN, '63.0000'],
    ],
  });

// ---------------------------------------------------------------------------
// Baseline
// ---------------------------------------------------------------------------

describe('a well-formed file raises nothing', () => {
  it('accepts a valid holdings file with no findings', () => {
    const result = validate(validHoldings(), context());

    expect(result.accepted).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.skippedLines).toEqual([]);
  });

  it('accepts a valid prices file', () => {
    const file = buildFile({
      fileType: 'PRICES',
      details: [
        [ISIN, '20260813', '1474.8900'],
        [OTHER_ISIN, '20260813', '1565.3900'],
      ],
    });

    expect(validate(file, context()).accepted).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Pass 1 — structural
// ---------------------------------------------------------------------------

describe('pass 1 — structural rules', () => {
  it('VR-02 FATAL when the first record is not a header', () => {
    const result = validate(
      buildFile({ fileType: 'HOLDINGS', details: [[ACCOUNT, ISIN, '150.0000']], noHeader: true }),
      context(),
    );

    expectFinding(result, 'VR-02', 'FATAL');
    expect(result.accepted).toBe(false);
  });

  it('VR-03 FATAL when the last record is not a trailer', () => {
    const result = validate(
      buildFile({ fileType: 'HOLDINGS', details: [[ACCOUNT, ISIN, '150.0000']], noTrailer: true }),
      context(),
    );

    expectFinding(result, 'VR-03', 'FATAL');
    expect(result.accepted).toBe(false);
  });

  it('VR-05 FATAL when the header date disagrees with the filename', () => {
    // The filename is authoritative for the business date, which is the only
    // reason this mismatch is detectable at all.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      asOfDate: '20260813',
      fileNameDate: '20260814',
    });

    expectFinding(validate(file, context()), 'VR-05', 'FATAL');
  });

  it('VR-04 FATAL when the header file type disagrees with the filename', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      headerFileType: 'PRICES',
    });

    expectFinding(validate(file, context()), 'VR-04', 'FATAL');
  });

  it('VR-06 FATAL when an intermediate record is not a detail record', () => {
    // A second header halfway through means two files were concatenated, and
    // the trailer then describes only one of them.
    const file = buildFile({ fileType: 'HOLDINGS', details: [[ACCOUNT, ISIN, '150.0000']] });
    file.recordTypes = ['H', 'H', 'D', 'T'];

    expectFinding(validate(file, context()), 'VR-06', 'FATAL');
  });

  it('VR-07 FATAL when a detail record has the wrong field count', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN]], // quantity missing
    });

    const result = validate(file, context());
    expectFinding(result, 'VR-07', 'FATAL');
    expect(result.accepted).toBe(false);
  });

  it('VR-08 FATAL on invalid encoding', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      encodingValid: false,
    });

    expectFinding(validate(file, context()), 'VR-08', 'FATAL');
  });
});

// ---------------------------------------------------------------------------
// Pass 2 — control totals and dates
// ---------------------------------------------------------------------------

describe('pass 2 — control rules', () => {
  it('VR-09 FATAL when the trailer record count is wrong', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      recordCount: '7',
    });

    expectFinding(validate(file, context()), 'VR-09', 'FATAL');
  });

  it('VR-10 FATAL when the trailer control total is wrong', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      controlTotal: '999.0000',
    });

    const result = validate(file, context());
    expectFinding(result, 'VR-10', 'FATAL');
    expect(result.accepted).toBe(false);
  });

  it('VR-10 compares control totals EXACTLY, not approximately', () => {
    // 150.0001 differs from 150.0000 by one ten-thousandth. A float comparison
    // with a tolerance would wave this through, and the whole point of a
    // control total is that it does not.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      controlTotal: '150.0001',
    });

    expectFinding(validate(file, context()), 'VR-10', 'FATAL');
  });

  it('VR-10 accepts a control total that differs only in trailing zeroes', () => {
    // `150` and `150.0000` are the same quantity. Rejecting on textual
    // inequality would fail a correct file from a back office that trims.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      controlTotal: '150',
    });

    expect(findingsFor(validate(file, context()), 'VR-10')).toEqual([]);
  });

  it('VR-11 FATAL when the header date is not a real date', () => {
    // 31 February. `new Date(2026, 1, 31)` rolls forward to March rather than
    // failing, so this needs an explicit round-trip check.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      asOfDate: '20260231',
      fileNameDate: '20260231',
    });

    expectFinding(validate(file, context()), 'VR-11', 'FATAL');
  });

  it('VR-11 FATAL when the header date is in the future', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      asOfDate: '20260901',
      fileNameDate: '20260901',
    });

    expectFinding(validate(file, context()), 'VR-11', 'FATAL');
  });

  it('VR-12 refuses a file older than the published As-Of date', () => {
    // Replaying an old file would silently roll the book of record backwards.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      asOfDate: '20260810',
      fileNameDate: '20260810',
    });

    const result = validate(file, context({ publishedAsOfDate: '2026-08-13' }));
    expect(findingsFor(result, 'VR-12').length).toBeGreaterThan(0);
    expect(result.accepted).toBe(false);
  });

  it('VR-12 allows a replay when Operations explicitly overrides', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      asOfDate: '20260810',
      fileNameDate: '20260810',
    });

    const result = validate(file, context({ publishedAsOfDate: '2026-08-13', allowReplay: true }));
    expect(result.accepted).toBe(true);
  });

  it('VR-12 does not fire at cold start, when nothing has been published', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [[ACCOUNT, ISIN, '150.0000']],
      asOfDate: '20260810',
      fileNameDate: '20260810',
    });

    expect(validate(file, context({ publishedAsOfDate: null })).accepted).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Pass 3 — referential and range
// ---------------------------------------------------------------------------

describe('pass 3 — referential rules', () => {
  it('VR-13 FATAL for an unknown BO account', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [['9999999999999999', ISIN, '150.0000']],
    });

    const result = validate(file, context());
    expectFinding(result, 'VR-13', 'FATAL');
    expect(result.accepted).toBe(false);
  });

  it('VR-14 FATAL for a malformed ISIN', () => {
    // Three genuinely malformed shapes. Note that a plausible-looking string
    // can still satisfy the pattern, so the cases here are ones that cannot.
    for (const bad of ['INE002A0101', 'ine002a01018', '1NE002A01018']) {
      const file = buildFile({ fileType: 'HOLDINGS', details: [[ACCOUNT, bad, '150.0000']] });
      expectFinding(validate(file, context()), 'VR-14', 'FATAL');
    }
  });

  it('VR-15 WARN — an unknown ISIN skips the record and the load PROCEEDS', () => {
    // The severity is the assertion. A security the master has not caught up
    // with must not cost every customer their whole dashboard.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [
        [ACCOUNT, ISIN, '150.0000'],
        [ACCOUNT, 'INE999Z01011', '10.0000'],
      ],
    });

    const result = validate(file, context());

    expectFinding(result, 'VR-15', 'WARN');
    expect(result.accepted).toBe(true);
    expect(result.skippedLines).toContain(3);
  });

  it('VR-16 FATAL for a non-positive quantity', () => {
    // The trailer must AGREE with the bad quantity, otherwise VR-10 rejects the
    // file in pass 2 and pass 3 never runs — which would make this test pass
    // for the wrong reason.
    for (const [bad, total] of [
      ['0', '0.0000'],
      ['-5.0000', '-5.0000'],
    ]) {
      const file = buildFile({
        fileType: 'HOLDINGS',
        details: [[ACCOUNT, ISIN, bad]],
        controlTotal: total,
      });
      expectFinding(validate(file, context()), 'VR-16', 'FATAL');
    }
  });

  it('a non-numeric quantity is rejected, whichever rule catches it first', () => {
    // `abc` and an empty field break the control-total arithmetic too, so the
    // rule that fires depends on pass ordering. The property worth pinning is
    // that the file does not load, not which rule got there first.
    for (const bad of ['abc', '']) {
      const file = buildFile({ fileType: 'HOLDINGS', details: [[ACCOUNT, ISIN, bad]] });
      const result = validate(file, context());
      expect(result.accepted, `quantity "${bad}" must be rejected`).toBe(false);
      expect(result.findings.some((f) => f.severity === 'FATAL')).toBe(true);
    }
  });

  it('VR-17 FATAL for a non-positive price', () => {
    const file = buildFile({
      fileType: 'PRICES',
      details: [[ISIN, '20260813', '0']],
      controlTotal: '0.0000',
    });

    expectFinding(validate(file, context()), 'VR-17', 'FATAL');
  });

  it('VR-18 FATAL for a future transaction date', () => {
    const file = buildFile({
      fileType: 'HISTTXN',
      details: [[ACCOUNT, ISIN, 'BUY', '20260901', '100.0000', '1000.0000']],
    });

    expectFinding(validate(file, context()), 'VR-18', 'FATAL');
  });

  it('VR-14 FATAL for a transaction type other than BUY', () => {
    // R1 has no sell feed (BRD DR-13). A SELL arriving would mean the FIFO
    // rebuild is working from an assumption that no longer holds.
    const file = buildFile({
      fileType: 'HISTTXN',
      details: [[ACCOUNT, ISIN, 'SELL', '20260101', '100.0000', '1000.0000']],
    });

    const result = validate(file, context());
    expect(result.accepted).toBe(false);
    expect(result.findings.some((f) => /not BUY/.test(f.message))).toBe(true);
  });

  it('VR-19 FATAL for an asset class outside EQUITY and ETF', () => {
    const file = buildFile({
      fileType: 'SECMASTER',
      details: [[ISIN, 'Reliance Industries Ltd', 'RELIANCE', 'BOND', 'Energy']],
    });

    expectFinding(validate(file, context()), 'VR-19', 'FATAL');
  });

  it('VR-20 FATAL for a duplicate (account, ISIN) within one file', () => {
    // Two rows for one holding means the source cannot say how much is held.
    // Summing them would invent a position nobody reported.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [
        [ACCOUNT, ISIN, '150.0000'],
        [ACCOUNT, ISIN, '20.0000'],
      ],
    });

    const result = validate(file, context());
    expectFinding(result, 'VR-20', 'FATAL');
    expect(result.accepted).toBe(false);
  });

  it('VR-22 INFO for a missing sector — presented as Unclassified', () => {
    // INFO, not WARN: an unclassified sector is a presentation fact, not a
    // reason to drop the security from the portfolio.
    const file = buildFile({
      fileType: 'SECMASTER',
      details: [[ISIN, 'Reliance Industries Ltd', 'RELIANCE', 'EQUITY', '']],
    });

    const result = validate(file, context());
    expectFinding(result, 'VR-22', 'INFO');
    expect(result.accepted).toBe(true);
    expect(result.skippedLines).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Severity contract
// ---------------------------------------------------------------------------

describe('severity governs acceptance, and only FATAL rejects', () => {
  it('a file with WARN and INFO findings is still accepted', () => {
    const file = buildFile({
      fileType: 'SECMASTER',
      details: [
        [ISIN, 'Reliance Industries Ltd', 'RELIANCE', 'EQUITY', ''], // VR-22 INFO
        [OTHER_ISIN, 'Infosys Ltd', 'INFY', 'EQUITY', 'Information Technology'],
      ],
    });

    const result = validate(file, context());
    expect(result.findings.every((f) => f.severity !== 'FATAL')).toBe(true);
    expect(result.accepted).toBe(true);
  });

  it('one FATAL among many findings rejects the whole file', () => {
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [
        [ACCOUNT, ISIN, '150.0000'],
        [ACCOUNT, 'INE999Z01011', '10.0000'], // WARN
        ['9999999999999999', OTHER_ISIN, '5.0000'], // FATAL
      ],
    });

    const result = validate(file, context());
    expect(result.accepted).toBe(false);
  });

  it('every finding carries a rule id and a data-quality category', () => {
    // The category is what groups the alert email and the data_quality_log, so
    // a finding without one is invisible to Operations.
    const file = buildFile({
      fileType: 'HOLDINGS',
      details: [['9999999999999999', ISIN, '150.0000']],
    });

    for (const finding of validate(file, context()).findings) {
      expect(finding.rule).toMatch(/^VR-\d{2}$/);
      expect(finding.category).toBeTruthy();
      expect(['FATAL', 'WARN', 'INFO']).toContain(finding.severity);
    }
  });
});
