import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { AllocationData, MoversPanel } from '../../../core/api/models';
import { AssetAllocationChartComponent } from './asset-allocation-chart.component';
import { SectorAllocationChartComponent } from './sector-allocation-chart.component';
import { MoversPanelComponent } from './movers-panel.component';

/**
 * `InsightColumn` (LLD 31.1).
 *
 * Purely structural: it stacks the three analytical panels and, below 1280px,
 * moves the whole column beneath the grid (LLD 33.4). Grouping them here rather
 * than listing all three in `DashboardPage` means the responsive rule lives in
 * one place instead of being repeated per panel.
 */
@Component({
  selector: 'pg-insight-column',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssetAllocationChartComponent,
    SectorAllocationChartComponent,
    MoversPanelComponent,
  ],
  template: `
    <div class="pg-insight">
      <pg-asset-allocation-chart [allocation]="assetAllocation()" />
      <pg-sector-allocation-chart [allocation]="sectorAllocation()" />
      <pg-movers-panel [movers]="movers()" (selectIsin)="selectIsin.emit($event)" />
    </div>
  `,
  styles: [
    `
      .pg-insight {
        display: flex;
        flex-direction: column;
        gap: var(--pg-gutter);
      }
    `,
  ],
})
export class InsightColumnComponent {
  readonly assetAllocation = input.required<AllocationData>();
  readonly sectorAllocation = input.required<AllocationData>();
  readonly movers = input.required<MoversPanel>();

  readonly selectIsin = output<string>();
}
