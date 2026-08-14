import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { AppConfigService } from '../../core/config/app-config.service';
import { AuthService } from '../../core/auth/auth.service';

/**
 * `LoginPage` and `LoginMessage` (LLD 31.1).
 *
 * The message distinguishes THREE arrivals, because they are three different
 * situations for the person reading them:
 *   session-expired      - they were signed in and idled out; say so
 *   invalid-credentials  - they mistyped; say only that, never which field
 *   none                 - they simply arrived; say nothing
 *
 * The failure message is deliberately vague about WHICH credential was wrong.
 * The server already equalises response timing so login cannot be used as a
 * username oracle (LLD 13.1); saying "no such user" here would hand back the
 * exact information that defence exists to withhold.
 */
@Component({
  selector: 'pg-login-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <main class="pg-login">
      <div class="pg-login__card">
        <div class="pg-login__brand">
          <div class="pg-login__mark" aria-hidden="true">
            <span class="pi pi-building-columns"></span>
          </div>
          <h1 class="pg-login__title">{{ config.serviceName }}</h1>
          <p class="pg-login__sub">Portfolio holdings access</p>
        </div>

        @switch (auth.loginReason()) {
          @case ('session-expired') {
            <div class="pg-alert pg-alert--info" role="status">
              <span aria-hidden="true" class="pi pi-info-circle"></span>
              <!-- The window is quoted from what the SERVER declared, never
                   hardcoded, so changing SESSION_IDLE_MINUTES cannot leave this
                   sentence stating a duration that is no longer true. -->
              <p>
                @if (auth.lastIdleMinutes(); as minutes) {
                  Your session ended after {{ minutes }}
                  {{ minutes === 1 ? 'minute' : 'minutes' }} of inactivity. Please sign in again.
                } @else {
                  Your session ended after a period of inactivity. Please sign in again.
                }
              </p>
            </div>
          }
          @case ('invalid-credentials') {
            <div class="pg-alert pg-alert--error" role="alert">
              <span aria-hidden="true" class="pi pi-exclamation-circle"></span>
              <p>That username and password combination was not recognised.</p>
            </div>
          }
        }

        @if (serverFault()) {
          <div class="pg-alert pg-alert--error" role="alert">
            <span aria-hidden="true" class="pi pi-exclamation-triangle"></span>
            <p>
              {{ serverFault() }}
              @if (auth.loginProblem()?.traceId; as traceId) {
                <span class="pg-alert__trace">Reference: {{ traceId }}</span>
              }
            </p>
          </div>
        }

        <form class="pg-form" (ngSubmit)="submit()">
          <div class="pg-field">
            <label class="pg-label" for="username">Username</label>
            <div class="pg-field__control">
              <span aria-hidden="true" class="pi pi-user"></span>
              <input
                id="username"
                name="username"
                type="text"
                autocomplete="username"
                autocapitalize="none"
                spellcheck="false"
                required
                [(ngModel)]="username"
                [disabled]="auth.loginPending()"
              />
            </div>
          </div>

          <div class="pg-field">
            <label class="pg-label" for="password">Password</label>
            <div class="pg-field__control">
              <span aria-hidden="true" class="pi pi-lock"></span>
              <input
                id="password"
                name="password"
                [type]="revealed() ? 'text' : 'password'"
                autocomplete="current-password"
                required
                [(ngModel)]="password"
                [disabled]="auth.loginPending()"
              />
              <button
                type="button"
                class="pg-field__reveal"
                [attr.aria-label]="revealed() ? 'Hide password' : 'Show password'"
                (click)="revealed.set(!revealed())"
              >
                <span
                  aria-hidden="true"
                  class="pi"
                  [class.pi-eye]="!revealed()"
                  [class.pi-eye-slash]="revealed()"
                ></span>
              </button>
            </div>
          </div>

          <button
            type="submit"
            class="pg-btn pg-btn-primary pg-login__submit"
            [disabled]="auth.loginPending() || !username.trim() || !password"
          >
            @if (auth.loginPending()) {
              <span aria-hidden="true" class="pi pi-spin pi-spinner"></span>
              <span>Signing in…</span>
            } @else {
              <span>Sign in</span>
              <span aria-hidden="true" class="pi pi-arrow-right"></span>
            }
          </button>
        </form>

        <p class="pg-login__foot">
          <span aria-hidden="true" class="pi pi-shield"></span>
          Read-only access. PortGate never places or settles trades.
        </p>
      </div>
    </main>
  `,
  styles: [
    `
      .pg-login {
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        background: var(--pg-canvas);
      }
      .pg-login__card {
        width: 100%;
        max-width: 440px;
        padding: 40px;
        background: var(--pg-surface);
        border: 1px solid var(--pg-hairline);
        border-radius: var(--pg-radius-lg);
        box-shadow: var(--pg-shadow);
        display: flex;
        flex-direction: column;
        gap: 24px;
      }
      .pg-login__brand {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 4px;
      }
      .pg-login__mark {
        width: 48px;
        height: 48px;
        border-radius: var(--pg-radius);
        background: var(--pg-primary-container);
        color: var(--pg-on-primary);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 24px;
        margin-bottom: 8px;
      }
      .pg-login__title {
        margin: 0;
        font-size: var(--pg-headline-size);
        line-height: var(--pg-headline-line);
        font-weight: 800;
        color: var(--pg-primary);
      }
      .pg-login__sub {
        margin: 0;
        font-size: var(--pg-body-sm-size);
        color: var(--pg-on-surface-variant);
      }
      .pg-alert {
        display: flex;
        gap: 12px;
        align-items: flex-start;
        padding: 14px 16px;
        border-radius: var(--pg-radius);
        font-size: var(--pg-body-sm-size);
        line-height: var(--pg-body-sm-line);
      }
      .pg-alert p {
        margin: 0;
      }
      .pg-alert--info {
        background: var(--pg-warn-surface);
        border: 1px solid var(--pg-warn-border);
        color: var(--pg-warn-on-surface);
      }
      .pg-alert--error {
        background: var(--pg-error-container);
        border: 1px solid var(--pg-on-error-container);
        color: var(--pg-on-error-container);
      }
      .pg-alert__trace {
        display: block;
        margin-top: 4px;
        font-variant-numeric: tabular-nums;
        font-size: var(--pg-label-size);
        opacity: 0.85;
      }
      .pg-form {
        display: flex;
        flex-direction: column;
        gap: 20px;
      }
      .pg-field {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .pg-field__control {
        position: relative;
        display: flex;
        align-items: center;
      }
      .pg-field__control > .pi:first-child {
        position: absolute;
        left: 14px;
        color: var(--pg-outline);
        pointer-events: none;
      }
      .pg-field input {
        width: 100%;
        height: 52px;
        padding: 0 44px;
        font-family: var(--pg-font);
        font-size: var(--pg-body-lg-size);
        color: var(--pg-on-surface);
        background: var(--pg-surface);
        border: 1px solid var(--pg-outline-variant);
        border-radius: var(--pg-radius);
      }
      .pg-field input:focus {
        outline: none;
        border-color: var(--pg-primary);
        box-shadow: 0 0 0 2px rgba(0, 72, 81, 0.2);
      }
      .pg-field__reveal {
        position: absolute;
        right: 8px;
        width: 36px;
        height: 36px;
        border: 0;
        background: transparent;
        color: var(--pg-on-surface-variant);
        border-radius: var(--pg-radius-sm);
        cursor: pointer;
      }
      .pg-login__submit {
        height: 52px;
        font-size: var(--pg-body-lg-size);
      }
      .pg-login__foot {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        margin: 0;
        font-size: var(--pg-label-size);
        letter-spacing: var(--pg-label-track);
        color: var(--pg-on-surface-variant);
      }
      @media (max-width: 480px) {
        .pg-login__card {
          padding: 28px 20px;
        }
      }
    `,
  ],
})
export class LoginPageComponent {
  readonly auth = inject(AuthService);
  readonly config = inject(AppConfigService);
  private readonly router = inject(Router);

  username = '';
  password = '';
  readonly revealed = signal(false);

  /**
   * Anything that is not a credential failure — a 503 cold start, a 500, or a
   * dead backend. Kept separate from `loginReason` so the customer is not told
   * their password is wrong when the database is down.
   */
  serverFault(): string | null {
    const problem = this.auth.loginProblem();
    if (!problem || problem.status === 401) return null;

    if (problem.status === 503) {
      return 'Portfolio data has not been loaded yet. Please try again shortly.';
    }
    return problem.detail ?? problem.title ?? 'Sign-in is unavailable right now.';
  }

  async submit(): Promise<void> {
    if (this.auth.loginPending()) return;

    const ok = await this.auth.login(this.username.trim(), this.password);
    // The password is cleared on both paths. On success it has served its
    // purpose; on failure, leaving it in a bound field keeps the plaintext in
    // memory and on screen for as long as the customer stares at the error.
    this.password = '';

    if (ok) {
      await this.router.navigate(['/dashboard']);
    }
  }
}
