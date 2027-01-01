import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { type BookCandidate, coverUrlFromCoverId } from '@/lib/goals/reading-list';

/**
 * GET /api/reading-list/search?q=… — look a title up on Open Library.
 *
 * Open Library's search API is free and keyless; it returns a cover id we turn
 * into a covers.openlibrary.org URL. Hits with a cover sort first. Google
 * Books is deliberately not a fallback: its keyless quota is zero.
 */

interface OlDoc {
  key?: string;
  title?: string;
  author_name?: string[];
  cover_i?: number;
  isbn?: string[];
  number_of_pages_median?: number;
  first_publish_year?: number;
}

const FIELDS = 'key,title,author_name,cover_i,isbn,number_of_pages_median,first_publish_year';
const LIMIT = 8;

export async function GET(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 200);
  if (q.length < 2) return NextResponse.json({ success: true, results: [] as BookCandidate[] });

  try {
    const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&fields=${FIELDS}&limit=${LIMIT}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'ConfluenceTrading-ReadingList/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 3600 },
    });
    if (!res.ok) throw new Error(`Open Library ${res.status}`);
    const json = (await res.json()) as { docs?: OlDoc[] };
    const results: BookCandidate[] = (json.docs ?? [])
      .filter((d) => typeof d.title === 'string' && d.title.trim().length)
      .map((d) => ({
        olKey: d.key,
        title: d.title!.trim(),
        author: d.author_name?.[0],
        coverUrl: d.cover_i ? coverUrlFromCoverId(d.cover_i) : undefined,
        pages: d.number_of_pages_median && d.number_of_pages_median > 0 ? d.number_of_pages_median : undefined,
        year: d.first_publish_year && d.first_publish_year > 1400 ? d.first_publish_year : undefined,
        isbn: d.isbn?.find((i) => i.length === 13) ?? d.isbn?.[0],
      }))
      .sort((a, b) => Number(!!b.coverUrl) - Number(!!a.coverUrl));
    return NextResponse.json({ success: true, results });
  } catch (e) {
    console.error('reading-list search failed:', e);
    return NextResponse.json({ success: false, error: 'Book lookup failed — add it manually and paste a cover link' }, { status: 502 });
  }
}
