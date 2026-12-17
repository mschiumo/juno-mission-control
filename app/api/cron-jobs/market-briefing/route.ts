/**
 * Morning Market Briefing Cron Job
 *
 * Runs Mon-Fri at 8:30 AM ET. Vercel cron has no timezone support, so
 * vercel.json fires this at both 12:30 and 13:30 UTC and the route itself
 * keeps only the firing that lands in the 8 AM ET hour (DST-proof: 12:30 UTC
 * during EDT, 13:30 UTC during EST). Add `?force=true` to bypass the gate.
 * 1. Fetches index/stock quotes from Polygon, crypto from CoinGecko
 * 2. Scans the whole market for pre-market gappers (lib/premarket-gap-scan)
 * 3. Fetches general market news from Finnhub
 * 4. Fetches real economic calendar + earnings data for upcoming events
 * 5. Sends everything to Claude to produce a concise, structured briefing
 * 6. Caches the structured result in Redis for the UI
 * 7. Posts to cron results, activity log, and emails subscribers
 *
 * Query flags:
 *   ?preview=true — return the JSON, cache it, send nothing
 *   ?force=true   — bypass the time-of-day and market-open gates
 *   ?test=true    — generate for real but write no cache/logs and email only
 *                   the owner (sample/verification run)
 */

import { NextResponse } from 'next/server';
import { reportAiFailure } from '@/lib/ai-failure-alert';
import Anthropic from '@anthropic-ai/sdk';
import {
  postToCronResults,
  logToActivityLog,
  isMarketOpenToday,
  sendEmailsToSubscribers,
  getCachedGapScanResults,
} from '@/lib/cron-helpers';
import { getRedisClient } from '@/lib/redis';
import { getDailyQuote } from '@/lib/daily-quote';
import { getTodayInEST } from '@/lib/date-utils';
import { addDays } from '@/lib/market-events';
import { fetchCryptoBrief, type CryptoBriefData } from '@/lib/crypto-brief';
import { MarketBriefingEmail } from '@/lib/emails/MarketBriefingEmail';
import { isYieldSymbol, formatYieldLevel, formatYieldChangeBps } from '@/lib/yield-display';
import {
  runPremarketGapScan,
  describeGapParams,
  formatCompactNumber,
  type PremarketGapResult,
} from '@/lib/premarket-gap-scan';

const POLYGON_API_KEY = process.env.POLYGON_API_KEY;
const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const BRIEFING_CACHE_KEY = 'market_briefing_latest';
const BRIEFING_HOUR_ET = 8;

/** Current wall-clock hour in America/New_York (0-23). */
function etHour(): number {
  const h = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  return Number(h) % 24;
}

// ---------------------------------------------------------------------------
// Event date helpers — every calendar date is a US-Eastern trading date, and
// the weekday is computed here so the AI never has to derive it (it got
// "Monday November 17" wrong when handed a bare ISO date).
// ---------------------------------------------------------------------------

/** "Tue Nov 17", or "Today (Mon Nov 16)" for the current ET trading date. */
function eventDateLabel(todayEt: string, dateStr: string): string {
  // Date-only strings are formatted at UTC noon so the calendar day never
  // shifts, whatever timezone the server (or a viewer) is in.
  const label = new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).replace(',', '');
  return dateStr === todayEt ? `Today (${label})` : label;
}

/**
 * Finnhub's economic calendar stamps releases with a UTC `time`
 * ("YYYY-MM-DD HH:MM:SS"); a midnight stamp means the time is unknown.
 * Resolve the ET trading date and, when known, the ET clock time.
 */
function finnhubReleaseEt(e: { date?: string; time?: string }): { date: string; time?: string } {
  const raw = typeof e.time === 'string' && e.time.length >= 16 ? e.time : (e.date ?? '');
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
  if (m && !(m[2] === '00' && m[3] === '00')) {
    const utc = new Date(`${m[1]}T${m[2]}:${m[3]}:00Z`);
    if (!Number.isNaN(utc.getTime())) {
      return {
        date: utc.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }),
        time: `${utc.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET`,
      };
    }
  }
  return { date: raw.slice(0, 10) };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MarketItem {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  status: 'up' | 'down' | 'flat';
}

interface FinnhubNewsItem {
  category: string;
  datetime: number;
  headline: string;
  source: string;
  summary: string;
  url: string;
}

const SYMBOL_NAMES: Record<string, string> = {
  SPY: 'S&P 500',
  QQQ: 'NASDAQ',
  DIA: 'Dow Jones',
  IWM: 'Russell 2000',
  VIX: 'VIX',
  AAPL: 'Apple',
  MSFT: 'Microsoft',
  GOOGL: 'Alphabet',
  AMZN: 'Amazon',
  TSLA: 'Tesla',
  NVDA: 'NVIDIA',
  META: 'Meta',
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
};

// Yahoo continuous front-month futures — overnight read on equity index risk,
// energy, metals, rates, and the dollar. Polygon's free tier doesn't expose
// these, so we go to Yahoo directly. The 30-year Treasury yield (^TYX, a CBOE
// index Yahoo quotes in percent) rides along so the rates read is a level,
// not just the ZB bond-price move.
const FUTURES_SYMBOLS: { symbol: string; name: string }[] = [
  { symbol: 'ES=F',  name: 'S&P 500 Futures' },
  { symbol: 'NQ=F',  name: 'Nasdaq 100 Futures' },
  { symbol: 'YM=F',  name: 'Dow Jones Futures' },
  { symbol: 'RTY=F', name: 'Russell 2000 Futures' },
  { symbol: 'CL=F',  name: 'Crude Oil Futures' },
  { symbol: 'GC=F',  name: 'Gold Futures' },
  { symbol: 'ZB=F',  name: '30-Yr Treasury Bond Futures' },
  { symbol: 'DX=F',  name: 'US Dollar Index Futures' },
  { symbol: '^TYX',  name: '30-Year Treasury Yield' },
];

async function fetchYahooFuture(symbol: string, name: string): Promise<MarketItem | null> {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        cache: 'no-store',
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const meta = data?.chart?.result?.[0]?.meta;
    if (!meta) return null;
    const price = meta.regularMarketPrice || meta.previousClose || meta.chartPreviousClose || 0;
    const prevClose = meta.previousClose || meta.chartPreviousClose || price;
    const change = price - prevClose;
    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;
    if (price <= 0) return null;
    // Yields keep a third decimal so a 6.9 bps move isn't rounded to 7 before
    // the UI formats it.
    const decimals = isYieldSymbol(symbol) ? 3 : 2;
    return {
      symbol,
      name,
      price: +price.toFixed(decimals),
      change: +change.toFixed(decimals),
      changePercent: +changePercent.toFixed(2),
      status: change >= 0 ? 'up' : 'down',
    };
  } catch {
    return null;
  }
}

async function fetchFutures(): Promise<MarketItem[]> {
  const results = await Promise.all(
    FUTURES_SYMBOLS.map(f => fetchYahooFuture(f.symbol, f.name)),
  );
  return results.filter((item): item is MarketItem => item !== null);
}

// ---------------------------------------------------------------------------
// Polygon — stock & index prices (premium)
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
async function fetchPolygonSnapshots(symbols: string[]): Promise<MarketItem[]> {
  if (!POLYGON_API_KEY) return [];
  try {
    const tickerParam = symbols.join(',');
    const res = await fetch(
      `https://api.polygon.io/v3/snapshot?ticker.any_of=${tickerParam}&apiKey=${POLYGON_API_KEY}`,
      { cache: 'no-store' },
    );
    if (!res.ok) {
      console.warn(`[MarketBriefing] Polygon snapshot error: ${res.status}`);
      return [];
    }
    const data = await res.json();
    if (!Array.isArray(data.results)) return [];

    return data.results
      .map((snap: any) => {
        const symbol = snap.ticker as string;
        const price = snap.session?.close ?? snap.session?.price ?? 0;
        const change = snap.session?.change ?? 0;
        const changePercent = snap.session?.change_percent ?? 0;
        if (price <= 0) return null;
        return {
          symbol,
          name: SYMBOL_NAMES[symbol] || symbol,
          price: +price.toFixed(2),
          change: +change.toFixed(2),
          changePercent: +changePercent.toFixed(2),
          status: change >= 0 ? 'up' : 'down',
        } as MarketItem;
      })
      .filter((item: MarketItem | null): item is MarketItem => item !== null);
  } catch (err) {
    console.error('[MarketBriefing] Polygon snapshot error:', err);
    return [];
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// CoinGecko — crypto prices
// ---------------------------------------------------------------------------

async function fetchCoinGeckoPrices(): Promise<MarketItem[]> {
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd&include_24hr_change=true',
      { headers: { Accept: 'application/json' }, cache: 'no-store' },
    );
    if (!res.ok) {
      console.warn(`[MarketBriefing] CoinGecko error: ${res.status}`);
      return [];
    }
    const data = await res.json();
    const items: MarketItem[] = [];
    const coins = [
      { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
      { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
      { id: 'solana', symbol: 'SOL', name: 'Solana' },
    ];
    for (const coin of coins) {
      const d = data[coin.id];
      if (!d?.usd) continue;
      const pctChange = d.usd_24h_change || 0;
      items.push({
        symbol: coin.symbol,
        name: coin.name,
        price: d.usd,
        change: +(d.usd * (pctChange / 100)).toFixed(2),
        changePercent: +pctChange.toFixed(2),
        status: pctChange >= 0 ? 'up' : 'down',
      });
    }
    return items;
  } catch (err) {
    console.error('[MarketBriefing] CoinGecko error:', err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Finnhub — news + economic calendar + earnings
// ---------------------------------------------------------------------------

// Keywords that indicate market/financial relevance (aligned with news screener)
const MARKET_KEYWORDS = [
  // Fed & rates
  'fed', 'fomc', 'federal reserve', 'interest rate', 'rate hike', 'rate cut', 'jerome powell', 'monetary policy',
  // Macro & policy
  'cpi', 'inflation', 'jobs report', 'unemployment', 'gdp', 'non-farm', 'nfp', 'retail sales', 'pmi',
  'ism', 'economic growth', 'tariff', 'fiscal policy', 'regulation', 'trade war', 'sanctions',
  // M&A
  'merger', 'acquisition', 'buyout', 'takeover', 'ipo',
  // Earnings & markets
  'earnings', 'revenue', 'profit', 'quarterly results', 'guidance', 'outlook', 'beats', 'misses',
  'stock', 'shares', 'equit', 'index', 'dow', 'nasdaq', 's&p', 'wall street', 'rally', 'sell-off',
  'bull', 'bear', 'volatility', 'treasury', 'bond', 'yield', 'oil', 'crude', 'gold', 'commodit',
  // AI & tech (market-relevant)
  'nvidia', 'semiconductor', 'chips act', 'ai chip',
  // Crypto
  'bitcoin', 'btc', 'ethereum', 'eth', 'crypto', 'blockchain', 'defi', 'etf',
  'solana', 'stablecoin', 'digital asset', 'clarity act', 'genius act', 'market structure', 'cftc',
];

function isMarketRelevant(article: FinnhubNewsItem): boolean {
  const text = `${article.headline} ${article.summary}`.toLowerCase();
  return MARKET_KEYWORDS.some((kw) => text.includes(kw));
}

async function fetchMarketNews(): Promise<FinnhubNewsItem[]> {
  if (!FINNHUB_API_KEY) return [];
  try {
    // Fetch general + crypto news in parallel (same sources as news screener)
    const [generalRes, cryptoRes] = await Promise.all([
      fetch(
        `https://finnhub.io/api/v1/news?category=general&token=${FINNHUB_API_KEY}`,
        { cache: 'no-store' },
      ),
      fetch(
        `https://finnhub.io/api/v1/news?category=crypto&token=${FINNHUB_API_KEY}`,
        { cache: 'no-store' },
      ),
    ]);

    const articles: FinnhubNewsItem[] = [];
    if (generalRes.ok) {
      const data = await generalRes.json();
      if (Array.isArray(data)) articles.push(...data);
    }
    if (cryptoRes.ok) {
      const data = await cryptoRes.json();
      if (Array.isArray(data)) articles.push(...data);
    }

    // Filter to market-relevant articles only
    const relevant = articles.filter(isMarketRelevant);
    return relevant.slice(0, 25);
  } catch {
    return [];
  }
}

async function fetchEconomicCalendar(): Promise<string[]> {
  if (!FINNHUB_API_KEY) return [];
  try {
    const todayStr = getTodayInEST();
    const endStr = addDays(todayStr, 3);

    const res = await fetch(
      `https://finnhub.io/api/v1/calendar/economic?from=${todayStr}&to=${endStr}&token=${FINNHUB_API_KEY}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return [];
    const data = await res.json();
    const events = data?.economicCalendar ?? [];
    if (!Array.isArray(events)) return [];

    return events
      .filter((e: any) => e.country === 'US' && e.event) // eslint-disable-line @typescript-eslint/no-explicit-any
      .map((e: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const when = finnhubReleaseEt(e);
        const parts = [`${e.event} (${e.country})`];
        if (e.estimate !== null && e.estimate !== undefined) parts.push(`est. ${e.estimate}${e.unit || ''}`);
        if (when.time) parts.push(when.time);
        return `[${eventDateLabel(todayStr, when.date)}] ${parts.join(' — ')}`;
      })
      .slice(0, 15);
  } catch {
    return [];
  }
}

async function fetchUpcomingEarnings(): Promise<string[]> {
  if (!FINNHUB_API_KEY) return [];
  try {
    const todayStr = getTodayInEST();
    const endStr = addDays(todayStr, 3);

    const res = await fetch(
      `https://finnhub.io/api/v1/calendar/earnings?from=${todayStr}&to=${endStr}&token=${FINNHUB_API_KEY}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return [];
    const data = await res.json();
    const earnings = data?.earningsCalendar ?? [];
    if (!Array.isArray(earnings)) return [];

    const notable = new Set([
      'AAPL', 'MSFT', 'GOOGL', 'GOOG', 'AMZN', 'META', 'NVDA', 'TSLA',
      'JPM', 'GS', 'BAC', 'MS', 'V', 'MA', 'AMD', 'INTC', 'QCOM', 'AVGO',
      'NFLX', 'DIS', 'UNH', 'JNJ', 'LLY', 'XOM', 'CVX', 'COST', 'WMT',
      'NKE', 'SBUX', 'CRM', 'ORCL', 'NOW', 'PLTR', 'LULU', 'MU', 'ADBE',
    ]);

    return earnings
      .filter((e: any) => notable.has(e.symbol)) // eslint-disable-line @typescript-eslint/no-explicit-any
      .map((e: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const timing = e.hour === 'bmo' ? 'before open' : e.hour === 'amc' ? 'after close' : '';
        return `[${eventDateLabel(todayStr, e.date)}] ${e.symbol} earnings Q${e.quarter} ${e.year}${timing ? ` (${timing})` : ''}`;
      })
      .slice(0, 10);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// AI briefing generation
// ---------------------------------------------------------------------------

export interface BriefingData {
  date: string;
  generatedAt: string;
  indices: MarketItem[];
  stocks: MarketItem[];
  crypto: MarketItem[];
  futures: MarketItem[];
  cryptoBrief?: CryptoBriefData;
  /** Whole-market pre-market gap scan taken at generation time (15-min delayed). */
  premarketGaps?: PremarketGapResult;
  quote?: { quote: string; author: string };
  aiSummary: {
    marketOverview: string;
    bigMovers: { symbol: string; move: string; reason: string }[];
    newsHighlights: { headline: string; url: string }[];
    upcomingEvents: string[];
    sentiment: 'bullish' | 'bearish' | 'neutral' | 'mixed';
    cryptoWatch?: {
      summary: string;
      regulatory: string;
    };
  };
}

async function generateAIBriefing(
  indices: MarketItem[],
  stocks: MarketItem[],
  crypto: MarketItem[],
  futures: MarketItem[],
  news: FinnhubNewsItem[],
  calendarEvents: string[],
  earningsEvents: string[],
  cryptoBrief: CryptoBriefData,
  premarketGaps: PremarketGapResult | null,
): Promise<BriefingData['aiSummary']> {
  if (!ANTHROPIC_API_KEY) {
    return {
      marketOverview: 'AI summary unavailable — ANTHROPIC_API_KEY not configured.',
      bigMovers: [],
      newsHighlights: news.slice(0, 5).map((n) => ({ headline: n.headline, url: n.url })),
      upcomingEvents: [...calendarEvents.slice(0, 3), ...earningsEvents.slice(0, 2)],
      sentiment: 'neutral',
    };
  }

  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

  const priceContext = [
    '## Futures (overnight)',
    ...futures.map((f) =>
      isYieldSymbol(f.symbol)
        ? `${f.name} (${f.symbol}): ${formatYieldLevel(f.price)} ${formatYieldChangeBps(f.change)}`
        : `${f.name} (${f.symbol}): $${f.price.toFixed(2)} ${f.change >= 0 ? '+' : ''}${f.change} (${f.change >= 0 ? '+' : ''}${f.changePercent}%)`,
    ),
    '',
    '## Index Prices',
    ...indices.map(
      (i) =>
        `${i.name} (${i.symbol}): $${i.price.toFixed(2)} ${i.change >= 0 ? '+' : ''}${i.change} (${i.change >= 0 ? '+' : ''}${i.changePercent}%)`,
    ),
    '',
    '## Key Stocks',
    ...stocks.map(
      (s) =>
        `${s.name} (${s.symbol}): $${s.price.toFixed(2)} ${s.change >= 0 ? '+' : ''}${s.change} (${s.change >= 0 ? '+' : ''}${s.changePercent}%)`,
    ),
    '',
    '## Crypto',
    ...crypto.map(
      (c) =>
        `${c.name} (${c.symbol}): $${c.price.toLocaleString()} ${c.change >= 0 ? '+' : ''}${c.change} (${c.change >= 0 ? '+' : ''}${c.changePercent}%)`,
    ),
  ].join('\n');

  const fmtMover = (m: { name: string; symbol: string; changePct24h: number }) =>
    `${m.name} (${m.symbol}): ${m.changePct24h >= 0 ? '+' : ''}${m.changePct24h.toFixed(1)}% 24h`;
  const cryptoContext = [
    '## Crypto Big Movers (top-250 by market cap, 24h)',
    ...(cryptoBrief.globalLine ? [cryptoBrief.globalLine] : []),
    ...cryptoBrief.gainers.map(fmtMover),
    ...cryptoBrief.losers.map(fmtMover),
    ...(cryptoBrief.trending.length > 0
      ? ['', '## Trending Crypto Searches (retail attention)', cryptoBrief.trending.join(', ')]
      : []),
  ].join('\n');

  const fmtGap = (g: { symbol: string; price: number; gapPercent: number; premarketVolume: number; relativeVolume: number; freeFloat?: number }) =>
    `${g.symbol}: $${g.price.toFixed(2)} ${g.gapPercent >= 0 ? '+' : ''}${g.gapPercent.toFixed(1)}% vs prior close, ` +
    `${formatCompactNumber(g.premarketVolume)} shares so far (${Math.round(g.relativeVolume * 100)}% of a normal day)` +
    (g.freeFloat ? `, float ${formatCompactNumber(g.freeFloat)} shares` : '');
  const gapContext = premarketGaps && (premarketGaps.gainers.length > 0 || premarketGaps.losers.length > 0)
    ? [
        `## Pre-Market Gaps (liquid names, ${premarketGaps.delayedMinutes}-min delayed, filters: ${describeGapParams(premarketGaps.params)})`,
        '### Gapping up',
        ...premarketGaps.gainers.map(fmtGap),
        '### Gapping down',
        ...premarketGaps.losers.map(fmtGap),
      ].join('\n')
    : '';

  const newsContext = news
    .slice(0, 15)
    .map((n, i) => `${i + 1}. [${n.source}] ${n.headline}\n   URL: ${n.url}\n   ${n.summary.slice(0, 200)}`)
    .join('\n');

  const eventsContext = [
    ...(calendarEvents.length > 0
      ? ['## Economic Calendar (next 3 days)', ...calendarEvents]
      : ['## Economic Calendar', 'No upcoming economic events found.']),
    '',
    ...(earningsEvents.length > 0
      ? ['## Upcoming Earnings', ...earningsEvents]
      : []),
  ].join('\n');

  const todayStr = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  });

  let message: Anthropic.Message;
  try {
    message = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 2500,
    messages: [
      {
        role: 'user',
        content: `You are a concise financial market analyst. Today is ${todayStr}.

Given the market data, news, and scheduled events below, produce a structured morning briefing as JSON.

${priceContext}

${gapContext}

${cryptoContext}

## Recent News Headlines
${newsContext}

${eventsContext}

Return ONLY valid JSON with this exact structure:
{
  "marketOverview": "2-3 sentence summary of overall market conditions and overnight moves",
  "bigMovers": [{"symbol": "TICKER", "move": "+X.X%", "reason": "brief reason"}],
  "newsHighlights": [{"headline": "rewritten headline", "url": "original article URL from source"}],
  "upcomingEvents": ["event that could move markets today or this week"],
  "sentiment": "bullish" | "bearish" | "neutral" | "mixed",
  "cryptoWatch": {
    "summary": "1-2 sentences on what is moving in crypto and why (majors + notable movers from the Crypto sections above)",
    "regulatory": "1-2 sentences on crypto regulation developments from today's headlines, with specific attention to the CLARITY Act"
  }
}

Rules:
- bigMovers: 3-5 stocks/assets with the most notable moves. Include the percentage move and a short reason. Prefer names from the Pre-Market Gaps section when one is explained by a headline above; never invent a reason — if none of the headlines explain a gap, say "no headline catalyst found".
- newsHighlights: Top 3-5 headlines that DIRECTLY affect financial markets, stock prices, or the economy (e.g. earnings, Fed policy, trade/tariffs, sector moves, M&A, economic data). Exclude general news, politics, sports, entertainment, or human-interest stories unless they have a clear market impact. Rewrite each headline concisely and include the "url" field copied exactly from the corresponding source article above.
- upcomingEvents: ONLY include events from the Economic Calendar and Upcoming Earnings sections provided above. Do NOT invent or guess at events, speaker schedules, or data releases that are not explicitly listed. If no events are provided, return an empty array. Every entry MUST begin with that event's date label exactly as it appears inside the square brackets, followed by " — " (e.g. "Tue Nov 17 — NVDA earnings Q3 2027 (after close)"). All dates and times are already in US Eastern time; never recompute, reword, or add a weekday or date yourself.
- cryptoWatch.summary: ground it in the Crypto Big Movers / Trending data above; tie moves to news headlines when a connection exists. No hype.
- cryptoWatch.regulatory: context — the CLARITY Act (Digital Asset Market Clarity Act, H.R. 3633) is the US crypto market-structure bill splitting SEC/CFTC jurisdiction; it passed the House in July 2025 and Senate action has been pending since. Related terms in headlines: "market structure bill", "GENIUS Act" (stablecoins, already law), SEC/CFTC digital-asset rulemaking. Report ONLY developments present in today's headlines. If none of today's headlines touch crypto regulation, use exactly: "No new developments today."
- Be specific with numbers. No generic filler.
- Return ONLY valid JSON, no markdown, no preamble.`,
      },
    ],
    });
  } catch (err) {
    // An Anthropic API failure (billing, outage, rate limit) must not kill the
    // briefing — fall back to raw data so the report still ships.
    await reportAiFailure({ feature: 'market-briefing', error: err });
    return {
      marketOverview: 'AI summary unavailable this morning — the sections below show the raw market data, headlines, and events.',
      bigMovers: [],
      newsHighlights: news.slice(0, 5).map((n) => ({ headline: n.headline, url: n.url })),
      upcomingEvents: [...calendarEvents.slice(0, 3), ...earningsEvents.slice(0, 2)],
      sentiment: 'neutral',
    };
  }

  const rawText = message.content[0].type === 'text' ? message.content[0].text : '';

  // Try multiple strategies to extract valid JSON from the AI response
  function tryParseJSON(input: string): Record<string, unknown> | null {
    // 1. Strip markdown code fences
    const stripped = input.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?\s*```\s*$/i, '').trim();
    try { return JSON.parse(stripped); } catch { /* continue */ }

    // 2. Extract the outermost { ... } in case of preamble/trailing text
    const first = stripped.indexOf('{');
    const last = stripped.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try { return JSON.parse(stripped.slice(first, last + 1)); } catch { /* continue */ }
    }

    return null;
  }

  const parsed = tryParseJSON(rawText);
  if (parsed && typeof parsed.marketOverview === 'string') {
    return parsed as BriefingData['aiSummary'];
  }

  console.warn('[MarketBriefing] Failed to parse AI JSON. Raw:', rawText.slice(0, 300));
  return {
    marketOverview: 'AI summary could not be parsed. Please regenerate.',
    bigMovers: [],
    newsHighlights: news.slice(0, 5).map((n) => ({ headline: n.headline, url: n.url })),
    upcomingEvents: [],
    sentiment: 'neutral',
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function GET(request: Request) {
  const startTime = Date.now();

  try {
    const { searchParams } = new URL(request.url);
    const preview = searchParams.get('preview') === 'true';
    const force = searchParams.get('force') === 'true';
    const test = searchParams.get('test') === 'true';

    // DST-proof 8:30 AM ET gate: the cron fires at 12:30 and 13:30 UTC; only
    // the one that lands in the 8 AM ET hour runs. Bail quietly (no
    // activity-log entry) so the off-hour firing leaves no noise.
    if (!force && !preview && !test && etHour() !== BRIEFING_HOUR_ET) {
      return NextResponse.json({
        success: true,
        skipped: 'outside-8am-et-window',
        etHour: etHour(),
        durationMs: Date.now() - startTime,
      });
    }

    console.log('[MarketBriefing] Generating morning market briefing...');

    if (!force && !test && !isMarketOpenToday()) {
      const msg = '🪐 Market is closed today (weekend or holiday). No morning briefing needed.';
      await postToCronResults('Morning Market Briefing', msg, 'market');
      await logToActivityLog('Morning Market Briefing', 'Market closed', 'cron');
      return NextResponse.json({
        success: true,
        data: { marketOpen: false, message: msg },
        durationMs: Date.now() - startTime,
      });
    }

    // Fetch all data in parallel
    const [indices, stocks, crypto, futures, news, calendarEvents, earningsEvents, cryptoBrief, dailyQuote, premarketGaps] = await Promise.all([
      fetchPolygonSnapshots(['SPY', 'QQQ', 'DIA', 'VIX']),
      fetchPolygonSnapshots(['AAPL', 'NVDA', 'MSFT', 'TSLA', 'META', 'AMZN', 'GOOGL']),
      fetchCoinGeckoPrices(),
      fetchFutures(),
      fetchMarketNews(),
      fetchEconomicCalendar(),
      fetchUpcomingEarnings(),
      fetchCryptoBrief(),
      // Same daily motivational quote shown on the dashboard banner
      getDailyQuote().then(r => r.data).catch(() => null),
      // Whole-market pre-market gap scan. A failure here must not sink the
      // briefing — fall through to the cached 6:30 scan below.
      runPremarketGapScan().catch((err) => {
        console.error('[MarketBriefing] Pre-market gap scan failed:', err);
        return null;
      }),
    ]);
    if (premarketGaps) {
      console.log(
        `[MarketBriefing] Pre-market gaps: ${premarketGaps.gainers.length} up / ${premarketGaps.losers.length} down ` +
        `(scanned ${premarketGaps.stats.scanned}, funds excluded ${premarketGaps.stats.skipped.fund} of ${premarketGaps.stats.fundSymbols} listed, ` +
        `passed filters ${premarketGaps.stats.passed}, cap-checked ${premarketGaps.stats.capChecked})`,
      );
    }

    // Generate AI summary
    const aiSummary = await generateAIBriefing(indices, stocks, crypto, futures, news, calendarEvents, earningsEvents, cryptoBrief, premarketGaps);

    const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York' });
    const briefing: BriefingData = {
      date: today,
      generatedAt: new Date().toISOString(),
      indices,
      stocks,
      crypto,
      futures,
      cryptoBrief,
      premarketGaps: premarketGaps ?? undefined,
      quote: dailyQuote ? { quote: dailyQuote.quote, author: dailyQuote.author } : undefined,
      aiSummary,
    };

    // Cache in Redis for the UI (a test run leaves the live cache alone)
    if (!test) {
      const redis = await getRedisClient();
      await redis.set(BRIEFING_CACHE_KEY, JSON.stringify(briefing));
    }

    if (preview) {
      return NextResponse.json({ success: true, data: briefing, durationMs: Date.now() - startTime });
    }

    // Gap list for the email: the fresh whole-market scan, else the cached
    // 6:30 gap-scanner run as a fallback.
    type EmailGap = { symbol: string; gapPercent: number; price?: number; freeFloat?: number };
    let gapData: { gainers: EmailGap[]; losers: EmailGap[] } | undefined;
    let gapMeta: { asOf: string; session: string; delayedMinutes: number; filters: string } | undefined;
    if (premarketGaps && (premarketGaps.gainers.length > 0 || premarketGaps.losers.length > 0)) {
      const pick = (g: PremarketGapResult['gainers'][number]): EmailGap => ({ symbol: g.symbol, gapPercent: g.gapPercent, price: g.price, freeFloat: g.freeFloat });
      gapData = { gainers: premarketGaps.gainers.map(pick), losers: premarketGaps.losers.map(pick) };
      gapMeta = {
        asOf: new Date(premarketGaps.asOf).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET',
        session: premarketGaps.marketSession,
        delayedMinutes: premarketGaps.delayedMinutes,
        filters: describeGapParams(premarketGaps.params),
      };
    } else {
      try {
        const cached = await getCachedGapScanResults() as { data?: { gainers?: unknown[]; losers?: unknown[] } } | null;
        if (cached?.data?.gainers || cached?.data?.losers) {
          gapData = {
            gainers: (cached.data.gainers || []).slice(0, 10).map((g: any) => ({ symbol: g.symbol, gapPercent: g.gapPercent, price: g.price })), // eslint-disable-line @typescript-eslint/no-explicit-any
            losers: (cached.data.losers || []).slice(0, 10).map((l: any) => ({ symbol: l.symbol, gapPercent: l.gapPercent, price: l.price })), // eslint-disable-line @typescript-eslint/no-explicit-any
          };
        }
      } catch (err) {
        console.warn('[MarketBriefing] Could not read cached gap data:', err);
      }
    }

    const subject = () => `Morning Brief — ${briefing.date}`;
    const buildEmail = () => {
      return MarketBriefingEmail({
        date: briefing.date,
        indices: briefing.indices,
        stocks: briefing.stocks,
        crypto: briefing.crypto,
        futures: briefing.futures,
        cryptoBrief: briefing.cryptoBrief,
        quote: briefing.quote,
        aiSummary: briefing.aiSummary,
        gapData,
        gapMeta,
      });
    };

    // Test mode: email only the owner as a sample, touch nothing else.
    if (test) {
      const { OWNER_EMAIL } = await import('@/lib/owner');
      const { sendEmail } = await import('@/lib/email');
      const result = await sendEmail({ to: OWNER_EMAIL, subject: subject(), react: buildEmail() });
      return NextResponse.json({
        success: result.success,
        sentTo: OWNER_EMAIL,
        emailId: result.id,
        error: result.error,
        gaps: premarketGaps
          ? { gainers: premarketGaps.gainers.map((g) => `${g.symbol} ${g.gapPercent}%`), losers: premarketGaps.losers.map((g) => `${g.symbol} ${g.gapPercent}%`), stats: premarketGaps.stats, session: premarketGaps.marketSession }
          : null,
        durationMs: Date.now() - startTime,
      });
    }

    // Post to cron results, activity log, and send combined email
    // Send to users who have EITHER marketBriefing or gapScanner enabled
    const [,, emailResult] = await Promise.all([
      postToCronResults(
        'Morning Market Briefing',
        `${briefing.aiSummary.marketOverview}\n\nSentiment: ${briefing.aiSummary.sentiment}`,
        'market',
      ),
      logToActivityLog(
        'Morning Market Briefing',
        `Generated with ${indices.length} indices, ${stocks.length} stocks, AI summary${gapData ? `, ${gapData.gainers.length + gapData.losers.length} gaps` : ''}`,
        'cron',
      ),
      sendEmailsToSubscribers(['marketBriefing', 'gapScanner'], subject, buildEmail),
    ]);

    if (emailResult.sent > 0) {
      console.log(`[MarketBriefing] Sent ${emailResult.sent} briefing emails`);
    }

    const duration = Date.now() - startTime;
    console.log(`[MarketBriefing] Briefing generated in ${duration}ms`);

    return NextResponse.json({
      success: true,
      data: { indices: indices.length, stocks: stocks.length, crypto: crypto.length, durationMs: duration },
    });
  } catch (error) {
    console.error('[MarketBriefing] Error:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    await logToActivityLog('Morning Market Briefing Failed', errorMessage, 'cron');
    return NextResponse.json(
      { success: false, error: 'Failed to generate market briefing', message: errorMessage },
      { status: 500 },
    );
  }
}
