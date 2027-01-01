'use client';

import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, Trash2, Pencil, Target, Check, Minus, ChevronLeft, ChevronRight, History } from 'lucide-react';
import { getTodayInEST } from '@/lib/date-utils';
import {
  MOODS, buildEntryPrompts, hasContent, moodOf, sleepOf,
  type JournalPrompt, type PromptDef, type GoalReview,
} from '@/lib/journal-prompts';
import {
  JOURNAL_DRAFT_INTERVAL_MS, readJournalDraft, writeJournalDraft, clearJournalDraft,
  sameAnswers, sameReviews, draftIsRecoverable, type JournalDraft,
} from '@/lib/journal-draft';

function longLabel(date: string): string {
  return new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

// Minimal shape we need from a weekly goal to review it.
type GoalLite = { id: string; title: string };
// In-flight answer for one goal card.
// madeProgress: undefined = not yet picked, null = neutral, true/false = explicit answer.
type ReviewAnswer = { madeProgress: boolean | null | undefined; note: string };

export default function JournalEntryModal({
  date,
  initialPrompts,
  initialGoalReviews,
  textPrompts,
  onClose,
  onSaved,
}: {
  date: string;
  initialPrompts: JournalPrompt[] | null;
  initialGoalReviews: GoalReview[] | null;
  textPrompts: PromptDef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const existed = hasContent(initialPrompts || undefined);
  // What the server had for this day when the modal opened, in form shape —
  // the baseline that "unsaved edits" are measured against. Captured once per
  // open (the modal unmounts on close) so a parent refetch mid-edit can't shift
  // it under the autosave loop.
  const [baseline] = useState<JournalPrompt[]>(() => buildEntryPrompts(textPrompts, initialPrompts));
  const [prompts, setPrompts] = useState<JournalPrompt[]>(baseline);
  const [mode, setMode] = useState<'view' | 'edit'>(existed ? 'view' : 'edit');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isToday = date === getTodayInEST();

  // --- Goal-review wizard (final step before submitting today's entry) ---
  // `goals` holds the in-progress weekly goals to review; null while loading.
  // Only today's entry gets the review step; past entries just keep whatever
  // was stored. Prefill answers from any previously-saved reviews by goal id.
  const [goals, setGoals] = useState<GoalLite[] | null>(isToday ? null : []);
  const [reviewStep, setReviewStep] = useState(false);
  const [goalIdx, setGoalIdx] = useState(0);
  const [baselineReviews] = useState<Record<string, ReviewAnswer>>(() =>
    Object.fromEntries(
      (initialGoalReviews || []).map((r) => [r.goalId, { madeProgress: r.madeProgress, note: r.note || '' }]),
    ),
  );
  const [reviews, setReviews] = useState<Record<string, ReviewAnswer>>(baselineReviews);

  // --- Unsaved-draft backup (localStorage) ---
  // A misclick on the backdrop closes the modal; without this, everything typed
  // is gone. While editing we snapshot unsaved answers every few seconds and on
  // close; reopening the same day offers to restore them.
  // `pendingDraft`: a recoverable draft found on open, awaiting the user's yes/no.
  // `draftReady`: true once that decision is made (or no draft existed) — the
  // autosave loop stays off until then so it can't clobber the stored draft.
  const [pendingDraft, setPendingDraft] = useState<JournalDraft | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  const [backedUpAt, setBackedUpAt] = useState<number | null>(null);
  // Latest form state for the interval/unmount flush (avoids stale closures).
  const latestRef = useRef({ prompts, reviews });
  latestRef.current = { prompts, reviews };
  // Set once the entry is saved or deleted so the unmount flush doesn't
  // resurrect a draft of what was just persisted.
  const settledRef = useRef(false);

  // On open: look for a draft from a previous, unsaved session of this day.
  useEffect(() => {
    const draft = readJournalDraft(date);
    if (draft && draftIsRecoverable(draft, baseline, baselineReviews)) {
      setPendingDraft(draft);
      return; // wait for the user's decision before enabling autosave
    }
    if (draft) clearJournalDraft(date); // stale copy of what's already saved
    setDraftReady(true);
  }, [date, baseline, baselineReviews]);

  // Periodic backup while editing + a final flush when the modal unmounts
  // (backdrop click, Escape, X — any close that isn't a successful save).
  useEffect(() => {
    if (!draftReady) return;
    const persist = () => {
      if (settledRef.current) return;
      const { prompts: cur, reviews: curReviews } = latestRef.current;
      const dirty = !sameAnswers(cur, baseline) || !sameReviews(curReviews, baselineReviews);
      if (dirty) {
        const written = writeJournalDraft(date, { prompts: cur, reviews: curReviews });
        if (written) setBackedUpAt(written.savedAt);
      } else {
        // Back to exactly what's saved — nothing worth offering next time.
        clearJournalDraft(date);
        setBackedUpAt(null);
      }
    };
    const id = window.setInterval(persist, JOURNAL_DRAFT_INTERVAL_MS);
    return () => {
      window.clearInterval(id);
      persist();
    };
  }, [draftReady, date, baseline, baselineReviews]);

  function restoreDraft() {
    if (!pendingDraft) return;
    // Re-shape through the current prompt config so a prompt the user has
    // since removed/renamed doesn't leak back in.
    setPrompts(buildEntryPrompts(textPrompts, pendingDraft.prompts));
    setReviews(
      Object.fromEntries(
        Object.entries(pendingDraft.reviews).map(([id, r]) => [id, { madeProgress: r.madeProgress, note: r.note ?? '' }]),
      ),
    );
    setBackedUpAt(pendingDraft.savedAt || null);
    setMode('edit');
    setPendingDraft(null);
    setDraftReady(true);
  }

  function discardDraft() {
    clearJournalDraft(date);
    setPendingDraft(null);
    setDraftReady(true);
  }

  // Close on Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Load the owner's in-progress weekly goals once (today only). Daily goals
  // were retired (day-sized items are Habits), so this week's work is what a
  // day's entry checks in on.
  useEffect(() => {
    if (!isToday) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/goals?_t=${Date.now()}`);
        const data = await res.json();
        const weekly: Array<{ id: string; title: string; phase: string }> =
          data?.success && Array.isArray(data?.data?.weekly) ? data.data.weekly : [];
        const inProgress = weekly
          .filter((g) => g.phase === 'in-progress')
          .map((g) => ({ id: g.id, title: g.title }));
        if (!cancelled) setGoals(inProgress);
      } catch {
        if (!cancelled) setGoals([]); // degrade gracefully — no review step
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isToday]);

  const displayMood = moodOf(mode === 'view' ? initialPrompts || [] : prompts);
  const sleepVal = sleepOf(mode === 'view' ? initialPrompts || [] : prompts);

  // Read view shows exactly what was saved (handles prompts that were later edited/removed).
  const savedAnswered = (initialPrompts || []).filter(
    (p) => p.id !== 'mood' && p.id !== 'sleep' && p.answer?.trim(),
  );
  const viewReviews = initialGoalReviews || [];
  // Edit form: the configured text prompts (everything except mood, sleep + other).
  const editText = prompts.filter((p) => p.id !== 'mood' && p.id !== 'sleep' && p.id !== 'other');
  const otherPrompt = prompts.find((p) => p.id === 'other');

  const update = (id: string, answer: string) =>
    setPrompts((prev) => prev.map((p) => (p.id === id ? { ...p, answer } : p)));

  const setReview = (goalId: string, patch: Partial<ReviewAnswer>) =>
    setReviews((prev) => ({
      ...prev,
      [goalId]: { madeProgress: prev[goalId]?.madeProgress, note: prev[goalId]?.note ?? '', ...patch },
    }));

  // The goals that gate today's submit.
  const reviewGoals = isToday ? goals ?? [] : [];
  const goalsLoading = isToday && goals === null;
  const answeredCount = reviewGoals.filter((g) => reviews[g.id]?.madeProgress !== undefined).length;

  // Snapshot the answers for persistence. When there's nothing to review, keep
  // whatever was already stored so an edit doesn't wipe past reviews.
  function buildGoalReviews(): GoalReview[] {
    if (reviewGoals.length === 0) return initialGoalReviews ?? [];
    return reviewGoals.map((g) => {
      const r = reviews[g.id];
      const note = r?.note?.trim();
      return {
        goalId: g.id,
        title: g.title,
        madeProgress: r?.madeProgress ?? null,
        ...(note ? { note } : {}),
      };
    });
  }

  // Saving or deleting an entry changes that date's "Journal" habit server-side
  // (see /api/personal-journal) — nudge the Habits card to refetch.
  function refreshHabits() {
    window.dispatchEvent(new CustomEvent('ct:habits-updated'));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch('/api/personal-journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, prompts, goalReviews: buildGoalReviews() }),
      });
      const data = await res.json();
      if (data.success) {
        settledRef.current = true;
        clearJournalDraft(date);
        refreshHabits();
        onSaved();
        onClose();
      }
    } catch {
      /* keep open on failure */
    } finally {
      setSaving(false);
    }
  }

  // Primary action from the question form: go to the goal review if there are
  // in-progress weekly goals to check off, otherwise save directly.
  function onFormPrimary() {
    if (reviewGoals.length > 0) {
      setGoalIdx(0);
      setReviewStep(true);
    } else {
      save();
    }
  }

  async function del() {
    setDeleting(true);
    try {
      await fetch(`/api/personal-journal?date=${date}`, { method: 'DELETE' });
      settledRef.current = true;
      clearJournalDraft(date);
      refreshHabits();
      onSaved();
      onClose();
    } catch {
      /* keep open on failure */
    } finally {
      setDeleting(false);
    }
  }

  function cancelEdit() {
    if (existed) {
      setPrompts(baseline);
      setReviews(baselineReviews);
      setConfirmDelete(false);
      setReviewStep(false);
      setGoalIdx(0);
      setMode('view');
    } else {
      onClose();
    }
  }

  if (typeof document === 'undefined') return null;

  const currentGoal = reviewGoals[goalIdx];
  const currentAnswer = currentGoal ? reviews[currentGoal.id] : undefined;
  const currentAnswered = currentAnswer?.madeProgress !== undefined;
  const isLastGoal = goalIdx === reviewGoals.length - 1;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Modal */}
      <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-[#161b22] border border-[#30363d] rounded-xl shadow-2xl flex flex-col">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-[#161b22] border-b border-[#30363d] px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-2xl leading-none">{displayMood || '📓'}</span>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-white truncate">
                {isToday ? 'Today' : longLabel(date)}
              </h3>
              <p className="text-xs text-[#8b949e]">{isToday ? longLabel(date) : 'Daily reflection'}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {mode === 'view' && !pendingDraft && (
              <button
                onClick={() => setMode('edit')}
                title="Edit entry"
                className="p-2 rounded-lg text-[#8b949e] hover:text-[#F97316] hover:bg-[#30363d] transition-colors"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {pendingDraft ? (
          /* ---- Unsaved-draft recovery prompt ---- */
          <div className="px-5 py-10 flex flex-col items-center text-center">
            <div className="w-11 h-11 rounded-full bg-[#F97316]/15 text-[#F97316] flex items-center justify-center mb-4">
              <History className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-white">You have data that hasn&apos;t been logged.</p>
            <p className="text-sm text-[#8b949e] mt-1">Would you like to continue editing?</p>
            {pendingDraft.savedAt > 0 && (
              <p className="text-[11px] text-[#6e7681] mt-2">
                Backed up{' '}
                {new Date(pendingDraft.savedAt).toLocaleString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </p>
            )}
            <div className="flex items-center gap-2 mt-5">
              <button
                onClick={discardDraft}
                className="px-4 py-1.5 rounded-lg border border-[#30363d] text-sm font-medium text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
              >
                No, start fresh
              </button>
              <button
                onClick={restoreDraft}
                autoFocus
                className="px-4 py-1.5 rounded-lg bg-[#F97316] hover:bg-[#ea6c08] text-white text-sm font-medium transition-colors"
              >
                Yes, continue editing
              </button>
            </div>
          </div>
        ) : mode === 'view' ? (
          <div className="px-5 py-5 space-y-4">
            {sleepVal > 0 && (
              <div>
                <p className="text-xs font-medium text-[#F97316] mb-1">Sleep Quality</p>
                <div className="flex items-center gap-2 pl-3 border-l-2 border-[#F97316]/30">
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span
                        key={n}
                        className={`w-2.5 h-2.5 rounded-full ${n <= sleepVal ? 'bg-[#F97316]' : 'bg-[#30363d]'}`}
                      />
                    ))}
                  </div>
                  <span className="text-sm text-[#c9d1d9]">{sleepVal}/5</span>
                </div>
              </div>
            )}
            {savedAnswered.length > 0
              ? savedAnswered.map((p) => (
                  <div key={p.id}>
                    <p className="text-xs font-medium text-[#F97316] mb-1">{p.question}</p>
                    <p className="text-sm text-[#c9d1d9] whitespace-pre-wrap leading-relaxed pl-3 border-l-2 border-[#F97316]/30">
                      {p.answer}
                    </p>
                  </div>
                ))
              : sleepVal === 0 &&
                viewReviews.length === 0 && (
                  <p className="text-sm text-[#8b949e] italic">Tap the pencil to add a written reflection.</p>
                )}

            {/* Goals reviewed */}
            {viewReviews.length > 0 && (
              <div>
                <p className="text-xs font-medium text-[#F97316] mb-2 flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" /> Goals Reviewed
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {viewReviews.map((r) => (
                    <div
                      key={r.goalId}
                      className={`flex items-start gap-2 p-2.5 rounded-lg border ${
                        r.madeProgress === true
                          ? 'bg-[#3fb950]/5 border-[#3fb950]/20'
                          : r.madeProgress === false
                            ? 'bg-[#f85149]/5 border-[#f85149]/20'
                            : 'bg-[#8b949e]/5 border-[#8b949e]/15'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex-shrink-0 w-4 h-4 rounded-full flex items-center justify-center ${
                          r.madeProgress === true
                            ? 'bg-[#3fb950]/20 text-[#3fb950]'
                            : r.madeProgress === false
                              ? 'bg-[#f85149]/20 text-[#f85149]'
                              : 'bg-[#8b949e]/20 text-[#8b949e]'
                        }`}
                      >
                        {r.madeProgress === true ? (
                          <Check className="w-3 h-3" strokeWidth={3} />
                        ) : r.madeProgress === false ? (
                          <X className="w-3 h-3" strokeWidth={3} />
                        ) : (
                          <Minus className="w-3 h-3" strokeWidth={3} />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#c9d1d9] leading-snug">{r.title}</p>
                        {r.note && (
                          <p className="text-[11px] text-[#8b949e] mt-0.5 leading-relaxed">{r.note}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : reviewStep ? (
          /* ---- Goal review wizard ---- */
          <div className="px-5 py-5">
            <div className="flex items-center gap-2 mb-1">
              <Target className="w-4 h-4 text-[#F97316]" />
              <p className="text-sm font-semibold text-white">Review Goals Progress</p>
            </div>
            <p className="text-xs text-[#8b949e] mb-4">
              Did you make progress on your weekly goals today?
            </p>

            {/* Progress bar */}
            <div className="flex items-center gap-1.5 mb-2">
              {reviewGoals.map((g, i) => (
                <div
                  key={g.id}
                  className={`h-1.5 flex-1 rounded-full transition-colors ${
                    i < goalIdx ? 'bg-[#F97316]' : i === goalIdx ? 'bg-[#F97316]/60' : 'bg-[#30363d]'
                  }`}
                />
              ))}
            </div>
            <p className="text-[10px] uppercase tracking-wide text-[#6e7681] mb-3">
              Goal {goalIdx + 1} of {reviewGoals.length}
            </p>

            {/* Current goal card */}
            {currentGoal && (
              <div className="bg-[#0d1117] border border-[#30363d] rounded-xl p-4">
                <p className="text-base font-medium text-white mb-4 leading-snug">{currentGoal.title}</p>
                <div className="grid grid-cols-3 gap-2 mb-3">
                  <button
                    onClick={() => setReview(currentGoal.id, { madeProgress: true })}
                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                      currentAnswer?.madeProgress === true
                        ? 'bg-[#3fb950]/15 ring-1 ring-[#3fb950] text-[#3fb950]'
                        : 'bg-[#161b22] border border-[#30363d] text-[#8b949e] hover:border-[#3fb950]/40 hover:text-[#c9d1d9]'
                    }`}
                  >
                    <Check className="w-4 h-4" strokeWidth={2.5} />
                    Progress
                  </button>
                  <button
                    onClick={() => setReview(currentGoal.id, { madeProgress: null })}
                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                      currentAnswer?.madeProgress === null
                        ? 'bg-[#8b949e]/15 ring-1 ring-[#8b949e] text-[#c9d1d9]'
                        : 'bg-[#161b22] border border-[#30363d] text-[#8b949e] hover:border-[#8b949e]/40 hover:text-[#c9d1d9]'
                    }`}
                  >
                    <Minus className="w-4 h-4" strokeWidth={2.5} />
                    Neutral
                  </button>
                  <button
                    onClick={() => setReview(currentGoal.id, { madeProgress: false })}
                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                      currentAnswer?.madeProgress === false
                        ? 'bg-[#f85149]/15 ring-1 ring-[#f85149] text-[#f85149]'
                        : 'bg-[#161b22] border border-[#30363d] text-[#8b949e] hover:border-[#f85149]/40 hover:text-[#c9d1d9]'
                    }`}
                  >
                    <X className="w-4 h-4" strokeWidth={2.5} />
                    No progress
                  </button>
                </div>
                <textarea
                  value={currentAnswer?.note ?? ''}
                  onChange={(e) => setReview(currentGoal.id, { note: e.target.value })}
                  placeholder="Add a note (optional)…"
                  rows={2}
                  className="w-full px-3 py-2 bg-[#161b22] border border-[#30363d] rounded-lg text-sm text-white placeholder-[#484f58] resize-none focus:outline-none focus:border-[#F97316] transition-colors"
                />
              </div>
            )}
          </div>
        ) : (
          <div className="px-5 py-5 space-y-4">
            {/* Mood picker */}
            <div>
              <p className="text-xs font-medium text-[#F97316] mb-1.5">How are you feeling today?</p>
              <div className="flex gap-1.5">
                {MOODS.map((m) => {
                  const active = displayMood === m;
                  return (
                    <button
                      key={m}
                      onClick={() => update('mood', active ? '' : m)}
                      className={`flex-1 aspect-square rounded-lg text-xl flex items-center justify-center transition-all ${
                        active
                          ? 'bg-[#F97316]/20 ring-1 ring-[#F97316] scale-110'
                          : 'bg-[#0d1117] hover:bg-[#30363d] grayscale hover:grayscale-0 opacity-80 hover:opacity-100'
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sleep quality */}
            <div>
              <p className="text-xs font-medium text-[#F97316] mb-1.5">Sleep Quality</p>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => {
                  const active = n <= sleepVal;
                  return (
                    <button
                      key={n}
                      onClick={() => update('sleep', sleepVal === n ? '' : String(n))}
                      className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-all ${
                        active
                          ? 'bg-[#F97316] text-white'
                          : 'bg-[#0d1117] text-[#8b949e] hover:bg-[#30363d]'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] text-[#484f58] mt-1 px-0.5">
                <span>Poor</span>
                <span>Great</span>
              </div>
            </div>

            {/* Configured text prompts */}
            {editText.map((p) => (
              <div key={p.id}>
                <label className="text-xs font-medium text-[#F97316] mb-1.5 block">{p.question}</label>
                <textarea
                  value={p.answer}
                  onChange={(e) => update(p.id, e.target.value)}
                  placeholder="Type here..."
                  rows={3}
                  className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-sm text-white placeholder-[#484f58] resize-none focus:outline-none focus:border-[#F97316] transition-colors"
                />
              </div>
            ))}

            {/* Other (always present, optional) */}
            {otherPrompt && (
              <div>
                <label className="text-xs font-medium text-[#F97316] mb-1.5 block">
                  Other<span className="text-[#8b949e] font-normal ml-1">(optional)</span>
                </label>
                <textarea
                  value={otherPrompt.answer}
                  onChange={(e) => update('other', e.target.value)}
                  placeholder="Anything else on your mind..."
                  rows={3}
                  className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-sm text-white placeholder-[#484f58] resize-none focus:outline-none focus:border-[#F97316] transition-colors"
                />
              </div>
            )}
          </div>
        )}

        {/* Footer (edit mode) */}
        {mode === 'edit' && !pendingDraft && reviewStep && (
          <div className="sticky bottom-0 bg-[#0d1117]/80 backdrop-blur-sm border-t border-[#30363d] px-5 py-3 flex items-center justify-between">
            <button
              onClick={() => (goalIdx > 0 ? setGoalIdx((i) => i - 1) : setReviewStep(false))}
              disabled={saving}
              className="flex items-center gap-1 px-3 py-1.5 text-[#8b949e] hover:text-white text-sm font-medium transition-colors disabled:opacity-50"
            >
              <ChevronLeft className="w-4 h-4" />
              Back
            </button>
            <div className="flex items-center gap-3">
              <span className="text-[10px] text-[#6e7681] tabular-nums">
                {answeredCount}/{reviewGoals.length} reviewed
              </span>
              <button
                onClick={() => (isLastGoal ? save() : setGoalIdx((i) => i + 1))}
                disabled={!currentAnswered || saving}
                className="flex items-center gap-2 px-4 py-1.5 bg-[#F97316] hover:bg-[#ea6c08] text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {isLastGoal ? (saving ? 'Submitting…' : 'Submit Entry') : 'Next'}
                {!isLastGoal && !saving && <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
        {mode === 'edit' && !pendingDraft && !reviewStep && (
          <div className="sticky bottom-0 bg-[#0d1117]/80 backdrop-blur-sm border-t border-[#30363d] px-5 py-3 flex items-center justify-between">
            <div>
              {existed &&
                (confirmDelete ? (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-[#8b949e]">Delete?</span>
                    <button onClick={del} disabled={deleting} className="text-[#f85149] font-medium hover:underline">
                      {deleting ? 'Deleting…' : 'Yes'}
                    </button>
                    <button onClick={() => setConfirmDelete(false)} className="text-[#8b949e] hover:text-white">
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="flex items-center gap-1.5 text-xs text-[#8b949e] hover:text-[#f85149] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                ))}
            </div>
            <div className="flex items-center gap-2">
              {backedUpAt && (
                <span className="hidden sm:inline text-[10px] text-[#6e7681] tabular-nums mr-1">
                  Draft backed up{' '}
                  {new Date(backedUpAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                </span>
              )}
              <button
                onClick={cancelEdit}
                disabled={saving}
                className="px-3 py-1.5 text-[#8b949e] hover:text-white text-sm font-medium transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={onFormPrimary}
                disabled={saving || goalsLoading}
                className="flex items-center gap-2 px-4 py-1.5 bg-[#F97316] hover:bg-[#ea6c08] text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
              >
                {saving || goalsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {saving
                  ? 'Saving…'
                  : reviewGoals.length > 0
                    ? `Review Goals (${reviewGoals.length})`
                    : 'Save Entry'}
                {reviewGoals.length > 0 && !saving && !goalsLoading && <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
