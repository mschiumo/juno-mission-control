/**
 * Substack sync — read everything Substack exposes publicly and merge it:
 * the RSS feed (newsletter posts), the archive (the same posts with public
 * engagement), the author's Notes (with engagement) and the profile's
 * subscriber / follower counts. Then snapshot today's totals so growth can be
 * shown later. Run by "Read feed", the link step, the nightly posting check,
 * and the metrics route whenever its last read is older than ten minutes.
 *
 * Only the feed is fatal: a hiccup on the archive, Notes or profile is kept
 * as a warning, and the posts still count.
 */

import {
  SubstackFeedError,
  fetchSubstackArchive,
  fetchSubstackFeed,
  fetchSubstackNotes,
  fetchSubstackProfileStats,
  type SubstackPost,
} from '@/lib/content/substack';
import { getSubstackConnection, mergeSubstackPosts, updateSubstackConnection, upsertSubstackDaily } from '@/lib/db/content-substack';

export interface SubstackSyncResult {
  status: 'ok' | 'error' | 'not_connected';
  postsUpdated: number;
  notesUpdated: number;
  warning?: string;
  error?: string;
}

export async function syncSubstack(userId: string): Promise<SubstackSyncResult> {
  const conn = await getSubstackConnection(userId);
  if (!conn) return { status: 'not_connected', postsUpdated: 0, notesUpdated: 0 };
  try {
    const { title, posts } = await fetchSubstackFeed(conn.publicationUrl);
    const warnings: string[] = [];

    let archive: SubstackPost[] = [];
    try {
      archive = await fetchSubstackArchive(conn.publicationUrl);
    } catch (err) {
      warnings.push(`Post engagement could not be read: ${err instanceof Error ? err.message : String(err)}`);
    }

    let notes: SubstackPost[] = [];
    if (typeof conn.profileId === 'number') {
      try {
        notes = await fetchSubstackNotes(conn.profileId, conn.handle ?? null);
      } catch (err) {
        warnings.push(`Notes could not be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const stats = conn.handle ? await fetchSubstackProfileStats(conn.handle) : null;
    if (conn.handle && !stats) warnings.push('Subscriber and follower counts could not be read from the public profile.');

    const merged = await mergeSubstackPosts(userId, [...posts, ...archive, ...notes]);

    // Today's snapshot (UTC day, like the other platforms).
    const totals = merged.reduce(
      (acc, p) => ({
        posts: acc.posts + (p.kind === 'note' ? 0 : 1),
        notes: acc.notes + (p.kind === 'note' ? 1 : 0),
        reactions: acc.reactions + (p.reactions ?? 0),
        comments: acc.comments + (p.comments ?? 0),
        restacks: acc.restacks + (p.restacks ?? 0),
      }),
      { posts: 0, notes: 0, reactions: 0, comments: 0, restacks: 0 },
    );
    const now = new Date().toISOString();
    await upsertSubstackDaily(userId, now.slice(0, 10), {
      ...(stats && stats.subscribers !== null ? { subscribers: stats.subscribers } : {}),
      ...(stats && stats.followers !== null ? { followers: stats.followers } : {}),
      ...totals,
    });

    const warning = warnings.length ? warnings.join(' · ') : undefined;
    await updateSubstackConnection(userId, {
      title: title ?? conn.title,
      ...(stats ? { stats: { subscribers: stats.subscribers, followers: stats.followers, at: now } } : {}),
      lastSyncAt: now,
      lastSyncStatus: 'ok',
      lastSyncError: warning,
    });
    return { status: 'ok', postsUpdated: posts.length, notesUpdated: notes.length, warning };
  } catch (err) {
    const message = err instanceof SubstackFeedError ? err.message : err instanceof Error ? err.message : String(err);
    console.error('Substack sync failed:', message);
    await updateSubstackConnection(userId, { lastSyncAt: new Date().toISOString(), lastSyncStatus: 'error', lastSyncError: message });
    return { status: 'error', postsUpdated: 0, notesUpdated: 0, error: message };
  }
}

/** Re-read when the stored data is older than `maxAgeMs` (the Overview's
 *  "live" behaviour); returns whether a read ran. */
export async function syncSubstackIfStale(userId: string, maxAgeMs = 10 * 60 * 1000): Promise<boolean> {
  const conn = await getSubstackConnection(userId);
  if (!conn) return false;
  const age = conn.lastSyncAt ? Date.now() - Date.parse(conn.lastSyncAt) : Infinity;
  if (age < maxAgeMs) return false;
  await syncSubstack(userId);
  return true;
}
