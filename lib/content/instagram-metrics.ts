/**
 * Pure helpers that turn stored Instagram rows into what the Overview shows.
 * No Redis, no server imports — shared by the metrics route and the client.
 */

import type { InstagramDaily, InstagramMediaRecord } from '@/lib/db/content-instagram';

export interface InstagramSummary {
  followers: number | null;
  /** Follower change over the last 7 rows that carry a follower count. */
  followersDelta7d: number | null;
  views7d: number;
  views7dPrev: number;
  reach7d: number;
  reach7dPrev: number;
  profileViews7d: number;
  interactions7d: number;
  /** website_clicks + profile_links_taps. */
  clicks7d: number;
  clicks7dPrev: number;
  /** Date keys that fed the 7-day window (for the "as of" footnote). */
  window: { from: string | null; to: string | null };
}

function sum(rows: InstagramDaily[], pick: (r: InstagramDaily) => number | undefined): number {
  return rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0);
}

/**
 * Seven-day totals over the most recent rows that have insight data, plus the
 * seven before them for the delta. Today's row usually has only the follower
 * snapshot (insights lag), so the window is built from rows with `reach`.
 */
export function summarizeInstagram(daily: InstagramDaily[]): InstagramSummary {
  const withInsights = daily.filter((r) => typeof r.reach === 'number' || typeof r.views === 'number');
  const last7 = withInsights.slice(-7);
  const prev7 = withInsights.slice(-14, -7);

  const withFollowers = daily.filter((r) => typeof r.followers === 'number');
  const latest = withFollowers[withFollowers.length - 1];
  const weekAgo = withFollowers.length > 7 ? withFollowers[withFollowers.length - 8] : withFollowers[0];

  return {
    followers: latest?.followers ?? null,
    followersDelta7d: latest && weekAgo && latest !== weekAgo ? (latest.followers ?? 0) - (weekAgo.followers ?? 0) : null,
    views7d: sum(last7, (r) => r.views),
    views7dPrev: sum(prev7, (r) => r.views),
    reach7d: sum(last7, (r) => r.reach),
    reach7dPrev: sum(prev7, (r) => r.reach),
    profileViews7d: sum(last7, (r) => r.profile_views),
    interactions7d: sum(last7, (r) => r.total_interactions),
    clicks7d: sum(last7, (r) => (r.website_clicks ?? 0) + (r.profile_links_taps ?? 0)),
    clicks7dPrev: sum(prev7, (r) => (r.website_clicks ?? 0) + (r.profile_links_taps ?? 0)),
    window: { from: last7[0]?.date ?? null, to: last7[last7.length - 1]?.date ?? null },
  };
}

/** Posts ranked by views (fallback reach, then likes+comments) for "Top content". */
export function rankInstagramMedia(media: InstagramMediaRecord[], limit = 5): InstagramMediaRecord[] {
  const score = (m: InstagramMediaRecord) => m.insights?.views ?? m.insights?.reach ?? m.likeCount + m.commentsCount;
  return [...media].sort((a, b) => score(b) - score(a)).slice(0, limit);
}

export function formatCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-US', { notation: n >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);
}

export function pctChange(now: number, prev: number): number | null {
  if (!prev) return null;
  return ((now - prev) / prev) * 100;
}
