import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { getRedisClient } from '@/lib/redis';
import { getNowInEST, getTodayInEST } from '@/lib/date-utils';
import {
  type Book,
  type ReadingListData,
  BOOK_CAP,
  BOOK_NOTES_MAX,
  BOOK_TITLE_MAX,
  DATE_ONLY_RE,
  SEED_BOOKS,
  applyStatus,
  cleanPages,
  cleanRating,
  isBookStatus,
  isHttpsUrl,
  readingListKey,
} from '@/lib/goals/reading-list';

type RedisClient = Awaited<ReturnType<typeof getRedisClient>>;

async function readList(redis: RedisClient, userId: string): Promise<ReadingListData> {
  const raw = await redis.get(readingListKey(userId));
  if (raw) {
    const parsed = JSON.parse(raw) as Partial<ReadingListData>;
    return {
      books: Array.isArray(parsed.books) ? parsed.books : [],
      goalTarget: cleanPages(parsed.goalTarget),
      seededAt: parsed.seededAt,
    };
  }
  // First visit: materialise the starter shelves so each book can be edited or deleted like any other.
  const now = getNowInEST();
  const today = getTodayInEST();
  const seeded: ReadingListData = {
    books: SEED_BOOKS.map((b) => applyStatus({ ...b, addedAt: now }, b.status, today)),
    seededAt: now,
  };
  await redis.set(readingListKey(userId), JSON.stringify(seeded));
  return seeded;
}

async function writeList(redis: RedisClient, userId: string, data: ReadingListData): Promise<void> {
  await redis.set(readingListKey(userId), JSON.stringify(data));
}

function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().slice(0, max);
  return t.length ? t : undefined;
}

function cleanDateOnly(v: unknown): string | undefined {
  return typeof v === 'string' && DATE_ONLY_RE.test(v) ? v : undefined;
}

function payload(data: ReadingListData) {
  return { success: true, data, today: getTodayInEST() };
}

// GET — the whole list (seeds on first read) plus today's ET date for the client's year/pace math.
export async function GET() {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const redis = await getRedisClient();
    return NextResponse.json(payload(await readList(redis, auth.userId)));
  } catch (e) {
    console.error('reading-list GET failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to load reading list' }, { status: 500 });
  }
}

// PUT — add a book: { title, author?, coverUrl?, olKey?, isbn?, pages?, status? }.
export async function PUT(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const title = cleanText(body.title, BOOK_TITLE_MAX);
    if (!title) return NextResponse.json({ success: false, error: 'Title required' }, { status: 400 });
    const status = isBookStatus(body.status) ? body.status : 'queued';

    const redis = await getRedisClient();
    const data = await readList(redis, auth.userId);
    if (data.books.length >= BOOK_CAP) {
      return NextResponse.json({ success: false, error: `Bookcase is full (${BOOK_CAP} books max)` }, { status: 400 });
    }

    const base: Book = {
      id: randomUUID(),
      title,
      author: cleanText(body.author, BOOK_TITLE_MAX),
      coverUrl: isHttpsUrl(body.coverUrl) ? body.coverUrl : undefined,
      olKey: cleanText(body.olKey, 80),
      isbn: cleanText(body.isbn, 20),
      pages: cleanPages(body.pages),
      status,
      addedAt: getNowInEST(),
    };
    const book = applyStatus(base, status, getTodayInEST());
    data.books.push(book);
    await writeList(redis, auth.userId, data);
    return NextResponse.json({ ...payload(data), book });
  } catch (e) {
    console.error('reading-list PUT failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to add book' }, { status: 400 });
  }
}

// POST — edit: { goalTarget } for the yearly target, or { id, ...patch } for one book.
// Patch fields: title, author, coverUrl, pages, currentPage, status, rating, notes, startedAt, finishedAt.
// Empty string clears coverUrl / notes / dates; rating 0 clears the rating.
export async function POST(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const redis = await getRedisClient();
    const data = await readList(redis, auth.userId);

    if (body.goalTarget !== undefined) {
      const target = cleanPages(body.goalTarget);
      if (!target || target > 1000) return NextResponse.json({ success: false, error: 'Target must be 1–1000' }, { status: 400 });
      data.goalTarget = target;
      await writeList(redis, auth.userId, data);
      return NextResponse.json(payload(data));
    }

    const idx = data.books.findIndex((b) => b.id === body.id);
    if (idx < 0) return NextResponse.json({ success: false, error: 'Book not found' }, { status: 404 });
    let book: Book = { ...data.books[idx] };
    const today = getTodayInEST();

    if (body.title !== undefined) {
      const t = cleanText(body.title, BOOK_TITLE_MAX);
      if (!t) return NextResponse.json({ success: false, error: 'Title required' }, { status: 400 });
      book.title = t;
    }
    if (body.author !== undefined) book.author = cleanText(body.author, BOOK_TITLE_MAX);
    if (body.coverUrl !== undefined) {
      if (body.coverUrl === '' || body.coverUrl === null) delete book.coverUrl;
      else if (isHttpsUrl(body.coverUrl)) book.coverUrl = body.coverUrl;
      else return NextResponse.json({ success: false, error: 'Cover must be an https link' }, { status: 400 });
    }
    if (body.pages !== undefined) {
      const p = cleanPages(body.pages);
      if (p) book.pages = p;
      else delete book.pages;
    }
    if (body.currentPage !== undefined) {
      const n = typeof body.currentPage === 'string' ? Number(body.currentPage) : body.currentPage;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
        return NextResponse.json({ success: false, error: 'Page must be a number' }, { status: 400 });
      }
      book.currentPage = Math.min(Math.round(n), book.pages ?? 20000);
      // Reaching the last page is finishing it.
      if (book.pages && book.currentPage >= book.pages && book.status === 'reading') book = applyStatus(book, 'finished', today);
    }
    if (body.status !== undefined) {
      if (!isBookStatus(body.status)) return NextResponse.json({ success: false, error: 'Bad status' }, { status: 400 });
      book = applyStatus(book, body.status, today);
    }
    if (body.rating !== undefined) {
      const r = cleanRating(body.rating);
      if (r) book.rating = r;
      else delete book.rating;
    }
    if (body.notes !== undefined) {
      const n = cleanText(body.notes, BOOK_NOTES_MAX);
      if (n) book.notes = n;
      else delete book.notes;
    }
    if (body.startedAt !== undefined) {
      const d = cleanDateOnly(body.startedAt);
      if (d) book.startedAt = d;
      else if (body.startedAt === '' || body.startedAt === null) delete book.startedAt;
      else return NextResponse.json({ success: false, error: 'Started date must be YYYY-MM-DD' }, { status: 400 });
    }
    if (body.finishedAt !== undefined) {
      const d = cleanDateOnly(body.finishedAt);
      if (d) book.finishedAt = d;
      else if (body.finishedAt === '' || body.finishedAt === null) delete book.finishedAt;
      else return NextResponse.json({ success: false, error: 'Finished date must be YYYY-MM-DD' }, { status: 400 });
    }

    data.books[idx] = book;
    await writeList(redis, auth.userId, data);
    return NextResponse.json({ ...payload(data), book });
  } catch (e) {
    console.error('reading-list POST failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to update book' }, { status: 400 });
  }
}

// DELETE ?id= — remove a book.
export async function DELETE(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const id = request.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ success: false, error: 'id required' }, { status: 400 });
    const redis = await getRedisClient();
    const data = await readList(redis, auth.userId);
    const before = data.books.length;
    data.books = data.books.filter((b) => b.id !== id);
    if (data.books.length === before) return NextResponse.json({ success: false, error: 'Book not found' }, { status: 404 });
    await writeList(redis, auth.userId, data);
    return NextResponse.json(payload(data));
  } catch (e) {
    console.error('reading-list DELETE failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to delete book' }, { status: 500 });
  }
}
