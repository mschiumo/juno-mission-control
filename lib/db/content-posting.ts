/**
 * Content tab · posting tracker storage.
 *
 *   content:posting:settings:<userId>  which platforms must have a post for
 *                                      the day to count (default: all)
 *   content:posting:days:<userId>      HASH  YYYY-MM-DD (ET) → PostingDay JSON
 */

import { getRedisClient } from '@/lib/redis';
import { DEFAULT_POSTING_SETTINGS, isHabitPostingPlatform, type PostingDay, type PostingSettings } from '@/lib/content/posting';

const SETTINGS = (userId: string) => `content:posting:settings:${userId}`;
const DAYS = (userId: string) => `content:posting:days:${userId}`;

export async function getPostingSettings(userId: string): Promise<PostingSettings> {
  const redis = await getRedisClient();
  const raw = await redis.get(SETTINGS(userId));
  if (!raw) return { ...DEFAULT_POSTING_SETTINGS, required: [...DEFAULT_POSTING_SETTINGS.required] };
  try {
    const parsed = JSON.parse(raw) as Partial<PostingSettings>;
    const required = Array.isArray(parsed.required) ? parsed.required.filter(isHabitPostingPlatform) : [...DEFAULT_POSTING_SETTINGS.required];
    return { required };
  } catch {
    return { ...DEFAULT_POSTING_SETTINGS, required: [...DEFAULT_POSTING_SETTINGS.required] };
  }
}

export async function savePostingSettings(userId: string, settings: PostingSettings): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(SETTINGS(userId), JSON.stringify({ required: settings.required.filter(isHabitPostingPlatform) }));
}

export async function savePostingDay(userId: string, day: PostingDay): Promise<void> {
  const redis = await getRedisClient();
  await redis.hSet(DAYS(userId), day.date, JSON.stringify(day));
}

/** Stored days, oldest first; `days` > 0 keeps only the most recent. */
export async function getPostingDays(userId: string, days = 0): Promise<PostingDay[]> {
  const redis = await getRedisClient();
  const all = await redis.hGetAll(DAYS(userId));
  const rows: PostingDay[] = [];
  for (const [date, raw] of Object.entries(all)) {
    try {
      rows.push({ ...(JSON.parse(raw) as PostingDay), date });
    } catch {
      /* skip corrupt row */
    }
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days > 0 ? rows.slice(-days) : rows;
}
