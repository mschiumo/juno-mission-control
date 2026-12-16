/**
 * Crypto data for the Morning Market Briefing email — big movers among
 * established coins (CoinGecko top-250) and trending searches (retail-attention
 * proxy). All free-tier, no keys. (Memecoin movers were removed Dec 2026.)
 *
 * Self-contained on purpose: the crypto screener/trader feature (PR #417) has
 * richer infrastructure, but the daily email must not depend on an unmerged
 * branch or on that feature's Redis cache being warm at 8:30 AM.
 */

export interface CryptoMover {
  symbol: string;
  name: string;
  priceUsd: number;
  changePct24h: number;
  marketCapUsd: number;
}

export interface CryptoBriefData {
  /** Top-250 coins by market cap with the largest 24h moves (mcap ≥ $100M). */
  gainers: CryptoMover[];
  losers: CryptoMover[];
  /** CoinGecko trending searches — what retail is looking at right now. */
  trending: string[];
  /** One-line market context: total mcap 24h change + BTC dominance. */
  globalLine: string | null;
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.warn(`[CryptoBrief] ${res.status} for ${url}`);
      return null;
    }
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`[CryptoBrief] fetch failed for ${url}:`, err);
    return null;
  }
}

interface CoinGeckoMarket {
  symbol: string;
  name: string;
  current_price: number;
  market_cap: number;
  price_change_percentage_24h: number | null;
}

async function fetchTopMovers(): Promise<{ gainers: CryptoMover[]; losers: CryptoMover[] }> {
  const markets = await fetchJson<CoinGeckoMarket[]>(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h',
  );
  if (!markets) return { gainers: [], losers: [] };

  const movers: CryptoMover[] = markets
    // $100M mcap floor keeps this to coins that matter; stablecoins don't move.
    .filter((m) => m.market_cap >= 100_000_000 && m.price_change_percentage_24h !== null)
    .map((m) => ({
      symbol: m.symbol.toUpperCase(),
      name: m.name,
      priceUsd: m.current_price,
      changePct24h: m.price_change_percentage_24h as number,
      marketCapUsd: m.market_cap,
    }));

  const sorted = [...movers].sort((a, b) => b.changePct24h - a.changePct24h);
  return {
    gainers: sorted.slice(0, 5).filter((m) => m.changePct24h > 2),
    losers: sorted.slice(-5).reverse().filter((m) => m.changePct24h < -2),
  };
}

async function fetchTrending(): Promise<string[]> {
  const data = await fetchJson<{ coins?: { item?: { symbol?: string; name?: string } }[] }>(
    'https://api.coingecko.com/api/v3/search/trending',
  );
  return (data?.coins ?? [])
    .map((c) => (c.item?.symbol ? `${c.item.name} (${c.item.symbol.toUpperCase()})` : null))
    .filter((s): s is string => !!s)
    .slice(0, 7);
}

async function fetchGlobalLine(): Promise<string | null> {
  const data = await fetchJson<{
    data?: { market_cap_change_percentage_24h_usd?: number; market_cap_percentage?: { btc?: number } };
  }>('https://api.coingecko.com/api/v3/global');
  const change = data?.data?.market_cap_change_percentage_24h_usd;
  const btcDom = data?.data?.market_cap_percentage?.btc;
  if (change === undefined || change === null) return null;
  const parts = [`Total crypto market cap ${change >= 0 ? '+' : ''}${change.toFixed(1)}% (24h)`];
  if (btcDom) parts.push(`BTC dominance ${btcDom.toFixed(1)}%`);
  return parts.join(' · ');
}

/** Fetch everything in parallel; every part degrades to empty on failure. */
export async function fetchCryptoBrief(): Promise<CryptoBriefData> {
  const [movers, trending, globalLine] = await Promise.all([
    fetchTopMovers(),
    fetchTrending(),
    fetchGlobalLine(),
  ]);
  return { ...movers, trending, globalLine };
}
