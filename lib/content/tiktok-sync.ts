/**
 * TikTok sync — the routine the daily cron and "Sync now" run: refresh the
 * 2-hour access token (always, effectively), read the profile with stats,
 * refresh the newest videos' counts, and write today's snapshot of lifetime
 * totals. Growth is derived from snapshots later (tiktok-metrics.ts).
 */

import {
  TikTokApiError,
  TIKTOK_STATS_SCOPE,
  fetchTikTokUser,
  fetchTikTokVideos,
  refreshTikTokToken,
  tiktokConfig,
} from '@/lib/content/tiktok';
import {
  getTikTokConnection,
  mergeTikTokVideos,
  updateTikTokConnection,
  upsertTikTokDaily,
  type TikTokConnection,
  type TikTokVideoRecord,
} from '@/lib/db/content-tiktok';

const VIDEO_PAGES_PER_SYNC = 2; // 2 × 20 newest videos
const REFRESH_AHEAD_SEC = 5 * 60;

export function utcDateKey(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

export interface TikTokSyncResult {
  status: 'ok' | 'needs_reconnect' | 'error' | 'not_connected';
  refreshedToken: boolean;
  daysUpdated: string[];
  videosUpdated: number;
  warnings: string[];
  error?: string;
}

export const TIKTOK_STATS_PERMISSION_FIX =
  `TikTok did not grant ${TIKTOK_STATS_SCOPE}, so follower, likes and video counts are missing. ` +
  'Press Reconnect and approve every permission on the TikTok consent screen.';

/**
 * A usable access token: the stored one while it has ≥5 minutes left, else a
 * refreshed pair (TikTok rotates the refresh token, so the new one is stored
 * at once). If the refresh is refused because another run already rotated
 * it, the newer stored token is used instead of flagging a reconnect.
 */
export async function ensureFreshTikTokToken(conn: TikTokConnection): Promise<{ token: string; refreshed: boolean }> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (conn.refreshExpiresAt <= nowSec) {
    throw new TikTokApiError('TikTok session expired (refresh token past its 180 days)', 401, { error: { code: 'access_token_invalid' } });
  }
  if (conn.tokenExpiresAt - nowSec > REFRESH_AHEAD_SEC) return { token: conn.accessToken, refreshed: false };

  const config = tiktokConfig();
  if (!config) throw new Error('TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET not configured');
  try {
    const next = await refreshTikTokToken({ ...config, refreshToken: conn.refreshToken });
    await updateTikTokConnection(conn.userId, {
      accessToken: next.accessToken,
      tokenExpiresAt: next.expiresAt,
      refreshToken: next.refreshToken,
      refreshExpiresAt: next.refreshExpiresAt,
      tokenRefreshedAt: new Date().toISOString(),
      ...(next.scopes.length ? { scopes: next.scopes } : {}),
    });
    return { token: next.accessToken, refreshed: true };
  } catch (err) {
    if (err instanceof TikTokApiError && err.needsReconnect) {
      const latest = await getTikTokConnection(conn.userId);
      if (latest && latest.tokenRefreshedAt !== conn.tokenRefreshedAt && latest.tokenExpiresAt - nowSec > REFRESH_AHEAD_SEC) {
        return { token: latest.accessToken, refreshed: false };
      }
      throw err;
    }
    // Transient failure with a still-valid access token: use it this once.
    if (conn.tokenExpiresAt > nowSec) {
      console.warn('TikTok token refresh failed, continuing with current token:', err instanceof Error ? err.message : err);
      return { token: conn.accessToken, refreshed: false };
    }
    throw err;
  }
}

export async function syncTikTok(userId: string): Promise<TikTokSyncResult> {
  const existing = await getTikTokConnection(userId);
  if (!existing) return { status: 'not_connected', refreshedToken: false, daysUpdated: [], videosUpdated: 0, warnings: [] };
  if (existing.needsReconnect) {
    return { status: 'needs_reconnect', refreshedToken: false, daysUpdated: [], videosUpdated: 0, warnings: [], error: 'TikTok session expired — reconnect to resume syncing.' };
  }

  const warnings: string[] = [];
  const warn = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  let refreshed = false;

  try {
    const fresh = await ensureFreshTikTokToken(existing);
    const token = fresh.token;
    refreshed = fresh.refreshed;

    // 1. Profile with stats.
    const user = await fetchTikTokUser(token);
    if (user.followerCount === null && user.likesCount === null && user.videoCount === null) warn(TIKTOK_STATS_PERMISSION_FIX);

    // 2. Newest videos with their current counts.
    const now = new Date().toISOString();
    const fetched: TikTokVideoRecord[] = [];
    let cursor: number | null = null;
    for (let page = 0; page < VIDEO_PAGES_PER_SYNC; page++) {
      const res = await fetchTikTokVideos(token, { cursor, maxCount: 20 });
      fetched.push(...res.videos.map((v) => ({ ...v, countsAt: now })));
      if (!res.hasMore || res.cursor === null) break;
      cursor = res.cursor;
    }
    const merged = await mergeTikTokVideos(userId, fetched);

    // 3. Today's snapshot of lifetime totals (UTC day, like the other platforms).
    const today = utcDateKey(Math.floor(Date.now() / 1000));
    const totals = merged.reduce(
      (acc, v) => ({ views: acc.views + v.viewCount, likes: acc.likes + v.likeCount, comments: acc.comments + v.commentCount, shares: acc.shares + v.shareCount }),
      { views: 0, likes: 0, comments: 0, shares: 0 },
    );
    await upsertTikTokDaily(userId, today, {
      ...(user.followerCount !== null ? { followers: user.followerCount } : {}),
      ...(user.likesCount !== null ? { likesTotal: user.likesCount } : {}),
      ...(user.videoCount !== null ? { videoCount: user.videoCount } : {}),
      videoViews: totals.views,
      videoLikes: totals.likes,
      videoComments: totals.comments,
      videoShares: totals.shares,
      videosCounted: merged.length,
    });

    await updateTikTokConnection(userId, {
      account: {
        openId: user.openId || existing.account.openId,
        username: user.username || existing.account.username,
        displayName: user.displayName || existing.account.displayName,
        avatarUrl: user.avatarUrl ?? existing.account.avatarUrl,
        isVerified: user.isVerified,
        profileDeepLink: user.profileDeepLink ?? existing.account.profileDeepLink,
      },
      lastSyncAt: now,
      lastSyncStatus: 'ok',
      lastSyncError: undefined,
      lastSyncWarnings: warnings,
    });
    return { status: 'ok', refreshedToken: refreshed, daysUpdated: [today], videosUpdated: fetched.length, warnings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const dead = err instanceof TikTokApiError && err.needsReconnect;
    await updateTikTokConnection(userId, {
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'error',
      lastSyncError: message,
      lastSyncWarnings: warnings,
      ...(dead ? { needsReconnect: true } : {}),
    });
    console.error('TikTok sync failed:', message);
    return { status: dead ? 'needs_reconnect' : 'error', refreshedToken: refreshed, daysUpdated: [], videosUpdated: 0, warnings, error: message };
  }
}
