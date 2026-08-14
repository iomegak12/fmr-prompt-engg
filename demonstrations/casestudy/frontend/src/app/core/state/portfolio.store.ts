import { Injectable, computed, inject, signal } from '@angular/core';

import { PortGateApiService } from '../api/portgate-api.service';
import {
  DashboardData,
  HoldingGroup,
  Meta,
  Problem,
} from '../api/models';

/**
 * Application state (LLD 30.3). Signals in one injectable service; no NgRx.
 *
 * The entire application state is ONE API response on ONE read-only screen —
 * no mutations, no optimistic updates, no cross-feature coordination. Redux
 * ceremony would buy time-travel debugging for a screen that cannot change.
 *
 * `freshness` and `isStale` are COMPUTED from the response rather than stored
 * alongside it. That is what makes it structurally impossible to render the
 * grid while forgetting the banner (BRD FR-35): there is no code path that
 * updates the holdings without also updating the freshness they were read at.
 */
@Injectable({ providedIn: 'root' })
export class PortfolioStore {
  private readonly api = inject(PortGateApiService);

  // --- source signals ------------------------------------------------------
  readonly meta = signal<Meta | null>(null);
  readonly dashboard = signal<DashboardData | null>(null);
  readonly searchTerm = signal<string>('');
  readonly selectedIsin = signal<string | null>(null);
  readonly loading = signal<boolean>(false);
  readonly error = signal<Problem | null>(null);

  // --- computed ------------------------------------------------------------
  readonly freshness = computed(() => this.meta()?.freshness ?? null);
  readonly asOfDate = computed(() => this.meta()?.asOfDate ?? null);
  readonly isStale = computed(() => this.freshness() === 'STALE');

  readonly summary = computed(() => this.dashboard()?.summary ?? null);
  readonly movers = computed(() => this.dashboard()?.movers ?? null);
  readonly trend = computed(() => this.dashboard()?.trend ?? null);
  readonly assetAllocation = computed(() => this.dashboard()?.assetAllocation ?? null);
  readonly sectorAllocation = computed(() => this.dashboard()?.sectorAllocation ?? null);

  /** Client-side search (LLD 30.5). */
  readonly filteredGroups = computed(() =>
    filterGroups(this.dashboard()?.holdings.groups ?? [], this.searchTerm()),
  );

  readonly hasSearchResults = computed(() =>
    this.filteredGroups().some((g) => g.holdings.length > 0),
  );

  /** True only once, at cold start, before any dashboard has ever arrived. */
  readonly hasData = computed(() => this.dashboard() !== null);

  /**
   * Load the dashboard. Called on page init and again by "Stay signed in".
   *
   * Returns a promise so callers can sequence on it; errors are surfaced
   * through the `error` signal rather than thrown, because every consumer wants
   * to render the problem, not catch it.
   */
  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    try {
      const response = await new Promise<{ meta: Meta; data: DashboardData }>(
        (resolve, reject) => {
          this.api.dashboard().subscribe({ next: resolve, error: reject });
        },
      );
      this.meta.set(response.meta);
      this.dashboard.set(response.data);
    } catch (err: unknown) {
      // A 401 is NOT recorded here. The auth401 interceptor has already cleared
      // the store and navigated to /login; writing an error afterwards would
      // paint a failure message onto the login screen the customer is being
      // sent to for a different reason.
      const problem = asProblem(err);
      if (problem?.status !== 401) {
        this.error.set(problem);
      }
    } finally {
      this.loading.set(false);
    }
  }

  /** Wipe everything. Called on logout and on any 401. */
  clear(): void {
    this.meta.set(null);
    this.dashboard.set(null);
    this.searchTerm.set('');
    this.selectedIsin.set(null);
    this.error.set(null);
    this.loading.set(false);
  }
}

/**
 * Case-insensitive substring match across the three fields BRD FR-19 names.
 *
 * Empty groups are RETAINED rather than dropped, so the group headers stay put
 * and the customer can see that Equity has no matches instead of wondering
 * where the section went.
 */
export function filterGroups(groups: HoldingGroup[], term: string): HoldingGroup[] {
  const needle = term.trim().toLowerCase();
  if (needle === '') return groups;

  return groups.map((g) => ({
    ...g,
    holdings: g.holdings.filter(
      (h) =>
        h.securityName.toLowerCase().includes(needle) ||
        h.tradingSymbol.toLowerCase().includes(needle) ||
        h.isin.toLowerCase().includes(needle),
    ),
  }));
}

/**
 * Pull an RFC 9457 body out of an `HttpErrorResponse`.
 *
 * Guarded on `errorCode` because a proxy error page or a network failure also
 * arrives here, and those have no problem body at all.
 */
export function asProblem(err: unknown): Problem | null {
  const body = (err as { error?: unknown } | null)?.error;
  if (body && typeof body === 'object' && 'errorCode' in body) {
    return body as Problem;
  }
  return null;
}
