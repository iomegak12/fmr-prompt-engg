import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';

import { AppConfigService } from '../config/app-config.service';
import { AuthService } from './auth.service';

/**
 * Client-side idle timer (BRD NFR-08, LLD 32.4).
 *
 * THE CLIENT TIMER IS A COURTESY, NOT A CONTROL (LLD 13.3). The server owns
 * session validity; this exists only so the customer sees a warning rather than
 * a sudden bounce to the login page mid-sentence. If the two ever disagree the
 * server wins, and the 401 interceptor handles the fallout.
 *
 * The warning fires at `idleTimeout - warningSeconds` — 4:30 into a 5-minute
 * window by default — and counts down from there.
 */
const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'touchstart', 'wheel'] as const;

@Injectable({ providedIn: 'root' })
export class IdleTimerService {
  private readonly zone = inject(NgZone);
  private readonly auth = inject(AuthService);
  private readonly config = inject(AppConfigService);
  private readonly destroyRef = inject(DestroyRef);

  /** Visible when the warning window is open. */
  readonly warning = signal<boolean>(false);
  /** Seconds left before the client gives up. */
  readonly secondsLeft = signal<number>(0);

  private warnTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  private readonly onActivity = (): void => {
    // Activity DURING the warning is deliberately ignored. The modal asks an
    // explicit question, and letting a stray scroll answer it would mean the
    // countdown could vanish without the customer noticing they were about to
    // be signed out — and, worse, without the server's window being extended,
    // since mouse movement issues no request.
    if (this.warning()) return;
    this.reset();
  };

  start(): void {
    if (this.running) return;
    this.running = true;

    // Bound outside Angular: these events fire hundreds of times a minute and
    // each one inside the zone would trigger a full change-detection pass for
    // no visible result.
    this.zone.runOutsideAngular(() => {
      for (const event of ACTIVITY_EVENTS) {
        window.addEventListener(event, this.onActivity, { passive: true });
      }
    });

    this.destroyRef.onDestroy(() => this.stop());
    this.reset();
  }

  stop(): void {
    this.running = false;
    for (const event of ACTIVITY_EVENTS) {
      window.removeEventListener(event, this.onActivity);
    }
    this.clearTimers();
    this.warning.set(false);
  }

  /** Restart the countdown. Called on activity and after "Stay signed in". */
  reset(): void {
    if (!this.running) return;
    this.clearTimers();
    this.zone.run(() => this.warning.set(false));

    const warnSeconds = this.config.idleWarningSeconds;
    const delayMs = Math.max(
      1000,
      (this.auth.idleTimeoutSeconds() - warnSeconds) * 1000,
    );

    this.warnTimer = setTimeout(() => this.beginWarning(warnSeconds), delayMs);
  }

  private beginWarning(warnSeconds: number): void {
    this.zone.run(() => {
      this.secondsLeft.set(warnSeconds);
      this.warning.set(true);
    });

    this.tickTimer = setInterval(() => {
      const next = this.secondsLeft() - 1;
      this.zone.run(() => this.secondsLeft.set(next));

      if (next <= 0) {
        this.clearTimers();
        // Sign out through the service so the server session is destroyed too.
        // Leaving it to expire on its own would keep a valid cookie alive for
        // up to the full idle window after the customer was told otherwise.
        this.zone.run(() => void this.auth.logout('session-expired'));
      }
    }, 1000);
  }

  private clearTimers(): void {
    if (this.warnTimer !== null) {
      clearTimeout(this.warnTimer);
      this.warnTimer = null;
    }
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }
}
