import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { syncInstagram } from '@/lib/content/instagram-sync';

export const maxDuration = 60;

/** POST → run the sync now (the "Sync now" button and the post-connect kick). */
export async function POST() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const result = await syncInstagram(userId);
    const status = result.status === 'ok' ? 200 : result.status === 'not_connected' ? 404 : 502;
    return NextResponse.json({ success: result.status === 'ok', ...result }, { status });
  } catch (err) {
    console.error('Instagram sync route error:', err);
    return NextResponse.json({ success: false, error: 'Instagram sync failed' }, { status: 500 });
  }
}
