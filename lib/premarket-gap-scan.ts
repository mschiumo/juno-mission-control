/**
 * Pre-Market Gap Watchlist
 *
 * Builds the morning briefing's "Pre-Market Gaps" list from the Massive
 * (ex-Polygon) full-market snapshot at run time, so every price is the
 * current pre-market session's — 15-minute delayed on the Stocks
 * Starter/Developer plans — rather than the previous regular-session close.
 *
 * Snapshot field behaviour verified live during pre-market (2026-12-16, 9:08 ET):
 *   - `day` is all zeros until the regular session opens at 9:30
 *   - `lastTrade` is absent on plans without the trades add-on
 *   - `min.c` is the latest (delayed) pre-market minute close and `min.av`
 *     the accumulated volume for the day so far (pre-market included)
 *   - `prevDay.c` is the prior regular-session close
 *
 * Pipeline (the pure steps are exported for tests):
 *   1. rankGapCandidates — symbol / price / volume / dollar-volume / 90-day
 *      average-volume / gap filters, each side ranked by |gap|
 *   2. market-cap filter via one reference lookup per finalist (the snapshot
 *      carries no market cap), bounded so a bad morning can't fan out
 *   3. top N per side
 */

import {
  fetchAllSnapshots,
  getMarketSession,
  isETFOrDerivative,
  type PolygonSnapshot,
} from '@/lib/gap-scanner-polygon';
import { getAvgVolumeMap } from '@/lib/avg-volume';

const POLYGON_API_KEY = process.env.POLYGON_API_KEY;
const DETAILS_CONCURRENCY = 6;
const DETAILS_TIMEOUT_MS = 10_000;

// ── Parameters ──────────────────────────────────────────────────────────────

export interface PremarketGapParams {
  /** Minimum absolute gap vs the prior close, in percent. */
  minGapPercent: number;
  /** Minimum shares traded so far today (pre-market included). */
  minPremarketVolume: number;
  /** Minimum dollar volume traded so far today. */
  minPremarketDollarVolume: number;
  /** Minimum 90-day average daily volume (shares). */
  minAvgDailyVolume: number;
  /** 0 means no floor. */
  minPrice: number;
  maxPrice: number;
  /** Minimum market cap in USD; names with no reported cap are dropped. */
  minMarketCap: number;
  /** How many names to keep on each side. */
  perSide: number;
  /** How many ranked candidates per side get a market-cap lookup. */
  capLookupBudgetPerSide: number;
}

/**
 * Owner-chosen thresholds (Dec 2026). The volume floors are deliberately low:
 * at 8:30 ET (8:15 data) most names have traded a small fraction of what they
 * will by the open, and the 90-day average is the real liquidity gate.
 */
export const DEFAULT_PREMARKET_GAP_PARAMS: PremarketGapParams = {
  minGapPercent: 5,
  minPremarketVolume: 25_000,
  minPremarketDollarVolume: 250_000,
  minAvgDailyVolume: 1_000_000,
  minPrice: 0, // no floor — sub-$5 gappers are wanted
  maxPrice: 500,
  minMarketCap: 50_000_000,
  perSide: 10,
  capLookupBudgetPerSide: 40,
};

// ── Types ───────────────────────────────────────────────────────────────────

export interface GapCandidate {
  symbol: string;
  /** Latest (delayed) pre-market price. */
  price: number;
  previousClose: number;
  gapPercent: number;
  /** Shares traded so far today, pre-market included. */
  premarketVolume: number;
  premarketDollarVolume: number;
  /** 90-day average daily volume used for the liquidity floor. */
  avgDailyVolume: number;
  /** premarketVolume / avgDailyVolume, as a fraction of a normal day. */
  relativeVolume: number;
}

export interface PremarketGapStock extends GapCandidate {
  marketCap: number;
  status: 'gainer' | 'loser';
}

export interface RankStats {
  scanned: number;
  passed: number;
  skipped: {
    symbol: number;
    price: number;
    noAvgVolume: number;
    avgVolume: number;
    volume: number;
    dollarVolume: number;
    gap: number;
  };
  /** Where the average-volume floor came from. */
  avgVolumeSource: 'avg_vol:map' | 'prevDay';
}

export interface PremarketGapResult {
  gainers: PremarketGapStock[];
  losers: PremarketGapStock[];
  /** ISO time the snapshot was read. */
  asOf: string;
  marketSession: 'pre-market' | 'market-open' | 'post-market' | 'closed';
  /** Data recency on the current plan. */
  delayedMinutes: number;
  params: PremarketGapParams;
  stats: RankStats & { capChecked: number; capFailed: number; capDropped: CapDropReasons };
}

/** Why finalists fell out of the market-cap step (lookup failures are counted in `failed`). */
export interface CapDropReasons {
  /** Not common stock / ADR — mostly leveraged and inverse ETFs/ETNs that pass the volume floors easily. */
  type: number;
  /** Reported cap below the floor. */
  cap: number;
  /** No cap reported (or no reference record), dropped as unknown. */
  missing: number;
  inactive: number;
}

// ── Snapshot field resolution ───────────────────────────────────────────────

/** Latest traded price: last trade when the plan has trades, else the latest minute bar, else the day bar. */
export function resolveSnapshotPrice(snap: PolygonSnapshot): number {
  return snap.lastTrade?.p || snap.min?.c || snap.day?.c || 0;
}

/** Shares traded so far today. `min.av` is the running total; `day.v` fills in after the open. */
export function resolveSessionVolume(snap: PolygonSnapshot): number {
  return Math.max(snap.min?.av ?? 0, snap.day?.v ?? 0);
}

// ── Step 1: pure ranking ────────────────────────────────────────────────────

const PLAIN_SYMBOL = /^[A-Z]{1,5}$/;

export function rankGapCandidates(
  snapshots: PolygonSnapshot[],
  params: PremarketGapParams,
  avgVolumeMap: Record<string, number> | null,
): { gainers: GapCandidate[]; losers: GapCandidate[]; stats: RankStats } {
  const gainers: GapCandidate[] = [];
  const losers: GapCandidate[] = [];
  const skipped = { symbol: 0, price: 0, noAvgVolume: 0, avgVolume: 0, volume: 0, dollarVolume: 0, gap: 0 };

  for (const snap of snapshots) {
    const symbol = (snap.ticker || '').toUpperCase();
    if (!PLAIN_SYMBOL.test(symbol) || isETFOrDerivative(symbol)) { skipped.symbol++; continue; }

    const previousClose = snap.prevDay?.c ?? 0;
    const price = resolveSnapshotPrice(snap);
    if (!previousClose || !price || price < params.minPrice || price > params.maxPrice) { skipped.price++; continue; }

    // Liquidity floor: the pre-computed 90-day average when we have it, the
    // prior session's volume as a stand-in when the map hasn't been built.
    const avgDailyVolume = avgVolumeMap ? (avgVolumeMap[symbol] ?? 0) : (snap.prevDay?.v ?? 0);
    if (avgVolumeMap && !avgVolumeMap[symbol]) { skipped.noAvgVolume++; continue; }
    if (avgDailyVolume < params.minAvgDailyVolume) { skipped.avgVolume++; continue; }

    const premarketVolume = resolveSessionVolume(snap);
    if (premarketVolume < params.minPremarketVolume) { skipped.volume++; continue; }
    const premarketDollarVolume = premarketVolume * price;
    if (premarketDollarVolume < params.minPremarketDollarVolume) { skipped.dollarVolume++; continue; }

    const gapPercent = ((price - previousClose) / previousClose) * 100;
    if (Math.abs(gapPercent) < params.minGapPercent) { skipped.gap++; continue; }

    const candidate: GapCandidate = {
      symbol,
      price: +price.toFixed(2),
      previousClose: +previousClose.toFixed(2),
      gapPercent: +gapPercent.toFixed(2),
      premarketVolume: Math.round(premarketVolume),
      premarketDollarVolume: Math.round(premarketDollarVolume),
      avgDailyVolume: Math.round(avgDailyVolume),
      relativeVolume: +(premarketVolume / avgDailyVolume).toFixed(3),
    };
    (gapPercent > 0 ? gainers : losers).push(candidate);
  }

  gainers.sort((a, b) => b.gapPercent - a.gapPercent);
  losers.sort((a, b) => a.gapPercent - b.gapPercent);

  return {
    gainers,
    losers,
    stats: {
      scanned: snapshots.length,
      passed: gainers.length + losers.length,
      skipped,
      avgVolumeSource: avgVolumeMap ? 'avg_vol:map' : 'prevDay',
    },
  };
}

// ── Step 2: market cap ──────────────────────────────────────────────────────

export interface TickerDetails {
  marketCap?: number;
  type?: string;
  active?: boolean;
}

/** Common stock and ADRs trade like stocks; everything else the snapshot's symbol filter missed is dropped here. */
const TRADABLE_TYPES = new Set(['CS', 'ADRC']);

export function capDropReason(details: TickerDetails | undefined, minMarketCap: number): keyof CapDropReasons | null {
  if (!details) return 'missing';
  if (details.active === false) return 'inactive';
  if (details.type && !TRADABLE_TYPES.has(details.type)) return 'type';
  if (typeof details.marketCap !== 'number') return 'missing';
  return details.marketCap >= minMarketCap ? null : 'cap';
}

export function passesCapFilter(details: TickerDetails | undefined, minMarketCap: number): boolean {
  return capDropReason(details, minMarketCap) === null;
}

async function fetchTickerDetails(symbol: string): Promise<TickerDetails | undefined> {
  if (!POLYGON_API_KEY) return undefined;
  const res = await fetch(
    `https://api.polygon.io/v3/reference/tickers/${encodeURIComponent(symbol)}?apiKey=${POLYGON_API_KEY}`,
    { cache: 'no-store', signal: AbortSignal.timeout(DETAILS_TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`ticker details ${symbol}: ${res.status}`);
  const body = (await res.json()) as { results?: { market_cap?: number; type?: string; active?: boolean } };
  if (!body.results) return undefined;
  return { marketCap: body.results.market_cap, type: body.results.type, active: body.results.active };
}

/**
 * Keep the first `perSide` ranked candidates that clear the market-cap
 * floor, looking up at most `budget` of them. Lookups run with bounded
 * concurrency; a failed lookup drops that name (conservative) and is counted.
 */
export async function applyMarketCapFilter(
  ranked: GapCandidate[],
  status: 'gainer' | 'loser',
  params: PremarketGapParams,
  lookup: (symbol: string) => Promise<TickerDetails | undefined> = fetchTickerDetails,
): Promise<{ kept: PremarketGapStock[]; checked: number; failed: number; dropped: CapDropReasons }> {
  const pool = ranked.slice(0, params.capLookupBudgetPerSide);
  const details = new Map<string, TickerDetails | undefined>();
  let failed = 0;
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < pool.length) {
      const c = pool[cursor++];
      try {
        details.set(c.symbol, await lookup(c.symbol));
      } catch {
        failed++;
        details.set(c.symbol, undefined);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(DETAILS_CONCURRENCY, pool.length) }, () => worker()));

  const kept: PremarketGapStock[] = [];
  const dropped: CapDropReasons = { type: 0, cap: 0, missing: 0, inactive: 0 };
  for (const c of pool) {
    const d = details.get(c.symbol);
    const reason = capDropReason(d, params.minMarketCap);
    if (reason) { dropped[reason]++; continue; }
    kept.push({ ...c, marketCap: d!.marketCap!, status });
    if (kept.length >= params.perSide) break;
  }
  return { kept, checked: pool.length, failed, dropped };
}

// ── Orchestration ───────────────────────────────────────────────────────────

export async function runPremarketGapScan(
  overrides: Partial<PremarketGapParams> = {},
): Promise<PremarketGapResult> {
  const params: PremarketGapParams = { ...DEFAULT_PREMARKET_GAP_PARAMS, ...overrides };
  const { session } = getMarketSession();

  const [snapshots, avgVolumeMap] = await Promise.all([
    fetchAllSnapshots(session),
    getAvgVolumeMap().catch(() => null),
  ]);
  const asOf = new Date().toISOString();

  const ranked = rankGapCandidates(snapshots, params, avgVolumeMap);
  const [up, down] = await Promise.all([
    applyMarketCapFilter(ranked.gainers, 'gainer', params),
    applyMarketCapFilter(ranked.losers, 'loser', params),
  ]);

  return {
    gainers: up.kept,
    losers: down.kept,
    asOf,
    marketSession: session,
    delayedMinutes: 15,
    params,
    stats: {
      ...ranked.stats,
      capChecked: up.checked + down.checked,
      capFailed: up.failed + down.failed,
      capDropped: {
        type: up.dropped.type + down.dropped.type,
        cap: up.dropped.cap + down.dropped.cap,
        missing: up.dropped.missing + down.dropped.missing,
        inactive: up.dropped.inactive + down.dropped.inactive,
      },
    },
  };
}

// ── Formatting helpers shared by email / UI / AI prompt ─────────────────────

export function formatCompactNumber(n: number): string {
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return `${Math.round(n)}`;
}

/** One-line description of the thresholds, for the email footer and the AI context. */
export function describeGapParams(p: PremarketGapParams): string {
  return [
    `gap ≥ ${p.minGapPercent}%`,
    `pre-market vol ≥ ${formatCompactNumber(p.minPremarketVolume)}`,
    `$ vol ≥ $${formatCompactNumber(p.minPremarketDollarVolume)}`,
    `90-day avg vol ≥ ${formatCompactNumber(p.minAvgDailyVolume)}`,
    p.minPrice > 0 ? `$${p.minPrice}–$${p.maxPrice}` : `≤ $${p.maxPrice}`,
    `cap ≥ $${formatCompactNumber(p.minMarketCap)}`,
  ].join(' · ');
}

/** Space-separated tickers — the format Trade Management's watchlist bulk import accepts. */
export function tickerLine(stocks: { symbol: string }[]): string {
  return stocks.map((s) => s.symbol).join(' ');
}
