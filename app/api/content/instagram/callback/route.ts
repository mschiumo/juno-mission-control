import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import {
  exchangeCodeForToken,
  fetchAssignedInstagramAccounts,
  fetchClientBusinessId,
  fetchProfile,
  instagramConfig,
  instagramRedirectUri,
} from '@/lib/content/instagram';
import { consumeInstagramOAuthState, saveInstagramConnection } from '@/lib/db/content-instagram';

/**
 * OAuth redirect target. Exchanges the code for a Business Integration
 * System User token, looks up the Instagram account the owner shared, reads
 * its profile, and stores the connection. Bounces back to Content → Platforms with ?instagram=… so the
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
    const token = await exchangeCodeForToken({ appId: config.appId, appSecret: config.appSecret, redirectUri, code });
    const accounts = await fetchAssignedInstagramAccounts(token.accessToken);
    if (accounts.length === 0) {
      console.error('Instagram callback: no Instagram account was shared at login');
      back.searchParams.set('instagram', 'noaccount');
      return NextResponse.redirect(back);
    }
    // One owner, one account: take the first one shared.
    const profile = await fetchProfile(token.accessToken, accounts[0].id);
    const businessId = await fetchClientBusinessId(token.accessToken);
    const now = new Date().toISOString();
    await saveInstagramConnection({
      userId,
      accessToken: token.accessToken,
      tokenExpiresAt: token.expiresAt,
      tokenRefreshedAt: now,
      businessId,
      permissions: [],
      account: {
        id: profile.id,
        userId: profile.userId,
        username: profile.username || accounts[0].username,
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
