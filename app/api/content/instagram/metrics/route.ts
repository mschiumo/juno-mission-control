import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getInstagramConnection, getInstagramDaily, getInstagramMedia } from '@/lib/db/content-instagram';
import { summarizeInstagram } from '@/lib/content/instagram-metrics';

/**
 * GET ?days=30 → the Instagram context for the Overview: daily rows, recent
 * media with insights, and a 7-day summary with deltas. Read-only; the data
 * is whatever the last sync stored.
 */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const daysParam = Number(new URL(request.url).searchParams.get('days') ?? 30);
    const days = Number.isFinite(daysParam) ? Math.min(Math.max(Math.round(daysParam), 7), 365) : 30;
    const conn = await getInstagramConnection(userId);
    if (!conn) return NextResponse.json({ success: true, connected: false, daily: [], media: [], summary: null });
    const [daily, media] = await Promise.all([getInstagramDaily(userId, days), getInstagramMedia(userId)]);
    return NextResponse.json({
      success: true,
      connected: true,
      needsReconnect: !!conn.needsReconnect,
      account: conn.account,
      lastSyncAt: conn.lastSyncAt ?? null,
      lastSyncWarnings: conn.lastSyncWarnings ?? [],
      daily,
      media,
      summary: summarizeInstagram(daily),
    });
  } catch (err) {
    console.error('Instagram metrics error:', err);
    return NextResponse.json({ success: false, error: 'Failed to read Instagram metrics' }, { status: 500 });
  }
}
