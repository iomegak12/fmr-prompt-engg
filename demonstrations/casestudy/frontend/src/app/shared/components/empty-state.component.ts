import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * A designed empty state.
 *
 * BRD RSK-03 records that an UNSTYLED empty region reads as a defect, and the
 * empty trend chart is the state the business owner sees on the very first
 * production day. So the empty case gets a deliberate design rather than
 * whatever a zero-length array happens to render as.
 */
@Component({
  selector: 'pg-empty-state',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pg-empty" role="status">
      <span aria-hidden="true" class="pg-empty__icon pi" [class]="icon()"></span>
      <p class="pg-empty__title">{{ title() }}</p>
      @if (detail()) {
        <p class="pg-empty__detail">{{ detail() }}</p>
      }
    </div>
  `,
  styles: [
    `
      .pg-empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 40px 24px;
        text-align: center;
        color: var(--pg-on-surface-variant);
      }
      .pg-empty__icon {
        font-size: 28px;
        color: var(--pg-outline-variant);
        margin-bottom: 4px;
      }
      .pg-empty__title {
        margin: 0;
        font-size: var(--pg-body-lg-size);
        line-height: var(--pg-body-lg-line);
        font-weight: 500;
        color: var(--pg-on-surface);
      }
      .pg-empty__detail {
        margin: 0;
        max-width: 46ch;
        font-size: var(--pg-body-sm-size);
        line-height: var(--pg-body-sm-line);
      }
    `,
  ],
})
export class EmptyStateComponent {
  readonly title = input.required<string>();
  readonly detail = input<string>('');
  readonly icon = input<string>('pi-inbox');
}
