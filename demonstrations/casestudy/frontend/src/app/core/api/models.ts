/**
 * Wire types, transcribed from specifications/LLD/openapi.yaml.
 *
 * EVERY MONETARY FIELD IS `string`, NOT `number`. That is the single most
 * important property of this file. `JSON.parse` turns a JSON number into an
 * IEEE-754 double, and 2,45,680.50 has no exact double representation — the
 * value would be silently perturbed before it ever reached a template. The
 * server pre-rounds to two decimal places and sends a string; the client's only
 * job is to group the digits.
 *
 * Typing these as `string` is what makes the "client performs no arithmetic on
 * money" rule (LLD 31.3) enforceable by the compiler rather than by discipline:
 * `a - b` on two of these is a type error.
 */

/** Money in INR, pre-rounded server-side to 2dp, e.g. `'434362.50'`. */
export type Money = string;

/** Percentage, pre-rounded to 2dp. Already multiplied by 100 server-side. */
export type Percent = string;

/** Quantity to 4dp, e.g. `'150.0000'`. */
export type Quantity = string;

/** ISO date, `YYYY-MM-DD`. */
export type IsoDate = string;

export type Freshness = 'CURRENT' | 'STALE';

export type AssetClass = 'EQUITY' | 'ETF';

/**
 * The freshness envelope. Present on every successful response, which is what
 * makes it structurally impossible to render portfolio data without having
 * been told how fresh it is (BRD FR-35).
 */
export interface Meta {
  asOfDate: IsoDate;
  freshness: Freshness;
  generatedAt: string;
}

export interface Envelope<T> {
  meta: Meta;
  data: T;
}

/** RFC 9457 Problem Details, as extended by the contract. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  /** `PG-<DOMAIN>-<STATUS>-<SEQ>` — the stable identifier clients branch on. */
  errorCode: string;
  traceId: string;
}

export interface SessionInfo {
  customerName: string;
  dematAccountNumber: string;
  /** Server-side idle timeout. The client positions its warning against this
   *  rather than hardcoding five minutes. */
  idleTimeoutSeconds: number;
}

export interface PortfolioSummary {
  totalCurrentValue: Money;
  totalInvestedCost: Money;
  totalUnrealisedPnlAmount: Money;
  holdingCount: number;
  /** Holdings excluded from ALL THREE totals for want of a price (BR-12). */
  excludedHoldingCount: number;
}

export interface HoldingRow {
  isin: string;
  securityName: string;
  tradingSymbol: string;
  quantity: Quantity;
  /** Null when no previous-close price was available. Never zero. */
  currentValue: Money | null;
  unrealisedPnlAmount: Money | null;
  priceAvailable: boolean;
}

export interface HoldingGroup {
  assetClass: AssetClass;
  holdingCount: number;
  groupCurrentValue: Money;
  holdings: HoldingRow[];
}

export interface HoldingsData {
  groups: HoldingGroup[];
}

export interface FifoLot {
  lotSequence: number;
  buyDate: IsoDate;
  quantity: Quantity;
  buyPrice: Money;
  investedCost: Money;
}

export interface HoldingDetail {
  isin: string;
  securityName: string;
  tradingSymbol: string;
  assetClass: AssetClass;
  sector: string;
  quantity: Quantity;
  averageCost: Money;
  investedCost: Money;
  currentPrice: Money | null;
  currentValue: Money | null;
  unrealisedPnlAmount: Money | null;
  unrealisedPnlPercent: Percent | null;
  portfolioWeightPercent: Percent | null;
  priceAvailable: boolean;
  /** Open FIFO lots, oldest first. Populated even with no price. */
  lots: FifoLot[];
}

export interface AllocationSlice {
  label: string;
  currentValue: Money;
  percent: Percent;
  holdingCount: number;
}

export interface AllocationData {
  slices: AllocationSlice[];
  /** Denominator for the percentages. Excludes price-unavailable holdings. */
  totalValued: Money;
}

export interface Mover {
  isin: string;
  securityName: string;
  tradingSymbol: string;
  unrealisedPnlPercent: Percent;
  unrealisedPnlAmount: Money;
}

export interface MoversPanel {
  topGainers: Mover[];
  topLosers: Mover[];
  excludedFromRankingCount: number;
}

export interface SnapshotPoint {
  asOfDate: IsoDate;
  totalCurrentValue: Money;
}

export interface TrendSeries {
  points: SnapshotPoint[];
  /**
   * Owned by the server (LLD 15.6) so a Phase 2 client cannot implement the
   * threshold differently and show a confident line over four days of data.
   */
  sufficientForTrend: boolean;
  windowFrom: IsoDate;
  windowTo: IsoDate;
}

export interface DashboardData {
  session: SessionInfo;
  summary: PortfolioSummary;
  holdings: HoldingsData;
  assetAllocation: AllocationData;
  sectorAllocation: AllocationData;
  movers: MoversPanel;
  trend: TrendSeries;
}

export type DashboardResponse = Envelope<DashboardData>;
export type SessionResponse = Envelope<SessionInfo>;
export type HoldingDetailResponse = Envelope<HoldingDetail>;

/** Error codes the SPA branches on. Everything else is handled generically. */
export const ERROR_CODES = {
  /** Bad username or password. */
  INVALID_CREDENTIALS: 'PG-AUTH-401-01',
  /** No session at all — the customer was never signed in. */
  NO_SESSION: 'PG-AUTH-401-02',
  /** Had a session; it idled out. This one gets a message on the login page. */
  SESSION_EXPIRED: 'PG-AUTH-401-03',
  /** Cold start: the batch has never published. */
  NO_DATA_LOADED: 'PG-SRV-503-01',
} as const;
