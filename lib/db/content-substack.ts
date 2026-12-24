/**
 * Content tab · Substack storage. Nothing secret here — the "connection" is
 * just the publication URL whose public feed we poll.
 *
 *   content:substack:conn:<userId>   connection (publication URL + sync state)
 *   content:substack:posts:<userId>  JSON array of recent posts, newest first
 */

import { getRedisClient } from '@/lib/redis';
import type { SubstackPost } from '@/lib/content/substack';

const CONN = (userId: string) => `content:substack:conn:${userId}`;
const POSTS = (userId: string) => `content:substack:posts:${userId}`;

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
  connectedAt: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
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
  await redis.del([CONN(userId), POSTS(userId)]);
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

/** Union by id, newest first, capped — a feed only carries the latest ~20
 *  items, so older posts are kept from earlier syncs. */
export async function mergeSubstackPosts(userId: string, fresh: SubstackPost[]): Promise<SubstackPost[]> {
  const existing = await getSubstackPosts(userId);
  const byId = new Map<string, SubstackPost>();
  for (const p of existing) byId.set(p.id, p);
  for (const p of fresh) byId.set(p.id, p);
  const merged = [...byId.values()]
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0))
    .slice(0, POSTS_CACHE_MAX);
  const redis = await getRedisClient();
  await redis.set(POSTS(userId), JSON.stringify(merged));
  return merged;
}
