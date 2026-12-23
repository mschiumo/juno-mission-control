import { NextRequest, NextResponse } from 'next/server';
import { threadsConfig } from '@/lib/content/threads';
import { parseMetaSignedRequest } from '@/lib/content/meta-signed-request';
import { markThreadsUninstalled } from '@/lib/content/threads-callbacks';

/**
 * Threads "Uninstall Callback URL". Meta POSTs `signed_request` (form-encoded)
 * when the owner removes the app under threads.com → Settings → Website
 * permissions. Authenticated by the HMAC in the signed request, not by a
 * session (middleware lets this path through). Marks the connection as
 * needing a reconnect; cached numbers stay until the owner disconnects.
 */
export async function POST(request: NextRequest) {
  const config = threadsConfig();
  if (!config) return NextResponse.json({ success: false, error: 'Threads not configured' }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const payload = parseMetaSignedRequest(form?.get('signed_request')?.toString(), config.appSecret);
  if (!payload?.user_id) return NextResponse.json({ success: false, error: 'Invalid signed_request' }, { status: 400 });

  const affected = await markThreadsUninstalled(String(payload.user_id));
  console.log(`Threads uninstall callback: user ${payload.user_id}, ${affected} connection(s) flagged`);
  return NextResponse.json({ success: true, affected });
}

/** Meta sometimes probes the URL with GET when saving settings. */
export async function GET() {
  return NextResponse.json({ ok: true, endpoint: 'threads-uninstall' });
}
