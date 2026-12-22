/**
 * Market Events API
 * Returns FOMC + major foreign central-bank rate decisions, central-bank news,
 * economic data releases (CPI, PCE, payrolls, China/Japan data …), key gov
 * events, and notable earnings for today and the next trading day.
 *
 * Selection logic and the hardcoded schedules live in lib/market-events.ts.
 */

import { NextResponse } from 'next/server';
import { requireFeature } from '@/lib/auth-session';
import { getTodayInEST } from '@/lib/date-utils';
import {
  buildMarketEvents,
  dayLabelFor,
  nextSessionDay,
  type CalendarRow,
  type EarningsRow,
} from '@/lib/market-events';

export type { MarketEvent, MarketEventType } from '@/lib/market-events';

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY;

interface FinnhubEarningsResponse {
  earningsCalendar: EarningsRow[];
}

async function fetchUpcomingEarnings(from: string, to: string): Promise<EarningsRow[]> {
  if (!FINNHUB_API_KEY) return [];
  try {
    const res = await fetch(
      `https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&token=${FINNHUB_API_KEY}`,
      { next: { revalidate: 3600 } }
    );
    if (!res.ok) return [];
    const data: FinnhubEarningsResponse = await res.json();
    return data.earningsCalendar || [];
  } catch {
    return [];
  }
}

/**
 * Fair Economy (ForexFactory) weekly calendar. Free, keyless, New York time.
 * `thisweek` covers Sun–Sat; `nextweek` only exists late in the week, so a
 * 404 there is normal and just means Monday's rows aren't published yet.
 */
const CALENDAR_FEEDS = [
  'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
  'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
];

async function fetchCalendarFeed(url: string): Promise<CalendarRow[] | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ConfluenceTrading/1.0)' },
      next: { revalidate: 1800 },
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return null;
    return data.filter(
      (r): r is CalendarRow =>
        !!r && typeof r === 'object'
        && typeof (r as CalendarRow).title === 'string'
        && typeof (r as CalendarRow).country === 'string'
        && typeof (r as CalendarRow).date === 'string'
        && typeof (r as CalendarRow).impact === 'string',
    );
  } catch {
    return null;
  }
}

/** Both weekly feeds merged; `null` only when neither could be read. */
async function fetchEconomicCalendar(): Promise<CalendarRow[] | null> {
  const results = await Promise.all(CALENDAR_FEEDS.map(fetchCalendarFeed));
  if (results.every((r) => r === null)) return null;
  return results.flatMap((r) => r ?? []);
}

export async function GET() {
  const { error: entitlementError } = await requireFeature('marketFull');
  if (entitlementError) return entitlementError;

  const today = getTodayInEST();
  const nextDay = nextSessionDay(today);

  const [earnings, calendar] = await Promise.all([
    fetchUpcomingEarnings(today, nextDay),
    fetchEconomicCalendar(),
  ]);
  const events = buildMarketEvents({ today, nextDay, earnings, calendar: calendar ?? [] });

  return NextResponse.json({
    success: true,
    data: events,
    today,
    nextDay,
    nextDayLabel: dayLabelFor(today, nextDay),
    source: FINNHUB_API_KEY ? 'live' : 'fomc-only',
    calendarSource: calendar ? 'live' : 'unavailable',
  }, {
    headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200' },
  });
}
