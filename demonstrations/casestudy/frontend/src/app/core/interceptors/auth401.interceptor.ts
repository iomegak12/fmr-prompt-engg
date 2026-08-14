import { inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { ERROR_CODES } from '../api/models';
import { AuthService } from '../auth/auth.service';
import { IdleTimerService } from '../auth/idle-timer.service';
import { asProblem } from '../state/portfolio.store';

/**
 * Turns any 401 into a clean return to the login page (LLD 30.4).
 *
 * The message is derived from `errorCode`, not from the status: `-03` means the
 * session idled out and deserves an explanation, while `-02` means there never
 * was one and an "expired" message would be a lie to someone who simply typed
 * the URL.
 *
 * THE `/auth/*` ENDPOINTS ARE EXEMPT. A 401 from `POST /auth/login` is a wrong
 * password, which the login form is already rendering, and a 401 from
 * `GET /auth/session` is the expected answer when the guard asks "is anyone
 * signed in?" on a cold load. Redirecting on either would either wipe the error
 * the customer needs to read or send the login page to itself.
 *
 * NO RETRY, here or anywhere (LLD 30.4). A 401 must not be retried, a 503 cold
 * start will not resolve on retry, and retrying a 500 would double any side
 * effect. Retrying only obscures the failure.
 */
export const auth401Interceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const idle = inject(IdleTimerService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((err: unknown) => {
      const isAuthEndpoint = req.url.includes('/auth/');

      if (err instanceof HttpErrorResponse && err.status === 401 && !isAuthEndpoint) {
        const problem = asProblem(err);
        idle.stop();
        auth.forget(
          problem?.errorCode === ERROR_CODES.SESSION_EXPIRED ? 'session-expired' : 'none',
        );
        void router.navigate(['/login']);
      }

      return throwError(() => err);
    }),
  );
};
