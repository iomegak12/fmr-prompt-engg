import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { AsOfDatePipe } from '../formatting/formatting.pipes';

/**
 * The stale-data banner (BRD FR-32 to FR-36, LLD 32.1).
 *
 * Rendered ONLY when `meta.freshness === 'STALE'`, which the server decides
 * (LLD 26.2). The client never infers staleness by comparing the As-Of date to
 * today — a Monday morning would light this up for every customer after a
 * perfectly healthy Friday load.
 *
 * NOT DISMISSIBLE and NOT BLOCKING (FR-36): the dashboard renders in full
 * beneath it. Yesterday's portfolio is still useful; what is unacceptable is
 * showing it without saying so.
 *
 * `role="status"` so a screen reader announces it rather than leaving a
 * non-sighted customer with the silently outdated figures.
 *
 * There is no dismiss control by design. SU-03 makes demonstrating this flow an
 * explicit acceptance criterion, so it will be shown to the business owner
 * deliberately — it is not an edge case that needs hiding.
 */
@Component({
  selector: 'pg-stale-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsOfDatePipe],
  template: `
    <div class="pg-stale" role="status">
      <span aria-hidden="true" class="pi pi-exclamation-triangle"></span>
      <p class="pg-stale__text">
        <strong>This data is not current.</strong>
        Today's update did not complete, so you are seeing the portfolio as it stood on
        {{ asOfDate() | pgDate }}. Nothing here is wrong — it is simply not the latest.
      </p>
    </div>
  `,
  styles: [
    `
      .pg-stale {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        padding: 14px var(--pg-margin-desktop);
        background: var(--pg-warn-surface);
        border-bottom: 1px solid var(--pg-warn-border);
        color: var(--pg-warn-on-surface);
      }
      .pi {
        font-size: 18px;
        line-height: 20px;
        flex: 0 0 auto;
      }
      .pg-stale__text {
        margin: 0;
        font-size: var(--pg-body-sm-size);
        line-height: var(--pg-body-sm-line);
      }
      @media (max-width: 767px) {
        .pg-stale {
          padding: 12px var(--pg-margin-mobile);
        }
      }
    `,
  ],
})
export class StaleBannerComponent {
  readonly asOfDate = input<string | null>(null);
}
