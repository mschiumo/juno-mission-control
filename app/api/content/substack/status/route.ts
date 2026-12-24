import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { SubstackFeedError, fetchSubstackFeed, resolveSubstackPublication } from '@/lib/content/substack';
import { deleteSubstackConnection, getSubstackConnection, mergeSubstackPosts, saveSubstackConnection } from '@/lib/db/content-substack';
import { syncSubstack } from '@/lib/content/substack-sync';

export interface SubstackStatus {
  connected: boolean;
  publicationUrl?: string;
  title?: string | null;
  /** Notes are tracked when the author's profile id was resolved at link time. */
  notesTracked?: boolean;
  connectedAt?: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncError?: string;
  postCount?: number;
}

/** GET → is a Substack publication linked, and in what state. */
export async function GET() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const conn = await getSubstackConnection(userId);
    const body: SubstackStatus = { connected: !!conn };
    if (conn) {
      body.publicationUrl = conn.publicationUrl;
      body.title = conn.title;
      body.notesTracked = typeof conn.profileId === 'number';
      body.connectedAt = conn.connectedAt;
      body.lastSyncAt = conn.lastSyncAt;
      body.lastSyncStatus = conn.lastSyncStatus;
      body.lastSyncError = conn.lastSyncError;
    }
    return NextResponse.json({ success: true, ...body });
  } catch (err) {
    console.error('Substack status error:', err);
    return NextResponse.json({ success: false, error: 'Failed to read Substack status' }, { status: 500 });
  }
}

/** POST { url } → link a publication. The feed is fetched once up front so a
 *  typo is caught here rather than on the first nightly check. */
export async function POST(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const body = (await request.json().catch(() => ({}))) as { url?: unknown };
    const ref = typeof body.url === 'string' ? await resolveSubstackPublication(body.url) : null;
    if (!ref) {
      return NextResponse.json({ success: false, error: 'Enter your publication or profile, e.g. yourname.substack.com or substack.com/@yourname' }, { status: 400 });
    }
    const { publicationUrl, profileId, handle } = ref;
    const { title, posts } = await fetchSubstackFeed(publicationUrl);
    const now = new Date().toISOString();
    await saveSubstackConnection({ userId, publicationUrl, title, profileId, handle, connectedAt: now });
    await mergeSubstackPosts(userId, posts);
    // Notes come from the profile feed; a hiccup there must not fail the link.
    const sync = await syncSubstack(userId);
    return NextResponse.json({
      success: true,
      connected: true,
      publicationUrl,
      title,
      notesTracked: typeof profileId === 'number',
      postCount: posts.length + (sync.status === 'ok' ? sync.notesUpdated : 0),
    });
  } catch (err) {
    if (err instanceof SubstackFeedError) {
      return NextResponse.json({ success: false, error: `Could not read that publication's feed: ${err.message}` }, { status: 400 });
    }
    console.error('Substack connect error:', err);
    return NextResponse.json({ success: false, error: 'Failed to link the publication' }, { status: 500 });
  }
}

/** DELETE → unlink and drop cached posts. */
export async function DELETE() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    await deleteSubstackConnection(userId);
    return NextResponse.json({ success: true, connected: false });
  } catch (err) {
    console.error('Substack disconnect error:', err);
    return NextResponse.json({ success: false, error: 'Failed to unlink Substack' }, { status: 500 });
  }
}
