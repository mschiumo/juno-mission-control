import { describe, expect, it } from 'vitest';
import { rankTikTokVideos, summarizeTikTok, tiktokGrowthRows, tiktokTitle } from '@/lib/content/tiktok-metrics';
import { TikTokApiError } from '@/lib/content/tiktok';
import type { TikTokDaily, TikTokVideoRecord } from '@/lib/db/content-tiktok';

function day(i: number, patch: Partial<TikTokDaily>): TikTokDaily {
  return { date: `2026-12-${String(i).padStart(2, '0')}`, capturedAt: 'x', ...patch };
}

const video = (id: string, createdAt: string, views: number, likes = 0): TikTokVideoRecord => ({
  id,
  title: '',
  description: '',
  coverImageUrl: null,
  shareUrl: `https://www.tiktok.com/@x/video/${id}`,
  embedLink: null,
  createdAt,
  duration: 10,
  viewCount: views,
  likeCount: likes,
  commentCount: 0,
  shareCount: 0,
  countsAt: 'x',
});

describe('summarizeTikTok', () => {
  it('reads totals from the latest snapshot and derives 7d growth between snapshots', () => {
    const rows: TikTokDaily[] = [];
    for (let i = 1; i <= 15; i++) {
      rows.push(day(i, { followers: 100 + i, likesTotal: 1000 + 10 * i, videoCount: 20, videoViews: 5000 + 100 * i, videoLikes: 300 + 5 * i, videoComments: 10 + i, videoShares: 2 * i }));
    }
    const s = summarizeTikTok(rows, [], new Date('2026-12-15T12:00:00Z'));
    expect(s.followers).toBe(115);
    expect(s.followersDelta7d).toBe(7);
    expect(s.likesTotal).toBe(1150);
    expect(s.likesDelta7d).toBe(70);
    expect(s.videoCount).toBe(20);
    expect(s.views7d).toBe(700);
    expect(s.views7dPrev).toBe(700);
    // (5 + 1 + 2) per day × 7 days
    expect(s.interactions7d).toBe(56);
    expect(s.likesGained7d).toBe(35);
    expect(s.commentsGained7d).toBe(7);
    expect(s.sharesGained7d).toBe(14);
    expect(s.window).toEqual({ from: '2026-12-08', to: '2026-12-15' });
    expect(s.snapshots).toBe(15);
  });

  it('leaves growth null with a single snapshot but still reports totals and 30d video views', () => {
    const rows = [day(24, { followers: 50, likesTotal: 400, videoCount: 3, videoViews: 900, videoLikes: 30, videoComments: 2, videoShares: 1 })];
    const videos = [video('a', '2026-12-20T00:00:00.000Z', 500), video('b', '2026-11-01T00:00:00.000Z', 400)];
    const s = summarizeTikTok(rows, videos, new Date('2026-12-24T12:00:00Z'));
    expect(s.followers).toBe(50);
    expect(s.followersDelta7d).toBeNull();
    expect(s.views7d).toBeNull();
    expect(s.interactions7d).toBeNull();
    expect(s.videosPosted30d).toBe(1);
    expect(s.views30dPosted).toBe(500);
    expect(s.window).toEqual({ from: null, to: null });
  });

  it('uses the nearest earlier snapshot when a day was missed', () => {
    const rows = [day(1, { videoViews: 100 }), day(5, { videoViews: 160 }), day(9, { videoViews: 250 })];
    const s = summarizeTikTok(rows, [], new Date('2026-12-09T12:00:00Z'));
    // end = 12-09; 7 days back is 12-02; nearest at-or-before is 12-01
    expect(s.views7d).toBe(150);
    expect(s.window).toEqual({ from: '2026-12-01', to: '2026-12-09' });
    expect(s.views7dPrev).toBeNull();
  });

  it('handles no data', () => {
    const s = summarizeTikTok([]);
    expect(s.followers).toBeNull();
    expect(s.views7d).toBeNull();
    expect(s.videosPosted30d).toBe(0);
  });
});

describe('tiktokGrowthRows', () => {
  it('diffs consecutive snapshots and never goes negative', () => {
    const rows = [day(1, { videoViews: 100, videoLikes: 10 }), day(2, { videoViews: 130, videoLikes: 12 }), day(3, { videoViews: 125, videoLikes: 15 })];
    expect(tiktokGrowthRows(rows)).toEqual([
      { date: '2026-12-02', views: 30, interactions: 2 },
      { date: '2026-12-03', views: 0, interactions: 3 },
    ]);
  });
});

describe('rankTikTokVideos / tiktokTitle', () => {
  it('ranks by views then likes', () => {
    const vids = [video('a', '2026-12-01T00:00:00Z', 10, 5), video('b', '2026-12-02T00:00:00Z', 50), video('c', '2026-12-03T00:00:00Z', 10, 9)];
    expect(rankTikTokVideos(vids, 2).map((v) => v.id)).toEqual(['b', 'c']);
  });
  it('titles from title, else description, else Video', () => {
    expect(tiktokTitle({ title: 'Morning walk', description: 'x' })).toBe('Morning walk');
    expect(tiktokTitle({ title: '', description: '\n  first line\nsecond' })).toBe('first line');
    expect(tiktokTitle({ title: '', description: '' })).toBe('Video');
    expect(tiktokTitle({ title: 'x'.repeat(100), description: '' })).toHaveLength(88);
  });
});

describe('TikTokApiError', () => {
  it('reads API-style and OAuth-style error bodies', () => {
    const api = new TikTokApiError('TikTok user/info/ failed (401): bad', 401, { error: { code: 'access_token_invalid', message: 'bad', log_id: 'L1' } });
    expect(api.code).toBe('access_token_invalid');
    expect(api.needsReconnect).toBe(true);
    expect(api.message).toMatch(/\[access_token_invalid\]$/);

    const oauth = new TikTokApiError('TikTok token refresh failed (400): rotated', 400, { error: 'invalid_grant', error_description: 'rotated', log_id: 'L2' });
    expect(oauth.code).toBe('invalid_grant');
    expect(oauth.needsReconnect).toBe(true);

    const scope = new TikTokApiError('x', 403, { error: { code: 'scope_not_authorized', message: 'no' } });
    expect(scope.isPermissionError).toBe(true);
    expect(scope.needsReconnect).toBe(false);

    const rate = new TikTokApiError('x', 429, { error: { code: 'rate_limit_exceeded', message: 'slow' } });
    expect(rate.isRateLimited).toBe(true);
  });
});
