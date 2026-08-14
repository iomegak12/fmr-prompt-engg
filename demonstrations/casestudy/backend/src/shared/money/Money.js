// @ts-check
/**
 * `Money` — the central numeric abstraction (LLD 21.1).
 *
 * Every monetary, price, quantity and percentage value in this system passes
 * through this type. It exists so that control MC-01 (LLD 4.4) is ACHIEVABLE
 * rather than aspirational: JavaScript has one numeric type, IEEE-754 double,
 * and `0.1 + 0.2` is `0.30000000000000004`. Summing invested cost across lots
 * (BR-02), dividing for average cost (BR-03) and computing P&L percent (BR-04)
 * compounds that drift.
 *
 * The failure mode is not a crash. It is a plausible but WRONG rupee figure on
 * a customer's screen — which is why the two constructors below throw rather
 * than coerce.
 *
 * @module shared/money/Money
 */

import { Decimal } from 'decimal.js';

/**
 * Configured ONCE, here, for the whole process (LLD 25.2).
 *
 * ROUND_HALF_UP is chosen over banker's rounding deliberately. Banker's is
 * statistically preferable across large sample sets, but this is a
 * customer-facing display of a single portfolio, not an accounting aggregation.
 * A retail investor who checks the arithmetic by hand expects half-up, and an
 * unexplained one-paisa difference from their own calculation costs more trust
 * than the bias saves.
 *
 * 28 significant digits is the library default and is far beyond anything a
 * NUMERIC(19,4) chain needs; no intermediate rounding occurs (LLD 25.1).
 */
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

/** Storage scale — NUMERIC(19,4) money, NUMERIC(18,4) quantity (LLD 6). */
export const STORAGE_SCALE = 4;

/** Presentation scale for money and percent (LLD 25.1). */
export const API_SCALE = 2;

/** Presentation scale for quantity (LLD 25.1). */
export const QUANTITY_API_SCALE = 4;

/**
 * Thrown when a value reaches `Money` in a form that cannot be trusted.
 * Distinct from a generic TypeError so a code-review or a log search can find
 * every MC-01 / MC-02 breach by name.
 */
export class MoneyTypeError extends TypeError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'MoneyTypeError';
  }
}

/**
 * An exact decimal value.
 *
 * Immutable: every operation returns a new instance. That is what makes it safe
 * to hold a `Money` in a shared lot record and sum it repeatedly.
 */
export class Money {
  /**
   * @private
   * @param {Decimal} value
   */
  constructor(value) {
    /** @private @readonly */
    this._value = value;
    Object.freeze(this);
  }

  /**
   * Construct from a string or another Money/Decimal.
   *
   * THROWS ON A JAVASCRIPT NUMBER. This is the enforcement point for MC-01: a
   * developer who writes `Money.of(price * quantity)` gets an immediate,
   * unambiguous failure rather than a silently imprecise result that renders as
   * a wrong figure three screens later.
   *
   * @param {string | Money | Decimal} value
   * @returns {Money}
   */
  static of(value) {
    if (typeof value === 'number') {
      throw new MoneyTypeError(
        `MC-01: Money.of() received a JavaScript number (${value}). ` +
          `Numbers are IEEE-754 doubles and lose precision on money. ` +
          `Pass a string, or use Decimal/Money arithmetic instead of * + - /.`,
      );
    }
    if (value instanceof Money) return value;
    if (value instanceof Decimal) return new Money(value);
    if (typeof value !== 'string') {
      throw new MoneyTypeError(
        `MC-01: Money.of() expected a string, Money or Decimal, received ${typeof value}.`,
      );
    }
    if (value.trim() === '') {
      throw new MoneyTypeError('MC-01: Money.of() received an empty string.');
    }

    const decimal = new Decimal(value);
    if (!decimal.isFinite()) {
      throw new MoneyTypeError(`MC-01: Money.of() produced a non-finite value from "${value}".`);
    }
    return new Money(decimal);
  }

  /**
   * Construct from a value read out of a PostgreSQL `NUMERIC` column.
   *
   * THROWS ON A NON-STRING. If `pg-types` is ever misconfigured and starts
   * returning floats (an MC-02 breach), every read fails loudly on the FIRST
   * row rather than quietly losing precision across the whole portfolio. That
   * distinction is the entire point of this constructor existing separately
   * from `of`.
   *
   * @param {string} pgValue
   * @param {string} [column] column name, for the error message
   * @returns {Money}
   */
  static fromNumeric(pgValue, column = 'NUMERIC column') {
    if (typeof pgValue !== 'string') {
      throw new MoneyTypeError(
        `MC-02 BREACH: ${column} was returned as ${typeof pgValue} (${pgValue}), not a string. ` +
          `pg-types is misconfigured — NUMERIC (OID 1700) must be parsed as text. ` +
          `See src/shared/db/index.js.`,
      );
    }
    return Money.of(pgValue);
  }

  /**
   * Nullable variant, for columns that are legitimately NULL — every
   * price-dependent figure under BR-12.
   *
   * @param {string | null | undefined} pgValue
   * @param {string} [column]
   * @returns {Money | null}
   */
  static fromNullableNumeric(pgValue, column = 'NUMERIC column') {
    if (pgValue === null || pgValue === undefined) return null;
    return Money.fromNumeric(pgValue, column);
  }

  /** @returns {Money} */
  static zero() {
    return new Money(new Decimal(0));
  }

  // --- Arithmetic ----------------------------------------------------------
  // No rounding happens in ANY of these. Rounding occurs exactly once, in
  // toApi() (LLD 25.1).

  /** @param {Money} other @returns {Money} */
  plus(other) {
    return new Money(this._value.plus(other._value));
  }

  /** @param {Money} other @returns {Money} */
  minus(other) {
    return new Money(this._value.minus(other._value));
  }

  /** @param {Money} other @returns {Money} */
  times(other) {
    return new Money(this._value.times(other._value));
  }

  /**
   * Division. The caller MUST have excluded a zero divisor first.
   *
   * `Decimal.div(0)` yields Infinity rather than throwing, and an Infinity
   * P&L percent would sort to the top of the gainers panel (LLD 24.6). Failing
   * here instead makes that impossible to reach production unnoticed.
   *
   * @param {Money} other
   * @returns {Money}
   */
  dividedBy(other) {
    if (other.isZero()) {
      throw new RangeError(
        'Money.dividedBy(): division by zero. The zero case must be handled by the caller — ' +
          'see BR-03 (quantity) and VR-23 (invested cost).',
      );
    }
    return new Money(this._value.dividedBy(other._value));
  }

  // --- Comparison ----------------------------------------------------------

  /** @returns {boolean} */
  isZero() {
    return this._value.isZero();
  }

  /** @returns {boolean} */
  isNegative() {
    return this._value.isNegative() && !this._value.isZero();
  }

  /** @returns {boolean} */
  isPositive() {
    return this._value.greaterThan(0);
  }

  /** @param {Money} other @returns {-1|0|1} */
  comparedTo(other) {
    return /** @type {-1|0|1} */ (this._value.comparedTo(other._value));
  }

  /** @param {Money} other @returns {boolean} */
  equals(other) {
    return this._value.equals(other._value);
  }

  // --- Output --------------------------------------------------------------

  /**
   * 4dp string for writing to a NUMERIC(19,4) / NUMERIC(18,4) column.
   *
   * Storage keeps 4dp so that rounding happens exactly once, at the
   * presentation boundary. Rounding each lot to 2dp before summing would
   * accumulate error across a 200-lot security (LLD 25.3).
   *
   * @returns {string}
   */
  toStorage() {
    return this._value.toFixed(STORAGE_SCALE, Decimal.ROUND_HALF_UP);
  }

  /**
   * 2dp string for JSON and CSV. THE SINGLE ROUNDING AUTHORITY (LLD 25.1).
   *
   * No other code in the codebase may round. The API contract declares money
   * and percent as pre-rounded strings precisely so the client never computes,
   * and so a CSV export and a screen can never disagree (BRD FR-29).
   *
   * @returns {string}
   */
  toApi() {
    return this._value.toFixed(API_SCALE, Decimal.ROUND_HALF_UP);
  }

  /**
   * 4dp string for quantity on the wire (LLD 25.1).
   *
   * @returns {string}
   */
  toQuantityApi() {
    return this._value.toFixed(QUANTITY_API_SCALE, Decimal.ROUND_HALF_UP);
  }

  /**
   * Escape hatch. Used only inside `shared/money`; anything else reaching for
   * this is working around the type rather than with it.
   *
   * @returns {Decimal}
   */
  toDecimal() {
    return this._value;
  }

  /** @returns {string} */
  toString() {
    return this._value.toString();
  }

  /**
   * Guard against a `Money` being interpolated into arithmetic or JSON by
   * accident. Without this, `JSON.stringify({ amount })` would emit the private
   * field and a template literal would silently produce the unrounded value.
   *
   * @returns {string}
   */
  toJSON() {
    return this.toApi();
  }
}

/**
 * Sum a list exactly. Empty list sums to zero, which is the correct identity
 * for a portfolio with no valued holdings.
 *
 * @param {Money[]} values
 * @returns {Money}
 */
export function sum(values) {
  return values.reduce((acc, v) => acc.plus(v), Money.zero());
}

/** Frequently used constants, so callers never build them from numbers. */
export const ONE_HUNDRED = Money.of('100');
export const ZERO = Money.zero();

export default Money;
