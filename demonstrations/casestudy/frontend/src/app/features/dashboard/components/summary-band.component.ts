import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { Freshness, PortfolioSummary } from '../../../core/api/models';
import { InrPipe, AsOfDatePipe } from '../../../shared/formatting/formatting.pipes';
import { ValueWithSignComponent } from '../../../shared/components/value-with-sign.component';

/**
 * `SummaryBand`, `SummaryTile` ×4 and `ExcludedNote` (LLD 31.1, BRD FR-01…FR-05).
 *
 * NO PERCENTAGE IS SHOWN ON THE P&L TILE. The contract carries only
 * `totalUnrealisedPnlAmount` at portfolio level, and deriving a percentage from
 * amount ÷ cost here would be exactly the client-side arithmetic on money that
 * MC-01 forbids. A per-holding percentage exists and is shown where the server
 * supplies it; inventing a portfolio-level one would produce a figure no other
 * channel could reproduce.
 *
 * `ExcludedNote` is not an error state. A holding with no previous-close price
 * is excluded from ALL THREE totals (BR-12) — excluding its value while keeping
 * its cost would understate P&L by exactly that cost — and the note is how the
 * customer learns the totals cover fewer holdings than the grid lists.
 */
@Component({
  selector: 'pg-summary-band',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InrPipe, AsOfDatePipe, ValueWithSignComponent],
  template: `
    <section class="pg-band" aria-label="Portfolio summary">
      <div class="pg-tile pg-card">
        <h3 class="pg-label">Total current value</h3>
        <p class="pg-display pg-tile__value">{{ summary().totalCurrentValue | inr }}</p>
        <p class="pg-tile__note">
          {{ summary().holdingCount }}
          {{ summary().holdingCount === 1 ? 'holding' : 'holdings' }} valued
        </p>
      </div>

      <div class="pg-tile pg-card">
        <h3 class="pg-label">Total invested cost</h3>
        <p class="pg-display pg-tile__value">{{ summary().totalInvestedCost | inr }}</p>
        <p class="pg-tile__note">Across open FIFO lots</p>
      </div>

      <div class="pg-tile pg-card">
        <h3 class="pg-label">Total unrealised P&amp;L</h3>
        <p class="pg-display pg-tile__value">
          <pg-value-with-sign [value]="summary().totalUnrealisedPnlAmount" kind="money" />
        </p>
        <p class="pg-tile__note">Value minus cost, same holdings</p>
      </div>

      <div class="pg-tile pg-card">
        <h3 class="pg-label">Data as of</h3>
        <p class="pg-tile__value pg-tile__value--date">{{ asOfDate() | pgDate }}</p>
        <p class="pg-tile__note pg-tile__note--status">
          <span
            class="pg-dot"
            [class.pg-dot--stale]="freshness() === 'STALE'"
            aria-hidden="true"
          ></span>
          {{ freshness() === 'STALE' ? 'Previous load — not current' : 'Latest load' }}
        </p>
      </div>
    </section>

    @if (summary().excludedHoldingCount > 0) {
      <p class="pg-excluded" role="note">
        <span aria-hidden="true" class="pi pi-info-circle"></span>
        {{ summary().excludedHoldingCount }}
        {{ summary().excludedHoldingCount === 1 ? 'holding is' : 'holdings are' }}
        excluded from these totals because no closing price was available. They are still listed
        in the grid below with their quantity and cost.
      </p>
    }
  `,
  styles: [
    `
      .pg-band {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: var(--pg-gutter);
      }
      .pg-tile {
        padding: var(--pg-card-padding);
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
      }
      .pg-tile__value {
        margin: 0;
        color: var(--pg-on-surface);
        font-variant-numeric: tabular-nums;
        /* Long INR values must shrink rather than overflow the tile. */
        overflow-wrap: anywhere;
      }
      .pg-tile__value--date {
        font-size: var(--pg-headline-size);
        line-height: var(--pg-headline-line);
        font-weight: 600;
      }
      .pg-tile__note {
        margin: 0;
        font-size: var(--pg-body-sm-size);
        color: var(--pg-on-surface-variant);
      }
      .pg-tile__note--status {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .pg-dot {
        width: 8px;
        height: 8px;
        border-radius: var(--pg-radius-full);
        background: var(--pg-gain);
        flex: 0 0 auto;
      }
      .pg-dot--stale {
        background: var(--pg-warn-border);
      }
      .pg-excluded {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        margin: 12px 0 0;
        font-size: var(--pg-body-sm-size);
        line-height: var(--pg-body-sm-line);
        color: var(--pg-on-surface-variant);
      }

      @media (max-width: 1279px) {
        .pg-band {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @media (max-width: 767px) {
        .pg-band {
          grid-template-columns: minmax(0, 1fr);
        }
        .pg-tile {
          padding: var(--pg-margin-mobile);
        }
      }
    `,
  ],
})
export class SummaryBandComponent {
  readonly summary = input.required<PortfolioSummary>();
  readonly asOfDate = input<string | null>(null);
  readonly freshness = input<Freshness | null>(null);
}
