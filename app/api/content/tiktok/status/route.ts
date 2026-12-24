import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { tiktokConfig } from '@/lib/content/tiktok';
import { deleteTikTokConnection, getTikTokConnection, type TikTokAccount } from '@/lib/db/content-tiktok';

export interface TikTokStatus {
  configured: boolean;
  connected: boolean;
  needsReconnect: boolean;
  account?: TikTokAccount;
  scopes?: string[];
  connectedAt?: string;
  /** Whole days until the refresh token dies without a sync (server-side so render stays pure). */
  sessionExpiresInDays?: number;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  lastSyncWarnings?: string[];
}

/** GET → is TikTok connected for the owner, and in what state. Never returns a token. */
export async function GET() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const conn = await getTikTokConnection(userId);
    const body: TikTokStatus = {
      configured: !!tiktokConfig(),
      connected: !!conn,
      needsReconnect: !!conn?.needsReconnect,
    };
    if (conn) {
      body.account = conn.account;
      body.scopes = conn.scopes;
      body.connectedAt = conn.connectedAt;
      body.sessionExpiresInDays = Math.max(0, Math.round((conn.refreshExpiresAt * 1000 - Date.now()) / 86400000));
      body.lastSyncAt = conn.lastSyncAt;
      body.lastSyncStatus = conn.lastSyncStatus;
      body.lastSyncError = conn.lastSyncError;
      body.lastSyncWarnings = conn.lastSyncWarnings ?? [];
    }
    return NextResponse.json({ success: true, ...body });
  } catch (err) {
    console.error('TikTok status error:', err);
    return NextResponse.json({ success: false, error: 'Failed to read TikTok status' }, { status: 500 });
  }
}

/** DELETE → disconnect and drop cached data. The owner can also revoke the
 *  app on TikTok → Settings and privacy → Security → Manage app permissions. */
export async function DELETE() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    await deleteTikTokConnection(userId);
    return NextResponse.json({ success: true, connected: false });
  } catch (err) {
    console.error('TikTok disconnect error:', err);
    return NextResponse.json({ success: false, error: 'Failed to disconnect TikTok' }, { status: 500 });
  }
}
