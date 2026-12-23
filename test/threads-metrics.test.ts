import { describe, expect, it } from 'vitest';
import { rankThreadsMedia, summarizeThreads, threadTitle } from '@/lib/content/threads-metrics';
import type { ThreadsDaily, ThreadsMediaRecord } from '@/lib/db/content-threads';

function day(i: number, patch: Partial<ThreadsDaily>): ThreadsDaily {
  return { date: `2026-12-${String(i).padStart(2, '0')}`, capturedAt: 'x', ...patch };
}

describe('summarizeThreads', () => {
  it('builds 7d windows from rows that carry insights and reads followers from the latest snapshot', () => {
    const rows: ThreadsDaily[] = [];
    for (let i = 1; i <= 14; i++) rows.push(day(i, { views: i <= 7 ? 10 : 20, likes: 1, replies: 1, reposts: 0, quotes: 1, clicks: 2, followers: 100 + i }));
    rows.push(day(15, { followers: 130 })); // today: snapshot only, no insights yet
    const s = summarizeThreads(rows);
    expect(s.views7d).toBe(140);
    expect(s.views7dPrev).toBe(70);
    expect(s.interactions7d).toBe(21);
    expect(s.clicks7d).toBe(14);
    expect(s.followers).toBe(130);
    expect(s.followersDelta7d).toBe(130 - 108);
    expect(s.window).toEqual({ from: '2026-12-08', to: '2026-12-14' });
  });

  it('handles no data', () => {
    const s = summarizeThreads([]);
    expect(s.followers).toBeNull();
    expect(s.views7d).toBe(0);
    expect(s.window.from).toBeNull();
  });
});

describe('rankThreadsMedia / threadTitle', () => {
  const base = { mediaUrl: null, thumbnailUrl: null, permalink: '', timestamp: '', isQuotePost: false, insightsAt: null } as const;
  it('ranks by views, skips repost facades, falls back to interactions', () => {
    const media: ThreadsMediaRecord[] = [
      { ...base, id: 'a', mediaType: 'TEXT_POST', text: 'a', insights: { views: 10 } },
      { ...base, id: 'b', mediaType: 'REPOST_FACADE', text: null, insights: { views: 999 } },
      { ...base, id: 'c', mediaType: 'TEXT_POST', text: 'c', insights: { likes: 30, replies: 5 } },
      { ...base, id: 'd', mediaType: 'IMAGE', text: null, insights: null },
    ];
    expect(rankThreadsMedia(media, 3).map((m) => m.id)).toEqual(['c', 'a', 'd']);
  });
  it('titles from the first non-empty line, else the media type', () => {
    expect(threadTitle({ text: '\n\n  hello world \nmore', mediaType: 'TEXT_POST' })).toBe('hello world');
    expect(threadTitle({ text: null, mediaType: 'VIDEO' })).toBe('Video');
    expect(threadTitle({ text: 'x'.repeat(100), mediaType: 'TEXT_POST' })).toHaveLength(88);
  });
});

describe('ThreadsApiError messages', () => {
  it('redacts an echoed client_secret', async () => {
    const { exchangeCodeForShortLivedToken } = await import('@/lib/content/threads');
    const orig = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error_type: 'OAuthException', code: 400, error_message: 'Invalid client_secret: 3207dede8cd8dddf24c15b1777dd38be' }), { status: 400 })) as typeof fetch;
    try {
      await expect(exchangeCodeForShortLivedToken({ appId: 'a', appSecret: 's', redirectUri: 'r', code: 'c' })).rejects.toThrow(/client_secret: \[redacted\]/);
      await expect(exchangeCodeForShortLivedToken({ appId: 'a', appSecret: 's', redirectUri: 'r', code: 'c' })).rejects.not.toThrow(/3207dede/);
    } finally {
      globalThis.fetch = orig;
    }
  });
});
