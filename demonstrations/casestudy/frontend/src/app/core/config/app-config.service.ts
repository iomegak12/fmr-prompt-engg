import { Injectable, inject } from '@angular/core';
import { HttpBackend, HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

/**
 * Runtime configuration (decision D-04).
 *
 * Angular's `environment.ts` files bake configuration into the BUNDLE at build
 * time, which would mean one image per environment and a rebuild to change an
 * API path. Instead the container entrypoint writes `assets/config.json` from
 * its environment variables before NGINX starts, and this service reads it
 * during `APP_INITIALIZER`. One image, any environment.
 */
export interface AppConfig {
  /** Base path of the API as seen from the BROWSER. NGINX proxies it. */
  apiBaseUrl: string;
  /** Shown in the top bar so a tester can tell UAT from Dev at a glance. */
  environmentLabel: string;
  serviceName: string;
  /** Seconds of remaining session at which the warning modal appears. */
  idleWarningSeconds: number;
}

const FALLBACK: AppConfig = {
  apiBaseUrl: '/api/v1',
  environmentLabel: 'development',
  serviceName: 'PortGate R1',
  idleWarningSeconds: 30,
};

@Injectable({ providedIn: 'root' })
export class AppConfigService {
  // A bare HttpBackend, NOT HttpClient: this request runs before the app
  // exists, and routing it through the interceptor chain would let the 401
  // interceptor try to navigate before the router is ready.
  private readonly http = new HttpClient(inject(HttpBackend));

  private config: AppConfig = FALLBACK;

  async load(): Promise<void> {
    try {
      const loaded = await firstValueFrom(
        this.http.get<Partial<AppConfig>>('assets/config.json', {
          // The file is rewritten on every container start; a cached copy would
          // silently pin the previous environment's settings.
          headers: { 'Cache-Control': 'no-cache' },
        }),
      );
      this.config = { ...FALLBACK, ...loaded };
    } catch {
      // Falling back rather than failing is deliberate: a missing config file
      // must not present a blank page. The defaults are the Compose values, so
      // the stack still works and the mismatch surfaces as an API error with a
      // traceId rather than as nothing at all.
      this.config = FALLBACK;
      console.warn('[PortGate] assets/config.json unavailable — using defaults');
    }
  }

  get apiBaseUrl(): string {
    return this.config.apiBaseUrl;
  }

  get environmentLabel(): string {
    return this.config.environmentLabel;
  }

  get serviceName(): string {
    return this.config.serviceName;
  }

  get idleWarningSeconds(): number {
    return this.config.idleWarningSeconds;
  }
}
