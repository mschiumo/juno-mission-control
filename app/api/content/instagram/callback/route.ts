import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import {
  exchangeCodeForShortLivedToken,
  exchangeForLongLivedToken,
  fetchProfile,
  instagramConfig,
  instagramRedirectUri,
} from '@/lib/content/instagram';
import { consumeInstagramOAuthState, saveInstagramConnection } from '@/lib/db/content-instagram';

/**
 * OAuth redirect target. Exchanges the code for a short-lived token, upgrades
 * it to a 60-day long-lived token, reads the profile, and stores the
 * connection. Bounces back to Content → Platforms with ?instagram=… so the
 * card can show the outcome and kick off the first sync client-side (keeps
 * this route well under any function timeout).
 */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const url = new URL(request.url);
  const back = new URL('/', url.origin);
  back.searchParams.set('tab', 'content');
  back.searchParams.set('view', 'platforms');
  back.searchParams.set('platform', 'instagram');

  if (url.searchParams.get('error')) {
    back.searchParams.set('instagram', 'denied');
    return NextResponse.redirect(back);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const config = instagramConfig();
  if (!config || !code || !state || !(await consumeInstagramOAuthState(userId, state))) {
    back.searchParams.set('instagram', 'error');
    return NextResponse.redirect(back);
  }

  try {
    const redirectUri = instagramRedirectUri(url.origin);
    const short = await exchangeCodeForShortLivedToken({ ...config, redirectUri, code });
    const long = await exchangeForLongLivedToken({ appSecret: config.appSecret, shortLivedToken: short.accessToken });
    const profile = await fetchProfile(long.accessToken);
    const now = new Date().toISOString();
    await saveInstagramConnection({
      userId,
      accessToken: long.accessToken,
      tokenExpiresAt: long.expiresAt,
      tokenRefreshedAt: now,
      permissions: short.permissions,
      account: {
        id: profile.id,
        userId: profile.userId || short.userId,
        username: profile.username,
        name: profile.name,
        accountType: profile.accountType,
        profilePictureUrl: profile.profilePictureUrl,
      },
      connectedAt: now,
      needsReconnect: false,
    });
    back.searchParams.set('instagram', 'connected');
  } catch (err) {
    console.error('Instagram callback error:', err);
    back.searchParams.set('instagram', 'error');
  }

  return NextResponse.redirect(back);
}
