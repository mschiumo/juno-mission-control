/**
 * Pure helpers that turn stored Substack rows into what the Overview shows.
 * No Redis, no server imports — shared by the metrics route and the client.
 * (lib/content/substack.ts is server-only: it pulls in the news feed helpers,
 * which pull in Redis. Client code imports only types from it.)
 *
 * Two kinds of number live here:
 *   - live:     read straight off the public endpoints on each sync — the
 *               current subscriber / follower counts, and the engagement on
 *               what was published in a window (reactions + comments + restacks
 *               on items whose publish date falls in the window).
 *   - growth:   the difference between daily snapshots (subscriber change,
 *               engagement gained across everything). Null until two
 *               snapshots far enough apart exist; the UI shows "—".
 * Open rates and views are not public and never appear.
 */

import type { SubstackPost } from '@/lib/content/substack';
import type { SubstackDaily } from '@/lib/db/content-substack';

/** reactions + comments + restacks, each missing one counted as 0. */
export function substackEngagement(p: Pick<SubstackPost, 'reactions' | 'comments' | 'restacks'>): number {
  return (p.reactions ?? 0) + (p.comments ?? 0) + (p.restacks ?? 0);
}

export interface SubstackSummary {
  subscribers: number | null;
  subscribersDelta7d: number | null;
  followers: number | null;
  followersDelta7d: number | null;
  /** Items published in the last 30 days. */
  posts30d: number;
  notes30d: number;
  /** Engagement on items published in the last 30 days (live counts). */
  reactions30d: number;
  comments30d: number;
  restacks30d: number;
  engagement30d: number;
  /** Engagement on items published in the last 7 days / the 7 before. */
  engagement7d: number;
  engagement7dPrev: number;
  /** Snapshot growth across everything cached, last 7 days. */
  reactionsGained7d: number | null;
  commentsGained7d: number | null;
  restacksGained7d: number | null;
  window: { from: string | null; to: string | null };
  snapshots: number;
  lastPublishedAt: string | null;
}

type NumKey = 'subscribers' | 'followers' | 'reactions' | 'comments' | 'restacks';

function shiftIsoDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function rowAtOrBefore(rows: SubstackDaily[], date: string, key: NumKey): SubstackDaily | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.date <= date && typeof r[key] === 'number') return r;
  }
  return null;
}

/** value(latest) − value(snapshot `days` before it); null without two distinct snapshots. */
function growth(rows: SubstackDaily[], key: NumKey, days: number): { delta: number | null; from: string | null; to: string | null } {
  const end = rowAtOrBefore(rows, '9999-12-31', key);
  if (!end) return { delta: null, from: null, to: null };
  const start = rowAtOrBefore(rows, shiftIsoDate(end.date, -days), key);
  if (!start || start.date === end.date) return { delta: null, from: null, to: end.date };
  return { delta: (end[key] as number) - (start[key] as number), from: start.date, to: end.date };
}

function inWindow(items: SubstackPost[], fromMs: number, toMs: number): SubstackPost[] {
  return items.filter((p) => {
    const t = Date.parse(p.publishedAt);
    return t >= fromMs && t < toMs;
  });
}

const DAY_MS = 86400000;

export function summarizeSubstack(daily: SubstackDaily[], items: SubstackPost[] = [], now: Date = new Date()): SubstackSummary {
  const rows = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  const nowMs = now.getTime();

  const last30 = inWindow(items, nowMs - 30 * DAY_MS, nowMs + DAY_MS);
  const last7 = inWindow(items, nowMs - 7 * DAY_MS, nowMs + DAY_MS);
  const prev7 = inWindow(items, nowMs - 14 * DAY_MS, nowMs - 7 * DAY_MS);
  const sum = (list: SubstackPost[], pick: (p: SubstackPost) => number | undefined) => list.reduce((acc, p) => acc + (pick(p) ?? 0), 0);

  const subs = growth(rows, 'subscribers', 7);
  const fols = growth(rows, 'followers', 7);
  const reac = growth(rows, 'reactions', 7);
  const comm = growth(rows, 'comments', 7);
  const rest = growth(rows, 'restacks', 7);
  const latestSubs = rowAtOrBefore(rows, '9999-12-31', 'subscribers');
  const latestFols = rowAtOrBefore(rows, '9999-12-31', 'followers');
  const newest = [...items].sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1))[0] ?? null;

  return {
    subscribers: latestSubs?.subscribers ?? null,
    subscribersDelta7d: subs.delta,
    followers: latestFols?.followers ?? null,
    followersDelta7d: fols.delta,
    posts30d: last30.filter((p) => p.kind !== 'note').length,
    notes30d: last30.filter((p) => p.kind === 'note').length,
    reactions30d: sum(last30, (p) => p.reactions),
    comments30d: sum(last30, (p) => p.comments),
    restacks30d: sum(last30, (p) => p.restacks),
    engagement30d: sum(last30, substackEngagement),
    engagement7d: sum(last7, substackEngagement),
    engagement7dPrev: sum(prev7, substackEngagement),
    reactionsGained7d: reac.delta,
    commentsGained7d: comm.delta,
    restacksGained7d: rest.delta,
    window: { from: reac.from, to: reac.to },
    snapshots: rows.filter((r) => typeof r.reactions === 'number').length,
    lastPublishedAt: newest?.publishedAt ?? null,
  };
}

/** One row per UTC day over the last `days` days: how many items were
 *  published that day and the engagement they hold now. Days without a
 *  publication are zero so the chart keeps its time axis. */
export function substackActivityRows(items: SubstackPost[], days = 30, now: Date = new Date()): { date: string; published: number; engagement: number }[] {
  const byDate = new Map<string, { published: number; engagement: number }>();
  for (const p of items) {
    const key = p.publishedAt.slice(0, 10);
    const cur = byDate.get(key) ?? { published: 0, engagement: 0 };
    cur.published += 1;
    cur.engagement += substackEngagement(p);
    byDate.set(key, cur);
  }
  const today = now.toISOString().slice(0, 10);
  const out: { date: string; published: number; engagement: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = shiftIsoDate(today, -i);
    const v = byDate.get(date) ?? { published: 0, engagement: 0 };
    out.push({ date, ...v });
  }
  return out;
}

/** Most-engaged items (reactions + comments + restacks), newest first on ties. */
export function rankSubstackItems(items: SubstackPost[], limit = 5): SubstackPost[] {
  return [...items]
    .sort((a, b) => substackEngagement(b) - substackEngagement(a) || (a.publishedAt < b.publishedAt ? 1 : -1))
    .slice(0, limit);
}

export function substackItemTitle(p: Pick<SubstackPost, 'title' | 'kind'>): string {
  return p.kind === 'note' ? `Note · ${p.title}` : p.title;
}
