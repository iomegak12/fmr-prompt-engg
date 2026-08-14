import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { AllocationData } from '../../../core/api/models';
import { EmptyStateComponent } from '../../../shared/components/empty-state.component';
import { InrPipe } from '../../../shared/formatting/formatting.pipes';

/**
 * `SectorAllocationChart` (BRD FR-23, FR-27; LLD 33.1).
 *
 * A HORIZONTAL BAR LIST, NOT A DOUGHNUT. LLD 33.1 permits either. Bars win here
 * for three reasons: sector count is open-ended where asset class is two, so a
 * doughnut degrades into a ring of unreadable slivers; sector names are long
 * and bars carry them inline instead of in a legend; and the widths are plain
 * DOM, so the figures are already accessible without the visually-hidden table
 * a canvas needs (LLD 33.2).
 *
 * The bar width is the ONLY place the server's percent string is used
 * numerically, and only as a CSS length. The printed figure beside it is the
 * string itself.
 *
 * `Unclassified` is a normal row with a distinct neutral colour — never hidden,
 * never merged into another sector, never dropped to the bottom by special
 * casing. It keeps its server-assigned position by value, which is the honest
 * treatment: an unclassified 15% of a portfolio is a data-quality fact the
 * customer is entitled to see at its true size.
 */
@Component({
  selector: 'pg-sector-allocation-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmptyStateComponent, InrPipe],
  template: `
    <section class="pg-card pg-sector" aria-labelledby="pg-sector-title">
      <h2 id="pg-sector-title" class="pg-headline">Sector weighting</h2>

      @if (allocation().slices.length === 0) {
        <pg-empty-state
          icon="pi-chart-bar"
          title="No valued holdings to weight"
          detail="Sector weighting appears once at least one holding has a closing price."
        />
      } @else {
        <ul class="pg-bars">
          @for (slice of allocation().slices; track slice.label) {
            <li class="pg-bar" [class.pg-bar--unclassified]="slice.label === 'Unclassified'">
              <div class="pg-bar__head">
                <span class="pg-bar__label" [title]="slice.label">{{ slice.label }}</span>
                <span class="pg-bar__percent">{{ slice.percent }}%</span>
              </div>
              <div
                class="pg-bar__track"
                role="meter"
                [attr.aria-label]="slice.label"
                [attr.aria-valuenow]="slice.percent"
                aria-valuemin="0"
                aria-valuemax="100"
                [attr.aria-valuetext]="slice.percent + ' percent, ' + slice.currentValue"
              >
                <div class="pg-bar__fill" [style.width.%]="slice.percent"></div>
              </div>
              <span class="pg-bar__value">
                {{ slice.currentValue | inr }} ·
                {{ slice.holdingCount }}
                {{ slice.holdingCount === 1 ? 'holding' : 'holdings' }}
              </span>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: [
    `
      .pg-sector {
        padding: var(--pg-card-padding);
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .pg-sector .pg-headline {
        color: var(--pg-primary);
      }
      .pg-bars {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .pg-bar {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .pg-bar__head {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        color: var(--pg-on-surface-variant);
      }
      .pg-bar__label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pg-bar__percent {
        font-variant-numeric: tabular-nums;
        font-weight: 600;
        color: var(--pg-on-surface);
      }
      .pg-bar__track {
        height: 8px;
        border-radius: var(--pg-radius-full);
        background: var(--pg-surface-container-high);
        overflow: hidden;
      }
      .pg-bar__fill {
        height: 100%;
        border-radius: var(--pg-radius-full);
        background: var(--pg-primary-container);
      }
      .pg-bar--unclassified .pg-bar__fill {
        background: var(--pg-chart-unclassified);
      }
      .pg-bar--unclassified .pg-bar__label {
        font-style: italic;
      }
      .pg-bar__value {
        font-size: var(--pg-label-size);
        color: var(--pg-on-surface-variant);
        font-variant-numeric: tabular-nums;
      }
    `,
  ],
})
export class SectorAllocationChartComponent {
  readonly allocation = input.required<AllocationData>();
}
