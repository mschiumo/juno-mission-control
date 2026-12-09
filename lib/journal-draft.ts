// Local, per-day backup of an in-progress Daily Journal entry.
//
// The entry modal closes on any click outside it, which used to throw away
// everything typed. While the user edits, the modal snapshots its unsaved
// answers here (localStorage) every few seconds and again on close; the next
// open of the same day offers to restore them. A draft is removed once the
// entry is saved or deleted, or when the user declines the restore.
//
// Drafts never leave the browser — they're a crash/misclick safety net, not a
// sync mechanism.

import type { JournalPrompt } from '@/lib/journal-prompts';

export const JOURNAL_DRAFT_PREFIX = 'ct:journal-draft:';
// How often the modal snapshots unsaved edits while open.
export const JOURNAL_DRAFT_INTERVAL_MS = 10_000;

// Mirrors the modal's in-flight goal-review answer. `madeProgress` undefined
// means "not yet picked" (JSON drops it, which is the same thing on restore).
export interface DraftReview {
  madeProgress?: boolean | null;
  note: string;
}

export interface JournalDraft {
  prompts: JournalPrompt[];
  reviews: Record<string, DraftReview>;
  savedAt: number; // epoch ms
}

export const journalDraftKey = (date: string) => `${JOURNAL_DRAFT_PREFIX}${date}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null; // storage disabled / sandboxed
  }
}

export function readJournalDraft(date: string): JournalDraft | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(journalDraftKey(date));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<JournalDraft>;
    if (!Array.isArray(parsed.prompts)) return null;
    return {
      prompts: parsed.prompts.filter(
        (p): p is JournalPrompt => !!p && typeof p.id === 'string' && typeof p.answer === 'string',
      ),
      reviews: parsed.reviews && typeof parsed.reviews === 'object' ? parsed.reviews : {},
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function writeJournalDraft(date: string, draft: Omit<JournalDraft, 'savedAt'>): JournalDraft | null {
  const s = storage();
  if (!s) return null;
  const full: JournalDraft = { ...draft, savedAt: Date.now() };
  try {
    s.setItem(journalDraftKey(date), JSON.stringify(full));
    return full;
  } catch {
    return null; // quota exceeded etc. — best-effort
  }
}

export function clearJournalDraft(date: string): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(journalDraftKey(date));
  } catch {
    /* ignore */
  }
}

// --- Comparison helpers -----------------------------------------------------

// Stable "what the user actually entered" view of a prompt list: non-empty
// answers keyed by prompt id. Question text and empty answers are ignored so
// re-ordered or renamed prompts don't count as edits.
export function answerMap(prompts: JournalPrompt[] | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of prompts || []) {
    const a = p.answer?.trim();
    if (a) out[p.id] = a;
  }
  return out;
}

// Same idea for goal reviews: drop untouched entries (no pick, empty note).
export function reviewMap(reviews: Record<string, DraftReview> | null | undefined): Record<string, DraftReview> {
  const out: Record<string, DraftReview> = {};
  for (const [id, r] of Object.entries(reviews || {})) {
    const note = r?.note?.trim() ?? '';
    const picked = r?.madeProgress !== undefined;
    if (!picked && !note) continue;
    out[id] = { ...(picked ? { madeProgress: r.madeProgress } : {}), note };
  }
  return out;
}

function stableJson(obj: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(obj)
      .sort()
      .map((k) => [k, obj[k]]),
  );
}

export function sameAnswers(a: JournalPrompt[], b: JournalPrompt[] | null | undefined): boolean {
  return stableJson(answerMap(a)) === stableJson(answerMap(b));
}

export function sameReviews(
  a: Record<string, DraftReview>,
  b: Record<string, DraftReview> | null | undefined,
): boolean {
  return stableJson(reviewMap(a)) === stableJson(reviewMap(b));
}

// A draft is worth offering back only if it holds something the saved entry
// doesn't already have — otherwise it's just a stale copy of what's stored.
export function draftIsRecoverable(
  draft: JournalDraft,
  savedPrompts: JournalPrompt[] | null | undefined,
  savedReviews: Record<string, DraftReview> | null | undefined,
): boolean {
  const hasAnything = Object.keys(answerMap(draft.prompts)).length > 0 || Object.keys(reviewMap(draft.reviews)).length > 0;
  if (!hasAnything) return false;
  return !sameAnswers(draft.prompts, savedPrompts) || !sameReviews(draft.reviews, savedReviews);
}
