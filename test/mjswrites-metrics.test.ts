import { describe, expect, it } from 'vitest';
import { pageTitle, rankMjswritesPages, summarizeMjswrites } from '@/lib/content/mjswrites-metrics';

function day(i: number, views: number, visitors = 1, clicks = 0) {
  return { date: `2026-12-${String(i).padStart(2, '0')}`, views, visitors, clicks };
}

describe('summarizeMjswrites', () => {
  it('splits the last 14 days into current and prior weeks', () => {
    const days = Array.from({ length: 20 }, (_, i) => day(i + 1, i + 1 < 7 ? 100 : i + 1 < 14 ? 10 : 20, 2, 1));
    const s = summarizeMjswrites({ days, rangeViews: 999, rangeVisitors: 42, rangeClicks: 20 });
    expect(s.views7d).toBe(20 * 7);
    expect(s.views7dPrev).toBe(10 * 7);
    expect(s.visitors7d).toBe(14);
    expect(s.clicks7d).toBe(7);
    expect(s.clicks7dPrev).toBe(7);
    expect(s.window).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(s.rangeVisitors).toBe(42);
    expect(s.rangeClicks).toBe(20);
  });

  it('tolerates short windows and unsorted input', () => {
    const s = summarizeMjswrites({ days: [day(3, 5), day(1, 1), day(2, 2)], rangeViews: 8, rangeVisitors: 3, rangeClicks: 0 });
    expect(s.views7d).toBe(8);
    expect(s.views7dPrev).toBe(0);
    expect(s.window).toEqual({ from: '2026-12-01', to: '2026-12-03' });
  });

  it('handles an empty summary', () => {
    const s = summarizeMjswrites({ days: [], rangeViews: 0, rangeVisitors: 0, rangeClicks: 0 });
    expect(s.views7d).toBe(0);
    expect(s.window).toEqual({ from: null, to: null });
  });
});

describe('rankMjswritesPages / pageTitle', () => {
  it('ranks by views and builds absolute links', () => {
    const r = rankMjswritesPages([{ page: '/a', views: 1 }, { page: '/poems/river', views: 9 }, { page: 'b', views: 5 }], 2);
    expect(r.map((p) => p.page)).toEqual(['/poems/river', 'b']);
    expect(r[0].url).toBe('https://mjswrites.com/poems/river');
    expect(r[1].url).toBe('https://mjswrites.com/b');
  });

  it('turns slugs into titles', () => {
    expect(pageTitle('/')).toBe('Home');
    expect(pageTitle('/poems/what-the-river-keeps/')).toBe('What the river keeps');
    expect(pageTitle('/blog/on_leaving?utm=x')).toBe('On leaving');
  });
});
