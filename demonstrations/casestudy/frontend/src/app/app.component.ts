import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';

import { AppConfigService } from './core/config/app-config.service';
import { AuthService } from './core/auth/auth.service';
import { IdleTimerService } from './core/auth/idle-timer.service';
import { PortfolioStore } from './core/state/portfolio.store';
import { IdleWarningModalComponent } from './shared/components/idle-warning-modal.component';
import { SidebarRailComponent } from './shared/layout/sidebar-rail.component';
import { TopBarComponent } from './shared/layout/top-bar.component';

/**
 * `AppShell` (LLD 31.1).
 *
 * Owns the chrome that outlives any route — the rail, the top bar and the idle
 * warning — plus the idle timer's lifecycle. The warning modal lives ABOVE the
 * router outlet on purpose: a session can expire while any route is showing,
 * and hanging it off the dashboard would mean it disappeared the moment the
 * router moved.
 */
@Component({
  selector: 'app-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, SidebarRailComponent, TopBarComponent, IdleWarningModalComponent],
  template: `
    @if (chromeVisible()) {
      <pg-sidebar-rail (signOut)="signOut()" />
    }

    <div class="pg-shell" [class.pg-shell--railed]="chromeVisible()">
      @if (chromeVisible()) {
        <pg-top-bar
          [serviceName]="config.serviceName"
          [environmentLabel]="config.environmentLabel"
          [customerName]="auth.session()?.customerName ?? null"
          [asOfDate]="store.asOfDate()"
          [stale]="store.isStale()"
          [showSearch]="store.hasData()"
          [searchTerm]="store.searchTerm()"
          (searchTermChange)="store.searchTerm.set($event)"
          (signOut)="signOut()"
        />
      }

      <router-outlet />
    </div>

    @if (idle.warning()) {
      <pg-idle-warning-modal
        [secondsLeft]="idle.secondsLeft()"
        [totalSeconds]="config.idleWarningSeconds"
        (stay)="staySignedIn()"
        (signOut)="signOut()"
      />
    }
  `,
  styles: [
    `
      :host {
        display: block;
        min-height: 100%;
      }
      .pg-shell {
        display: flex;
        flex-direction: column;
        min-height: 100vh;
      }
      .pg-shell--railed {
        /* The rail is fixed and 80px wide, plus its 4px crimson edge. */
        margin-left: calc(var(--pg-rail-collapsed) + 4px);
      }
      @media (max-width: 767px) {
        .pg-shell--railed {
          margin-left: 0;
        }
      }
    `,
  ],
})
export class AppComponent {
  readonly config = inject(AppConfigService);
  readonly auth = inject(AuthService);
  readonly store = inject(PortfolioStore);
  readonly idle = inject(IdleTimerService);

  private readonly router = inject(Router);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  /** The login page is deliberately chrome-free: no rail, no top bar. */
  readonly chromeVisible = computed(
    () => this.auth.isAuthenticated() && !this.url().startsWith('/login'),
  );

  constructor() {
    // The idle timer runs only while signed in. Starting it at bootstrap would
    // have it counting down against the login form, and leaving it running
    // after logout would fire a warning at an empty page.
    //
    // `allowSignalWrites` because start/stop set the timer's own `warning` and
    // `secondsLeft` signals. This is the sanctioned use — driving an external
    // system (window listeners and setTimeout) from signal state rather than
    // deriving one signal from another.
    effect(
      () => {
        if (this.auth.isAuthenticated()) {
          this.idle.start();
        } else {
          this.idle.stop();
        }
      },
      { allowSignalWrites: true },
    );
  }

  /**
   * "Stay signed in" — re-fetch the dashboard (LLD 32.4).
   *
   * NOT `GET /auth/session`: that endpoint deliberately does not extend the
   * server's sliding window, so answering the modal with it would reset the
   * client's timer while the server's kept running down, and the customer would
   * be signed out anyway moments after being told they were safe.
   */
  staySignedIn(): void {
    this.idle.reset();
    void this.store.load();
  }

  signOut(): void {
    this.idle.stop();
    void this.auth.logout();
  }
}
