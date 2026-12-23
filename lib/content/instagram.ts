/**
 * Instagram API with Instagram Login — thin, typed client.
 *
 * Covers exactly what the Content tab needs for the owner's own professional
 * account: the Business Login OAuth round-trip, long-lived token exchange and
 * refresh, the profile counters, account insights, and recent media with
 * per-post insights. Nothing here touches Redis; see lib/db/content-instagram.ts
 * for storage and lib/content/instagram-sync.ts for the orchestration.
 *
 * API facts this file relies on (Meta docs, read 2026-12-22):
 *   - authorize:   GET  https://www.instagram.com/oauth/authorize
 *   - short token: POST https://api.instagram.com/oauth/access_token (1 hour)
 *   - long token:  GET  https://graph.instagram.com/access_token?grant_type=ig_exchange_token (60 days)
 *   - refresh:     GET  https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token
 *                  (token must be ≥24h old and not expired; returns a fresh 60-day token)
 *   - graph:       https://graph.instagram.com/v27.0/me/...  (`me` resolves to the app-scoped id)
 *   - `impressions` is gone (v22+); `views` replaces it for both account and media insights.
 *   - `caption` on media is documented as Facebook-Login only, so it is requested
 *     opportunistically and dropped if the API rejects it.
 */

export const IG_GRAPH_VERSION = 'v27.0';
const GRAPH = `https://graph.instagram.com/${IG_GRAPH_VERSION}`;

/** Scopes requested at connect time. Insights needs basic + manage_insights;
 *  publishing / messages / comments are requested now so the generator and the
 *  DM bot (later milestones) don't force a re-consent. */
export const IG_SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_insights',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_messages',
] as const;

export function instagramConfig(): { appId: string; appSecret: string } | null {
  const appId = process.env.INSTAGRAM_APP_ID;
  const appSecret = process.env.INSTAGRAM_APP_SECRET;
  if (!appId || !appSecret) return null;
  return { appId, appSecret };
}

export function instagramRedirectUri(origin: string): string {
  return `${origin}/api/content/instagram/callback`;
}

export function buildAuthorizeUrl(opts: { appId: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    client_id: opts.appId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: IG_SCOPES.join(','),
    state: opts.state,
    // Hide the "log in with Facebook" option — this is the Instagram-Login variant.
    enable_fb_login: '0',
    // Always show the consent screen so a re-connect can widen scopes.
    force_reauth: 'true',
  });
  return `https://www.instagram.com/oauth/authorize?${params}`;
}

/* ------------------------------- errors ---------------------------------- */

export class InstagramApiError extends Error {
  status: number;
  code?: number;
  subcode?: number;
  type?: string;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'InstagramApiError';
    this.status = status;
    const err = (body as { error?: { code?: number; error_subcode?: number; type?: string } } | undefined)?.error;
    this.code = err?.code;
    this.subcode = err?.error_subcode;
    this.type = err?.type;
  }
  /** True when the token is dead (expired, revoked, password changed): the
   *  owner must reconnect. Meta signals this as OAuthException code 190. */
  get needsReconnect(): boolean {
    return this.code === 190 || this.status === 401;
  }
}

async function graphGet<T>(path: string, params: Record<string, string>, accessToken: string): Promise<T> {
  const qs = new URLSearchParams({ ...params, access_token: accessToken });
  const res = await fetch(`${GRAPH}/${path}?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) {
    const msg = (body as { error?: { message?: string } })?.error?.message ?? res.statusText;
    throw new InstagramApiError(`Instagram ${path} failed (${res.status}): ${msg}`, res.status, body);
  }
  return body as T;
}

/* -------------------------------- tokens --------------------------------- */

export interface ShortLivedToken {
  accessToken: string;
  userId: string;
  permissions: string[];
}

export async function exchangeCodeForShortLivedToken(opts: {
  appId: string;
  appSecret: string;
  redirectUri: string;
  code: string;
}): Promise<ShortLivedToken> {
  const form = new URLSearchParams({
    client_id: opts.appId,
    client_secret: opts.appSecret,
    grant_type: 'authorization_code',
    redirect_uri: opts.redirectUri,
    // Instagram appends a literal "#_" to the code in the redirect; strip it.
    code: opts.code.replace(/#_$/, ''),
  });
  const res = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: { access_token: string; user_id: string | number; permissions?: string | string[] }[];
    access_token?: string;
    user_id?: string | number;
    permissions?: string | string[];
    error_message?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new InstagramApiError(
      `Instagram code exchange failed (${res.status}): ${body.error_message ?? body.error?.message ?? res.statusText}`,
      res.status,
      body,
    );
  }
  // Docs show `{ data: [ {...} ] }`; older responses were flat. Accept both.
  const row = body.data?.[0] ?? body;
  if (!row.access_token) throw new InstagramApiError('Instagram code exchange returned no access_token', 502, body);
  const perms = row.permissions;
  return {
    accessToken: row.access_token,
    userId: String(row.user_id ?? ''),
    permissions: Array.isArray(perms) ? perms : perms ? perms.split(',').map((p) => p.trim()) : [],
  };
}

export interface LongLivedToken {
  accessToken: string;
  /** Unix seconds when the token expires (≈60 days out). */
  expiresAt: number;
}

interface LongLivedResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export async function exchangeForLongLivedToken(opts: { appSecret: string; shortLivedToken: string }): Promise<LongLivedToken> {
  const qs = new URLSearchParams({
    grant_type: 'ig_exchange_token',
    client_secret: opts.appSecret,
    access_token: opts.shortLivedToken,
  });
  const res = await fetch(`https://graph.instagram.com/access_token?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as Partial<LongLivedResponse> & { error?: { message?: string } };
  if (!res.ok || !body.access_token) {
    throw new InstagramApiError(
      `Instagram long-lived exchange failed (${res.status}): ${body.error?.message ?? res.statusText}`,
      res.status,
      body,
    );
  }
  return { accessToken: body.access_token, expiresAt: Math.floor(Date.now() / 1000) + (body.expires_in ?? 60 * 86400) };
}

export async function refreshLongLivedToken(currentToken: string): Promise<LongLivedToken> {
  const qs = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: currentToken });
  const res = await fetch(`https://graph.instagram.com/refresh_access_token?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as Partial<LongLivedResponse> & { error?: { message?: string } };
  if (!res.ok || !body.access_token) {
    throw new InstagramApiError(
      `Instagram token refresh failed (${res.status}): ${body.error?.message ?? res.statusText}`,
      res.status,
      body,
    );
  }
  return { accessToken: body.access_token, expiresAt: Math.floor(Date.now() / 1000) + (body.expires_in ?? 60 * 86400) };
}

/* -------------------------------- profile -------------------------------- */

export interface InstagramProfile {
  /** App-scoped id (what `me` resolves to). */
  id: string;
  /** Instagram professional account id (matches webhook ids). */
  userId: string;
  username: string;
  name: string;
  accountType: string;
  profilePictureUrl: string | null;
  followersCount: number;
  followsCount: number;
  mediaCount: number;
}

export async function fetchProfile(accessToken: string): Promise<InstagramProfile> {
  const raw = await graphGet<{
    id: string;
    user_id?: string | number;
    username?: string;
    name?: string;
    account_type?: string;
    profile_picture_url?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
  }>('me', { fields: 'id,user_id,username,name,account_type,profile_picture_url,followers_count,follows_count,media_count' }, accessToken);
  return {
    id: String(raw.id),
    userId: String(raw.user_id ?? raw.id),
    username: raw.username ?? '',
    name: raw.name ?? '',
    accountType: raw.account_type ?? '',
    profilePictureUrl: raw.profile_picture_url ?? null,
    followersCount: raw.followers_count ?? 0,
    followsCount: raw.follows_count ?? 0,
    mediaCount: raw.media_count ?? 0,
  };
}

/* ------------------------------- insights -------------------------------- */

/** Account metrics valid with period=day + metric_type=total_value. Split in
 *  two groups: the second depends on the profile having a website / action
 *  buttons and is allowed to fail without sinking the whole day. */
export const ACCOUNT_METRICS_CORE = [
  'reach',
  'views',
  'profile_views',
  'accounts_engaged',
  'total_interactions',
  'likes',
  'comments',
  'shares',
  'saves',
  'replies',
  'follows_and_unfollows',
] as const;
export const ACCOUNT_METRICS_EXTRA = ['website_clicks', 'profile_links_taps'] as const;

export type AccountMetricName = (typeof ACCOUNT_METRICS_CORE)[number] | (typeof ACCOUNT_METRICS_EXTRA)[number];
export type AccountInsights = Partial<Record<AccountMetricName, number>>;

interface InsightsResponse {
  data?: { name: string; total_value?: { value?: number }; values?: { value?: number; end_time?: string }[] }[];
}

async function fetchTotalValues(
  accessToken: string,
  metrics: readonly string[],
  sinceSec: number,
  untilSec: number,
): Promise<Record<string, number>> {
  const raw = await graphGet<InsightsResponse>(
    'me/insights',
    { metric: metrics.join(','), period: 'day', metric_type: 'total_value', since: String(sinceSec), until: String(untilSec) },
    accessToken,
  );
  const out: Record<string, number> = {};
  for (const row of raw.data ?? []) {
    const v = row.total_value?.value ?? row.values?.[0]?.value;
    if (typeof v === 'number') out[row.name] = v;
  }
  return out;
}

/**
 * Account insights for one UTC day (inclusive unix-second window). The core
 * group must succeed; the extra group is best-effort.
 */
export async function fetchAccountInsightsForDay(accessToken: string, sinceSec: number, untilSec: number): Promise<AccountInsights> {
  const core = await fetchTotalValues(accessToken, ACCOUNT_METRICS_CORE, sinceSec, untilSec);
  let extra: Record<string, number> = {};
  try {
    extra = await fetchTotalValues(accessToken, ACCOUNT_METRICS_EXTRA, sinceSec, untilSec);
  } catch (err) {
    // Rethrow only token death; a metric the account can't report is not an error.
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
  }
  return { ...core, ...extra } as AccountInsights;
}

/* --------------------------------- media --------------------------------- */

export type InstagramMediaType = 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM';

export interface InstagramMedia {
  id: string;
  mediaType: InstagramMediaType;
  caption: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string;
  /** ISO 8601 UTC. */
  timestamp: string;
  likeCount: number;
  commentsCount: number;
}

interface MediaRow {
  id: string;
  media_type?: string;
  caption?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
}

const MEDIA_FIELDS = 'id,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count';

export async function fetchRecentMedia(accessToken: string, limit = 25): Promise<InstagramMedia[]> {
  const params = { limit: String(limit) };
  let raw: { data?: MediaRow[] };
  try {
    raw = await graphGet<{ data?: MediaRow[] }>('me/media', { ...params, fields: `${MEDIA_FIELDS},caption` }, accessToken);
  } catch (err) {
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
    // `caption` is Facebook-Login-only per the docs; retry without it.
    raw = await graphGet<{ data?: MediaRow[] }>('me/media', { ...params, fields: MEDIA_FIELDS }, accessToken);
  }
  return (raw.data ?? []).map((m) => ({
    id: String(m.id),
    mediaType: (m.media_type as InstagramMediaType) ?? 'IMAGE',
    caption: m.caption ?? null,
    mediaUrl: m.media_url ?? null,
    thumbnailUrl: m.thumbnail_url ?? null,
    permalink: m.permalink ?? '',
    timestamp: m.timestamp ?? '',
    likeCount: m.like_count ?? 0,
    commentsCount: m.comments_count ?? 0,
  }));
}

export interface MediaInsights {
  views?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  saved?: number;
  shares?: number;
  totalInteractions?: number;
}

/** Metrics common to FEED and REELS media. Older posts (pre July 2024) may
 *  reject `views`; fall back to the reach-only set rather than drop the post. */
const MEDIA_METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions'] as const;
const MEDIA_METRICS_FALLBACK = ['reach', 'saved', 'total_interactions'] as const;

export async function fetchMediaInsights(accessToken: string, mediaId: string): Promise<MediaInsights | null> {
  const parse = (raw: InsightsResponse): MediaInsights => {
    const out: Record<string, number> = {};
    for (const row of raw.data ?? []) {
      const v = row.values?.[0]?.value ?? row.total_value?.value;
      if (typeof v === 'number') out[row.name] = v;
    }
    return {
      views: out.views,
      reach: out.reach,
      likes: out.likes,
      comments: out.comments,
      saved: out.saved,
      shares: out.shares,
      totalInteractions: out.total_interactions,
    };
  };
  try {
    return parse(await graphGet<InsightsResponse>(`${mediaId}/insights`, { metric: MEDIA_METRICS.join(',') }, accessToken));
  } catch (err) {
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
    try {
      return parse(await graphGet<InsightsResponse>(`${mediaId}/insights`, { metric: MEDIA_METRICS_FALLBACK.join(',') }, accessToken));
    } catch (err2) {
      if (err2 instanceof InstagramApiError && err2.needsReconnect) throw err2;
      return null;
    }
  }
}
