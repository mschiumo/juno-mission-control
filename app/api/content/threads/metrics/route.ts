import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getThreadsConnection, getThreadsDaily, getThreadsMedia } from '@/lib/db/content-threads';
import { summarizeThreads } from '@/lib/content/threads-metrics';

/** GET ?days= (7..365, default 30) → stored Threads rows + summary for the Overview. */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const raw = parseInt(request.nextUrl.searchParams.get('days') ?? '30', 10);
  const days = Math.min(Math.max(Number.isFinite(raw) ? raw : 30, 7), 365);

  try {
    const conn = await getThreadsConnection(userId);
    if (!conn) return NextResponse.json({ connected: false, daily: [], media: [], summary: null });
    const [daily, media] = await Promise.all([getThreadsDaily(userId, days), getThreadsMedia(userId)]);
    return NextResponse.json({
      connected: true,
      needsReconnect: !!conn.needsReconnect,
      account: { username: conn.account.username, name: conn.account.name, profilePictureUrl: conn.account.profilePictureUrl },
      lastSyncAt: conn.lastSyncAt ?? null,
      lastSyncWarnings: conn.lastSyncWarnings ?? [],
      daily,
      media,
      summary: summarizeThreads(daily),
    });
  } catch (err) {
    console.error('Threads metrics error:', err);
    return NextResponse.json({ connected: false, error: 'Failed to load Threads metrics' }, { status: 500 });
  }
}
