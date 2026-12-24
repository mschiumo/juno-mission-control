import { describe, expect, it } from 'vitest';
import { rankSubstackItems, substackActivityRows, substackEngagement, substackItemTitle, summarizeSubstack } from '@/lib/content/substack-metrics';
import { parseSubstackArchive, parseSubstackNotes, type SubstackPost } from '@/lib/content/substack';
import type { SubstackDaily } from '@/lib/db/content-substack';

const NOW = new Date('2026-12-24T22:00:00Z');

function day(i: number, patch: Partial<SubstackDaily>): SubstackDaily {
  return { date: `2026-12-${String(i).padStart(2, '0')}`, capturedAt: 'x', ...patch };
}

const item = (id: string, publishedAt: string, kind: 'post' | 'note', eng: Partial<Pick<SubstackPost, 'reactions' | 'comments' | 'restacks'>> = {}): SubstackPost => ({
  id,
  title: id,
  link: `https://x.substack.com/p/${id}`,
  publishedAt,
  kind,
  ...eng,
});

describe('summarizeSubstack', () => {
  it('reads live counts off the newest snapshot and engagement off items published in the window', () => {
    const rows: SubstackDaily[] = [];
    for (let i = 10; i <= 24; i++) rows.push(day(i, { subscribers: 100 + i, followers: 50 + i, reactions: 200 + 3 * i, comments: 20 + i, restacks: 5 + i }));
    const items = [
      item('a', '2026-12-23T12:00:00Z', 'post', { reactions: 10, comments: 2, restacks: 1 }),
      item('b', '2026-12-15T12:00:00Z', 'note', { reactions: 4 }),
      item('c', '2026-12-01T12:00:00Z', 'post', { reactions: 30, comments: 5, restacks: 2 }),
      item('d', '2026-10-01T12:00:00Z', 'post', { reactions: 99 }),
    ];
    const s = summarizeSubstack(rows, items, NOW);
    expect(s.subscribers).toBe(124);
    expect(s.subscribersDelta7d).toBe(7);
    expect(s.followers).toBe(74);
    expect(s.posts30d).toBe(2);
    expect(s.notes30d).toBe(1);
    expect(s.reactions30d).toBe(44);
    expect(s.comments30d).toBe(7);
    expect(s.restacks30d).toBe(3);
    expect(s.engagement30d).toBe(54);
    expect(s.engagement7d).toBe(13);
    expect(s.engagement7dPrev).toBe(4);
    expect(s.reactionsGained7d).toBe(21);
    expect(s.commentsGained7d).toBe(7);
    expect(s.restacksGained7d).toBe(7);
    expect(s.window).toEqual({ from: '2026-12-17', to: '2026-12-24' });
    expect(s.lastPublishedAt).toBe('2026-12-23T12:00:00Z');
  });

  it('leaves growth null with one snapshot but keeps the live numbers', () => {
    const s = summarizeSubstack([day(24, { subscribers: 2, followers: 9, reactions: 0, comments: 0, restacks: 0 })], [item('n', '2026-12-24T20:47:59Z', 'note')], NOW);
    expect(s.subscribers).toBe(2);
    expect(s.subscribersDelta7d).toBeNull();
    expect(s.reactionsGained7d).toBeNull();
    expect(s.notes30d).toBe(1);
    expect(s.engagement7d).toBe(0);
  });

  it('handles no data', () => {
    const s = summarizeSubstack([], [], NOW);
    expect(s.subscribers).toBeNull();
    expect(s.posts30d).toBe(0);
    expect(s.lastPublishedAt).toBeNull();
  });
});

describe('substackActivityRows / rank / title', () => {
  it('fills every day of the window and sums engagement per publish day', () => {
    const rows = substackActivityRows([item('a', '2026-12-24T01:00:00Z', 'post', { reactions: 3 }), item('b', '2026-12-24T05:00:00Z', 'note', { comments: 1 }), item('c', '2026-12-20T05:00:00Z', 'note')], 7, NOW);
    expect(rows).toHaveLength(7);
    expect(rows[0].date).toBe('2026-12-18');
    expect(rows[6]).toEqual({ date: '2026-12-24', published: 2, engagement: 4 });
    expect(rows[2]).toEqual({ date: '2026-12-20', published: 1, engagement: 0 });
    expect(rows[1]).toEqual({ date: '2026-12-19', published: 0, engagement: 0 });
  });
  it('ranks by engagement, newest first on ties', () => {
    const ranked = rankSubstackItems([item('old', '2026-12-01T00:00:00Z', 'post', { reactions: 2 }), item('new', '2026-12-20T00:00:00Z', 'note', { reactions: 2 }), item('top', '2026-11-01T00:00:00Z', 'post', { restacks: 5 })], 3);
    expect(ranked.map((p) => p.id)).toEqual(['top', 'new', 'old']);
    expect(substackEngagement(ranked[0])).toBe(5);
  });
  it('labels Notes', () => {
    expect(substackItemTitle({ title: 'Hi', kind: 'note' })).toBe('Note · Hi');
    expect(substackItemTitle({ title: 'Hi', kind: 'post' })).toBe('Hi');
  });
});

describe('parseSubstackArchive / Notes engagement', () => {
  it('keys archive posts by canonical URL and carries engagement', () => {
    const posts = parseSubstackArchive([
      { id: 1, title: 'This is Treason ', canonical_url: 'https://michaeljschiuma.substack.com/p/this-is-treason', post_date: '2026-12-10T02:19:40.510Z', type: 'newsletter', reaction_count: 3, comment_count: 1, restacks: 0, wordcount: 1227, cover_image: 'https://img/x.png', subtitle: 'sub' },
      { id: 2, title: 'draft without url', post_date: '2026-12-11T00:00:00Z' },
    ]);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toEqual({
      id: 'https://michaeljschiuma.substack.com/p/this-is-treason',
      title: 'This is Treason',
      link: 'https://michaeljschiuma.substack.com/p/this-is-treason',
      publishedAt: '2026-12-10T02:19:40.510Z',
      kind: 'post',
      reactions: 3,
      comments: 1,
      restacks: 0,
      wordcount: 1227,
      subtitle: 'sub',
      coverImage: 'https://img/x.png',
    });
    expect(parseSubstackArchive({ posts: [] })).toEqual([]);
    expect(parseSubstackArchive(null)).toEqual([]);
  });
  it('reads reactions, restacks and replies off a Note', () => {
    const notes = parseSubstackNotes({
      items: [{ type: 'comment', context: { type: 'note' }, comment: { id: 7, body: 'hi', date: '2026-12-24T20:47:59.389Z', handle: 'm', ancestor_path: '', reaction_count: 2, restacks: 1, children_count: 3 } }],
    });
    expect(notes[0]).toMatchObject({ id: 'note-7', reactions: 2, restacks: 1, comments: 3 });
  });
});
