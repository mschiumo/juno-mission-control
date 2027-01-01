import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getRedisClient } from '@/lib/redis';
import { visionImageKey } from '@/lib/goals/vision-board';

/** Serves an uploaded Vision Board photo from Redis. Owner-only; cached privately per browser. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  const { id } = await params;
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return new NextResponse('Not found', { status: 404 });
  try {
    const redis = await getRedisClient();
    const raw = await redis.get(visionImageKey(auth.userId, id));
    if (!raw) return new NextResponse('Not found', { status: 404 });
    const { mime, b64 } = JSON.parse(raw) as { mime: string; b64: string };
    const bytes = Buffer.from(b64, 'base64');
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(bytes.length),
        // Uploads are immutable (a new upload gets a new id), so let the browser keep them.
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  } catch (e) {
    console.error('vision-board image GET failed:', e);
    return new NextResponse('Error', { status: 500 });
  }
}
