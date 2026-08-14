import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { DialogModule } from 'primeng/dialog';
import { firstValueFrom } from 'rxjs';

import { HoldingDetail, Problem } from '../../core/api/models';
import { PortGateApiService } from '../../core/api/portgate-api.service';
import { asProblem } from '../../core/state/portfolio.store';
import {
  InrPipe,
  PercentPipe,
  QuantityPipe,
  AsOfDatePipe,
} from '../../shared/formatting/formatting.pipes';
import { ValueWithSignComponent } from '../../shared/components/value-with-sign.component';

/**
 * `SecurityDetailModal` (BRD FR-13…FR-17; LLD 32.3).
 *
 * NOT A ROUTE (LLD 30.2). A route change would unmount the grid and destroy the
 * scroll position and search term that FR-17 requires to survive dismissal.
 * As an overlay there is nothing to save and restore — the grid was never gone.
 *
 * THE LOT TABLE IS THE POINT (BRD FR-16). It is the customer's answer to "where
 * did my average cost come from", and it is populated even when no price is
 * available: quantity, buy price and invested cost are historical facts that do
 * not depend on today's market data. Only the price-derived figures go to a
 * dash in that case (BR-12).
 */
@Component({
  selector: 'pg-security-detail-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DialogModule,
    InrPipe,
    PercentPipe,
    QuantityPipe,
    AsOfDatePipe,
    ValueWithSignComponent,
  ],
  template: `
    <p-dialog
      [visible]="true"
      [modal]="true"
      [draggable]="false"
      [resizable]="false"
      [dismissableMask]="true"
      [closeOnEscape]="true"
      [style]="{ width: '900px', maxWidth: '96vw' }"
      [breakpoints]="{ '767px': '100vw' }"
      (visibleChange)="onVisibleChange($event)"
    >
      <ng-template pTemplate="header">
        @if (detail(); as d) {
          <div class="pg-detail__head">
            <div class="pg-detail__title">
              <h2 class="pg-headline">{{ d.securityName }}</h2>
              <span class="pg-pill">{{ d.assetClass === 'ETF' ? 'ETF' : 'Equity' }}</span>
              <span class="pg-pill" [class.pg-pill--muted]="d.sector === 'Unclassified'">
                {{ d.sector }}
              </span>
            </div>
            <p class="pg-detail__ids">ISIN {{ d.isin }} · Symbol {{ d.tradingSymbol }}</p>
          </div>
        } @else {
          <h2 class="pg-headline">Holding detail</h2>
        }
      </ng-template>

      @if (loading()) {
        <div class="pg-skeleton" aria-live="polite">
          <span class="pg-sr-only">Loading holding detail</span>
          @for (row of [1, 2, 3, 4, 5, 6]; track row) {
            <div class="pg-skeleton__block"></div>
          }
        </div>
      } @else if (error()) {
        @if (error(); as problem) {
        <div class="pg-detail__error" role="alert">
          <span aria-hidden="true" class="pi pi-exclamation-triangle"></span>
          <p>
            {{ problem.detail ?? problem.title }}
            <span class="pg-detail__trace">Reference: {{ problem.traceId }}</span>
          </p>
        </div>
        }
      } @else if (detail()) {
        @if (detail(); as d) {
        @if (!d.priceAvailable) {
          <p class="pg-detail__unpriced" role="note">
            <span aria-hidden="true" class="pi pi-question-circle"></span>
            No closing price was available for this security on
            {{ asOfDate() | pgDate }}. Quantity, cost and the lot history below are unaffected;
            the price-derived figures are shown as a dash rather than as zero.
          </p>
        }

        <div class="pg-metrics">
          <div class="pg-metric">
            <span class="pg-label">Quantity</span>
            <span class="pg-metric__value">{{ d.quantity | pgQuantity }}</span>
          </div>
          <div class="pg-metric">
            <span class="pg-label">Average cost</span>
            <span class="pg-metric__value">{{ d.averageCost | inr }}</span>
          </div>
          <div class="pg-metric">
            <span class="pg-label">Invested cost</span>
            <span class="pg-metric__value">{{ d.investedCost | inr }}</span>
          </div>
          <div class="pg-metric">
            <span class="pg-label">Closing price</span>
            <span class="pg-metric__value">{{ d.currentPrice | inr }}</span>
          </div>
          <div class="pg-metric">
            <span class="pg-label">Current value</span>
            <span class="pg-metric__value">{{ d.currentValue | inr }}</span>
          </div>
          <div class="pg-metric">
            <span class="pg-label">Portfolio weight</span>
            <span class="pg-metric__value">{{ d.portfolioWeightPercent | pgPercent }}</span>
          </div>
          <div class="pg-metric pg-metric--wide">
            <span class="pg-label">Unrealised P&amp;L</span>
            <span class="pg-metric__value">
              <pg-value-with-sign [value]="d.unrealisedPnlAmount" kind="money" />
              <!-- The percent line is suppressed when there is no percent.
                   Rendering it unconditionally stacked one em dash under
                   another and read as "——", which looks like a typo rather
                   than like the deliberate "we do not have this" a single dash
                   conveys. -->
              @if (d.unrealisedPnlPercent !== null) {
                <span class="pg-metric__secondary">
                  <pg-value-with-sign [value]="d.unrealisedPnlPercent" kind="percent" />
                </span>
              }
            </span>
          </div>
        </div>

        <section class="pg-lots" aria-labelledby="pg-lots-title">
          <h3 id="pg-lots-title" class="pg-lots__title">Lot-wise detail (FIFO)</h3>
          <p class="pg-lots__note">
            Open lots, oldest first. Sales are matched against the oldest purchase first, so these
            are the specific purchases still held.
          </p>

          @if (d.lots.length === 0) {
            <p class="pg-lots__empty">No open lots — the transaction history holds no purchases
              for this security.</p>
          } @else {
            <div class="pg-lots__scroll">
              <table class="pg-lots__table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Buy date</th>
                    <th scope="col" class="pg-num">Quantity</th>
                    <th scope="col" class="pg-num">Buy price</th>
                    <th scope="col" class="pg-num">Invested cost</th>
                  </tr>
                </thead>
                <tbody>
                  @for (lot of d.lots; track lot.lotSequence) {
                    <tr>
                      <td>{{ lot.lotSequence }}</td>
                      <td>{{ lot.buyDate | pgDate }}</td>
                      <td class="pg-num">{{ lot.quantity | pgQuantity }}</td>
                      <td class="pg-num">{{ lot.buyPrice | inr }}</td>
                      <td class="pg-num">{{ lot.investedCost | inr }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
        }
      }

      <ng-template pTemplate="footer">
        <button type="button" class="pg-btn pg-btn-secondary" (click)="close.emit()">Close</button>
      </ng-template>
    </p-dialog>
  `,
  styles: [
    `
      .pg-detail__head {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .pg-detail__title {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .pg-detail__title .pg-headline {
        color: var(--pg-primary);
      }
      .pg-pill {
        padding: 2px 10px;
        border-radius: var(--pg-radius-full);
        background: var(--pg-surface-container-high);
        border: 1px solid var(--pg-outline-variant);
        color: var(--pg-on-surface-variant);
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
      }
      .pg-pill--muted {
        font-style: italic;
      }
      .pg-detail__ids {
        margin: 0;
        font-size: var(--pg-body-sm-size);
        color: var(--pg-on-surface-variant);
      }

      .pg-detail__unpriced,
      .pg-detail__error {
        display: flex;
        gap: 10px;
        align-items: flex-start;
        margin: 0 0 20px;
        padding: 12px 14px;
        border-radius: var(--pg-radius);
        font-size: var(--pg-body-sm-size);
        line-height: var(--pg-body-sm-line);
      }
      .pg-detail__unpriced {
        background: var(--pg-warn-surface);
        border: 1px solid var(--pg-warn-border);
        color: var(--pg-warn-on-surface);
      }
      .pg-detail__error {
        background: var(--pg-error-container);
        border: 1px solid var(--pg-on-error-container);
        color: var(--pg-on-error-container);
      }
      .pg-detail__error p {
        margin: 0;
      }
      .pg-detail__trace {
        display: block;
        margin-top: 4px;
        font-size: var(--pg-label-size);
        font-variant-numeric: tabular-nums;
      }

      .pg-metrics {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 16px;
        margin-bottom: 28px;
      }
      .pg-metric {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 14px 16px;
        background: var(--pg-surface);
        border: 1px solid var(--pg-hairline);
        border-radius: var(--pg-radius);
      }
      .pg-metric--wide {
        grid-column: span 2;
      }
      .pg-metric__value {
        font-size: var(--pg-headline-size);
        line-height: var(--pg-headline-line);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
      }
      .pg-metric__secondary {
        display: block;
        font-size: var(--pg-body-sm-size);
        font-weight: 400;
      }

      .pg-lots__title {
        margin: 0 0 4px;
        font-size: var(--pg-body-lg-size);
        font-weight: 600;
        color: var(--pg-primary);
      }
      .pg-lots__note,
      .pg-lots__empty {
        margin: 0 0 12px;
        font-size: var(--pg-body-sm-size);
        color: var(--pg-on-surface-variant);
      }
      .pg-lots__scroll {
        overflow-x: auto;
        background: var(--pg-surface);
        border: 1px solid var(--pg-hairline);
        border-radius: var(--pg-radius);
      }
      .pg-lots__table {
        width: 100%;
        border-collapse: collapse;
        min-width: 520px;
      }
      .pg-lots__table th {
        text-align: left;
        padding: 12px 16px;
        background: var(--pg-surface-alt);
        border-bottom: 1px solid var(--pg-hairline);
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        text-transform: uppercase;
        color: var(--pg-on-surface-variant);
      }
      .pg-lots__table td {
        padding: 14px 16px;
        border-bottom: 1px solid var(--pg-hairline);
        font-size: var(--pg-body-sm-size);
      }
      .pg-lots__table tbody tr:last-child td {
        border-bottom: 0;
      }
      .pg-num {
        text-align: right;
        font-variant-numeric: tabular-nums;
      }

      .pg-skeleton {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 16px;
      }
      .pg-skeleton__block {
        height: 68px;
        border-radius: var(--pg-radius);
        background: linear-gradient(
          90deg,
          var(--pg-surface-container-low) 25%,
          var(--pg-surface-container) 37%,
          var(--pg-surface-container-low) 63%
        );
        background-size: 400% 100%;
        animation: pg-shimmer 1.3s ease infinite;
      }
      @keyframes pg-shimmer {
        0% {
          background-position: 100% 50%;
        }
        100% {
          background-position: 0 50%;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .pg-skeleton__block {
          animation: none;
        }
      }

      @media (max-width: 767px) {
        .pg-metrics {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @media (max-width: 479px) {
        .pg-metrics {
          grid-template-columns: minmax(0, 1fr);
        }
        .pg-metric--wide {
          grid-column: span 1;
        }
      }
    `,
  ],
})
export class SecurityDetailModalComponent {
  private readonly api = inject(PortGateApiService);

  readonly isin = input.required<string>();
  readonly asOfDate = input<string | null>(null);

  readonly close = output<void>();

  readonly detail = signal<HoldingDetail | null>(null);
  readonly loading = signal<boolean>(true);
  readonly error = signal<Problem | null>(null);

  constructor() {
    // Re-fetches when the ISIN changes, which happens when a mover is clicked
    // while the modal is already open.
    //
    // `allowSignalWrites` is required and is correct here: Angular blocks
    // signal writes inside effects by default to stop derived state being
    // computed in one, and `fetch()` synchronously sets `loading` before its
    // first await. This is the sanctioned case — synchronising an external
    // system (an HTTP call) with signal state, not deriving one signal from
    // another. Without it the effect throws NG0600, `loading` never leaves its
    // initial `true`, and the modal shows its skeleton for ever.
    effect(
      () => {
        const isin = this.isin();
        void this.fetch(isin);
      },
      { allowSignalWrites: true },
    );
  }

  private async fetch(isin: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.detail.set(null);

    try {
      const response = await firstValueFrom(this.api.holdingDetail(isin));
      this.detail.set(response.data);
    } catch (err: unknown) {
      // A 401 is left alone — the interceptor is already navigating away, and
      // painting an error into a dialog that is about to be destroyed only
      // flashes noise at the customer on the way out.
      const problem = asProblem(err);
      if (problem?.status !== 401) {
        this.error.set(
          problem ?? {
            type: 'about:blank',
            title: 'Unable to load holding detail',
            status: 0,
            errorCode: 'PG-SRV-500-01',
            traceId: '—',
          },
        );
      }
    } finally {
      this.loading.set(false);
    }
  }

  /** Escape and backdrop dismissal both arrive here (LLD 32.3). */
  onVisibleChange(visible: boolean): void {
    if (!visible) this.close.emit();
  }
}
