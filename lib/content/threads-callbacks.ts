/**
 * Shared logic for Meta's Threads uninstall / data-deletion callbacks: find
 * the app user(s) whose stored connection is the Threads account in the
 * signed request, then flag or delete them.
 */

import { deleteThreadsConnection, getThreadsConnection, listThreadsConnectionUserIds, updateThreadsConnection } from '@/lib/db/content-threads';

/** App userIds whose Threads connection belongs to this Threads user id. */
export async function findThreadsConnectionsByAccount(threadsUserId: string): Promise<string[]> {
  const matches: string[] = [];
  for (const userId of await listThreadsConnectionUserIds()) {
    const conn = await getThreadsConnection(userId);
    if (conn && conn.account.id === threadsUserId) matches.push(userId);
  }
  return matches;
}

/** Owner removed the app on Threads: keep cached data, stop syncing, ask to reconnect. */
export async function markThreadsUninstalled(threadsUserId: string): Promise<number> {
  const ids = await findThreadsConnectionsByAccount(threadsUserId);
  for (const userId of ids) {
    await updateThreadsConnection(userId, {
      needsReconnect: true,
      lastSyncStatus: 'error',
      lastSyncError: 'Access was removed on Threads (app uninstalled). Reconnect to resume syncing.',
      lastSyncAt: new Date().toISOString(),
    });
  }
  return ids.length;
}

/** Data-deletion request: drop the connection and every cached row for it. */
export async function deleteThreadsData(threadsUserId: string): Promise<number> {
  const ids = await findThreadsConnectionsByAccount(threadsUserId);
  for (const userId of ids) await deleteThreadsConnection(userId);
  return ids.length;
}
