'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { BarChart3, BookOpen, Bookmark, Check, Loader2, Plus, Search, Star, Target, Trash2, X } from 'lucide-react';
import {
  type Book,
  type BookCandidate,
  type BookStatus,
  type ReadingListData,
  BOOK_STATUSES,
  DEFAULT_GOAL_TARGET,
  SHELF_LABELS,
  avgRating,
  daysLeftAtPace,
  finishedInYear,
  finishedYears,
  monthlyFinished,
  paceVsGoal,
  pagesRead,
  progressPct,
  shortDate,
} from '@/lib/goals/reading-list';
import { ConfirmDialog, ModalShell, type ToastState } from './GoalModals';

/**
 * Goals → Reading: a bookcase with three shelves (currently reading, want to
 * read, finished this year), a yearly goal ring, page-progress updates and a
 * finished-by-month chart. Covers come from Open Library via
 * /api/reading-list/search; any https image link works too.
 */

interface ReadingListProps {
  showToast: (message: string, type?: ToastState['type']) => void;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const SHORT_LABELS: Record<BookStatus, string> = { reading: 'Reading', queued: 'Want to read', finished: 'Finished' };
const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const SHELF_PILL: Record<BookStatus, { color: string; bg: string; border: string }> = {
  reading: { color: 'var(--accent-light)', bg: 'var(--accent-dim)', border: 'rgba(255,107,0,0.25)' },
  queued: { color: 'var(--info)', bg: 'var(--info-dim)', border: 'rgba(77,166,255,0.25)' },
  finished: { color: 'var(--positive)', bg: 'var(--positive-dim)', border: 'rgba(0,200,150,0.25)' },
};

type ApiResponse = { success: boolean; data?: ReadingListData; today?: string; book?: Book; error?: string };

function hueFor(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

function Stars({ value, onChange, size = 12 }: { value?: number; onChange?: (n: number) => void; size?: number }) {
  return (
    <span className="inline-flex items-center gap-px" aria-label={value ? `${value} of 5 stars` : 'Unrated'}>
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = !!value && n <= value;
        const star = (
          <Star
            style={{ width: size, height: size, color: filled ? 'var(--warning)' : 'var(--text-disabled)', fill: filled ? 'var(--warning)' : 'transparent' }}
          />
        );
        return onChange ? (
          <button key={n} type="button" onClick={() => onChange(n === value ? 0 : n)} className="p-0.5 transition-transform hover:scale-110" aria-label={`${n} star${n > 1 ? 's' : ''}`}>
            {star}
          </button>
        ) : (
          <span key={n}>{star}</span>
        );
      })}
    </span>
  );
}

function Cover({ book, className = '' }: { book: Pick<Book, 'title' | 'author' | 'coverUrl'>; className?: string }) {
  return (
    <div className={`rl-cover ${className}`}>
      {book.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={book.coverUrl} alt="" draggable={false} loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <div className="rl-fallback" style={{ ['--rl-hue' as string]: hueFor(book.title) }}>
          <b>{book.title}</b>
          {book.author && <span>{book.author}</span>}
        </div>
      )}
    </div>
  );
}

// ── Bookcase ─────────────────────────────────────────────────────────────────

function BookItem({ book, onOpen }: { book: Book; onOpen: (b: Book) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: book.id });
  const pct = progressPct(book);
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={`rl-book ${book.status === 'queued' ? 'rl-queued' : ''}`}
      style={{ opacity: isDragging ? 0.25 : 1 }}
      onClick={() => onOpen(book)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(book);
        }
      }}
      title={`${book.title}${book.author ? ` — ${book.author}` : ''}`}
    >
      <div className="rl-3d">
        <Cover book={book} />
        {book.status === 'reading' && <span className="rl-ribbon" />}
        {book.status === 'finished' && (
          <span className="rl-badge">
            <Check className="w-3 h-3" strokeWidth={3} />
          </span>
        )}
      </div>
      <div className="mt-3 text-[10.5px] leading-tight">
        <div className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{book.title}</div>
        <div className="truncate" style={{ color: 'var(--text-tertiary)' }}>{book.author ?? '\u00a0'}</div>
        {book.status === 'reading' && (
          <>
            <div className="rl-progress"><i style={{ width: `${pct}%` }} /></div>
            <div className="num text-[10px] mt-1" style={{ color: 'var(--accent-light)' }}>
              {book.pages ? `p. ${book.currentPage ?? 0} / ${book.pages} · ${pct}%` : 'No page count'}
            </div>
          </>
        )}
        {book.status === 'finished' && (
          <div className="flex items-center justify-between mt-1 gap-1">
            <Stars value={book.rating} size={10} />
            <span className="num text-[10px]" style={{ color: 'var(--text-tertiary)' }}>{shortDate(book.finishedAt)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Shelf({
  status,
  books,
  label,
  extra,
  lit,
  onOpen,
  onStart,
}: {
  status: BookStatus;
  books: Book[];
  label: string;
  extra?: React.ReactNode;
  lit?: boolean;
  onOpen: (b: Book) => void;
  onStart?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `shelf:${status}` });
  const pill = SHELF_PILL[status];
  return (
    <div ref={setNodeRef} className={`relative pt-4 ${isOver ? 'rl-shelf-over' : ''}`}>
      <div className="flex items-center gap-2 px-2 mb-5 flex-wrap">
        <span
          className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.08em]"
          style={{ color: pill.color, background: pill.bg, border: `1px solid ${pill.border}` }}
        >
          {label}
        </span>
        <span
          className="num text-[10px] font-semibold px-1.5 py-px rounded-md"
          style={{ color: 'var(--text-secondary)', background: 'var(--surface-3)', border: '1px solid var(--border-default)' }}
        >
          {books.length}
        </span>
        {extra}
      </div>
      <div className="rl-books flex items-end gap-5 overflow-x-auto overflow-y-hidden px-3 pt-3 pb-3 min-h-[120px]">
        {books.map((b) => (
          <BookItem key={b.id} book={b} onOpen={onOpen} />
        ))}
        {onStart && (
          <button type="button" className="rl-ghost self-start" onClick={onStart}>
            <span className="w-7 h-7 rounded-full flex items-center justify-center" style={{ border: '1.5px dashed currentColor' }}>
              <Plus className="w-3.5 h-3.5" />
            </span>
            <span>{books.length ? 'Add a book' : status === 'reading' ? 'Start a book' : 'Add a book'}</span>
          </button>
        )}
        {!books.length && !onStart && (
          <div className="text-xs py-8 px-2" style={{ color: 'var(--text-tertiary)' }}>
            Nothing here yet — drag a book onto this shelf.
          </div>
        )}
      </div>
      <div className={`rl-plank mt-6 ${lit ? 'lit' : ''}`} />
    </div>
  );
}

// ── Right rail ───────────────────────────────────────────────────────────────

function RailCard({ icon, title, sub, children }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)' }}>
      <div className="flex items-center gap-2.5 px-4 py-3" style={{ borderBottom: '1px solid var(--border-subtle)', background: 'rgba(255,255,255,0.01)' }}>
        <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}>
          {icon}
        </div>
        <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{title}</span>
        {sub && <span className="ml-auto num text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{sub}</span>}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function GoalRing({ finished, target }: { finished: number; target: number }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, target ? finished / target : 0));
  return (
    <div className="relative w-[104px] h-[104px] flex-shrink-0">
      <svg width="104" height="104" viewBox="0 0 104 104" style={{ transform: 'rotate(-90deg)' }}>
        <circle cx="52" cy="52" r={r} stroke="rgba(255,255,255,0.07)" strokeWidth="8" fill="none" />
        <circle
          cx="52"
          cy="52"
          r={r}
          stroke="url(#rl-ring)"
          strokeWidth="8"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 0.6s ease' }}
        />
        <defs>
          <linearGradient id="rl-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#FF8C38" />
            <stop offset="1" stopColor="#FF6B00" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num text-[22px] font-bold leading-none" style={{ color: 'var(--text-primary)', letterSpacing: '-0.04em' }}>
          {finished}
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-tertiary)' }}>/{target}</span>
        </span>
        <span className="metric-label mt-1">finished</span>
      </div>
    </div>
  );
}

// ── Add-book search ──────────────────────────────────────────────────────────

function AddBookSearch({
  onAdd,
  inputRef,
}: {
  onAdd: (candidate: BookCandidate, status: BookStatus) => Promise<void>;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<BookCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<BookStatus>('queued');
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      setError(null);
      return;
    }
    const id = ++reqId.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/reading-list/search?q=${encodeURIComponent(q)}`);
        const json = (await res.json()) as { success: boolean; results?: BookCandidate[]; error?: string };
        if (id !== reqId.current) return;
        if (json.success) {
          setResults(json.results ?? []);
          setError(null);
        } else {
          setResults([]);
          setError(json.error ?? 'Lookup failed');
        }
      } catch {
        if (id === reqId.current) {
          setResults([]);
          setError('Lookup failed');
        }
      } finally {
        if (id === reqId.current) setSearching(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const add = async (c: BookCandidate) => {
    const key = c.olKey ?? c.title;
    setAdding(key);
    try {
      await onAdd(c, target);
      setQuery('');
      setResults([]);
      setOpen(false);
    } finally {
      setAdding(null);
    }
  };

  const q = query.trim();
  const showPanel = open && q.length >= 2;

  return (
    <div ref={wrapRef} className="relative w-full sm:w-[340px]">
      <div
        className="flex items-center gap-2 rounded-lg px-3 py-2"
        style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}
      >
        {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} /> : <Search className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} />}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search a title or author to add…"
          className="flex-1 min-w-0 bg-transparent text-xs outline-none"
          style={{ color: 'var(--text-primary)' }}
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} className="p-0.5" style={{ color: 'var(--text-tertiary)' }} aria-label="Clear">
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {showPanel && (
        <div
          className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl overflow-hidden shadow-2xl animate-fade-up"
          style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}
        >
          <div className="flex items-center gap-1 px-2.5 py-2" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
            <span className="text-[10px] uppercase tracking-wider font-semibold mr-1" style={{ color: 'var(--text-tertiary)' }}>Add to</span>
            {BOOK_STATUSES.map((s) => {
              const active = target === s;
              const pill = SHELF_PILL[s];
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setTarget(s)}
                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold transition-colors whitespace-nowrap"
                  style={{
                    color: active ? pill.color : 'var(--text-tertiary)',
                    background: active ? pill.bg : 'transparent',
                    border: `1px solid ${active ? pill.border : 'transparent'}`,
                  }}
                >
                  {SHORT_LABELS[s]}
                </button>
              );
            })}
          </div>
          <div className="max-h-[320px] overflow-y-auto">
            {results.map((c) => {
              const key = c.olKey ?? c.title;
              const meta = [c.author, c.year, c.pages ? `${c.pages} pp` : null].filter(Boolean).join(' · ');
              return (
                <button
                  key={key}
                  type="button"
                  disabled={adding !== null}
                  onClick={() => add(c)}
                  className="w-full flex items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-white/[0.03] disabled:opacity-60"
                >
                  <div className="w-7 h-[42px] rounded-sm flex-shrink-0 overflow-hidden" style={{ background: 'var(--surface-3)', boxShadow: '0 2px 6px rgba(0,0,0,0.5)' }}>
                    {c.coverUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.coverUrl} alt="" className="w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{c.title}</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>{meta || 'No details'}</div>
                  </div>
                  {adding === key ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} /> : <Plus className="w-3.5 h-3.5" style={{ color: 'var(--text-tertiary)' }} />}
                </button>
              );
            })}
            {!searching && !results.length && (
              <div className="px-3 py-3 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                {error ?? 'No matches on Open Library.'}
              </div>
            )}
            <button
              type="button"
              disabled={adding !== null}
              onClick={() => add({ title: q })}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-left text-xs transition-colors hover:bg-white/[0.03]"
              style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <Plus className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              Add “{q}” without a match — you can paste a cover link after
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Detail / edit modal ──────────────────────────────────────────────────────

const fieldStyle: React.CSSProperties = { background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' };
function onFieldFocus(e: React.FocusEvent<HTMLElement>) {
  e.currentTarget.style.borderColor = 'var(--border-focus)';
}
function onFieldBlur(e: React.FocusEvent<HTMLElement>) {
  e.currentTarget.style.borderColor = 'var(--border-default)';
}

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-[10px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--text-tertiary)' }}>{label}</span>
      {children}
    </label>
  );
}

interface Draft {
  title: string;
  author: string;
  status: BookStatus;
  pages: string;
  currentPage: string;
  startedAt: string;
  finishedAt: string;
  rating: number;
  coverUrl: string;
  notes: string;
}

function toDraft(b: Book): Draft {
  return {
    title: b.title,
    author: b.author ?? '',
    status: b.status,
    pages: b.pages ? String(b.pages) : '',
    currentPage: b.currentPage ? String(b.currentPage) : '',
    startedAt: b.startedAt ?? '',
    finishedAt: b.finishedAt ?? '',
    rating: b.rating ?? 0,
    coverUrl: b.coverUrl ?? '',
    notes: b.notes ?? '',
  };
}

function BookModal({
  book,
  onClose,
  onSave,
  onDelete,
}: {
  book: Book;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(book));
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const save = async () => {
    const base = toDraft(book);
    const patch: Record<string, unknown> = {};
    (Object.keys(draft) as (keyof Draft)[]).forEach((k) => {
      if (draft[k] !== base[k]) patch[k] = draft[k];
    });
    if (!Object.keys(patch).length) {
      onClose();
      return;
    }
    if (patch.title !== undefined && !String(patch.title).trim()) return;
    setSaving(true);
    const ok = await onSave(patch);
    setSaving(false);
    if (ok) onClose();
  };

  const inputCls = 'w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors';
  const preview = { title: draft.title || book.title, author: draft.author || undefined, coverUrl: draft.coverUrl.startsWith('https://') ? draft.coverUrl : undefined };

  return (
    <ModalShell
      title={book.title}
      subtitle={book.author}
      icon={<BookOpen className="w-4 h-4" style={{ color: 'var(--accent)' }} />}
      onClose={onClose}
      maxWidth="max-w-2xl"
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <button
            type="button"
            onClick={onDelete}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors hover:bg-white/5"
            style={{ color: 'var(--negative)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Remove
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-3 py-2 rounded-lg text-xs font-medium transition-colors hover:bg-white/5" style={{ color: 'var(--text-secondary)' }}>
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-60"
              style={{ background: 'var(--accent)', color: '#fff' }}
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save
            </button>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-[132px_1fr] gap-5">
        <div className="rl-case rounded-xl p-4 flex flex-col items-center gap-3" style={{ ['--rl-book-w' as string]: '100px' }}>
          <div className="rl-books">
            <div className="rl-3d" style={{ width: 100 }}>
              <Cover book={preview} />
            </div>
          </div>
          <Stars value={draft.rating || undefined} onChange={(n) => set('rating', n)} size={15} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Title" className="col-span-2">
            <input value={draft.title} onChange={(e) => set('title', e.target.value)} className={inputCls} style={fieldStyle} onFocus={onFieldFocus} onBlur={onFieldBlur} />
          </Field>
          <Field label="Author" className="col-span-2">
            <input value={draft.author} onChange={(e) => set('author', e.target.value)} className={inputCls} style={fieldStyle} onFocus={onFieldFocus} onBlur={onFieldBlur} />
          </Field>
          <Field label="Shelf" className="col-span-2">
            <div className="flex items-center gap-1 p-0.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
              {BOOK_STATUSES.map((s) => {
                const active = draft.status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => set('status', s)}
                    className="flex-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors"
                    style={{ background: active ? 'var(--accent)' : 'transparent', color: active ? '#fff' : 'var(--text-secondary)' }}
                  >
                    {SHELF_LABELS[s]}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Pages">
            <input inputMode="numeric" value={draft.pages} onChange={(e) => set('pages', e.target.value.replace(/[^\d]/g, ''))} className={`${inputCls} num`} style={fieldStyle} onFocus={onFieldFocus} onBlur={onFieldBlur} placeholder="—" />
          </Field>
          <Field label="Current page">
            <input inputMode="numeric" value={draft.currentPage} onChange={(e) => set('currentPage', e.target.value.replace(/[^\d]/g, ''))} className={`${inputCls} num`} style={fieldStyle} onFocus={onFieldFocus} onBlur={onFieldBlur} placeholder="0" />
          </Field>
          <Field label="Started">
            <input type="date" value={draft.startedAt} onChange={(e) => set('startedAt', e.target.value)} className={`${inputCls} num`} style={{ ...fieldStyle, colorScheme: 'dark' }} onFocus={onFieldFocus} onBlur={onFieldBlur} />
          </Field>
          <Field label="Finished">
            <input type="date" value={draft.finishedAt} onChange={(e) => set('finishedAt', e.target.value)} className={`${inputCls} num`} style={{ ...fieldStyle, colorScheme: 'dark' }} onFocus={onFieldFocus} onBlur={onFieldBlur} />
          </Field>
          <Field label="Cover image link (https)" className="col-span-2">
            <input value={draft.coverUrl} onChange={(e) => set('coverUrl', e.target.value.trim())} className={inputCls} style={fieldStyle} onFocus={onFieldFocus} onBlur={onFieldBlur} placeholder="https://…" />
          </Field>
          <Field label="Notes" className="col-span-2">
            <textarea value={draft.notes} onChange={(e) => set('notes', e.target.value)} rows={3} className={`${inputCls} resize-none`} style={fieldStyle} onFocus={onFieldFocus} onBlur={onFieldBlur} placeholder="Takeaways, quotes, why it's on the list…" />
          </Field>
        </div>
      </div>
    </ModalShell>
  );
}

// ── Main ─────────────────────────────────────────────────────────────────────

export default function ReadingList({ showToast }: ReadingListProps) {
  const [data, setData] = useState<ReadingListData | null>(null);
  const [today, setToday] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [yearPick, setYearPick] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Book | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pageDrafts, setPageDrafts] = useState<Record<string, string>>({});
  const [savingPage, setSavingPage] = useState<string | null>(null);
  const [targetDraft, setTargetDraft] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
  );

  const absorb = useCallback((json: ApiResponse) => {
    if (json.data) setData(json.data);
    if (json.today) setToday(json.today);
  }, []);

  const call = useCallback(
    async (method: 'PUT' | 'POST' | 'DELETE', body?: Record<string, unknown>, qs?: string): Promise<ApiResponse> => {
      const res = await fetch(`/api/reading-list${qs ? `?${qs}` : ''}`, {
        method,
        headers: body ? JSON_HEADERS : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = (await res.json()) as ApiResponse;
      if (json.success) absorb(json);
      return json;
    },
    [absorb],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/reading-list');
        const json = (await res.json()) as ApiResponse;
        if (!cancelled && json.success) absorb(json);
      } catch {
        if (!cancelled) showToast('Failed to load reading list', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [absorb, showToast]);

  const books = useMemo(() => data?.books ?? [], [data]);
  const currentYear = today ? Number(today.slice(0, 4)) : null;
  const year = yearPick ?? currentYear ?? 0;
  const reading = useMemo(() => books.filter((b) => b.status === 'reading'), [books]);
  const queued = useMemo(() => books.filter((b) => b.status === 'queued'), [books]);
  const finished = useMemo(() => finishedInYear(books, year), [books, year]);
  const years = useMemo(() => {
    const ys = finishedYears(books);
    if (currentYear && !ys.includes(currentYear)) ys.unshift(currentYear);
    return ys.sort((a, b) => b - a);
  }, [books, currentYear]);
  const target = data?.goalTarget ?? DEFAULT_GOAL_TARGET;
  const months = useMemo(() => monthlyFinished(books, year), [books, year]);
  const maxMonth = Math.max(1, ...months);
  const pace = today && year === currentYear ? paceVsGoal(finished.length, target, today) : null;
  const detail = detailId ? books.find((b) => b.id === detailId) ?? null : null;

  // ── Mutations ─────────────────────────────────────────────────────────────
  const addBook = async (c: BookCandidate, status: BookStatus) => {
    try {
      const json = await call('PUT', { title: c.title, author: c.author, coverUrl: c.coverUrl, olKey: c.olKey, isbn: c.isbn, pages: c.pages, status });
      if (json.success) showToast(`Added to ${SHELF_LABELS[status].toLowerCase()}`);
      else showToast(json.error ?? 'Failed to add book', 'error');
    } catch {
      showToast('Failed to add book', 'error');
    }
  };

  const patchBook = async (id: string, patch: Record<string, unknown>, okMessage?: string): Promise<boolean> => {
    try {
      const json = await call('POST', { id, ...patch });
      if (!json.success) {
        showToast(json.error ?? 'Failed to update', 'error');
        return false;
      }
      if (json.book?.status === 'finished' && patch.status !== 'finished' && patch.currentPage !== undefined) showToast('Finished! 🎉');
      else if (okMessage) showToast(okMessage);
      return true;
    } catch {
      showToast('Failed to update', 'error');
      return false;
    }
  };

  const moveBook = async (book: Book, status: BookStatus) => {
    if (book.status === status) return;
    // Optimistic shelf move; the server response replaces it.
    setData((d) => (d ? { ...d, books: d.books.map((b) => (b.id === book.id ? { ...b, status } : b)) } : d));
    const ok = await patchBook(book.id, { status }, status === 'finished' ? 'Finished! 🎉' : `Moved to ${SHELF_LABELS[status].toLowerCase()}`);
    if (!ok) setData((d) => (d ? { ...d, books: d.books.map((b) => (b.id === book.id ? book : b)) } : d));
  };

  const removeBook = async (book: Book) => {
    setDeleting(true);
    try {
      const json = await call('DELETE', undefined, `id=${encodeURIComponent(book.id)}`);
      if (json.success) {
        showToast('Book removed');
        setConfirmDelete(null);
        setDetailId(null);
      } else showToast(json.error ?? 'Failed to remove', 'error');
    } catch {
      showToast('Failed to remove', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const savePage = async (book: Book) => {
    const raw = pageDrafts[book.id];
    if (raw === undefined || raw === '') return;
    setSavingPage(book.id);
    const ok = await patchBook(book.id, { currentPage: Number(raw) }, 'Progress saved');
    setSavingPage(null);
    if (ok) setPageDrafts((d) => {
      const n = { ...d };
      delete n[book.id];
      return n;
    });
  };

  const saveTarget = async () => {
    const n = Number(targetDraft);
    setTargetDraft(null);
    if (!Number.isFinite(n) || n < 1 || n === target) return;
    try {
      const json = await call('POST', { goalTarget: Math.round(n) });
      if (!json.success) showToast(json.error ?? 'Failed to save target', 'error');
    } catch {
      showToast('Failed to save target', 'error');
    }
  };

  // ── Drag & drop ───────────────────────────────────────────────────────────
  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    const over = e.over?.id;
    if (typeof over !== 'string' || !over.startsWith('shelf:')) return;
    const status = over.slice(6) as BookStatus;
    const book = books.find((b) => b.id === e.active.id);
    if (book && BOOK_STATUSES.includes(status)) void moveBook(book, status);
  };
  const activeBook = activeId ? books.find((b) => b.id === activeId) : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20" style={{ color: 'var(--text-tertiary)' }}>
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  const yearPicker = years.length > 1 && (
    <select
      value={year}
      onChange={(e) => setYearPick(Number(e.target.value))}
      className="num text-[10px] font-semibold rounded-md px-1.5 py-px outline-none"
      style={{ color: 'var(--text-secondary)', background: 'var(--surface-3)', border: '1px solid var(--border-default)' }}
      aria-label="Year"
    >
      {years.map((y) => (
        <option key={y} value={y}>{y}</option>
      ))}
    </select>
  );

  return (
    <div className="animate-fade-up">
      {/* Toolbar */}
      <div className="flex items-start sm:items-center justify-between gap-3 mb-4 flex-col sm:flex-row">
        <div>
          <h3 className="text-base font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Reading List <span style={{ color: 'var(--text-tertiary)', fontWeight: 500 }}>· {year || '—'}</span>
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Add a title and the cover is pulled from Open Library. Drag a book between shelves to move it; click one to edit.
          </p>
        </div>
        <AddBookSearch onAdd={addBook} inputRef={searchRef} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
        {/* Bookcase */}
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
          <div className="rl-case rounded-2xl px-3 sm:px-5 pt-1 pb-6">
            <Shelf status="reading" label={SHELF_LABELS.reading} books={reading} lit onOpen={(b) => setDetailId(b.id)} onStart={() => searchRef.current?.focus()} />
            <Shelf status="queued" label={SHELF_LABELS.queued} books={queued} onOpen={(b) => setDetailId(b.id)} onStart={queued.length ? undefined : () => searchRef.current?.focus()} />
            <Shelf status="finished" label={`Finished in ${year || ''}`} extra={yearPicker || undefined} books={finished} onOpen={(b) => setDetailId(b.id)} />
          </div>
          {/* Portaled: the card's fade-up transform would otherwise offset the fixed-position overlay (and dnd-kit's collision rect with it). */}
          {typeof document !== 'undefined' &&
            createPortal(
              <DragOverlay dropAnimation={null} zIndex={70}>
                {activeBook ? (
                  <div className="rl-case" style={{ width: 96, background: 'transparent', border: 'none', transform: 'rotate(-4deg) scale(1.05)' }}>
                    <Cover book={activeBook} />
                  </div>
                ) : null}
              </DragOverlay>,
              document.body,
            )}
        </DndContext>

        {/* Right rail */}
        <div className="flex flex-col gap-4">
          <RailCard icon={<Target className="w-3.5 h-3.5" />} title={`${year || ''} reading goal`} sub={`${target} books`}>
            <div className="flex items-center gap-4">
              <GoalRing finished={finished.length} target={target} />
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 flex-1 min-w-0">
                <div>
                  <div className="metric-label">Pages read</div>
                  <div className="num text-[17px] font-semibold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}>{pagesRead(books, year).toLocaleString()}</div>
                </div>
                <div>
                  <div className="metric-label">Avg rating</div>
                  <div className="num text-[17px] font-semibold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.03em' }}>
                    {avgRating(finished) ?? '—'}
                    {avgRating(finished) !== null && <span className="text-[11px] ml-0.5" style={{ color: 'var(--warning)' }}>★</span>}
                  </div>
                </div>
                <div>
                  <div className="metric-label">Reading</div>
                  <div className="num text-[17px] font-semibold" style={{ color: 'var(--text-primary)' }}>{reading.length}</div>
                </div>
                <div>
                  <div className="metric-label">Queued</div>
                  <div className="num text-[17px] font-semibold" style={{ color: 'var(--text-primary)' }}>{queued.length}</div>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between mt-3.5 pt-3 text-xs" style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <span className="flex items-center gap-1.5">
                Target
                {targetDraft === null ? (
                  <button type="button" onClick={() => setTargetDraft(String(target))} className="num font-semibold underline decoration-dotted underline-offset-2" style={{ color: 'var(--text-primary)' }}>
                    {target}
                  </button>
                ) : (
                  <input
                    autoFocus
                    inputMode="numeric"
                    value={targetDraft}
                    onChange={(e) => setTargetDraft(e.target.value.replace(/[^\d]/g, ''))}
                    onBlur={saveTarget}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setTargetDraft(null);
                    }}
                    className="num w-12 rounded-md px-1.5 py-0.5 text-xs outline-none"
                    style={fieldStyle}
                  />
                )}
                books
              </span>
              {pace && (
                <span className="num font-semibold" style={{ color: pace.delta >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                  {Math.abs(pace.delta) < 0.05 ? 'On pace' : pace.delta > 0 ? `+${pace.delta} ahead` : `${Math.abs(pace.delta)} behind`}
                </span>
              )}
            </div>
          </RailCard>

          <RailCard icon={<Bookmark className="w-3.5 h-3.5" />} title="Now reading" sub="update progress">
            {reading.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>Nothing in progress. Start one from the top shelf.</p>
            ) : (
              <div className="flex flex-col gap-4">
                {reading.map((b) => {
                  const pct = progressPct(b);
                  const left = today ? daysLeftAtPace(b, today) : null;
                  const draft = pageDrafts[b.id] ?? (b.currentPage ? String(b.currentPage) : '');
                  const dirty = pageDrafts[b.id] !== undefined && pageDrafts[b.id] !== String(b.currentPage ?? '');
                  return (
                    <div key={b.id}>
                      <div className="flex gap-3">
                        <button type="button" onClick={() => setDetailId(b.id)} className="w-11 flex-shrink-0">
                          <Cover book={b} />
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{b.title}</div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                            {b.author}{b.startedAt ? ` · started ${shortDate(b.startedAt)}` : ''}
                          </div>
                          <div className="flex items-center gap-1.5 mt-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            Page
                            <input
                              inputMode="numeric"
                              value={draft}
                              onChange={(e) => setPageDrafts((d) => ({ ...d, [b.id]: e.target.value.replace(/[^\d]/g, '') }))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void savePage(b);
                              }}
                              className="num w-14 rounded-md px-2 py-1 text-xs outline-none"
                              style={fieldStyle}
                              onFocus={onFieldFocus}
                              onBlur={onFieldBlur}
                              placeholder="0"
                            />
                            {b.pages ? <span>of <span className="num">{b.pages}</span></span> : <span style={{ color: 'var(--text-tertiary)' }}>(no page count)</span>}
                            <button
                              type="button"
                              onClick={() => savePage(b)}
                              disabled={!dirty || savingPage === b.id}
                              className="ml-auto px-2.5 py-1 rounded-md text-[11px] font-semibold transition-opacity disabled:opacity-40"
                              style={{ background: 'var(--accent-dim)', color: 'var(--accent-light)', border: '1px solid rgba(255,107,0,0.25)' }}
                            >
                              {savingPage === b.id ? '…' : 'Save'}
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="rl-progress mt-2.5" style={{ height: 5 }}><i style={{ width: `${pct}%` }} /></div>
                      <div className="flex justify-between num text-[10px] mt-1" style={{ color: 'var(--text-tertiary)' }}>
                        <span>{pct}%</span>
                        <span>
                          {b.pages ? `${Math.max(0, b.pages - (b.currentPage ?? 0))} pages left` : ''}
                          {left !== null && left > 0 ? ` · ~${left} day${left === 1 ? '' : 's'} at your pace` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </RailCard>

          <RailCard icon={<BarChart3 className="w-3.5 h-3.5" />} title="Finished by month" sub={year || undefined}>
            <div className="grid grid-cols-12 gap-1 items-end h-14">
              {months.map((n, i) => (
                <div
                  key={i}
                  title={`${n} finished`}
                  className="rounded-t-sm"
                  style={{
                    height: `${n ? Math.max(18, (n / maxMonth) * 100) : 8}%`,
                    background: n ? 'linear-gradient(180deg, var(--positive), rgba(0,200,150,0.35))' : 'var(--surface-3)',
                    borderTop: n ? 'none' : '1px solid var(--border-default)',
                    boxShadow: n ? '0 0 10px rgba(0,200,150,0.25)' : 'none',
                  }}
                />
              ))}
            </div>
            <div className="grid grid-cols-12 gap-1 mt-1.5 text-center num text-[9px]" style={{ color: 'var(--text-tertiary)' }}>
              {MONTH_LETTERS.map((m, i) => (
                <span key={i}>{m}</span>
              ))}
            </div>
            {finished.length > 0 && (
              <div className="flex flex-col gap-2.5 mt-3.5 pt-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                {finished.slice(0, 6).map((b) => (
                  <button key={b.id} type="button" onClick={() => setDetailId(b.id)} className="flex items-center gap-2.5 text-left">
                    <div className="w-6 flex-shrink-0"><Cover book={b} /></div>
                    <span className="text-xs font-semibold flex-1 truncate" style={{ color: 'var(--text-primary)' }}>{b.title}</span>
                    <Stars value={b.rating} size={10} />
                    <span className="num text-[10px] w-10 text-right" style={{ color: 'var(--text-tertiary)' }}>{shortDate(b.finishedAt)}</span>
                  </button>
                ))}
              </div>
            )}
          </RailCard>
        </div>
      </div>

      {detail && (
        <BookModal
          key={detail.id}
          book={detail}
          onClose={() => setDetailId(null)}
          onSave={(patch) => patchBook(detail.id, patch, 'Saved')}
          onDelete={() => setConfirmDelete(detail)}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Remove this book?"
          message={`“${confirmDelete.title}” will be taken off the bookcase. This can't be undone.`}
          confirmLabel="Remove"
          loading={deleting}
          onConfirm={() => removeBook(confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
