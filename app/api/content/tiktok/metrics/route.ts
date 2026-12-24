import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getTikTokConnection, getTikTokDaily, getTikTokVideos } from '@/lib/db/content-tiktok';
import { summarizeTikTok } from '@/lib/content/tiktok-metrics';

/** GET ?days= (7..365, default 30) → stored TikTok snapshots + videos + summary for the Overview. */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const raw = parseInt(request.nextUrl.searchParams.get('days') ?? '30', 10);
  const days = Math.min(Math.max(Number.isFinite(raw) ? raw : 30, 7), 365);

  try {
    const conn = await getTikTokConnection(userId);
    if (!conn) return NextResponse.json({ connected: false, daily: [], videos: [], summary: null });
    const [daily, videos] = await Promise.all([getTikTokDaily(userId, days), getTikTokVideos(userId)]);
    return NextResponse.json({
      connected: true,
      needsReconnect: !!conn.needsReconnect,
      account: conn.account,
      lastSyncAt: conn.lastSyncAt ?? null,
      lastSyncWarnings: conn.lastSyncWarnings ?? [],
      daily,
      videos,
      summary: summarizeTikTok(daily, videos),
    });
  } catch (err) {
    console.error('TikTok metrics error:', err);
    return NextResponse.json({ connected: false, error: 'Failed to load TikTok metrics' }, { status: 500 });
  }
}
