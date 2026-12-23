'use client';

import { useMemo } from 'react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import type { InstagramDaily } from '@/lib/db/content-instagram';
import { ChartLegend, DailyAreaChart, type ChartSeries } from './live';

const IG = PLATFORM_BY_ID.instagram;

export const INSTAGRAM_SERIES: ChartSeries[] = [
  { key: 'views', label: 'Views', color: IG.color, fill: 0.35 },
  { key: 'reach', label: 'Reach', color: '#FF8C38', fill: 0.25, strokeWidth: 1.5 },
];

/**
 * Daily views + reach for Instagram. Shared by the Instagram-scoped overview
 * and the all-platforms overview, so both read the same series the same way.
 */
export default function InstagramReachChart({ daily, height = 260, emptyNote }: { daily: InstagramDaily[]; height?: number; emptyNote?: string }) {
  const rows = useMemo(
    () =>
      daily
        .filter((r) => typeof r.views === 'number' || typeof r.reach === 'number')
        .map((r) => ({ date: r.date, views: r.views ?? 0, reach: r.reach ?? 0 })),
    [daily],
  );
  return (
    <DailyAreaChart
      rows={rows}
      series={INSTAGRAM_SERIES}
      height={height}
      gradientPrefix="ig"
      emptyNote={emptyNote ?? 'Daily insights appear after the first full day of data (Meta reports a day up to 48h late).'}
    />
  );
}

export function InstagramChartLegend({ windowFrom, windowTo }: { windowFrom?: string | null; windowTo?: string | null }) {
  return <ChartLegend series={INSTAGRAM_SERIES} windowFrom={windowFrom} windowTo={windowTo} />;
}
