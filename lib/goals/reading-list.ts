/**
 * Reading List model — the bookcase on the Goals tab (Goals → Reading).
 *
 * Client-safe (no Redis imports). Everything lives in one JSON blob under
 * `reading_list:{userId}`. Covers are https URLs (Open Library by default, or
 * any pasted link); nothing is uploaded or stored locally.
 */

export type BookStatus = 'reading' | 'queued' | 'finished';
export const BOOK_STATUSES: BookStatus[] = ['reading', 'queued', 'finished'];

export interface Book {
  id: string;
  title: string;
  author?: string;
  /** https cover image. */
  coverUrl?: string;
  /** Open Library work key, e.g. "/works/OL123W" (informational). */
  olKey?: string;
  isbn?: string;
  pages?: number;
  /** Last page reached while `status === 'reading'`. */
  currentPage?: number;
  status: BookStatus;
  /** 1–5 stars. */
  rating?: number;
  notes?: string;
  addedAt: string; // EST ISO
  /** Date-only (YYYY-MM-DD, ET). */
  startedAt?: string;
  finishedAt?: string;
}

export interface ReadingListData {
  books: Book[];
  /** Books-per-year target for the goal ring. */
  goalTarget?: number;
  seededAt?: string;
}

/** A search hit from Open Library, normalised for the add-book dropdown. */
export interface BookCandidate {
  olKey?: string;
  title: string;
  author?: string;
  coverUrl?: string;
  pages?: number;
  year?: number;
  isbn?: string;
}

export const BOOK_CAP = 300;
export const BOOK_TITLE_MAX = 200;
export const BOOK_NOTES_MAX = 2000;
export const DEFAULT_GOAL_TARGET = 12;
export const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function readingListKey(userId: string): string {
  return `reading_list:${userId}`;
}

export function coverUrlFromCoverId(coverId: number): string {
  return `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`;
}

export function coverUrlFromIsbn(isbn: string): string {
  return `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-L.jpg?default=false`;
}

export function isBookStatus(v: unknown): v is BookStatus {
  return v === 'reading' || v === 'queued' || v === 'finished';
}

export function isHttpsUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 2000) return false;
  try {
    return new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Positive integer page count, or undefined. */
export function cleanPages(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 20000 ? Math.round(n) : undefined;
}

/** 1–5, or undefined. */
export function cleanRating(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5 ? n : undefined;
}

/** 0–100 progress for a book in flight (finished = 100, no pages = 0). */
export function progressPct(book: Pick<Book, 'status' | 'pages' | 'currentPage'>): number {
  if (book.status === 'finished') return 100;
  if (!book.pages || !book.currentPage) return 0;
  return Math.max(0, Math.min(100, Math.round((book.currentPage / book.pages) * 100)));
}

/**
 * Move a book to a shelf, stamping the dates the shelf implies. `today` is a
 * date-only ET string. Existing dates are kept so a re-shelve never rewrites
 * history; moving back off the finished shelf clears the finish date.
 */
export function applyStatus<T extends Book>(book: T, status: BookStatus, today: string): T {
  const next: T = { ...book, status };
  if (status === 'reading') {
    if (!next.startedAt) next.startedAt = today;
    delete next.finishedAt;
  } else if (status === 'finished') {
    if (!next.startedAt) next.startedAt = today;
    if (!next.finishedAt) next.finishedAt = today;
    if (next.pages) next.currentPage = next.pages;
  } else {
    delete next.finishedAt;
  }
  return next;
}

export function yearOf(dateOnly: string | undefined): number | null {
  if (!dateOnly || !DATE_ONLY_RE.test(dateOnly)) return null;
  return Number(dateOnly.slice(0, 4));
}

export function finishedInYear(books: Book[], year: number): Book[] {
  return books
    .filter((b) => b.status === 'finished' && yearOf(b.finishedAt) === year)
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? '') || b.addedAt.localeCompare(a.addedAt));
}

/** Years that have at least one finished book, newest first. */
export function finishedYears(books: Book[]): number[] {
  const years = new Set<number>();
  for (const b of books) {
    const y = b.status === 'finished' ? yearOf(b.finishedAt) : null;
    if (y) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

/** Finished count per month (index 0 = January) for one year. */
export function monthlyFinished(books: Book[], year: number): number[] {
  const out = new Array<number>(12).fill(0);
  for (const b of finishedInYear(books, year)) {
    const m = Number(b.finishedAt!.slice(5, 7));
    if (m >= 1 && m <= 12) out[m - 1] += 1;
  }
  return out;
}

/** Pages read this year: every finished book's length plus current progress in open books. */
export function pagesRead(books: Book[], year: number): number {
  let total = 0;
  for (const b of books) {
    if (b.status === 'finished') {
      if (yearOf(b.finishedAt) === year) total += b.pages ?? 0;
    } else if (b.status === 'reading') {
      total += Math.min(b.currentPage ?? 0, b.pages ?? Infinity);
    }
  }
  return total;
}

export function avgRating(books: Book[]): number | null {
  const rated = books.filter((b) => b.status === 'finished' && b.rating);
  if (!rated.length) return null;
  return Math.round((rated.reduce((s, b) => s + (b.rating ?? 0), 0) / rated.length) * 10) / 10;
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** Day-of-year (1-based) for a date-only string; no Date/timezone involved. */
export function dayOfYear(dateOnly: string): number {
  const y = Number(dateOnly.slice(0, 4));
  const m = Number(dateOnly.slice(5, 7));
  const d = Number(dateOnly.slice(8, 10));
  const days = [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let n = d;
  for (let i = 0; i < m - 1; i++) n += days[i];
  return n;
}

/** Whole days between two date-only strings (b - a), computed in UTC so DST never bites. */
export function daysBetween(a: string, b: string): number {
  const ua = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const ub = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return Math.round((ub - ua) / 86_400_000);
}

/**
 * Where the year-to-date finished count sits against a linear pace toward the
 * target. `delta` > 0 means ahead; `expected` is fractional books by today.
 */
export function paceVsGoal(finished: number, target: number, today: string): { expected: number; delta: number } {
  const y = Number(today.slice(0, 4));
  const expected = (target * dayOfYear(today)) / (isLeap(y) ? 366 : 365);
  return { expected, delta: Math.round((finished - expected) * 10) / 10 };
}

/**
 * Days to finish at the reader's own pace (pages per day since it was started).
 * Null when there's no usable pace yet.
 */
export function daysLeftAtPace(book: Pick<Book, 'pages' | 'currentPage' | 'startedAt'>, today: string): number | null {
  if (!book.pages || !book.currentPage || !book.startedAt || !DATE_ONLY_RE.test(book.startedAt)) return null;
  const remaining = book.pages - book.currentPage;
  if (remaining <= 0) return 0;
  const days = Math.max(1, daysBetween(book.startedAt, today) + 1);
  const rate = book.currentPage / days;
  return rate > 0 ? Math.ceil(remaining / rate) : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Jan 14" from a date-only string. Parsed by parts, never through Date (see viewer-TZ note). */
export function shortDate(dateOnly: string | undefined): string {
  if (!dateOnly || !DATE_ONLY_RE.test(dateOnly)) return '';
  return `${MONTHS[Number(dateOnly.slice(5, 7)) - 1]} ${Number(dateOnly.slice(8, 10))}`;
}

export const SHELF_LABELS: Record<BookStatus, string> = {
  reading: 'Currently reading',
  queued: 'Want to read',
  finished: 'Finished',
};

/** The owner's starting shelves. Dates are stamped on first read. */
export const SEED_BOOKS: Omit<Book, 'addedAt' | 'startedAt' | 'finishedAt'>[] = [
  {
    id: 'seed-rise-of-the-robots',
    title: 'Rise of the Robots',
    author: 'Martin Ford',
    coverUrl: coverUrlFromCoverId(8576609),
    olKey: '/works/OL17330577W',
    isbn: '9781780747507',
    pages: 352,
    status: 'reading',
  },
  {
    id: 'seed-the-road',
    title: 'The Road',
    author: 'Cormac McCarthy',
    coverUrl: coverUrlFromCoverId(198120),
    pages: 287,
    status: 'reading',
  },
  {
    id: 'seed-how-to-be-a-dissident',
    title: 'How to Be a Dissident',
    author: 'Gal Beckerman',
    // Not on Open Library yet (2026 release) — publisher's cover by ISBN.
    coverUrl: 'https://images.penguinrandomhouse.com/cover/9798217089215',
    isbn: '9798217089215',
    pages: 208,
    status: 'finished',
  },
  {
    id: 'seed-empire-of-ai',
    title: 'Empire of AI',
    author: 'Karen Hao',
    coverUrl: coverUrlFromCoverId(15092439),
    pages: 496,
    status: 'finished',
  },
  {
    id: 'seed-48-laws-of-power',
    title: 'The 48 Laws of Power',
    author: 'Robert Greene',
    // The work's default cover on Open Library is a German edition; pin the Penguin paperback by ISBN.
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140280197-L.jpg',
    isbn: '9780140280197',
    pages: 452,
    status: 'queued',
  },
];
