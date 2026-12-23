import { NextResponse } from 'next/server';
import { listThreadsConnectionUserIds } from '@/lib/db/content-threads';
import { syncThreads } from '@/lib/content/threads-sync';

/**
 * Daily Threads sync — 10:10 UTC (see vercel.json), right after Instagram's.
 * Also keeps the 60-day token alive: the sync refreshes it once it is 24h old.
 * Auth: /api/cron-jobs/* is gated by CRON_SECRET in middleware.ts.
 */

export const maxDuration = 120;

export async function GET() {
  try {
    const userIds = await listThreadsConnectionUserIds();
    const results = [];
    for (const userId of userIds) {
      const r = await syncThreads(userId);
      results.push({ userId, ...r });
    }
    const summary = { success: true, accounts: userIds.length, ok: results.filter((r) => r.status === 'ok').length, results };
    console.log('Threads cron sync:', JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (err) {
    console.error('Threads cron sync error:', err);
    return NextResponse.json({ success: false, error: 'Threads cron sync failed' }, { status: 500 });
  }
}
