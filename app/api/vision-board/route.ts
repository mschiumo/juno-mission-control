import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { getRedisClient } from '@/lib/redis';
import { getNowInEST } from '@/lib/date-utils';
import {
  type VisionBoardData,
  type VisionPhoto,
  SEED_PHOTOS,
  VISION_CAPTION_MAX,
  VISION_PHOTO_CAP,
  VISION_UPLOAD_MAX_CHARS,
  cleanDim,
  cleanScale,
  NOTE_W,
  NOTE_H,
  visionBoardKey,
  visionImageKey,
} from '@/lib/goals/vision-board';

type RedisClient = Awaited<ReturnType<typeof getRedisClient>>;

const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/;

async function readBoard(redis: RedisClient, userId: string): Promise<VisionBoardData> {
  const raw = await redis.get(visionBoardKey(userId));
  if (raw) {
    const parsed = JSON.parse(raw) as Partial<VisionBoardData>;
    return { photos: Array.isArray(parsed.photos) ? parsed.photos : [], seededAt: parsed.seededAt };
  }
  // First visit: materialise the starter collage so it can be edited/deleted like any other photo.
  const now = getNowInEST();
  const seeded: VisionBoardData = { photos: SEED_PHOTOS.map((p) => ({ ...p, addedAt: now })), seededAt: now };
  await redis.set(visionBoardKey(userId), JSON.stringify(seeded));
  return seeded;
}

async function writeBoard(redis: RedisClient, userId: string, board: VisionBoardData): Promise<void> {
  await redis.set(visionBoardKey(userId), JSON.stringify(board));
}

function cleanCaption(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().slice(0, VISION_CAPTION_MAX);
  return t.length ? t : undefined;
}

function isSafeExternalUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 2000) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

// GET — the whole board (seeds on first read).
export async function GET() {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const redis = await getRedisClient();
    const board = await readBoard(redis, auth.userId);
    return NextResponse.json({ success: true, data: board });
  } catch (e) {
    console.error('vision-board GET failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to load vision board' }, { status: 500 });
  }
}

// PUT — add a tile: { dataUrl } (upload), { url } (https link) or { note } (text card), plus optional caption and w/h.
export async function PUT(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const caption = cleanCaption(body.caption);
    const w = cleanDim(body.w);
    const h = cleanDim(body.h);
    const dims = w && h ? { w, h } : {};
    const redis = await getRedisClient();
    const board = await readBoard(redis, auth.userId);
    if (board.photos.length >= VISION_PHOTO_CAP) {
      return NextResponse.json({ success: false, error: `Board is full (${VISION_PHOTO_CAP} photos max)` }, { status: 400 });
    }

    const id = randomUUID();
    let photo: VisionPhoto;
    if (typeof body.dataUrl === 'string') {
      if (body.dataUrl.length > VISION_UPLOAD_MAX_CHARS) {
        return NextResponse.json({ success: false, error: 'Image too large (max ~2 MB)' }, { status: 413 });
      }
      const m = DATA_URL_RE.exec(body.dataUrl);
      if (!m) return NextResponse.json({ success: false, error: 'Unsupported image format' }, { status: 400 });
      // Store mime + base64 together so the image route needs a single read.
      await redis.set(visionImageKey(auth.userId, id), JSON.stringify({ mime: m[1], b64: m[2] }));
      photo = { id, src: `/api/vision-board/image/${id}`, caption, ...dims, addedAt: getNowInEST(), stored: true };
    } else if (isSafeExternalUrl(body.url)) {
      photo = { id, src: body.url, caption, ...dims, addedAt: getNowInEST() };
    } else if (typeof body.note === 'string') {
      const text = cleanCaption(body.note);
      if (!text) return NextResponse.json({ success: false, error: 'Note text required' }, { status: 400 });
      photo = { id, kind: 'note', caption: text, w: NOTE_W, h: NOTE_H, addedAt: getNowInEST() };
    } else {
      return NextResponse.json({ success: false, error: 'Provide an image upload, an https link or a note' }, { status: 400 });
    }

    board.photos.push(photo);
    await writeBoard(redis, auth.userId, board);
    return NextResponse.json({ success: true, data: board, photo });
  } catch (e) {
    console.error('vision-board PUT failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to add photo' }, { status: 500 });
  }
}

// POST — edit one photo: { id, caption?, w?, h?, scale? }. Caption "" clears it; w/h record natural size; scale is s|m|l.
export async function POST(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    if (typeof body.id !== 'string') return NextResponse.json({ success: false, error: 'id required' }, { status: 400 });
    const redis = await getRedisClient();
    const board = await readBoard(redis, auth.userId);
    const photo = board.photos.find((p) => p.id === body.id);
    if (!photo) return NextResponse.json({ success: false, error: 'Photo not found' }, { status: 404 });
    if ('caption' in body) {
      const c = cleanCaption(body.caption);
      if (c) photo.caption = c;
      else if (photo.kind === 'note') return NextResponse.json({ success: false, error: 'A note needs text' }, { status: 400 });
      else delete photo.caption;
    }
    const w = cleanDim(body.w);
    const h = cleanDim(body.h);
    if (w && h) {
      photo.w = w;
      photo.h = h;
    }
    if ('scale' in body) {
      const sc = cleanScale(body.scale);
      if (!sc) return NextResponse.json({ success: false, error: 'scale must be s, m or l' }, { status: 400 });
      if (sc === 'm') delete photo.scale;
      else photo.scale = sc;
    }
    await writeBoard(redis, auth.userId, board);
    return NextResponse.json({ success: true, data: board });
  } catch (e) {
    console.error('vision-board POST failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to update photo' }, { status: 500 });
  }
}

// PATCH — reorder: { orderedIds: string[] }. Ids not listed keep their relative order at the end.
export async function PATCH(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const orderedIds: unknown = body.orderedIds;
    if (!Array.isArray(orderedIds) || !orderedIds.every((x) => typeof x === 'string')) {
      return NextResponse.json({ success: false, error: 'orderedIds required' }, { status: 400 });
    }
    const redis = await getRedisClient();
    const board = await readBoard(redis, auth.userId);
    const rank = new Map<string, number>((orderedIds as string[]).map((id, i) => [id, i]));
    board.photos = board.photos
      .map((p, i) => ({ p, r: rank.has(p.id) ? rank.get(p.id)! : orderedIds.length + i }))
      .sort((a, b) => a.r - b.r)
      .map((x) => x.p);
    await writeBoard(redis, auth.userId, board);
    return NextResponse.json({ success: true, data: board });
  } catch (e) {
    console.error('vision-board PATCH failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to reorder' }, { status: 500 });
  }
}

// DELETE ?id= — remove a photo (and its stored bytes, if uploaded).
export async function DELETE(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const id = request.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ success: false, error: 'id required' }, { status: 400 });
    const redis = await getRedisClient();
    const board = await readBoard(redis, auth.userId);
    const photo = board.photos.find((p) => p.id === id);
    if (!photo) return NextResponse.json({ success: false, error: 'Photo not found' }, { status: 404 });
    board.photos = board.photos.filter((p) => p.id !== id);
    await writeBoard(redis, auth.userId, board);
    if (photo.stored) await redis.del(visionImageKey(auth.userId, id));
    return NextResponse.json({ success: true, data: board });
  } catch (e) {
    console.error('vision-board DELETE failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to delete photo' }, { status: 500 });
  }
}
