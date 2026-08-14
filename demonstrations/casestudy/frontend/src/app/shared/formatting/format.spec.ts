import {
  DASH,
  asOfDate,
  directionArrow,
  directionOf,
  groupDecimalString,
  inrFormat,
  nullDash,
  percentFormat,
  quantityFormat,
  shortDate,
  signClass,
  signedValue,
} from './format';

/**
 * The formatting layer (LLD 31.3).
 *
 * This is the only file in the front end that touches money, so it is the only
 * one where a bug can put a wrong rupee figure on screen. The cases below are
 * the three ways that happens: the wrong digit grouping, a re-rounded value,
 * and a zero standing in for "we do not know".
 */
describe('inrFormat', () => {
  it('groups digits the Indian way, not the Western way', () => {
    // ₹12,45,680.50 — the last three digits, then pairs. `1,245,680.50` is the
    // same number written in a convention the customer does not use.
    expect(inrFormat('1245680.50')).toBe('₹12,45,680.50');
    expect(inrFormat('4175029.35')).toBe('₹41,75,029.35');
    expect(inrFormat('100000.00')).toBe('₹1,00,000.00');
    expect(inrFormat('1000.00')).toBe('₹1,000.00');
    expect(inrFormat('999.99')).toBe('₹999.99');
  });

  it('never re-rounds — the server already did that, exactly once', () => {
    // 0.1 + 0.2 is the canonical float failure. These strings must survive
    // untouched, which they only do because the fraction is carried as TEXT.
    expect(inrFormat('0.30')).toBe('₹0.30');
    expect(inrFormat('1234.05')).toBe('₹1,234.05');
    expect(inrFormat('0.01')).toBe('₹0.01');
    // Beyond 2^53 a double cannot hold every integer: `Number('9007199254740993')`
    // is 9007199254740992. The final `3` is the whole assertion — it is the
    // digit a numeric round trip silently destroys.
    expect(inrFormat('9007199254740993.99')).toBe('₹9,00,71,99,25,47,40,993.99');
  });

  it('puts the sign OUTSIDE the currency symbol', () => {
    // `₹-1,200.00` reads as a rupee sign applied to a negative quantity.
    expect(inrFormat('-1200.00')).toBe('-₹1,200.00');
  });

  it('renders null and undefined as an em dash, never as zero', () => {
    // `₹0.00` for a price-unavailable holding asserts a value the system does
    // not have (BR-12).
    expect(inrFormat(null)).toBe(DASH);
    expect(inrFormat(undefined)).toBe(DASH);
    expect(inrFormat('')).toBe(DASH);
    expect(inrFormat(null)).not.toBe('₹0.00');
  });
});

describe('groupDecimalString', () => {
  it('keeps the server fraction verbatim, whatever its length', () => {
    expect(groupDecimalString('150.0000')).toBe('150.0000');
    expect(groupDecimalString('12345')).toBe('12,345');
  });

  it('handles negatives', () => {
    expect(groupDecimalString('-1245680.50')).toBe('-12,45,680.50');
  });
});

describe('quantityFormat', () => {
  it('trims trailing zeroes from a 4dp quantity without rounding', () => {
    expect(quantityFormat('150.0000')).toBe('150');
    expect(quantityFormat('12.5000')).toBe('12.5');
    expect(quantityFormat('0.0001')).toBe('0.0001');
    expect(quantityFormat('1000.0000')).toBe('1,000');
  });

  it('dashes a missing quantity', () => {
    expect(quantityFormat(null)).toBe(DASH);
  });
});

describe('directionOf', () => {
  it('reads direction from the string, never from a parsed number', () => {
    expect(directionOf('123.45')).toBe('gain');
    expect(directionOf('-123.45')).toBe('loss');
    expect(directionOf('0.00')).toBe('flat');
    expect(directionOf(null)).toBe('unknown');
  });

  it('treats a pre-rounded zero as flat, not as a gain', () => {
    // The server rounds to 2dp, so exact zero arrives as `'0.00'`.
    expect(directionOf('0.00')).toBe('flat');
    expect(directionOf('0')).toBe('flat');
    expect(signClass(directionOf('0.00'))).toBe('pg-muted');
    expect(directionArrow(directionOf('0.00'))).toBe('');
  });
});

describe('signedValue', () => {
  it('emits an explicit sign so colour is never the only carrier', () => {
    // WCAG 2.1 AA (LLD 33.5), and the same figures reach the CSV export where
    // colour does not exist at all.
    expect(signedValue('7856.52', inrFormat('7856.52'))).toBe('+₹7,856.52');
    expect(signedValue('-106942.11', inrFormat('-106942.11'))).toContain('−');
    expect(signedValue('-106942.11', inrFormat('-106942.11'))).toContain('₹1,06,942.11');
  });

  it('uses a true minus sign, which aligns with digits, not a hyphen', () => {
    expect(signedValue('-1.00', inrFormat('-1.00')).startsWith('−')).toBeTrue();
  });

  it('leaves a flat value unsigned', () => {
    expect(signedValue('0.00', inrFormat('0.00'))).toBe('₹0.00');
  });

  it('dashes an unknown value', () => {
    expect(signedValue(null, inrFormat(null))).toBe(DASH);
  });

  it('pairs each direction with its arrow and colour class', () => {
    expect(directionArrow('gain')).toBe('▲');
    expect(directionArrow('loss')).toBe('▼');
    expect(signClass('gain')).toBe('pg-gain');
    expect(signClass('loss')).toBe('pg-loss');
  });
});

describe('asOfDate', () => {
  it('formats as DD-MMM-YYYY', () => {
    expect(asOfDate('2026-08-13')).toBe('13-Aug-2026');
    expect(asOfDate('2026-01-05')).toBe('05-Jan-2026');
    expect(asOfDate('2026-12-31')).toBe('31-Dec-2026');
  });

  it('does NOT shift the day by parsing through Date', () => {
    // `new Date('2026-08-13')` is UTC midnight, which renders as the 12th for
    // any viewer west of Greenwich. An As-Of date that moves is precisely the
    // class of bug BRD DR-16 exists to prevent, so this splits the string.
    expect(asOfDate('2026-08-13')).toBe('13-Aug-2026');
    expect(asOfDate('2026-01-01')).toBe('01-Jan-2026');
  });

  it('dashes a missing date and passes through a malformed one', () => {
    // Every comparison against NaN is false, so a bare range check lets
    // `'not-a-date'` through and prints `date-undefined-not`. These cases exist
    // to keep that guard in place.
    expect(asOfDate(null)).toBe(DASH);
    expect(asOfDate('not-a-date')).toBe('not-a-date');
    expect(asOfDate('2026-XX-13')).toBe('2026-XX-13');
    expect(asOfDate('2026-13-01')).toBe('2026-13-01');
    expect(shortDate('not-a-date')).toBe('not-a-date');
  });

  it('formats the short axis form', () => {
    expect(shortDate('2026-08-13')).toBe('13 Aug');
  });
});

describe('percentFormat and nullDash', () => {
  it('appends the symbol the wire does not carry', () => {
    expect(percentFormat('20.13')).toBe('20.13%');
    expect(percentFormat('-4.31')).toBe('-4.31%');
  });

  it('never multiplies by 100 a second time', () => {
    // `slices[].percent` arrives already scaled (LLD 33.2).
    expect(percentFormat('98.22')).toBe('98.22%');
  });

  it('dashes only for null and empty, not for zero', () => {
    expect(nullDash(null)).toBe(DASH);
    expect(nullDash(undefined)).toBe(DASH);
    expect(nullDash('')).toBe(DASH);
    expect(nullDash('0.00')).toBe('0.00');
  });
});
