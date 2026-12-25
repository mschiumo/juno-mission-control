/**
 * Posting tracker — did a post go out on each platform today?
 *
 * A "day" is a calendar day in America/New_York, matching how habits are
 * kept, and a post counts for the day its publish timestamp falls on. Each
 * platform is judged on its own:
 *
 *   Instagram  every media item (posts, Reels, carousels). Stories never
 *              appear in the media list, so they are not counted.
 *   Threads    text and media posts written on Threads. Two kinds are left
 *              out: reposts (REPOST_FACADE), and Instagram cross-posts — a
 *              media post Threads created when a post was shared from
 *              Instagram. The API has no field for the latter, but a cross-post
 *              always lands within seconds of its Instagram original with the
 *              same caption, so it is matched by time + caption.
 *   TikTok     every public video in the account's video list (the Display
 *              API lists public videos only, so a private or friends-only
 *              upload does not count).
 *   Substack   newsletter posts from the publication's RSS feed, and the
 *              author's Notes from their public profile feed.
 *   MJSWrites  posts in mjswrites.com's RSS feed. Shown for reference only:
 *              the blog is never required and never counts toward the habit.
 *
 * Pure: no I/O, so the rules are unit-tested against real post shapes.
 */

import type { InstagramMedia } from './instagram';
import type { ThreadsMedia } from './threads';
import type { TikTokVideo } from './tiktok';
import type { SubstackPost } from './substack';
import type { MjswritesPost } from './mjswrites-feed';

export type PostingPlatformId = 'instagram' | 'threads' | 'tiktok' | 'substack' | 'mjswrites';
/** Every row the tracker shows, in display order. */
export const POSTING_PLATFORMS: readonly PostingPlatformId[] = ['instagram', 'threads', 'tiktok', 'substack', 'mjswrites'];
/** The platforms that can be required for a complete day (MJSWrites is informational only). */
export const HABIT_POSTING_PLATFORMS: readonly PostingPlatformId[] = ['instagram', 'threads', 'tiktok', 'substack'];

export function isPostingPlatform(value: unknown): value is PostingPlatformId {
  return POSTING_PLATFORMS.includes(value as PostingPlatformId);
}

export function isHabitPostingPlatform(value: unknown): value is PostingPlatformId {
  return HABIT_POSTING_PLATFORMS.includes(value as PostingPlatformId);
}

export interface PostingItem {
  id: string;
  title: string;
  permalink: string;
  /** ISO 8601 publish time. */
  timestamp: string;
}

export interface PlatformPosting {
  id: PostingPlatformId;
  connected: boolean;
  /** Counts toward the day being complete (only meaningful when connected). */
  required: boolean;
  /** Shown for reference only; can never be required (MJSWrites). */
  informational?: boolean;
  count: number;
  posts: PostingItem[];
  /** Posts on this day that were ignored (Threads reposts and cross-posts). */
  excluded: number;
}

export interface PostingDay {
  /** YYYY-MM-DD in America/New_York. */
  date: string;
  platforms: PlatformPosting[];
  /** Required platforms that are connected. */
  requiredCount: number;
  /** Of those, how many have at least one post. */
  postedCount: number;
  /** Every required, connected platform has a post (and there is at least one). */
  complete: boolean;
  checkedAt: string;
}

export interface PostingSettings {
  required: PostingPlatformId[];
}

export const DEFAULT_POSTING_SETTINGS: PostingSettings = { required: [...HABIT_POSTING_PLATFORMS] };

/* ------------------------------- dates ----------------------------------- */

/** Calendar date in America/New_York for an ISO timestamp (en-CA = YYYY-MM-DD). */
export function etDateOf(iso: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

/* ------------------------------ Threads ---------------------------------- */

const CROSS_POST_WINDOW_MS = 10 * 60 * 1000;
const CROSS_POST_TIGHT_MS = 2 * 60 * 1000;
const CAPTION_PREFIX = 40;

function normalizeText(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function captionsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (!x || !y) return false;
  const n = Math.min(CAPTION_PREFIX, x.length, y.length);
  return x.slice(0, n) === y.slice(0, n);
}

type IgLike = Pick<InstagramMedia, 'caption' | 'timestamp'>;
type ThreadLike = Pick<ThreadsMedia, 'mediaType' | 'text' | 'timestamp'>;

/**
 * A Threads media post that mirrors an Instagram post: published within ten
 * minutes of it with the same caption, or within two minutes when a caption
 * is missing on either side. Text-only Threads posts are never cross-posts
 * (an Instagram post always carries media).
 */
export function isThreadsCrossPost(thread: ThreadLike, igMedia: readonly IgLike[]): boolean {
  if (thread.mediaType === 'TEXT_POST') return false;
  const t = Date.parse(thread.timestamp);
  if (Number.isNaN(t)) return false;
  for (const m of igMedia) {
    const dt = Math.abs(Date.parse(m.timestamp) - t);
    if (Number.isNaN(dt) || dt > CROSS_POST_WINDOW_MS) continue;
    if (captionsMatch(thread.text, m.caption)) return true;
    const captionMissing = !normalizeText(thread.text) || !normalizeText(m.caption);
    if (captionMissing && dt <= CROSS_POST_TIGHT_MS) return true;
  }
  return false;
}

/** A post the owner wrote on Threads itself: not a repost, not an Instagram mirror. */
export function isNativeThreadsPost(thread: Pick<ThreadsMedia, 'mediaType' | 'text' | 'timestamp'>, igMedia: readonly IgLike[]): boolean {
  if (thread.mediaType === 'REPOST_FACADE') return false;
  return !isThreadsCrossPost(thread, igMedia);
}

/* ----------------------------- evaluation -------------------------------- */

export interface PostingSources {
  instagram?: { connected: boolean; media: readonly InstagramMedia[] };
  threads?: { connected: boolean; media: readonly ThreadsMedia[] };
  tiktok?: { connected: boolean; videos: readonly TikTokVideo[] };
  substack?: { connected: boolean; posts: readonly SubstackPost[] };
  mjswrites?: { connected: boolean; posts: readonly MjswritesPost[] };
}

/** A date-only feed item belongs to its calendar day, not to the ET evening before. */
function mjswritesDateOf(p: Pick<MjswritesPost, 'publishedAt' | 'dateOnly'>): string | null {
  return p.dateOnly ? p.publishedAt.slice(0, 10) : etDateOf(p.publishedAt);
}

function onDate<T>(items: readonly T[], date: string, at: (t: T) => string): T[] {
  return items.filter((t) => etDateOf(at(t)) === date);
}

function titleOf(text: string | null | undefined, fallback: string): string {
  const t = normalizeText(text);
  if (!t) return fallback;
  const firstLine = (text ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? t;
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine;
}

/** The day's standing for every tracked platform, connected or not. */
export function evaluatePostingDay(
  date: string,
  sources: PostingSources,
  settings: PostingSettings = DEFAULT_POSTING_SETTINGS,
  now: Date = new Date(),
): PostingDay {
  const igMedia = sources.instagram?.media ?? [];
  const platforms: PlatformPosting[] = POSTING_PLATFORMS.map((id) => {
    const required = isHabitPostingPlatform(id) && settings.required.includes(id);
    if (id === 'mjswrites') {
      const todays = (sources.mjswrites?.posts ?? []).filter((p) => mjswritesDateOf(p) === date);
      return {
        id,
        connected: !!sources.mjswrites?.connected,
        required: false,
        informational: true,
        count: todays.length,
        posts: todays.map((p) => ({ id: p.id, title: p.title, permalink: p.link, timestamp: p.publishedAt })),
        excluded: 0,
      };
    }
    if (id === 'instagram') {
      const todays = onDate(igMedia, date, (m) => m.timestamp);
      return {
        id,
        connected: !!sources.instagram?.connected,
        required,
        count: todays.length,
        posts: todays.map((m) => ({ id: m.id, title: titleOf(m.caption, `${m.mediaType === 'VIDEO' ? 'Reel' : m.mediaType === 'CAROUSEL_ALBUM' ? 'Carousel' : 'Post'}`), permalink: m.permalink, timestamp: m.timestamp })),
        excluded: 0,
      };
    }
    if (id === 'threads') {
      const todays = onDate(sources.threads?.media ?? [], date, (m) => m.timestamp);
      const native = todays.filter((m) => isNativeThreadsPost(m, igMedia));
      return {
        id,
        connected: !!sources.threads?.connected,
        required,
        count: native.length,
        posts: native.map((m) => ({ id: m.id, title: titleOf(m.text, 'Thread'), permalink: m.permalink, timestamp: m.timestamp })),
        excluded: todays.length - native.length,
      };
    }
    if (id === 'tiktok') {
      const todays = onDate(sources.tiktok?.videos ?? [], date, (v) => v.createdAt);
      return {
        id,
        connected: !!sources.tiktok?.connected,
        required,
        count: todays.length,
        posts: todays.map((v) => ({ id: v.id, title: titleOf(v.title || v.description, 'Video'), permalink: v.shareUrl, timestamp: v.createdAt })),
        excluded: 0,
      };
    }
    const todays = onDate(sources.substack?.posts ?? [], date, (p) => p.publishedAt);
    return {
      id,
      connected: !!sources.substack?.connected,
      required,
      count: todays.length,
      posts: todays.map((p) => ({ id: p.id, title: p.kind === 'note' ? `Note · ${p.title}` : p.title, permalink: p.link, timestamp: p.publishedAt })),
      excluded: 0,
    };
  });

  const live = platforms.filter((p) => p.connected && p.required && !p.informational);
  const posted = live.filter((p) => p.count > 0);
  return {
    date,
    platforms,
    requiredCount: live.length,
    postedCount: posted.length,
    complete: live.length > 0 && posted.length === live.length,
    checkedAt: now.toISOString(),
  };
}

/* ------------------------------- streak ---------------------------------- */

function shiftIsoDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Consecutive complete days ending today — or ending yesterday when today is
 * still open, so the streak does not read as broken before the day is over.
 */
export function postingStreak(days: readonly Pick<PostingDay, 'date' | 'complete'>[], today: string): number {
  const byDate = new Map(days.map((d) => [d.date, d.complete]));
  let cursor = byDate.get(today) ? today : shiftIsoDate(today, -1);
  let streak = 0;
  while (byDate.get(cursor)) {
    streak++;
    cursor = shiftIsoDate(cursor, -1);
  }
  return streak;
}
