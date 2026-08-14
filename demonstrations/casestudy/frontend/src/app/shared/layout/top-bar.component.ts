import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { AsOfDatePipe } from '../formatting/formatting.pipes';

/**
 * The top bar (LLD 31.2).
 *
 * THE AS-OF CHIP IS ALWAYS VISIBLE (BRD DR-17). Every figure on the screen is
 * aligned to one date, and a customer who cannot see that date at a glance is a
 * customer who may act on Friday's prices believing they are today's. The chip
 * is not a status indicator that appears when something is wrong — it is
 * permanent, and the stale banner is what appears when something is wrong.
 *
 * The search box writes straight into `searchTerm`; filtering is a computed
 * signal over data already in memory (LLD 30.5), so there is no debounce, no
 * spinner and no request.
 */
@Component({
  selector: 'pg-top-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AsOfDatePipe],
  template: `
    <header class="pg-top">
      <div class="pg-top__left">
        <span class="pg-top__brand">{{ serviceName() }}</span>
        @if (customerName()) {
          <span class="pg-top__greeting">Namaste, {{ customerName() }}</span>
        }
      </div>

      <div class="pg-top__right">
        @if (showSearch()) {
          <div class="pg-search">
            <span aria-hidden="true" class="pi pi-search"></span>
            <input
              type="search"
              class="pg-search__input"
              placeholder="Search name, symbol or ISIN"
              aria-label="Search holdings by name, symbol or ISIN"
              [ngModel]="searchTerm()"
              (ngModelChange)="searchTermChange.emit($event)"
            />
          </div>
        }

        @if (asOfDate()) {
          <div class="pg-chip" [class.pg-chip--stale]="stale()">
            <span aria-hidden="true" class="pi pi-clock"></span>
            <span>As of {{ asOfDate() | pgDate }}</span>
          </div>
        }

        @if (environmentLabel() !== 'production') {
          <span class="pg-env" [title]="'Environment: ' + environmentLabel()">
            {{ environmentLabel() }}
          </span>
        }

        <button type="button" class="pg-top__signout" (click)="signOut.emit()">
          <span aria-hidden="true" class="pi pi-sign-out"></span>
          <span class="pg-top__signout-label">Sign out</span>
        </button>
      </div>
    </header>
  `,
  styles: [
    `
      .pg-top {
        position: sticky;
        top: 0;
        z-index: 40;
        height: var(--pg-topbar-height);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 0 var(--pg-margin-desktop);
        background: var(--pg-surface);
        border-bottom: 1px solid var(--pg-hairline);
      }
      .pg-top__left {
        display: flex;
        align-items: baseline;
        gap: 20px;
        min-width: 0;
      }
      .pg-top__brand {
        font-size: var(--pg-headline-size);
        line-height: var(--pg-headline-line);
        font-weight: 700;
        color: var(--pg-primary);
        white-space: nowrap;
      }
      .pg-top__greeting {
        font-size: var(--pg-body-sm-size);
        color: var(--pg-on-surface-variant);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pg-top__right {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      .pg-search {
        position: relative;
        display: flex;
        align-items: center;
      }
      .pg-search .pi {
        position: absolute;
        left: 12px;
        font-size: 14px;
        color: var(--pg-outline);
        pointer-events: none;
      }
      .pg-search__input {
        width: 260px;
        height: 40px;
        padding: 0 12px 0 34px;
        font-family: var(--pg-font);
        font-size: var(--pg-body-sm-size);
        color: var(--pg-on-surface);
        background: var(--pg-surface-container-low);
        border: 1px solid var(--pg-hairline);
        border-radius: var(--pg-radius);
      }
      .pg-search__input:focus {
        outline: none;
        border-color: var(--pg-primary);
        box-shadow: 0 0 0 2px rgba(0, 72, 81, 0.2);
      }
      .pg-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding: 0 12px;
        border-radius: var(--pg-radius-full);
        border: 1px solid var(--pg-hairline);
        background: var(--pg-surface-container-low);
        color: var(--pg-on-surface-variant);
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        white-space: nowrap;
      }
      .pg-chip .pi {
        font-size: 13px;
      }
      /* Stale state re-uses the banner's amber so the chip and the banner read
         as one message rather than two unrelated warnings. */
      .pg-chip--stale {
        background: var(--pg-warn-surface);
        border-color: var(--pg-warn-border);
        color: var(--pg-warn-on-surface);
      }
      .pg-env {
        text-transform: uppercase;
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        font-weight: 600;
        color: var(--pg-secondary);
        border: 1px dashed var(--pg-secondary);
        border-radius: var(--pg-radius-sm);
        padding: 2px 8px;
      }
      .pg-top__signout {
        display: none;
        align-items: center;
        gap: 6px;
        height: 36px;
        padding: 0 12px;
        border: 1px solid var(--pg-hairline);
        border-radius: var(--pg-radius);
        background: transparent;
        color: var(--pg-primary);
        font-family: var(--pg-font);
        font-size: var(--pg-body-sm-size);
        cursor: pointer;
      }

      @media (max-width: 1279px) {
        .pg-search__input {
          width: 180px;
        }
      }
      @media (max-width: 767px) {
        .pg-top {
          padding: 0 var(--pg-margin-mobile);
          flex-wrap: wrap;
          height: auto;
          padding-top: 10px;
          padding-bottom: 10px;
          gap: 8px;
        }
        .pg-top__greeting {
          display: none;
        }
        .pg-search__input {
          width: 100%;
        }
        .pg-search {
          flex: 1 1 100%;
          order: 3;
        }
        /* The rail is gone below 768px, so sign-out has to live here. */
        .pg-top__signout {
          display: inline-flex;
        }
        .pg-top__signout-label {
          display: none;
        }
      }
    `,
  ],
})
export class TopBarComponent {
  readonly serviceName = input<string>('PortGate R1');
  readonly customerName = input<string | null>(null);
  readonly asOfDate = input<string | null>(null);
  readonly stale = input<boolean>(false);
  readonly environmentLabel = input<string>('development');
  readonly showSearch = input<boolean>(false);
  readonly searchTerm = input<string>('');

  readonly searchTermChange = output<string>();
  readonly signOut = output<void>();
}
