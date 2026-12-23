/**
 * Watchlist Bulk Add — add several ticker-only rows (Daily Favorites) in one write.
 *
 * POST /api/watchlist/bulk
 *   Body: { tickers: string[] }
 *
 * Each ticker becomes a ticker-only watchlist row (all prices 0), the same shape
 * the Daily Favorites card and its Bulk Import create. Tickers already on the
 * watchlist are skipped. The merge happens server-side in a single write, so
 * there is no read-modify-write race between parallel single-item POSTs.
 *
 * Used by the Morning Market Briefing's "Add to Favorites" buttons on the
 * pre-market gap lists.
 *
 * Response: { success: true, added: string[], skipped: string[] }
 */

import { NextRequest, NextResponse } from 'next/server';
import { WatchlistItem } from '@/types/watchlist';
import { getWatchlist, saveWatchlistItems } from '@/lib/db/watchlist';
import { requireUserId } from '@/lib/auth-session';

const MAX_TICKERS = 100;
// Upper-case symbol, optionally with a share-class suffix (e.g. BRK.B, BF-B).
const TICKER_RE = /^[A-Z][A-Z0-9]{0,5}([.-][A-Z0-9]{1,2})?$/;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const { userId, error: authError } = await requireUserId();
  if (authError) return authError;

  try {
    const body = await request.json().catch(() => null);
    const raw = body && Array.isArray(body.tickers) ? (body.tickers as unknown[]) : null;

    if (!raw) {
      return NextResponse.json(
        { success: false, error: 'Missing required field: tickers (string[])' },
        { status: 400 },
      );
    }

    const tickers = raw
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim().toUpperCase())
      .filter((t) => TICKER_RE.test(t))
      .filter((t, i, arr) => arr.indexOf(t) === i)
      .slice(0, MAX_TICKERS);

    if (tickers.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No valid tickers provided' },
        { status: 400 },
      );
    }

    const existing = await getWatchlist(userId);
    const present = new Set(existing.map((i) => i.ticker.toUpperCase()));

    const added: string[] = [];
    const skipped: string[] = [];
    const nowIso = new Date().toISOString();
    const items: WatchlistItem[] = [];

    for (const ticker of tickers) {
      if (present.has(ticker)) {
        skipped.push(ticker);
        continue;
      }
      added.push(ticker);
      items.push({
        id: crypto.randomUUID(),
        ticker,
        entryPrice: 0,
        stopPrice: 0,
        targetPrice: 0,
        riskRatio: 2,
        stopSize: 0,
        shareSize: 0,
        potentialReward: 0,
        positionValue: 0,
        createdAt: nowIso,
        isFavorite: false,
      });
    }

    if (items.length > 0) {
      await saveWatchlistItems(items, userId);
    }

    return NextResponse.json({ success: true, added, skipped }, { status: items.length > 0 ? 201 : 200 });
  } catch (error) {
    console.error('Error bulk-adding watchlist items:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to add tickers to watchlist' },
      { status: 500 },
    );
  }
}
