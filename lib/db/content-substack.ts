/**
 * Content tab · Substack storage. Nothing secret here — the "connection" is
 * just the publication URL whose public endpoints we poll.
 *
 *   content:substack:conn:<userId>   connection (publication URL + sync state + latest stats)
 *   content:substack:posts:<userId>  JSON array of recent posts + Notes with engagement, newest first
 *   content:substack:daily:<userId>  HASH  YYYY-MM-DD → SubstackDaily (subscriber / engagement totals at sync time)
 */

import { getRedisClient } from '@/lib/redis';
import type { SubstackPost } from '@/lib/content/substack';

const CONN = (userId: string) => `content:substack:conn:${userId}`;
const POSTS = (userId: string) => `content:substack:posts:${userId}`;
const DAILY = (userId: string) => `content:substack:daily:${userId}`;

export const SUBSTACK_CONN_KEY_PREFIX = 'content:substack:conn:';
const POSTS_CACHE_MAX = 100;

export interface SubstackConnection {
  userId: string;
  /** Publication origin, e.g. https://poetrybymjs.substack.com */
  publicationUrl: string;
  /** Channel title from the feed, when it had one. */
  title: string | null;
  /** Author's numeric profile id: enables Notes. Null when it could not be resolved. */
  profileId?: number | null;
  handle?: string | null;
  /** Latest public counts, as of `at`. */
  stats?: { subscribers: number | null; followers: number | null; at: string };
  connectedAt: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
}

/* -------------------------------- daily ---------------------------------- */

/** One row per UTC day: public totals as read at sync time. Growth is the
 *  difference between snapshots (see lib/content/substack-metrics.ts). */
export interface SubstackDaily {
  date: string;
  subscribers?: number;
  followers?: number;
  /** Counts over the cached items. */
  posts?: number;
  notes?: number;
  reactions?: number;
  comments?: number;
  restacks?: number;
  capturedAt: string;
}

export async function upsertSubstackDaily(userId: string, date: string, patch: Partial<SubstackDaily>): Promise<SubstackDaily> {
  const redis = await getRedisClient();
  const key = DAILY(userId);
  const existingRaw = await redis.hGet(key, date);
  let existing: Partial<SubstackDaily> = {};
  if (existingRaw) {
    try {
      existing = JSON.parse(existingRaw) as SubstackDaily;
    } catch {
      existing = {};
    }
  }
  const merged: SubstackDaily = { ...existing, ...patch, date, capturedAt: new Date().toISOString() } as SubstackDaily;
  await redis.hSet(key, date, JSON.stringify(merged));
  return merged;
}

export async function getSubstackDaily(userId: string, days: number): Promise<SubstackDaily[]> {
  const redis = await getRedisClient();
  const all = await redis.hGetAll(DAILY(userId));
  const rows: SubstackDaily[] = [];
  for (const [date, raw] of Object.entries(all)) {
    try {
      rows.push({ ...(JSON.parse(raw) as SubstackDaily), date });
    } catch {
      /* skip corrupt row */
    }
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days > 0 ? rows.slice(-days) : rows;
}

export async function getSubstackConnection(userId: string): Promise<SubstackConnection | null> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SubstackConnection;
  } catch {
    return null;
  }
}

export async function saveSubstackConnection(conn: SubstackConnection): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(CONN(conn.userId), JSON.stringify(conn));
}

export async function updateSubstackConnection(userId: string, patch: Partial<Omit<SubstackConnection, 'userId'>>): Promise<void> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return;
  await redis.set(CONN(userId), JSON.stringify({ ...(JSON.parse(raw) as SubstackConnection), ...patch }));
}

export async function deleteSubstackConnection(userId: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.del([CONN(userId), POSTS(userId), DAILY(userId)]);
}

export async function listSubstackConnectionUserIds(): Promise<string[]> {
  const redis = await getRedisClient();
  const ids: string[] = [];
  for await (const key of redis.scanIterator({ MATCH: `${SUBSTACK_CONN_KEY_PREFIX}*`, COUNT: 100 })) {
    ids.push(String(key).slice(SUBSTACK_CONN_KEY_PREFIX.length));
  }
  return ids;
}

export async function getSubstackPosts(userId: string): Promise<SubstackPost[]> {
  const redis = await getRedisClient();
  const raw = await redis.get(POSTS(userId));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as SubstackPost[];
  } catch {
    return [];
  }
}

/** Posts are one item whether they came from the RSS feed or the archive
 *  (same canonical URL); Notes are keyed by their own id. */
function itemKey(p: SubstackPost): string {
  return p.kind === 'note' ? p.id : p.link || p.id;
}

/** Union, newest first, capped — a feed only carries the latest ~20 items,
 *  so older posts are kept from earlier syncs. Fresh engagement replaces
 *  old; a fresh item without engagement (an RSS row) keeps what was stored. */
export async function mergeSubstackPosts(userId: string, fresh: SubstackPost[]): Promise<SubstackPost[]> {
  const existing = await getSubstackPosts(userId);
  const byKey = new Map<string, SubstackPost>();
  for (const p of existing) byKey.set(itemKey(p), p);
  for (const p of fresh) {
    const prev = byKey.get(itemKey(p));
    byKey.set(itemKey(p), {
      ...prev,
      ...p,
      reactions: p.reactions ?? prev?.reactions,
      comments: p.comments ?? prev?.comments,
      restacks: p.restacks ?? prev?.restacks,
      wordcount: p.wordcount ?? prev?.wordcount,
      subtitle: p.subtitle ?? prev?.subtitle,
      coverImage: p.coverImage ?? prev?.coverImage,
    });
  }
  const merged = [...byKey.values()]
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0))
    .slice(0, POSTS_CACHE_MAX);
  const redis = await getRedisClient();
  await redis.set(POSTS(userId), JSON.stringify(merged));
  return merged;
}
