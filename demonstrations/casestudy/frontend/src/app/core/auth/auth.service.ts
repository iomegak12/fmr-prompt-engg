import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { PortGateApiService } from '../api/portgate-api.service';
import { ERROR_CODES, Problem, SessionInfo } from '../api/models';
import { PortfolioStore, asProblem } from '../state/portfolio.store';

/** Why the login page is being shown. Drives `LoginMessage` (LLD 31.1). */
export type LoginReason = 'none' | 'session-expired' | 'invalid-credentials';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(PortGateApiService);
  private readonly store = inject(PortfolioStore);
  private readonly router = inject(Router);

  readonly session = signal<SessionInfo | null>(null);
  readonly loginReason = signal<LoginReason>('none');
  readonly loginPending = signal<boolean>(false);
  readonly loginProblem = signal<Problem | null>(null);

  readonly isAuthenticated = computed(() => this.session() !== null);

  /**
   * The last idle window the SERVER declared, in seconds.
   *
   * Deliberately NOT cleared by `forget()`. The session-expired message on the
   * login page wants to say how long the window was, and by the time that page
   * renders the session is gone — so the figure has to outlive it. Keeping it
   * is what stops the copy hardcoding "five minutes", which would quietly
   * become a lie the moment SESSION_IDLE_MINUTES is changed in UAT.
   */
  readonly lastIdleTimeoutSeconds = signal<number | null>(null);

  /** Idle window in seconds, as declared by the SERVER (never hardcoded). */
  readonly idleTimeoutSeconds = computed(() => this.session()?.idleTimeoutSeconds ?? 300);

  /** Whole minutes of the last known window, or null if it was never learnt. */
  readonly lastIdleMinutes = computed(() => {
    const seconds = this.lastIdleTimeoutSeconds();
    return seconds === null ? null : Math.round(seconds / 60);
  });

  async login(username: string, password: string): Promise<boolean> {
    this.loginPending.set(true);
    this.loginProblem.set(null);

    try {
      const response = await firstValueFrom(this.api.login(username, password));
      this.session.set(response.data);
      this.lastIdleTimeoutSeconds.set(response.data.idleTimeoutSeconds);
      this.loginReason.set('none');
      // A successful login is the only event that can invalidate a cached
      // negative probe, so it is the only place the memo is cleared.
      this.probe = null;
      return true;
    } catch (err: unknown) {
      const problem = asProblem(err);
      this.session.set(null);
      this.loginProblem.set(problem);
      this.loginReason.set(
        problem?.errorCode === ERROR_CODES.INVALID_CREDENTIALS
          ? 'invalid-credentials'
          : 'none',
      );
      return false;
    } finally {
      this.loginPending.set(false);
    }
  }

  /**
   * Memoised session probe.
   *
   * A cold load of `/dashboard` runs `authGuard` (probe, 401), redirects to
   * `/login`, and runs `loginGuard` — which would probe again for the same
   * answer. Holding the promise collapses that into ONE request.
   *
   * A negative result is kept for the lifetime of the page and cleared only by
   * a successful login, which is sound because `login()` is the only way this
   * tab can acquire a session: there is no path where a cached "no session"
   * could hide a session that has since appeared.
   */
  private probe: Promise<boolean> | null = null;

  /**
   * Restore a session on a hard refresh.
   *
   * The cookie is `HttpOnly`, so the SPA cannot read it and cannot know whether
   * a session exists without asking. `GET /auth/session` is the right question:
   * it answers without extending the idle window, so a refresh does not silently
   * buy the customer another five minutes.
   */
  restore(): Promise<boolean> {
    this.probe ??= firstValueFrom(this.api.session())
      .then((response) => {
        this.session.set(response.data);
        this.lastIdleTimeoutSeconds.set(response.data.idleTimeoutSeconds);
        return true;
      })
      .catch(() => {
        this.session.set(null);
        return false;
      });

    return this.probe;
  }

  /** Explicit sign-out. Best-effort on the wire; unconditional locally. */
  async logout(reason: LoginReason = 'none'): Promise<void> {
    try {
      await firstValueFrom(this.api.logout());
    } catch {
      // The server may already have expired the session, which is exactly the
      // case where the customer most needs the local state gone. Swallowing is
      // correct: there is nothing useful to do with the failure.
    }
    this.forget(reason);
    await this.router.navigate(['/login']);
  }

  /**
   * Drop local state without calling the server.
   *
   * Used by the 401 interceptor, where a logout call would be answered with
   * another 401 and could loop.
   */
  forget(reason: LoginReason = 'none'): void {
    // MUST clear the probe memo. After a hard refresh the memo holds a resolved
    // `true` with the old session payload; leaving it would let `loginGuard`
    // re-adopt that payload on the way to the login page and bounce a
    // just-signed-out customer straight back into the dashboard.
    this.probe = null;
    this.session.set(null);
    this.loginReason.set(reason);
    this.loginProblem.set(null);
    this.store.clear();
  }
}
