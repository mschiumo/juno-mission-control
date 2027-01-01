'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Flag, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from './GoalModals';
import {
  type YearGoal,
  type YearListData,
  type YearMilestone,
  type YearSectionId,
  YEAR_GOALS_CAP,
  YEAR_MILESTONES_CAP,
  YEAR_SECTIONS,
  YEAR_TEXT_MAX,
} from '@/lib/goals/year-list';

/**
 * 2027 list — MJ's "Floor" (daily non-negotiables) and year goals as two editable
 * bulleted lists. A goal expands to show its milestones; goals and milestones can
 * each be checked off, renamed, added and deleted. Every change saves the whole
 * document to /api/goals/year-list (owner-only).
 */

function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ── Inline text editor ─────────────────────────────────────────────────────────

function InlineEdit({
  initial,
  onCommit,
  onCancel,
  className,
  style,
}: {
  initial: string;
  onCommit: (text: string) => void;
  onCancel: () => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = () => {
    const t = value.trim();
    if (!t || t === initial) onCancel();
    else onCommit(t);
  };
  return (
    <input
      ref={ref}
      value={value}
      maxLength={YEAR_TEXT_MAX}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
      className={`w-full bg-transparent outline-none rounded px-1 -mx-1 ${className ?? ''}`}
      style={{ color: 'var(--text-primary)', boxShadow: 'inset 0 -1px 0 var(--accent)', ...style }}
      aria-label="Edit text"
    />
  );
}

// ── Add-row input ──────────────────────────────────────────────────────────────

function AddInput({ placeholder, onAdd, disabled, compact }: { placeholder: string; onAdd: (text: string) => void; disabled?: boolean; compact?: boolean }) {
  const [value, setValue] = useState('');
  const submit = () => {
    const t = value.trim();
    if (!t) return;
    onAdd(t);
    setValue('');
  };
  return (
    <div
      className={`flex items-center gap-2 rounded-lg ${compact ? 'px-2 py-1' : 'px-3 py-2'}`}
      style={{ background: 'var(--surface-2)', border: '1px dashed var(--border-default)', opacity: disabled ? 0.5 : 1 }}
    >
      <Plus className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} style={{ color: 'var(--text-tertiary)' }} />
      <input
        value={value}
        disabled={disabled}
        maxLength={YEAR_TEXT_MAX}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        }}
        className={`flex-1 bg-transparent outline-none ${compact ? 'text-xs' : 'text-sm'}`}
        style={{ color: 'var(--text-primary)' }}
        aria-label={placeholder}
      />
      {value.trim() && (
        <button
          onClick={submit}
          className="text-[11px] font-medium px-2 py-0.5 rounded-md"
          style={{ background: 'var(--accent)', color: '#fff' }}
        >
          Add
        </button>
      )}
    </div>
  );
}

// ── Milestone row ──────────────────────────────────────────────────────────────

function MilestoneRow({
  m,
  editing,
  onStartEdit,
  onStopEdit,
  onToggle,
  onRename,
  onDelete,
}: {
  m: YearMilestone;
  editing: boolean;
  onStartEdit: () => void;
  onStopEdit: () => void;
  onToggle: () => void;
  onRename: (text: string) => void;
  onDelete: () => void;
}) {
  return (
    <li className="group/ms flex items-center gap-2.5 py-1.5" data-milestone-id={m.id}>
      <button
        onClick={onToggle}
        className="shrink-0 w-4 h-4 rounded-[5px] flex items-center justify-center transition-colors"
        style={
          m.done
            ? { background: 'var(--accent)', border: '1px solid var(--accent)' }
            : { background: 'transparent', border: '1.5px solid var(--border-strong, var(--border-default))' }
        }
        aria-pressed={m.done}
        aria-label={m.done ? 'Mark milestone incomplete' : 'Mark milestone complete'}
      >
        {m.done && <Check className="w-3 h-3" style={{ color: '#fff' }} strokeWidth={3} />}
      </button>
      <div className="flex-1 min-w-0 text-sm" style={{ color: m.done ? 'var(--text-tertiary)' : 'var(--text-secondary)' }}>
        {editing ? (
          <InlineEdit initial={m.text} onCommit={(t) => { onRename(t); onStopEdit(); }} onCancel={onStopEdit} className="text-sm" />
        ) : (
          <button onClick={onStartEdit} className={`text-left w-full truncate ${m.done ? 'line-through' : ''}`} title="Click to edit">
            {m.text}
          </button>
        )}
      </div>
      {!editing && (
        <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover/ms:opacity-100 focus-within:opacity-100 transition-opacity">
          <button onClick={onStartEdit} className="p-1 rounded-md hover:bg-[var(--surface-3)]" style={{ color: 'var(--text-tertiary)' }} aria-label="Edit milestone">
            <Pencil className="w-3 h-3" />
          </button>
          <button onClick={onDelete} className="p-1 rounded-md hover:bg-[var(--surface-3)]" style={{ color: 'var(--text-tertiary)' }} aria-label="Delete milestone">
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}
    </li>
  );
}

// ── Goal row ───────────────────────────────────────────────────────────────────

function GoalRow({
  goal,
  expanded,
  editingId,
  setEditingId,
  onToggleExpand,
  onToggleDone,
  onRename,
  onDelete,
  onAddMilestone,
  onToggleMilestone,
  onRenameMilestone,
  onDeleteMilestone,
}: {
  goal: YearGoal;
  expanded: boolean;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  onToggleExpand: () => void;
  onToggleDone: () => void;
  onRename: (text: string) => void;
  onDelete: () => void;
  onAddMilestone: (text: string) => void;
  onToggleMilestone: (id: string) => void;
  onRenameMilestone: (id: string, text: string) => void;
  onDeleteMilestone: (id: string) => void;
}) {
  const total = goal.milestones.length;
  const doneCount = goal.milestones.filter((m) => m.done).length;
  const editing = editingId === goal.id;
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <li
      className="rounded-xl transition-colors"
      style={{ background: expanded ? 'var(--surface-2)' : 'transparent', border: `1px solid ${expanded ? 'var(--border-default)' : 'transparent'}` }}
      data-goal-id={goal.id}
      data-expanded={expanded}
    >
      <div className="group/goal flex items-center gap-3 px-2 py-2">
        <button
          onClick={onToggleDone}
          className="shrink-0 transition-transform active:scale-95"
          aria-pressed={goal.done}
          aria-label={goal.done ? 'Mark goal not done' : 'Mark goal done'}
        >
          {goal.done ? (
            <CheckCircle2 className="w-5 h-5" style={{ color: 'var(--accent)' }} />
          ) : (
            <Circle className="w-5 h-5" style={{ color: 'var(--text-tertiary)' }} />
          )}
        </button>

        <div className="flex-1 min-w-0">
          {editing ? (
            <InlineEdit initial={goal.text} onCommit={(t) => { onRename(t); setEditingId(null); }} onCancel={() => setEditingId(null)} className="text-[15px]" />
          ) : (
            <button
              onClick={onToggleExpand}
              className="text-left w-full text-[15px] leading-snug"
              style={{ color: goal.done ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: goal.done ? 'line-through' : 'none' }}
              aria-expanded={expanded}
            >
              {goal.text}
            </button>
          )}
        </div>

        {total > 0 && !editing && (
          <button
            onClick={onToggleExpand}
            className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums"
            style={{
              background: doneCount === total ? 'var(--accent)' : 'var(--surface-3)',
              color: doneCount === total ? '#fff' : 'var(--text-secondary)',
            }}
            title={`${doneCount} of ${total} milestones done`}
          >
            <Flag className="w-3 h-3" /> {doneCount}/{total}
          </button>
        )}

        {!editing && (
          <div className={`flex items-center gap-0.5 shrink-0 transition-opacity ${expanded ? 'opacity-100' : 'opacity-0 group-hover/goal:opacity-100 focus-within:opacity-100'}`}>
            <button onClick={() => setEditingId(goal.id)} className="p-1.5 rounded-md hover:bg-[var(--surface-3)]" style={{ color: 'var(--text-tertiary)' }} aria-label="Edit goal">
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button onClick={onDelete} className="p-1.5 rounded-md hover:bg-[var(--surface-3)]" style={{ color: 'var(--text-tertiary)' }} aria-label="Delete goal">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button onClick={onToggleExpand} className="shrink-0 p-1 rounded-md" style={{ color: 'var(--text-tertiary)' }} aria-label={expanded ? 'Collapse' : 'Expand'} aria-expanded={expanded}>
          <Chevron className="w-4 h-4" />
        </button>
      </div>

      {expanded && (
        <div className="pl-10 pr-3 pb-3">
          {total > 0 && (
            <div className="h-1 rounded-full overflow-hidden mb-2" style={{ background: 'var(--surface-3)' }}>
              <div className="h-full rounded-full transition-all" style={{ width: `${Math.round((doneCount / total) * 100)}%`, background: 'var(--accent)' }} />
            </div>
          )}
          <p className="text-[10px] uppercase tracking-[0.16em] mb-1" style={{ color: 'var(--text-tertiary)' }}>
            Milestones
          </p>
          {total === 0 && (
            <p className="text-xs mb-2" style={{ color: 'var(--text-tertiary)' }}>
              Break this goal into steps you can check off.
            </p>
          )}
          <ul className="m-0 p-0 list-none">
            {goal.milestones.map((m) => (
              <MilestoneRow
                key={m.id}
                m={m}
                editing={editingId === m.id}
                onStartEdit={() => setEditingId(m.id)}
                onStopEdit={() => setEditingId(null)}
                onToggle={() => onToggleMilestone(m.id)}
                onRename={(t) => onRenameMilestone(m.id, t)}
                onDelete={() => onDeleteMilestone(m.id)}
              />
            ))}
          </ul>
          <div className="mt-2">
            <AddInput placeholder="Add a milestone…" onAdd={onAddMilestone} disabled={total >= YEAR_MILESTONES_CAP} compact />
          </div>
        </div>
      )}
    </li>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function YearList() {
  const [data, setData] = useState<YearListData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ section: YearSectionId; goal: YearGoal } | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/goals/year-list');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to load');
      setData(json.data as YearListData);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load 2027 list');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Mirror of `data` for synchronous reads inside event handlers (keeps the fetch out of the state updater).
  const dataRef = useRef<YearListData | null>(null);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  /** Apply an edit optimistically, then persist the whole document (saves are serialised). */
  const mutate = useCallback(
    (fn: (d: YearListData) => YearListData) => {
      const prev = dataRef.current;
      if (!prev) return;
      const next = fn(prev);
      dataRef.current = next;
      setData(next);
      saveChain.current = saveChain.current.then(async () => {
        setSaving(true);
        try {
          const res = await fetch('/api/goals/year-list', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ floor: next.floor, goals: next.goals }),
          });
          const json = await res.json();
          if (!json.success) throw new Error(json.error || 'Save failed');
          setError(null);
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Save failed');
          void load(); // fall back to what the server has
        } finally {
          setSaving(false);
        }
      });
    },
    [load],
  );

  const updateSection = (section: YearSectionId, fn: (rows: YearGoal[]) => YearGoal[]) =>
    mutate((d) => ({ ...d, [section]: fn(d[section]) }));

  const updateGoal = (section: YearSectionId, id: string, fn: (g: YearGoal) => YearGoal) =>
    updateSection(section, (rows) => rows.map((g) => (g.id === id ? fn(g) : g)));

  const toggleExpand = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (loading) {
    return (
      <div className="flex items-center justify-center" style={{ minHeight: 360 }}>
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--text-tertiary)' }} />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl p-6 text-sm" style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)', color: 'var(--text-secondary)' }}>
        {error ?? 'Could not load the 2027 list.'}{' '}
        <button onClick={() => { setLoading(true); void load(); }} className="underline" style={{ color: 'var(--accent)' }}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Click a goal to expand it and add milestones. Hover a row to edit or delete it.
        </p>
        <span className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: error ? 'var(--negative)' : 'var(--text-tertiary)' }}>
          {saving && <Loader2 className="w-3 h-3 animate-spin" />}
          {error ? error : saving ? 'Saving…' : 'Saved'}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {YEAR_SECTIONS.map(({ id: section, title, blurb }) => {
          const rows = data[section];
          const doneCount = rows.filter((g) => g.done).length;
          return (
            <section
              key={section}
              className="rounded-2xl p-4 sm:p-5"
              style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)' }}
              data-section={section}
            >
              <header className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {title}
                  </h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                    {blurb}
                  </p>
                </div>
                <span
                  className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums"
                  style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' }}
                >
                  {doneCount}/{rows.length} done
                </span>
              </header>

              {rows.length === 0 ? (
                <p className="text-sm py-6 text-center" style={{ color: 'var(--text-tertiary)' }}>
                  Nothing here yet. Add your first one below.
                </p>
              ) : (
                <ul className="m-0 p-0 list-none flex flex-col gap-0.5">
                  {rows.map((goal) => (
                    <GoalRow
                      key={goal.id}
                      goal={goal}
                      expanded={expanded.has(goal.id)}
                      editingId={editingId}
                      setEditingId={setEditingId}
                      onToggleExpand={() => toggleExpand(goal.id)}
                      onToggleDone={() =>
                        updateGoal(section, goal.id, (g) => (g.done ? { ...g, done: false, doneAt: undefined } : { ...g, done: true, doneAt: nowIso() }))
                      }
                      onRename={(text) => updateGoal(section, goal.id, (g) => ({ ...g, text }))}
                      onDelete={() => setConfirm({ section, goal })}
                      onAddMilestone={(text) => {
                        updateGoal(section, goal.id, (g) => ({ ...g, milestones: [...g.milestones, { id: uid(), text, done: false }] }));
                        setExpanded((s) => new Set(s).add(goal.id));
                      }}
                      onToggleMilestone={(mid) =>
                        updateGoal(section, goal.id, (g) => ({
                          ...g,
                          milestones: g.milestones.map((m) => (m.id === mid ? (m.done ? { ...m, done: false, doneAt: undefined } : { ...m, done: true, doneAt: nowIso() }) : m)),
                        }))
                      }
                      onRenameMilestone={(mid, text) =>
                        updateGoal(section, goal.id, (g) => ({ ...g, milestones: g.milestones.map((m) => (m.id === mid ? { ...m, text } : m)) }))
                      }
                      onDeleteMilestone={(mid) => updateGoal(section, goal.id, (g) => ({ ...g, milestones: g.milestones.filter((m) => m.id !== mid) }))}
                    />
                  ))}
                </ul>
              )}

              <div className="mt-3">
                <AddInput
                  placeholder={section === 'floor' ? 'Add a daily non-negotiable…' : 'Add a 2027 goal…'}
                  disabled={rows.length >= YEAR_GOALS_CAP}
                  onAdd={(text) => updateSection(section, (rows) => [...rows, { id: uid(), text, done: false, milestones: [], createdAt: '' }])}
                />
              </div>
            </section>
          );
        })}
      </div>

      {confirm && (
        <ConfirmDialog
          title="Delete this goal?"
          message={`"${confirm.goal.text}" and its ${confirm.goal.milestones.length} milestone${confirm.goal.milestones.length === 1 ? '' : 's'} will be removed.`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const { section, goal } = confirm;
            updateSection(section, (rows) => rows.filter((g) => g.id !== goal.id));
            setConfirm(null);
          }}
        />
      )}
    </div>
  );
}
