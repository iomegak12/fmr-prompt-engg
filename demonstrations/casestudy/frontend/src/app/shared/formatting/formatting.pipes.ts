import { Pipe, PipeTransform } from '@angular/core';

import {
  asOfDate,
  groupDecimalString,
  inrFormat,
  nullDash,
  percentFormat,
  quantityFormat,
} from './format';

/**
 * Thin pipes over `format.ts` (LLD 31.3).
 *
 * All are `pure` (the Angular default), which is safe precisely because they
 * are total functions of a string — no clock, no locale switching, no state.
 */

@Pipe({ name: 'inr', standalone: true })
export class InrPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return inrFormat(value);
  }
}

@Pipe({ name: 'pgPercent', standalone: true })
export class PercentPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return percentFormat(value);
  }
}

@Pipe({ name: 'pgQuantity', standalone: true })
export class QuantityPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return quantityFormat(value);
  }
}

@Pipe({ name: 'pgDate', standalone: true })
export class AsOfDatePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return asOfDate(value);
  }
}

@Pipe({ name: 'nullDash', standalone: true })
export class NullDashPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return nullDash(value);
  }
}

@Pipe({ name: 'grouped', standalone: true })
export class GroupedPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return groupDecimalString(value);
  }
}

/** Every formatting pipe, for terse standalone component imports. */
export const FORMAT_PIPES = [
  InrPipe,
  PercentPipe,
  QuantityPipe,
  AsOfDatePipe,
  NullDashPipe,
  GroupedPipe,
] as const;
