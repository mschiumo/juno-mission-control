/**
 * Instagram API with Unified Login — thin, typed client.
 *
 * Covers exactly what the Content tab needs for the owner's own professional
 * account: the Unified Login OAuth round-trip, the connected-account lookup,
 * the profile counters, account insights, and recent media with per-post
 * insights. Nothing here touches Redis; see lib/db/content-instagram.ts for
 * storage and lib/content/instagram-sync.ts for the orchestration.
 *
 * API facts this file relies on (Meta docs, read 2026-12-23):
 *   - Unified Login is the only setup Meta offers new apps; the Instagram-Login
 *     and Facebook-Login variants are legacy. It needs a business portfolio
 *     that owns the app and a *configuration* (permissions + assets) created in
 *     App Dashboard → Instagram → API setup with Unified login. Its id goes in
 *     INSTAGRAM_CONFIG_ID; the client id / secret are the *Meta* app's.
 *   - authorize: GET https://www.facebook.com/{v}/dialog/oauth?client_id&config_id&redirect_uri&response_type=code&state
 *   - token:     GET https://graph.facebook.com/{v}/oauth/access_token?client_id&client_secret&redirect_uri&code
 *                → a Business Integration System User Access Token. Lifetime
 *                is set on the configuration (60 days or never); there is no
 *                refresh call — an expired token means reconnect.
 *   - account:   GET /me/assigned_instagram_accounts?fields=id,username
 *                (`me` is the system user, not the Instagram account, so every
 *                other call puts the Instagram account id in the path.)
 *   - graph:     https://graph.facebook.com/{v}/<ig-account-id>/...
 *   - `impressions` is gone (v22+); `views` replaces it for both account and media insights.
 */

export const IG_GRAPH_VERSION = 'v27.0';
const GRAPH = `https://graph.facebook.com/${IG_GRAPH_VERSION}`;

/** Permissions the Unified Login *configuration* should carry (set in App
 *  Dashboard, not in the authorize URL). Insights needs basic + manage_insights;
 *  publishing / messages / comments are included now so the generator and the
 *  DM bot (later milestones) don't force a re-consent. */
export const IG_SCOPES = [
  'instagram_basic',
  'instagram_manage_insights',
  'instagram_content_publish',
  'instagram_manage_comments',
  'instagram_manage_messages',
] as const;

export interface InstagramConfig {
  appId: string;
  appSecret: string;
  configId: string;
}

export function instagramConfig(): InstagramConfig | null {
  const appId = process.env.INSTAGRAM_APP_ID;
  const appSecret = process.env.INSTAGRAM_APP_SECRET;
  const configId = process.env.INSTAGRAM_CONFIG_ID;
  if (!appId || !appSecret || !configId) return null;
  return { appId, appSecret, configId };
}

export function instagramRedirectUri(origin: string): string {
  return `${origin}/api/content/instagram/callback`;
}

export function buildAuthorizeUrl(opts: { appId: string; configId: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    client_id: opts.appId,
    config_id: opts.configId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    state: opts.state,
  });
  return `https://www.facebook.com/${IG_GRAPH_VERSION}/dialog/oauth?${params}`;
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
    // Meta's wording alone rarely says what is wrong ("API access blocked."
    // covers app, business and account restrictions); keep the codes with it.
    if (typeof this.code === 'number') this.message += ` [code ${this.code}${typeof this.subcode === 'number' ? `/${this.subcode}` : ''}]`;
  }
  /** True when the token is dead (expired, revoked, password changed): the
   *  owner must reconnect. Meta signals this as OAuthException code 190. */
  get needsReconnect(): boolean {
    return this.code === 190 || this.status === 401;
  }
  /** True when Meta refused the call for lack of a permission (#10, #200–#299):
   *  the login configuration is missing a scope, not the token. */
  get isPermissionError(): boolean {
    return this.code === 10 || (typeof this.code === 'number' && this.code >= 200 && this.code <= 299);
  }
}

/** The scope insights calls need; surfaced by name in the UI when missing. */
export const IG_INSIGHTS_SCOPE = 'instagram_manage_insights';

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

export interface AccessToken {
  accessToken: string;
  /** Unix seconds when the token expires, or null when the configuration
   *  issues non-expiring tokens. */
  expiresAt: number | null;
}

export async function exchangeCodeForToken(opts: {
  appId: string;
  appSecret: string;
  redirectUri: string;
  code: string;
}): Promise<AccessToken> {
  const qs = new URLSearchParams({
    client_id: opts.appId,
    client_secret: opts.appSecret,
    redirect_uri: opts.redirectUri,
    // Facebook appends a literal "#_=_" to the redirect; strip any fragment.
    code: opts.code.replace(/#.*$/, ''),
  });
  const res = await fetch(`${GRAPH}/oauth/access_token?${qs}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    token_type?: string;
    expires_in?: number;
    error?: { message?: string };
  };
  if (!res.ok || !body.access_token) {
    throw new InstagramApiError(
      `Instagram code exchange failed (${res.status}): ${body.error?.message ?? res.statusText}`,
      res.status,
      body,
    );
  }
  const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : null;
  return { accessToken: body.access_token, expiresAt: expiresIn ? Math.floor(Date.now() / 1000) + expiresIn : null };
}

/* ------------------------------ permissions ------------------------------ */

/**
 * The permissions actually carried by the token, via /debug_token with the
 * app token. Business-integration system user tokens have no /me/permissions,
 * so this is the only way to tell the owner *which* scope the configuration
 * is missing. Best-effort: returns null when the lookup itself fails.
 */
export async function fetchGrantedPermissions(opts: { appId: string; appSecret: string; accessToken: string }): Promise<string[] | null> {
  try {
    const raw = await graphGet<{ data?: { scopes?: string[]; granular_scopes?: { scope: string }[] } }>(
      'debug_token',
      { input_token: opts.accessToken },
      `${opts.appId}|${opts.appSecret}`,
    );
    const scopes = new Set<string>(raw.data?.scopes ?? []);
    for (const g of raw.data?.granular_scopes ?? []) if (g?.scope) scopes.add(g.scope);
    return [...scopes].sort();
  } catch {
    return null;
  }
}

/* -------------------------------- account -------------------------------- */

export interface AssignedInstagramAccount {
  id: string;
  username: string;
}

/** The Instagram professional account(s) the owner shared at login. The
 *  system user behind the token is not an Instagram account, so this lookup
 *  is what gives every later call its path id. */
export async function fetchAssignedInstagramAccounts(accessToken: string): Promise<AssignedInstagramAccount[]> {
  const raw = await graphGet<{ data?: { id: string; username?: string }[] }>(
    'me/assigned_instagram_accounts',
    { fields: 'id,username' },
    accessToken,
  );
  return (raw.data ?? []).map((a) => ({ id: String(a.id), username: a.username ?? '' }));
}

/** The business portfolio the token belongs to (informational). */
export async function fetchClientBusinessId(accessToken: string): Promise<string | null> {
  try {
    const raw = await graphGet<{ client_business_id?: string | number }>('me', { fields: 'client_business_id' }, accessToken);
    return raw.client_business_id ? String(raw.client_business_id) : null;
  } catch (err) {
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
    return null;
  }
}

/* -------------------------------- profile -------------------------------- */

export interface InstagramProfile {
  /** Instagram account id on graph.facebook.com — the path id for every call. */
  id: string;
  /** Legacy Instagram user id (`ig_id`), kept for cross-referencing. */
  userId: string;
  username: string;
  name: string;
  accountType: string;
  profilePictureUrl: string | null;
  followersCount: number;
  followsCount: number;
  mediaCount: number;
}

export async function fetchProfile(accessToken: string, igAccountId: string): Promise<InstagramProfile> {
  const raw = await graphGet<{
    id: string;
    ig_id?: string | number;
    username?: string;
    name?: string;
    profile_picture_url?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
  }>(igAccountId, { fields: 'id,ig_id,username,name,profile_picture_url,followers_count,follows_count,media_count' }, accessToken);
  return {
    id: String(raw.id),
    userId: String(raw.ig_id ?? raw.id),
    username: raw.username ?? '',
    name: raw.name ?? '',
    // The graph.facebook.com IG User node has no account_type field.
    accountType: '',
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
  igAccountId: string,
  metrics: readonly string[],
  sinceSec: number,
  untilSec: number,
): Promise<Record<string, number>> {
  const raw = await graphGet<InsightsResponse>(
    `${igAccountId}/insights`,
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
export async function fetchAccountInsightsForDay(
  accessToken: string,
  igAccountId: string,
  sinceSec: number,
  untilSec: number,
): Promise<AccountInsights> {
  const core = await fetchTotalValues(accessToken, igAccountId, ACCOUNT_METRICS_CORE, sinceSec, untilSec);
  let extra: Record<string, number> = {};
  try {
    extra = await fetchTotalValues(accessToken, igAccountId, ACCOUNT_METRICS_EXTRA, sinceSec, untilSec);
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

export async function fetchRecentMedia(accessToken: string, igAccountId: string, limit = 25): Promise<InstagramMedia[]> {
  const params = { limit: String(limit) };
  let raw: { data?: MediaRow[] };
  try {
    raw = await graphGet<{ data?: MediaRow[] }>(`${igAccountId}/media`, { ...params, fields: `${MEDIA_FIELDS},caption` }, accessToken);
  } catch (err) {
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
    // Some accounts reject `caption`; retry without it rather than drop the list.
    raw = await graphGet<{ data?: MediaRow[] }>(`${igAccountId}/media`, { ...params, fields: MEDIA_FIELDS }, accessToken);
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
  return (await fetchMediaInsightsDetailed(accessToken, mediaId)).insights;
}

/** Same as fetchMediaInsights but keeps the reason a post's insights could not
 *  be read, so the sync can tell the owner about a missing permission instead
 *  of quietly storing null for every post. */
export async function fetchMediaInsightsDetailed(
  accessToken: string,
  mediaId: string,
): Promise<{ insights: MediaInsights | null; error?: InstagramApiError }> {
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
    return { insights: parse(await graphGet<InsightsResponse>(`${mediaId}/insights`, { metric: MEDIA_METRICS.join(',') }, accessToken)) };
  } catch (err) {
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
    // A permission refusal won't change with a smaller metric set; report it.
    if (err instanceof InstagramApiError && err.isPermissionError) return { insights: null, error: err };
    try {
      return { insights: parse(await graphGet<InsightsResponse>(`${mediaId}/insights`, { metric: MEDIA_METRICS_FALLBACK.join(',') }, accessToken)) };
    } catch (err2) {
      if (err2 instanceof InstagramApiError && err2.needsReconnect) throw err2;
      return { insights: null, error: err2 instanceof InstagramApiError ? err2 : undefined };
    }
  }
}
