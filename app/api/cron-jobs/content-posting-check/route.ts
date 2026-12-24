import { NextRequest, NextResponse } from 'next/server';
import { listInstagramConnectionUserIds } from '@/lib/db/content-instagram';
import { listThreadsConnectionUserIds } from '@/lib/db/content-threads';
import { listSubstackConnectionUserIds } from '@/lib/db/content-substack';
import { listTikTokConnectionUserIds } from '@/lib/db/content-tiktok';
import { checkPosting } from '@/lib/content/posting-sync';

/**
 * Nightly posting check — 11 PM ET, late enough that the day's posts are all
 * out. Vercel cron is UTC-only, so vercel.json fires this at 03:00 and 04:00
 * UTC and the ET-hour gate keeps the one that lands in the 11 PM ET hour
 * (04:00 UTC during EST, 03:00 UTC during EDT). `?force=true` bypasses the
 * gate. Auth: /api/cron-jobs/* is gated by CRON_SECRET in middleware.ts.
 */

export const maxDuration = 120;

const CHECK_HOUR_ET = 23;

function etHour(): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date());
  return Number(h) % 24;
}

export async function GET(request: NextRequest) {
  const force = request.nextUrl.searchParams.get('force') === 'true';
  const hour = etHour();
  if (!force && hour !== CHECK_HOUR_ET) {
    return NextResponse.json({ success: true, skipped: true, reason: `ET hour is ${hour}, runs at ${CHECK_HOUR_ET}` });
  }
  try {
    const [ig, th, tt, sub] = await Promise.all([listInstagramConnectionUserIds(), listThreadsConnectionUserIds(), listTikTokConnectionUserIds(), listSubstackConnectionUserIds()]);
    const userIds = [...new Set([...ig, ...th, ...tt, ...sub])];
    const results = [];
    for (const userId of userIds) {
      try {
        const r = await checkPosting(userId, { refresh: true });
        results.push({
          userId,
          date: r.today.date,
          complete: r.today.complete,
          posted: `${r.today.postedCount}/${r.today.requiredCount}`,
          habitsCompleted: r.habitsCompleted,
          habitsCreated: r.habitsCreated,
          warnings: r.warnings,
        });
      } catch (err) {
        results.push({ userId, error: err instanceof Error ? err.message : String(err) });
      }
    }
    const summary = { success: true, accounts: userIds.length, results };
    console.log('Posting check cron:', JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (err) {
    console.error('Posting check cron error:', err);
    return NextResponse.json({ success: false, error: 'Posting check failed' }, { status: 500 });
  }
}
