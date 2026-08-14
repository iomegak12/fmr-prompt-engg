import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { Mover, MoversPanel } from '../../../core/api/models';
import { ValueWithSignComponent } from '../../../shared/components/value-with-sign.component';

/**
 * `MoversPanel` (BRD FR-25, BR-14…BR-17; LLD 31.2, 33.1).
 *
 * DELIBERATELY NOT A CHART (LLD 33.1). This is ranked text with two numbers per
 * row; a bar chart would add a rendering dependency without adding information.
 *
 * THE SAME SECURITY MAY APPEAR IN BOTH LISTS. With fewer than ten valued
 * holdings the top five and bottom five necessarily overlap. That is arithmetic,
 * not a defect, and the panel says so rather than silently truncating one list
 * and leaving the customer to wonder why.
 *
 * THESE ARE UNREALISED P&L RANKINGS, NOT DAY MOVERS. The mock-up labels this
 * panel "Day Movers" with day-change percentages, which the system does not
 * compute and has no data for — a single previous-close price per security
 * cannot yield a day change. The heading and captions say what the numbers
 * actually are: gain and loss against purchase cost, since purchase.
 */
@Component({
  selector: 'pg-movers-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ValueWithSignComponent],
  template: `
    <section class="pg-card pg-movers" aria-labelledby="pg-movers-title">
      <h2 id="pg-movers-title" class="pg-headline">Gainers and losers</h2>
      <p class="pg-movers__sub">Unrealised, against purchase cost — not a one-day movement.</p>

      <div class="pg-movers__list">
        <h3 class="pg-label">Top gainers</h3>
        @if (movers().topGainers.length === 0) {
          <p class="pg-movers__none">No holding is currently showing a gain.</p>
        } @else {
          <ul>
            @for (mover of movers().topGainers; track mover.isin) {
              <li>
                <button type="button" class="pg-mover" (click)="selectIsin.emit(mover.isin)">
                  <span class="pg-mover__name">
                    <span class="pg-mover__symbol">{{ mover.tradingSymbol }}</span>
                    <span class="pg-mover__full">{{ mover.securityName }}</span>
                  </span>
                  <span class="pg-mover__figures">
                    <pg-value-with-sign [value]="mover.unrealisedPnlPercent" kind="percent" />
                    <span class="pg-mover__amount">
                      <pg-value-with-sign [value]="mover.unrealisedPnlAmount" kind="money" />
                    </span>
                  </span>
                </button>
              </li>
            }
          </ul>
        }
      </div>

      <div class="pg-movers__list">
        <h3 class="pg-label">Top losers</h3>
        @if (movers().topLosers.length === 0) {
          <p class="pg-movers__none">No holding is currently showing a loss.</p>
        } @else {
          <ul>
            @for (mover of movers().topLosers; track mover.isin) {
              <li>
                <button type="button" class="pg-mover" (click)="selectIsin.emit(mover.isin)">
                  <span class="pg-mover__name">
                    <span class="pg-mover__symbol">{{ mover.tradingSymbol }}</span>
                    <span class="pg-mover__full">{{ mover.securityName }}</span>
                  </span>
                  <span class="pg-mover__figures">
                    <pg-value-with-sign [value]="mover.unrealisedPnlPercent" kind="percent" />
                    <span class="pg-mover__amount">
                      <pg-value-with-sign [value]="mover.unrealisedPnlAmount" kind="money" />
                    </span>
                  </span>
                </button>
              </li>
            }
          </ul>
        }
      </div>

      @if (overlaps()) {
        <p class="pg-movers__note" role="note">
          With {{ totalRanked() }} ranked holdings, the same security can appear in both lists.
        </p>
      }

      @if (movers().excludedFromRankingCount > 0) {
        <p class="pg-movers__note" role="note">
          {{ movers().excludedFromRankingCount }}
          {{ movers().excludedFromRankingCount === 1 ? 'holding is' : 'holdings are' }}
          not ranked — either no closing price was available or the invested cost is zero, which
          leaves no percentage to rank by.
        </p>
      }
    </section>
  `,
  styles: [
    `
      .pg-movers {
        padding: var(--pg-card-padding);
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .pg-movers .pg-headline {
        color: var(--pg-primary);
      }
      .pg-movers__sub {
        margin: -12px 0 0;
        font-size: var(--pg-label-size);
        color: var(--pg-on-surface-variant);
      }
      .pg-movers__list ul {
        list-style: none;
        margin: 8px 0 0;
        padding: 0;
        display: flex;
        flex-direction: column;
      }
      .pg-mover {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 8px 6px;
        border: 0;
        background: transparent;
        border-radius: var(--pg-radius-sm);
        cursor: pointer;
        text-align: left;
        font-family: var(--pg-font);
      }
      .pg-mover:hover {
        background: var(--pg-surface-alt);
      }
      .pg-mover__name {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .pg-mover__symbol {
        font-size: var(--pg-body-sm-size);
        font-weight: 600;
        color: var(--pg-on-surface);
      }
      .pg-mover__full {
        font-size: var(--pg-label-size);
        color: var(--pg-on-surface-variant);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 22ch;
      }
      .pg-mover__figures {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        white-space: nowrap;
      }
      .pg-mover__amount {
        font-size: var(--pg-label-size);
        opacity: 0.85;
      }
      .pg-movers__none,
      .pg-movers__note {
        margin: 6px 0 0;
        font-size: var(--pg-label-size);
        line-height: 16px;
        color: var(--pg-on-surface-variant);
      }
    `,
  ],
})
export class MoversPanelComponent {
  readonly movers = input.required<MoversPanel>();
  readonly selectIsin = output<string>();

  /** Distinct ISINs across both lists — the count actually being ranked. */
  totalRanked(): number {
    return new Set(this.allMovers().map((m) => m.isin)).size;
  }

  /** True when a security is ranked in both directions at once. */
  overlaps(): boolean {
    const gainers = new Set(this.movers().topGainers.map((m) => m.isin));
    return this.movers().topLosers.some((m) => gainers.has(m.isin));
  }

  private allMovers(): Mover[] {
    return [...this.movers().topGainers, ...this.movers().topLosers];
  }
}
