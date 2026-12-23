import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { buildThreadsAuthorizeUrl, threadsConfig, threadsRedirectUri } from '@/lib/content/threads';
import { saveThreadsOAuthState } from '@/lib/db/content-threads';

/** Starts the Threads OAuth round-trip for the owner. The redirect URI is
 *  derived from the request origin; each origin's callback must be listed
 *  under Threads → Settings → Redirect Callback URLs in the Meta app. */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const config = threadsConfig();
  if (!config) {
    return NextResponse.json({ success: false, error: 'THREADS_APP_ID / THREADS_APP_SECRET not configured' }, { status: 500 });
  }

  const state = randomBytes(16).toString('hex');
  await saveThreadsOAuthState(userId, state);

  const origin = new URL(request.url).origin;
  return NextResponse.redirect(buildThreadsAuthorizeUrl({ appId: config.appId, redirectUri: threadsRedirectUri(origin), state }));
}
