/**
 * Pure helpers that turn stored TikTok rows into what the Overview shows.
 * No Redis, no server imports — shared by the metrics route and the client.
 *
 * TikTok's Display API exposes lifetime totals only (no per-day insights), so
 * every "7d" figure here is the growth between two daily snapshots. Until a
 * snapshot that old exists the figure is null and the UI shows "—" rather
 * than a misleading zero. What is available from day one: followers, total
 * likes, video count, and the views on videos posted in the last 30 days.
 */

import type { TikTokDaily, TikTokVideoRecord } from '@/lib/db/content-tiktok';

export interface TikTokSummary {
  followers: number | null;
  followersDelta7d: number | null;
  likesTotal: number | null;
  likesDelta7d: number | null;
  videoCount: number | null;
  /** Videos posted in the last 30 days and the views they hold now. */
  videosPosted30d: number;
  views30dPosted: number;
  /** Growth in total video views over the last 7 days / the 7 before. */
  views7d: number | null;
  views7dPrev: number | null;
  /** Growth in likes + comments + shares over the same windows. */
  interactions7d: number | null;
  interactions7dPrev: number | null;
  likesGained7d: number | null;
  commentsGained7d: number | null;
  sharesGained7d: number | null;
  /** Dates of the snapshots the 7d growth was read between. */
  window: { from: string | null; to: string | null };
  snapshots: number;
}

type NumKey = 'followers' | 'likesTotal' | 'videoViews' | 'videoLikes' | 'videoComments' | 'videoShares';

function shiftIsoDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Latest row dated on or before `date` that carries `key`. */
function rowAtOrBefore(rows: TikTokDaily[], date: string, key: NumKey): TikTokDaily | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.date <= date && typeof r[key] === 'number') return r;
  }
  return null;
}

/** value(latest) − value(snapshot `days` before it); null without two distinct snapshots. */
function growth(rows: TikTokDaily[], key: NumKey, endDate: string, days: number): number | null {
  const end = rowAtOrBefore(rows, endDate, key);
  if (!end) return null;
  const start = rowAtOrBefore(rows, shiftIsoDate(end.date, -days), key);
  if (!start || start.date === end.date) return null;
  return (end[key] as number) - (start[key] as number);
}

const interactionsOf = (r: TikTokDaily) => (r.videoLikes ?? 0) + (r.videoComments ?? 0) + (r.videoShares ?? 0);

export function summarizeTikTok(daily: TikTokDaily[], videos: TikTokVideoRecord[] = [], now: Date = new Date()): TikTokSummary {
  const rows = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  const latest = rows[rows.length - 1] ?? null;
  const latestDate = latest?.date ?? now.toISOString().slice(0, 10);

  const withViews = rows.filter((r) => typeof r.videoViews === 'number');
  const end = withViews[withViews.length - 1] ?? null;
  const start = end ? rowAtOrBefore(withViews, shiftIsoDate(end.date, -7), 'videoViews') : null;
  const prevStart = start ? rowAtOrBefore(withViews, shiftIsoDate(start.date, -7), 'videoViews') : null;
  const twoSnapshots = !!(end && start && start.date !== end.date);
  const prevTwo = !!(start && prevStart && prevStart.date !== start.date);

  const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString();
  const recent = videos.filter((v) => v.createdAt >= cutoff);

  const latestFollowers = rowAtOrBefore(rows, latestDate, 'followers');
  const latestLikes = rowAtOrBefore(rows, latestDate, 'likesTotal');

  return {
    followers: latestFollowers?.followers ?? null,
    followersDelta7d: growth(rows, 'followers', latestDate, 7),
    likesTotal: latestLikes?.likesTotal ?? null,
    likesDelta7d: growth(rows, 'likesTotal', latestDate, 7),
    videoCount: latest?.videoCount ?? null,
    videosPosted30d: recent.length,
    views30dPosted: recent.reduce((acc, v) => acc + v.viewCount, 0),
    views7d: twoSnapshots ? (end!.videoViews as number) - (start!.videoViews as number) : null,
    views7dPrev: prevTwo ? (start!.videoViews as number) - (prevStart!.videoViews as number) : null,
    interactions7d: twoSnapshots ? interactionsOf(end!) - interactionsOf(start!) : null,
    interactions7dPrev: prevTwo ? interactionsOf(start!) - interactionsOf(prevStart!) : null,
    likesGained7d: twoSnapshots ? (end!.videoLikes ?? 0) - (start!.videoLikes ?? 0) : null,
    commentsGained7d: twoSnapshots ? (end!.videoComments ?? 0) - (start!.videoComments ?? 0) : null,
    sharesGained7d: twoSnapshots ? (end!.videoShares ?? 0) - (start!.videoShares ?? 0) : null,
    window: { from: twoSnapshots ? start!.date : null, to: twoSnapshots ? end!.date : null },
    snapshots: withViews.length,
  };
}

/** Day-over-day growth rows for the chart: each point is what that day's
 *  snapshot added over the previous one. The first snapshot has no point. */
export function tiktokGrowthRows(daily: TikTokDaily[]): { date: string; views: number; interactions: number }[] {
  const rows = [...daily].filter((r) => typeof r.videoViews === 'number').sort((a, b) => a.date.localeCompare(b.date));
  const out: { date: string; views: number; interactions: number }[] = [];
  for (let i = 1; i < rows.length; i++) {
    out.push({
      date: rows[i].date,
      views: Math.max(0, (rows[i].videoViews as number) - (rows[i - 1].videoViews as number)),
      interactions: Math.max(0, interactionsOf(rows[i]) - interactionsOf(rows[i - 1])),
    });
  }
  return out;
}

/** Most-viewed videos (lifetime counts; the API has no windowed views). */
export function rankTikTokVideos(videos: TikTokVideoRecord[], limit = 5): TikTokVideoRecord[] {
  return [...videos].sort((a, b) => b.viewCount - a.viewCount || b.likeCount - a.likeCount).slice(0, limit);
}

/** Title, else the first line of the description, else "Video". */
export function tiktokTitle(v: Pick<TikTokVideoRecord, 'title' | 'description'>): string {
  const line = [v.title, ...(v.description ?? '').split('\n')].map((l) => (l ?? '').trim()).find((l) => l.length > 0);
  if (!line) return 'Video';
  return line.length > 90 ? `${line.slice(0, 87)}…` : line;
}
