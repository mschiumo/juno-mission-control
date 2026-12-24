import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { syncSubstack } from '@/lib/content/substack-sync';

export const maxDuration = 30;

/** POST → re-read the publication's feed now. */
export async function POST() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const result = await syncSubstack(userId);
    const status = result.status === 'ok' ? 200 : result.status === 'not_connected' ? 404 : 502;
    return NextResponse.json({ success: result.status === 'ok', ...result }, { status });
  } catch (err) {
    console.error('Substack sync route error:', err);
    return NextResponse.json({ success: false, error: 'Substack sync failed' }, { status: 500 });
  }
}
