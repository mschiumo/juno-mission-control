import { NextResponse } from 'next/server';
import { listTikTokConnectionUserIds } from '@/lib/db/content-tiktok';
import { syncTikTok } from '@/lib/content/tiktok-sync';

/**
 * Daily TikTok sync — 10:20 UTC (see vercel.json), after Instagram's and
 * Threads'. Also keeps the 180-day refresh token alive: every sync rotates it.
 * Auth: /api/cron-jobs/* is gated by CRON_SECRET in middleware.ts.
 */

export const maxDuration = 120;

export async function GET() {
  try {
    const userIds = await listTikTokConnectionUserIds();
    const results = [];
    for (const userId of userIds) {
      const r = await syncTikTok(userId);
      results.push({ userId, ...r });
    }
    const summary = { success: true, accounts: userIds.length, ok: results.filter((r) => r.status === 'ok').length, results };
    console.log('TikTok cron sync:', JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (err) {
    console.error('TikTok cron sync error:', err);
    return NextResponse.json({ success: false, error: 'TikTok cron sync failed' }, { status: 500 });
  }
}
