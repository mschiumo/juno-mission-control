import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getUsageSummary } from '@/lib/db/usage-analytics';
import { summarizeMjswrites } from '@/lib/content/mjswrites-metrics';

/**
 * MJSWrites numbers for the Content tab, read from the same usage-analytics
 * keys the Analytics tab shows (site=mjswrites, owner traffic excluded).
 * Nothing is written: the blog's tracker already feeds those keys.
 *
 * ?days=  window length, 7..90 (default 30)
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { error } = await requireOwner();
  if (error) return error;

  const raw = parseInt(request.nextUrl.searchParams.get('days') ?? '30', 10);
  const days = Math.min(Math.max(Number.isFinite(raw) ? raw : 30, 7), 90);

  try {
    const usage = await getUsageSummary('mjswrites', days, false);
    return NextResponse.json({
      tracked: true,
      generatedAt: usage.generatedAt,
      lastEventAt: usage.recentEvents[0]?.at ?? null,
      days: usage.days,
      topPages: usage.topPages,
      topReferrers: usage.topReferrers,
      summary: summarizeMjswrites(usage),
    });
  } catch (err) {
    console.error('MJSWrites metrics failed:', err);
    return NextResponse.json({ tracked: false, error: 'Failed to load MJSWrites analytics' }, { status: 500 });
  }
}
