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
 *   0. fund exclusion — every active ETF/ETN/ETS/ETV/fund ticker from the
 *      reference API (cached in Redis for a week) is removed before ranking,
 *      so leveraged and inverse products are never considered
 *   1. rankGapCandidates — symbol / price / volume / dollar-volume / 90-day
 *      average-volume / gap filters, each side ranked by |gap|
 *   2. market-cap filter via one reference lookup per finalist (the snapshot
 *      carries no market cap), bounded so a bad morning can't fan out
 *   3. top N per side
 *   4. free float for the finalists, one batched call (informational only —
 *      a missing float never removes a name)
 */

import {
  fetchAllSnapshots,
  getMarketSession,
  isETFOrDerivative,
  type PolygonSnapshot,
} from '@/lib/gap-scanner-polygon';
import { getAvgVolumeMap } from '@/lib/avg-volume';
import { getRedisClient } from '@/lib/redis';

const POLYGON_API_KEY = process.env.POLYGON_API_KEY;
const DETAILS_CONCURRENCY = 6;
const DETAILS_TIMEOUT_MS = 10_000;

/** Reference-API ticker types that are funds, not operating companies. */
const FUND_TYPES = ['ETF', 'ETN', 'ETS', 'ETV', 'FUND', 'SP'] as const;
const FUND_CACHE_KEY = 'premarket_gaps:fund_symbols';
const FUND_CACHE_TTL_S = 7 * 24 * 3600;
const FUND_PAGE_LIMIT = 1000;
const FUND_MAX_PAGES_PER_TYPE = 20;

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
  /**
   * How many ranked candidates per side get a market-cap lookup. Generous
   * because the top of each side is crowded with leveraged ETFs and sub-cap
   * names that only the reference lookup can identify (12/16: 40 lookups
   * filled just 6 of 10 gainers).
   */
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
  capLookupBudgetPerSide: 120,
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
  /** Shares freely tradable (Massive free-float, excludes insiders / 5%+ holders). Absent when unreported. */
  freeFloat?: number;
  /** freeFloat as a percent of shares outstanding. */
  freeFloatPercent?: number;
  /** Date the float figure is effective (YYYY-MM-DD). */
  floatAsOf?: string;
}

export interface FreeFloat {
  freeFloat: number;
  freeFloatPercent?: number;
  effectiveDate?: string;
}

export interface RankStats {
  scanned: number;
  passed: number;
  skipped: {
    symbol: number;
    /** On the cached fund list (ETF/ETN/ETS/ETV/fund). */
    fund: number;
    price: number;
    noAvgVolume: number;
    avgVolume: number;
    volume: number;
    dollarVolume: number;
    gap: number;
  };
  /** Where the average-volume floor came from. */
  avgVolumeSource: 'avg_vol:map' | 'prevDay';
  /** Size of the fund exclusion list that was applied (0 = unavailable this run). */
  fundSymbols: number;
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
  fundSymbols: ReadonlySet<string> = new Set(),
): { gainers: GapCandidate[]; losers: GapCandidate[]; stats: RankStats } {
  const gainers: GapCandidate[] = [];
  const losers: GapCandidate[] = [];
  const skipped = { symbol: 0, fund: 0, price: 0, noAvgVolume: 0, avgVolume: 0, volume: 0, dollarVolume: 0, gap: 0 };

  for (const snap of snapshots) {
    const symbol = (snap.ticker || '').toUpperCase();
    if (!PLAIN_SYMBOL.test(symbol) || isETFOrDerivative(symbol)) { skipped.symbol++; continue; }
    if (fundSymbols.has(symbol)) { skipped.fund++; continue; }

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
      fundSymbols: fundSymbols.size,
    },
  };
}

// ── Step 0: fund exclusion list ─────────────────────────────────────────────

/**
 * Every active ticker of a fund type, straight from the reference API
 * (paginated, ~1000 per page). Throws on a failed page so a partial list is
 * never cached as complete.
 */
export async function fetchFundSymbols(): Promise<Set<string>> {
  if (!POLYGON_API_KEY) throw new Error('POLYGON_API_KEY environment variable is required');
  const out = new Set<string>();
  for (const type of FUND_TYPES) {
    let url: string | undefined =
      `https://api.polygon.io/v3/reference/tickers?market=stocks&type=${type}&active=true&limit=${FUND_PAGE_LIMIT}&apiKey=${POLYGON_API_KEY}`;
    for (let page = 0; url && page < FUND_MAX_PAGES_PER_TYPE; page++) {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(DETAILS_TIMEOUT_MS * 3) });
      if (!res.ok) throw new Error(`reference tickers ${type} page ${page}: ${res.status}`);
      const body = (await res.json()) as { results?: { ticker?: string }[]; next_url?: string };
      for (const r of body.results ?? []) if (r.ticker) out.add(r.ticker.toUpperCase());
      url = body.next_url ? `${body.next_url}&apiKey=${POLYGON_API_KEY}` : undefined;
    }
  }
  return out;
}

/**
 * Fund list from Redis, rebuilt from the reference API when missing (cached
 * for a week — fund launches are rare and the downstream type gate still
 * catches a brand-new one). Never throws: an empty set means "unavailable",
 * which the stats surface as fundSymbols: 0.
 */
export async function getFundSymbols(): Promise<Set<string>> {
  let redis: Awaited<ReturnType<typeof getRedisClient>> | null = null;
  try {
    redis = await getRedisClient();
    const raw = await redis.get(FUND_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { symbols?: string[] };
      if (Array.isArray(parsed.symbols) && parsed.symbols.length > 0) return new Set(parsed.symbols);
    }
  } catch (err) {
    console.warn('[PremarketGaps] fund list cache read failed:', err);
  }
  try {
    const symbols = await fetchFundSymbols();
    if (symbols.size === 0) return symbols;
    if (redis) {
      await redis
        .set(FUND_CACHE_KEY, JSON.stringify({ symbols: [...symbols], builtAt: new Date().toISOString() }), { EX: FUND_CACHE_TTL_S })
        .catch((err: unknown) => console.warn('[PremarketGaps] fund list cache write failed:', err));
    }
    console.log(`[PremarketGaps] Built fund exclusion list: ${symbols.size} tickers`);
    return symbols;
  } catch (err) {
    console.warn('[PremarketGaps] fund list unavailable, relying on the market-cap type gate:', err);
    return new Set();
  }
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

// ── Step 4: free float ──────────────────────────────────────────────────────

const FLOAT_BATCH = 20;

/**
 * Latest free float for each symbol from Massive's float endpoint, batched
 * with `ticker.any_of`. Symbols with no record are simply absent. Throws on
 * a failed batch; the caller treats that as "no float this run".
 */
export async function fetchFreeFloat(symbols: string[]): Promise<Map<string, FreeFloat>> {
  const out = new Map<string, FreeFloat>();
  if (!POLYGON_API_KEY || symbols.length === 0) return out;
  for (let i = 0; i < symbols.length; i += FLOAT_BATCH) {
    const batch = symbols.slice(i, i + FLOAT_BATCH);
    const res = await fetch(
      `https://api.polygon.io/stocks/vX/float?ticker.any_of=${encodeURIComponent(batch.join(','))}&limit=${batch.length * 2}&apiKey=${POLYGON_API_KEY}`,
      { cache: 'no-store', signal: AbortSignal.timeout(DETAILS_TIMEOUT_MS) },
    );
    if (!res.ok) throw new Error(`free float batch: ${res.status}`);
    const body = (await res.json()) as {
      results?: { ticker?: string; free_float?: number; free_float_percent?: number; effective_date?: string }[];
    };
    for (const r of body.results ?? []) {
      if (!r.ticker || typeof r.free_float !== 'number') continue;
      const sym = r.ticker.toUpperCase();
      // Results are newest-first per ticker; keep the first one seen.
      if (out.has(sym)) continue;
      out.set(sym, { freeFloat: r.free_float, freeFloatPercent: r.free_float_percent, effectiveDate: r.effective_date });
    }
  }
  return out;
}

/** Pure: copy float figures onto the finalists; names without a record are left untouched. */
export function attachFreeFloat(stocks: PremarketGapStock[], floats: ReadonlyMap<string, FreeFloat>): PremarketGapStock[] {
  return stocks.map((s) => {
    const f = floats.get(s.symbol);
    return f
      ? { ...s, freeFloat: f.freeFloat, freeFloatPercent: f.freeFloatPercent, floatAsOf: f.effectiveDate }
      : s;
  });
}

// ── Orchestration ───────────────────────────────────────────────────────────

export async function runPremarketGapScan(
  overrides: Partial<PremarketGapParams> = {},
): Promise<PremarketGapResult> {
  const params: PremarketGapParams = { ...DEFAULT_PREMARKET_GAP_PARAMS, ...overrides };
  const { session } = getMarketSession();

  const [snapshots, avgVolumeMap, fundSymbols] = await Promise.all([
    fetchAllSnapshots(session),
    getAvgVolumeMap().catch(() => null),
    getFundSymbols(),
  ]);
  const asOf = new Date().toISOString();

  const ranked = rankGapCandidates(snapshots, params, avgVolumeMap, fundSymbols);
  const [up, down] = await Promise.all([
    applyMarketCapFilter(ranked.gainers, 'gainer', params),
    applyMarketCapFilter(ranked.losers, 'loser', params),
  ]);

  // Float is informational: a failed lookup leaves the list intact.
  const floats = await fetchFreeFloat([...up.kept, ...down.kept].map((s) => s.symbol)).catch((err) => {
    console.warn('[PremarketGaps] free float unavailable this run:', err);
    return new Map<string, FreeFloat>();
  });

  return {
    gainers: attachFreeFloat(up.kept, floats),
    losers: attachFreeFloat(down.kept, floats),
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
