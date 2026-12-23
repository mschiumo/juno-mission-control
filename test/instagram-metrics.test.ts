import { describe, expect, it } from 'vitest';
import { formatCompact, pctChange, rankInstagramMedia, summarizeInstagram } from '@/lib/content/instagram-metrics';
import type { InstagramDaily, InstagramMediaRecord } from '@/lib/db/content-instagram';

function day(date: string, extra: Partial<InstagramDaily> = {}): InstagramDaily {
  return { date, capturedAt: '2026-12-22T10:00:00Z', ...extra };
}

describe('summarizeInstagram', () => {
  it('builds the 7-day window from rows that carry insights and ignores the bare follower snapshot', () => {
    const rows: InstagramDaily[] = [];
    for (let i = 14; i >= 1; i--) {
      const d = `2026-12-${String(22 - i).padStart(2, '0')}`;
      // prior week: 100 views/day, last week: 200 views/day
      rows.push(day(d, { followers: 1000 + (14 - i), views: i > 7 ? 100 : 200, reach: i > 7 ? 50 : 80, website_clicks: 1, profile_links_taps: 2 }));
    }
    rows.push(day('2026-12-22', { followers: 1020 })); // today: snapshot only, no insights yet
    const s = summarizeInstagram(rows);
    expect(s.followers).toBe(1020);
    expect(s.views7d).toBe(1400);
    expect(s.views7dPrev).toBe(700);
    expect(s.reach7d).toBe(560);
    expect(s.clicks7d).toBe(21);
    expect(s.window).toEqual({ from: '2026-12-15', to: '2026-12-21' });
    // followers 7 rows back (2026-12-15 → 1007) vs latest 1020
    expect(s.followersDelta7d).toBe(13);
  });

  it('returns nulls and zeros with no data', () => {
    const s = summarizeInstagram([]);
    expect(s.followers).toBeNull();
    expect(s.followersDelta7d).toBeNull();
    expect(s.views7d).toBe(0);
    expect(s.window).toEqual({ from: null, to: null });
  });
});

describe('rankInstagramMedia', () => {
  const media = (id: string, views: number | undefined, reach: number | undefined, likes = 0): InstagramMediaRecord => ({
    id,
    mediaType: 'IMAGE',
    caption: null,
    mediaUrl: null,
    thumbnailUrl: null,
    permalink: '',
    timestamp: '2026-12-01T00:00:00+0000',
    likeCount: likes,
    commentsCount: 0,
    insights: views === undefined && reach === undefined ? null : { views, reach },
    insightsAt: null,
  });

  it('ranks by views, then reach, then likes+comments when insights are missing', () => {
    const ranked = rankInstagramMedia([media('a', 10, 100), media('b', undefined, 500), media('c', undefined, undefined, 900), media('d', 50, 1)], 3);
    expect(ranked.map((m) => m.id)).toEqual(['c', 'b', 'd']);
  });
});

describe('format helpers', () => {
  it('formats compact numbers and dashes for missing values', () => {
    expect(formatCompact(null)).toBe('—');
    expect(formatCompact(1246)).toBe('1,246');
    expect(formatCompact(12460)).toBe('12.5K');
  });
  it('computes percent change and refuses to divide by zero', () => {
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(5, 0)).toBeNull();
  });
});
