import { describe, it, expect } from 'vitest';
import { mergeDayHistory, buildAlertsPayload } from '@/lib/intraday-alerts';
import type { IntradayAlert, IntradayAlertSnapshot } from '@/types/intraday-alerts';

const DATE = '11/30/2026';

function alert(symbol: string, over: Partial<IntradayAlert> = {}): IntradayAlert {
  return {
    symbol,
    name: symbol,
    direction: 'up',
    windowHours: 1,
    windowLabel: '1H',
    movePercent: 6,
    price: 10,
    volume: 2_000_000,
    marketCap: 1e9,
    score: 50,
    isNew: true,
    triggeredWindows: [1],
    ...over,
  };
}

function snap(generatedAt: string, alerts: IntradayAlert[], tradingDate = DATE): IntradayAlertSnapshot {
  return { generatedAt, tradingDate, marketSession: 'market-open', eligibleWindows: [1], alerts, scanned: 100 };
}

const T1 = '2026-11-30T15:30:00.000Z'; // 10:30 ET
const T2 = '2026-11-30T16:00:00.000Z'; // 11:00 ET
const T3 = '2026-11-30T16:30:00.000Z'; // 11:30 ET

describe('mergeDayHistory', () => {
  it('starts a fresh log from the first scan', () => {
    const h = mergeDayHistory(null, snap(T1, [alert('AAA'), alert('BBB')]));
    expect(h.tradingDate).toBe(DATE);
    expect(h.updatedAt).toBe(T1);
    expect(h.entries.map((e) => e.symbol)).toEqual(['AAA', 'BBB']);
    expect(h.entries[0]).toMatchObject({ firstSeenAt: T1, lastSeenAt: T1, hits: 1 });
  });

  it('keeps earlier tickers when a later scan no longer contains them', () => {
    const h1 = mergeDayHistory(null, snap(T1, [alert('AAA'), alert('BBB')]));
    const h2 = mergeDayHistory(h1, snap(T2, [alert('CCC')]));
    expect(h2.entries.map((e) => e.symbol).sort()).toEqual(['AAA', 'BBB', 'CCC']);
    expect(h2.entries.find((e) => e.symbol === 'AAA')).toMatchObject({ firstSeenAt: T1, lastSeenAt: T1, hits: 1 });
  });

  it('refreshes data and bumps hits for a repeat ticker, preserving first-seen', () => {
    const h1 = mergeDayHistory(null, snap(T1, [alert('AAA', { price: 10, movePercent: 6, score: 50 })]));
    const h2 = mergeDayHistory(h1, snap(T2, [alert('AAA', { price: 12, movePercent: 9, score: 70, isNew: false })]));
    const aaa = h2.entries.find((e) => e.symbol === 'AAA')!;
    expect(aaa).toMatchObject({ price: 12, movePercent: 9, score: 70, firstSeenAt: T1, lastSeenAt: T2, hits: 2 });
    expect(h2.entries).toHaveLength(1);
  });

  it('discards a log from a different trading date', () => {
    const stale = mergeDayHistory(null, snap(T1, [alert('OLD')], '11/27/2026'));
    const h = mergeDayHistory(stale, snap(T2, [alert('AAA')]));
    expect(h.entries.map((e) => e.symbol)).toEqual(['AAA']);
  });

  it('leaves the log unchanged on an empty scan (other than updatedAt)', () => {
    const h1 = mergeDayHistory(null, snap(T1, [alert('AAA')]));
    const h2 = mergeDayHistory(h1, snap(T2, []));
    expect(h2.entries).toEqual(h1.entries);
    expect(h2.updatedAt).toBe(T2);
  });
});

describe('buildAlertsPayload', () => {
  it('splits the day into latest-scan rows and earlier rows', () => {
    const h1 = mergeDayHistory(null, snap(T1, [alert('AAA'), alert('BBB')]));
    const h2 = mergeDayHistory(h1, snap(T2, [alert('CCC'), alert('AAA', { isNew: false })]));
    const latest = snap(T3, [alert('DDD'), alert('CCC', { isNew: false, score: 80 })]);
    const h3 = mergeDayHistory(h2, latest);

    const p = buildAlertsPayload(DATE, latest, h3);
    // Latest keeps rank order from the snapshot and is enriched from history.
    expect(p.latest.map((r) => r.symbol)).toEqual(['DDD', 'CCC']);
    expect(p.latest[1]).toMatchObject({ firstSeenAt: T2, lastSeenAt: T3, hits: 2, score: 80 });
    expect(p.latest[0]).toMatchObject({ firstSeenAt: T3, hits: 1 });
    // Earlier = everything else, most recently seen first.
    expect(p.earlier.map((r) => r.symbol)).toEqual(['AAA', 'BBB']);
    expect(p.earlier[0]).toMatchObject({ firstSeenAt: T1, lastSeenAt: T2, hits: 2 });
    expect(p.scan?.generatedAt).toBe(T3);
  });

  it('still returns earlier rows once the latest snapshot has expired', () => {
    const h = mergeDayHistory(null, snap(T1, [alert('AAA')]));
    const p = buildAlertsPayload(DATE, null, h);
    expect(p.scan).toBeNull();
    expect(p.latest).toEqual([]);
    expect(p.earlier.map((r) => r.symbol)).toEqual(['AAA']);
  });

  it('synthesizes history fields for a latest snapshot with no day log yet', () => {
    const latest = snap(T1, [alert('AAA')]);
    const p = buildAlertsPayload(DATE, latest, null);
    expect(p.latest[0]).toMatchObject({ symbol: 'AAA', firstSeenAt: T1, lastSeenAt: T1, hits: 1 });
    expect(p.earlier).toEqual([]);
  });

  it('ignores a snapshot and log from another trading date', () => {
    const h = mergeDayHistory(null, snap(T1, [alert('AAA')], '11/27/2026'));
    const p = buildAlertsPayload(DATE, snap(T1, [alert('BBB')], '11/27/2026'), h);
    expect(p.latest).toEqual([]);
    expect(p.earlier).toEqual([]);
  });
});
