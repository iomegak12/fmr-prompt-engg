import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TableModule } from 'primeng/table';

import { AssetClass, HoldingGroup, HoldingRow, Money } from '../../../core/api/models';
import { InrPipe, QuantityPipe } from '../../../shared/formatting/formatting.pipes';
import { ValueWithSignComponent } from '../../../shared/components/value-with-sign.component';

/** One rendered line. A `null` holding is a group's "no matches" placeholder. */
interface GridRow {
  assetClass: AssetClass;
  groupCurrentValue: Money;
  groupHoldingCount: number;
  matchCount: number;
  holding: HoldingRow | null;
  key: string;
}

const ASSET_CLASS_LABEL: Record<AssetClass, string> = {
  EQUITY: 'Equity',
  ETF: 'Exchange traded funds',
};

/**
 * `HoldingsGrid`, `GroupHeader`, `HoldingRow` and `NoResultsState`
 * (LLD 31.1, 31.2; BRD FR-07…FR-12).
 *
 * PrimeNG `p-table` with `rowGroupMode="subheader"`, sticky headers and a
 * scroll region. The nested API shape is flattened here because that is what
 * `p-table` grouping consumes; the grouping itself stays server-decided.
 *
 * NO SERVER PAGINATION (LLD 14.2). The pilot caps a portfolio at 200 holdings,
 * which is one modest JSON payload, and holding it all in memory is what lets
 * search be a synchronous `computed` with no spinner and no request (FR-20).
 *
 * EMPTY GROUPS ARE KEPT (LLD 30.5, 32.2). When a search excludes every holding
 * in a group, the group header stays and the row is replaced with a message.
 * Dropping the group would leave the customer wondering whether their ETFs had
 * disappeared or simply not matched.
 *
 * THE MOCK-UP'S "AVG COST" COLUMN IS ABSENT, DELIBERATELY. `HoldingRow` does
 * not carry `averageCost` — BRD FR-09 keeps the grid minimal and puts full
 * detail behind `/holdings/{isin}`. Adding the column would mean either a
 * second request per row or a client-side division of cost by quantity, and the
 * latter is arithmetic on money. It lives in the detail modal instead.
 */
@Component({
  selector: 'pg-holdings-grid',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TableModule, InrPipe, QuantityPipe, ValueWithSignComponent],
  template: `
    <section class="pg-card pg-grid" aria-labelledby="pg-grid-title">
      <header class="pg-grid__head">
        <h2 id="pg-grid-title" class="pg-headline">Holdings</h2>
        <div class="pg-grid__actions">
          <span class="pg-grid__count" aria-live="polite">
            {{ totalMatches() }} of {{ totalHoldings() }} shown
          </span>
          <a class="pg-btn pg-btn-secondary" [href]="exportUrl()" download>
            <span aria-hidden="true" class="pi pi-download"></span>
            Export CSV
          </a>
        </div>
      </header>

      <!-- The scroll height is viewport-relative rather than fixed: 200
           holdings must stay a scroll region (LLD 31.2), but a hardcoded height
           left a tall empty gap beneath the grid on a desktop screen while the
           insight column ran on. Clamped so it neither collapses on a laptop
           nor grows past a comfortable reading length. -->
      <p-table
        [value]="rows()"
        dataKey="key"
        rowGroupMode="subheader"
        groupRowsBy="assetClass"
        [scrollable]="true"
        scrollHeight="clamp(360px, calc(100vh - 300px), 820px)"
        [tableStyle]="{ 'min-width': '640px' }"
        selectionMode="single"
        [rowHover]="true"
      >
        <ng-template pTemplate="header">
          <tr>
            <th scope="col" class="pg-col-name">Security</th>
            <th scope="col" class="pg-col-num">Quantity</th>
            <th scope="col" class="pg-col-num">Current value</th>
            <th scope="col" class="pg-col-num">Unrealised P&amp;L</th>
          </tr>
        </ng-template>

        <ng-template pTemplate="groupheader" let-row>
          <tr pRowGroupHeader class="pg-group">
            <td colspan="2">
              <span class="pg-group__label">{{ label(row.assetClass) }}</span>
              <span class="pg-group__count">
                {{ row.groupHoldingCount }}
                {{ row.groupHoldingCount === 1 ? 'holding' : 'holdings' }}
              </span>
            </td>
            <td colspan="2" class="pg-col-num">
              <span class="pg-group__value">{{ row.groupCurrentValue | inr }}</span>
            </td>
          </tr>
        </ng-template>

        <ng-template pTemplate="body" let-row>
          @if (row.holding === null) {
            <tr class="pg-noresults">
              <td colspan="4">
                <span aria-hidden="true" class="pi pi-search"></span>
                No holdings in this group match your search.
              </td>
            </tr>
          } @else {
            <!-- pSelectableRow gives arrow-key navigation and Enter/Space
                 activation for free, which LLD 33.5 requires. tabindex keeps
                 the row reachable by keyboard in the first place. -->
            <tr
              [pSelectableRow]="row"
              tabindex="0"
              class="pg-row"
              [class.pg-row--unpriced]="!row.holding.priceAvailable"
              (click)="selectIsin.emit(row.holding.isin)"
              (keydown.enter)="selectIsin.emit(row.holding.isin)"
              (keydown.space)="onSpace($event, row.holding.isin)"
            >
              <td class="pg-col-name">
                <span class="pg-row__name">{{ row.holding.securityName }}</span>
                <span class="pg-row__meta">
                  {{ row.holding.tradingSymbol }} · {{ row.holding.isin }}
                </span>
              </td>
              <td class="pg-col-num">{{ row.holding.quantity | pgQuantity }}</td>
              <td class="pg-col-num">
                @if (row.holding.priceAvailable) {
                  {{ row.holding.currentValue | inr }}
                } @else {
                  <span class="pg-unavailable">
                    <span aria-hidden="true" class="pi pi-question-circle"></span>
                    Price unavailable
                  </span>
                }
              </td>
              <td class="pg-col-num">
                <pg-value-with-sign [value]="row.holding.unrealisedPnlAmount" kind="money" />
              </td>
            </tr>
          }
        </ng-template>

        <ng-template pTemplate="emptymessage">
          <tr>
            <td colspan="4" class="pg-noresults pg-noresults--all">
              No holdings to show.
            </td>
          </tr>
        </ng-template>
      </p-table>
    </section>
  `,
  styles: [
    `
      .pg-grid {
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .pg-grid__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: var(--pg-card-padding);
        border-bottom: 1px solid var(--pg-hairline);
        flex-wrap: wrap;
      }
      .pg-grid__head .pg-headline {
        color: var(--pg-primary);
      }
      .pg-grid__actions {
        display: flex;
        align-items: center;
        gap: 16px;
      }
      .pg-grid__count {
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        color: var(--pg-on-surface-variant);
        white-space: nowrap;
      }
      .pg-btn-secondary {
        text-decoration: none;
      }

      .pg-col-num {
        text-align: right;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .pg-col-name {
        min-width: 240px;
      }

      .pg-group__label {
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: var(--pg-label-track);
        font-size: var(--pg-label-size);
        color: var(--pg-primary);
      }
      .pg-group__count,
      .pg-group__value {
        font-size: var(--pg-label-size);
        color: var(--pg-on-surface-variant);
        margin-left: 12px;
      }
      .pg-group__value {
        font-variant-numeric: tabular-nums;
      }

      .pg-row {
        cursor: pointer;
      }
      .pg-row__name {
        display: block;
        font-weight: 500;
        color: var(--pg-on-surface);
      }
      .pg-row__meta {
        display: block;
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        color: var(--pg-on-surface-variant);
      }
      /* A price-unavailable row is tinted, not hidden: its quantity and cost
         are still real, and BR-12 excludes it from totals, not from sight. */
      .pg-row--unpriced {
        background: var(--pg-surface-alt);
      }

      .pg-noresults td,
      .pg-noresults {
        color: var(--pg-on-surface-variant);
        font-size: var(--pg-body-sm-size);
        padding: 20px 16px;
        text-align: center;
      }
      .pg-noresults .pi {
        margin-right: 8px;
      }

      @media (max-width: 767px) {
        .pg-grid__head {
          padding: var(--pg-margin-mobile);
        }
      }
    `,
  ],
})
export class HoldingsGridComponent {
  readonly groups = input.required<HoldingGroup[]>();
  readonly exportUrl = input.required<string>();

  readonly selectIsin = output<string>();

  readonly rows = computed<GridRow[]>(() =>
    this.groups().flatMap((group): GridRow[] => {
      const base = {
        assetClass: group.assetClass,
        groupCurrentValue: group.groupCurrentValue,
        groupHoldingCount: group.holdingCount,
        matchCount: group.holdings.length,
      };

      if (group.holdings.length === 0) {
        // The placeholder exists so `p-table` still emits a group header for a
        // group the search emptied — see the class comment.
        return [{ ...base, holding: null, key: `${group.assetClass}::empty` }];
      }

      return group.holdings.map((holding) => ({
        ...base,
        holding,
        key: `${group.assetClass}::${holding.isin}`,
      }));
    }),
  );

  readonly totalHoldings = computed(() =>
    this.groups().reduce((sum, g) => sum + g.holdingCount, 0),
  );

  readonly totalMatches = computed(() =>
    this.groups().reduce((sum, g) => sum + g.holdings.length, 0),
  );

  label(assetClass: AssetClass): string {
    return ASSET_CLASS_LABEL[assetClass] ?? assetClass;
  }

  /** Space must open the row, not scroll the page underneath it. */
  onSpace(event: Event, isin: string): void {
    event.preventDefault();
    this.selectIsin.emit(isin);
  }
}
