/**
 * Cross-platform headline numbers for the Content → Overview "All" scope.
 *
 * Each metric is a total over *comparable* measures only (followers with
 * followers, link clicks with link clicks) and always carries its per-platform
 * split, so the total is a convenience on top of the per-platform contexts,
 * never a replacement for them. A platform without the measure is simply left
 * out of that metric (mjswrites.com has no followers, so Audience is
 * Instagram + Threads). Pure: no I/O.
 */

import type { ContentPlatformId } from './platforms';
import type { InstagramSummary } from './instagram-metrics';
import type { ThreadsSummary } from './threads-metrics';
import type { MjswritesSummary } from './mjswrites-metrics';
import type { TikTokSummary } from './tiktok-metrics';
import type { SubstackSummary } from './substack-metrics';

export interface OverviewPart {
  id: ContentPlatformId;
  value: number;
  /** Same measure over the prior window, when the platform tracks it. */
  prev: number | null;
  /** What the number is on that platform ("followers", "page views"). */
  measure: string;
}

export interface OverviewMetric {
  key: 'audience' | 'views' | 'engagement' | 'clicks';
  label: string;
  value: number;
  /** Prior-window total, only when every contributing part has one. */
  prev: number | null;
  /** Follower-style absolute change instead of a percentage. */
  absolute: boolean;
  parts: OverviewPart[];
  /** One line naming what was added together. */
  note: string;
}

export interface OverviewInputs {
  ig?: InstagramSummary | null;
  th?: ThreadsSummary | null;
  mw?: MjswritesSummary | null;
  /** TikTok's 7d figures are snapshot growth and null until a week of snapshots exists;
   *  a null figure leaves TikTok out of that metric rather than adding a zero. */
  tt?: TikTokSummary | null;
  /** Substack: subscribers count as audience; engagement is on items published in the window. No views. */
  ss?: SubstackSummary | null;
}

function metric(
  key: OverviewMetric['key'],
  label: string,
  parts: (OverviewPart | null)[],
  note: string,
  absolute = false,
): OverviewMetric | null {
  const live = parts.filter((p): p is OverviewPart => p !== null);
  if (live.length === 0) return null;
  const value = live.reduce((acc, p) => acc + p.value, 0);
  const prev = live.every((p) => p.prev !== null) ? live.reduce((acc, p) => acc + (p.prev ?? 0), 0) : null;
  return { key, label, value, prev, absolute, parts: live, note };
}

/** Metrics with at least one live contributor, in display order. */
export function summarizeOverview({ ig, th, mw, tt, ss }: OverviewInputs): OverviewMetric[] {
  const out: (OverviewMetric | null)[] = [
    metric(
      'audience',
      'Audience',
      [
        ig && ig.followers !== null ? { id: 'instagram', value: ig.followers, prev: ig.followersDelta7d, measure: 'followers' } : null,
        th && th.followers !== null ? { id: 'threads', value: th.followers, prev: th.followersDelta7d, measure: 'followers' } : null,
        tt && tt.followers !== null ? { id: 'tiktok', value: tt.followers, prev: tt.followersDelta7d, measure: 'followers' } : null,
        ss && ss.subscribers !== null ? { id: 'substack', value: ss.subscribers, prev: ss.subscribersDelta7d, measure: 'subscribers' } : null,
      ],
      'followers (Instagram, Threads, TikTok) + Substack subscribers',
      true,
    ),
    metric(
      'views',
      'Views · 7d',
      [
        ig ? { id: 'instagram', value: ig.views7d, prev: ig.views7dPrev, measure: 'content views' } : null,
        th ? { id: 'threads', value: th.views7d, prev: th.views7dPrev, measure: 'profile views' } : null,
        tt && tt.views7d !== null ? { id: 'tiktok', value: tt.views7d, prev: tt.views7dPrev, measure: 'video views gained' } : null,
        mw ? { id: 'mjswrites', value: mw.views7d, prev: mw.views7dPrev, measure: 'page views' } : null,
      ],
      'content, profile, video and page views',
    ),
    metric(
      'engagement',
      'Engagement · 7d',
      [
        ig ? { id: 'instagram', value: ig.interactions7d, prev: null, measure: 'interactions' } : null,
        th ? { id: 'threads', value: th.interactions7d, prev: th.interactions7dPrev, measure: 'interactions' } : null,
        tt && tt.interactions7d !== null ? { id: 'tiktok', value: tt.interactions7d, prev: tt.interactions7dPrev, measure: 'likes + comments + shares gained' } : null,
        ss ? { id: 'substack', value: ss.engagement7d, prev: ss.engagement7dPrev, measure: 'likes + comments + restacks on items published' } : null,
      ],
      'likes, comments, replies, reposts, shares, restacks',
    ),
    metric(
      'clicks',
      'Link clicks · 7d',
      [
        ig ? { id: 'instagram', value: ig.clicks7d, prev: ig.clicks7dPrev, measure: 'link + profile taps' } : null,
        th ? { id: 'threads', value: th.clicks7d, prev: th.clicks7dPrev, measure: 'link clicks' } : null,
        mw ? { id: 'mjswrites', value: mw.clicks7d, prev: mw.clicks7dPrev, measure: 'tracked links' } : null,
      ],
      'every platform\u2019s outbound clicks',
    ),
  ];
  return out.filter((m): m is OverviewMetric => m !== null);
}

/** Delta for a metric: absolute follower change, or % vs the prior window. */
export function overviewDelta(m: OverviewMetric): number | null {
  if (m.absolute) {
    // For audience, `prev` holds the summed 7-day follower change.
    return m.prev;
  }
  if (m.prev === null || m.prev === 0) return null;
  return ((m.value - m.prev) / m.prev) * 100;
}
