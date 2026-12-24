/**
 * Substack sync — fetch the publication's public feed and merge its posts
 * into the cache. Run by "Sync now", the connect step, and the nightly
 * posting check.
 */

import { SubstackFeedError, fetchSubstackFeed } from '@/lib/content/substack';
import { getSubstackConnection, mergeSubstackPosts, updateSubstackConnection } from '@/lib/db/content-substack';

export interface SubstackSyncResult {
  status: 'ok' | 'error' | 'not_connected';
  postsUpdated: number;
  error?: string;
}

export async function syncSubstack(userId: string): Promise<SubstackSyncResult> {
  const conn = await getSubstackConnection(userId);
  if (!conn) return { status: 'not_connected', postsUpdated: 0 };
  try {
    const { title, posts } = await fetchSubstackFeed(conn.publicationUrl);
    await mergeSubstackPosts(userId, posts);
    await updateSubstackConnection(userId, {
      title: title ?? conn.title,
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'ok',
      lastSyncError: undefined,
    });
    return { status: 'ok', postsUpdated: posts.length };
  } catch (err) {
    const message = err instanceof SubstackFeedError ? err.message : err instanceof Error ? err.message : String(err);
    console.error('Substack sync failed:', message);
    await updateSubstackConnection(userId, { lastSyncAt: new Date().toISOString(), lastSyncStatus: 'error', lastSyncError: message });
    return { status: 'error', postsUpdated: 0, error: message };
  }
}
