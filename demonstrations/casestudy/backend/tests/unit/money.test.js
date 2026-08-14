// @ts-check
/**
 * Money — MC-01 to MC-04 and the rounding rules of LLD 25.
 *
 * These tests exist because the language provides no protection. LLD 4.4 records
 * the residual risk as LR-01: correctness depends entirely on these controls
 * being enforced. Every assertion here is one of those controls.
 */

import { describe, it, expect } from 'vitest';
import { Money, MoneyTypeError, sum } from '../../src/shared/money/index.js';
import { inrFormat, signedPercent, nullDash } from '../../src/shared/money/format.js';

describe('MC-01 — a JavaScript number must never become Money', () => {
  it('rejects a number outright', () => {
    // @ts-expect-error deliberately violating the contract under test
    expect(() => Money.of(1234.56)).toThrow(MoneyTypeError);
    // @ts-expect-error deliberately violating the contract under test
    expect(() => Money.of(0)).toThrow(/MC-01/);
  });

  it('names the failure so a developer knows what to do instead', () => {
    // @ts-expect-error deliberately violating the contract under test
    expect(() => Money.of(1.1)).toThrow(/Pass a string/);
  });

  it('accepts strings, Money and Decimal', () => {
    expect(Money.of('1234.5678').toStorage()).toBe('1234.5678');
    expect(Money.of(Money.of('7')).toStorage()).toBe('7.0000');
  });

  it('rejects an empty string rather than treating it as zero', () => {
    expect(() => Money.of('')).toThrow(MoneyTypeError);
  });
});

describe('MC-02 — a NUMERIC column must arrive as a string', () => {
  it('throws loudly on the first row if pg-types is misconfigured', () => {
    // @ts-expect-error simulating the MC-02 breach this guard exists to catch
    expect(() => Money.fromNumeric(1234.56, 'holding_valuation.current_value')).toThrow(
      /MC-02 BREACH/,
    );
  });

  it('names the offending column and points at the fix', () => {
    // @ts-expect-error simulating the MC-02 breach
    expect(() => Money.fromNumeric(1.5, 'fifo_lot.invested_cost')).toThrow(
      /fifo_lot\.invested_cost.*pg-types is misconfigured/s,
    );
  });

  it('passes a legitimate NULL through as null', () => {
    expect(Money.fromNullableNumeric(null)).toBeNull();
    expect(Money.fromNullableNumeric(undefined)).toBeNull();
    expect(Money.fromNullableNumeric('12.3400')?.toApi()).toBe('12.34');
  });
});

describe('exact arithmetic — the drift this whole type exists to prevent', () => {
  it('0.1 + 0.2 is exactly 0.3, not 0.30000000000000004', () => {
    expect(0.1 + 0.2).not.toBe(0.3); // the language, for contrast
    expect(Money.of('0.1').plus(Money.of('0.2')).toStorage()).toBe('0.3000');
  });

  it('does not accumulate error across 200 lots (LLD 25.3)', () => {
    // A 200-lot security is the case LLD 25.3 names explicitly.
    const lots = Array.from({ length: 200 }, () => Money.of('0.01'));
    expect(sum(lots).toStorage()).toBe('2.0000');

    let float = 0;
    for (let i = 0; i < 200; i += 1) float += 0.01;
    expect(float).not.toBe(2); // demonstrates why the above matters
  });

  it('sums an empty portfolio to zero', () => {
    expect(sum([]).toStorage()).toBe('0.0000');
  });

  it('refuses to divide by zero instead of yielding Infinity', () => {
    // Decimal.div(0) returns Infinity, which would rank first in top gainers.
    expect(() => Money.of('100').dividedBy(Money.zero())).toThrow(RangeError);
    expect(() => Money.of('100').dividedBy(Money.zero())).toThrow(/VR-23/);
  });
});

describe('LLD 25.1/25.2 — rounding happens once, half-up', () => {
  it('rounds half away from zero, not to even', () => {
    // Banker's rounding would give 2.34 here; a retail investor expects 2.35.
    expect(Money.of('2.345').toApi()).toBe('2.35');
    expect(Money.of('2.355').toApi()).toBe('2.36');
    expect(Money.of('-2.345').toApi()).toBe('-2.35');
  });

  it('stores 4dp and presents 2dp', () => {
    const value = Money.of('1234.56789');
    expect(value.toStorage()).toBe('1234.5679');
    expect(value.toApi()).toBe('1234.57');
  });

  it('presents quantity at 4dp (LLD 25.1)', () => {
    expect(Money.of('150').toQuantityApi()).toBe('150.0000');
  });

  it('pads to scale so the wire format is stable', () => {
    expect(Money.of('7').toApi()).toBe('7.00');
    expect(Money.of('7').toStorage()).toBe('7.0000');
  });

  it('serialises to the rounded API form, never the raw internals', () => {
    expect(JSON.stringify({ amount: Money.of('1234.5678') })).toBe('{"amount":"1234.57"}');
  });
});

describe('LLD 25.4 — the rounding consequence to communicate, not hide', () => {
  it('displayed lot values may not sum to the displayed total', () => {
    // Three lots at 4dp. Each rounds independently for display.
    const lots = [Money.of('10.004'), Money.of('10.004'), Money.of('10.004')];
    const displayedLots = lots.map((l) => l.toApi()); // 10.00 each
    const displayedTotal = sum(lots).toApi(); // 30.01

    expect(displayedLots).toEqual(['10.00', '10.00', '10.00']);
    expect(displayedTotal).toBe('30.01');
    // The gap is inherent to showing rounded components beside a rounded total.
    // LLD 25.4 records it as LR-05 and names it a UAT talking point.
    expect(displayedTotal).not.toBe('30.00');
  });
});

describe('Indian digit grouping (BRD FR-29, LLD 31.3)', () => {
  it('groups the last three digits, then every two', () => {
    expect(inrFormat(Money.of('1245680.50'))).toBe('₹12,45,680.50');
    expect(inrFormat(Money.of('1000000'))).toBe('₹10,00,000.00');
    expect(inrFormat(Money.of('999.99'))).toBe('₹999.99');
  });

  it('is not Western grouping', () => {
    expect(inrFormat(Money.of('1245680.50'))).not.toBe('₹1,245,680.50');
  });

  it('handles negatives and the symbol-free form', () => {
    expect(inrFormat(Money.of('-1245680.50'))).toBe('-₹12,45,680.50');
    expect(inrFormat(Money.of('1245680.50'), { symbol: false })).toBe('12,45,680.50');
  });

  it('renders an em dash for null, never 0.00', () => {
    // Rendering zero for a price-unavailable holding would assert a value the
    // system does not have — the failure BR-12 exists to prevent.
    expect(nullDash(null)).toBe('—');
    expect(nullDash(Money.of('0'))).toBe('0.00');
  });

  it('prefixes a gain with +', () => {
    expect(signedPercent(Money.of('12.34'))).toBe('+12.34%');
    expect(signedPercent(Money.of('-5.5'))).toBe('-5.50%');
    expect(signedPercent(null)).toBe('—');
  });
});
