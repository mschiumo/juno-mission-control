/**
 * Treasury yield indices shown alongside the futures rows in the Morning
 * Market Briefing.
 *
 * Yahoo quotes these CBOE indices directly in percent (5.367 means 5.367%),
 * so they must not be rendered with a dollar sign, and a relative percent
 * change is misleading for a rate. Yield rows show the level as a percentage
 * to three decimals and the day's move in basis points.
 */
export const YIELD_SYMBOLS: ReadonlySet<string> = new Set(['^TYX', '^TNX']);

export function isYieldSymbol(symbol: string): boolean {
  return YIELD_SYMBOLS.has(symbol);
}

/** 5.367 → "5.367%" */
export function formatYieldLevel(level: number): string {
  return `${level.toFixed(3)}%`;
}

/** 0.069 → "+7 bps"; -0.012 → "-1 bps"; 0 → "0 bps" */
export function formatYieldChangeBps(change: number): string {
  const bps = Math.round(change * 100);
  const sign = bps > 0 ? '+' : '';
  return `${sign}${bps} bps`;
}

/** Strip Yahoo decorations for display: "ES=F" → "ES", "^TYX" → "TYX". */
export function displayMarketSymbol(symbol: string): string {
  return symbol.replace(/^\^/, '').replace(/=F$/, '');
}
