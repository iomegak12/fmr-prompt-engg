// @ts-check
/**
 * Presentation formatting.
 *
 * These helpers FORMAT already-rounded strings. They never compute, and they
 * never round — `Money.toApi()` is the single rounding authority (LLD 25.1).
 *
 * The server needs Indian digit grouping for the CSV export header block
 * (BRD FR-29); the SPA has its own copy of the same rules (LLD 31.3). Both
 * derive from `Intl.NumberFormat('en-IN')` rather than hand-rolled grouping.
 *
 * @module shared/money/format
 */

import { Money } from './Money.js';

/**
 * Indian digit grouping: `12,45,680.50`, NOT `1,245,680.50`.
 *
 * The last three digits group together, then every two thereafter. Getting this
 * wrong is immediately visible to an Indian retail investor and reads as an
 * unfinished product.
 *
 * @param {Money | string} value already rounded, or a Money to round via toApi
 * @param {{ symbol?: boolean }} [options]
 * @returns {string}
 */
export function inrFormat(value, options = {}) {
  const text = value instanceof Money ? value.toApi() : value;
  const negative = text.startsWith('-');
  const [whole, fraction = '00'] = text.replace('-', '').split('.');

  // Intl handles the grouping rule; it is fed a string-derived integer part so
  // no float ever participates.
  const grouped = new Intl.NumberFormat('en-IN', { useGrouping: true }).format(BigInt(whole));

  const symbol = options.symbol === false ? '' : '₹';
  return `${negative ? '-' : ''}${symbol}${grouped}.${fraction}`;
}

/**
 * Signed percentage with an explicit `+` on gains, matching the UI's trend
 * indicators (LLD 31.3).
 *
 * @param {Money | string | null} value
 * @returns {string}
 */
export function signedPercent(value) {
  if (value === null) return '—';
  const text = value instanceof Money ? value.toApi() : value;
  const prefix = text.startsWith('-') ? '' : '+';
  return `${prefix}${text}%`;
}

/**
 * Render an em dash for a null, NEVER `0.00`.
 *
 * Rendering zero for a price-unavailable holding would assert a value the
 * system does not have — the precise failure BR-12 exists to prevent.
 *
 * @param {Money | string | null | undefined} value
 * @returns {string}
 */
export function nullDash(value) {
  if (value === null || value === undefined) return '—';
  return value instanceof Money ? value.toApi() : value;
}
