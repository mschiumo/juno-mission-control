/**
 * Substack sync — read the publication's public feed (newsletter posts) and,
 * when the author's profile id is known, their Notes; merge both into the
 * cache. Run by "Read feed", the link step, and the nightly posting check.
 * A Notes failure is a warning, not a failed sync: the posts still count.
 */

import { SubstackFeedError, fetchSubstackFeed, fetchSubstackNotes } from '@/lib/content/substack';
import { getSubstackConnection, mergeSubstackPosts, updateSubstackConnection } from '@/lib/db/content-substack';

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
    let notes: typeof posts = [];
    let warning: string | undefined;
    if (typeof conn.profileId === 'number') {
      try {
        notes = await fetchSubstackNotes(conn.profileId, conn.handle ?? null);
      } catch (err) {
        warning = `Substack Notes could not be read: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    await mergeSubstackPosts(userId, [...posts, ...notes]);
    await updateSubstackConnection(userId, {
      title: title ?? conn.title,
      lastSyncAt: new Date().toISOString(),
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
