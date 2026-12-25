/**
 * Content tab · MJSWrites post cache for the posting tracker.
 *
 *   content:mjswrites:posts:<userId>  JSON array of blog posts, newest first
 */

import { getRedisClient } from '@/lib/redis';
import type { MjswritesPost } from '@/lib/content/mjswrites-feed';

const POSTS = (userId: string) => `content:mjswrites:posts:${userId}`;
const POSTS_CACHE_MAX = 100;

export async function getMjswritesPosts(userId: string): Promise<MjswritesPost[]> {
  const redis = await getRedisClient();
  const raw = await redis.get(POSTS(userId));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as MjswritesPost[];
  } catch {
    return [];
  }
}

/** Union by id, newest first, capped — the feed carries only recent posts. */
export async function mergeMjswritesPosts(userId: string, fresh: MjswritesPost[]): Promise<MjswritesPost[]> {
  const existing = await getMjswritesPosts(userId);
  const byId = new Map<string, MjswritesPost>();
  for (const p of existing) byId.set(p.id, p);
  for (const p of fresh) byId.set(p.id, p);
  const merged = [...byId.values()]
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0))
    .slice(0, POSTS_CACHE_MAX);
  const redis = await getRedisClient();
  await redis.set(POSTS(userId), JSON.stringify(merged));
  return merged;
}
