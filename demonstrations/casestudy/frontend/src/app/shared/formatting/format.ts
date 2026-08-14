/**
 * Presentation formatting (LLD 31.3).
 *
 * THE CLIENT PERFORMS NO ARITHMETIC ON MONEY. Every value arrives pre-rounded
 * as a string (LLD 12.4); these functions FORMAT strings, they do not compute.
 *
 * NO MONETARY VALUE IS EVER CONVERTED TO A NUMBER HERE. Not by `parseFloat`,
 * not by `Number()`, and not inside `Intl.NumberFormat` — digits are grouped as
 * text and the fraction is copied across character for character. The only
 * `Number()` calls left in the file are on month components of a date.
 *
 * That is stricter than it needs to be for a portfolio of a few crore, and
 * deliberately so: `Number('9007199254740993')` is 9007199254740992, and a
 * formatter built on it would print a figure one rupee short with nothing to
 * show that it had.
 */

/**
 * Group an integer STRING the Indian way: `12,45,680`, not `1,245,680`.
 *
 * Written as string manipulation rather than `Intl.NumberFormat` over
 * `Number(whole)`, because that conversion is lossy above 2^53 —
 * `Number('9007199254740993')` is 9007199254740992, and the formatter would
 * then print a figure one rupee short with no indication anything happened.
 * Portfolio values in this pilot never come close, but "never comes close" is
 * the assumption every silent precision bug is built on, and the string form
 * costs nothing.
 *
 * The rule: last three digits, then groups of two.
 *
 * @param digits bare digits, no sign and no decimal point
 */
function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) return digits;

  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const pairs = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');

  return `${pairs},${last3}`;
}

/** Renders `null` as an em dash. NEVER as `0.00` (LLD 31.3). */
export const DASH = '—';

/**
 * Format a server money string as `₹12,45,680.50`.
 *
 * Rendering `0.00` for a price-unavailable holding would assert a value the
 * system does not have, so `null` becomes a dash and stays a dash all the way
 * to the screen.
 */
export function inrFormat(value: string | null | undefined): string {
  const grouped = groupDecimalString(value);
  if (grouped === DASH) return DASH;
  // The sign belongs OUTSIDE the currency symbol: `-₹1,200.00`, never
  // `₹-1,200.00`, which reads as a rupee sign applied to a negative quantity.
  return grouped.startsWith('-') ? `-₹${grouped.slice(1)}` : `₹${grouped}`;
}

/** Same grouping, no currency symbol. Used for quantities and axis labels. */
export function groupDecimalString(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return DASH;

  const negative = value.startsWith('-');
  const magnitude = negative ? value.slice(1) : value;
  const [whole, fraction] = magnitude.split('.');

  // NO numeric conversion anywhere on this path: the integer digits are grouped
  // as text and the fraction is carried across untouched.
  const groupedWhole = groupIndianDigits(whole);
  const body = fraction === undefined ? groupedWhole : `${groupedWhole}.${fraction}`;

  return negative ? `-${body}` : body;
}

/**
 * Trim a 4dp quantity down to what a human reads: `150.0000` becomes `150`,
 * while `12.5000` becomes `12.5`. Purely textual — no rounding occurs.
 */
export function quantityFormat(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return DASH;

  const [whole, fraction] = value.split('.');
  const trimmed = (fraction ?? '').replace(/0+$/, '');
  const groupedWhole = groupIndianDigits(whole);

  return trimmed === '' ? groupedWhole : `${groupedWhole}.${trimmed}`;
}

/** The direction of a signed server string, without parsing it as a number. */
export type Direction = 'gain' | 'loss' | 'flat' | 'unknown';

export function directionOf(value: string | null | undefined): Direction {
  if (value === null || value === undefined || value === '') return 'unknown';
  if (value.startsWith('-')) return 'loss';
  // A pre-rounded zero is `'0.00'`, so every digit being 0 is exactly "flat".
  if (/^[0.]+$/.test(value)) return 'flat';
  return 'gain';
}

/**
 * Prefix a sign and pick the semantic class.
 *
 * WCAG 2.1 AA forbids colour as the sole carrier of meaning (LLD 33.5) and the
 * same figures are exported to CSV where colour does not exist at all — so the
 * sign is part of the TEXT, not part of the styling. Note the minus is U+2212,
 * which aligns with digits, rather than the hyphen the server sends.
 */
export function signedValue(value: string | null | undefined, formatted: string): string {
  const direction = directionOf(value);
  if (direction === 'unknown') return DASH;
  if (direction === 'loss') return `−${formatted.replace('-', '')}`;
  if (direction === 'flat') return formatted;
  return `+${formatted}`;
}

/** The arrow that accompanies the sign. Empty when there is no direction. */
export function directionArrow(direction: Direction): string {
  if (direction === 'gain') return '▲';
  if (direction === 'loss') return '▼';
  return '';
}

export function signClass(direction: Direction): string {
  if (direction === 'gain') return 'pg-gain';
  if (direction === 'loss') return 'pg-loss';
  return 'pg-muted';
}

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * `2026-08-13` becomes `13-Aug-2026`.
 *
 * Parsed by splitting the string, not by `new Date(iso)` — the latter treats a
 * bare date as UTC midnight and would render the previous day for any viewer
 * west of Greenwich. An As-Of date that shifts by a day is precisely the class
 * of bug BRD DR-16 exists to prevent.
 */
export function asOfDate(iso: string | null | undefined): string {
  if (!iso) return DASH;

  const [year, month, day] = iso.split('-');
  const monthIndex = Number(month) - 1;

  // `Number.isNaN` is load-bearing. Every comparison against NaN is false, so
  // a range check ALONE lets a malformed date through: `'not-a-date'` yielded
  // month NaN, sailed past `monthIndex > 11`, and rendered as
  // `date-undefined-not` on screen. Falling back to the raw string is the
  // honest failure — it shows what arrived instead of inventing a date.
  if (!year || !day || Number.isNaN(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return iso;
  }

  return `${day}-${MONTHS[monthIndex]}-${year}`;
}

/** Short axis form: `13 Aug`. */
export function shortDate(iso: string): string {
  const [, month, day] = iso.split('-');
  const monthIndex = Number(month) - 1;
  // See `asOfDate` — the NaN guard is what stops a malformed date rendering as
  // `undefined` along a chart axis.
  if (Number.isNaN(monthIndex) || monthIndex < 0 || monthIndex > 11 || !day) return iso;
  return `${day} ${MONTHS[monthIndex]}`;
}

/** Renders a dash for null, and only for null. */
export function nullDash(value: string | null | undefined): string {
  return value === null || value === undefined || value === '' ? DASH : value;
}

/** Percent strings carry no `%` on the wire; it is added here. */
export function percentFormat(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return DASH;
  return `${groupDecimalString(value)}%`;
}
