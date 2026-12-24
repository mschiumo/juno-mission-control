/**
 * Posting check — the routine the nightly cron, the "Check now" button and
 * the Content tab's read all run:
 *
 *   1. (optional) refresh the post lists: Instagram and Threads recent media
 *      without per-post insights (a light call each), Substack's feed
 *   2. judge the day (ET) from the cached posts — see lib/content/posting.ts
 *   3. store the day and credit the habits: each platform with a post
 *      completes its "<Platform> post" habit, a complete day completes
 *      "Post Content". Habits are created the first time they are needed.
 *
 * Complete-only, like the Strava link: a post that disappears later does not
 * uncheck anything.
 */

import { getTodayInEST } from '@/lib/date-utils';
import { fetchRecentMedia } from '@/lib/content/instagram';
import { fetchRecentThreads } from '@/lib/content/threads';
import { getInstagramConnection, getInstagramMedia, mergeInstagramMedia } from '@/lib/db/content-instagram';
import { getThreadsConnection, getThreadsMedia, mergeThreadsMedia } from '@/lib/db/content-threads';
import { getSubstackConnection, getSubstackPosts } from '@/lib/db/content-substack';
import { syncSubstack } from '@/lib/content/substack-sync';
import { getPostingDays, getPostingSettings, savePostingDay } from '@/lib/db/content-posting';
import { evaluatePostingDay, postingStreak, type PostingDay, type PostingSettings } from '@/lib/content/posting';
import {
  POST_CONTENT_HABIT_SEED,
  completeMatchingHabits,
  ensureHabitsExist,
  isPlatformPostHabit,
  isPostContentHabit,
  platformPostHabitSeed,
  type PostingHabitPlatform,
} from '@/lib/habit-sync';

const RECENT_POSTS = 25;
const HISTORY_DAYS = 14;

export interface PostingCheckResult {
  today: PostingDay;
  settings: PostingSettings;
  /** The last two weeks, oldest first, today included. */
  history: PostingDay[];
  streak: number;
  /** Habits flipped to complete by this run. */
  habitsCompleted: string[];
  /** Habits created by this run. */
  habitsCreated: string[];
  warnings: string[];
}

/** Pull the latest post lists. Failures are reported, not thrown: a dead
 *  Instagram token must not stop Threads and Substack from being checked. */
async function refreshSources(userId: string): Promise<string[]> {
  const warnings: string[] = [];
  const [ig, th, sub] = await Promise.all([getInstagramConnection(userId), getThreadsConnection(userId), getSubstackConnection(userId)]);

  if (ig && !ig.needsReconnect) {
    try {
      const media = await fetchRecentMedia(ig.accessToken, ig.account.id, RECENT_POSTS);
      await mergeInstagramMedia(userId, media.map((m) => ({ ...m, insights: null, insightsAt: null })));
    } catch (err) {
      warnings.push(`Instagram posts could not be refreshed: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (ig?.needsReconnect) {
    warnings.push('Instagram needs to be reconnected; using the last synced posts.');
  }

  if (th && !th.needsReconnect) {
    try {
      const media = await fetchRecentThreads(th.accessToken, RECENT_POSTS);
      await mergeThreadsMedia(userId, media.map((m) => ({ ...m, insights: null, insightsAt: null })));
    } catch (err) {
      warnings.push(`Threads posts could not be refreshed: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (th?.needsReconnect) {
    warnings.push('Threads needs to be reconnected; using the last synced posts.');
  }

  if (sub) {
    const r = await syncSubstack(userId);
    if (r.status === 'error') warnings.push(`Substack feed could not be read: ${r.error}`);
  }
  return warnings;
}

async function creditHabits(userId: string, day: PostingDay): Promise<{ completed: string[]; created: string[] }> {
  const connected = day.platforms.filter((p) => p.connected).map((p) => p.id as PostingHabitPlatform);
  const created = await ensureHabitsExist(userId, day.date, [POST_CONTENT_HABIT_SEED, ...connected.map(platformPostHabitSeed)]);

  const completed: string[] = [];
  for (const p of day.platforms) {
    if (!p.connected || p.count === 0) continue;
    const flipped = await completeMatchingHabits(userId, day.date, (h) => isPlatformPostHabit(p.id, h), { createDay: true });
    completed.push(...flipped.map((h) => h.name));
  }
  if (day.complete) {
    const flipped = await completeMatchingHabits(userId, day.date, isPostContentHabit, { createDay: true });
    completed.push(...flipped.map((h) => h.name));
  }
  return { completed, created };
}

/**
 * Judge `date` (default: today in ET) for one user. `refresh` re-reads every
 * platform first; without it the check runs on the cached post lists, which
 * is what the Content tab does on load.
 */
export async function checkPosting(userId: string, { refresh = false, date }: { refresh?: boolean; date?: string } = {}): Promise<PostingCheckResult> {
  const warnings = refresh ? await refreshSources(userId) : [];
  const day = date ?? getTodayInEST();

  const [ig, th, sub, igMedia, thMedia, subPosts, settings] = await Promise.all([
    getInstagramConnection(userId),
    getThreadsConnection(userId),
    getSubstackConnection(userId),
    getInstagramMedia(userId),
    getThreadsMedia(userId),
    getSubstackPosts(userId),
    getPostingSettings(userId),
  ]);

  const today = evaluatePostingDay(
    day,
    {
      instagram: { connected: !!ig, media: igMedia },
      threads: { connected: !!th, media: thMedia },
      substack: { connected: !!sub, posts: subPosts },
    },
    settings,
  );
  await savePostingDay(userId, today);

  const { completed, created } = await creditHabits(userId, today);

  const stored = await getPostingDays(userId, HISTORY_DAYS);
  const history = stored.filter((d) => d.date <= day).slice(-HISTORY_DAYS);
  return {
    today,
    settings,
    history,
    streak: postingStreak(history, day),
    habitsCompleted: completed,
    habitsCreated: created,
    warnings,
  };
}
