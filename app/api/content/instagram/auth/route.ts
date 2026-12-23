import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { buildAuthorizeUrl, instagramConfig, instagramRedirectUri } from '@/lib/content/instagram';
import { saveInstagramOAuthState } from '@/lib/db/content-instagram';

/**
 * Starts the Unified Login round-trip for the owner. The redirect
 * URI is derived from the request origin, so the same code serves localhost
 * and production — each origin's callback URL just has to be registered in
 * the Unified Login configuration's redirect URL.
 */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const config = instagramConfig();
  if (!config) {
    return NextResponse.json({ success: false, error: 'INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET / INSTAGRAM_CONFIG_ID not configured' }, { status: 500 });
  }

  const state = randomBytes(16).toString('hex');
  await saveInstagramOAuthState(userId, state);

  const origin = new URL(request.url).origin;
  return NextResponse.redirect(buildAuthorizeUrl({ appId: config.appId, configId: config.configId, redirectUri: instagramRedirectUri(origin), state }));
}
