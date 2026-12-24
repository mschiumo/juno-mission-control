/**
 * Threads API — thin, typed client for the owner's own Threads profile.
 *
 * Covers the OAuth round-trip, long-lived token exchange + refresh, the
 * profile, user insights, recent posts and per-post insights. Nothing here
 * touches Redis; see lib/db/content-threads.ts for storage and
 * lib/content/threads-sync.ts for orchestration.
 *
 * API facts (Meta docs, read 2026-12-23):
 *   - Threads is its own *use case* on the Meta app and has its own
 *     "Threads app ID" / "Threads app secret" (Use cases → Access the Threads
 *     API → Customize → Settings), distinct from the Meta app id/secret on
 *     App settings → Basic. Threads rejects the Meta app id as "No app ID
 *     was sent" and the Meta secret as "Invalid client_secret". Tokens from Unified Login do
 *     not work here: Threads needs its own OAuth.
 *   - authorize: https://threads.com/oauth/authorize?client_id&redirect_uri&scope&response_type=code&state
 *     (the redirect carries a literal "#_" suffix that must be stripped)
 *   - short token: POST https://graph.threads.net/oauth/access_token (form body,
 *     grant_type=authorization_code) → { access_token, user_id } · 1h
 *   - long-lived: GET  https://graph.threads.net/access_token?grant_type=th_exchange_token
 *                 → { access_token, token_type, expires_in } · 60 days
 *   - refresh:    GET  https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token
 *                 token must be ≥24h old and not expired; new 60-day lease
 *   - graph:      https://graph.threads.net/v1.0/...
 *   - user insights: GET /{user-id}/threads_insights?metric=…&since&until
 *     `views` is a time series; likes/replies/reposts/quotes are total_value;
 *     `clicks` is per-link; `followers_count` ignores since/until.
 *     Earliest allowed since: 1712991600 (2024-04-13).
 *   - media insights: GET /{media-id}/insights?metric=views,likes,replies,reposts,quotes,shares
 *   - posts: GET /me/threads?fields=… (no like_count: counts come from insights)
 *   - rate limit: 4800 × impressions calls per 24h (min 10 impressions).
 *   - Errors come in two shapes: Graph `{ error: { code, message } }` and the
 *     OAuth `{ error_type, code, error_message }`.
 */

export const THREADS_API_VERSION = 'v1.0';
const GRAPH_HOST = 'https://graph.threads.net';
const GRAPH = `${GRAPH_HOST}/${THREADS_API_VERSION}`;
const AUTHORIZE = 'https://threads.com/oauth/authorize';

/** threads_basic is mandatory; manage_insights gives the numbers. Publishing
 *  and replies are requested now so the generator (later) needs no re-consent. */
export const THREADS_SCOPES = [
  'threads_basic',
  'threads_manage_insights',
  'threads_content_publish',
  'threads_read_replies',
  'threads_manage_replies',
] as const;

export const THREADS_INSIGHTS_SCOPE = 'threads_manage_insights';

export interface ThreadsConfig {
  appId: string;
  appSecret: string;
}

export function threadsConfig(): ThreadsConfig | null {
  const appId = process.env.THREADS_APP_ID;
  const appSecret = process.env.THREADS_APP_SECRET;
  if (!appId || !appSecret) return null;
  return { appId, appSecret };
}

export function threadsRedirectUri(origin: string): string {
  return `${origin}/api/content/threads/callback`;
}

export function buildThreadsAuthorizeUrl(opts: { appId: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    client_id: opts.appId,
    redirect_uri: opts.redirectUri,
    scope: THREADS_SCOPES.join(','),
    response_type: 'code',
    state: opts.state,
  });
  return `${AUTHORIZE}?${params}`;
}

/* ------------------------------- errors ---------------------------------- */

interface GraphErrorBody {
  error?: { code?: number; error_subcode?: number; type?: string; message?: string };
  error_type?: string;
  code?: number;
  error_message?: string;
}

export class ThreadsApiError extends Error {
  status: number;
  code?: number;
  subcode?: number;
  type?: string;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'ThreadsApiError';
    this.status = status;
    const b = (body ?? {}) as GraphErrorBody;
    this.code = b.error?.code ?? b.code;
    this.subcode = b.error?.error_subcode;
    this.type = b.error?.type ?? b.error_type;
    // Same as Instagram: "API access blocked." says nothing on its own, so the
    // stored error keeps the code (and subcode) Meta sent with it.
    if (typeof this.code === 'number') this.message += ` [code ${this.code}${typeof this.subcode === 'number' ? `/${this.subcode}` : ''}]`;
  }
  /** Token dead (expired, revoked, permissions withdrawn): reconnect. */
  get needsReconnect(): boolean {
    return this.code === 190 || this.status === 401;
  }
  /** Refused for a missing permission (#10, #200–#299). */
  get isPermissionError(): boolean {
    return this.code === 10 || (typeof this.code === 'number' && this.code >= 200 && this.code <= 299);
  }
}

/** Threads echoes a rejected client_secret back in the message
 *  ("Invalid client_secret: <value>"); never let that reach logs or the UI. */
function scrubSecret(message: string): string {
  return message.replace(/(client_secret\s*:?\s*)[0-9a-f]{16,}/gi, '$1[redacted]');
}

function errorMessage(body: unknown, fallback: string): string {
  const b = (body ?? {}) as GraphErrorBody;
  return scrubSecret(b.error?.message ?? b.error_message ?? fallback);
}

async function graphGet<T>(path: string, params: Record<string, string>, accessToken: string, base = GRAPH): Promise<T> {
  const qs = new URLSearchParams({ ...params, access_token: accessToken });
  const res = await fetch(`${base}/${path}?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) {
    throw new ThreadsApiError(`Threads ${path} failed (${res.status}): ${errorMessage(body, res.statusText)}`, res.status, body);
  }
  return body as T;
}

/* -------------------------------- tokens --------------------------------- */

export interface ShortLivedToken {
  accessToken: string;
  /** Threads user id, read as a string (the API sends a number that can lose precision). */
  userId: string;
}

export async function exchangeCodeForShortLivedToken(opts: {
  appId: string;
  appSecret: string;
  redirectUri: string;
  code: string;
}): Promise<ShortLivedToken> {
  const body = new URLSearchParams({
    client_id: opts.appId,
    client_secret: opts.appSecret,
    grant_type: 'authorization_code',
    redirect_uri: opts.redirectUri,
    code: opts.code.replace(/#.*$/, ''),
  });
  const res = await fetch(`${GRAPH_HOST}/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
  });
  // Read as text first so a huge numeric user_id can be captured losslessly.
  const text = await res.text();
  let parsed: { access_token?: string; user_id?: number | string } = {};
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    parsed = {};
  }
  if (!res.ok || !parsed.access_token) {
    throw new ThreadsApiError(`Threads code exchange failed (${res.status}): ${errorMessage(parsed, res.statusText)}`, res.status, parsed);
  }
  const idMatch = text.match(/"user_id"\s*:\s*"?(\d+)"?/);
  return { accessToken: parsed.access_token, userId: idMatch?.[1] ?? String(parsed.user_id ?? '') };
}

export interface LongLivedToken {
  accessToken: string;
  /** Unix seconds. */
  expiresAt: number;
}

function parseLongLived(body: { access_token?: string; expires_in?: number }, status: number, what: string): LongLivedToken {
  if (!body.access_token) throw new ThreadsApiError(`Threads ${what} failed (${status}): ${errorMessage(body, 'no token')}`, status, body);
  const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 60 * 86400;
  return { accessToken: body.access_token, expiresAt: Math.floor(Date.now() / 1000) + expiresIn };
}

export async function exchangeForLongLivedToken(opts: { appSecret: string; shortLivedToken: string }): Promise<LongLivedToken> {
  const qs = new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: opts.appSecret, access_token: opts.shortLivedToken });
  const res = await fetch(`${GRAPH_HOST}/access_token?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  return parseLongLived(body, res.status, 'long-lived exchange');
}

export async function refreshLongLivedToken(accessToken: string): Promise<LongLivedToken> {
  const qs = new URLSearchParams({ grant_type: 'th_refresh_token', access_token: accessToken });
  const res = await fetch(`${GRAPH_HOST}/refresh_access_token?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  return parseLongLived(body, res.status, 'token refresh');
}

/* -------------------------------- profile -------------------------------- */

export interface ThreadsProfile {
  id: string;
  username: string;
  name: string;
  profilePictureUrl: string | null;
  biography: string | null;
  isVerified: boolean;
}

export async function fetchThreadsProfile(accessToken: string): Promise<ThreadsProfile> {
  const raw = await graphGet<{
    id: string;
    username?: string;
    name?: string;
    threads_profile_picture_url?: string;
    threads_biography?: string;
    is_verified?: boolean;
  }>('me', { fields: 'id,username,name,threads_profile_picture_url,threads_biography,is_verified' }, accessToken);
  return {
    id: String(raw.id),
    username: raw.username ?? '',
    name: raw.name ?? '',
    profilePictureUrl: raw.threads_profile_picture_url ?? null,
    biography: raw.threads_biography ?? null,
    isVerified: !!raw.is_verified,
  };
}

/* ------------------------------- insights -------------------------------- */

/** Earliest `since` the API accepts (2024-04-13 UTC). */
export const THREADS_INSIGHTS_EPOCH = 1712991600;

export const THREADS_USER_METRICS = ['views', 'likes', 'replies', 'reposts', 'quotes', 'clicks'] as const;
export type ThreadsUserMetric = (typeof THREADS_USER_METRICS)[number];
export type ThreadsUserInsights = Partial<Record<ThreadsUserMetric, number>>;

interface InsightsResponse {
  data?: {
    name: string;
    period?: string;
    total_value?: { value?: number };
    values?: { value?: number; end_time?: string }[];
    link_total_values?: { value?: number; link_url?: string }[];
  }[];
}

function readMetric(row: NonNullable<InsightsResponse['data']>[number]): number | undefined {
  if (row.total_value && typeof row.total_value.value === 'number') return row.total_value.value;
  if (row.link_total_values) return row.link_total_values.reduce((acc, l) => acc + (l.value ?? 0), 0);
  if (row.values) return row.values.reduce((acc, v) => acc + (typeof v.value === 'number' ? v.value : 0), 0);
  return undefined;
}

/**
 * User insights for one UTC day (inclusive unix-second window). `views` comes
 * back as a time series; one day's window yields one point, which we sum.
 */
export async function fetchThreadsUserInsightsForDay(accessToken: string, userId: string, sinceSec: number, untilSec: number): Promise<ThreadsUserInsights> {
  const raw = await graphGet<InsightsResponse>(
    `${userId}/threads_insights`,
    { metric: THREADS_USER_METRICS.join(','), since: String(Math.max(sinceSec, THREADS_INSIGHTS_EPOCH)), until: String(untilSec) },
    accessToken,
  );
  const out: Record<string, number> = {};
  for (const row of raw.data ?? []) {
    const v = readMetric(row);
    if (typeof v === 'number') out[row.name] = v;
  }
  return out as ThreadsUserInsights;
}

/** Current follower count (lifetime metric; since/until are not allowed). */
export async function fetchThreadsFollowersCount(accessToken: string, userId: string): Promise<number | null> {
  const raw = await graphGet<InsightsResponse>(`${userId}/threads_insights`, { metric: 'followers_count' }, accessToken);
  const row = raw.data?.find((r) => r.name === 'followers_count');
  const v = row ? readMetric(row) : undefined;
  return typeof v === 'number' ? v : null;
}

/* --------------------------------- posts --------------------------------- */

export type ThreadsMediaType = 'TEXT_POST' | 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM' | 'AUDIO' | 'REPOST_FACADE';

export interface ThreadsMedia {
  id: string;
  mediaType: ThreadsMediaType;
  text: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string;
  /** ISO 8601. */
  timestamp: string;
  isQuotePost: boolean;
}

interface MediaRow {
  id: string;
  media_type?: string;
  text?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  is_quote_post?: boolean;
}

const MEDIA_FIELDS = 'id,media_type,text,media_url,thumbnail_url,permalink,timestamp,is_quote_post';

export async function fetchRecentThreads(accessToken: string, limit = 25): Promise<ThreadsMedia[]> {
  const raw = await graphGet<{ data?: MediaRow[] }>('me/threads', { fields: MEDIA_FIELDS, limit: String(limit) }, accessToken);
  return (raw.data ?? []).map((m) => ({
    id: String(m.id),
    mediaType: (m.media_type as ThreadsMediaType) ?? 'TEXT_POST',
    text: m.text ?? null,
    mediaUrl: m.media_url ?? null,
    thumbnailUrl: m.thumbnail_url ?? null,
    permalink: m.permalink ?? '',
    timestamp: m.timestamp ?? '',
    isQuotePost: !!m.is_quote_post,
  }));
}

export interface ThreadsMediaInsights {
  views?: number;
  likes?: number;
  replies?: number;
  reposts?: number;
  quotes?: number;
  shares?: number;
}

const MEDIA_METRICS = ['views', 'likes', 'replies', 'reposts', 'quotes', 'shares'] as const;
const MEDIA_METRICS_FALLBACK = ['likes', 'replies', 'reposts', 'quotes'] as const;

/** Per-post insights, with the reason when they cannot be read (so the sync
 *  can tell the owner about a missing permission instead of storing null). */
export async function fetchThreadsMediaInsights(accessToken: string, mediaId: string): Promise<{ insights: ThreadsMediaInsights | null; error?: ThreadsApiError }> {
  const parse = (raw: InsightsResponse): ThreadsMediaInsights => {
    const out: Record<string, number> = {};
    for (const row of raw.data ?? []) {
      const v = readMetric(row);
      if (typeof v === 'number') out[row.name] = v;
    }
    return { views: out.views, likes: out.likes, replies: out.replies, reposts: out.reposts, quotes: out.quotes, shares: out.shares };
  };
  try {
    return { insights: parse(await graphGet<InsightsResponse>(`${mediaId}/insights`, { metric: MEDIA_METRICS.join(',') }, accessToken)) };
  } catch (err) {
    if (err instanceof ThreadsApiError && err.needsReconnect) throw err;
    if (err instanceof ThreadsApiError && err.isPermissionError) return { insights: null, error: err };
    try {
      return { insights: parse(await graphGet<InsightsResponse>(`${mediaId}/insights`, { metric: MEDIA_METRICS_FALLBACK.join(',') }, accessToken)) };
    } catch (err2) {
      if (err2 instanceof ThreadsApiError && err2.needsReconnect) throw err2;
      return { insights: null, error: err2 instanceof ThreadsApiError ? err2 : undefined };
    }
  }
}
