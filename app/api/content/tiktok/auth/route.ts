import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { buildTikTokAuthorizeUrl, tiktokConfig, tiktokRedirectUri } from '@/lib/content/tiktok';
import { saveTikTokOAuthState } from '@/lib/db/content-tiktok';

/** Starts the TikTok Login Kit round-trip for the owner. The redirect URI is
 *  derived from the request origin and must be listed (https only) under the
 *  app's Login Kit product on developers.tiktok.com. */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const config = tiktokConfig();
  if (!config) {
    return NextResponse.json({ success: false, error: 'TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET not configured' }, { status: 500 });
  }

  const state = randomBytes(16).toString('hex');
  await saveTikTokOAuthState(userId, state);

  const origin = new URL(request.url).origin;
  return NextResponse.redirect(buildTikTokAuthorizeUrl({ clientKey: config.clientKey, redirectUri: tiktokRedirectUri(origin), state }));
}
