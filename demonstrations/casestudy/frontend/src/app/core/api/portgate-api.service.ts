import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { AppConfigService } from '../config/app-config.service';
import {
  DashboardResponse,
  HoldingDetailResponse,
  SessionResponse,
} from './models';

/**
 * The single place that knows API URLs (LLD 30.4).
 *
 * The SPA calls FOUR endpoints. The other eight in the contract exist for a
 * Phase 2 mobile client (LLD 30.6) and are deliberately not wrapped here — a
 * wrapper for an uncalled endpoint is untested code that reads as supported.
 */
@Injectable({ providedIn: 'root' })
export class PortGateApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(AppConfigService);

  private url(path: string): string {
    return `${this.config.apiBaseUrl}${path}`;
  }

  login(username: string, password: string): Observable<SessionResponse> {
    return this.http.post<SessionResponse>(this.url('/auth/login'), {
      username,
      password,
    });
  }

  logout(): Observable<void> {
    return this.http.post<void>(this.url('/auth/logout'), {});
  }

  /**
   * Probe the session WITHOUT extending it (LLD 13.2). Used by the auth guard
   * on a hard refresh, where the cookie may still be valid but the in-memory
   * store is empty.
   */
  session(): Observable<SessionResponse> {
    return this.http.get<SessionResponse>(this.url('/auth/session'));
  }

  /**
   * The one call that paints the screen. Also the call "Stay signed in" issues:
   * it extends the server's sliding window AND refreshes the data, which
   * `GET /auth/session` deliberately would not do (LLD 32.4).
   */
  dashboard(): Observable<DashboardResponse> {
    return this.http.get<DashboardResponse>(this.url('/dashboard'));
  }

  holdingDetail(isin: string): Observable<HoldingDetailResponse> {
    return this.http.get<HoldingDetailResponse>(
      this.url(`/holdings/${encodeURIComponent(isin)}`),
    );
  }

  /** Absolute URL for the CSV export, handed to a plain anchor download. */
  exportUrl(): string {
    return this.url('/exports/holdings.csv');
  }
}
