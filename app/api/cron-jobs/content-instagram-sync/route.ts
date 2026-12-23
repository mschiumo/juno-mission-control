import { NextResponse } from 'next/server';
import { listInstagramConnectionUserIds } from '@/lib/db/content-instagram';
import { syncInstagram } from '@/lib/content/instagram-sync';

/**
 * Daily Instagram sync — 10:00 UTC (see vercel.json), early enough that the
 * previous day's insights are in before the owner looks, late enough that
 * Meta has had a few hours to settle them. Also keeps the 60-day token alive:
 * the sync refreshes it every run once it is 24h old.
 *
 * Auth: /api/cron-jobs/* is gated by CRON_SECRET in middleware.ts.
 */

export const maxDuration = 120;

export async function GET() {
  try {
    const userIds = await listInstagramConnectionUserIds();
    const results = [];
    for (const userId of userIds) {
      const r = await syncInstagram(userId);
      results.push({ userId, ...r });
    }
    const summary = {
      success: true,
      accounts: userIds.length,
      ok: results.filter((r) => r.status === 'ok').length,
      results,
    };
    console.log('Instagram cron sync:', JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (err) {
    console.error('Instagram cron sync error:', err);
    return NextResponse.json({ success: false, error: 'Instagram cron sync failed' }, { status: 500 });
  }
}
