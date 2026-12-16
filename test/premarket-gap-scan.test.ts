import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREMARKET_GAP_PARAMS,
  applyMarketCapFilter,
  attachFreeFloat,
  capDropReason,
  describeGapParams,
  passesCapFilter,
  rankGapCandidates,
  resolveSessionVolume,
  resolveSnapshotPrice,
  tickerLine,
  type GapCandidate,
  type TickerDetails,
} from '@/lib/premarket-gap-scan';
import { processGaps, type PolygonSnapshot } from '@/lib/gap-scanner-polygon';

/** A snapshot as Massive serves it during pre-market: day bar zeroed, no lastTrade, minute bar live. */
function premarketSnap(
  ticker: string,
  opts: { prevClose: number; minClose: number; av: number; prevVol?: number },
): PolygonSnapshot {
  return {
    ticker,
    day: { c: 0, h: 0, l: 0, o: 0, v: 0, vw: 0 },
    prevDay: { c: opts.prevClose, h: 0, l: 0, o: 0, v: opts.prevVol ?? 0, vw: 0 },
    min: { c: opts.minClose, av: opts.av, t: 1 },
  };
}

const P = DEFAULT_PREMARKET_GAP_PARAMS;

describe('snapshot field resolution', () => {
  it('uses the minute bar when the day bar is zero and there is no last trade', () => {
    const s = premarketSnap('NVDA', { prevClose: 100, minClose: 107, av: 250_000 });
    expect(resolveSnapshotPrice(s)).toBe(107);
    expect(resolveSessionVolume(s)).toBe(250_000);
  });

  it('prefers the last trade when the plan provides one', () => {
    const s = { ...premarketSnap('NVDA', { prevClose: 100, minClose: 107, av: 1 }), lastTrade: { p: 108 } };
    expect(resolveSnapshotPrice(s)).toBe(108);
  });

  it('after the open, takes the larger of min.av and day.v', () => {
    const s = premarketSnap('NVDA', { prevClose: 100, minClose: 107, av: 50 });
    s.day = { c: 106, h: 0, l: 0, o: 0, v: 900_000, vw: 0 };
    expect(resolveSessionVolume(s)).toBe(900_000);
  });
});

describe('rankGapCandidates', () => {
  const avg = { UPA: 3_000_000, UPB: 5_000_000, DNA: 2_500_000, THIN: 500_000, SMALL: 4_000_000, FLAT: 9_000_000, PRICY: 4_000_000 };

  const snaps: PolygonSnapshot[] = [
    premarketSnap('UPA', { prevClose: 20, minClose: 22, av: 300_000 }),           // +10%
    premarketSnap('UPB', { prevClose: 50, minClose: 53, av: 150_000 }),           // +6%
    premarketSnap('DNA', { prevClose: 40, minClose: 36, av: 400_000 }),           // -10%
    premarketSnap('THIN', { prevClose: 10, minClose: 12, av: 500_000 }),          // avg vol too low
    premarketSnap('SMALL', { prevClose: 10, minClose: 12, av: 10_000 }),          // pre-market vol too low
    premarketSnap('FLAT', { prevClose: 100, minClose: 102, av: 1_000_000 }),      // gap too small
    premarketSnap('PRICY', { prevClose: 600, minClose: 660, av: 200_000 }),       // above max price
    premarketSnap('SPY', { prevClose: 500, minClose: 560, av: 9_000_000 }),       // ETF
    premarketSnap('BRK.B', { prevClose: 400, minClose: 440, av: 9_000_000 }),     // non-plain symbol
    premarketSnap('NOAVG', { prevClose: 20, minClose: 24, av: 500_000 }),         // not in avg map
  ];

  it('applies every floor and ranks each side by gap size', () => {
    const r = rankGapCandidates(snaps, P, avg);
    expect(r.gainers.map((g) => g.symbol)).toEqual(['UPA', 'UPB']);
    expect(r.losers.map((l) => l.symbol)).toEqual(['DNA']);
    expect(r.stats.scanned).toBe(snaps.length);
    expect(r.stats.passed).toBe(3);
    expect(r.stats.skipped).toEqual({ symbol: 2, fund: 0, price: 1, noAvgVolume: 1, avgVolume: 1, volume: 1, dollarVolume: 0, gap: 1 });
    expect(r.stats.avgVolumeSource).toBe('avg_vol:map');
    expect(r.stats.fundSymbols).toBe(0);
  });

  it('drops anything on the fund exclusion list before ranking', () => {
    const r = rankGapCandidates(snaps, P, avg, new Set(['UPA', 'SOXL']));
    expect(r.gainers.map((g) => g.symbol)).toEqual(['UPB']);
    expect(r.stats.skipped.fund).toBe(1);
    expect(r.stats.fundSymbols).toBe(2);
  });

  it('fills in derived fields', () => {
    const [upa] = rankGapCandidates(snaps, P, avg).gainers;
    expect(upa).toMatchObject({
      price: 22,
      previousClose: 20,
      gapPercent: 10,
      premarketVolume: 300_000,
      premarketDollarVolume: 6_600_000,
      avgDailyVolume: 3_000_000,
      relativeVolume: 0.1,
    });
  });

  it('keeps sub-$5 names when there is no price floor', () => {
    const penny = premarketSnap('TMC', { prevClose: 1.7, minClose: 1.87, av: 775_000 });
    const r = rankGapCandidates([penny], P, { TMC: 5_770_000 });
    expect(r.gainers.map((g) => g.symbol)).toEqual(['TMC']);
  });

  it('enforces the dollar-volume floor separately from the share floor', () => {
    const cheap = premarketSnap('CHEAP', { prevClose: 5, minClose: 5.5, av: 40_000 }); // $220k
    const r = rankGapCandidates([cheap], P, { CHEAP: 3_000_000 });
    expect(r.gainers).toHaveLength(0);
    expect(r.stats.skipped.dollarVolume).toBe(1);
  });

  it('falls back to prior-day volume when the average map is missing', () => {
    const s = premarketSnap('UPA', { prevClose: 20, minClose: 22, av: 300_000, prevVol: 2_500_000 });
    const r = rankGapCandidates([s], P, null);
    expect(r.gainers).toHaveLength(1);
    expect(r.gainers[0].avgDailyVolume).toBe(2_500_000);
    expect(r.stats.avgVolumeSource).toBe('prevDay');
  });
});

describe('market-cap filter', () => {
  it('capDropReason names why a finalist is excluded', () => {
    expect(capDropReason({ marketCap: 1e9, type: 'ETF' }, 50e6)).toBe('type');
    expect(capDropReason({ marketCap: 1e6, type: 'CS' }, 50e6)).toBe('cap');
    expect(capDropReason({ type: 'CS' }, 50e6)).toBe('missing');
    expect(capDropReason({ marketCap: 1e9, type: 'CS', active: false }, 50e6)).toBe('inactive');
    expect(capDropReason({ marketCap: 1e9, type: 'CS' }, 50e6)).toBeNull();
  });

  it('passesCapFilter needs an active common stock or ADR at or above the floor', () => {
    expect(passesCapFilter({ marketCap: 60e6, type: 'CS', active: true }, 50e6)).toBe(true);
    expect(passesCapFilter({ marketCap: 60e6, type: 'ADRC' }, 50e6)).toBe(true);
    expect(passesCapFilter({ marketCap: 49e6, type: 'CS' }, 50e6)).toBe(false);
    expect(passesCapFilter({ marketCap: 60e6, type: 'ETF' }, 50e6)).toBe(false);
    expect(passesCapFilter({ marketCap: 60e6, type: 'CS', active: false }, 50e6)).toBe(false);
    expect(passesCapFilter({ type: 'CS' }, 50e6)).toBe(false);
    expect(passesCapFilter(undefined, 50e6)).toBe(false);
  });

  const cand = (symbol: string, gapPercent: number): GapCandidate => ({
    symbol, gapPercent, price: 10, previousClose: 9, premarketVolume: 1, premarketDollarVolume: 1, avgDailyVolume: 1, relativeVolume: 1,
  });

  it('keeps the first perSide survivors in rank order, within the lookup budget', async () => {
    const ranked = Array.from({ length: 12 }, (_, i) => cand(`S${i}`, 20 - i));
    const caps: Record<string, TickerDetails> = Object.fromEntries(
      ranked.map((c, i) => [c.symbol, { marketCap: i % 3 === 0 ? 10e6 : 100e6, type: 'CS', active: true }]),
    );
    const looked: string[] = [];
    const r = await applyMarketCapFilter(ranked, 'gainer', { ...P, perSide: 3, capLookupBudgetPerSide: 8 }, async (s) => {
      looked.push(s);
      return caps[s];
    });
    expect(looked).toHaveLength(8);
    expect(r.kept.map((k) => k.symbol)).toEqual(['S1', 'S2', 'S4']);
    expect(r.kept.every((k) => k.status === 'gainer' && k.marketCap === 100e6)).toBe(true);
    expect(r.checked).toBe(8);
    expect(r.dropped).toEqual({ type: 0, cap: 2, missing: 0, inactive: 0 });
  });

  it('drops a name whose lookup fails and counts it', async () => {
    const ranked = [cand('OK', 9), cand('BAD', 8)];
    const r = await applyMarketCapFilter(ranked, 'loser', P, async (s) => {
      if (s === 'BAD') throw new Error('503');
      return { marketCap: 1e9, type: 'CS', active: true };
    });
    expect(r.kept.map((k) => k.symbol)).toEqual(['OK']);
    expect(r.failed).toBe(1);
    expect(r.dropped).toEqual({ type: 0, cap: 0, missing: 1, inactive: 0 });
  });
});

describe('attachFreeFloat', () => {
  it('copies float figures onto matching finalists and leaves the rest untouched', () => {
    const base = { price: 10, previousClose: 9, gapPercent: 11, premarketVolume: 1, premarketDollarVolume: 1, avgDailyVolume: 1, relativeVolume: 1, marketCap: 1e9, status: 'gainer' as const };
    const out = attachFreeFloat(
      [{ ...base, symbol: 'XENE' }, { ...base, symbol: 'NOFL' }],
      new Map([['XENE', { freeFloat: 96_539_883, freeFloatPercent: 99.9, effectiveDate: '2026-11-16' }]]),
    );
    expect(out[0]).toMatchObject({ symbol: 'XENE', freeFloat: 96_539_883, freeFloatPercent: 99.9, floatAsOf: '2026-11-16' });
    expect(out[1].freeFloat).toBeUndefined();
    expect(out).toHaveLength(2);
  });
});

describe('formatting', () => {
  it('tickerLine is space-separated for the watchlist bulk import', () => {
    expect(tickerLine([{ symbol: 'NVDA' }, { symbol: 'TSLA' }])).toBe('NVDA TSLA');
  });

  it('describeGapParams shows a price range when a floor is set', () => {
    expect(describeGapParams({ ...P, minPrice: 5 })).toContain('$5–$500');
  });

  it('describeGapParams summarises the owner thresholds', () => {
    expect(describeGapParams(P)).toBe(
      'gap ≥ 5% · pre-market vol ≥ 25K · $ vol ≥ $250K · 90-day avg vol ≥ 1.0M · ≤ $500 · cap ≥ $50.0M',
    );
  });
});

describe('gap-scanner processGaps in pre-market', () => {
  it('reads the minute bar instead of dropping every zeroed day bar', () => {
    const snaps = [premarketSnap('UPA', { prevClose: 20, minClose: 22, av: 300_000, prevVol: 2_000_000 })];
    const r = processGaps(snaps, { minGapPercent: 5, minVolume: 1_000_000, minPrice: 1, maxPrice: 1000, isPreMarket: true });
    expect(r.gainers.map((g) => g.symbol)).toEqual(['UPA']);
    expect(r.gainers[0]).toMatchObject({ price: 22, previousClose: 20, gapPercent: 10, volume: 300_000 });
  });
});
