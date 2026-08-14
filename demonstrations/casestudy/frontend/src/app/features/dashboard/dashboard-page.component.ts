import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';

import { PortGateApiService } from '../../core/api/portgate-api.service';
import { PortfolioStore } from '../../core/state/portfolio.store';
import { StaleBannerComponent } from '../../shared/components/stale-banner.component';
import { EmptyStateComponent } from '../../shared/components/empty-state.component';
import { SecurityDetailModalComponent } from '../security-detail/security-detail-modal.component';
import { SummaryBandComponent } from './components/summary-band.component';
import { TrendChartComponent } from './components/trend-chart.component';
import { HoldingsGridComponent } from './components/holdings-grid.component';
import { InsightColumnComponent } from './components/insight-column.component';

/**
 * `DashboardPage` (LLD 31.1, 30.6).
 *
 * ONE CALL, ON INIT. `GET /dashboard` returns everything the screen needs in a
 * single round trip, against the 2-second NFR-01 target and with one loading
 * state instead of six.
 *
 * NO POLLING, NO REFRESH TIMER, NO MANUAL REFRESH CONTROL. The data changes
 * once a day, outside the service window (LLD 26.3), so polling would spend
 * resources re-fetching identical bytes — and a refresh button would imply live
 * data, which BRD DR-18 forbids the product from suggesting. The As-Of chip and
 * the stale banner are how currency is communicated instead.
 */
@Component({
  selector: 'pg-dashboard-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    StaleBannerComponent,
    EmptyStateComponent,
    SummaryBandComponent,
    TrendChartComponent,
    HoldingsGridComponent,
    InsightColumnComponent,
    SecurityDetailModalComponent,
  ],
  template: `
    <!-- The banner sits above everything and beneath the top bar (LLD 32.1).
         It is not dismissible and it does not block: the dashboard renders in
         full underneath it (FR-36). -->
    @if (store.isStale()) {
      <pg-stale-banner [asOfDate]="store.asOfDate()" />
    }

    <main class="pg-page">
      <!-- An else-if branch cannot carry an "as" binding, so each branch
           re-asserts its condition and unwraps it in a nested if. -->
      @if (store.loading() && !store.hasData()) {
        <div class="pg-loading" role="status" aria-live="polite">
          <span aria-hidden="true" class="pi pi-spin pi-spinner"></span>
          <span>Loading your portfolio…</span>
        </div>
      } @else if (store.error()) {
        @if (store.error(); as problem) {
          <div class="pg-card pg-error" role="alert">
            <span aria-hidden="true" class="pi pi-exclamation-triangle"></span>
            <div>
              <h2 class="pg-headline">{{ problem.title }}</h2>
              <p>{{ problem.detail ?? 'Please try again shortly.' }}</p>
              <p class="pg-error__trace">Reference: {{ problem.traceId }}</p>
            </div>
          </div>
        }
      } @else if (store.dashboard()) {
        @if (store.dashboard(); as data) {
          <pg-summary-band
            [summary]="data.summary"
            [asOfDate]="store.asOfDate()"
            [freshness]="store.freshness()"
          />

          @if (data.summary.holdingCount === 0 && data.summary.excludedHoldingCount === 0) {
            <div class="pg-card">
              <pg-empty-state
                icon="pi-wallet"
                title="No holdings on this account"
                detail="Your demat account held no securities on the As-Of date shown above."
              />
            </div>
          } @else {
            <div class="pg-split">
              <div class="pg-split__main">
                <pg-trend-chart [trend]="data.trend" />
                <pg-holdings-grid
                  [groups]="store.filteredGroups()"
                  [exportUrl]="exportUrl"
                  (selectIsin)="store.selectedIsin.set($event)"
                />
              </div>

              <aside class="pg-split__side">
                <pg-insight-column
                  [assetAllocation]="data.assetAllocation"
                  [sectorAllocation]="data.sectorAllocation"
                  [movers]="data.movers"
                  (selectIsin)="store.selectedIsin.set($event)"
                />
              </aside>
            </div>
          }
        }
      }
    </main>

    <!-- An overlay, never a route: the grid behind it is never unmounted, so
         scroll position and search term survive dismissal (FR-17). -->
    @if (store.selectedIsin(); as isin) {
      <pg-security-detail-modal
        [isin]="isin"
        [asOfDate]="store.asOfDate()"
        (close)="store.selectedIsin.set(null)"
      />
    }
  `,
  styles: [
    `
      .pg-page {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: var(--pg-margin-desktop);
        padding: var(--pg-margin-desktop);
      }
      .pg-split {
        display: grid;
        /* 68/32 at desktop, per LLD 33.4. */
        grid-template-columns: minmax(0, 68fr) minmax(0, 32fr);
        gap: var(--pg-gutter);
        align-items: start;
      }
      .pg-split__main {
        display: flex;
        flex-direction: column;
        gap: var(--pg-gutter);
        min-width: 0;
      }
      .pg-loading {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 80px 0;
        color: var(--pg-on-surface-variant);
      }
      .pg-error {
        display: flex;
        gap: 16px;
        padding: var(--pg-card-padding);
        color: var(--pg-on-error-container);
        background: var(--pg-error-container);
        border-color: var(--pg-on-error-container);
      }
      .pg-error p {
        margin: 6px 0 0;
        font-size: var(--pg-body-sm-size);
      }
      .pg-error__trace {
        font-variant-numeric: tabular-nums;
        font-size: var(--pg-label-size);
        opacity: 0.85;
      }

      /* Below 1280px the insight column moves beneath the grid rather than
         being squeezed to an unreadable width (LLD 33.4). */
      @media (max-width: 1279px) {
        .pg-split {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      @media (max-width: 767px) {
        .pg-page {
          padding: var(--pg-margin-mobile);
          gap: var(--pg-margin-mobile);
        }
      }
    `,
  ],
})
export class DashboardPageComponent implements OnInit {
  readonly store = inject(PortfolioStore);
  private readonly api = inject(PortGateApiService);

  readonly exportUrl = this.api.exportUrl();

  ngOnInit(): void {
    // Guarded so returning from a modal or a re-render does not re-request. The
    // "Stay signed in" path calls `load()` explicitly when a refresh IS wanted.
    if (!this.store.hasData()) {
      void this.store.load();
    }
  }
}
