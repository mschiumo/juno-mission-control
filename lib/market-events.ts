/**
 * Market events — pure selection logic behind the Today's Events card.
 *
 * Sources:
 *  - FOMC rate decisions (hardcoded from the Fed's published schedule)
 *  - Major foreign central-bank rate decisions (hardcoded from each bank's
 *    published schedule). Finnhub's /calendar/economic endpoint is premium
 *    and returns 403 on our plan, so these live here alongside FOMC.
 *  - Key government/legislative events (hardcoded)
 *  - Notable earnings (Finnhub earnings calendar, fetched by the route)
 *  - Economic data releases (CPI, PCE, payrolls, GDP, China/Japan data …) and
 *    central-bank news beyond the rate decisions themselves (Fed/BoJ speeches,
 *    FOMC minutes, PBoC loan prime rate) from the Fair Economy weekly
 *    calendar feed, fetched by the route. Rate decisions in that feed that
 *    the hardcoded schedules don't know about (next year's meetings, RBNZ,
 *    PBoC) are surfaced too, so the card keeps working after the schedules
 *    go stale.
 *
 * The card shows today plus the next trading day ("Tomorrow", or "Mon" when
 * viewed on a Friday/Saturday).
 */

import { explainMarketEvent } from '@/lib/market-events-explainers';

export type MarketEventType = 'fomc' | 'centralbank' | 'data' | 'gov' | 'earnings';

export interface MarketEvent {
  id: string;
  type: MarketEventType;
  date: string;       // YYYY-MM-DD
  label: string;      // display name
  sublabel?: string;  // e.g. "Q1 2026 · BMO"
  time?: string;      // human-readable time, for tooltip
  description: string; // one or two sentences: what it is and why it matters
  sortTime?: string;  // "HH:MM" Eastern, for ordering within a type (feed-sourced only)
  country?: string;   // currency code of the feed row (USD, CNY, …); US leads on a time tie
  daysUntil: number;  // 0 = today, 1 = tomorrow, 3 = Monday when viewed Friday
  dayLabel: string;   // "Today" | "Tomorrow" | "Mon" …
}

export interface EarningsRow {
  date: string;
  hour: string; // 'bmo' | 'amc' | 'dmh' | ''
  quarter: number;
  symbol: string;
  year: number;
}

/**
 * One row of the Fair Economy (ForexFactory) weekly calendar JSON
 * (nfs.faireconomy.media/ff_calendar_thisweek.json). `date` is ISO-8601 in
 * the feed's display timezone, which is New York, so its date and clock
 * parts are already US Eastern.
 */
export interface CalendarRow {
  title: string;
  country: string;   // currency code: USD, EUR, JPY, CNY, …
  date: string;      // e.g. "2026-12-23T08:30:00-05:00"
  impact: string;    // 'High' | 'Medium' | 'Low' | 'Holiday'
  forecast?: string;
  previous?: string;
}

// Known major tickers worth highlighting
export const NOTABLE_TICKERS = new Set([
  'AAPL', 'MSFT', 'GOOGL', 'GOOG', 'AMZN', 'META', 'NVDA', 'TSLA',
  'JPM', 'GS', 'BAC', 'MS', 'V', 'MA', 'BRK.B',
  'AMD', 'INTC', 'QCOM', 'AVGO', 'TSM',
  'NFLX', 'DIS', 'SPOT',
  'UNH', 'JNJ', 'PFE', 'MRNA', 'LLY',
  'XOM', 'CVX', 'COST', 'WMT', 'TGT', 'NKE', 'SBUX',
  'CRM', 'ORCL', 'SAP', 'NOW', 'SNOW', 'PLTR',
]);

// Key government/legislative events with direct market impact
// Update as new dates are confirmed. Keep to only the most consequential items.
export const GOV_EVENTS: { date: string; label: string; sublabel: string; time?: string; description: string }[] = [
  { date: '2025-05-06', label: 'CLARITY Act', sublabel: 'Senate vote · Crypto regulation', time: 'Senate floor session', description: 'Senate vote on the CLARITY Act, which sets out which US regulator oversees which digital assets. Passage is a tailwind for crypto and crypto-linked stocks.' },
  { date: '2025-07-15', label: 'Stablecoin Bill', sublabel: 'Senate floor vote', time: 'Senate floor session', description: 'Senate floor vote on federal rules for dollar-backed stablecoins. Clear rules are read as bullish for crypto infrastructure names.' },
  { date: '2026-01-15', label: 'Debt Ceiling', sublabel: 'Treasury X-date estimate', time: 'All day', description: "Treasury's estimated date for running out of borrowing room under the debt ceiling. Brinkmanship around it lifts volatility and short-term bill yields." },
  { date: '2026-04-15', label: 'Tax Deadline', sublabel: 'IRS · market liquidity impact', time: 'All day', description: 'US individual tax deadline. Tax payments drain cash from money markets and brokerage accounts, which can thin liquidity for a few sessions.' },
];

// FOMC rate decision dates — second day of each 2-day meeting
// 2025 remaining + 2026 schedule (published annually by the Fed)
export const FOMC_DATES: { date: string; label: string }[] = [
  { date: '2025-04-30', label: 'FOMC Rate Decision' },
  { date: '2025-06-18', label: 'FOMC Rate Decision' },
  { date: '2025-07-30', label: 'FOMC Rate Decision' },
  { date: '2025-09-17', label: 'FOMC Rate Decision' },
  { date: '2025-10-29', label: 'FOMC Rate Decision' },
  { date: '2025-12-10', label: 'FOMC Rate Decision' },
  { date: '2026-01-28', label: 'FOMC Rate Decision' },
  { date: '2026-03-18', label: 'FOMC Rate Decision' },
  { date: '2026-04-29', label: 'FOMC Rate Decision' },
  { date: '2026-06-10', label: 'FOMC Rate Decision' },
  { date: '2026-07-29', label: 'FOMC Rate Decision' },
  { date: '2026-09-16', label: 'FOMC Rate Decision' },
  { date: '2026-10-28', label: 'FOMC Rate Decision' },
  { date: '2026-12-09', label: 'FOMC Rate Decision' },
];

/**
 * Major foreign central-bank rate decisions — 2026 schedules as published by
 * each bank (decision/announcement day, not the first day of a 2-day meeting).
 * Times are the usual announcement time expressed in US Eastern; Asia-Pacific
 * banks announce overnight relative to the US session.
 *
 * Sources checked 2026-09-15:
 *  BoJ  boj.or.jp/en/mopo/mpmsche_minu   ECB  ecb.europa.eu/press/calendars
 *  BoE  bankofengland.co.uk MPC dates    BoC  bankofcanada.ca 2026 schedule
 *  SNB  snb.ch quarterly assessments     RBA  rba.gov.au media release 25-02
 */
export interface CentralBankEvent {
  date: string;
  bank: string;     // short code used in the label, e.g. "BoJ"
  name: string;     // full name for the tooltip
  short: string;    // compact time shown in the chip
  time: string;     // fuller time for the tooltip
}

const BOJ = { bank: 'BoJ', name: 'Bank of Japan', short: 'Overnight ET', time: 'Overnight · ~11 PM ET the evening before (midday JST)' };
const ECB = { bank: 'ECB', name: 'European Central Bank', short: '8:15 AM ET', time: '8:15 AM ET · press conference 8:45 AM ET' };
const BOE = { bank: 'BoE', name: 'Bank of England', short: '7:00 AM ET', time: '7:00 AM ET (12:00 London)' };
const BOC = { bank: 'BoC', name: 'Bank of Canada', short: '9:45 AM ET', time: '9:45 AM ET' };
const SNB = { bank: 'SNB', name: 'Swiss National Bank', short: '3:30 AM ET', time: '3:30 AM ET (9:30 Zurich)' };
const RBA = { bank: 'RBA', name: 'Reserve Bank of Australia', short: 'Overnight ET', time: 'Overnight · ~11:30 PM ET the evening before (2:30 PM Sydney)' };

export const CENTRAL_BANK_DATES: CentralBankEvent[] = [
  // Bank of Japan — 2026 Monetary Policy Meetings (second day)
  { date: '2026-01-23', ...BOJ },
  { date: '2026-03-19', ...BOJ },
  { date: '2026-04-28', ...BOJ },
  { date: '2026-06-16', ...BOJ },
  { date: '2026-07-31', ...BOJ },
  { date: '2026-09-18', ...BOJ },
  { date: '2026-10-30', ...BOJ },
  { date: '2026-12-18', ...BOJ },
  // European Central Bank — 2026 monetary policy meetings (decision day)
  { date: '2026-02-05', ...ECB },
  { date: '2026-03-19', ...ECB },
  { date: '2026-04-30', ...ECB },
  { date: '2026-06-11', ...ECB },
  { date: '2026-07-23', ...ECB },
  { date: '2026-09-10', ...ECB },
  { date: '2026-10-29', ...ECB },
  { date: '2026-12-17', ...ECB },
  // Bank of England — 2026 MPC announcement dates
  { date: '2026-02-05', ...BOE },
  { date: '2026-03-19', ...BOE },
  { date: '2026-04-30', ...BOE },
  { date: '2026-06-18', ...BOE },
  { date: '2026-07-30', ...BOE },
  { date: '2026-09-17', ...BOE },
  { date: '2026-11-05', ...BOE },
  { date: '2026-12-17', ...BOE },
  // Bank of Canada — 2026 policy rate announcements
  { date: '2026-01-28', ...BOC },
  { date: '2026-03-18', ...BOC },
  { date: '2026-04-29', ...BOC },
  { date: '2026-06-10', ...BOC },
  { date: '2026-07-15', ...BOC },
  { date: '2026-09-02', ...BOC },
  { date: '2026-10-28', ...BOC },
  { date: '2026-12-09', ...BOC },
  // Swiss National Bank — 2026 quarterly monetary policy assessments
  { date: '2026-03-19', ...SNB },
  { date: '2026-06-18', ...SNB },
  { date: '2026-09-24', ...SNB },
  { date: '2026-12-10', ...SNB },
  // Reserve Bank of Australia — 2026 Monetary Policy Board meetings (second day)
  { date: '2026-02-03', ...RBA },
  { date: '2026-03-17', ...RBA },
  { date: '2026-05-05', ...RBA },
  { date: '2026-06-16', ...RBA },
  { date: '2026-08-11', ...RBA },
  { date: '2026-09-29', ...RBA },
  { date: '2026-11-03', ...RBA },
  { date: '2026-12-08', ...RBA },
];

// ---------------------------------------------------------------------------
// Date helpers — all operate on YYYY-MM-DD strings and are timezone-neutral.
// ---------------------------------------------------------------------------

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toUtcNoon(dateStr: string): Date {
  return new Date(`${dateStr}T12:00:00Z`);
}

export function addDays(dateStr: string, n: number): string {
  const d = toUtcNoon(dateStr);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromStr: string, toStr: string): number {
  return Math.round((toUtcNoon(toStr).getTime() - toUtcNoon(fromStr).getTime()) / 86_400_000);
}

export function weekdayShort(dateStr: string): string {
  return WEEKDAY_SHORT[toUtcNoon(dateStr).getUTCDay()];
}

/**
 * The next trading day after `today`: tomorrow, or Monday when tomorrow lands
 * on a weekend. (Exchange holidays are not modelled — the card simply shows
 * nothing scheduled on those days.)
 */
export function nextSessionDay(today: string): string {
  let d = addDays(today, 1);
  while (toUtcNoon(d).getUTCDay() === 0 || toUtcNoon(d).getUTCDay() === 6) {
    d = addDays(d, 1);
  }
  return d;
}

export function dayLabelFor(today: string, date: string): string {
  const diff = daysBetween(today, date);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return weekdayShort(date);
}

// ---------------------------------------------------------------------------
// Economic calendar feed (Fair Economy / ForexFactory weekly JSON)
// ---------------------------------------------------------------------------

interface CalendarCountry {
  /** Prefix for data labels, e.g. "China CPI y/y". Empty for the US. */
  prefix: string;
  /** Short central-bank code matching CENTRAL_BANK_DATES / FOMC ids. */
  bank: string;
  /** Rows that make up a rate decision (statement, rate, projections, presser). */
  rate: RegExp;
  /** Other central-bank news: speeches, minutes, reports. */
  bankNews: RegExp;
  /** Data releases to show regardless of the feed's impact rating. */
  data: RegExp | null;
}

const US_DATA = /\bCPI\b|\bPCE\b|\bPPI\b|Non-?Farm|Unemployment Rate|Average Hourly Earnings|\bGDP\b|Retail Sales|\bISM\b|JOLTS|Consumer Confidence|Consumer Sentiment|Unemployment Claims/i;

/**
 * Countries we surface. Rate decisions are always shown (deduped against the
 * hardcoded schedules). Other central-bank news needs Medium/High impact so
 * the strip isn't flooded with minor speeches. Data releases show when the
 * feed rates them High, or when they match the country's `data` list — the
 * feed rates most China and Japan releases Low even when US traders watch them.
 */
const CALENDAR_COUNTRIES: Record<string, CalendarCountry> = {
  USD: {
    prefix: '',
    bank: 'Fed',
    rate: /Federal Funds Rate|FOMC Statement|FOMC Economic Projections|FOMC Press Conference/i,
    bankNews: /FOMC|Fed Chair|Fed Vice Chair|Federal Reserve/i,
    data: US_DATA,
  },
  JPY: {
    prefix: 'Japan',
    bank: 'BoJ',
    rate: /BOJ Policy Rate|Monetary Policy Statement|BOJ Press Conference|BOJ Outlook Report/i,
    bankNews: /\bBOJ\b|Monetary Policy/i,
    data: /\bCPI\b|\bGDP\b|Tankan/i,
  },
  CNY: {
    prefix: 'China',
    bank: 'PBoC',
    rate: /Loan Prime Rate|\bMLF\b/i,
    bankNews: /\bPBOC\b/i,
    data: /\bCPI\b|\bPPI\b|\bGDP\b|\bPMI\b|Trade Balance|Retail Sales|Industrial Production|New Loans/i,
  },
  EUR: {
    prefix: 'Eurozone',
    bank: 'ECB',
    rate: /Main Refinancing Rate|Deposit Facility Rate|Marginal Lending Rate|Monetary Policy Statement|ECB Press Conference/i,
    bankNews: /\bECB\b/i,
    data: null,
  },
  GBP: {
    prefix: 'UK',
    bank: 'BoE',
    rate: /Official Bank Rate|MPC .*Votes|Monetary Policy Summary|Monetary Policy Report|BOE Press Conference|Asset Purchase Facility/i,
    bankNews: /\bBOE\b|\bMPC\b/i,
    data: null,
  },
  CAD: {
    prefix: 'Canada',
    bank: 'BoC',
    rate: /Overnight Rate|BOC Rate Statement|BOC Monetary Policy Report|BOC Press Conference/i,
    bankNews: /\bBOC\b/i,
    data: null,
  },
  CHF: {
    prefix: 'Swiss',
    bank: 'SNB',
    rate: /SNB Policy Rate|SNB Monetary Policy Assessment|SNB Press Conference/i,
    bankNews: /\bSNB\b/i,
    data: null,
  },
  AUD: {
    prefix: 'Australia',
    bank: 'RBA',
    rate: /Cash Rate|RBA Rate Statement|RBA Monetary Policy Statement|RBA Press Conference/i,
    bankNews: /\bRBA\b/i,
    data: null,
  },
  NZD: {
    prefix: 'NZ',
    bank: 'RBNZ',
    rate: /Official Cash Rate|RBNZ Rate Statement|RBNZ Monetary Policy Statement|RBNZ Press Conference/i,
    bankNews: /\bRBNZ\b/i,
    data: null,
  },
};

/** "2026-12-23T08:30:00-05:00" → "08:30"; the feed's clock is already Eastern. */
export function calendarClock(isoDate: string): string {
  return isoDate.slice(11, 16);
}

/** "08:30" → "8:30 AM ET". The feed uses 00:00 for all-day / tentative items. */
export function formatCalendarTime(clock: string): string {
  if (!/^\d{2}:\d{2}$/.test(clock) || clock === '00:00') return 'Time TBD';
  const [h24, m] = clock.split(':').map(Number);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix} ET`;
}

/** Feed titles spell banks in caps ("BOJ Gov Ueda Speaks"); match our codes. */
function normalizeBankCaps(title: string): string {
  return title
    .replace(/\bBOJ\b/g, 'BoJ')
    .replace(/\bBOE\b/g, 'BoE')
    .replace(/\bBOC\b/g, 'BoC')
    .replace(/\bPBOC\b/g, 'PBoC')
    .replace(/^FOMC Meeting Minutes$/, 'FOMC Minutes');
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function forecastSuffix(row: CalendarRow, long: boolean): string {
  const parts: string[] = [];
  if (row.forecast) parts.push(long ? `Forecast ${row.forecast}` : `F ${row.forecast}`);
  if (row.previous) parts.push(long ? `Previous ${row.previous}` : `P ${row.previous}`);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

interface SelectCalendarInput {
  rows: CalendarRow[];
  days: Set<string>;
  /** Ids already emitted from the hardcoded schedules, for dedupe. */
  seen: Set<string>;
  meta: (date: string) => { daysUntil: number; dayLabel: string };
}

/**
 * Turn raw feed rows into MarketEvents for the days in view. Mutates `seen`
 * so a rate decision's several rows (rate, statement, presser) collapse into
 * one chip and never duplicate a hardcoded entry.
 */
function selectCalendarEvents({ rows, days, seen, meta }: SelectCalendarInput): MarketEvent[] {
  const out: MarketEvent[] = [];

  for (const row of rows) {
    const cfg = CALENDAR_COUNTRIES[row.country];
    if (!cfg) continue;
    if (row.impact === 'Holiday') continue;
    const date = row.date.slice(0, 10);
    if (!days.has(date)) continue;

    const title = row.title.trim();
    const clock = calendarClock(row.date);
    const timeLabel = formatCalendarTime(clock);
    const isUS = row.country === 'USD';
    const high = row.impact === 'High';
    const mediumPlus = high || row.impact === 'Medium';

    // 1. Rate decision rows → one chip per bank per day
    if (cfg.rate.test(title)) {
      const id = isUS ? `fomc-${date}` : `cb-${cfg.bank.toLowerCase()}-${date}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        type: isUS ? 'fomc' : 'centralbank',
        date,
        label: isUS ? 'FOMC Rate Decision' : `${cfg.bank} Rate Decision`,
        sublabel: `${timeLabel}${row.forecast ? ` · F ${row.forecast}` : ''}`,
        time: `${timeLabel}${forecastSuffix(row, true)}`,
        description: explainMarketEvent({
          type: isUS ? 'fomc' : 'centralbank',
          title: `${cfg.bank} Rate Decision`,
          country: row.country,
          bank: cfg.bank,
        }),
        sortTime: clock,
        country: row.country,
        ...meta(date),
      });
      continue;
    }

    // 2. Data releases → High impact, or on the country's watch list
    const isData = high || (cfg.data?.test(title) ?? false);
    const isBankNews = cfg.bankNews.test(title);
    if (isData && !(isBankNews && /Speaks|Minutes|Testif|Report|Summary|Opinions/i.test(title))) {
      const id = `data-${row.country.toLowerCase()}-${slug(title)}-${date}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const label = cfg.prefix ? `${cfg.prefix} ${normalizeBankCaps(title)}` : normalizeBankCaps(title);
      out.push({
        id,
        type: 'data',
        date,
        label,
        sublabel: `${timeLabel}${forecastSuffix(row, false)}`,
        time: `${timeLabel}${forecastSuffix(row, true)}`,
        description: explainMarketEvent({ type: 'data', title, country: row.country }),
        sortTime: clock,
        country: row.country,
        ...meta(date),
      });
      continue;
    }

    // 3. Other central-bank news (speeches, minutes, reports) → Medium/High only
    if (isBankNews && mediumPlus) {
      const id = `cb-${cfg.bank.toLowerCase()}-${slug(title)}-${date}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        type: isUS ? 'fomc' : 'centralbank',
        date,
        label: normalizeBankCaps(title),
        sublabel: timeLabel,
        time: `${cfg.bank === 'Fed' ? 'Federal Reserve' : cfg.bank} · ${timeLabel}`,
        description: explainMarketEvent({
          type: isUS ? 'fomc' : 'centralbank',
          title,
          country: row.country,
          bank: cfg.bank,
        }),
        sortTime: clock,
        country: row.country,
        ...meta(date),
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

const TYPE_PRIORITY: Record<MarketEventType, number> = { fomc: 0, centralbank: 1, data: 2, gov: 3, earnings: 4 };

export interface BuildMarketEventsInput {
  today: string;
  nextDay: string;
  earnings: EarningsRow[];
  /** Economic calendar rows; optional so the card degrades to the hardcoded schedules. */
  calendar?: CalendarRow[];
}

/**
 * Assemble the events for `today` and `nextDay`, ordered today-first, then by
 * type priority (FOMC > central banks > data > gov > earnings), then by clock
 * time within a type (schedule-sourced entries, which carry no clock, lead),
 * with US releases ahead of foreign ones at the same minute.
 */
export function buildMarketEvents({ today, nextDay, earnings, calendar = [] }: BuildMarketEventsInput): MarketEvent[] {
  const days = new Set([today, nextDay]);
  const meta = (date: string) => ({ daysUntil: daysBetween(today, date), dayLabel: dayLabelFor(today, date) });
  const events: MarketEvent[] = [];

  for (const fomc of FOMC_DATES) {
    if (!days.has(fomc.date)) continue;
    events.push({
      id: `fomc-${fomc.date}`,
      type: 'fomc',
      date: fomc.date,
      label: fomc.label,
      time: '2:00 PM ET',
      description: explainMarketEvent({ type: 'fomc', title: fomc.label, bank: 'Fed' }),
      ...meta(fomc.date),
    });
  }

  for (const cb of CENTRAL_BANK_DATES) {
    if (!days.has(cb.date)) continue;
    events.push({
      id: `cb-${cb.bank.toLowerCase()}-${cb.date}`,
      type: 'centralbank',
      date: cb.date,
      label: `${cb.bank} Rate Decision`,
      sublabel: cb.short,
      time: `${cb.name} · ${cb.time}`,
      description: explainMarketEvent({ type: 'centralbank', title: `${cb.bank} Rate Decision`, bank: cb.bank }),
      ...meta(cb.date),
    });
  }

  for (const gov of GOV_EVENTS) {
    if (!days.has(gov.date)) continue;
    events.push({
      id: `gov-${gov.date}-${gov.label}`,
      type: 'gov',
      date: gov.date,
      label: gov.label,
      sublabel: gov.sublabel,
      time: gov.time,
      description: gov.description,
      ...meta(gov.date),
    });
  }

  for (const e of earnings) {
    if (!NOTABLE_TICKERS.has(e.symbol)) continue;
    if (!days.has(e.date)) continue;
    const timing = e.hour === 'bmo' ? 'BMO' : e.hour === 'amc' ? 'AMC' : '';
    const timeLabel = e.hour === 'bmo'
      ? 'Pre-market (before 9:30 AM ET)'
      : e.hour === 'amc'
        ? 'After close (after 4:00 PM ET)'
        : 'During market hours';
    events.push({
      id: `earnings-${e.symbol}-${e.date}`,
      type: 'earnings',
      date: e.date,
      label: e.symbol,
      sublabel: `Q${e.quarter} ${e.year}${timing ? ` · ${timing}` : ''}`,
      time: timeLabel,
      description: explainMarketEvent({ type: 'earnings', title: e.symbol }),
      ...meta(e.date),
    });
  }

  const seen = new Set(events.map((e) => e.id));
  events.push(...selectCalendarEvents({ rows: calendar, days, seen, meta }));

  events.sort((a, b) =>
    a.daysUntil - b.daysUntil
    || TYPE_PRIORITY[a.type] - TYPE_PRIORITY[b.type]
    || (a.sortTime ?? '').localeCompare(b.sortTime ?? '')
    || Number(a.country !== 'USD') - Number(b.country !== 'USD'),
  );
  return events;
}
