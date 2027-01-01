import { describe, it, expect } from 'vitest';
import {
  type Book,
  applyStatus,
  avgRating,
  dayOfYear,
  daysBetween,
  daysLeftAtPace,
  finishedInYear,
  finishedYears,
  monthlyFinished,
  paceVsGoal,
  pagesRead,
  progressPct,
  shortDate,
  isHttpsUrl,
  cleanPages,
  cleanRating,
} from '../lib/goals/reading-list';

function book(over: Partial<Book> & Pick<Book, 'id' | 'status'>): Book {
  return { title: over.id, addedAt: '2027-01-01T09:00:00.000Z', ...over };
}

describe('applyStatus', () => {
  it('stamps a start date when a book starts and keeps it on later moves', () => {
    const b = applyStatus(book({ id: 'a', status: 'queued' }), 'reading', '2027-01-05');
    expect(b.startedAt).toBe('2027-01-05');
    const later = applyStatus(b, 'reading', '2027-02-01');
    expect(later.startedAt).toBe('2027-01-05');
  });
  it('finishing stamps both dates and fills the page count', () => {
    const b = applyStatus(book({ id: 'a', status: 'queued', pages: 300 }), 'finished', '2027-03-09');
    expect(b).toMatchObject({ startedAt: '2027-03-09', finishedAt: '2027-03-09', currentPage: 300 });
  });
  it('moving off the finished shelf clears the finish date but not the start', () => {
    const done = book({ id: 'a', status: 'finished', startedAt: '2027-01-01', finishedAt: '2027-01-20' });
    expect(applyStatus(done, 'reading', '2027-02-01')).toMatchObject({ startedAt: '2027-01-01' });
    expect(applyStatus(done, 'reading', '2027-02-01').finishedAt).toBeUndefined();
    expect(applyStatus(done, 'queued', '2027-02-01').finishedAt).toBeUndefined();
  });
});

describe('year views', () => {
  const books: Book[] = [
    book({ id: 'a', status: 'finished', finishedAt: '2027-01-14', pages: 320, rating: 5 }),
    book({ id: 'b', status: 'finished', finishedAt: '2027-02-02', pages: 256, rating: 4 }),
    book({ id: 'c', status: 'finished', finishedAt: '2026-12-30', pages: 100, rating: 2 }),
    book({ id: 'd', status: 'reading', pages: 200, currentPage: 50 }),
    book({ id: 'e', status: 'queued', pages: 999 }),
  ];
  it('lists the year’s finished books newest first', () => {
    expect(finishedInYear(books, 2027).map((b) => b.id)).toEqual(['b', 'a']);
    expect(finishedInYear(books, 2026).map((b) => b.id)).toEqual(['c']);
  });
  it('knows which years have finished books', () => {
    expect(finishedYears(books)).toEqual([2027, 2026]);
  });
  it('buckets finishes by month', () => {
    const m = monthlyFinished(books, 2027);
    expect(m[0]).toBe(1);
    expect(m[1]).toBe(1);
    expect(m.reduce((s, n) => s + n, 0)).toBe(2);
  });
  it('counts pages: finished this year plus progress in open books, never queued', () => {
    expect(pagesRead(books, 2027)).toBe(320 + 256 + 50);
  });
  it('averages ratings over finished books only', () => {
    expect(avgRating(books)).toBe(3.7);
    expect(avgRating([])).toBeNull();
  });
});

describe('pace', () => {
  it('day-of-year handles leap years', () => {
    expect(dayOfYear('2027-01-01')).toBe(1);
    expect(dayOfYear('2027-03-01')).toBe(60);
    expect(dayOfYear('2028-03-01')).toBe(61);
    expect(dayOfYear('2027-12-31')).toBe(365);
  });
  it('compares finished count to a linear pace', () => {
    const { expected, delta } = paceVsGoal(4, 24, '2027-03-09');
    expect(expected).toBeCloseTo((24 * 68) / 365, 5);
    expect(delta).toBe(-0.5);
    expect(paceVsGoal(1, 12, '2027-01-01').delta).toBe(1);
  });
  it('projects days left from the reader’s own pace', () => {
    // 100 pages in 10 days (inclusive) = 10 pages/day; 200 left → 20 days.
    expect(daysLeftAtPace({ pages: 300, currentPage: 100, startedAt: '2027-01-01' }, '2027-01-10')).toBe(20);
    expect(daysLeftAtPace({ pages: 300, currentPage: 300, startedAt: '2027-01-01' }, '2027-01-10')).toBe(0);
    expect(daysLeftAtPace({ pages: 300, startedAt: '2027-01-01' }, '2027-01-10')).toBeNull();
  });
  it('daysBetween is calendar days', () => {
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2);
    expect(daysBetween('2027-01-01', '2026-12-31')).toBe(-1);
  });
});

describe('helpers', () => {
  it('progress is clamped and finished is always 100', () => {
    expect(progressPct({ status: 'reading', pages: 200, currentPage: 50 })).toBe(25);
    expect(progressPct({ status: 'reading', pages: 200, currentPage: 500 })).toBe(100);
    expect(progressPct({ status: 'reading' })).toBe(0);
    expect(progressPct({ status: 'finished' })).toBe(100);
  });
  it('formats dates by parts, not through Date', () => {
    expect(shortDate('2027-01-04')).toBe('Jan 4');
    expect(shortDate('2027-12-31')).toBe('Dec 31');
    expect(shortDate(undefined)).toBe('');
    expect(shortDate('garbage')).toBe('');
  });
  it('validates inputs', () => {
    expect(isHttpsUrl('https://covers.openlibrary.org/b/id/1-L.jpg')).toBe(true);
    expect(isHttpsUrl('http://x')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(cleanPages('352')).toBe(352);
    expect(cleanPages(0)).toBeUndefined();
    expect(cleanRating(5)).toBe(5);
    expect(cleanRating(6)).toBeUndefined();
    expect(cleanRating(2.5)).toBeUndefined();
  });
});
