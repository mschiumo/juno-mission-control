/**
 * MJSWrites (mjswrites.com) numbers for the Content tab, derived from the
 * usage-analytics summary the Analytics tab already computes. Pure: no Redis,
 * so it can be unit-tested and shared with the client bundle.
 *
 * The blog has no "followers": its audience figure is unique visitors. The
 * 7-day windows are the last 7 *complete-or-current* UTC days in the summary
 * versus the 7 before them, same shape as the Instagram summary so the two
 * sit side by side in the Overview without ever being summed.
 */

import type { UsageDay, UsageSummary } from '@/lib/db/usage-analytics';

export interface MjswritesSummary {
  /** Unique visitors across the whole window (set union, not a sum). */
  rangeVisitors: number;
  rangeViews: number;
  rangeClicks: number;
  views7d: number;
  views7dPrev: number;
  /** Sum of each day's unique visitors (a visitor on two days counts twice). */
  visitors7d: number;
  visitors7dPrev: number;
  clicks7d: number;
  clicks7dPrev: number;
  window: { from: string | null; to: string | null };
}

export interface MjswritesTopPage {
  page: string;
  views: number;
  /** Absolute link to the page on the blog. */
  url: string;
}

export const MJSWRITES_ORIGIN = 'https://mjswrites.com';

function sum(days: UsageDay[], pick: (d: UsageDay) => number): number {
  return days.reduce((acc, d) => acc + (pick(d) || 0), 0);
}

export function summarizeMjswrites(summary: Pick<UsageSummary, 'days' | 'rangeViews' | 'rangeVisitors' | 'rangeClicks'>): MjswritesSummary {
  const days = [...summary.days].sort((a, b) => a.date.localeCompare(b.date));
  const last7 = days.slice(-7);
  const prev7 = days.slice(-14, -7);
  return {
    rangeVisitors: summary.rangeVisitors,
    rangeViews: summary.rangeViews,
    rangeClicks: summary.rangeClicks ?? 0,
    views7d: sum(last7, (d) => d.views),
    views7dPrev: sum(prev7, (d) => d.views),
    visitors7d: sum(last7, (d) => d.visitors),
    visitors7dPrev: sum(prev7, (d) => d.visitors),
    clicks7d: sum(last7, (d) => d.clicks),
    clicks7dPrev: sum(prev7, (d) => d.clicks),
    window: { from: last7[0]?.date ?? null, to: last7[last7.length - 1]?.date ?? null },
  };
}

/** Human title for a tracked blog path: "/poems/what-the-river-keeps" → "What the river keeps". */
export function pageTitle(page: string): string {
  const clean = page.split('?')[0].replace(/\/+$/, '');
  if (!clean || clean === '/') return 'Home';
  const slug = clean.split('/').pop() ?? clean;
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : clean;
}

export function rankMjswritesPages(pages: { page: string; views: number }[], limit = 5): MjswritesTopPage[] {
  return [...pages]
    .sort((a, b) => b.views - a.views)
    .slice(0, limit)
    .map((p) => ({ ...p, url: `${MJSWRITES_ORIGIN}${p.page.startsWith('/') ? p.page : `/${p.page}`}` }));
}
