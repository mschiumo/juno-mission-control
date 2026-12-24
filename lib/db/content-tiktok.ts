/**
 * Content tab · TikTok storage. Same shape as Threads', own namespace:
 *
 *   content:tiktok:conn:<userId>         connection (both tokens sealed at rest)
 *   content:tiktok:oauth_state:<userId>  10-minute CSRF nonce
 *   content:tiktok:daily:<userId>        HASH  YYYY-MM-DD → TikTokDaily JSON (lifetime totals at sync time)
 *   content:tiktok:videos:<userId>       JSON array of recent videos with their latest counts
 */

import { getRedisClient } from '@/lib/redis';
import { sealSecret, openSecret } from '@/lib/secret-box';
import type { TikTokUser, TikTokVideo } from '@/lib/content/tiktok';

const CONN = (userId: string) => `content:tiktok:conn:${userId}`;
const STATE = (userId: string) => `content:tiktok:oauth_state:${userId}`;
const DAILY = (userId: string) => `content:tiktok:daily:${userId}`;
const VIDEOS = (userId: string) => `content:tiktok:videos:${userId}`;

export const TIKTOK_CONN_KEY_PREFIX = 'content:tiktok:conn:';

/* ------------------------------ connection ------------------------------- */

export type TikTokAccount = Pick<TikTokUser, 'openId' | 'username' | 'displayName' | 'avatarUrl' | 'isVerified' | 'profileDeepLink'>;

export interface TikTokConnection {
  userId: string;
  /** 2-hour access token — sealed at rest. */
  accessToken: string;
  /** Unix seconds. */
  tokenExpiresAt: number;
  /** 180-day refresh token, rotates on every refresh — sealed at rest. */
  refreshToken: string;
  /** Unix seconds. Reaching it without a sync means reconnect. */
  refreshExpiresAt: number;
  /** ISO. When the tokens were issued or last refreshed. */
  tokenRefreshedAt: string;
  scopes: string[];
  account: TikTokAccount;
  connectedAt: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  lastSyncWarnings?: string[];
  /** Tokens dead: the UI shows Reconnect, the cron skips the account. */
  needsReconnect?: boolean;
}

function open(parsed: TikTokConnection): TikTokConnection {
  return { ...parsed, accessToken: openSecret(parsed.accessToken), refreshToken: openSecret(parsed.refreshToken) };
}

export async function getTikTokConnection(userId: string): Promise<TikTokConnection | null> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return null;
  try {
    return open(JSON.parse(raw) as TikTokConnection);
  } catch {
    return null;
  }
}

export async function saveTikTokConnection(conn: TikTokConnection): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(CONN(conn.userId), JSON.stringify({ ...conn, accessToken: sealSecret(conn.accessToken), refreshToken: sealSecret(conn.refreshToken) }));
}

/** Patch fields; token fields are re-sealed when present. */
export async function updateTikTokConnection(userId: string, patch: Partial<Omit<TikTokConnection, 'userId'>>): Promise<void> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return;
  const parsed = JSON.parse(raw) as TikTokConnection;
  const next = { ...parsed, ...patch };
  if (patch.accessToken) next.accessToken = sealSecret(patch.accessToken);
  if (patch.refreshToken) next.refreshToken = sealSecret(patch.refreshToken);
  await redis.set(CONN(userId), JSON.stringify(next));
}

export async function deleteTikTokConnection(userId: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.del([CONN(userId), DAILY(userId), VIDEOS(userId)]);
}

export async function listTikTokConnectionUserIds(): Promise<string[]> {
  const redis = await getRedisClient();
  const ids: string[] = [];
  for await (const key of redis.scanIterator({ MATCH: `${TIKTOK_CONN_KEY_PREFIX}*`, COUNT: 100 })) {
    ids.push(String(key).slice(TIKTOK_CONN_KEY_PREFIX.length));
  }
  return ids;
}

/* ------------------------------ oauth state ------------------------------ */

export async function saveTikTokOAuthState(userId: string, state: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(STATE(userId), state, { EX: 600 });
}

export async function consumeTikTokOAuthState(userId: string, state: string): Promise<boolean> {
  const redis = await getRedisClient();
  const stored = await redis.get(STATE(userId));
  await redis.del(STATE(userId));
  return !!stored && stored === state;
}

/* -------------------------------- daily ---------------------------------- */

/**
 * One row per UTC day: the account's lifetime totals as read at sync time.
 * TikTok has no per-day insights for personal accounts, so growth is the
 * difference between consecutive snapshots (see lib/content/tiktok-metrics.ts).
 */
export interface TikTokDaily {
  date: string;
  followers?: number;
  /** Profile-level total likes (user.info.stats likes_count). */
  likesTotal?: number;
  videoCount?: number;
  /** Sums over the cached video list at sync time. */
  videoViews?: number;
  videoLikes?: number;
  videoComments?: number;
  videoShares?: number;
  /** How many videos the sums cover (the cache holds up to 100). */
  videosCounted?: number;
  capturedAt: string;
}

export async function upsertTikTokDaily(userId: string, date: string, patch: Partial<TikTokDaily>): Promise<TikTokDaily> {
  const redis = await getRedisClient();
  const key = DAILY(userId);
  const existingRaw = await redis.hGet(key, date);
  let existing: Partial<TikTokDaily> = {};
  if (existingRaw) {
    try {
      existing = JSON.parse(existingRaw) as TikTokDaily;
    } catch {
      existing = {};
    }
  }
  const merged: TikTokDaily = { ...existing, ...patch, date, capturedAt: new Date().toISOString() } as TikTokDaily;
  await redis.hSet(key, date, JSON.stringify(merged));
  return merged;
}

export async function getTikTokDaily(userId: string, days: number): Promise<TikTokDaily[]> {
  const redis = await getRedisClient();
  const all = await redis.hGetAll(DAILY(userId));
  const rows: TikTokDaily[] = [];
  for (const [date, raw] of Object.entries(all)) {
    try {
      rows.push({ ...(JSON.parse(raw) as TikTokDaily), date });
    } catch {
      /* skip corrupt row */
    }
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days > 0 ? rows.slice(-days) : rows;
}

/* -------------------------------- videos --------------------------------- */

export interface TikTokVideoRecord extends TikTokVideo {
  /** ISO. When these counts were read. */
  countsAt: string;
}

const VIDEO_CACHE_MAX = 100;

export async function getTikTokVideos(userId: string): Promise<TikTokVideoRecord[]> {
  const redis = await getRedisClient();
  const raw = await redis.get(VIDEOS(userId));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as TikTokVideoRecord[];
  } catch {
    return [];
  }
}

/** Newer counts replace older ones; videos not in this batch keep theirs. Newest first, capped. */
export async function mergeTikTokVideos(userId: string, fresh: TikTokVideoRecord[]): Promise<TikTokVideoRecord[]> {
  const existing = await getTikTokVideos(userId);
  const byId = new Map<string, TikTokVideoRecord>();
  for (const v of existing) byId.set(v.id, v);
  for (const v of fresh) byId.set(v.id, v);
  const merged = [...byId.values()]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, VIDEO_CACHE_MAX);
  const redis = await getRedisClient();
  await redis.set(VIDEOS(userId), JSON.stringify(merged));
  return merged;
}
