/**
 * Substack — posts via the publication's public RSS feed. No API key and no
 * OAuth: every Substack publication serves `<publication>/feed`, so the only
 * thing to "connect" is the publication URL. Subscriber and open-rate stats
 * are not in the feed; they stay manual for now.
 *
 * Everything but `fetchSubstackFeed` is pure so the parser can be unit-tested
 * and shared with the client bundle.
 */

import { cleanFeedText, parseFeedDate } from '@/lib/news/market-news';

export interface SubstackPost {
  /** The feed's guid, falling back to the link. */
  id: string;
  title: string;
  link: string;
  /** ISO 8601. */
  publishedAt: string;
}

const HANDLE = /^[a-z0-9][a-z0-9_-]{1,62}$/i;

/** The @handle in a profile address such as substack.com/@michaeljschiuma, or null. */
export function substackProfileHandle(input: string): string | null {
  const raw = input.trim();
  const m = raw.match(/^(?:https?:\/\/)?(?:www\.)?substack\.com\/@([a-z0-9_.-]+)/i) ?? raw.match(/^@([a-z0-9_.-]+)$/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Normalise what the owner typed into a publication origin:
 *   "poetrybymjs"                       → https://poetrybymjs.substack.com
 *   "poetrybymjs.substack.com/p/hello"  → https://poetrybymjs.substack.com
 *   "substack.com/@poetrybymjs"         → https://poetrybymjs.substack.com  (profile; handle = subdomain for most authors)
 *   "https://newsletter.example.com/"   → https://newsletter.example.com  (custom domain)
 * Returns null for anything that is not a plausible host. `resolveSubstackPublication`
 * does the same with a lookup, for profiles whose publication has another name.
 */
export function normalizeSubstackUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const handle = substackProfileHandle(raw);
  if (handle) return `https://${handle.replace(/\./g, '')}.substack.com`;
  if (HANDLE.test(raw)) return `https://${raw.toLowerCase()}.substack.com`;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    if (!host.includes('.') || /\s/.test(host)) return null;
    if (host === 'substack.com' || host === 'www.substack.com') return null; // the network itself, not a publication
    return `https://${host}`;
  } catch {
    return null;
  }
}

/**
 * A profile address (substack.com/@handle) names an author, not a
 * publication. Substack's public profile endpoint says which publication is
 * the author's primary one, including a custom domain when there is one;
 * when that lookup fails, the handle is assumed to be the subdomain.
 */
export async function resolveSubstackPublication(input: string): Promise<string | null> {
  const handle = substackProfileHandle(input);
  if (!handle) return normalizeSubstackUrl(input);
  try {
    const res = await fetch(`https://substack.com/api/v1/user/${encodeURIComponent(handle)}/public_profile`, {
      headers: { 'user-agent': 'ConfluenceTrading content tracker (+https://confluencetrading.app)', accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { primaryPublication?: { subdomain?: string; custom_domain?: string | null } };
      const pub = json.primaryPublication;
      if (pub?.custom_domain) return `https://${pub.custom_domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
      if (pub?.subdomain) return `https://${pub.subdomain}.substack.com`;
    }
  } catch {
    /* fall through to the handle guess */
  }
  return normalizeSubstackUrl(input);
}

export function substackFeedUrl(publicationUrl: string): string {
  return `${publicationUrl.replace(/\/+$/, '')}/feed`;
}

/** The publication's title from the channel block, when the feed has one. */
export function parseSubstackTitle(xml: string): string | null {
  const channel = xml.match(/<channel\b[\s\S]*?(?=<item\b)/i)?.[0] ?? xml;
  const title = cleanFeedText(channel.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  return title || null;
}

/** Items of a Substack RSS feed, newest first. Blocks without a link are skipped. */
export function parseSubstackFeed(xml: string, nowMs: number = Date.now()): SubstackPost[] {
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  const posts: SubstackPost[] = [];
  for (const block of blocks) {
    const link = cleanFeedText(block.match(/<link>\s*([\s\S]*?)\s*<\/link>/i)?.[1] ?? '');
    if (!/^https?:\/\//i.test(link)) continue;
    const guid = cleanFeedText(block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i)?.[1] ?? '');
    const title = cleanFeedText(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') || 'Untitled';
    const dateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? block.match(/<dc:date>([\s\S]*?)<\/dc:date>/i)?.[1];
    const publishedAt = new Date(parseFeedDate(dateRaw, nowMs) * 1000).toISOString();
    posts.push({ id: guid || link, title, link, publishedAt });
  }
  posts.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0));
  return posts;
}

export class SubstackFeedError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'SubstackFeedError';
  }
}

/** Fetch and parse a publication's feed. Throws SubstackFeedError when the
 *  host does not answer with an RSS document. */
export async function fetchSubstackFeed(publicationUrl: string): Promise<{ title: string | null; posts: SubstackPost[] }> {
  const res = await fetch(substackFeedUrl(publicationUrl), {
    headers: { 'user-agent': 'ConfluenceTrading content tracker (+https://confluencetrading.app)', accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new SubstackFeedError(`Feed request failed (${res.status})`, res.status);
  const xml = await res.text();
  if (!/<rss\b|<channel\b/i.test(xml)) throw new SubstackFeedError('That address did not return an RSS feed');
  return { title: parseSubstackTitle(xml), posts: parseSubstackFeed(xml) };
}
