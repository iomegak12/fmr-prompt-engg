import { HttpInterceptorFn } from '@angular/common/http';

/**
 * Sends the session cookie with every API call (LLD 30.4).
 *
 * The cookie is `HttpOnly`, `SameSite=Strict` and set by the server, so there
 * is no token for the SPA to attach — `withCredentials` is the whole of the
 * authentication story on this side of the wire. Set globally rather than per
 * call so a new endpoint cannot be added without it.
 */
export const credentialsInterceptor: HttpInterceptorFn = (req, next) =>
  next(req.clone({ withCredentials: true }));
