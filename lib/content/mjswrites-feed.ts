/**
 * MJSWrites (mjswrites.com) posts for the posting tracker, read from the
 * blog's public RSS feed. The blog needs no connection: it is MJ's own site,
 * so it is always "tracked". Posts here are shown for reference only and are
 * never required for the Post Content habit.
 *
 * Server-only (the RSS parser is shared with Substack's and pulls in the
 * news-feed helpers). Client code imports only the types.
 */

import { parseSubstackFeed } from '@/lib/content/substack';

export const MJSWRITES_FEED_URL = 'https://mjswrites.com/rss.xml';

export interface MjswritesPost {
  /** The item's guid (its permalink). */
  id: string;
  title: string;
  link: string;
  /** ISO 8601 publish time. */
  publishedAt: string;
  /** True when the feed only carried a date: the post goes on that calendar
   *  day, not on the ET day that midnight UTC falls on (the evening before). */
  dateOnly: boolean;
}

/** Items of the blog's RSS feed, newest first. */
export function parseMjswritesFeed(xml: string, nowMs: number = Date.now()): MjswritesPost[] {
  return parseSubstackFeed(xml, nowMs).map((p) => ({
    id: p.id,
    title: p.title,
    link: p.link,
    publishedAt: p.publishedAt,
    dateOnly: p.publishedAt.endsWith('T00:00:00.000Z'),
  }));
}

/** The calendar day (YYYY-MM-DD) a blog post belongs to, for the ET-day tracker. */
export function mjswritesPostDate(post: Pick<MjswritesPost, 'publishedAt' | 'dateOnly'>): string | null {
  if (post.dateOnly) return post.publishedAt.slice(0, 10);
  const ms = Date.parse(post.publishedAt);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

export class MjswritesFeedError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'MjswritesFeedError';
  }
}

export async function fetchMjswritesFeed(): Promise<MjswritesPost[]> {
  const res = await fetch(MJSWRITES_FEED_URL, {
    headers: { 'user-agent': 'ConfluenceTrading content tracker (+https://confluencetrading.app)', accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new MjswritesFeedError(`Feed request failed (${res.status})`, res.status);
  const xml = await res.text();
  if (!/<rss\b|<channel\b/i.test(xml)) throw new MjswritesFeedError('mjswrites.com did not return an RSS feed');
  return parseMjswritesFeed(xml);
}
