import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/**
 * The idle warning (BRD NFR-08, LLD 32.4).
 *
 * "STAY SIGNED IN" MUST NOT CALL `GET /auth/session`. That endpoint
 * deliberately does not extend the sliding window (LLD 13.2) — it is what the
 * client polls, so refreshing on it would mean the timeout could never fire.
 * The button re-fetches `GET /dashboard` instead, which both extends the
 * server's window and returns fresher data. That constraint lives in the
 * parent; this component only asks the question.
 *
 * The countdown is a courtesy. If the server has already expired the session,
 * the next request returns `PG-AUTH-401-03` and the interceptor takes over.
 */
const RING_CIRCUMFERENCE = 283; // 2πr for r = 45

@Component({
  selector: 'pg-idle-warning-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pg-mask">
      <div
        class="pg-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="pg-idle-title"
        aria-describedby="pg-idle-desc"
      >
        <div class="pg-modal__accent" aria-hidden="true"></div>

        <div class="pg-modal__head">
          <span aria-hidden="true" class="pi pi-clock"></span>
          <h2 id="pg-idle-title" class="pg-headline">Session expiring soon</h2>
        </div>

        <p id="pg-idle-desc" class="pg-modal__text">
          You will be signed out in
          <strong>{{ secondsLeft() }} {{ secondsLeft() === 1 ? 'second' : 'seconds' }}</strong>
          because of inactivity.
        </p>

        <div class="pg-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="45" fill="none" stroke="var(--pg-hairline)" stroke-width="5" />
            <circle
              class="pg-ring__progress"
              cx="50"
              cy="50"
              r="45"
              fill="none"
              [attr.stroke]="critical() ? 'var(--pg-loss)' : 'var(--pg-primary)'"
              stroke-width="5"
              stroke-linecap="round"
              [attr.stroke-dasharray]="circumference"
              [attr.stroke-dashoffset]="dashOffset()"
            />
          </svg>
          <!-- aria-live so the count is announced without the visual ring. -->
          <div class="pg-ring__label" aria-live="polite" aria-atomic="true">
            <span class="pg-ring__value" [class.pg-loss]="critical()">{{ secondsLeft() }}</span>
            <span class="pg-label">seconds</span>
          </div>
        </div>

        <div class="pg-modal__actions">
          <button type="button" class="pg-btn pg-btn-primary" (click)="stay.emit()" autofocus>
            Stay signed in
          </button>
          <button type="button" class="pg-btn pg-btn-secondary" (click)="signOut.emit()">
            Sign out now
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .pg-mask {
        position: fixed;
        inset: 0;
        z-index: 1200;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: var(--pg-margin-mobile);
        background: rgba(46, 49, 50, 0.45);
        backdrop-filter: blur(2px);
      }
      .pg-modal {
        position: relative;
        width: 100%;
        max-width: 440px;
        padding: var(--pg-card-padding);
        background: var(--pg-surface);
        border: 1px solid var(--pg-hairline);
        border-radius: var(--pg-radius-lg);
        box-shadow: var(--pg-shadow-modal);
        display: flex;
        flex-direction: column;
        gap: 16px;
        overflow: hidden;
      }
      .pg-modal__accent {
        position: absolute;
        inset: 0 0 auto 0;
        height: 4px;
        background: var(--pg-secondary);
      }
      .pg-modal__head {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-top: 6px;
      }
      .pg-modal__head .pi {
        width: 40px;
        height: 40px;
        border-radius: var(--pg-radius-full);
        background: var(--pg-error-container);
        color: var(--pg-on-error-container);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 20px;
      }
      .pg-modal__text {
        margin: 0;
        color: var(--pg-on-surface-variant);
        font-size: var(--pg-body-lg-size);
        line-height: var(--pg-body-lg-line);
      }
      .pg-ring {
        position: relative;
        width: 128px;
        height: 128px;
        align-self: center;
      }
      .pg-ring svg {
        width: 100%;
        height: 100%;
        transform: rotate(-90deg);
      }
      .pg-ring__progress {
        transition: stroke-dashoffset 1s linear, stroke 0.2s ease;
      }
      .pg-ring__label {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .pg-ring__value {
        font-size: var(--pg-display-size);
        line-height: var(--pg-display-line);
        font-weight: 600;
        color: var(--pg-primary);
      }
      .pg-modal__actions {
        display: flex;
        flex-direction: column-reverse;
        gap: 12px;
      }
      @media (min-width: 480px) {
        .pg-modal__actions {
          flex-direction: row-reverse;
        }
        .pg-modal__actions .pg-btn {
          flex: 1;
        }
      }
    `,
  ],
})
export class IdleWarningModalComponent {
  readonly secondsLeft = input.required<number>();
  readonly totalSeconds = input.required<number>();

  readonly stay = output<void>();
  readonly signOut = output<void>();

  readonly circumference = RING_CIRCUMFERENCE;

  readonly critical = computed(() => this.secondsLeft() <= 10);

  readonly dashOffset = computed(() => {
    const total = Math.max(1, this.totalSeconds());
    const remaining = Math.max(0, Math.min(this.secondsLeft(), total));
    return RING_CIRCUMFERENCE - (remaining / total) * RING_CIRCUMFERENCE;
  });
}
