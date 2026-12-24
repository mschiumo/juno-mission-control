import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getSubstackConnection, getSubstackDaily, getSubstackPosts } from '@/lib/db/content-substack';
import { summarizeSubstack } from '@/lib/content/substack-metrics';
import { syncSubstackIfStale } from '@/lib/content/substack-sync';

export const maxDuration = 30;

/**
 * GET ?days= (7..365, default 30) → Substack rows + summary for the Overview.
 * Everything comes from public endpoints, so this re-reads them first when
 * the stored data is older than ten minutes: the view is live, not nightly.
 */
export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const raw = parseInt(request.nextUrl.searchParams.get('days') ?? '30', 10);
  const days = Math.min(Math.max(Number.isFinite(raw) ? raw : 30, 7), 365);

  try {
    if (!(await getSubstackConnection(userId))) return NextResponse.json({ connected: false, daily: [], items: [], summary: null });
    const refreshed = await syncSubstackIfStale(userId);
    const conn = await getSubstackConnection(userId);
    if (!conn) return NextResponse.json({ connected: false, daily: [], items: [], summary: null });
    const [daily, items] = await Promise.all([getSubstackDaily(userId, days), getSubstackPosts(userId)]);
    return NextResponse.json({
      connected: true,
      publicationUrl: conn.publicationUrl,
      title: conn.title,
      handle: conn.handle ?? null,
      profileUrl: conn.handle ? `https://substack.com/@${conn.handle}` : null,
      notesTracked: typeof conn.profileId === 'number',
      lastSyncAt: conn.lastSyncAt ?? null,
      lastSyncStatus: conn.lastSyncStatus ?? null,
      lastSyncError: conn.lastSyncError ?? null,
      refreshed,
      daily,
      items,
      summary: summarizeSubstack(daily, items),
    });
  } catch (err) {
    console.error('Substack metrics error:', err);
    return NextResponse.json({ connected: false, error: 'Failed to load Substack metrics' }, { status: 500 });
  }
}
