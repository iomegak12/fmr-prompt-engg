import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from './auth.service';

/**
 * Guards `/dashboard` (LLD 30.2).
 *
 * The guard is a routing convenience, not a security boundary — every endpoint
 * enforces the session server-side. Its job is to avoid painting an empty
 * dashboard before the inevitable 401 arrives.
 */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.isAuthenticated()) return true;

  // On a hard refresh the cookie may still be good while memory is empty, so
  // ask the server before redirecting.
  if (await auth.restore()) return true;

  return router.createUrlTree(['/login']);
};

/** Keeps a signed-in customer off the login page (LLD 30.2). */
export const loginGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.isAuthenticated() || (await auth.restore())) {
    return router.createUrlTree(['/dashboard']);
  }
  return true;
};
