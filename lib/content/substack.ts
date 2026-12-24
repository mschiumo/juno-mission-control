/**
 * Substack — everything here comes from public endpoints; there is no API key
 * and no OAuth, so the only thing to "connect" is the publication (or
 * profile) URL. Read on each sync:
 *
 *   <publication>/feed                                   newsletter posts (RSS)
 *   <publication>/api/v1/archive?sort=new&limit=N        the same posts with public
 *                                                        engagement: reaction_count,
 *                                                        comment_count, restacks, wordcount
 *   substack.com/api/v1/reader/feed/profile/<id>         the author's Notes, with
 *                                                        reaction_count / restacks / replies
 *   substack.com/api/v1/user/<handle>/public_profile     subscriberCountNumber, followerCount
 *
 * Open rates, views and paid-vs-free splits are NOT public; they stay out.
 *
 * Everything but the `fetch*`/`resolve*` functions is pure so the parsers can
 * be unit-tested and shared with the client bundle.
 */

import { cleanFeedText, parseFeedDate } from '@/lib/news/market-news';

export type SubstackPostKind = 'post' | 'note';

export interface SubstackPost {
  /** The canonical URL for posts (what both the feed's guid and the archive carry); `note-<id>` for Notes. */
  id: string;
  title: string;
  link: string;
  /** ISO 8601. */
  publishedAt: string;
  /** Newsletter post (default) or a Note from the author's profile. */
  kind?: SubstackPostKind;
  /** Public engagement, when the archive / Notes feed carried it. */
  reactions?: number;
  comments?: number;
  restacks?: number;
  wordcount?: number;
  subtitle?: string | null;
  coverImage?: string | null;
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

const JSON_HEADERS = { 'user-agent': 'ConfluenceTrading content tracker (+https://confluencetrading.app)', accept: 'application/json' };

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: JSON_HEADERS, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface SubstackPublicationRef {
  publicationUrl: string;
  /** The author's numeric profile id (for Notes), when it could be found. */
  profileId: number | null;
  handle: string | null;
}

interface PublicProfile {
  id?: number;
  handle?: string;
  primaryPublication?: { subdomain?: string; custom_domain?: string | null };
}

/**
 * What the owner typed → the publication to poll plus the author behind it.
 * A profile address (substack.com/@handle) names an author, not a
 * publication: Substack's public profile endpoint says which publication is
 * the author's primary one (custom domain included) and gives the profile id
 * that the Notes feed needs. A publication address is resolved the other way
 * round, through its newest post's byline. Lookups are best-effort: without
 * them the handle is assumed to be the subdomain and Notes are skipped.
 */
export async function resolveSubstackPublication(input: string): Promise<SubstackPublicationRef | null> {
  const handle = substackProfileHandle(input);
  if (handle) {
    const profile = await getJson<PublicProfile>(`https://substack.com/api/v1/user/${encodeURIComponent(handle)}/public_profile`);
    const pub = profile?.primaryPublication;
    const publicationUrl = pub?.custom_domain
      ? `https://${pub.custom_domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
      : pub?.subdomain
        ? `https://${pub.subdomain}.substack.com`
        : normalizeSubstackUrl(input);
    if (!publicationUrl) return null;
    return { publicationUrl, profileId: typeof profile?.id === 'number' ? profile.id : null, handle: profile?.handle ?? handle };
  }

  const publicationUrl = normalizeSubstackUrl(input);
  if (!publicationUrl) return null;
  const archive = await getJson<{ posts?: ArchivePost[] } | ArchivePost[]>(`${publicationUrl}/api/v1/archive?sort=new&limit=1`);
  const first = (Array.isArray(archive) ? archive : archive?.posts)?.[0];
  const byline = first?.publishedBylines?.[0];
  return { publicationUrl, profileId: typeof byline?.id === 'number' ? byline.id : null, handle: byline?.handle ?? null };
}

/* ------------------------------- archive --------------------------------- */

interface ArchivePost {
  id?: number;
  title?: string;
  subtitle?: string | null;
  canonical_url?: string;
  post_date?: string;
  type?: string;
  audience?: string;
  reaction_count?: number;
  comment_count?: number;
  restacks?: number;
  wordcount?: number;
  cover_image?: string | null;
  publishedBylines?: { id?: number; handle?: string }[];
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Posts from the publication's public archive JSON, with engagement, newest first.
 *  Keyed by canonical URL so they merge with the RSS items. */
export function parseSubstackArchive(json: unknown): SubstackPost[] {
  const list: ArchivePost[] = Array.isArray(json) ? (json as ArchivePost[]) : ((json as { posts?: ArchivePost[] } | null)?.posts ?? []);
  const posts: SubstackPost[] = [];
  for (const p of list) {
    const link = (p.canonical_url ?? '').trim();
    if (!/^https?:\/\//i.test(link) || !p.post_date || Number.isNaN(Date.parse(p.post_date))) continue;
    const post: SubstackPost = {
      id: link,
      title: (p.title ?? '').trim() || 'Untitled',
      link,
      publishedAt: new Date(p.post_date).toISOString(),
      kind: 'post',
    };
    const reactions = num(p.reaction_count);
    const comments = num(p.comment_count);
    const restacks = num(p.restacks);
    const wordcount = num(p.wordcount);
    if (reactions !== undefined) post.reactions = reactions;
    if (comments !== undefined) post.comments = comments;
    if (restacks !== undefined) post.restacks = restacks;
    if (wordcount !== undefined) post.wordcount = wordcount;
    if (p.subtitle) post.subtitle = p.subtitle;
    if (p.cover_image) post.coverImage = p.cover_image;
    posts.push(post);
  }
  posts.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0));
  return posts;
}

/** The archive endpoint answers 400 above this page size, and its `offset`
 *  paging is refused for anonymous reads, so one page is all that is public:
 *  the newest 25 posts carry live engagement, older ones keep what an earlier
 *  read stored (or none). Enough for every 7d / 30d figure. */
export const SUBSTACK_ARCHIVE_LIMIT = 25;

/** The newest posts from the public archive endpoint, with engagement. */
export async function fetchSubstackArchive(publicationUrl: string): Promise<SubstackPost[]> {
  const json = await getJson<unknown>(`${publicationUrl.replace(/\/+$/, '')}/api/v1/archive?sort=new&limit=${SUBSTACK_ARCHIVE_LIMIT}`);
  if (json === null) throw new SubstackFeedError('Archive unavailable');
  return parseSubstackArchive(json);
}

/* ------------------------------- profile --------------------------------- */

export interface SubstackProfileStats {
  /** Subscribers to the author's primary publication (Substack's public count). */
  subscribers: number | null;
  /** Followers of the author's profile (Notes audience). */
  followers: number | null;
}

interface PublicProfileStats {
  subscriberCountNumber?: number;
  rough_num_free_subscribers_int?: number;
  followerCount?: number;
}

/** Public subscriber / follower counts for a handle; null when the profile does not answer. */
export async function fetchSubstackProfileStats(handle: string): Promise<SubstackProfileStats | null> {
  const p = await getJson<PublicProfileStats>(`https://substack.com/api/v1/user/${encodeURIComponent(handle)}/public_profile`);
  if (!p) return null;
  return {
    subscribers: num(p.subscriberCountNumber) ?? num(p.rough_num_free_subscribers_int) ?? null,
    followers: num(p.followerCount) ?? null,
  };
}

/* -------------------------------- Notes ---------------------------------- */

interface NotesFeedItem {
  type?: string;
  context?: { type?: string; timestamp?: string };
  comment?: {
    id?: number;
    body?: string;
    date?: string;
    handle?: string;
    /** Empty for a top-level Note; set on replies. */
    ancestor_path?: string;
    reaction_count?: number;
    restacks?: number;
    /** Direct replies. */
    children_count?: number;
  };
}

export interface NotesFeed {
  items?: NotesFeedItem[];
}

export function noteTitle(body: string | undefined): string {
  const text = (body ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Note';
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

/** The author's own top-level Notes from a profile feed page, newest first.
 *  Replies, restacks of others and the publication's posts are left out. */
export function parseSubstackNotes(feed: NotesFeed, fallbackHandle: string | null = null): SubstackPost[] {
  const notes: SubstackPost[] = [];
  for (const item of feed.items ?? []) {
    const c = item.comment;
    if (item.type !== 'comment' || item.context?.type !== 'note' || !c || typeof c.id !== 'number') continue;
    if (c.ancestor_path) continue; // a reply, not a Note of its own
    const date = c.date ?? item.context?.timestamp;
    if (!date || Number.isNaN(Date.parse(date))) continue;
    const handle = c.handle ?? fallbackHandle;
    const note: SubstackPost = {
      id: `note-${c.id}`,
      title: noteTitle(c.body),
      link: handle ? `https://substack.com/@${handle}/note/c-${c.id}` : `https://substack.com/note/c-${c.id}`,
      publishedAt: new Date(date).toISOString(),
      kind: 'note',
    };
    const reactions = num(c.reaction_count);
    const restacks = num(c.restacks);
    const comments = num(c.children_count);
    if (reactions !== undefined) note.reactions = reactions;
    if (restacks !== undefined) note.restacks = restacks;
    if (comments !== undefined) note.comments = comments;
    notes.push(note);
  }
  notes.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0));
  return notes;
}

/** The author's recent Notes (first page of the public profile feed). */
export async function fetchSubstackNotes(profileId: number, handle: string | null): Promise<SubstackPost[]> {
  const feed = await getJson<NotesFeed>(`https://substack.com/api/v1/reader/feed/profile/${profileId}`);
  if (!feed) throw new SubstackFeedError('Notes feed unavailable');
  return parseSubstackNotes(feed, handle);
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
