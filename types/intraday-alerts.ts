/**
 * Shared types for the intraday alert system.
 *
 * Kept separate from lib/intraday-alerts.ts (which pulls in Redis and other
 * server-only modules) so client components can import the shapes without
 * dragging server code into the browser bundle.
 */

export interface IntradayAlert {
  symbol: string;
  name: string;
  direction: 'up' | 'down';
  /** Winning (highest-scoring) window for this ticker. */
  windowHours: number;
  /** Display label for the winning window, e.g. "1H". */
  windowLabel: string;
  /** Signed percentage move over the winning window. */
  movePercent: number;
  price: number;
  spread?: number;
  spreadPercent?: number;
  volume: number;
  /** Relative volume = session volume / 90-day average. Undefined when unknown. */
  rvol?: number;
  marketCap: number;
  /** Composite score, 0–100 (move size + relative volume + spread tightness). */
  score: number;
  /** True when this ticker was not present in the previous scan. */
  isNew: boolean;
  /** Every window this ticker qualified under (sorted ascending). */
  triggeredWindows: number[];
  /** Set per-user at read time: already in this user's watchlist / favorites. */
  alreadyAdded?: boolean;
}

export interface IntradayAlertSnapshot {
  /** ISO timestamp of the scan that produced this snapshot. */
  generatedAt: string;
  /** ET trading date (MM/DD/YYYY) the snapshot belongs to. */
  tradingDate: string;
  marketSession: string;
  /** Windows that were eligible (fully elapsed) for this run. */
  eligibleWindows: number[];
  /** Top-N alerts, ranked by score. */
  alerts: IntradayAlert[];
  scanned: number;
  /** Present when there are no alerts (warming up, market closed, none found). */
  message?: string;
}

/**
 * One ticker's row in the day-long alert log. Carries the latest data for the
 * ticker (from the most recent scan it appeared in) plus when it first/last
 * triggered today and how many scans it has shown up in.
 */
export interface IntradayAlertHistoryEntry extends IntradayAlert {
  /** ISO timestamp of the first scan today that surfaced this ticker. */
  firstSeenAt: string;
  /** ISO timestamp of the most recent scan that surfaced this ticker. */
  lastSeenAt: string;
  /** Number of scans today this ticker has appeared in (≥1). */
  hits: number;
}

/**
 * Per-trading-day accumulation of every alert the cron has produced so far.
 * Unlike the latest snapshot (which is replaced every 30 minutes), this only
 * grows through the day, so earlier alerts stay visible after a new scan.
 */
export interface IntradayAlertDayHistory {
  tradingDate: string;
  /** ISO timestamp of the last scan merged in. */
  updatedAt: string;
  entries: IntradayAlertHistoryEntry[];
}

/** Latest-scan metadata without its alert rows (those live in `latest`). */
export type IntradayScanMeta = Pick<
  IntradayAlertSnapshot,
  'generatedAt' | 'marketSession' | 'eligibleWindows' | 'scanned' | 'message'
>;

/**
 * What GET /api/intraday-alerts returns: the most recent scan's rows plus
 * everything else alerted earlier in the trading day.
 */
export interface IntradayAlertsPayload {
  tradingDate: string;
  /** Null before the first scan of the day (or once the snapshot has expired). */
  scan: IntradayScanMeta | null;
  /** Rows from the most recent scan, in rank order. */
  latest: IntradayAlertHistoryEntry[];
  /** Tickers alerted earlier today that are not in the latest scan, most recent first. */
  earlier: IntradayAlertHistoryEntry[];
}
