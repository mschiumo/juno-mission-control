import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { TIKTOK_SCOPES, exchangeCodeForTikTokToken, fetchTikTokUser, tiktokConfig, tiktokRedirectUri } from '@/lib/content/tiktok';
import { consumeTikTokOAuthState, saveTikTokConnection } from '@/lib/db/content-tiktok';

/**
 * Login Kit redirect target. Exchanges the code for the token pair, reads
 * the profile, stores the connection, and bounces back to Content →
 * Platforms with ?tiktok=… so the card can show the outcome and kick off the
 * first sync client-side.
 */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const url = new URL(request.url);
  const back = new URL('/', url.origin);
  back.searchParams.set('tab', 'content');
  back.searchParams.set('view', 'platforms');
  back.searchParams.set('platform', 'tiktok');

  if (url.searchParams.get('error')) {
    back.searchParams.set('tiktok', url.searchParams.get('error') === 'access_denied' ? 'denied' : 'error');
    return NextResponse.redirect(back);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const config = tiktokConfig();
  if (!config || !code || !state || !(await consumeTikTokOAuthState(userId, state))) {
    back.searchParams.set('tiktok', 'error');
    return NextResponse.redirect(back);
  }

  try {
    const token = await exchangeCodeForTikTokToken({ ...config, redirectUri: tiktokRedirectUri(url.origin), code });
    const user = await fetchTikTokUser(token.accessToken);
    const now = new Date().toISOString();
    await saveTikTokConnection({
      userId,
      accessToken: token.accessToken,
      tokenExpiresAt: token.expiresAt,
      refreshToken: token.refreshToken,
      refreshExpiresAt: token.refreshExpiresAt,
      tokenRefreshedAt: now,
      scopes: token.scopes.length ? token.scopes : [...TIKTOK_SCOPES],
      account: {
        openId: user.openId || token.openId,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        isVerified: user.isVerified,
        profileDeepLink: user.profileDeepLink,
      },
      connectedAt: now,
      needsReconnect: false,
    });
    back.searchParams.set('tiktok', 'connected');
  } catch (err) {
    console.error('TikTok callback error:', err);
    back.searchParams.set('tiktok', 'error');
  }

  return NextResponse.redirect(back);
}
