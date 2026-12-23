/**
 * Pure helpers that turn stored Threads rows into what the Overview shows.
 * No Redis, no server imports — shared by the metrics route and the client.
 */

import type { ThreadsDaily, ThreadsMediaRecord } from '@/lib/db/content-threads';

export interface ThreadsSummary {
  followers: number | null;
  followersDelta7d: number | null;
  views7d: number;
  views7dPrev: number;
  likes7d: number;
  replies7d: number;
  reposts7d: number;
  quotes7d: number;
  /** likes + replies + reposts + quotes. */
  interactions7d: number;
  interactions7dPrev: number;
  clicks7d: number;
  clicks7dPrev: number;
  window: { from: string | null; to: string | null };
}

const hasInsights = (r: ThreadsDaily) =>
  typeof r.views === 'number' || typeof r.likes === 'number' || typeof r.replies === 'number' || typeof r.reposts === 'number';

function sum(rows: ThreadsDaily[], pick: (r: ThreadsDaily) => number | undefined): number {
  return rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0);
}

const interactions = (r: ThreadsDaily) => (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0) + (r.quotes ?? 0);

export function summarizeThreads(daily: ThreadsDaily[]): ThreadsSummary {
  const rows = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  const withInsights = rows.filter(hasInsights);
  const last7 = withInsights.slice(-7);
  const prev7 = withInsights.slice(-14, -7);

  const withFollowers = rows.filter((r) => typeof r.followers === 'number');
  const latest = withFollowers[withFollowers.length - 1];
  const weekAgo = withFollowers[withFollowers.length - 8] ?? withFollowers[0];
  const followers = latest?.followers ?? null;
  const followersDelta7d = latest && weekAgo && latest !== weekAgo ? (latest.followers ?? 0) - (weekAgo.followers ?? 0) : null;

  return {
    followers,
    followersDelta7d,
    views7d: sum(last7, (r) => r.views),
    views7dPrev: sum(prev7, (r) => r.views),
    likes7d: sum(last7, (r) => r.likes),
    replies7d: sum(last7, (r) => r.replies),
    reposts7d: sum(last7, (r) => r.reposts),
    quotes7d: sum(last7, (r) => r.quotes),
    interactions7d: sum(last7, interactions),
    interactions7dPrev: sum(prev7, interactions),
    clicks7d: sum(last7, (r) => r.clicks),
    clicks7dPrev: sum(prev7, (r) => r.clicks),
    window: { from: last7[0]?.date ?? null, to: last7[last7.length - 1]?.date ?? null },
  };
}

/** Score: views, else likes + replies + reposts. Reposts of others are left out. */
export function rankThreadsMedia(media: ThreadsMediaRecord[], limit = 5): ThreadsMediaRecord[] {
  const score = (m: ThreadsMediaRecord) =>
    m.insights?.views ?? (m.insights?.likes ?? 0) + (m.insights?.replies ?? 0) + (m.insights?.reposts ?? 0);
  return [...media]
    .filter((m) => m.mediaType !== 'REPOST_FACADE')
    .sort((a, b) => score(b) - score(a))
    .slice(0, limit);
}

/** First line of a post, trimmed for a list row. */
export function threadTitle(m: Pick<ThreadsMediaRecord, 'text' | 'mediaType'>): string {
  const line = (m.text ?? '').split('\n').find((l) => l.trim().length > 0)?.trim();
  if (line) return line.length > 90 ? `${line.slice(0, 87)}…` : line;
  return m.mediaType === 'VIDEO' ? 'Video' : m.mediaType === 'IMAGE' ? 'Image' : m.mediaType === 'CAROUSEL_ALBUM' ? 'Carousel' : 'Post';
}
