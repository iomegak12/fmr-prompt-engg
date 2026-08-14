import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ChartConfiguration } from 'chart.js';
import { NgChartsModule } from 'ng2-charts';

import { TrendSeries } from '../../../core/api/models';
import { EmptyStateComponent } from '../../../shared/components/empty-state.component';
import { InrPipe, AsOfDatePipe } from '../../../shared/formatting/formatting.pipes';
import { inrFormat, shortDate } from '../../../shared/formatting/format';

/**
 * `TrendChart` — three states (LLD 32.2, 33.3; BRD FR-24, FR-26).
 *
 *   populated     sufficientForTrend === true            full line
 *   insufficient  false, and more than one point         muted line + caption
 *   empty         one point or none                      designed empty state
 *
 * THE SERVER OWNS `sufficientForTrend` (LLD 15.6). The client does not count
 * points and decide for itself, so a Phase 2 mobile client cannot draw a
 * confident line over four days of history while the web app declines to.
 *
 * BRD RSK-03 records that an unstyled empty chart reads as a defect, and this
 * is the state the business owner sees on day one — so the empty case is
 * designed, not left to render as blank axes.
 *
 * ON CONVERTING MONEY TO NUMBERS: the dataset values below ARE passed through
 * `Number()`, which everywhere else in this codebase would be a violation. It
 * is permitted here and only here because the result is used for one thing —
 * choosing a pixel height — and never for display. Every VISIBLE figure (the
 * tooltip, the axis ticks, the accessible table) is rendered from the original
 * server string. A rounding error in a y-coordinate is invisible; a rounding
 * error in a displayed rupee value is a defect.
 */
@Component({
  selector: 'pg-trend-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgChartsModule, EmptyStateComponent, InrPipe, AsOfDatePipe],
  template: `
    <section class="pg-card pg-trend" aria-labelledby="pg-trend-title">
      <header class="pg-trend__head">
        <h2 id="pg-trend-title" class="pg-headline">Portfolio value trend</h2>
        @if (state() !== 'empty') {
          <span class="pg-trend__window">
            {{ trend().windowFrom | pgDate }} — {{ trend().windowTo | pgDate }}
          </span>
        }
      </header>

      @switch (state()) {
        @case ('empty') {
          <pg-empty-state
            icon="pi-chart-line"
            title="The value trend appears once several days of history have accumulated"
            detail="A new day is added after each overnight load. Nothing is missing — there is
                    simply not yet more than one day to draw a line between."
          />
        }
        @default {
          <div class="pg-trend__canvas" [class.pg-trend__canvas--muted]="state() === 'insufficient'">
            <canvas
              baseChart
              type="line"
              [data]="chartData()"
              [options]="chartOptions"
              [attr.aria-label]="chartLabel()"
              role="img"
            ></canvas>
          </div>

          @if (state() === 'insufficient') {
            <p class="pg-trend__caption" role="note">
              <span aria-hidden="true" class="pi pi-info-circle"></span>
              Showing {{ trend().points.length }} days. A trend is only meaningful once about a
              month of history exists, so read this as a few recent points rather than a direction.
            </p>
          }

          <!-- Chart.js paints to a canvas, which assistive technology cannot
               read at all (LLD 33.2). The same numbers are repeated here. -->
          <table class="pg-sr-only">
            <caption>Portfolio value by date</caption>
            <thead>
              <tr><th scope="col">Date</th><th scope="col">Total current value</th></tr>
            </thead>
            <tbody>
              @for (point of trend().points; track point.asOfDate) {
                <tr>
                  <td>{{ point.asOfDate | pgDate }}</td>
                  <td>{{ point.totalCurrentValue | inr }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      }
    </section>
  `,
  styles: [
    `
      .pg-trend {
        padding: var(--pg-card-padding);
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .pg-trend__head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 16px;
        flex-wrap: wrap;
      }
      .pg-trend__head .pg-headline {
        color: var(--pg-primary);
      }
      .pg-trend__window {
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        color: var(--pg-on-surface-variant);
      }
      .pg-trend__canvas {
        position: relative;
        height: 260px;
      }
      .pg-trend__canvas--muted {
        opacity: 0.62;
      }
      .pg-trend__caption {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        margin: 0;
        font-size: var(--pg-body-sm-size);
        line-height: var(--pg-body-sm-line);
        color: var(--pg-on-surface-variant);
      }
      @media (max-width: 767px) {
        .pg-trend {
          padding: var(--pg-margin-mobile);
        }
        .pg-trend__canvas {
          height: 200px;
        }
      }
    `,
  ],
})
export class TrendChartComponent {
  readonly trend = input.required<TrendSeries>();

  readonly state = computed<'populated' | 'insufficient' | 'empty'>(() => {
    const series = this.trend();
    if (series.points.length <= 1) return 'empty';
    return series.sufficientForTrend ? 'populated' : 'insufficient';
  });

  readonly chartLabel = computed(() => {
    const points = this.trend().points;
    if (points.length === 0) return 'Portfolio value trend, no data';
    const first = points[0];
    const last = points[points.length - 1];
    return (
      `Portfolio value trend over ${points.length} days, ` +
      `from ${inrFormat(first.totalCurrentValue)} on ${first.asOfDate} ` +
      `to ${inrFormat(last.totalCurrentValue)} on ${last.asOfDate}.`
    );
  });

  readonly chartData = computed<ChartConfiguration<'line'>['data']>(() => {
    const points = this.trend().points;
    return {
      labels: points.map((p) => shortDate(p.asOfDate)),
      datasets: [
        {
          // Pixel geometry only — see the note in the class comment.
          data: points.map((p) => Number(p.totalCurrentValue)),
          borderColor: '#004851',
          backgroundColor: 'rgba(0, 72, 81, 0.08)',
          borderWidth: 2.5,
          fill: true,
          tension: 0.28,
          pointRadius: 0,
          pointHoverRadius: 5,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: '#004851',
          pointBorderWidth: 2,
          // Carried alongside so the tooltip can render the ORIGINAL string
          // rather than reformatting the number above.
          rawValues: points.map((p) => p.totalCurrentValue),
        } as ChartConfiguration<'line'>['data']['datasets'][number],
      ],
    };
  });

  readonly chartOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#2e3132',
        padding: 10,
        displayColors: false,
        callbacks: {
          label: (context) => {
            const raw = (
              context.dataset as unknown as { rawValues?: string[] }
            ).rawValues?.[context.dataIndex];
            return inrFormat(raw ?? null);
          },
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: '#3f484a',
          maxRotation: 0,
          autoSkipPadding: 24,
          font: { size: 11 },
        },
      },
      y: {
        // Deliberately NOT zero-based. A portfolio that moves 2% in a month
        // would be a flat line against a zero baseline, hiding the very
        // variation the chart exists to show.
        beginAtZero: false,
        border: { display: false },
        grid: { color: '#e4ebf1' },
        ticks: {
          color: '#3f484a',
          font: { size: 11 },
          // Axis ticks are Chart.js-generated positions, not server values, so
          // they are labelled compactly and never presented as exact figures.
          callback: (value) => compactInr(Number(value)),
        },
      },
    },
  };
}

/** `1250000` becomes `₹12.5L`. Axis furniture only — never a stated amount. */
function compactInr(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(0)}K`;
  return `${sign}₹${abs.toFixed(0)}`;
}
