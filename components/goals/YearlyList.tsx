'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRight, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Flag, GripVertical, Loader2, Plus } from 'lucide-react';
import type { ActionItem, Goal, GoalsData, Phase } from '@/lib/goals/types';
import { sortGoals } from './shared';

/**
 * 2027 Goals as a plain bulleted list (Vision Board sub-tab). Reads the same
 * Yearly goals as the Goals tab — one source of truth — and lets you tick a
 * goal or a milestone and add milestones. Renaming, adding or deleting goals
 * happens in the Goals tab ("Open in Goals").
 */

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const GROUPS: { phase: Phase; label: string }[] = [
  { phase: 'in-progress', label: 'In progress' },
  { phase: 'not-started', label: 'Backlog' },
  { phase: 'achieved', label: 'Done' },
];

function Row({
  goal,
  expanded,
  onToggleExpand,
  onToggleDone,
  onToggleMilestone,
  onAddMilestone,
  onOpen,
}: {
  goal: Goal;
  expanded: boolean;
  onToggleExpand: () => void;
  onToggleDone: () => void;
  onToggleMilestone: (item: ActionItem) => void;
  onAddMilestone: (text: string) => void;
  onOpen: () => void;
}) {
  const [text, setText] = useState('');
  const items = goal.actionItems ?? [];
  const done = goal.phase === 'achieved';
  const doneCount = items.filter((i) => i.status === 'completed').length;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: goal.id, disabled: expanded });
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onAddMilestone(t);
    setText('');
  };

  return (
    <li
      ref={setNodeRef}
      className="rounded-xl transition-colors"
      style={{
        background: expanded ? 'var(--surface-2)' : 'transparent',
        border: `1px solid ${expanded ? 'var(--border-default)' : 'transparent'}`,
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : 1,
        position: 'relative',
        zIndex: isDragging ? 20 : undefined,
      }}
      data-goal-id={goal.id}
      data-expanded={expanded}
    >
      <div className="flex items-center gap-3 px-2 py-2">
        <button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          disabled={expanded}
          className="shrink-0 -ml-1 p-0.5 rounded cursor-grab active:cursor-grabbing touch-none opacity-40 hover:opacity-100 focus:opacity-100 disabled:opacity-0 transition-opacity"
          style={{ color: 'var(--text-tertiary)' }}
          aria-label="Drag to reorder"
          title="Drag to reorder"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </button>
        <button onClick={onToggleDone} className="shrink-0 active:scale-95 transition-transform" aria-pressed={done} aria-label={done ? 'Reopen goal' : 'Mark goal done'}>
          {done ? <CheckCircle2 className="w-5 h-5" style={{ color: 'var(--accent)' }} /> : <Circle className="w-5 h-5" style={{ color: 'var(--text-tertiary)' }} />}
        </button>
        <button
          onClick={onToggleExpand}
          className="flex-1 min-w-0 text-left text-[15px] leading-snug"
          style={{ color: done ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: done ? 'line-through' : 'none' }}
          aria-expanded={expanded}
        >
          {goal.title}
        </button>
        {items.length > 0 && (
          <button
            onClick={onToggleExpand}
            className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums"
            style={{ background: doneCount === items.length ? 'var(--accent)' : 'var(--surface-3)', color: doneCount === items.length ? '#fff' : 'var(--text-secondary)' }}
            title={`${doneCount} of ${items.length} milestones done`}
          >
            <Flag className="w-3 h-3" /> {doneCount}/{items.length}
          </button>
        )}
        <button onClick={onToggleExpand} className="shrink-0 p-1 rounded-md" style={{ color: 'var(--text-tertiary)' }} aria-label={expanded ? 'Collapse' : 'Expand'} aria-expanded={expanded}>
          <Chevron className="w-4 h-4" />
        </button>
      </div>

      {expanded && (
        <div className="pl-10 pr-3 pb-3">
          {items.length > 0 && (
            <div className="h-1 rounded-full overflow-hidden mb-2" style={{ background: 'var(--surface-3)' }}>
              <div className="h-full rounded-full transition-all" style={{ width: `${Math.round((doneCount / items.length) * 100)}%`, background: 'var(--accent)' }} />
            </div>
          )}
          <div className="flex items-center justify-between mb-1">
            <p className="text-[10px] uppercase tracking-[0.16em]" style={{ color: 'var(--text-tertiary)' }}>
              Milestones
            </p>
            <button onClick={onOpen} className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: 'var(--accent-light)' }}>
              Open in Goals <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          {items.length === 0 && (
            <p className="text-xs mb-2" style={{ color: 'var(--text-tertiary)' }}>
              No milestones yet.
            </p>
          )}
          <ul className="m-0 p-0 list-none">
            {items.map((m) => {
              const mdone = m.status === 'completed';
              return (
                <li key={m.id} className="flex items-center gap-2.5 py-1.5" data-milestone-id={m.id}>
                  <button
                    onClick={() => onToggleMilestone(m)}
                    className="shrink-0 w-4 h-4 rounded-[5px] flex items-center justify-center transition-colors"
                    style={mdone ? { background: 'var(--accent)', border: '1px solid var(--accent)' } : { border: '1.5px solid var(--border-strong, var(--border-default))' }}
                    aria-pressed={mdone}
                    aria-label={mdone ? 'Mark milestone incomplete' : 'Mark milestone complete'}
                  >
                    {mdone && <Check className="w-3 h-3" style={{ color: '#fff' }} strokeWidth={3} />}
                  </button>
                  <span className={`flex-1 min-w-0 text-sm ${mdone ? 'line-through' : ''}`} style={{ color: mdone ? 'var(--text-tertiary)' : 'var(--text-secondary)' }}>
                    {m.text}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex items-center gap-2 rounded-lg px-2 py-1" style={{ background: 'var(--surface-2)', border: '1px dashed var(--border-default)' }}>
            <Plus className="w-3.5 h-3.5" style={{ color: 'var(--text-tertiary)' }} />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="Add a milestone…"
              className="flex-1 bg-transparent outline-none text-xs"
              style={{ color: 'var(--text-primary)' }}
              aria-label="Add a milestone"
            />
            {text.trim() && (
              <button onClick={submit} className="text-[11px] font-medium px-2 py-0.5 rounded-md" style={{ background: 'var(--accent)', color: '#fff' }}>
                Add
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export default function YearlyList({ showToast }: { showToast: (message: string, type?: 'success' | 'error') => void }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [yearly, setYearly] = useState<Goal[] | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/goals');
      const json = await res.json();
      if (json.success) setYearly((json.data as GoalsData).yearly);
      else throw new Error(json.error || 'Failed to load goals');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to load goals', 'error');
      setYearly((y) => y ?? []);
    }
  }, [showToast]);
  useEffect(() => {
    void load();
  }, [load]);

  /** POST a partial update for one yearly goal; the API returns the whole document. */
  const patch = async (goal: Goal, body: Record<string, unknown>, optimistic: (g: Goal) => Goal) => {
    const prev = yearly;
    setYearly((list) => list?.map((g) => (g.id === goal.id ? optimistic(g) : g)) ?? list);
    try {
      const res = await fetch('/api/goals', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ goalId: goal.id, category: 'yearly', ...body }) });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Save failed');
      setYearly((json.data as GoalsData).yearly);
    } catch (e) {
      setYearly(prev);
      showToast(e instanceof Error ? e.message : 'Save failed', 'error');
    }
  };

  const toggleDone = (goal: Goal) => {
    const newPhase: Phase = goal.phase === 'achieved' ? 'in-progress' : 'achieved';
    void patch(goal, { newPhase }, (g) => ({ ...g, phase: newPhase }));
  };
  const toggleMilestone = (goal: Goal, item: ActionItem) => {
    const items = (goal.actionItems ?? []).map((i) => (i.id === item.id ? { ...i, status: i.status === 'completed' ? ('pending' as const) : ('completed' as const) } : i));
    void patch(goal, { actionItems: items }, (g) => ({ ...g, actionItems: items }));
  };
  const addMilestone = (goal: Goal, text: string) => {
    const items: ActionItem[] = [...(goal.actionItems ?? []), { id: `ai-${Date.now()}`, text, status: 'pending', createdAt: new Date().toISOString() }];
    void patch(goal, { actionItems: items }, (g) => ({ ...g, actionItems: items }));
    setExpanded((s) => new Set(s).add(goal.id));
  };
  const openInGoals = (goal: Goal) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('goalView', 'goals');
    params.set('goalTab', 'yearly');
    params.set('goal', goal.id);
    params.delete('visionTab');
    router.replace(`?${params.toString()}`, { scroll: false });
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  /** Drop = move to the target's slot in the full saved Yearly order (shared with the Goals tab). */
  const onDragEnd = async (e: DragEndEvent) => {
    if (!yearly || !e.over || e.active.id === e.over.id) return;
    const full = sortGoals(yearly).map((g) => g.id);
    const from = full.indexOf(String(e.active.id));
    const to = full.indexOf(String(e.over.id));
    if (from === -1 || to === -1) return;
    const orderedIds = arrayMove(full, from, to);
    const prev = yearly;
    const rank = new Map(orderedIds.map((id, i) => [id, i]));
    setYearly(yearly.map((g) => ({ ...g, order: rank.get(g.id) ?? g.order ?? 0 })));
    try {
      const res = await fetch('/api/goals', { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ reorder: true, category: 'yearly', orderedIds }) });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to save order');
      setYearly((json.data as GoalsData).yearly);
    } catch (err) {
      setYearly(prev);
      showToast(err instanceof Error ? err.message : 'Failed to save order', 'error');
    }
  };
  const toggleExpand = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (yearly === null) {
    return (
      <div className="flex items-center justify-center" style={{ minHeight: 360 }}>
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--text-tertiary)' }} />
      </div>
    );
  }

  const sorted = sortGoals(yearly);
  const doneCount = sorted.filter((g) => g.phase === 'achieved').length;

  return (
    <section className="rounded-2xl p-4 sm:p-5 max-w-3xl" style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)' }} data-section="yearly-list">
      <header className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            2027 Goals
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
            Your yearly goals. Click one to see its milestones; edit titles in the Goals tab.
          </p>
        </div>
        <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums" style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' }}>
          {doneCount}/{sorted.length} done
        </span>
      </header>

      {sorted.length === 0 ? (
        <p className="text-sm py-6 text-center" style={{ color: 'var(--text-tertiary)' }}>
          No yearly goals yet — add them in the Goals tab.
        </p>
      ) : (
        GROUPS.map(({ phase, label }) => {
          const rows = sorted.filter((g) => g.phase === phase);
          if (rows.length === 0) return null;
          return (
            <div key={phase} className="mb-3 last:mb-0" data-group={phase}>
              <p className="text-[10px] uppercase tracking-[0.16em] px-2 mb-1" style={{ color: 'var(--text-tertiary)' }}>
                {label} · {rows.length}
              </p>
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={rows.map((g) => g.id)} strategy={verticalListSortingStrategy}>
                  <ul className="m-0 p-0 list-none flex flex-col gap-0.5">
                    {rows.map((goal) => (
                      <Row
                    key={goal.id}
                    goal={goal}
                    expanded={expanded.has(goal.id)}
                    onToggleExpand={() => toggleExpand(goal.id)}
                    onToggleDone={() => toggleDone(goal)}
                    onToggleMilestone={(item) => toggleMilestone(goal, item)}
                    onAddMilestone={(text) => addMilestone(goal, text)}
                    onOpen={() => openInGoals(goal)}
                  />
                ))}
                  </ul>
                </SortableContext>
              </DndContext>
            </div>
          );
        })
      )}
    </section>
  );
}
