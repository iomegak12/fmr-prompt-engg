import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { PortfolioStore, asProblem, filterGroups } from './portfolio.store';
import { AppConfigService } from '../config/app-config.service';
import { HoldingGroup } from '../api/models';

/**
 * `PortfolioStore` (LLD 30.3, 30.5).
 *
 * Two properties matter here and neither is obvious from reading the class:
 * that the stale banner cannot be forgotten, because freshness is COMPUTED from
 * the same response the holdings came in; and that search retains empty groups,
 * so a group with no matches is visibly empty rather than missing.
 */

const groups: HoldingGroup[] = [
  {
    assetClass: 'EQUITY',
    holdingCount: 2,
    groupCurrentValue: '500000.00',
    holdings: [
      {
        isin: 'INE002A01018',
        securityName: 'Reliance Industries Ltd',
        tradingSymbol: 'RELIANCE',
        quantity: '70.0000',
        currentValue: '213354.48',
        unrealisedPnlAmount: '7491.01',
        priceAvailable: true,
      },
      {
        isin: 'INE009A01021',
        securityName: 'Infosys Ltd',
        tradingSymbol: 'INFY',
        quantity: '63.0000',
        currentValue: '98619.36',
        unrealisedPnlAmount: '21157.68',
        priceAvailable: true,
      },
    ],
  },
  {
    assetClass: 'ETF',
    holdingCount: 1,
    groupCurrentValue: '74225.63',
    holdings: [
      {
        isin: 'INF204KB14I2',
        securityName: 'Nippon India ETF Nifty 50 BeES',
        tradingSymbol: 'NIFTYBEES',
        quantity: '1000.0000',
        currentValue: '74225.63',
        unrealisedPnlAmount: '-13194.83',
        priceAvailable: true,
      },
    ],
  },
];

describe('filterGroups', () => {
  it('returns every group untouched for a blank term', () => {
    expect(filterGroups(groups, '')).toBe(groups);
    expect(filterGroups(groups, '   ')).toBe(groups);
  });

  it('matches on security name, trading symbol and ISIN (FR-19)', () => {
    for (const term of ['reliance', 'RELIANCE', 'INE002A01018']) {
      const equity = filterGroups(groups, term)[0];
      expect(equity.holdings.length).toBe(1);
      expect(equity.holdings[0].isin).toBe('INE002A01018');
    }
  });

  it('matches case-insensitively on a substring, not just a prefix', () => {
    expect(filterGroups(groups, 'fosys')[0].holdings.length).toBe(1);
    expect(filterGroups(groups, 'NiPpOn')[1].holdings.length).toBe(1);
  });

  it('KEEPS a group whose holdings all filtered out', () => {
    // Dropping it would leave the customer wondering whether their ETFs had
    // disappeared or simply not matched (LLD 30.5).
    const result = filterGroups(groups, 'reliance');

    expect(result.length).toBe(2);
    expect(result[1].assetClass).toBe('ETF');
    expect(result[1].holdings.length).toBe(0);
    // The group's own totals are untouched — they describe the portfolio, not
    // the search.
    expect(result[1].holdingCount).toBe(1);
    expect(result[1].groupCurrentValue).toBe('74225.63');
  });

  it('returns all groups empty when nothing matches', () => {
    const result = filterGroups(groups, 'zzzznomatch');

    expect(result.length).toBe(2);
    expect(result.every((g) => g.holdings.length === 0)).toBeTrue();
  });

  it('does not mutate the input', () => {
    const before = JSON.stringify(groups);
    filterGroups(groups, 'reliance');
    expect(JSON.stringify(groups)).toBe(before);
  });
});

describe('asProblem', () => {
  it('extracts an RFC 9457 body', () => {
    const problem = asProblem({ error: { errorCode: 'PG-AUTH-401-03', status: 401 } });
    expect(problem?.errorCode).toBe('PG-AUTH-401-03');
  });

  it('returns null for anything without an errorCode', () => {
    // A proxy error page or a dropped connection also arrives here.
    expect(asProblem({ error: '<html>502 Bad Gateway</html>' })).toBeNull();
    expect(asProblem(new Error('network'))).toBeNull();
    expect(asProblem(null)).toBeNull();
  });
});

describe('PortfolioStore', () => {
  let store: PortfolioStore;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AppConfigService,
          useValue: {
            apiBaseUrl: '/api/v1',
            environmentLabel: 'test',
            serviceName: 'PortGate R1',
            idleWarningSeconds: 30,
          },
        },
      ],
    });

    store = TestBed.inject(PortfolioStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /**
   * @param freshness the value the SERVER reported
   */
  function loadWith(freshness: 'CURRENT' | 'STALE') {
    const promise = store.load();
    http.expectOne('/api/v1/dashboard').flush({
      meta: { asOfDate: '2026-08-14', freshness, generatedAt: '2026-08-14T09:00:00+05:30' },
      data: {
        session: { customerName: 'Rohan Mehta', dematAccountNumber: '1', idleTimeoutSeconds: 300 },
        summary: {
          totalCurrentValue: '574225.63',
          totalInvestedCost: '500000.00',
          totalUnrealisedPnlAmount: '74225.63',
          holdingCount: 3,
          excludedHoldingCount: 0,
        },
        holdings: { groups },
        assetAllocation: { slices: [], totalValued: '574225.63' },
        sectorAllocation: { slices: [], totalValued: '574225.63' },
        movers: { topGainers: [], topLosers: [], excludedFromRankingCount: 0 },
        trend: { points: [], sufficientForTrend: false, windowFrom: 'x', windowTo: 'y' },
      },
    });
    return promise;
  }

  it('derives staleness from the response, never from the clock', async () => {
    // This is what makes it structurally impossible to render the grid while
    // forgetting the banner (BRD FR-35): there is no setter for `isStale`.
    await loadWith('STALE');

    expect(store.isStale()).toBeTrue();
    expect(store.freshness()).toBe('STALE');
    expect(store.asOfDate()).toBe('2026-08-14');
    // ...and the data is still there. STALE does not mean empty.
    expect(store.filteredGroups().length).toBe(2);
  });

  it('reports CURRENT as not stale', async () => {
    await loadWith('CURRENT');
    expect(store.isStale()).toBeFalse();
  });

  it('re-filters synchronously when the search term changes', async () => {
    // A `computed` over data already in memory: no debounce, no loading state,
    // no request (FR-20).
    await loadWith('CURRENT');

    store.searchTerm.set('infy');
    expect(store.filteredGroups()[0].holdings.length).toBe(1);
    expect(store.hasSearchResults()).toBeTrue();

    store.searchTerm.set('zzzznomatch');
    expect(store.hasSearchResults()).toBeFalse();
    // Group headers survive so the grid can say "no matches here".
    expect(store.filteredGroups().length).toBe(2);

    http.expectNone('/api/v1/dashboard');
  });

  it('records a server problem but stays silent on a 401', async () => {
    // The interceptor has already cleared state and navigated to /login;
    // writing an error here would paint a failure onto the login screen.
    const promise = store.load();
    http.expectOne('/api/v1/dashboard').flush(
      { errorCode: 'PG-AUTH-401-03', status: 401, title: 'Session expired', type: 'x', traceId: 'y' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await promise;

    expect(store.error()).toBeNull();
    expect(store.loading()).toBeFalse();
  });

  it('surfaces a 503 cold start', async () => {
    const promise = store.load();
    http.expectOne('/api/v1/dashboard').flush(
      { errorCode: 'PG-SRV-503-01', status: 503, title: 'No data loaded', type: 'x', traceId: 'y' },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await promise;

    expect(store.error()?.errorCode).toBe('PG-SRV-503-01');
  });

  it('clear() wipes every trace of the session', async () => {
    await loadWith('CURRENT');
    store.searchTerm.set('infy');
    store.selectedIsin.set('INE009A01021');

    store.clear();

    expect(store.dashboard()).toBeNull();
    expect(store.meta()).toBeNull();
    expect(store.searchTerm()).toBe('');
    expect(store.selectedIsin()).toBeNull();
    expect(store.isStale()).toBeFalse();
    expect(store.hasData()).toBeFalse();
  });
});
