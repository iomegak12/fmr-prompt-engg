import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ChartConfiguration } from 'chart.js';
import { NgChartsModule } from 'ng2-charts';

import { AllocationData } from '../../../core/api/models';
import { EmptyStateComponent } from '../../../shared/components/empty-state.component';
import { InrPipe } from '../../../shared/formatting/formatting.pipes';
import { inrFormat, percentFormat } from '../../../shared/formatting/format';

/**
 * `AssetAllocationChart` (BRD FR-22, LLD 33.1).
 *
 * PERCENTAGES ARE NEVER RECOMPUTED (LLD 33.2). `slices[].percent` arrives
 * pre-computed and pre-rounded; the client draws arcs from the values and
 * PRINTS the server's percent string. Recomputing would let the legend and the
 * CSV export disagree in the last decimal place for no gain.
 *
 * Slice order is server-side, descending by value, so the chart does not
 * reshuffle between renders.
 *
 * The denominator excludes price-unavailable holdings, consistent with the
 * summary band — which is why the legend total can be less than the number of
 * rows in the grid.
 */

/** Matches the --pg-chart-* tokens. Chart.js cannot read CSS variables. */
const PALETTE = ['#004851', '#15616b', '#1f6771', '#4f9aa5', '#8fd1dc', '#b12b31', '#7e4c25', '#623510'];
const UNCLASSIFIED = '#9aa5a7';

@Component({
  selector: 'pg-asset-allocation-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgChartsModule, EmptyStateComponent, InrPipe],
  template: `
    <section class="pg-card pg-alloc" aria-labelledby="pg-asset-alloc-title">
      <h2 id="pg-asset-alloc-title" class="pg-headline">Asset allocation</h2>

      @if (allocation().slices.length === 0) {
        <pg-empty-state
          icon="pi-chart-pie"
          title="No valued holdings to allocate"
          detail="Allocation appears once at least one holding has a closing price."
        />
      } @else {
        <div class="pg-alloc__canvas">
          <canvas
            baseChart
            type="doughnut"
            [data]="chartData()"
            [options]="chartOptions"
            [attr.aria-label]="chartLabel()"
            role="img"
          ></canvas>
        </div>

        <ul class="pg-legend">
          @for (slice of allocation().slices; track slice.label; let i = $index) {
            <li class="pg-legend__item">
              <span class="pg-legend__swatch" [style.background]="colourFor(slice.label, i)"></span>
              <span class="pg-legend__label">{{ slice.label }}</span>
              <span class="pg-legend__percent">{{ slice.percent }}%</span>
              <span class="pg-legend__value">{{ slice.currentValue | inr }}</span>
            </li>
          }
        </ul>

        <p class="pg-alloc__total">
          Based on {{ allocation().totalValued | inr }} of valued holdings.
        </p>
      }
    </section>
  `,
  styles: [
    `
      .pg-alloc {
        padding: var(--pg-card-padding);
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .pg-alloc .pg-headline {
        color: var(--pg-primary);
      }
      .pg-alloc__canvas {
        position: relative;
        height: 200px;
      }
      .pg-legend {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .pg-legend__item {
        display: grid;
        grid-template-columns: 12px 1fr auto auto;
        align-items: center;
        gap: 10px;
        font-size: var(--pg-body-sm-size);
      }
      .pg-legend__swatch {
        width: 12px;
        height: 12px;
        border-radius: 3px;
      }
      .pg-legend__label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pg-legend__percent {
        color: var(--pg-on-surface-variant);
        font-variant-numeric: tabular-nums;
      }
      .pg-legend__value {
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .pg-alloc__total {
        margin: 0;
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        color: var(--pg-on-surface-variant);
      }
    `,
  ],
})
export class AssetAllocationChartComponent {
  readonly allocation = input.required<AllocationData>();

  readonly chartLabel = computed(() => {
    const parts = this.allocation().slices.map(
      (s) => `${s.label} ${percentFormat(s.percent)} at ${inrFormat(s.currentValue)}`,
    );
    return `Asset allocation doughnut chart. ${parts.join('. ')}.`;
  });

  readonly chartData = computed<ChartConfiguration<'doughnut'>['data']>(() => {
    const slices = this.allocation().slices;
    return {
      labels: slices.map((s) => s.label),
      datasets: [
        {
          data: slices.map((s) => Number(s.currentValue)), // arc geometry only
          backgroundColor: slices.map((s, i) => this.colourFor(s.label, i)),
          borderColor: '#ffffff',
          borderWidth: 2,
          hoverOffset: 6,
          rawPercents: slices.map((s) => s.percent),
          rawValues: slices.map((s) => s.currentValue),
        } as ChartConfiguration<'doughnut'>['data']['datasets'][number],
      ],
    };
  });

  readonly chartOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '62%',
    plugins: {
      // The legend below carries the same information with the server's own
      // percent strings, so Chart.js's legend would only duplicate it.
      legend: { display: false },
      tooltip: {
        backgroundColor: '#2e3132',
        padding: 10,
        callbacks: {
          label: (context) => {
            const dataset = context.dataset as unknown as {
              rawPercents?: string[];
              rawValues?: string[];
            };
            const percent = dataset.rawPercents?.[context.dataIndex];
            const value = dataset.rawValues?.[context.dataIndex];
            return ` ${inrFormat(value ?? null)} (${percentFormat(percent ?? null)})`;
          },
        },
      },
    },
  };

  /**
   * `Unclassified` is forced to a neutral grey rather than taking its
   * positional colour, so a missing sector reads as "not known" rather than as
   * another category. It is still rendered as a normal slice and never hidden
   * (BRD FR-27, LLD 32.2).
   */
  colourFor(label: string, index: number): string {
    if (label === 'Unclassified') return UNCLASSIFIED;
    return PALETTE[index % PALETTE.length];
  }
}
