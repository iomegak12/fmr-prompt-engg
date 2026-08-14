import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import {
  DASH,
  directionArrow,
  directionOf,
  inrFormat,
  percentFormat,
  signClass,
  signedValue,
} from '../formatting/format';

/**
 * A signed money or percent value with its arrow and semantic colour.
 *
 * The arrow and the explicit `+`/`−` are NOT decoration. WCAG 2.1 AA forbids
 * colour as the sole carrier of meaning (LLD 33.5), and roughly one in twelve
 * men cannot reliably separate the teal-green from the crimson. The sign is
 * emitted as text so the value survives the colour being lost — on screen, in
 * a screenshot, or in the CSV export where colour never existed.
 *
 * `null` renders as an em dash. A price-unavailable holding has no P&L, and
 * `+₹0.00` would assert one.
 */
@Component({
  selector: 'pg-value-with-sign',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (direction() === 'unknown') {
      <span class="pg-unavailable">{{ dash }}</span>
    } @else {
      <span [class]="cssClass()">
        <span aria-hidden="true" class="pg-arrow">{{ arrow() }}</span>
        <span>{{ text() }}</span>
      </span>
    }
  `,
  styles: [
    `
      :host {
        font-variant-numeric: tabular-nums;
      }
      .pg-arrow {
        font-size: 0.75em;
        margin-right: 3px;
      }
    `,
  ],
})
export class ValueWithSignComponent {
  /** The raw server string, e.g. `'-9888.00'`. Never a number. */
  readonly value = input<string | null | undefined>(null);
  /** `money` prefixes ₹; `percent` appends %. */
  readonly kind = input<'money' | 'percent'>('money');

  readonly dash = DASH;

  readonly direction = computed(() => directionOf(this.value()));
  readonly arrow = computed(() => directionArrow(this.direction()));
  readonly cssClass = computed(() => signClass(this.direction()));

  readonly text = computed(() => {
    const raw = this.value();
    const formatted = this.kind() === 'money' ? inrFormat(raw) : percentFormat(raw);
    return signedValue(raw, formatted);
  });
}
