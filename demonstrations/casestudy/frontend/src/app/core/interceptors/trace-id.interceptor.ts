import { Injectable, inject, signal } from '@angular/core';
import { HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';

import { asProblem } from '../state/portfolio.store';

/**
 * Holds the most recent server trace id so any error surface can quote it.
 *
 * R1 has no APM (HLD 12): structured logs are the only diagnostic surface, and
 * the trace id is the only way to find the right line. Showing it to the
 * customer turns "it didn't work" into a support call that can be answered.
 */
@Injectable({ providedIn: 'root' })
export class DiagnosticsService {
  readonly lastTraceId = signal<string | null>(null);
}

/**
 * Captures `traceId` from any RFC 9457 error body (LLD 30.4).
 *
 * Read-only: it does not swallow, retry or transform the error, only records
 * the identifier and re-throws.
 */
export const traceIdInterceptor: HttpInterceptorFn = (req, next) => {
  const diagnostics = inject(DiagnosticsService);

  return next(req).pipe(
    catchError((err: unknown) => {
      const problem = asProblem(err);
      if (problem?.traceId) {
        diagnostics.lastTraceId.set(problem.traceId);
      }
      return throwError(() => err);
    }),
  );
};
