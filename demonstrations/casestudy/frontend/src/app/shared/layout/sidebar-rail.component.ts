import { ChangeDetectionStrategy, Component, output, signal } from '@angular/core';

/**
 * The navigation rail (LLD 31.2).
 *
 * Collapsed to 80px by default, expandable to 200px. R1 has exactly ONE
 * destination, so the rail is structure rather than navigation — it anchors the
 * layout and carries the sign-out control. It is built now, with the expand
 * mechanics working, so that adding a second destination in R2 is a list entry
 * rather than a layout rewrite.
 *
 * On mobile the rail leaves the flow entirely and the sign-out control moves
 * into the top bar; an 80px permanent gutter on a 360px screen would cost a
 * fifth of the width to hold one icon.
 */
@Component({
  selector: 'pg-sidebar-rail',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="pg-rail" [class.pg-rail--expanded]="expanded()">
      <div class="pg-rail__top">
        <div class="pg-rail__mark" aria-hidden="true">PG</div>

        <button
          type="button"
          class="pg-rail__item pg-rail__item--active"
          [attr.aria-current]="'page'"
          aria-label="Dashboard"
        >
          <span aria-hidden="true" class="pi pi-th-large"></span>
          @if (expanded()) {
            <span class="pg-rail__label">Dashboard</span>
          }
        </button>
      </div>

      <div class="pg-rail__bottom">
        <button
          type="button"
          class="pg-rail__item"
          [attr.aria-expanded]="expanded()"
          [attr.aria-label]="expanded() ? 'Collapse navigation' : 'Expand navigation'"
          (click)="expanded.set(!expanded())"
        >
          <span
            aria-hidden="true"
            class="pi"
            [class.pi-angle-double-right]="!expanded()"
            [class.pi-angle-double-left]="expanded()"
          ></span>
          @if (expanded()) {
            <span class="pg-rail__label">Collapse</span>
          }
        </button>

        <button type="button" class="pg-rail__item" aria-label="Sign out" (click)="signOut.emit()">
          <span aria-hidden="true" class="pi pi-sign-out"></span>
          @if (expanded()) {
            <span class="pg-rail__label">Sign out</span>
          }
        </button>
      </div>
    </aside>
  `,
  styles: [
    `
      .pg-rail {
        position: fixed;
        inset: 0 auto 0 0;
        width: var(--pg-rail-collapsed);
        background: var(--pg-primary);
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 16px 0;
        z-index: 50;
        transition: width 0.18s ease;

        /* The 4px crimson edge the design brief calls for — the single bespoke
           accent on an otherwise calm surface. */
        border-left: 4px solid var(--pg-secondary);
      }
      .pg-rail--expanded {
        width: var(--pg-rail-expanded);
      }
      .pg-rail__top,
      .pg-rail__bottom {
        display: flex;
        flex-direction: column;
        gap: 8px;
        align-items: stretch;
        padding: 0 8px;
      }
      .pg-rail__mark {
        width: 40px;
        height: 40px;
        margin: 8px auto 16px;
        border-radius: var(--pg-radius-full);
        background: var(--pg-primary-container);
        color: var(--pg-on-primary);
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 700;
        letter-spacing: 0.04em;
      }
      .pg-rail__item {
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        min-height: 48px;
        padding: 0 14px;
        border: 0;
        border-radius: var(--pg-radius);
        background: transparent;
        color: rgba(255, 255, 255, 0.72);
        cursor: pointer;
        font-family: var(--pg-font);
        font-size: var(--pg-body-sm-size);
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      .pg-rail__item:hover {
        background: rgba(255, 255, 255, 0.1);
        color: var(--pg-on-primary);
      }
      .pg-rail__item:focus-visible {
        outline: 2px solid var(--pg-on-primary);
        outline-offset: -2px;
      }
      .pg-rail__item--active {
        background: rgba(255, 255, 255, 0.14);
        color: var(--pg-on-primary);
      }
      .pi {
        font-size: 20px;
      }
      .pg-rail__label {
        white-space: nowrap;
      }

      @media (max-width: 767px) {
        .pg-rail {
          display: none;
        }
      }
    `,
  ],
})
export class SidebarRailComponent {
  readonly expanded = signal(false);
  readonly signOut = output<void>();
}
