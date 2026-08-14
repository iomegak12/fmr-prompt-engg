import {
  APP_INITIALIZER,
  ApplicationConfig,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';

import { routes } from './app.routes';
import { AppConfigService } from './core/config/app-config.service';
import { auth401Interceptor } from './core/interceptors/auth401.interceptor';
import { credentialsInterceptor } from './core/interceptors/credentials.interceptor';
import { traceIdInterceptor } from './core/interceptors/trace-id.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),

    provideRouter(
      routes,
      // The dashboard is one long scroll; returning to it should return to the
      // top rather than to wherever the previous route happened to be.
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
    ),

    // PrimeNG's dialog and overlay animations need this provider; without it
    // p-dialog throws at runtime rather than degrading to no animation.
    provideAnimations(),

    provideHttpClient(
      // ORDER IS SIGNIFICANT. `credentials` must run first so the cookie is
      // attached before anything inspects the response; `traceId` records the
      // diagnostic id before `auth401` acts on the failure and navigates away.
      withInterceptors([credentialsInterceptor, traceIdInterceptor, auth401Interceptor]),
    ),

    // Runtime configuration is fetched BEFORE the first component renders
    // (decision D-04), so no component ever has to defend against an unset API
    // base URL.
    {
      provide: APP_INITIALIZER,
      multi: true,
      deps: [AppConfigService],
      useFactory: (config: AppConfigService) => () => config.load(),
    },
  ],
};
