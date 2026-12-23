import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { instagramConfig } from '@/lib/content/instagram';
import { deleteInstagramConnection, getInstagramConnection } from '@/lib/db/content-instagram';

export interface InstagramStatus {
  configured: boolean;
  connected: boolean;
  needsReconnect: boolean;
  account?: { username: string; name: string; accountType: string; profilePictureUrl: string | null };
  permissions?: string[];
  connectedAt?: string;
  /** Unix seconds; null when the token never expires. */
  tokenExpiresAt?: number | null;
  /** Whole days until the token expires (computed server-side so the client
   *  render stays pure); absent for non-expiring tokens. */
  tokenExpiresInDays?: number;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  lastSyncWarnings?: string[];
}

/** GET → is Instagram connected for the owner, and in what state. Never
 *  returns the token. */
export async function GET() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const conn = await getInstagramConnection(userId);
    const body: InstagramStatus = {
      configured: !!instagramConfig(),
      connected: !!conn,
      needsReconnect: !!conn?.needsReconnect,
    };
    if (conn) {
      body.account = conn.account;
      body.permissions = conn.permissions;
      body.connectedAt = conn.connectedAt;
      body.tokenExpiresAt = conn.tokenExpiresAt;
      if (conn.tokenExpiresAt !== null) {
        body.tokenExpiresInDays = Math.max(0, Math.round((conn.tokenExpiresAt * 1000 - Date.now()) / 86400000));
      }
      body.lastSyncAt = conn.lastSyncAt;
      body.lastSyncStatus = conn.lastSyncStatus;
      body.lastSyncError = conn.lastSyncError;
      body.lastSyncWarnings = conn.lastSyncWarnings ?? [];
    }
    return NextResponse.json({ success: true, ...body });
  } catch (err) {
    console.error('Instagram status error:', err);
    return NextResponse.json({ success: false, error: 'Failed to read Instagram status' }, { status: 500 });
  }
}

/** DELETE → disconnect. Instagram has no server-side revoke for this flow;
 *  the owner can also remove the app under Instagram → Settings → Apps. */
export async function DELETE() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    await deleteInstagramConnection(userId);
    return NextResponse.json({ success: true, connected: false });
  } catch (err) {
    console.error('Instagram disconnect error:', err);
    return NextResponse.json({ success: false, error: 'Failed to disconnect Instagram' }, { status: 500 });
  }
}
