/**
 * Instagram sync — the one routine both the daily cron and the "Sync now"
 * button run. Checks the token hasn't expired, snapshots the profile
 * counters, backfills three days of account insights (Meta lags up to 48h),
 * and refreshes recent media with per-post insights.
 *
 * Budget per run: 1 profile + 3×2 insights + 1 media list + ≤25 media
 * insights ≈ 34 requests — well inside Meta's per-hour allowance.
 */

import {
  IG_INSIGHTS_SCOPE,
  InstagramApiError,
  fetchAccountInsightsForDay,
  fetchGrantedPermissions,
  fetchMediaInsightsDetailed,
  fetchProfile,
  fetchRecentMedia,
  instagramConfig,
} from '@/lib/content/instagram';
import {
  getInstagramConnection,
  mergeInstagramMedia,
  updateInstagramConnection,
  upsertInstagramDaily,
  type InstagramConnection,
  type InstagramMediaRecord,
} from '@/lib/db/content-instagram';

const DAY = 86400;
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
  /** Non-fatal problems (see InstagramConnection.lastSyncWarnings). */
  warnings: string[];
  error?: string;
}

/** What the owner has to do when Meta answers an insights call with #10. */
export const INSIGHTS_PERMISSION_FIX =
  `Meta refused insights: the login configuration doesn't include ${IG_INSIGHTS_SCOPE}. ` +
  'In App Dashboard → Instagram → API setup with Unified login, edit the configuration to add that permission, then press Reconnect here.';

/** Unified Login tokens can't be refreshed: once past their expiry the only
 *  fix is a reconnect, so flag it the same way as a revoked token. */
function assertTokenAlive(conn: InstagramConnection): void {
  if (conn.tokenExpiresAt !== null && conn.tokenExpiresAt <= Math.floor(Date.now() / 1000)) {
    throw new InstagramApiError('Instagram access token expired', 401, { error: { code: 190, message: 'expired' } });
  }
}

export async function syncInstagram(userId: string): Promise<InstagramSyncResult> {
  const existing = await getInstagramConnection(userId);
  if (!existing) return { status: 'not_connected', refreshedToken: false, daysUpdated: [], mediaUpdated: 0, warnings: [] };
  if (existing.needsReconnect) {
    return { status: 'needs_reconnect', refreshedToken: false, daysUpdated: [], mediaUpdated: 0, warnings: [], error: 'Instagram session expired — reconnect to resume syncing.' };
  }

  const daysUpdated: string[] = [];
  const warnings: string[] = [];
  const warn = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  let mediaUpdated = 0;
  const refreshed = false;
  let permissions = existing.permissions;

  try {
    assertTokenAlive(existing);
    const token = existing.accessToken;
    const igId = existing.account.id;

    // 0. What the token can actually do. Unified Login tokens carry whatever
    //    the configuration granted; a missing insights scope is the usual
    //    reason the numbers never arrive, so name it up front.
    const config = instagramConfig();
    if (config) {
      const granted = await fetchGrantedPermissions({ appId: config.appId, appSecret: config.appSecret, accessToken: token });
      if (granted) {
        permissions = granted;
        if (!granted.includes(IG_INSIGHTS_SCOPE)) warn(INSIGHTS_PERMISSION_FIX);
      }
    }

    // 1. Profile counters → today's row.
    const profile = await fetchProfile(token, igId);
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
        const insights = await fetchAccountInsightsForDay(token, igId, since, until);
        await upsertInstagramDaily(userId, key, insights);
        if (!daysUpdated.includes(key)) daysUpdated.push(key);
      } catch (err) {
        if (err instanceof InstagramApiError && err.needsReconnect) throw err;
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`Instagram insights for ${key} failed:`, message);
        if (err instanceof InstagramApiError && err.isPermissionError) warn(INSIGHTS_PERMISSION_FIX);
        else warn(`Account insights for ${key} failed: ${message}`);
      }
    }

    // 3. Recent media + per-post insights.
    const media = await fetchRecentMedia(token, igId, MEDIA_PER_SYNC);
    const records: InstagramMediaRecord[] = [];
    let permissionRefusals = 0;
    let otherFailures = 0;
    let lastOtherFailure: string | null = null;
    for (const m of media) {
      const { insights, error } = await fetchMediaInsightsDetailed(token, m.id);
      if (!insights && error) {
        if (error.isPermissionError) permissionRefusals++;
        else {
          otherFailures++;
          lastOtherFailure = error.message;
        }
      }
      records.push({ ...m, insights, insightsAt: insights ? new Date().toISOString() : null });
    }
    await mergeInstagramMedia(userId, records);
    mediaUpdated = records.length;
    if (permissionRefusals > 0) warn(INSIGHTS_PERMISSION_FIX);
    if (otherFailures > 0 && lastOtherFailure) warn(`Post insights unavailable for ${otherFailures} of ${media.length} posts: ${lastOtherFailure}`);

    await updateInstagramConnection(userId, {
      account: {
        id: profile.id,
        userId: profile.userId,
        username: profile.username,
        name: profile.name,
        accountType: profile.accountType,
        profilePictureUrl: profile.profilePictureUrl,
      },
      permissions,
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'ok',
      lastSyncError: undefined,
      lastSyncWarnings: warnings,
    });
    return { status: 'ok', refreshedToken: refreshed, daysUpdated, mediaUpdated, warnings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const dead = err instanceof InstagramApiError && err.needsReconnect;
    await updateInstagramConnection(userId, {
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'error',
      lastSyncError: message,
      lastSyncWarnings: warnings,
      ...(dead ? { needsReconnect: true } : {}),
    });
    console.error('Instagram sync failed:', message);
    return { status: dead ? 'needs_reconnect' : 'error', refreshedToken: refreshed, daysUpdated, mediaUpdated, warnings, error: message };
  }
}
