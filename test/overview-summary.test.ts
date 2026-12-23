import { describe, expect, it } from 'vitest';
import { overviewDelta, summarizeOverview } from '@/lib/content/overview-summary';
import type { InstagramSummary } from '@/lib/content/instagram-metrics';
import type { ThreadsSummary } from '@/lib/content/threads-metrics';
import type { MjswritesSummary } from '@/lib/content/mjswrites-metrics';

const win = { from: '2026-12-16', to: '2026-12-22' };
const ig: InstagramSummary = { followers: 12400, followersDelta7d: 30, views7d: 8805, views7dPrev: 8000, reach7d: 4820, reach7dPrev: 4000, profileViews7d: 100, interactions7d: 400, clicks7d: 2, clicks7dPrev: 4, window: win };
const th: ThreadsSummary = { followers: 1048, followersDelta7d: 5, views7d: 3562, views7dPrev: 3000, likes7d: 40, replies7d: 6, reposts7d: 5, quotes7d: 0, interactions7d: 51, interactions7dPrev: 60, clicks7d: 0, clicks7dPrev: 1, window: win };
const mw: MjswritesSummary = { rangeVisitors: 1590, rangeViews: 2009, rangeClicks: 150, views7d: 449, views7dPrev: 493, visitors7d: 374, visitors7dPrev: 398, clicks7d: 48, clicks7dPrev: 51, window: win };

describe('summarizeOverview', () => {
  it('adds comparable measures and keeps the per-platform split', () => {
    const m = summarizeOverview({ ig, th, mw });
    expect(m.map((x) => x.key)).toEqual(['audience', 'views', 'engagement', 'clicks']);
    const audience = m[0];
    expect(audience.value).toBe(13448);
    expect(audience.parts.map((p) => p.id)).toEqual(['instagram', 'threads']); // no blog followers
    expect(overviewDelta(audience)).toBe(35); // absolute follower change
    const views = m[1];
    expect(views.value).toBe(8805 + 3562 + 449);
    expect(views.prev).toBe(8000 + 3000 + 493);
    expect(overviewDelta(views)).toBeCloseTo(((12816 - 11493) / 11493) * 100, 5);
    expect(m[3].value).toBe(50);
  });
  it('drops a delta when any contributor lacks a prior window', () => {
    const m = summarizeOverview({ ig, th });
    const engagement = m.find((x) => x.key === 'engagement')!;
    expect(engagement.value).toBe(451);
    expect(engagement.prev).toBeNull(); // Instagram has no prior interactions
    expect(overviewDelta(engagement)).toBeNull();
  });
  it('omits metrics with no live contributor and follower-less platforms', () => {
    const m = summarizeOverview({ mw });
    expect(m.map((x) => x.key)).toEqual(['views', 'clicks']);
    expect(summarizeOverview({})).toEqual([]);
    const noFollowers = summarizeOverview({ ig: { ...ig, followers: null } });
    expect(noFollowers.find((x) => x.key === 'audience')).toBeUndefined();
  });
});
