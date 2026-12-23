import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { threadsConfig } from '@/lib/content/threads';
import { parseMetaSignedRequest } from '@/lib/content/meta-signed-request';
import { deleteThreadsData } from '@/lib/content/threads-callbacks';

/**
 * Threads "Delete Callback URL" (data-deletion request). Meta POSTs a
 * `signed_request`; we remove the connection and all cached rows for that
 * Threads user and answer with a status URL + confirmation code, the shape
 * Meta's data-deletion callback contract requires. Authenticated by the HMAC
 * in the signed request (middleware lets this path through).
 */
export async function POST(request: NextRequest) {
  const config = threadsConfig();
  if (!config) return NextResponse.json({ success: false, error: 'Threads not configured' }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const payload = parseMetaSignedRequest(form?.get('signed_request')?.toString(), config.appSecret);
  if (!payload?.user_id) return NextResponse.json({ success: false, error: 'Invalid signed_request' }, { status: 400 });

  const deleted = await deleteThreadsData(String(payload.user_id));
  const confirmationCode = randomBytes(8).toString('hex');
  console.log(`Threads delete callback: user ${payload.user_id}, ${deleted} connection(s) deleted, code ${confirmationCode}`);
  const origin = new URL(request.url).origin;
  return NextResponse.json({
    url: `${origin}/api/content/threads/delete?code=${confirmationCode}`,
    confirmation_code: confirmationCode,
  });
}

/** Status page for a deletion request: everything is deleted synchronously
 *  in POST, so any code reports complete. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  return NextResponse.json({ status: 'complete', confirmation_code: code, message: 'All Threads data for this request was deleted.' });
}
