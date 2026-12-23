import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { threadsConfig } from '@/lib/content/threads';
import { deleteThreadsConnection, getThreadsConnection } from '@/lib/db/content-threads';

export interface ThreadsStatus {
  configured: boolean;
  connected: boolean;
  needsReconnect: boolean;
  account?: { username: string; name: string; profilePictureUrl: string | null; isVerified: boolean };
  permissions?: string[];
  connectedAt?: string;
  tokenExpiresAt?: number;
  /** Whole days until the token expires (server-side so render stays pure). */
  tokenExpiresInDays?: number;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  lastSyncWarnings?: string[];
}

/** GET → is Threads connected for the owner, and in what state. Never returns the token. */
export async function GET() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const conn = await getThreadsConnection(userId);
    const body: ThreadsStatus = {
      configured: !!threadsConfig(),
      connected: !!conn,
      needsReconnect: !!conn?.needsReconnect,
    };
    if (conn) {
      body.account = conn.account;
      body.permissions = conn.permissions;
      body.connectedAt = conn.connectedAt;
      body.tokenExpiresAt = conn.tokenExpiresAt;
      body.tokenExpiresInDays = Math.max(0, Math.round((conn.tokenExpiresAt * 1000 - Date.now()) / 86400000));
      body.lastSyncAt = conn.lastSyncAt;
      body.lastSyncStatus = conn.lastSyncStatus;
      body.lastSyncError = conn.lastSyncError;
      body.lastSyncWarnings = conn.lastSyncWarnings ?? [];
    }
    return NextResponse.json({ success: true, ...body });
  } catch (err) {
    console.error('Threads status error:', err);
    return NextResponse.json({ success: false, error: 'Failed to read Threads status' }, { status: 500 });
  }
}

/** DELETE → disconnect and drop cached data. The owner can also revoke the
 *  app under threads.com → Settings → Account → Website permissions. */
export async function DELETE() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    await deleteThreadsConnection(userId);
    return NextResponse.json({ success: true, connected: false });
  } catch (err) {
    console.error('Threads disconnect error:', err);
    return NextResponse.json({ success: false, error: 'Failed to disconnect Threads' }, { status: 500 });
  }
}
