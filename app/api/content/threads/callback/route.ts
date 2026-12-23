import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import {
  THREADS_SCOPES,
  exchangeCodeForShortLivedToken,
  exchangeForLongLivedToken,
  fetchThreadsProfile,
  threadsConfig,
  threadsRedirectUri,
} from '@/lib/content/threads';
import { consumeThreadsOAuthState, saveThreadsConnection } from '@/lib/db/content-threads';

/**
 * OAuth redirect target. Exchanges the code for a short-lived token, trades
 * it for a 60-day one, reads the profile, stores the connection, and bounces
 * back to Content → Platforms with ?threads=… so the card can show the
 * outcome and kick off the first sync client-side.
 */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const url = new URL(request.url);
  const back = new URL('/', url.origin);
  back.searchParams.set('tab', 'content');
  back.searchParams.set('view', 'platforms');
  back.searchParams.set('platform', 'threads');

  if (url.searchParams.get('error')) {
    back.searchParams.set('threads', 'denied');
    return NextResponse.redirect(back);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const config = threadsConfig();
  if (!config || !code || !state || !(await consumeThreadsOAuthState(userId, state))) {
    back.searchParams.set('threads', 'error');
    return NextResponse.redirect(back);
  }

  try {
    const redirectUri = threadsRedirectUri(url.origin);
    const short = await exchangeCodeForShortLivedToken({ appId: config.appId, appSecret: config.appSecret, redirectUri, code });
    const long = await exchangeForLongLivedToken({ appSecret: config.appSecret, shortLivedToken: short.accessToken });
    const profile = await fetchThreadsProfile(long.accessToken);
    const now = new Date().toISOString();
    await saveThreadsConnection({
      userId,
      accessToken: long.accessToken,
      tokenExpiresAt: long.expiresAt,
      tokenRefreshedAt: now,
      // The token response doesn't list granted scopes; record what was asked.
      permissions: [...THREADS_SCOPES],
      account: { id: profile.id || short.userId, username: profile.username, name: profile.name, profilePictureUrl: profile.profilePictureUrl, isVerified: profile.isVerified },
      connectedAt: now,
      needsReconnect: false,
    });
    back.searchParams.set('threads', 'connected');
  } catch (err) {
    console.error('Threads callback error:', err);
    back.searchParams.set('threads', 'error');
  }

  return NextResponse.redirect(back);
}
