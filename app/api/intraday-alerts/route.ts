/**
 * Intraday Alerts — client read endpoint.
 *
 * GET /api/intraday-alerts — returns the most recent scan's alerts plus every
 * other ticker alerted earlier in the trading day, and flags which tickers are
 * already in the caller's watchlist / daily favorites.
 *
 * Read-only: the scan itself runs in the cron job, never here.
 */

import { NextResponse } from 'next/server';
import { requireUserId } from '@/lib/auth-session';
import { getMarketSession } from '@/lib/gap-scanner-polygon';
import { getLatestAlerts, getDayHistory, buildAlertsPayload } from '@/lib/intraday-alerts';
import { getWatchlist } from '@/lib/db/watchlist';
import type { IntradayAlertHistoryEntry } from '@/types/intraday-alerts';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const { userId, error } = await requireUserId();
  if (error) return error;

  try {
    const tradingDate = getMarketSession().tradingDate;
    const [latest, history] = await Promise.all([getLatestAlerts(), getDayHistory(tradingDate)]);
    const payload = buildAlertsPayload(tradingDate, latest, history);

    if (payload.latest.length === 0 && payload.earlier.length === 0) {
      return NextResponse.json({ success: true, data: payload });
    }

    const watchlist = await getWatchlist(userId);
    const owned = new Set(watchlist.map((w) => w.ticker.toUpperCase()));
    const flag = (rows: IntradayAlertHistoryEntry[]) =>
      rows.map((a) => ({ ...a, alreadyAdded: owned.has(a.symbol.toUpperCase()) }));

    return NextResponse.json({
      success: true,
      data: { ...payload, latest: flag(payload.latest), earlier: flag(payload.earlier) },
    });
  } catch (err) {
    console.error('[IntradayAlerts] GET failed:', err);
    return NextResponse.json({ success: false, error: 'Failed to load alerts' }, { status: 500 });
  }
}
