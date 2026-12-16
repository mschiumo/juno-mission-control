/**
 * Polygon-based Gap Scanner
 *
 * Shared between /api/gap-scanner-polygon (HTTP route) and
 * /api/cron-jobs/gap-scanner-trigger (cron job).
 * Fetches ALL stock snapshots in a single API call.
 */

import { getAvgVolumeMap } from '@/lib/avg-volume';

const POLYGON_API_KEY = process.env.POLYGON_API_KEY;

// ── Types ───────────────────────────────────────────────────────────────────

export interface PolygonSnapshot {
  ticker: string;
  day: { c: number; h: number; l: number; o: number; v: number; vw: number };
  prevDay: { c: number; h: number; l: number; o: number; v: number; vw: number };
  lastTrade?: { p: number };
  // p = bid, P = ask, s = bid size, S = ask size (Polygon NBBO snapshot)
  lastQuote?: { p: number; P?: number; s?: number; S?: number };
  /** Latest minute bar; `av` is the running volume for the day (pre-market included). */
  min?: { c: number; av?: number; t?: number };
  todaysChange?: number;
  todaysChangePerc?: number;
}

export interface GapStock {
  symbol: string;
  name: string;
  price: number;
  previousClose: number;
  gapPercent: number;
  volume: number;
  marketCap: number;
  /** Bid-ask spread in dollars (absolute). Undefined when there's no live two-sided quote. */
  spread?: number;
  /** Bid-ask spread as a percent of the mid price. Undefined when there's no quote. */
  spreadPercent?: number;
  status: 'gainer' | 'loser';
}

export interface PolygonScanResult {
  success: boolean;
  data: { gainers: GapStock[]; losers: GapStock[] };
  timestamp: string;
  source: string;
  scanned: number;
  found: number;
  durationMs: number;
  isWeekend: boolean;
  tradingDate: string;
  previousDate: string;
  marketSession: 'pre-market' | 'market-open' | 'post-market' | 'closed';
  marketStatus: 'open' | 'closed';
  isPreMarket: boolean;
  debug: {
    apiKeyPresent: boolean;
    skippedByGap: number;
    skippedByVolume: number;
    skippedByPrice: number;
    skippedBySpread?: number;
  };
  filters: {
    minGapPercent: number;
    minVolume: number;
    minPrice: number;
    maxPrice: number;
    maxSpreadPercent?: number;
  };
}

// ── Market session helpers (all times in ET) ────────────────────────────────

export function getMarketSession(): {
  session: 'pre-market' | 'market-open' | 'post-market' | 'closed';
  isWeekend: boolean;
  tradingDate: string;
  previousDate: string;
  marketStatus: 'open' | 'closed';
  isPreMarket: boolean;
} {
  const now = new Date();
  const etTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const day = etTime.getDay();
  const timeInMinutes = etTime.getHours() * 60 + etTime.getMinutes();
  const isWeekend = day === 0 || day === 6;

  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', timeZone: 'America/New_York' });

  const prevDate = new Date(etTime);
  prevDate.setDate(prevDate.getDate() - 1);
  while (prevDate.getDay() === 0 || prevDate.getDay() === 6) {
    prevDate.setDate(prevDate.getDate() - 1);
  }

  const tradingDate = new Date(etTime);
  while (tradingDate.getDay() === 0 || tradingDate.getDay() === 6) {
    tradingDate.setDate(tradingDate.getDate() - 1);
  }

  let session: 'pre-market' | 'market-open' | 'post-market' | 'closed';
  if (isWeekend) {
    session = 'closed';
  } else if (timeInMinutes >= 240 && timeInMinutes < 570) {
    session = 'pre-market';
  } else if (timeInMinutes >= 570 && timeInMinutes < 960) {
    session = 'market-open';
  } else if (timeInMinutes >= 960 && timeInMinutes < 1200) {
    session = 'post-market';
  } else {
    session = 'closed';
  }

  return {
    session,
    isWeekend,
    tradingDate: fmt(tradingDate),
    previousDate: fmt(prevDate),
    marketStatus: session === 'market-open' ? 'open' : 'closed',
    isPreMarket: session === 'pre-market',
  };
}

// ── Filters ─────────────────────────────────────────────────────────────────

const ETF_PATTERNS = [
  'SPY', 'QQQ', 'IWM', 'VTI', 'VOO', 'IVV', 'VEA', 'VWO', 'BND', 'AGG',
  'GLD', 'SLV', 'USO', 'UNG', 'TLT', 'IEF', 'SHY', 'LQD', 'HYG', 'EMB',
  'VIX', 'UVXY', 'SVXY', 'SQQQ', 'TQQQ', 'UPRO', 'SPXU', 'FAZ', 'FAS',
];

const EXCLUDED_SUFFIXES = ['.WS', '.WSA', '.WSB', '.WT', '+', '^', '=', '/WS', '/WT', '.U', '.UN', '.R', '.RT'];

export function isETFOrDerivative(symbol: string): boolean {
  const s = symbol.toUpperCase();
  if (ETF_PATTERNS.includes(s)) return true;
  for (const suffix of EXCLUDED_SUFFIXES) if (s.endsWith(suffix)) return true;
  if (/[\/\^\+\=]/.test(symbol)) return true;
  if (/\.PR[A-Z]?$/.test(s) || /-P[ABCDEF]?$/.test(s)) return true;
  if (/\.[BC]$/.test(s) && s !== 'BRK.B') return true;
  return false;
}

const KNOWN_ADRS = new Set([
  'BABA', 'BIDU', 'JD', 'PDD', 'NIO', 'XPEV', 'LI', 'BILI', 'IQ',
  'TSM', 'ASML', 'SAP', 'TM', 'NVO', 'SONY', 'SHOP', 'RY', 'TD', 'BNS',
  'VALE', 'ITUB', 'BBD', 'SAN', 'BBVA', 'UL', 'BP', 'SHELL', 'AZN',
  'GSK', 'BTI', 'VOD', 'DEO', 'WPP',
]);

export function isLikelyADRBySymbol(symbol: string): boolean {
  return KNOWN_ADRS.has(symbol.toUpperCase());
}

/**
 * Bid-ask spread from a snapshot's lastQuote.
 * Returns undefined when there's no valid two-sided quote (missing, zero, or crossed) —
 * e.g. outside market hours or on illiquid names with one-sided books.
 * `spread` is absolute dollars; `spreadPercent` is relative to the mid price.
 */
export function computeSpread(
  lastQuote?: { p?: number; P?: number }
): { spread: number; spreadPercent: number } | undefined {
  const bid = lastQuote?.p;
  const ask = lastQuote?.P;
  if (!bid || !ask || bid <= 0 || ask <= 0 || ask < bid) return undefined;
  const spread = ask - bid;
  const mid = (ask + bid) / 2;
  return {
    spread: Number(spread.toFixed(4)),
    spreadPercent: Number(((spread / mid) * 100).toFixed(3)),
  };
}

// ── Core scanning ───────────────────────────────────────────────────────────

const FETCH_TIMEOUT_MS = 30_000; // 30 seconds

/**
 * Fetch ALL US stock snapshots from Polygon.
 * Warning: response can be 20-50MB. Use fetchGainersAndLosers() in cron jobs.
 */
export async function fetchAllSnapshots(
  _session: 'pre-market' | 'market-open' | 'post-market' | 'closed'
): Promise<PolygonSnapshot[]> {
  if (!POLYGON_API_KEY) {
    throw new Error('POLYGON_API_KEY environment variable is required');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  const url = `https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers?include_otc=false&apiKey=${POLYGON_API_KEY}`;
  console.log('[GapScanner-Polygon] Fetching all stock snapshots...');

  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Polygon API error: ${response.status} - ${errorText}`);
    }

    const data = await response.json() as { tickers?: PolygonSnapshot[] };
    if (!data.tickers || !Array.isArray(data.tickers)) {
      throw new Error('Invalid response from Polygon API');
    }

    console.log(`[GapScanner-Polygon] Fetched ${data.tickers.length} snapshots`);
    return data.tickers;
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}

/**
 * Fetch only Polygon's top 20 gainers and top 20 losers.
 * Response is ~20KB vs 20-50MB for the all-tickers snapshot, avoiding OOM on Vercel.
 * Used by the gap-scanner cron and the daily-market-recap cron; the user-facing
 * route uses fetchAllSnapshots during market hours.
 */
export async function fetchGainersAndLosers(): Promise<PolygonSnapshot[]> {
  if (!POLYGON_API_KEY) {
    throw new Error('POLYGON_API_KEY environment variable is required');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const [gainersRes, losersRes] = await Promise.all([
      fetch(
        `https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/gainers?include_otc=false&apiKey=${POLYGON_API_KEY}`,
        { cache: 'no-store', signal: controller.signal }
      ),
      fetch(
        `https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/losers?include_otc=false&apiKey=${POLYGON_API_KEY}`,
        { cache: 'no-store', signal: controller.signal }
      ),
    ]);

    clearTimeout(timer);

    if (!gainersRes.ok) throw new Error(`Polygon gainers API error: ${gainersRes.status}`);
    if (!losersRes.ok) throw new Error(`Polygon losers API error: ${losersRes.status}`);

    const [gainersData, losersData] = await Promise.all([
      gainersRes.json() as Promise<{ tickers?: PolygonSnapshot[] }>,
      losersRes.json() as Promise<{ tickers?: PolygonSnapshot[] }>,
    ]);

    const tickers = [
      ...(gainersData.tickers ?? []),
      ...(losersData.tickers ?? []),
    ];

    console.log(
      `[GapScanner-Polygon] Fetched ${gainersData.tickers?.length ?? 0} gainers + ` +
      `${losersData.tickers?.length ?? 0} losers from Polygon`
    );
    return tickers;
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}

export function processGaps(
  snapshots: PolygonSnapshot[],
  options: {
    minGapPercent: number;
    minVolume: number;
    minPrice: number;
    maxPrice: number;
    isPreMarket: boolean;
    avgVolumeMap?: Record<string, number>;
    maxSpreadPercent?: number;
  }
): { gainers: GapStock[]; losers: GapStock[]; skipped: { gap: number; volume: number; price: number; spread: number } } {
  const { minGapPercent, minVolume, minPrice, maxPrice, isPreMarket, avgVolumeMap, maxSpreadPercent } = options;

  const gainers: GapStock[] = [];
  const losers: GapStock[] = [];
  let skippedGap = 0;
  let skippedVolume = 0;
  let skippedPrice = 0;
  let skippedSpread = 0;

  for (const snap of snapshots) {
    if (isETFOrDerivative(snap.ticker)) continue;
    if (isLikelyADRBySymbol(snap.ticker)) continue;
    if (!snap.prevDay?.c) continue;

    // During premarket, day.c/day.v are 0 (no regular-session trades yet) and
    // lastTrade is absent on plans without the trades add-on, so fall back to
    // the latest minute bar: min.c is the last (delayed) pre-market price and
    // min.av the running volume for the day.
    const currentPrice = snap.lastTrade?.p || snap.min?.c || snap.day?.c;
    if (!currentPrice) continue;
    const previousClose = snap.prevDay.c;
    const volume = snap.day.v || snap.min?.av || 0;
    // Use 90-day avg volume when available; fall back to prevDay volume during premarket
    const avgVol = avgVolumeMap?.[snap.ticker] ?? 0;
    const volumeForFilter = avgVol > 0
      ? avgVol
      : (isPreMarket ? (snap.prevDay?.v || 0) : volume);

    if (currentPrice < minPrice || currentPrice > maxPrice) { skippedPrice++; continue; }
    if (volumeForFilter < minVolume) { skippedVolume++; continue; }

    const gapPercent = ((currentPrice - previousClose) / previousClose) * 100;
    if (Math.abs(gapPercent) < minGapPercent) { skippedGap++; continue; }

    const spreadInfo = computeSpread(snap.lastQuote);
    // Only drop a row when the spread is known AND too wide; unknown-quote rows
    // pass through (the UI renders "—") so a missing quote never hides a mover.
    if (maxSpreadPercent && spreadInfo && spreadInfo.spreadPercent > maxSpreadPercent) {
      skippedSpread++;
      continue;
    }

    const stock: GapStock = {
      symbol: snap.ticker,
      name: snap.ticker,
      price: currentPrice,
      previousClose,
      gapPercent: Number(gapPercent.toFixed(2)),
      volume,
      marketCap: 0,
      spread: spreadInfo?.spread,
      spreadPercent: spreadInfo?.spreadPercent,
      status: gapPercent > 0 ? 'gainer' : 'loser',
    };

    if (gapPercent > 0) gainers.push(stock); else losers.push(stock);
  }

  gainers.sort((a, b) => b.gapPercent - a.gapPercent);
  losers.sort((a, b) => a.gapPercent - b.gapPercent);

  return {
    gainers,
    losers,
    skipped: { gap: skippedGap, volume: skippedVolume, price: skippedPrice, spread: skippedSpread },
  };
}

export async function runPolygonGapScan(options: {
  minGapPercent?: number;
  minVolume?: number;
  minPrice?: number;
  maxPrice?: number;
  maxSpreadPercent?: number;
} = {}): Promise<PolygonScanResult> {
  const startTime = Date.now();
  const {
    minGapPercent = 5,
    minVolume = 1_000_000,
    minPrice = 1,
    maxPrice = 1000,
    maxSpreadPercent = 0,
  } = options;

  const marketInfo = getMarketSession();
  // Use gainers/losers endpoints (~40 results, ~20KB) instead of the all-tickers
  // snapshot (~20K results, 20-50MB) to prevent OOM kills in Vercel serverless.
  const [snapshots, avgVolumeMap] = await Promise.all([
    fetchGainersAndLosers(),
    getAvgVolumeMap().catch(() => null),
  ]);

  const { gainers, losers, skipped } = processGaps(snapshots, {
    minGapPercent,
    minVolume,
    minPrice,
    maxPrice,
    isPreMarket: marketInfo.isPreMarket,
    avgVolumeMap: avgVolumeMap ?? undefined,
    maxSpreadPercent,
  });

  return {
    success: true,
    data: { gainers, losers },
    timestamp: new Date().toISOString(),
    source: 'polygon',
    scanned: snapshots.length,
    found: gainers.length + losers.length,
    durationMs: Date.now() - startTime,
    isWeekend: marketInfo.isWeekend,
    tradingDate: marketInfo.tradingDate,
    previousDate: marketInfo.previousDate,
    marketSession: marketInfo.session,
    marketStatus: marketInfo.marketStatus,
    isPreMarket: marketInfo.isPreMarket,
    debug: {
      apiKeyPresent: true,
      skippedByGap: skipped.gap,
      skippedByVolume: skipped.volume,
      skippedByPrice: skipped.price,
      skippedBySpread: skipped.spread,
    },
    filters: { minGapPercent, minVolume, minPrice, maxPrice, maxSpreadPercent },
  };
}
