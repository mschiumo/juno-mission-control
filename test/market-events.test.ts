import { describe, it, expect } from 'vitest';
import {
  addDays,
  buildMarketEvents,
  CENTRAL_BANK_DATES,
  dayLabelFor,
  daysBetween,
  FOMC_DATES,
  formatCalendarTime,
  nextSessionDay,
  type CalendarRow,
} from '@/lib/market-events';

describe('date helpers', () => {
  it('addDays / daysBetween are DST- and timezone-neutral', () => {
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08'); // US spring-forward weekend
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-09-15', '2026-09-18')).toBe(3);
  });

  it('nextSessionDay skips weekends', () => {
    expect(nextSessionDay('2026-09-15')).toBe('2026-09-16'); // Tue -> Wed
    expect(nextSessionDay('2026-09-18')).toBe('2026-09-21'); // Fri -> Mon
    expect(nextSessionDay('2026-09-19')).toBe('2026-09-21'); // Sat -> Mon
    expect(nextSessionDay('2026-09-20')).toBe('2026-09-21'); // Sun -> Mon
  });

  it('dayLabelFor names today, tomorrow, or the weekday', () => {
    expect(dayLabelFor('2026-09-15', '2026-09-15')).toBe('Today');
    expect(dayLabelFor('2026-09-15', '2026-09-16')).toBe('Tomorrow');
    expect(dayLabelFor('2026-09-18', '2026-09-21')).toBe('Mon');
  });
});

describe('schedules', () => {
  it('contain only valid, unique-per-bank YYYY-MM-DD weekdays', () => {
    const seen = new Set<string>();
    for (const e of [...FOMC_DATES.map((f) => ({ ...f, bank: 'Fed' })), ...CENTRAL_BANK_DATES]) {
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const dow = new Date(`${e.date}T12:00:00Z`).getUTCDay();
      expect(dow, `${e.bank} ${e.date} falls on a weekend`).not.toBe(0);
      expect(dow, `${e.bank} ${e.date} falls on a weekend`).not.toBe(6);
      const key = `${e.bank}-${e.date}`;
      expect(seen.has(key), `duplicate ${key}`).toBe(false);
      seen.add(key);
    }
  });
});

describe('buildMarketEvents', () => {
  const earnings = [
    { symbol: 'NVDA', date: '2026-09-16', hour: 'amc', quarter: 3, year: 2026 },
    { symbol: 'ZZZZ', date: '2026-09-16', hour: 'bmo', quarter: 3, year: 2026 }, // not notable
    { symbol: 'AAPL', date: '2026-09-17', hour: 'amc', quarter: 3, year: 2026 }, // outside window
  ];

  it('includes today and tomorrow, ordered today-first then by priority', () => {
    // Tue 2026-09-15: nothing scheduled today; FOMC + NVDA tomorrow
    const events = buildMarketEvents({ today: '2026-09-15', nextDay: '2026-09-16', earnings });
    expect(events.map((e) => [e.id, e.dayLabel])).toEqual([
      ['fomc-2026-09-16', 'Tomorrow'],
      ['earnings-NVDA-2026-09-16', 'Tomorrow'],
    ]);
    expect(events[0].daysUntil).toBe(1);
    expect(events[0].time).toBe('2:00 PM ET');
  });

  it('surfaces foreign central-bank decisions', () => {
    // Thu 2026-09-17: BoE today, BoJ tomorrow (Fri)
    const events = buildMarketEvents({ today: '2026-09-17', nextDay: '2026-09-18', earnings: [] });
    expect(events.map((e) => [e.id, e.dayLabel])).toEqual([
      ['cb-boe-2026-09-17', 'Today'],
      ['cb-boj-2026-09-18', 'Tomorrow'],
    ]);
    expect(events[0].type).toBe('centralbank');
    expect(events[0].label).toBe('BoE Rate Decision');
    expect(events[0].sublabel).toBe('7:00 AM ET');
    expect(events[1].time).toContain('Bank of Japan');
  });

  it('puts FOMC ahead of foreign banks and gov ahead of earnings on the same day', () => {
    const events = buildMarketEvents({
      today: '2026-03-18',
      nextDay: '2026-03-19',
      earnings: [{ symbol: 'MSFT', date: '2026-03-18', hour: 'bmo', quarter: 1, year: 2026 }],
    });
    expect(events.map((e) => e.id)).toEqual([
      'fomc-2026-03-18',
      'cb-boc-2026-03-18',
      'earnings-MSFT-2026-03-18',
      'cb-boj-2026-03-19',
      'cb-ecb-2026-03-19',
      'cb-boe-2026-03-19',
      'cb-snb-2026-03-19',
    ]);
  });

  it('labels a Friday view of Monday events by weekday', () => {
    const events = buildMarketEvents({
      today: '2026-09-25',
      nextDay: nextSessionDay('2026-09-25'),
      earnings: [{ symbol: 'COST', date: '2026-09-28', hour: 'amc', quarter: 4, year: 2026 }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].dayLabel).toBe('Mon');
    expect(events[0].daysUntil).toBe(3);
  });
});

describe('economic calendar feed', () => {
  const row = (
    title: string,
    country: string,
    date: string,
    impact: string,
    extra: Partial<CalendarRow> = {},
  ): CalendarRow => ({ title, country, date, impact, ...extra });

  it('formats the feed clock as Eastern 12-hour time', () => {
    expect(formatCalendarTime('08:30')).toBe('8:30 AM ET');
    expect(formatCalendarTime('14:00')).toBe('2:00 PM ET');
    expect(formatCalendarTime('00:00')).toBe('Time TBD');
    expect(formatCalendarTime('12:05')).toBe('12:05 PM ET');
  });

  it('surfaces US data releases by impact or watch list and drops the noise', () => {
    const calendar = [
      row('Core PCE Price Index m/m', 'USD', '2026-12-23T08:30:00-05:00', 'High', { forecast: '0.2%', previous: '0.3%' }),
      row('Final GDP q/q', 'USD', '2026-12-23T08:30:00-05:00', 'High', { forecast: '4.3%', previous: '4.3%' }),
      row('Unemployment Claims', 'USD', '2026-12-24T08:30:00-05:00', 'Low', { forecast: '190K', previous: '181K' }),
      row('Personal Spending m/m', 'USD', '2026-12-23T08:30:00-05:00', 'Low'),
      row('Crude Oil Inventories', 'USD', '2026-12-23T10:30:00-05:00', 'Medium'),
      row('Bank Holiday', 'USD', '2026-12-25T08:00:00-05:00', 'Holiday'),
      row('CB Consumer Confidence', 'USD', '2026-12-22T10:00:00-05:00', 'Medium'), // yesterday
    ];
    const events = buildMarketEvents({ today: '2026-12-23', nextDay: '2026-12-24', earnings: [], calendar });
    expect(events.map((e) => [e.id, e.dayLabel])).toEqual([
      ['data-usd-core-pce-price-index-m-m-2026-12-23', 'Today'],
      ['data-usd-final-gdp-q-q-2026-12-23', 'Today'],
      ['data-usd-unemployment-claims-2026-12-24', 'Tomorrow'],
    ]);
    expect(events[0].type).toBe('data');
    expect(events[0].label).toBe('Core PCE Price Index m/m');
    expect(events[0].sublabel).toBe('8:30 AM ET · F 0.2% · P 0.3%');
    expect(events[0].time).toBe('8:30 AM ET · Forecast 0.2% · Previous 0.3%');
  });

  it('prefixes foreign data with the country and keeps China/Japan watch-list items rated Low', () => {
    const calendar = [
      row('CPI y/y', 'CNY', '2026-11-09T20:30:00-05:00', 'Low', { forecast: '0.2%', previous: '0.1%' }),
      row('Foreign Direct Investment ytd/y', 'CNY', '2026-11-09T02:02:00-05:00', 'Low'),
      row('Tokyo Core CPI y/y', 'JPY', '2026-11-09T18:30:00-05:00', 'Medium', { forecast: '3.2%' }),
      row('Housing Starts y/y', 'JPY', '2026-11-10T00:00:00-05:00', 'Low'),
      row('GDP m/m', 'CAD', '2026-11-10T08:30:00-05:00', 'High'),
      row('NHPI m/m', 'CAD', '2026-11-10T08:30:00-05:00', 'Low'),
      row('Something', 'ZAR', '2026-11-10T08:30:00-05:00', 'High'), // country not tracked
    ];
    const events = buildMarketEvents({ today: '2026-11-09', nextDay: '2026-11-10', earnings: [], calendar });
    expect(events.map((e) => e.label)).toEqual(['Japan Tokyo Core CPI y/y', 'China CPI y/y', 'Canada GDP m/m']);
    expect(events[1].sublabel).toBe('8:30 PM ET · F 0.2% · P 0.1%');
    expect(events[1].country).toBe('CNY');
  });

  it('collapses a rate decision into one chip and never duplicates the hardcoded schedule', () => {
    // 2026-12-18 BoJ is hardcoded; the feed also carries the PBoC LPR (not hardcoded)
    const calendar = [
      row('BOJ Policy Rate', 'JPY', '2026-12-18T22:30:00-05:00', 'High', { forecast: '0.75%' }),
      row('Monetary Policy Statement', 'JPY', '2026-12-18T22:30:00-05:00', 'High'),
      row('BOJ Press Conference', 'JPY', '2026-12-18T01:30:00-05:00', 'High'),
      row('1-y Loan Prime Rate', 'CNY', '2026-12-21T20:00:00-05:00', 'Low', { forecast: '3.00%', previous: '3.00%' }),
      row('5-y Loan Prime Rate', 'CNY', '2026-12-21T20:00:00-05:00', 'Low', { forecast: '3.50%', previous: '3.50%' }),
    ];
    const events = buildMarketEvents({ today: '2026-12-18', nextDay: '2026-12-21', earnings: [], calendar });
    expect(events.map((e) => [e.id, e.label, e.sublabel])).toEqual([
      ['cb-boj-2026-12-18', 'BoJ Rate Decision', 'Overnight ET'],
      ['cb-pboc-2026-12-21', 'PBoC Rate Decision', '8:00 PM ET · F 3.00%'],
    ]);
    expect(events[1].type).toBe('centralbank');
  });

  it('fills in rate decisions the hardcoded schedules do not know about', () => {
    // A 2027 FOMC meeting and an RBNZ decision: neither is in the static tables
    const calendar = [
      row('Federal Funds Rate', 'USD', '2027-01-27T14:00:00-05:00', 'High', { forecast: '3.50%' }),
      row('FOMC Statement', 'USD', '2027-01-27T14:00:00-05:00', 'High'),
      row('FOMC Press Conference', 'USD', '2027-01-27T14:30:00-05:00', 'High'),
      row('Official Cash Rate', 'NZD', '2027-01-27T20:00:00-05:00', 'High'),
    ];
    const events = buildMarketEvents({ today: '2027-01-27', nextDay: '2027-01-28', earnings: [], calendar });
    expect(events.map((e) => [e.id, e.type, e.label])).toEqual([
      ['fomc-2027-01-27', 'fomc', 'FOMC Rate Decision'],
      ['cb-rbnz-2027-01-27', 'centralbank', 'RBNZ Rate Decision'],
    ]);
    expect(events[0].sublabel).toBe('2:00 PM ET · F 3.50%');
  });

  it('shows Medium/High central-bank news, skips Low-impact speeches, and orders by time within a type', () => {
    const calendar = [
      row('BOJ Gov Ueda Speaks', 'JPY', '2026-12-23T20:05:00-05:00', 'High'),
      row('Monetary Policy Meeting Minutes', 'JPY', '2026-12-22T18:50:00-05:00', 'Low'),
      row('FOMC Meeting Minutes', 'USD', '2026-12-23T14:00:00-05:00', 'Medium'),
      row('FOMC Member Waller Speaks', 'USD', '2026-12-23T09:00:00-05:00', 'Low'),
      row('Fed Chair Powell Speaks', 'USD', '2026-12-23T10:00:00-05:00', 'High'),
      row('BOC Summary of Deliberations', 'CAD', '2026-12-23T13:30:00-05:00', 'Low'),
      row('Core PCE Price Index m/m', 'USD', '2026-12-23T08:30:00-05:00', 'High'),
    ];
    const events = buildMarketEvents({ today: '2026-12-23', nextDay: '2026-12-24', earnings: [], calendar });
    expect(events.map((e) => [e.type, e.label])).toEqual([
      ['fomc', 'Fed Chair Powell Speaks'],
      ['fomc', 'FOMC Minutes'],
      ['centralbank', 'BoJ Gov Ueda Speaks'],
      ['data', 'Core PCE Price Index m/m'],
    ]);
    expect(events[1].sublabel).toBe('2:00 PM ET');
    expect(events[2].time).toBe('BoJ · 8:05 PM ET');
  });

  it('puts US data ahead of foreign data released at the same minute', () => {
    const calendar = [
      row('GDP m/m', 'CAD', '2026-12-23T08:30:00-05:00', 'High'),
      row('Core PCE Price Index m/m', 'USD', '2026-12-23T08:30:00-05:00', 'High'),
      row('Unemployment Claims', 'USD', '2026-12-23T08:30:00-05:00', 'Low'),
      row('CPI y/y', 'CNY', '2026-12-23T07:00:00-05:00', 'Low'),
    ];
    const events = buildMarketEvents({ today: '2026-12-23', nextDay: '2026-12-24', earnings: [], calendar });
    expect(events.map((e) => e.label)).toEqual([
      'China CPI y/y',
      'Core PCE Price Index m/m',
      'Unemployment Claims',
      'Canada GDP m/m',
    ]);
  });

  it('keeps working with no calendar rows', () => {
    const events = buildMarketEvents({ today: '2026-09-17', nextDay: '2026-09-18', earnings: [] });
    expect(events.map((e) => e.id)).toEqual(['cb-boe-2026-09-17', 'cb-boj-2026-09-18']);
  });
});
