/**
 * Content tab · Threads storage. Same shape as Instagram's, own namespace:
 *
 *   content:threads:conn:<userId>         connection (long-lived token sealed at rest)
 *   content:threads:oauth_state:<userId>  10-minute CSRF nonce
 *   content:threads:daily:<userId>        HASH  YYYY-MM-DD → ThreadsDaily JSON
 *   content:threads:media:<userId>        JSON array of recent posts + insights
 */

import { getRedisClient } from '@/lib/redis';
import { sealSecret, openSecret } from '@/lib/secret-box';
import type { ThreadsMedia, ThreadsMediaInsights, ThreadsProfile, ThreadsUserInsights } from '@/lib/content/threads';

const CONN = (userId: string) => `content:threads:conn:${userId}`;
const STATE = (userId: string) => `content:threads:oauth_state:${userId}`;
const DAILY = (userId: string) => `content:threads:daily:${userId}`;
const MEDIA = (userId: string) => `content:threads:media:${userId}`;

export const THREADS_CONN_KEY_PREFIX = 'content:threads:conn:';

/* ------------------------------ connection ------------------------------- */

export interface ThreadsConnection {
  userId: string;
  /** Long-lived Threads user token — sensitive, sealed at rest. */
  accessToken: string;
  /** Unix seconds. Refreshed by the sync once the token is 24h old. */
  tokenExpiresAt: number;
  /** ISO. When the token was issued or last refreshed. */
  tokenRefreshedAt: string;
  permissions: string[];
  account: Pick<ThreadsProfile, 'id' | 'username' | 'name' | 'profilePictureUrl' | 'isVerified'>;
  connectedAt: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  lastSyncWarnings?: string[];
  /** Token dead or expired: the UI shows Reconnect, the cron skips the account. */
  needsReconnect?: boolean;
}

export async function getThreadsConnection(userId: string): Promise<ThreadsConnection | null> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ThreadsConnection;
    return { ...parsed, accessToken: openSecret(parsed.accessToken) };
  } catch {
    return null;
  }
}

export async function saveThreadsConnection(conn: ThreadsConnection): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(CONN(conn.userId), JSON.stringify({ ...conn, accessToken: sealSecret(conn.accessToken) }));
}

/** Patch non-secret fields; pass `accessToken` only when a refresh issued a new one. */
export async function updateThreadsConnection(
  userId: string,
  patch: Partial<Omit<ThreadsConnection, 'userId'>>,
): Promise<void> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return;
  const parsed = JSON.parse(raw) as ThreadsConnection;
  const next = { ...parsed, ...patch };
  if (patch.accessToken) next.accessToken = sealSecret(patch.accessToken);
  await redis.set(CONN(userId), JSON.stringify(next));
}

export async function deleteThreadsConnection(userId: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.del([CONN(userId), DAILY(userId), MEDIA(userId)]);
}

export async function listThreadsConnectionUserIds(): Promise<string[]> {
  const redis = await getRedisClient();
  const ids: string[] = [];
  for await (const key of redis.scanIterator({ MATCH: `${THREADS_CONN_KEY_PREFIX}*`, COUNT: 100 })) {
    ids.push(String(key).slice(THREADS_CONN_KEY_PREFIX.length));
  }
  return ids;
}

/* ------------------------------ oauth state ------------------------------ */

export async function saveThreadsOAuthState(userId: string, state: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(STATE(userId), state, { EX: 600 });
}

export async function consumeThreadsOAuthState(userId: string, state: string): Promise<boolean> {
  const redis = await getRedisClient();
  const stored = await redis.get(STATE(userId));
  await redis.del(STATE(userId));
  return !!stored && stored === state;
}

/* -------------------------------- daily ---------------------------------- */

/** One row per UTC day: follower snapshot at sync time + that day's totals. */
export interface ThreadsDaily extends ThreadsUserInsights {
  date: string;
  followers?: number;
  capturedAt: string;
}

export async function upsertThreadsDaily(userId: string, date: string, patch: Partial<ThreadsDaily>): Promise<ThreadsDaily> {
  const redis = await getRedisClient();
  const key = DAILY(userId);
  const existingRaw = await redis.hGet(key, date);
  let existing: Partial<ThreadsDaily> = {};
  if (existingRaw) {
    try {
      existing = JSON.parse(existingRaw) as ThreadsDaily;
    } catch {
      existing = {};
    }
  }
  const merged: ThreadsDaily = { ...existing, ...patch, date, capturedAt: new Date().toISOString() } as ThreadsDaily;
  await redis.hSet(key, date, JSON.stringify(merged));
  return merged;
}

export async function getThreadsDaily(userId: string, days: number): Promise<ThreadsDaily[]> {
  const redis = await getRedisClient();
  const all = await redis.hGetAll(DAILY(userId));
  const rows: ThreadsDaily[] = [];
  for (const [date, raw] of Object.entries(all)) {
    try {
      rows.push({ ...(JSON.parse(raw) as ThreadsDaily), date });
    } catch {
      /* skip corrupt row */
    }
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days > 0 ? rows.slice(-days) : rows;
}

/* -------------------------------- media ---------------------------------- */

export interface ThreadsMediaRecord extends ThreadsMedia {
  insights: ThreadsMediaInsights | null;
  insightsAt: string | null;
}

const MEDIA_CACHE_MAX = 100;

export async function getThreadsMedia(userId: string): Promise<ThreadsMediaRecord[]> {
  const redis = await getRedisClient();
  const raw = await redis.get(MEDIA(userId));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as ThreadsMediaRecord[];
  } catch {
    return [];
  }
}

export async function mergeThreadsMedia(userId: string, fresh: ThreadsMediaRecord[]): Promise<ThreadsMediaRecord[]> {
  const existing = await getThreadsMedia(userId);
  const byId = new Map<string, ThreadsMediaRecord>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of fresh) {
    const prev = byId.get(m.id);
    byId.set(m.id, m.insights ? m : { ...m, insights: prev?.insights ?? null, insightsAt: prev?.insightsAt ?? null });
  }
  const merged = [...byId.values()]
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0))
    .slice(0, MEDIA_CACHE_MAX);
  const redis = await getRedisClient();
  await redis.set(MEDIA(userId), JSON.stringify(merged));
  return merged;
}
