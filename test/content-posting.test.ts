import { describe, expect, it } from 'vitest';
import {
  etDateOf,
  evaluatePostingDay,
  isNativeThreadsPost,
  isThreadsCrossPost,
  postingStreak,
} from '@/lib/content/posting';
import type { InstagramMedia } from '@/lib/content/instagram';
import type { ThreadsMedia } from '@/lib/content/threads';
import type { SubstackPost } from '@/lib/content/substack';
import { isPostContentHabit } from '@/lib/habit-sync';
import { normalizeSubstackUrl, parseSubstackFeed, parseSubstackNotes, parseSubstackTitle, substackProfileHandle } from '@/lib/content/substack';
import { mjswritesPostDate, parseMjswritesFeed } from '@/lib/content/mjswrites-feed';

function ig(id: string, timestamp: string, caption: string | null, mediaType: InstagramMedia['mediaType'] = 'VIDEO'): InstagramMedia {
  return { id, mediaType, caption, mediaUrl: null, thumbnailUrl: null, permalink: `https://www.instagram.com/p/${id}/`, timestamp, likeCount: 0, commentsCount: 0 } as InstagramMedia;
}
function th(id: string, timestamp: string, text: string | null, mediaType: ThreadsMedia['mediaType'] = 'TEXT_POST'): ThreadsMedia {
  return { id, mediaType, text, mediaUrl: null, thumbnailUrl: null, permalink: `https://www.threads.com/@x/post/${id}`, timestamp, isQuotePost: false };
}

// Shapes taken from real @poetrybymjs data: a Reel shared to Threads lands
// 6 seconds later with the same caption; native Threads posts are text.
const reel = ig('r1', '2026-12-22T22:27:08+0000', 'shattered dreams become fodder for rebirth…\n\nFor anyone rebuilding. #poetry');
const mirrored = th('t1', '2026-12-22T22:27:14+0000', 'shattered dreams become fodder for rebirth…\n\nFor anyone rebuilding. #poetry', 'VIDEO');
const nativeText = th('t2', '2026-12-22T22:34:02+0000', 'I trust with each breath that fate’s gentle hand is near');
const nativeTextClose = th('t3', '2026-12-22T22:29:00+0000', '2027 is my year. Claim it.');
const repost = th('t4', '2026-12-22T21:23:00+0000', '', 'REPOST_FACADE');

describe('Threads cross-post detection', () => {
  it('flags a media post that mirrors an Instagram post by time and caption', () => {
    expect(isThreadsCrossPost(mirrored, [reel])).toBe(true);
  });
  it('never flags a text post, even seconds after an Instagram post', () => {
    expect(isThreadsCrossPost(nativeTextClose, [reel])).toBe(false);
    expect(isThreadsCrossPost(nativeText, [reel])).toBe(false);
  });
  it('flags a media post within two minutes when a caption is missing', () => {
    const silent = th('t5', '2026-12-22T22:27:30+0000', null, 'IMAGE');
    expect(isThreadsCrossPost(silent, [reel])).toBe(true);
    const later = th('t6', '2026-12-22T22:35:00+0000', null, 'IMAGE');
    expect(isThreadsCrossPost(later, [reel])).toBe(false);
  });
  it('leaves a Threads-native media post alone when its caption differs', () => {
    const own = th('t7', '2026-12-22T22:28:00+0000', 'behind the scenes of today’s reel', 'IMAGE');
    expect(isThreadsCrossPost(own, [reel])).toBe(false);
  });
  it('excludes reposts', () => {
    expect(isNativeThreadsPost(repost, [])).toBe(false);
    expect(isNativeThreadsPost(nativeText, [reel])).toBe(true);
  });
});

describe('etDateOf', () => {
  it('buckets by the America/New_York calendar day', () => {
    expect(etDateOf('2026-12-23T01:45:00+0000')).toBe('2026-12-22'); // 8:45 PM ET
    expect(etDateOf('2026-12-23T05:30:00+0000')).toBe('2026-12-23'); // 12:30 AM ET
    expect(etDateOf('not a date')).toBeNull();
  });
});

describe('evaluatePostingDay', () => {
  const sub: SubstackPost = { id: 's1', title: 'On rebuilding', link: 'https://poetrybymjs.substack.com/p/on-rebuilding', publishedAt: '2026-12-22T15:00:00.000Z' };
  const sources = {
    instagram: { connected: true, media: [reel, ig('r0', '2026-12-21T23:39:00+0000', 'yesterday', 'IMAGE')] },
    threads: { connected: true, media: [mirrored, nativeText, nativeTextClose, repost] },
    substack: { connected: true, posts: [sub] },
  };

  it('counts each platform in its own context and completes when every required one posted', () => {
    const day = evaluatePostingDay('2026-12-22', sources);
    const byId = Object.fromEntries(day.platforms.map((p) => [p.id, p]));
    expect(byId.instagram.count).toBe(1);
    expect(byId.threads.count).toBe(2); // two native text posts
    expect(byId.threads.excluded).toBe(2); // the mirror + the repost
    expect(byId.substack.count).toBe(1);
    expect(byId.substack.posts[0].title).toBe('On rebuilding');
    expect(day.requiredCount).toBe(3);
    expect(day.postedCount).toBe(3);
    expect(day.complete).toBe(true);
  });
  it('is incomplete when a required, connected platform has nothing', () => {
    const day = evaluatePostingDay('2026-12-22', { ...sources, substack: { connected: true, posts: [] } });
    expect(day.complete).toBe(false);
    expect(day.postedCount).toBe(2);
  });
  it('ignores platforms that are not required or not connected', () => {
    const notRequired = evaluatePostingDay('2026-12-22', { ...sources, substack: { connected: true, posts: [] } }, { required: ['instagram', 'threads'] });
    expect(notRequired.complete).toBe(true);
    expect(notRequired.requiredCount).toBe(2);
    const notConnected = evaluatePostingDay('2026-12-22', { ...sources, substack: { connected: false, posts: [] } });
    expect(notConnected.complete).toBe(true);
    expect(notConnected.platforms.find((p) => p.id === 'substack')?.connected).toBe(false);
  });
  it('is never complete with nothing required', () => {
    expect(evaluatePostingDay('2026-12-22', sources, { required: [] }).complete).toBe(false);
  });
  it('counts a public TikTok video on its ET day and requires it once connected', () => {
    const vid = { id: 'v1', title: '', description: 'Morning pages\n#writing', coverImageUrl: null, shareUrl: 'https://www.tiktok.com/@x/video/v1', embedLink: null, createdAt: '2026-12-23T01:00:00.000Z', duration: 9, viewCount: 1, likeCount: 0, commentCount: 0, shareCount: 0 };
    const withTikTok = evaluatePostingDay('2026-12-22', { ...sources, tiktok: { connected: true, videos: [vid] } });
    const tt = withTikTok.platforms.find((p) => p.id === 'tiktok')!;
    expect(tt.count).toBe(1); // 8 PM ET on the 22nd
    expect(tt.posts[0].title).toBe('Morning pages');
    expect(withTikTok.requiredCount).toBe(4);
    expect(withTikTok.complete).toBe(true);
    const silent = evaluatePostingDay('2026-12-22', { ...sources, tiktok: { connected: true, videos: [] } });
    expect(silent.complete).toBe(false);
    expect(silent.postedCount).toBe(3);
  });
  it('titles Instagram posts from the first caption line', () => {
    const day = evaluatePostingDay('2026-12-22', sources);
    expect(day.platforms[0].posts[0].title).toBe('shattered dreams become fodder for rebirth…');
  });
});

describe('postingStreak', () => {
  const d = (date: string, complete: boolean) => ({ date, complete });
  it('counts back from today when today is complete', () => {
    expect(postingStreak([d('2026-12-20', true), d('2026-12-21', true), d('2026-12-22', true)], '2026-12-22')).toBe(3);
  });
  it('counts back from yesterday while today is still open', () => {
    expect(postingStreak([d('2026-12-20', true), d('2026-12-21', true), d('2026-12-22', false)], '2026-12-22')).toBe(2);
  });
  it('breaks on a missed day', () => {
    expect(postingStreak([d('2026-12-19', true), d('2026-12-20', false), d('2026-12-21', true)], '2026-12-22')).toBe(1);
    expect(postingStreak([], '2026-12-22')).toBe(0);
  });
});

describe('Post Content habit matcher', () => {
  it('matches by id or exact name only, never other posting habits', () => {
    expect(isPostContentHabit({ id: 'post-content', name: 'x' })).toBe(true);
    expect(isPostContentHabit({ id: 'habit_1', name: '📣 Post Content' })).toBe(true);
    expect(isPostContentHabit({ id: 'habit_2', name: '@poetrybymjs post' })).toBe(false);
    expect(isPostContentHabit({ id: 'habit_3', name: 'ConfluenceTrading Post' })).toBe(false);
    expect(isPostContentHabit({ id: 'habit_4', name: 'Post' })).toBe(false);
  });
});

describe('Substack feed', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title><![CDATA[Poetry by MJS]]></title><link>https://poetrybymjs.substack.com</link>
<item><title><![CDATA[On rebuilding]]></title><link>https://poetrybymjs.substack.com/p/on-rebuilding</link><guid isPermaLink="false">https://poetrybymjs.substack.com/p/on-rebuilding</guid><pubDate>Mon, 22 Dec 2026 15:00:00 GMT</pubDate><description><![CDATA[<p>hi</p>]]></description></item>
<item><title>Older &amp; wiser</title><link>https://poetrybymjs.substack.com/p/older</link><pubDate>Sun, 14 Dec 2026 12:00:00 GMT</pubDate></item>
</channel></rss>`;
  it('parses the channel title and items newest first', () => {
    expect(parseSubstackTitle(xml)).toBe('Poetry by MJS');
    const posts = parseSubstackFeed(xml);
    expect(posts.map((p) => p.title)).toEqual(['On rebuilding', 'Older & wiser']);
    expect(posts[0].publishedAt).toBe('2026-12-22T15:00:00.000Z');
    expect(posts[1].id).toBe('https://poetrybymjs.substack.com/p/older'); // link when there is no guid
  });
  it('normalises handles, hosts, profiles and custom domains', () => {
    expect(normalizeSubstackUrl('poetrybymjs')).toBe('https://poetrybymjs.substack.com');
    expect(normalizeSubstackUrl('https://poetrybymjs.substack.com/p/hello?x=1')).toBe('https://poetrybymjs.substack.com');
    expect(normalizeSubstackUrl('newsletter.example.com/')).toBe('https://newsletter.example.com');
    expect(normalizeSubstackUrl('https://substack.com/@michaeljschiuma')).toBe('https://michaeljschiuma.substack.com');
    expect(normalizeSubstackUrl('@michaeljschiuma')).toBe('https://michaeljschiuma.substack.com');
    expect(normalizeSubstackUrl('https://substack.com')).toBeNull(); // the network, not a publication
    expect(normalizeSubstackUrl('')).toBeNull();
    expect(normalizeSubstackUrl('not a url at all')).toBeNull();
  });
  it('keeps top-level Notes from the profile feed and drops replies and posts', () => {
    const feed = {
      items: [
        { type: 'comment', context: { type: 'note', timestamp: '2026-12-24T20:47:59.389Z' }, comment: { id: 421459123, body: 'Channeling gratitude today. Big things coming in 2027. ', date: '2026-12-24T20:47:59.389Z', handle: 'michaeljschiuma', ancestor_path: '' } },
        { type: 'comment', context: { type: 'note' }, comment: { id: 5, body: 'a reply', date: '2026-12-24T21:00:00.000Z', handle: 'michaeljschiuma', ancestor_path: '421459123' } },
        { type: 'post', context: { type: 'post' }, post: { id: 1 } },
        { type: 'comment', context: { type: 'comment' }, comment: { id: 6, body: 'comment on a post', date: '2026-12-24T21:30:00.000Z', handle: 'michaeljschiuma', ancestor_path: '' } },
      ],
    };
    const notes = parseSubstackNotes(feed);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toEqual({
      id: 'note-421459123',
      title: 'Channeling gratitude today. Big things coming in 2027.',
      link: 'https://substack.com/@michaeljschiuma/note/c-421459123',
      publishedAt: '2026-12-24T20:47:59.389Z',
      kind: 'note',
    });
  });
  it('counts a Note toward the Substack day and labels it', () => {
    const note: SubstackPost = { id: 'note-1', title: 'Channeling gratitude today.', link: 'https://substack.com/@x/note/c-1', publishedAt: '2026-12-24T20:47:59.389Z', kind: 'note' };
    const day = evaluatePostingDay('2026-12-24', { substack: { connected: true, posts: [note] } }, { required: ['substack'] });
    const sub = day.platforms.find((p) => p.id === 'substack')!;
    expect(sub.count).toBe(1);
    expect(sub.posts[0].title).toBe('Note · Channeling gratitude today.');
    expect(day.complete).toBe(true);
  });
  it('pulls the handle out of a profile address', () => {
    expect(substackProfileHandle('https://substack.com/@michaeljschiuma')).toBe('michaeljschiuma');
    expect(substackProfileHandle('www.substack.com/@MichaelJSchiuma?utm=x')).toBe('michaeljschiuma');
    expect(substackProfileHandle('michaeljschiuma.substack.com')).toBeNull();
  });
});

describe('MJSWrites posts in the tracker', () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>MJS Writes — The Journal</title>
<item><title>steel and logic</title><link>https://mjswrites.com/blog/steel-and-logic/</link><guid isPermaLink="true">https://mjswrites.com/blog/steel-and-logic/</guid><pubDate>Thu, 24 Dec 2026 14:00:00 GMT</pubDate></item>
<item><title>Time of the Year</title><link>https://mjswrites.com/blog/time-of-the-year/</link><guid isPermaLink="true">https://mjswrites.com/blog/time-of-the-year/</guid><pubDate>Thu, 24 Dec 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`;
  const posts = parseMjswritesFeed(xml);

  it('parses the blog feed and keeps a date-only post on its own calendar day', () => {
    expect(posts.map((p) => p.title)).toEqual(['steel and logic', 'Time of the Year']);
    expect(posts[0].dateOnly).toBe(false);
    expect(posts[1].dateOnly).toBe(true);
    expect(mjswritesPostDate(posts[0])).toBe('2026-12-24');
    // Midnight UTC is 7 PM ET the evening before; a date-only post must not slide to Dec 23.
    expect(mjswritesPostDate(posts[1])).toBe('2026-12-24');
  });

  it('shows blog posts but never requires them or counts them toward a complete day', () => {
    const day = evaluatePostingDay('2026-12-24', { mjswrites: { connected: true, posts } }, { required: ['instagram', 'threads', 'tiktok', 'substack', 'mjswrites' as never] });
    const row = day.platforms.find((p) => p.id === 'mjswrites')!;
    expect(row.informational).toBe(true);
    expect(row.required).toBe(false);
    expect(row.count).toBe(2);
    expect(row.posts[0].permalink).toBe('https://mjswrites.com/blog/steel-and-logic/');
    expect(day.requiredCount).toBe(0);
    expect(day.complete).toBe(false);
  });

  it('leaves a complete day complete when the blog has nothing', () => {
    const day = evaluatePostingDay(
      '2026-12-22',
      { instagram: { connected: true, media: [reel] }, mjswrites: { connected: true, posts } },
      { required: ['instagram'] },
    );
    expect(day.requiredCount).toBe(1);
    expect(day.complete).toBe(true);
    expect(day.platforms.find((p) => p.id === 'mjswrites')!.count).toBe(0);
  });
});
