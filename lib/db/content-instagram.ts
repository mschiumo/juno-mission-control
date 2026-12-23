/**
 * Content tab · Instagram storage.
 *
 * One owner, one professional account, so everything is keyed by the app
 * userId and the records are small:
 *
 *   content:ig:conn:<userId>         the connection (long-lived token sealed at
 *                                    rest with lib/secret-box.ts, like SnapTrade)
 *   content:ig:oauth_state:<userId>  10-minute CSRF nonce for the OAuth round-trip
 *   content:ig:daily:<userId>        HASH  YYYY-MM-DD → InstagramDaily JSON
 *   content:ig:media:<userId>        JSON array of recent media + insights
 *
 * Namespaced under `content:ig:` so later platforms (`content:threads:` …)
 * stay in their own context, which is the whole point of the Content tab.
 */

import { getRedisClient } from '@/lib/redis';
import { sealSecret, openSecret } from '@/lib/secret-box';
import type { AccountInsights, InstagramMedia, InstagramProfile, MediaInsights } from '@/lib/content/instagram';

const CONN = (userId: string) => `content:ig:conn:${userId}`;
const STATE = (userId: string) => `content:ig:oauth_state:${userId}`;
const DAILY = (userId: string) => `content:ig:daily:${userId}`;
const MEDIA = (userId: string) => `content:ig:media:${userId}`;

export const CONN_KEY_PREFIX = 'content:ig:conn:';

/* ------------------------------ connection ------------------------------- */

export interface InstagramConnection {
  userId: string;
  /** Business Integration System User Access Token — sensitive, sealed at rest. */
  accessToken: string;
  /** Unix seconds, or null when the configuration issues non-expiring tokens.
   *  There is no refresh call for this token type: expired means reconnect. */
  tokenExpiresAt: number | null;
  /** ISO. When the token was issued (kept for display / debugging). */
  tokenRefreshedAt: string;
  /** Business portfolio the token belongs to, when the API reports it. */
  businessId?: string | null;
  permissions: string[];
  account: Pick<InstagramProfile, 'id' | 'userId' | 'username' | 'name' | 'accountType' | 'profilePictureUrl'>;
  connectedAt: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  /** Non-fatal problems from the last run (e.g. insights refused for a missing
   *  permission). The run still counts as ok; the card shows these so a silent
   *  gap in the data has an explanation next to it. */
  lastSyncWarnings?: string[];
  /** Set when Meta reports the token dead (code 190) or it has expired: the UI shows Reconnect
   *  and the cron skips the account instead of failing every day. */
  needsReconnect?: boolean;
}

export async function getInstagramConnection(userId: string): Promise<InstagramConnection | null> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as InstagramConnection;
    return { ...parsed, accessToken: openSecret(parsed.accessToken) };
  } catch {
    return null;
  }
}

export async function saveInstagramConnection(conn: InstagramConnection): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(CONN(conn.userId), JSON.stringify({ ...conn, accessToken: sealSecret(conn.accessToken) }));
}

/** Patch non-secret fields without re-reading / re-sealing the token. */
export async function updateInstagramConnection(
  userId: string,
  patch: Partial<Omit<InstagramConnection, 'userId' | 'accessToken'>>,
): Promise<void> {
  const redis = await getRedisClient();
  const raw = await redis.get(CONN(userId));
  if (!raw) return;
  const parsed = JSON.parse(raw) as InstagramConnection;
  await redis.set(CONN(userId), JSON.stringify({ ...parsed, ...patch }));
}

/** Disconnect: drop the connection AND its cached data (the owner asked to
 *  unlink, so nothing about the account should linger). */
export async function deleteInstagramConnection(userId: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.del([CONN(userId), DAILY(userId), MEDIA(userId)]);
}

/** Enumerate connected owners for the cron (one today, but cheap to keep general). */
export async function listInstagramConnectionUserIds(): Promise<string[]> {
  const redis = await getRedisClient();
  const ids: string[] = [];
  for await (const key of redis.scanIterator({ MATCH: `${CONN_KEY_PREFIX}*`, COUNT: 100 })) {
    ids.push(String(key).slice(CONN_KEY_PREFIX.length));
  }
  return ids;
}

/* ------------------------------ oauth state ------------------------------ */

export async function saveInstagramOAuthState(userId: string, state: string): Promise<void> {
  const redis = await getRedisClient();
  await redis.set(STATE(userId), state, { EX: 600 });
}

export async function consumeInstagramOAuthState(userId: string, state: string): Promise<boolean> {
  const redis = await getRedisClient();
  const stored = await redis.get(STATE(userId));
  await redis.del(STATE(userId));
  return !!stored && stored === state;
}

/* -------------------------------- daily ---------------------------------- */

/**
 * One row per UTC day. Profile counters are captured at sync time (so the
 * row for today carries this morning's follower count); insight totals are
 * for that whole day and are re-fetched for three days because Meta's data
 * can lag up to 48 hours.
 */
export interface InstagramDaily extends AccountInsights {
  date: string;
  followers?: number;
  follows?: number;
  mediaCount?: number;
  /** ISO of the last write to this row. */
  capturedAt: string;
}

export async function upsertInstagramDaily(userId: string, date: string, patch: Partial<InstagramDaily>): Promise<InstagramDaily> {
  const redis = await getRedisClient();
  const key = DAILY(userId);
  const existingRaw = await redis.hGet(key, date);
  let existing: Partial<InstagramDaily> = {};
  if (existingRaw) {
    try {
      existing = JSON.parse(existingRaw) as InstagramDaily;
    } catch {
      existing = {};
    }
  }
  const merged: InstagramDaily = { ...existing, ...patch, date, capturedAt: new Date().toISOString() } as InstagramDaily;
  await redis.hSet(key, date, JSON.stringify(merged));
  return merged;
}

export async function getInstagramDaily(userId: string, days: number): Promise<InstagramDaily[]> {
  const redis = await getRedisClient();
  const all = await redis.hGetAll(DAILY(userId));
  const rows: InstagramDaily[] = [];
  for (const [date, raw] of Object.entries(all)) {
    try {
      rows.push({ ...(JSON.parse(raw) as InstagramDaily), date });
    } catch {
      /* skip corrupt row */
    }
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days > 0 ? rows.slice(-days) : rows;
}

/* -------------------------------- media ---------------------------------- */

export interface InstagramMediaRecord extends InstagramMedia {
  insights: MediaInsights | null;
  /** ISO of the last insights fetch for this post. */
  insightsAt: string | null;
}

const MEDIA_CACHE_MAX = 100;

export async function getInstagramMedia(userId: string): Promise<InstagramMediaRecord[]> {
  const redis = await getRedisClient();
  const raw = await redis.get(MEDIA(userId));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as InstagramMediaRecord[];
  } catch {
    return [];
  }
}

/** Merge freshly fetched posts over the cache by id (newest first, capped),
 *  keeping older posts' last-known insights so the top-content list doesn't
 *  shrink to whatever this sync happened to fetch. */
export async function mergeInstagramMedia(userId: string, fresh: InstagramMediaRecord[]): Promise<InstagramMediaRecord[]> {
  const existing = await getInstagramMedia(userId);
  const byId = new Map<string, InstagramMediaRecord>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of fresh) {
    const prev = byId.get(m.id);
    // A failed insights fetch this round shouldn't erase last round's numbers.
    byId.set(m.id, m.insights ? m : { ...m, insights: prev?.insights ?? null, insightsAt: prev?.insightsAt ?? null });
  }
  const merged = [...byId.values()]
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0))
    .slice(0, MEDIA_CACHE_MAX);
  const redis = await getRedisClient();
  await redis.set(MEDIA(userId), JSON.stringify(merged));
  return merged;
}
