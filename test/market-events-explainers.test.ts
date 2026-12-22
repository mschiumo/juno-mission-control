import { describe, it, expect } from 'vitest';
import { explainMarketEvent } from '@/lib/market-events-explainers';
import { buildMarketEvents, CENTRAL_BANK_DATES, type CalendarRow } from '@/lib/market-events';

const row = (title: string, country: string, date: string, impact: string): CalendarRow => ({ title, country, date, impact });

describe('explainMarketEvent', () => {
  it('explains the headline US releases specifically', () => {
    expect(explainMarketEvent({ type: 'data', title: 'Core PCE Price Index m/m', country: 'USD' })).toMatch(/preferred inflation gauge/);
    expect(explainMarketEvent({ type: 'data', title: 'CPI m/m', country: 'USD' })).toMatch(/Consumer Price Index/);
    expect(explainMarketEvent({ type: 'data', title: 'Core CPI m/m', country: 'USD' })).toMatch(/excluding food and energy/);
    expect(explainMarketEvent({ type: 'data', title: 'Non-Farm Employment Change', country: 'USD' })).toMatch(/Nonfarm payrolls/);
    expect(explainMarketEvent({ type: 'data', title: 'Unemployment Claims', country: 'USD' })).toMatch(/jobless claims/);
    expect(explainMarketEvent({ type: 'data', title: 'ISM Services PMI', country: 'USD' })).toMatch(/services sector/);
    expect(explainMarketEvent({ type: 'data', title: 'Advance GDP q/q', country: 'USD' })).toMatch(/First estimate/);
  });

  it('explains China and Japan data in their own terms', () => {
    expect(explainMarketEvent({ type: 'data', title: 'CPI y/y', country: 'CNY' })).toMatch(/China's consumer inflation/);
    expect(explainMarketEvent({ type: 'data', title: 'Caixin Manufacturing PMI', country: 'CNY' })).toMatch(/Caixin/);
    expect(explainMarketEvent({ type: 'data', title: 'Tokyo Core CPI y/y', country: 'JPY' })).toMatch(/Tokyo inflation/);
    expect(explainMarketEvent({ type: 'data', title: 'BOJ Core CPI y/y', country: 'JPY' })).toMatch(/Japanese consumer inflation/);
  });

  it('falls back to a region-aware generic for other foreign data', () => {
    expect(explainMarketEvent({ type: 'data', title: 'GDP m/m', country: 'CAD' })).toBe(
      "Growth in Canada's economic output. A weak print pulls the BoC's rate expectations lower and weighs on the Canadian dollar.",
    );
    expect(explainMarketEvent({ type: 'data', title: 'Employment Change', country: 'AUD' })).toMatch(/Labor-market data for Australia/);
    expect(explainMarketEvent({ type: 'data', title: 'Mystery Index', country: 'EUR' })).toBe(
      'A eurozone release the market rates high-impact. Expect a move in the euro and local rates.',
    );
  });

  it('explains every rate decision by bank, from the feed or the hardcoded tables', () => {
    expect(explainMarketEvent({ type: 'fomc', title: 'FOMC Rate Decision', bank: 'Fed' })).toMatch(/fed funds rate/);
    expect(explainMarketEvent({ type: 'centralbank', title: 'PBoC Rate Decision', bank: 'PBoC', country: 'CNY' })).toMatch(/Loan Prime Rates/);
    expect(explainMarketEvent({ type: 'centralbank', title: 'RBNZ Rate Decision', bank: 'RBNZ', country: 'NZD' })).toMatch(/New Zealand/);
    for (const cb of CENTRAL_BANK_DATES) {
      const text = explainMarketEvent({ type: 'centralbank', title: `${cb.bank} Rate Decision`, bank: cb.bank });
      expect(text, cb.bank).toMatch(/decision/i);
    }
  });

  it('explains central-bank news: speeches, minutes, reports', () => {
    expect(explainMarketEvent({ type: 'fomc', title: 'Fed Chair Powell Speaks', country: 'USD', bank: 'Fed' })).toMatch(/Fed Chair/);
    expect(explainMarketEvent({ type: 'fomc', title: 'FOMC Meeting Minutes', country: 'USD', bank: 'Fed' })).toMatch(/three weeks later/);
    expect(explainMarketEvent({ type: 'centralbank', title: 'BOJ Gov Ueda Speaks', country: 'JPY', bank: 'BoJ' })).toBe(
      'Remarks from the head of the BoJ. Markets read every line for hints on the next rate move; the yen reacts first.',
    );
    expect(explainMarketEvent({ type: 'centralbank', title: 'Monetary Policy Meeting Minutes', country: 'AUD', bank: 'RBA' })).toMatch(/Record of the RBA's last policy meeting/);
    expect(explainMarketEvent({ type: 'centralbank', title: 'ECB Economic Bulletin', country: 'EUR', bank: 'ECB' })).toMatch(/The ECB's published outlook/);
  });

  it('gives earnings and gov chips a description too', () => {
    expect(explainMarketEvent({ type: 'earnings', title: 'NVDA' })).toMatch(/BMO = before the open/);
    expect(explainMarketEvent({ type: 'gov', title: 'Anything' })).toMatch(/government or legislative/);
  });
});

describe('buildMarketEvents descriptions', () => {
  it('attaches a non-empty description to every event', () => {
    const calendar = [
      row('Core PCE Price Index m/m', 'USD', '2026-03-18T08:30:00-05:00', 'High'),
      row('CPI y/y', 'CNY', '2026-03-18T21:30:00-05:00', 'Low'),
      row('BOJ Gov Ueda Speaks', 'JPY', '2026-03-19T02:00:00-05:00', 'High'),
      row('Official Cash Rate', 'NZD', '2026-03-18T21:00:00-05:00', 'High'),
    ];
    const events = buildMarketEvents({
      today: '2026-03-18',
      nextDay: '2026-03-19',
      earnings: [{ symbol: 'MSFT', date: '2026-03-18', hour: 'bmo', quarter: 1, year: 2026 }],
      calendar,
    });
    expect(events.length).toBeGreaterThanOrEqual(10);
    for (const e of events) {
      expect(e.description.length, e.id).toBeGreaterThan(40);
    }
    const byId = Object.fromEntries(events.map((e) => [e.id, e.description]));
    expect(byId['fomc-2026-03-18']).toMatch(/Federal Reserve sets/);
    expect(byId['cb-boj-2026-03-19']).toMatch(/Bank of Japan policy decision/);
    expect(byId['cb-rbnz-2026-03-18']).toMatch(/Reserve Bank of New Zealand/);
    expect(byId['data-cny-cpi-y-y-2026-03-18']).toMatch(/China's consumer inflation/);
    expect(byId['earnings-MSFT-2026-03-18']).toMatch(/Quarterly earnings/);
  });
});
