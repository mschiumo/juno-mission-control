'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Target, Plus, LayoutGrid, Images, BarChart3, BookOpen, Loader2 } from 'lucide-react';
import type { ActionItem, ActivityEvent, Category, Goal, GoalsData, Phase } from '@/lib/goals/types';
import GoalGrid, { type GoalFilter } from './goals/GoalGrid';
import VisionBoard from './goals/VisionBoard';
import ReadingList from './goals/ReadingList';
import GoalInsights from './goals/GoalInsights';
import GoalActivityFeed from './goals/GoalActivityFeed';
import { GoalEditModal, AgentModal, ConfirmDialog, Toast, type GoalFormValue, type ToastState } from './goals/GoalModals';
import { allGoals } from './goals/shared';

type View = 'goals' | 'vision' | 'reading' | 'insights';

const VIEWS: { id: View; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'goals', label: 'Goals', icon: LayoutGrid },
  { id: 'vision', label: 'Vision Board', icon: Images },
  { id: 'reading', label: 'Reading', icon: BookOpen },
  { id: 'insights', label: 'Insights', icon: BarChart3 },
];

const FILTERS: GoalFilter[] = ['all', 'weekly', 'yearly', 'collaborative'];
const EMPTY: GoalsData = { yearly: [], weekly: [], daily: [], collaborative: [] };
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const clone = (g: GoalsData): GoalsData => JSON.parse(JSON.stringify(g));

export default function GoalsCard() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [goals, setGoals] = useState<GoalsData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>('goals');
  const [filter, setFilter] = useState<GoalFilter>('all');
  const [hideDone, setHideDone] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [editState, setEditState] = useState<{ mode: 'create' | 'edit'; goal?: Goal; category?: Category; parentId?: string } | null>(null);
  const [agentGoalId, setAgentGoalId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Goal | null>(null);
  const [toast, setToast] = useState<(ToastState & { deletedGoal?: Goal }) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);

  // ── URL <-> state sync ──────────────────────────────────────────────────────
  useEffect(() => {
    const v = searchParams.get('goalView');
    if (v === 'goals' || v === 'vision' || v === 'reading' || v === 'insights') setView(v);
    else if (v === 'board' || v === 'focus') setView('goals'); // legacy links
    const t = searchParams.get('goalTab');
    if (t && (FILTERS as string[]).includes(t)) setFilter(t as GoalFilter);
    const g = searchParams.get('goal');
    if (g) setExpandedId(g);
  }, [searchParams]);

  const setParams = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) params.delete(k);
      else params.set(k, v);
    }
    router.replace(`?${params.toString()}`, { scroll: false });
  };
  const changeView = (v: View) => {
    setView(v);
    setParams({ goalView: v });
  };
  const changeFilter = (f: GoalFilter) => {
    setFilter(f);
    setParams({ goalTab: f });
  };
  const toggleExpand = (id: string) => {
    const next = expandedId === id ? null : id;
    setExpandedId(next);
    setParams({ goal: next });
  };
  /** Jump to a goal's card (used by the edit / agent modals' "milestones" links). */
  const revealGoal = (goal: Goal) => {
    if (view !== 'goals') setView('goals');
    if (filter !== 'all' && filter !== goal.category) setFilter('all');
    setExpandedId(goal.id);
    setParams({ goalView: 'goals', goalTab: filter !== 'all' && filter !== goal.category ? 'all' : filter, goal: goal.id });
  };

  // ── Toast ────────────────────────────────────────────────────────────────────
  const showToast = useCallback((message: string, type: ToastState['type'] = 'success', deletedGoal?: Goal) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ message, type, deletedGoal });
    // Undo toasts (e.g. "Goal deleted") linger longer so there's time to click
    // Undo, but still auto-dismiss; other toasts clear quickly.
    toastTimer.current = setTimeout(() => setToast(null), type === 'undo' ? 10000 : 4000);
  }, []);
  const dismissToast = useCallback(() => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // ── Data ─────────────────────────────────────────────────────────────────────
  const fetchGoals = useCallback(async () => {
    try {
      const res = await fetch('/api/goals');
      const data = await res.json();
      if (data.success) setGoals(data.data);
    } catch (e) {
      console.error('Failed to fetch goals:', e);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    fetchGoals();
  }, [fetchGoals]);

  const fetchActivity = useCallback(async () => {
    try {
      const res = await fetch('/api/goals/activity');
      const data = await res.json();
      if (data.success) setActivity(data.events ?? []);
    } catch (e) {
      console.error('Failed to fetch activity:', e);
    } finally {
      setActivityLoading(false);
    }
  }, []);
  useEffect(() => {
    fetchActivity();
  }, [fetchActivity]);

  // ── Mutations ──────────────────────────────────────────────────────────────────
  const handleEditSubmit = async (value: GoalFormValue) => {
    const editing = editState?.mode === 'edit' ? editState.goal : undefined;
    try {
      const res = editing
        ? await fetch('/api/goals', {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify({
              goalId: editing.id,
              category: editing.category,
              title: value.title,
              notes: value.notes ?? '',
              dueDate: value.dueDate ?? '',
              priority: value.priority ?? null,
              recurrence: value.recurrence,
              target: value.target ?? null,
              ...(editing.category === 'weekly' ? { parentId: value.parentId ?? null } : {}),
            }),
          })
        : await fetch('/api/goals', {
            method: 'PUT',
            headers: JSON_HEADERS,
            body: JSON.stringify({
              title: value.title,
              category: value.category,
              notes: value.notes,
              dueDate: value.dueDate,
              priority: value.priority,
              recurrence: value.recurrence,
              target: value.target ?? undefined,
              parentId: value.category === 'weekly' ? value.parentId ?? undefined : undefined,
            }),
          });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
        setEditState(null);
        showToast(editing ? 'Saved' : 'Goal created');
      } else {
        showToast(editing ? 'Failed to save' : 'Failed to create goal', 'error');
      }
    } catch {
      showToast('Something went wrong', 'error');
    }
  };

  const moveGoalPhase = async (goal: Goal, phase: Phase) => {
    const snapshot = goals;
    const updated = clone(goals);
    const arr = updated[goal.category];
    const idx = arr.findIndex((g) => g.id === goal.id);
    if (idx > -1) {
      arr[idx].phase = phase;
      setGoals(updated);
    }
    try {
      const res = await fetch('/api/goals', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ goalId: goal.id, newPhase: phase, category: goal.category }),
      });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
        if (phase === 'achieved') showToast('Goal completed 🎉');
      } else {
        setGoals(snapshot);
        showToast('Failed to update', 'error');
      }
    } catch {
      setGoals(snapshot);
      showToast('Failed to update', 'error');
    }
  };

  const advance = (goal: Goal) => moveGoalPhase(goal, goal.phase === 'not-started' ? 'in-progress' : 'achieved');
  const revert = (goal: Goal) => moveGoalPhase(goal, goal.phase === 'achieved' ? 'in-progress' : 'not-started');

  const executeDelete = async (goal: Goal) => {
    setDeleteConfirm(null);
    if (expandedId === goal.id) {
      setExpandedId(null);
      setParams({ goal: null });
    }
    const snapshot = goals;
    const updated = clone(goals);
    updated[goal.category] = updated[goal.category].filter((g) => g.id !== goal.id);
    setGoals(updated);
    showToast('Goal deleted', 'undo', goal);
    try {
      const res = await fetch(`/api/goals?goalId=${goal.id}&category=${goal.category}`, { method: 'DELETE' });
      if (!res.ok) {
        setGoals(snapshot);
        showToast('Failed to delete', 'error');
      }
    } catch {
      setGoals(snapshot);
      showToast('Failed to delete', 'error');
    }
  };

  const undoDelete = async () => {
    const g = toast?.deletedGoal;
    if (!g) return;
    dismissToast();
    try {
      const res = await fetch('/api/goals', {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          title: g.title,
          category: g.category,
          notes: g.notes,
          phase: g.phase,
          actionItems: g.actionItems,
          dueDate: g.dueDate,
          priority: g.priority,
          target: g.target,
          recurrence: g.recurrence,
          source: g.source,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
        showToast('Goal restored');
      } else {
        fetchGoals();
        showToast('Failed to restore', 'error');
      }
    } catch {
      fetchGoals();
      showToast('Failed to restore', 'error');
    }
  };

  // ── Manual order (drag and drop) ─────────────────────────────────────────────
  const reorderGoals = async (category: Category, orderedIds: string[]) => {
    const snapshot = goals;
    const updated = clone(goals);
    const rank = new Map(orderedIds.map((id, i) => [id, i]));
    updated[category] = updated[category]
      .map((g) => ({ ...g, order: rank.has(g.id) ? rank.get(g.id)! : g.order ?? 0 }))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    setGoals(updated);
    try {
      const res = await fetch('/api/goals', {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify({ reorder: true, category, orderedIds }),
      });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
      } else {
        setGoals(snapshot);
        showToast('Failed to save order', 'error');
      }
    } catch {
      setGoals(snapshot);
      showToast('Failed to save order', 'error');
    }
  };

  // ── Steps / milestones (action items) ────────────────────────────────────────
  const persistActionItems = async (goal: Goal, items: ActionItem[]) => {
    const snapshot = goals;
    const updated = clone(goals);
    const arr = updated[goal.category];
    const idx = arr.findIndex((g) => g.id === goal.id);
    if (idx > -1) {
      arr[idx].actionItems = items;
      setGoals(updated);
    }
    try {
      const res = await fetch('/api/goals', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ goalId: goal.id, category: goal.category, actionItems: items }),
      });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
      } else {
        setGoals(snapshot);
        showToast('Failed to update steps', 'error');
      }
    } catch {
      setGoals(snapshot);
      showToast('Failed to update steps', 'error');
    }
  };
  const addMilestone = (goal: Goal, text: string) =>
    persistActionItems(goal, [
      ...(goal.actionItems ?? []),
      { id: `ai-${Date.now()}`, text, status: 'pending', createdAt: new Date().toISOString() },
    ]);
  const toggleMilestone = (goal: Goal, item: ActionItem) => {
    const next: ActionItem['status'] =
      item.status === 'pending' ? 'in-progress' : item.status === 'in-progress' ? 'completed' : 'pending';
    persistActionItems(goal, (goal.actionItems ?? []).map((i) => (i.id === item.id ? { ...i, status: next } : i)));
  };
  const deleteMilestone = (goal: Goal, id: string) =>
    persistActionItems(goal, (goal.actionItems ?? []).filter((i) => i.id !== id));
  /** Turn a yearly goal's step into this week's goal, linked to both. */
  const promoteMilestone = async (goal: Goal, item: ActionItem) => {
    try {
      const res = await fetch('/api/goals', {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ title: item.text, category: 'weekly', phase: 'in-progress', recurrence: 'none', parentId: goal.id, milestoneId: item.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Failed to add weekly goal');
      setGoals(data.data);
      showToast('Added to this week');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to add weekly goal', 'error');
    }
  };

  // ── Claude agent handoff ─────────────────────────────────────────────────────
  const agentGoal = agentGoalId ? allGoals(goals).find((g) => g.id === agentGoalId) ?? null : null;

  const setAssignee = async (goal: Goal, assignee: 'me' | 'agent') => {
    const snapshot = goals;
    const updated = clone(goals);
    const arr = updated[goal.category];
    const idx = arr.findIndex((g) => g.id === goal.id);
    if (idx > -1) {
      arr[idx].assignee = assignee === 'agent' ? 'agent' : undefined;
      if (assignee === 'agent') arr[idx].agentStatus = arr[idx].agentStatus ?? 'queued';
      else delete arr[idx].agentStatus;
      setGoals(updated);
    }
    try {
      const res = await fetch('/api/goals', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ goalId: goal.id, category: goal.category, assignee }),
      });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
        fetchActivity();
        showToast(assignee === 'agent' ? 'Handed off to Claude' : 'Task recalled');
      } else {
        setGoals(snapshot);
        showToast('Failed to update', 'error');
      }
    } catch {
      setGoals(snapshot);
      showToast('Failed to update', 'error');
    }
  };
  const handoffToAgent = (goal: Goal) => setAssignee(goal, 'agent');
  const recallFromAgent = (goal: Goal) => setAssignee(goal, 'me');

  const answerHelp = async (goal: Goal, text: string) => {
    try {
      const res = await fetch('/api/goals', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ goalId: goal.id, category: goal.category, helpAnswer: text }),
      });
      if (res.ok) {
        const data = await res.json();
        setGoals(data.data);
        fetchActivity();
        showToast('Reply sent to Claude');
      } else {
        showToast('Failed to send reply', 'error');
      }
    } catch {
      showToast('Failed to send reply', 'error');
    }
  };

  // Collaborative goals awaiting a reply from the owner.
  const helpGoals = goals.collaborative.filter((g) => g.helpRequest && !g.helpRequest.answer);
  // Deliverables Claude (or the owner) attached, flattened for the feed.
  const resources = goals.collaborative.flatMap((g) =>
    (g.resources ?? []).map((r) => ({ goalId: g.id, goalTitle: g.title, resource: r })),
  );

  // Poll for agent progress (and external changes) while idle. Paused while a
  // modal is open so it can't disrupt a form mid-edit.
  const idle = !editState && !deleteConfirm;
  useEffect(() => {
    if (!idle) return;
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchGoals();
        fetchActivity();
      }
    }, 15000);
    return () => clearInterval(t);
  }, [idle, fetchGoals, fetchActivity]);

  // ── Render ──────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="card flex items-center justify-center" style={{ minHeight: 480 }}>
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--text-tertiary)' }} />
      </div>
    );
  }

  const openCreate = (category?: Category, parentId?: string) =>
    setEditState({ mode: 'create', category: category ?? (filter === 'all' ? 'weekly' : filter), parentId });

  return (
    <div className="card animate-fade-up">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg" style={{ background: 'var(--accent-dim)' }}>
            <Target className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          </div>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Goals
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="flex items-center gap-0.5 p-0.5 rounded-lg"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}
          >
            {VIEWS.map((v) => {
              const active = view === v.id;
              return (
                <button
                  key={v.id}
                  onClick={() => changeView(v.id)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors"
                  style={{
                    background: active ? 'var(--accent)' : 'transparent',
                    color: active ? '#fff' : 'var(--text-secondary)',
                  }}
                >
                  <v.icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{v.label}</span>
                </button>
              );
            })}
          </div>
          {view === 'goals' && (
            <button
              onClick={() => openCreate()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
              style={{ background: 'var(--accent)', color: '#fff' }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Add Goal</span>
            </button>
          )}
        </div>
      </div>

      {/* Active view */}
      {view === 'goals' && (
        <>
          <GoalGrid
            goals={goals}
            filter={filter}
            onFilterChange={changeFilter}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            hideDone={hideDone}
            onHideDoneChange={setHideDone}
            expandedId={expandedId}
            onToggleExpand={toggleExpand}
            onAdd={openCreate}
            onReorder={reorderGoals}
            onRevealGoal={revealGoal}
            onEdit={(g) => setEditState({ mode: 'edit', goal: g })}
            onAdvance={advance}
            onRevert={revert}
            onDelete={(g) => setDeleteConfirm(g)}
            onAddMilestone={addMilestone}
            onToggleMilestone={toggleMilestone}
            onDeleteMilestone={deleteMilestone}
            onPromoteMilestone={promoteMilestone}
            onOpenAgent={(g) => setAgentGoalId(g.id)}
            onAnswerHelp={answerHelp}
          />
          {filter === 'collaborative' && (
            <GoalActivityFeed events={activity} helpGoals={helpGoals} resources={resources} onAnswer={answerHelp} loading={activityLoading} />
          )}
        </>
      )}
      {view === 'vision' && <VisionBoard showToast={showToast} />}
      {view === 'reading' && <ReadingList showToast={showToast} />}
      {view === 'insights' && <GoalInsights goals={goals} onRevealGoal={revealGoal} />}

      {/* Modals */}
      {editState && (
        <GoalEditModal
          mode={editState.mode}
          goal={editState.goal}
          defaultCategory={editState.category ?? 'weekly'}
          defaultParentId={editState.parentId}
          yearlyGoals={goals.yearly}
          onClose={() => setEditState(null)}
          onSubmit={handleEditSubmit}
          onOpenMilestones={(g) => {
            setEditState(null);
            revealGoal(g);
          }}
          onOpenAgent={(g) => {
            setEditState(null);
            setAgentGoalId(g.id);
          }}
        />
      )}
      {agentGoal && (
        <AgentModal
          goal={agentGoal}
          onClose={() => setAgentGoalId(null)}
          onHandoff={handoffToAgent}
          onRecall={recallFromAgent}
          onOpenMilestones={(g) => {
            setAgentGoalId(null);
            revealGoal(g);
          }}
        />
      )}
      {deleteConfirm && (
        <ConfirmDialog
          title="Delete goal?"
          message={`“${deleteConfirm.title}” will be deleted. You can undo right after.`}
          onConfirm={() => executeDelete(deleteConfirm)}
          onCancel={() => setDeleteConfirm(null)}
        />
      )}
      {toast && <Toast toast={toast} onUndo={undoDelete} onDismiss={dismissToast} />}
    </div>
  );
}
