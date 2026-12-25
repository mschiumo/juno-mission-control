import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { isHabitPostingPlatform } from '@/lib/content/posting';
import { checkPosting } from '@/lib/content/posting-sync';
import { getPostingSettings, savePostingSettings } from '@/lib/db/content-posting';

export const maxDuration = 60;

/** GET → today's posting standing from the cached post lists (no platform calls). */
export async function GET() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const result = await checkPosting(userId);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('Posting status error:', err);
    return NextResponse.json({ success: false, error: 'Failed to read posting status' }, { status: 500 });
  }
}

/** POST → re-read every platform, then judge today ("Check now"). */
export async function POST() {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const result = await checkPosting(userId, { refresh: true });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('Posting check error:', err);
    return NextResponse.json({ success: false, error: 'Posting check failed' }, { status: 500 });
  }
}

/** PATCH { required: PostingPlatformId[] } → which platforms the day needs. */
export async function PATCH(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;
  try {
    const body = (await request.json().catch(() => ({}))) as { required?: unknown };
    if (!Array.isArray(body.required) || !body.required.every(isHabitPostingPlatform)) {
      return NextResponse.json({ success: false, error: 'required must be a list of platform ids' }, { status: 400 });
    }
    const current = await getPostingSettings(userId);
    await savePostingSettings(userId, { ...current, required: [...new Set(body.required)] });
    const result = await checkPosting(userId);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('Posting settings error:', err);
    return NextResponse.json({ success: false, error: 'Failed to save posting settings' }, { status: 500 });
  }
}
