/**
 * TikTok Display API — thin, typed client for the owner's own TikTok account.
 *
 * Covers Login Kit (OAuth), token refresh, the user profile with stats, and
 * the user's public video list with counts. Nothing here touches Redis; see
 * lib/db/content-tiktok.ts for storage and lib/content/tiktok-sync.ts for
 * orchestration.
 *
 * API facts (TikTok for Developers docs, read 2026-12-24):
 *   - authorize: https://www.tiktok.com/v2/auth/authorize/?client_key&scope&response_type=code&redirect_uri&state
 *     The redirect URI must be https, no query string, and listed on the app's
 *     Login Kit product. No PKCE for web apps.
 *   - token:     POST https://open.tiktokapis.com/v2/oauth/token/ (form body)
 *                grant_type=authorization_code → { access_token (2h), refresh_token (180d), open_id, scope }
 *   - refresh:   same endpoint, grant_type=refresh_token. The refresh token
 *                ROTATES: every refresh returns a new one and the old one dies.
 *   - user:      GET  https://open.tiktokapis.com/v2/user/info/?fields=…  (Bearer)
 *                follower/likes/video counts need `user.info.stats`, username
 *                needs `user.info.profile` (split out of user.info.basic in 2024).
 *   - videos:    POST https://open.tiktokapis.com/v2/video/list/?fields=…  body { cursor, max_count ≤ 20 }
 *                public videos only, newest first; create_time is unix SECONDS,
 *                the paging cursor is unix MILLISECONDS. cover_image_url expires in 6h.
 *   - there is NO insights/time-series endpoint for personal accounts: the
 *     sync snapshots lifetime totals daily and the UI diffs them.
 *   - rate limit: 600 requests/min per endpoint.
 *   - errors: API calls answer { error: { code: 'ok' | 'access_token_invalid' |
 *     'scope_not_authorized' | 'rate_limit_exceeded' | …, message, log_id } };
 *     the OAuth endpoint answers { error: 'invalid_grant' | …, error_description, log_id }.
 */

const AUTHORIZE = 'https://www.tiktok.com/v2/auth/authorize/';
const TOKEN = 'https://open.tiktokapis.com/v2/oauth/token/';
const API = 'https://open.tiktokapis.com/v2';

/** basic is mandatory; profile gives the handle, stats the counts, video.list the posts. */
export const TIKTOK_SCOPES = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list'] as const;
export const TIKTOK_STATS_SCOPE = 'user.info.stats';

export interface TikTokConfig {
  clientKey: string;
  clientSecret: string;
}

export function tiktokConfig(): TikTokConfig | null {
  const clientKey = process.env.TIKTOK_CLIENT_KEY;
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET;
  if (!clientKey || !clientSecret) return null;
  return { clientKey, clientSecret };
}

export function tiktokRedirectUri(origin: string): string {
  return `${origin}/api/content/tiktok/callback`;
}

export function buildTikTokAuthorizeUrl(opts: { clientKey: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    client_key: opts.clientKey,
    scope: TIKTOK_SCOPES.join(','),
    response_type: 'code',
    redirect_uri: opts.redirectUri,
    state: opts.state,
  });
  return `${AUTHORIZE}?${params}`;
}

/* ------------------------------- errors ---------------------------------- */

interface ApiErrorBody {
  error?: { code?: string; message?: string; log_id?: string } | string;
  error_description?: string;
  log_id?: string;
}

const RECONNECT_CODES = new Set(['access_token_invalid', 'invalid_grant', 'invalid_token', 'token_expired']);
const PERMISSION_CODES = new Set(['scope_not_authorized', 'scope_permission_missed', 'insufficient_scope']);

export class TikTokApiError extends Error {
  status: number;
  code?: string;
  logId?: string;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'TikTokApiError';
    this.status = status;
    const b = (body ?? {}) as ApiErrorBody;
    this.code = typeof b.error === 'string' ? b.error : b.error?.code;
    this.logId = typeof b.error === 'object' ? b.error?.log_id : b.log_id;
    if (this.code && this.code !== 'ok') this.message += ` [${this.code}]`;
  }
  /** Token dead (expired, revoked, refresh token rotated away): reconnect. */
  get needsReconnect(): boolean {
    return this.status === 401 || (!!this.code && RECONNECT_CODES.has(this.code));
  }
  /** The login did not grant a scope the call needs. */
  get isPermissionError(): boolean {
    return !!this.code && PERMISSION_CODES.has(this.code);
  }
  get isRateLimited(): boolean {
    return this.status === 429 || this.code === 'rate_limit_exceeded';
  }
}

/** TikTok does not echo secrets today; keep the guard anyway. */
function scrubSecret(message: string): string {
  return message.replace(/(client_secret\s*[:=]?\s*)[A-Za-z0-9_-]{16,}/gi, '$1[redacted]');
}

function errorMessage(body: unknown, fallback: string): string {
  const b = (body ?? {}) as ApiErrorBody;
  const msg = typeof b.error === 'object' ? b.error?.message : b.error_description;
  return scrubSecret(msg || fallback);
}

function apiFailed(body: unknown): boolean {
  const b = (body ?? {}) as ApiErrorBody;
  return typeof b.error === 'object' && !!b.error?.code && b.error.code !== 'ok';
}

/* -------------------------------- tokens --------------------------------- */

export interface TikTokToken {
  accessToken: string;
  /** Unix seconds. Access tokens live 2 hours. */
  expiresAt: number;
  refreshToken: string;
  /** Unix seconds. Refresh tokens live 180 days and rotate on every refresh. */
  refreshExpiresAt: number;
  openId: string;
  scopes: string[];
}

interface TokenBody {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  open_id?: string;
  scope?: string;
}

async function tokenRequest(params: Record<string, string>, what: string): Promise<TikTokToken> {
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams(params),
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => ({}))) as TokenBody & ApiErrorBody;
  if (!res.ok || !body.access_token || !body.refresh_token) {
    throw new TikTokApiError(`TikTok ${what} failed (${res.status}): ${errorMessage(body, res.statusText || 'no token')}`, res.status, body);
  }
  const now = Math.floor(Date.now() / 1000);
  return {
    accessToken: body.access_token,
    expiresAt: now + (typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 7200),
    refreshToken: body.refresh_token,
    refreshExpiresAt: now + (typeof body.refresh_expires_in === 'number' && body.refresh_expires_in > 0 ? body.refresh_expires_in : 180 * 86400),
    openId: body.open_id ?? '',
    scopes: (body.scope ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

export function exchangeCodeForTikTokToken(opts: { clientKey: string; clientSecret: string; redirectUri: string; code: string }): Promise<TikTokToken> {
  return tokenRequest(
    {
      client_key: opts.clientKey,
      client_secret: opts.clientSecret,
      code: opts.code,
      grant_type: 'authorization_code',
      redirect_uri: opts.redirectUri,
    },
    'code exchange',
  );
}

export function refreshTikTokToken(opts: { clientKey: string; clientSecret: string; refreshToken: string }): Promise<TikTokToken> {
  return tokenRequest(
    { client_key: opts.clientKey, client_secret: opts.clientSecret, grant_type: 'refresh_token', refresh_token: opts.refreshToken },
    'token refresh',
  );
}

/* ------------------------------- requests -------------------------------- */

async function apiCall<T>(method: 'GET' | 'POST', path: string, fields: readonly string[], accessToken: string, json?: unknown): Promise<T> {
  const res = await fetch(`${API}/${path}?fields=${fields.join(',')}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok || apiFailed(body)) {
    throw new TikTokApiError(`TikTok ${path} failed (${res.status}): ${errorMessage(body, res.statusText)}`, res.status, body);
  }
  return body as T;
}

/* --------------------------------- user ---------------------------------- */

export interface TikTokUser {
  openId: string;
  unionId: string | null;
  displayName: string;
  /** Needs user.info.profile; empty when the scope was not granted. */
  username: string;
  avatarUrl: string | null;
  profileDeepLink: string | null;
  isVerified: boolean;
  /** Need user.info.stats; null when the scope was not granted. */
  followerCount: number | null;
  followingCount: number | null;
  likesCount: number | null;
  videoCount: number | null;
}

const USER_FIELDS = [
  'open_id',
  'union_id',
  'avatar_url',
  'display_name',
  'username',
  'profile_deep_link',
  'is_verified',
  'follower_count',
  'following_count',
  'likes_count',
  'video_count',
] as const;

interface UserRow {
  open_id?: string;
  union_id?: string;
  avatar_url?: string;
  display_name?: string;
  username?: string;
  profile_deep_link?: string;
  is_verified?: boolean;
  follower_count?: number;
  following_count?: number;
  likes_count?: number;
  video_count?: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export async function fetchTikTokUser(accessToken: string): Promise<TikTokUser> {
  const raw = await apiCall<{ data?: { user?: UserRow } }>('GET', 'user/info/', USER_FIELDS, accessToken);
  const u = raw.data?.user ?? {};
  return {
    openId: u.open_id ?? '',
    unionId: u.union_id ?? null,
    displayName: u.display_name ?? '',
    username: u.username ?? '',
    avatarUrl: u.avatar_url ?? null,
    profileDeepLink: u.profile_deep_link ?? null,
    isVerified: !!u.is_verified,
    followerCount: num(u.follower_count),
    followingCount: num(u.following_count),
    likesCount: num(u.likes_count),
    videoCount: num(u.video_count),
  };
}

/* -------------------------------- videos --------------------------------- */

export interface TikTokVideo {
  id: string;
  title: string;
  description: string;
  /** Expires ~6h after the call; the UI falls back to an icon. */
  coverImageUrl: string | null;
  shareUrl: string;
  embedLink: string | null;
  /** ISO 8601 (from create_time, unix seconds). */
  createdAt: string;
  /** Seconds. */
  duration: number | null;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  shareCount: number;
}

const VIDEO_FIELDS = [
  'id',
  'create_time',
  'cover_image_url',
  'share_url',
  'embed_link',
  'video_description',
  'title',
  'duration',
  'view_count',
  'like_count',
  'comment_count',
  'share_count',
] as const;

interface VideoRow {
  id?: string | number;
  create_time?: number;
  cover_image_url?: string;
  share_url?: string;
  embed_link?: string;
  video_description?: string;
  title?: string;
  duration?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
}

export interface TikTokVideoPage {
  videos: TikTokVideo[];
  /** Pass back as `cursor` while `hasMore` (unix milliseconds). */
  cursor: number | null;
  hasMore: boolean;
}

export async function fetchTikTokVideos(accessToken: string, opts: { cursor?: number | null; maxCount?: number } = {}): Promise<TikTokVideoPage> {
  const body: { max_count: number; cursor?: number } = { max_count: Math.min(Math.max(opts.maxCount ?? 20, 1), 20) };
  if (typeof opts.cursor === 'number') body.cursor = opts.cursor;
  const raw = await apiCall<{ data?: { videos?: VideoRow[]; cursor?: number; has_more?: boolean } }>('POST', 'video/list/', VIDEO_FIELDS, accessToken, body);
  const videos = (raw.data?.videos ?? [])
    .filter((v) => v.id !== undefined && v.id !== null)
    .map((v) => ({
      id: String(v.id),
      title: v.title ?? '',
      description: v.video_description ?? '',
      coverImageUrl: v.cover_image_url ?? null,
      shareUrl: v.share_url ?? '',
      embedLink: v.embed_link ?? null,
      createdAt: new Date((v.create_time ?? 0) * 1000).toISOString(),
      duration: num(v.duration),
      viewCount: num(v.view_count) ?? 0,
      likeCount: num(v.like_count) ?? 0,
      commentCount: num(v.comment_count) ?? 0,
      shareCount: num(v.share_count) ?? 0,
    }));
  return { videos, cursor: num(raw.data?.cursor), hasMore: !!raw.data?.has_more };
}
