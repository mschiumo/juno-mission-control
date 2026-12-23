/**
 * Threads sync — the routine both the daily cron and "Sync now" run:
 * refresh the 60-day token once it is a day old, snapshot followers, backfill
 * three days of user insights, refresh recent posts with per-post insights.
 */

import {
  ThreadsApiError,
  THREADS_INSIGHTS_SCOPE,
  fetchRecentThreads,
  fetchThreadsFollowersCount,
  fetchThreadsMediaInsights,
  fetchThreadsProfile,
  fetchThreadsUserInsightsForDay,
  refreshLongLivedToken,
} from '@/lib/content/threads';
import {
  getThreadsConnection,
  mergeThreadsMedia,
  updateThreadsConnection,
  upsertThreadsDaily,
  type ThreadsConnection,
  type ThreadsMediaRecord,
} from '@/lib/db/content-threads';

const DAY = 86400;
const INSIGHT_BACKFILL_DAYS = 3;
const MEDIA_PER_SYNC = 25;
const REFRESH_AFTER_SEC = 24 * 3600;

export function utcDateKey(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

export interface ThreadsSyncResult {
  status: 'ok' | 'needs_reconnect' | 'error' | 'not_connected';
  refreshedToken: boolean;
  daysUpdated: string[];
  mediaUpdated: number;
  warnings: string[];
  error?: string;
}

export const THREADS_INSIGHTS_PERMISSION_FIX =
  `Threads refused insights: the login did not grant ${THREADS_INSIGHTS_SCOPE}. ` +
  'Press Reconnect and approve every permission on the Threads consent screen (the app must list you as a Threads tester).';

/** Refresh once the token is ≥24h old; an expired token can't be refreshed. */
async function ensureFreshToken(conn: ThreadsConnection): Promise<{ token: string; refreshed: boolean }> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (conn.tokenExpiresAt <= nowSec) {
    throw new ThreadsApiError('Threads access token expired', 401, { error: { code: 190, message: 'expired' } });
  }
  const ageSec = nowSec - Math.floor(new Date(conn.tokenRefreshedAt).getTime() / 1000);
  if (ageSec < REFRESH_AFTER_SEC) return { token: conn.accessToken, refreshed: false };
  try {
    const next = await refreshLongLivedToken(conn.accessToken);
    await updateThreadsConnection(conn.userId, {
      accessToken: next.accessToken,
      tokenExpiresAt: next.expiresAt,
      tokenRefreshedAt: new Date().toISOString(),
    });
    return { token: next.accessToken, refreshed: true };
  } catch (err) {
    if (err instanceof ThreadsApiError && err.needsReconnect) throw err;
    // Transient failure: keep using the current token, retry next run.
    console.warn('Threads token refresh failed, continuing with current token:', err instanceof Error ? err.message : err);
    return { token: conn.accessToken, refreshed: false };
  }
}

export async function syncThreads(userId: string): Promise<ThreadsSyncResult> {
  const existing = await getThreadsConnection(userId);
  if (!existing) return { status: 'not_connected', refreshedToken: false, daysUpdated: [], mediaUpdated: 0, warnings: [] };
  if (existing.needsReconnect) {
    return { status: 'needs_reconnect', refreshedToken: false, daysUpdated: [], mediaUpdated: 0, warnings: [], error: 'Threads session expired — reconnect to resume syncing.' };
  }

  const daysUpdated: string[] = [];
  const warnings: string[] = [];
  const warn = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  let mediaUpdated = 0;
  let refreshed = false;

  try {
    const fresh = await ensureFreshToken(existing);
    const token = fresh.token;
    refreshed = fresh.refreshed;
    const threadsUserId = existing.account.id;

    // 1. Profile + follower snapshot → today's row.
    const profile = await fetchThreadsProfile(token);
    const nowSec = Math.floor(Date.now() / 1000);
    const today = utcDateKey(nowSec);
    let followers: number | null = null;
    try {
      followers = await fetchThreadsFollowersCount(token, threadsUserId);
    } catch (err) {
      if (err instanceof ThreadsApiError && err.needsReconnect) throw err;
      if (err instanceof ThreadsApiError && err.isPermissionError) warn(THREADS_INSIGHTS_PERMISSION_FIX);
      else warn(`Follower count unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
    await upsertThreadsDaily(userId, today, followers === null ? {} : { followers });
    daysUpdated.push(today);

    // 2. User insights for the last N complete UTC days.
    const todayStart = Math.floor(nowSec / DAY) * DAY;
    for (let i = 1; i <= INSIGHT_BACKFILL_DAYS; i++) {
      const since = todayStart - i * DAY;
      const until = since + DAY - 1;
      const key = utcDateKey(since);
      try {
        const insights = await fetchThreadsUserInsightsForDay(token, threadsUserId, since, until);
        await upsertThreadsDaily(userId, key, insights);
        if (!daysUpdated.includes(key)) daysUpdated.push(key);
      } catch (err) {
        if (err instanceof ThreadsApiError && err.needsReconnect) throw err;
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`Threads insights for ${key} failed:`, message);
        if (err instanceof ThreadsApiError && err.isPermissionError) warn(THREADS_INSIGHTS_PERMISSION_FIX);
        else warn(`Profile insights for ${key} failed: ${message}`);
      }
    }

    // 3. Recent posts + per-post insights.
    const media = await fetchRecentThreads(token, MEDIA_PER_SYNC);
    const records: ThreadsMediaRecord[] = [];
    let permissionRefusals = 0;
    let otherFailures = 0;
    let lastOtherFailure: string | null = null;
    for (const m of media) {
      if (m.mediaType === 'REPOST_FACADE') {
        records.push({ ...m, insights: null, insightsAt: null });
        continue;
      }
      const { insights, error } = await fetchThreadsMediaInsights(token, m.id);
      if (!insights && error) {
        if (error.isPermissionError) permissionRefusals++;
        else {
          otherFailures++;
          lastOtherFailure = error.message;
        }
      }
      records.push({ ...m, insights, insightsAt: insights ? new Date().toISOString() : null });
    }
    await mergeThreadsMedia(userId, records);
    mediaUpdated = records.length;
    if (permissionRefusals > 0) warn(THREADS_INSIGHTS_PERMISSION_FIX);
    if (otherFailures > 0 && lastOtherFailure) warn(`Post insights unavailable for ${otherFailures} of ${media.length} posts: ${lastOtherFailure}`);

    await updateThreadsConnection(userId, {
      account: { id: profile.id, username: profile.username, name: profile.name, profilePictureUrl: profile.profilePictureUrl, isVerified: profile.isVerified },
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'ok',
      lastSyncError: undefined,
      lastSyncWarnings: warnings,
    });
    return { status: 'ok', refreshedToken: refreshed, daysUpdated, mediaUpdated, warnings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const dead = err instanceof ThreadsApiError && err.needsReconnect;
    await updateThreadsConnection(userId, {
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'error',
      lastSyncError: message,
      lastSyncWarnings: warnings,
      ...(dead ? { needsReconnect: true } : {}),
    });
    console.error('Threads sync failed:', message);
    return { status: dead ? 'needs_reconnect' : 'error', refreshedToken: refreshed, daysUpdated, mediaUpdated, warnings, error: message };
  }
}
