/**
 * Instagram sync — the one routine both the daily cron and the "Sync now"
 * button run. Keeps the long-lived token alive, snapshots the profile
 * counters, backfills three days of account insights (Meta lags up to 48h),
 * and refreshes recent media with per-post insights.
 *
 * Budget per run: 1 refresh + 1 profile + 3×2 insights + 1 media list +
 * ≤25 media insights ≈ 35 requests — well inside Meta's per-hour allowance.
 */

import {
  InstagramApiError,
  fetchAccountInsightsForDay,
  fetchMediaInsights,
  fetchProfile,
  fetchRecentMedia,
  refreshLongLivedToken,
} from '@/lib/content/instagram';
import {
  getInstagramConnection,
  mergeInstagramMedia,
  saveInstagramConnection,
  updateInstagramConnection,
  upsertInstagramDaily,
  type InstagramConnection,
  type InstagramMediaRecord,
} from '@/lib/db/content-instagram';

const DAY = 86400;
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
const INSIGHT_BACKFILL_DAYS = 3;
const MEDIA_PER_SYNC = 25;

/** YYYY-MM-DD for a unix-second timestamp, in UTC. Insight windows are UTC
 *  days because that's what `since`/`until` express. */
export function utcDateKey(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

export interface InstagramSyncResult {
  status: 'ok' | 'needs_reconnect' | 'error' | 'not_connected';
  refreshedToken: boolean;
  daysUpdated: string[];
  mediaUpdated: number;
  error?: string;
}

/**
 * Refresh the long-lived token when it is old enough (≥24h since the last
 * refresh/issue). A dead token (code 190) flags the connection for reconnect.
 * Transient failures keep the current token as long as it hasn't expired.
 */
async function ensureFreshToken(conn: InstagramConnection): Promise<{ conn: InstagramConnection; refreshed: boolean }> {
  const ageMs = Date.now() - new Date(conn.tokenRefreshedAt).getTime();
  const nowSec = Math.floor(Date.now() / 1000);
  if (ageMs < REFRESH_AFTER_MS) return { conn, refreshed: false };
  try {
    const next = await refreshLongLivedToken(conn.accessToken);
    const updated: InstagramConnection = {
      ...conn,
      accessToken: next.accessToken,
      tokenExpiresAt: next.expiresAt,
      tokenRefreshedAt: new Date().toISOString(),
      needsReconnect: false,
    };
    await saveInstagramConnection(updated);
    return { conn: updated, refreshed: true };
  } catch (err) {
    if (err instanceof InstagramApiError && err.needsReconnect) throw err;
    if (conn.tokenExpiresAt <= nowSec) throw err; // expired and unrefreshable
    console.warn('Instagram token refresh deferred:', err instanceof Error ? err.message : err);
    return { conn, refreshed: false };
  }
}

export async function syncInstagram(userId: string): Promise<InstagramSyncResult> {
  const existing = await getInstagramConnection(userId);
  if (!existing) return { status: 'not_connected', refreshedToken: false, daysUpdated: [], mediaUpdated: 0 };
  if (existing.needsReconnect) {
    return { status: 'needs_reconnect', refreshedToken: false, daysUpdated: [], mediaUpdated: 0, error: 'Instagram session expired — reconnect to resume syncing.' };
  }

  const daysUpdated: string[] = [];
  let mediaUpdated = 0;
  let refreshed = false;

  try {
    const fresh = await ensureFreshToken(existing);
    const conn = fresh.conn;
    refreshed = fresh.refreshed;
    const token = conn.accessToken;

    // 1. Profile counters → today's row.
    const profile = await fetchProfile(token);
    const nowSec = Math.floor(Date.now() / 1000);
    const today = utcDateKey(nowSec);
    await upsertInstagramDaily(userId, today, {
      followers: profile.followersCount,
      follows: profile.followsCount,
      mediaCount: profile.mediaCount,
    });
    daysUpdated.push(today);

    // 2. Account insights for the last N complete UTC days (re-fetched each
    //    run so late-arriving data overwrites the earlier partial numbers).
    const todayStart = Math.floor(nowSec / DAY) * DAY;
    for (let i = 1; i <= INSIGHT_BACKFILL_DAYS; i++) {
      const since = todayStart - i * DAY;
      const until = since + DAY - 1;
      const key = utcDateKey(since);
      try {
        const insights = await fetchAccountInsightsForDay(token, since, until);
        await upsertInstagramDaily(userId, key, insights);
        if (!daysUpdated.includes(key)) daysUpdated.push(key);
      } catch (err) {
        if (err instanceof InstagramApiError && err.needsReconnect) throw err;
        console.warn(`Instagram insights for ${key} failed:`, err instanceof Error ? err.message : err);
      }
    }

    // 3. Recent media + per-post insights.
    const media = await fetchRecentMedia(token, MEDIA_PER_SYNC);
    const records: InstagramMediaRecord[] = [];
    for (const m of media) {
      const insights = await fetchMediaInsights(token, m.id);
      records.push({ ...m, insights, insightsAt: insights ? new Date().toISOString() : null });
    }
    await mergeInstagramMedia(userId, records);
    mediaUpdated = records.length;

    await updateInstagramConnection(userId, {
      account: {
        id: profile.id,
        userId: profile.userId,
        username: profile.username,
        name: profile.name,
        accountType: profile.accountType,
        profilePictureUrl: profile.profilePictureUrl,
      },
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'ok',
      lastSyncError: undefined,
    });
    return { status: 'ok', refreshedToken: refreshed, daysUpdated, mediaUpdated };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const dead = err instanceof InstagramApiError && err.needsReconnect;
    await updateInstagramConnection(userId, {
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'error',
      lastSyncError: message,
      ...(dead ? { needsReconnect: true } : {}),
    });
    console.error('Instagram sync failed:', message);
    return { status: dead ? 'needs_reconnect' : 'error', refreshedToken: refreshed, daysUpdated, mediaUpdated, error: message };
  }
}
