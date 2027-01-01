'use client';

import React, { useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Plus,
  Search,
  X,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Check,
  Calendar,
  Repeat,
  Flame,
  Bot,
  ListChecks,
  Pencil,
  Trash2,
  Circle,
  CheckCircle,
  Loader2,
  Send,
  Paperclip,
  ExternalLink,
  HelpCircle,
  Eye,
  EyeOff,
  Target,
  Link2,
  ArrowUpRight,
  Inbox,
  GripVertical,
} from 'lucide-react';
import type { ActionItem, Category, Goal, GoalsData } from '@/lib/goals/types';
import {
  CATEGORY_ORDER,
  categoryLabels,
  categoryDescriptions,
  phaseAccent,
  phaseLabels,
  priorityMeta,
  recurrenceLabels,
  sourceMeta,
  agentStatusMeta,
  getDueStatus,
  milestoneProgress,
  targetProgress,
  getProgressStats,
  matchesSearch,
  sortGoals,
  timeAgo,
  childrenOf,
  parentOf,
} from './shared';

export type GoalFilter = Category | 'all';

export interface GoalGridProps {
  goals: GoalsData;
  filter: GoalFilter;
  onFilterChange: (f: GoalFilter) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  hideDone: boolean;
  onHideDoneChange: (v: boolean) => void;
  expandedId: string | null;
  onToggleExpand: (id: string) => void;
  onAdd: (category?: Category, parentId?: string) => void;
  /** Persist a manual order for one category (full ordered id list). */
  onReorder: (category: Category, orderedIds: string[]) => void;
  /** Jump to another goal's card, switching filter if needed. */
  onRevealGoal: (goal: Goal) => void;
  onEdit: (goal: Goal) => void;
  onAdvance: (goal: Goal) => void;
  onRevert: (goal: Goal) => void;
  onDelete: (goal: Goal) => void;
  onAddMilestone: (goal: Goal, text: string) => void;
  onToggleMilestone: (goal: Goal, item: ActionItem) => void;
  onDeleteMilestone: (goal: Goal, itemId: string) => void;
  /** Make a yearly goal's step this week's goal (linked both ways). */
  onPromoteMilestone: (goal: Goal, item: ActionItem) => void;
  onOpenAgent: (goal: Goal) => void;
  onAnswerHelp: (goal: Goal, text: string) => void;
}

const FILTERS: { id: GoalFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  ...CATEGORY_ORDER.map((c) => ({ id: c as GoalFilter, label: categoryLabels[c] })),
];

function ProgressBar({ pct, color, height = 4 }: { pct: number; color: string; height?: number }) {
  return (
    <div className="w-full rounded-full overflow-hidden" style={{ background: 'var(--surface-3)', height }}>
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function Chip({ children, color, bg, title }: { children: React.ReactNode; color: string; bg?: string; title?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap"
      style={{ background: bg ?? 'var(--surface-3)', color }}
      title={title}
    >
      {children}
    </span>
  );
}

/** Sort: open goals first (by saved order), achieved last. */
function orderForGrid(list: Goal[]): Goal[] {
  const sorted = sortGoals(list);
  return [...sorted.filter((g) => g.phase !== 'achieved'), ...sorted.filter((g) => g.phase === 'achieved')];
}

/** Not-started goals live in a collapsed Backlog under each section so the grid shows only live work. */
const isBacklog = (g: Goal) => g.phase === 'not-started';

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── Card ──────────────────────────────────────────────────────────────────────

interface CardProps extends Omit<GoalGridProps, 'filter' | 'onFilterChange' | 'searchQuery' | 'onSearchChange' | 'hideDone' | 'onHideDoneChange' | 'expandedId'> {
  goal: Goal;
  expanded: boolean;
}

/** One linked weekly goal as shown inside its yearly parent's "This week" block. */
function WeeklyRow({ child, onReveal }: { child: Goal; onReveal: () => void }) {
  const done = child.phase === 'achieved';
  const streak = child.streak?.current ?? 0;
  const tp = targetProgress(child);
  const mp = milestoneProgress(child);
  const pct = tp ? tp.pct : mp ? Math.round((mp.done / mp.total) * 100) : done ? 100 : null;
  return (
    <li>
      <button
        onClick={onReveal}
        className="group/wk w-full text-left px-2.5 py-2 rounded-lg flex items-center gap-2.5 transition-colors"
        style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}
        title="Open this weekly goal"
      >
        <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: phaseAccent[child.phase] }} />
        <span className="flex-1 min-w-0 text-sm truncate" style={{ color: done ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: done ? 'line-through' : 'none' }}>
          {child.title}
        </span>
        {tp && (
          <span className="text-[11px] tabular-nums flex-shrink-0" style={{ color: 'var(--text-secondary)' }}>
            {tp.current}/{tp.target}
            {tp.unit ? ` ${tp.unit}` : ''}
          </span>
        )}
        {pct !== null && <div className="w-14 flex-shrink-0"><ProgressBar pct={pct} color={tp ? 'var(--accent)' : 'var(--positive)'} height={3} /></div>}
        {streak > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[11px] font-medium flex-shrink-0" style={{ color: 'var(--accent-light)' }} title={`${streak}-week streak`}>
            <Flame className="w-3 h-3" /> {streak}
          </span>
        )}
        <ArrowUpRight className="w-3.5 h-3.5 flex-shrink-0 opacity-0 group-hover/wk:opacity-100 transition-opacity" style={{ color: 'var(--text-tertiary)' }} />
      </button>
    </li>
  );
}

function GoalTile({
  goal,
  goals,
  expanded,
  onToggleExpand,
  onAdd,
  onRevealGoal,
  onPromoteMilestone,
  onEdit,
  onAdvance,
  onRevert,
  onDelete,
  onAddMilestone,
  onToggleMilestone,
  onDeleteMilestone,
  onOpenAgent,
  onAnswerHelp,
}: CardProps) {
  const [milestoneText, setMilestoneText] = useState('');
  const [helpText, setHelpText] = useState('');

  const isAchieved = goal.phase === 'achieved';
  const accent = goal.priority ? priorityMeta[goal.priority].color : phaseAccent[goal.phase];
  const due = getDueStatus(goal.dueDate);
  const recurring = !!goal.recurrence && goal.recurrence !== 'none';
  const streak = goal.streak?.current ?? 0;
  const tProg = targetProgress(goal);
  const mProg = milestoneProgress(goal);
  const source = goal.source && goal.source !== 'mj' ? sourceMeta[goal.source] : null;
  const agent = goal.assignee === 'agent' ? agentStatusMeta[goal.agentStatus ?? 'queued'] : null;
  const items = goal.actionItems ?? [];
  const openHelp = goal.helpRequest && !goal.helpRequest.answer ? goal.helpRequest : null;
  const progressPct = tProg ? tProg.pct : mProg ? Math.round((mProg.done / mProg.total) * 100) : null;
  const parent = goal.category === 'weekly' ? parentOf(goals, goal) : undefined;
  const children = goal.category === 'yearly' ? childrenOf(goals, goal.id) : [];
  const openChildren = children.filter((c) => c.phase !== 'achieved');
  const progressColor = tProg ? 'var(--accent)' : 'var(--positive)';

  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const submitMilestone = () => {
    const t = milestoneText.trim();
    if (!t) return;
    onAddMilestone(goal, t);
    setMilestoneText('');
  };

  const actionBtn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors';

  return (
    <div
      className={`relative flex flex-col h-full rounded-xl border transition-all ${expanded ? 'sm:col-span-2 xl:col-span-3' : ''}`}
      style={{
        background: expanded ? 'var(--surface-1)' : 'var(--surface-2)',
        borderColor: expanded ? 'var(--border-focus)' : 'var(--border-default)',
        boxShadow: expanded ? '0 0 0 1px var(--accent-dim), 0 12px 40px rgba(0,0,0,0.35)' : undefined,
        opacity: isAchieved && !expanded ? 0.72 : 1,
      }}
    >
      {/* Accent edge */}
      <div className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full" style={{ background: accent }} />

      {/* Clickable summary */}
      <button
        type="button"
        onClick={() => onToggleExpand(goal.id)}
        className={`w-full text-left pl-4 ${expanded ? 'pr-3.5' : 'flex-1 pr-10'} pt-3.5 pb-3.5 flex flex-col gap-2.5 rounded-xl transition-colors`}
        onMouseEnter={(e) => {
          if (!expanded) e.currentTarget.parentElement!.style.background = 'var(--surface-hover)';
        }}
        onMouseLeave={(e) => {
          if (!expanded) e.currentTarget.parentElement!.style.background = 'var(--surface-2)';
        }}
        aria-expanded={expanded}
      >
        <div className="flex items-start gap-2">
          <p
            className={`flex-1 min-w-0 text-[14.5px] font-medium leading-snug break-words ${expanded ? '' : 'line-clamp-2'}`}
            style={{
              color: isAchieved ? 'var(--text-tertiary)' : 'var(--text-primary)',
              textDecoration: isAchieved ? 'line-through' : 'none',
            }}
          >
            {goal.title}
          </p>
          <ChevronDown
            className="w-4 h-4 flex-shrink-0 mt-0.5 transition-transform duration-200"
            style={{ color: expanded ? 'var(--accent)' : 'var(--text-tertiary)', transform: expanded ? 'rotate(180deg)' : 'none' }}
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: phaseAccent[goal.phase] }} />
            {phaseLabels[goal.phase]}
          </span>
          {agent && (
            <Chip color={agent.color} title={`Claude agent: ${agent.label}`}>
              <Bot className={`w-3 h-3 ${agent.pulse ? 'animate-pulse' : ''}`} /> {agent.label}
            </Chip>
          )}
          {goal.priority && (
            <Chip color={priorityMeta[goal.priority].color}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: priorityMeta[goal.priority].color }} />
              {priorityMeta[goal.priority].label}
            </Chip>
          )}
          {recurring && (
            <Chip color="var(--text-secondary)">
              <Repeat className="w-3 h-3" /> {recurrenceLabels[goal.recurrence!]}
            </Chip>
          )}
          {recurring && streak > 0 && (
            <Chip color="var(--accent-light)" bg="var(--accent-dim)" title={`${streak}-period streak`}>
              <Flame className="w-3 h-3" /> {streak}
            </Chip>
          )}
          {due && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: due.color }}>
              <Calendar className="w-3 h-3" /> {due.label}
            </span>
          )}
          {parent && (
            <Chip color="var(--info)" bg="var(--info-dim)" title={`Feeds: ${parent.title}`}>
              <Link2 className="w-3 h-3" /> <span className="max-w-[160px] truncate">{parent.title}</span>
            </Chip>
          )}
          {children.length > 0 && (
            <Chip color="var(--info)" bg="var(--info-dim)" title={`${children.length} weekly goal${children.length === 1 ? '' : 's'} feed this`}>
              <Repeat className="w-3 h-3" /> {openChildren.length} this week
            </Chip>
          )}
          {openHelp && (
            <Chip color="var(--warning)" bg="var(--warning-dim)">
              <HelpCircle className="w-3 h-3" /> Needs your answer
            </Chip>
          )}
          {source && (
            <Chip color={source.color}>
              <span>{source.icon}</span> {source.label}
            </Chip>
          )}
        </div>

        {!expanded && (
          <div className="mt-auto pt-1 flex items-center gap-2" style={{ opacity: progressPct === null ? 0.45 : 1 }}>
            <ProgressBar pct={progressPct ?? 0} color={progressColor} />
            {progressPct !== null && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                {tProg ? (
                  <>
                    {tProg.current}/{tProg.target}
                    {tProg.unit ? ` ${tProg.unit}` : ''}
                  </>
                ) : (
                  <>
                    <ListChecks className="w-3 h-3" /> {mProg!.done}/{mProg!.total}
                  </>
                )}
              </span>
            )}
          </div>
        )}
      </button>

      {/* Expanded detail */}
      {expanded && (
        <div className="pl-4 pr-3.5 pb-4 animate-fade-up" onClick={stop}>
          <div className="h-px mb-4" style={{ background: 'var(--border-subtle)' }} />
          <div className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-5">
            {/* Left: notes + steps */}
            <div className="space-y-5 min-w-0">
              {goal.notes && (
                <section>
                  <h4 className="text-[11px] uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                    Notes
                  </h4>
                  <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                    {goal.notes}
                  </p>
                </section>
              )}

              <section>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                    Steps &amp; milestones
                  </h4>
                  {mProg && (
                    <span className="text-[11px] font-medium" style={{ color: 'var(--positive)' }}>
                      {mProg.done}/{mProg.total} done
                    </span>
                  )}
                </div>
                {mProg && <div className="mb-3"><ProgressBar pct={Math.round((mProg.done / mProg.total) * 100)} color="var(--positive)" /></div>}
                {items.length === 0 ? (
                  <p className="text-sm mb-2" style={{ color: 'var(--text-tertiary)' }}>
                    No steps yet. Break this goal into concrete moves.
                  </p>
                ) : (
                  <ol className="space-y-1.5 mb-2">
                    {items.map((item) => {
                      const done = item.status === 'completed';
                      const prog = item.status === 'in-progress';
                      const weekGoal = goal.category === 'yearly' ? children.find((c) => c.milestoneId === item.id) : undefined;
                      return (
                        <li
                          key={item.id}
                          className="group/step flex items-center gap-2.5 px-2.5 py-2 rounded-lg"
                          style={{
                            background: 'var(--surface-2)',
                            border: `1px solid ${done ? 'var(--positive-dim)' : prog ? 'var(--warning-dim)' : 'var(--border-subtle)'}`,
                          }}
                        >
                          <button onClick={() => onToggleMilestone(goal, item)} className="flex-shrink-0" title="Cycle status">
                            {done ? (
                              <CheckCircle className="w-4 h-4" style={{ color: 'var(--positive)' }} />
                            ) : prog ? (
                              <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--warning)' }} />
                            ) : (
                              <Circle className="w-4 h-4" style={{ color: 'var(--text-tertiary)' }} />
                            )}
                          </button>
                          <span
                            className="flex-1 text-sm"
                            style={{ color: done ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: done ? 'line-through' : 'none' }}
                          >
                            {item.text}
                          </span>
                          {weekGoal ? (
                            <button
                              onClick={() => onRevealGoal(weekGoal)}
                              className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                              style={{ background: 'var(--info-dim)', color: 'var(--info)' }}
                              title="Open this week's goal"
                              data-milestone-link={item.id}
                            >
                              <Repeat className="w-3 h-3" /> This week
                            </button>
                          ) : goal.category === 'yearly' && !done ? (
                            <button
                              onClick={() => onPromoteMilestone(goal, item)}
                              className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full opacity-60 group-hover/step:opacity-100 hover:!opacity-100 transition-opacity"
                              style={{ color: 'var(--accent-light)', border: '1px dashed var(--border-default)' }}
                              title="Make this step this week's goal"
                              data-milestone-promote={item.id}
                            >
                              <Repeat className="w-3 h-3" /> This week
                            </button>
                          ) : null}
                          <button
                            onClick={() => onDeleteMilestone(goal, item.id)}
                            className="flex-shrink-0 opacity-0 group-hover/step:opacity-100 transition-opacity"
                            style={{ color: 'var(--text-tertiary)' }}
                            title="Remove step"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                )}
                <div className="flex gap-2">
                  <input
                    value={milestoneText}
                    onChange={(e) => setMilestoneText(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitMilestone()}
                    placeholder="Add a step…"
                    className="flex-1 px-3 py-2 rounded-lg text-sm focus:outline-none placeholder:text-[var(--text-tertiary)]"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
                  />
                  <button
                    onClick={submitMilestone}
                    disabled={!milestoneText.trim()}
                    className="px-3 rounded-lg transition-colors disabled:opacity-40 flex items-center"
                    style={{ background: 'var(--accent)', color: '#fff' }}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </section>

              {/* Yearly: the weekly goals feeding this one */}
              {goal.category === 'yearly' && (
                <section>
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                      <Repeat className="w-3.5 h-3.5" /> This week
                    </h4>
                    <button onClick={() => onAdd('weekly', goal.id)} className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: 'var(--accent-light)' }}>
                      <Plus className="w-3 h-3" /> Weekly goal
                    </button>
                  </div>
                  {children.length === 0 ? (
                    <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>
                      No weekly goal feeds this yet. Add the repeatable behavior that earns it.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {children.map((c) => (
                        <WeeklyRow key={c.id} child={c} onReveal={() => onRevealGoal(c)} />
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* Weekly: the yearly goal this feeds */}
              {parent && (
                <button
                  onClick={() => onRevealGoal(parent)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left transition-colors"
                  style={{ background: 'var(--info-dim)', border: '1px solid var(--border-subtle)' }}
                  title="Open the yearly goal"
                >
                  <span className="inline-flex items-center gap-2 text-sm min-w-0" style={{ color: 'var(--text-primary)' }}>
                    <Link2 className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--info)' }} />
                    <span className="truncate">
                      Feeds <span className="font-medium">{parent.title}</span>
                      {goal.milestoneId && (() => {
                        const step = parent.actionItems?.find((i) => i.id === goal.milestoneId);
                        return step ? <span style={{ color: 'var(--text-tertiary)' }}> · step “{step.text}”</span> : null;
                      })()}
                    </span>
                  </span>
                  <ArrowUpRight className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--info)' }} />
                </button>
              )}

              {/* Collaborative: Claude agent */}
              {goal.category === 'collaborative' && (
                <section className="rounded-xl p-3.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h4 className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                      <Bot className="w-3.5 h-3.5" /> Claude agent
                    </h4>
                    {agent ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: agent.color }}>
                        <span className={`w-1.5 h-1.5 rounded-full ${agent.pulse ? 'animate-pulse' : ''}`} style={{ background: agent.color }} />
                        {agent.label}
                      </span>
                    ) : (
                      <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                        Not handed off
                      </span>
                    )}
                  </div>
                  {openHelp && (
                    <div className="rounded-lg p-3 mb-3" style={{ background: 'var(--warning-dim)', border: '1px solid var(--warning)' }}>
                      <p className="text-[11px] uppercase tracking-wider mb-1" style={{ color: 'var(--warning)' }}>
                        Claude asked · {timeAgo(openHelp.askedAt)}
                      </p>
                      <p className="text-sm mb-2" style={{ color: 'var(--text-primary)' }}>
                        {openHelp.question}
                      </p>
                      <div className="flex gap-2">
                        <input
                          value={helpText}
                          onChange={(e) => setHelpText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && helpText.trim()) {
                              onAnswerHelp(goal, helpText.trim());
                              setHelpText('');
                            }
                          }}
                          placeholder="Your answer…"
                          className="flex-1 px-3 py-2 rounded-lg text-sm focus:outline-none placeholder:text-[var(--text-tertiary)]"
                          style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
                        />
                        <button
                          onClick={() => {
                            if (!helpText.trim()) return;
                            onAnswerHelp(goal, helpText.trim());
                            setHelpText('');
                          }}
                          disabled={!helpText.trim()}
                          className="px-3 rounded-lg disabled:opacity-40 flex items-center"
                          style={{ background: 'var(--accent)', color: '#fff' }}
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                  {(goal.agentLog ?? []).length > 0 && (
                    <ol className="space-y-2 mb-3">
                      {[...(goal.agentLog ?? [])].reverse().slice(0, 4).map((e, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: 'var(--accent)' }} />
                          <div className="min-w-0">
                            <p className="text-sm" style={{ color: 'var(--text-primary)' }}>
                              {e.message}
                            </p>
                            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                              {timeAgo(e.at)}
                              {e.by ? ` · ${e.by}` : ''}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                  {(goal.resources ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {(goal.resources ?? []).map((r) =>
                        r.url ? (
                          <a
                            key={r.id}
                            href={r.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium"
                            style={{ background: 'var(--info-dim)', color: 'var(--info)' }}
                          >
                            <ExternalLink className="w-3 h-3" /> {r.title}
                          </a>
                        ) : (
                          <span key={r.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium" style={{ background: 'var(--surface-3)', color: 'var(--text-secondary)' }}>
                            <Paperclip className="w-3 h-3" /> {r.title}
                          </span>
                        ),
                      )}
                    </div>
                  )}
                  <button onClick={() => onOpenAgent(goal)} className="text-xs inline-flex items-center gap-1 font-medium" style={{ color: 'var(--accent-light)' }}>
                    {agent ? 'Full agent log' : 'Hand off to Claude'} <ChevronRight className="w-3 h-3" />
                  </button>
                </section>
              )}
            </div>

            {/* Right: facts */}
            <div className="space-y-4 min-w-0">
              {tProg && (
                <div className="rounded-xl p-3.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                      <Target className="w-3.5 h-3.5" /> Target
                    </span>
                    <span className="text-xs font-semibold" style={{ color: 'var(--accent-light)' }}>
                      {tProg.pct}%
                    </span>
                  </div>
                  <p className="text-lg font-semibold tabular-nums mb-2" style={{ color: 'var(--text-primary)' }}>
                    {tProg.current}
                    <span className="text-sm font-normal" style={{ color: 'var(--text-tertiary)' }}>
                      {' '}/ {tProg.target}
                      {tProg.unit ? ` ${tProg.unit}` : ''}
                    </span>
                  </p>
                  <ProgressBar pct={tProg.pct} color="var(--accent)" height={6} />
                </div>
              )}

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div>
                  <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Category</dt>
                  <dd style={{ color: 'var(--text-primary)' }}>{categoryLabels[goal.category]}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Priority</dt>
                  <dd style={{ color: goal.priority ? priorityMeta[goal.priority].color : 'var(--text-tertiary)' }}>
                    {goal.priority ? priorityMeta[goal.priority].label : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Due</dt>
                  <dd style={{ color: due ? due.color : 'var(--text-tertiary)' }}>{goal.dueDate ? fmtDate(goal.dueDate.slice(0, 10)) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Repeats</dt>
                  <dd style={{ color: recurring ? 'var(--text-primary)' : 'var(--text-tertiary)' }}>{recurring ? recurrenceLabels[goal.recurrence!] : 'One-time'}</dd>
                </div>
                {recurring && (
                  <div>
                    <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Streak</dt>
                    <dd className="inline-flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                      <Flame className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} /> {streak}
                      <span style={{ color: 'var(--text-tertiary)' }}>· best {goal.streak?.best ?? 0}</span>
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Created</dt>
                  <dd style={{ color: 'var(--text-primary)' }}>{fmtDate(goal.createdAt)}</dd>
                </div>
                {goal.completedAt && (
                  <div>
                    <dt className="text-[11px] uppercase tracking-wider mb-0.5" style={{ color: 'var(--text-secondary)' }}>Completed</dt>
                    <dd style={{ color: 'var(--positive)' }}>{fmtDate(goal.completedAt)}</dd>
                  </div>
                )}
              </dl>

              <div className="flex flex-wrap gap-2 pt-1">
                {!isAchieved && (
                  <button onClick={() => onAdvance(goal)} className={actionBtn} style={{ background: 'var(--positive)', color: '#fff' }}>
                    {goal.phase === 'not-started' ? <ChevronRight className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                    {goal.phase === 'not-started' ? 'Start' : 'Mark done'}
                  </button>
                )}
                {goal.phase !== 'not-started' && (
                  <button onClick={() => onRevert(goal)} className={actionBtn} style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' }}>
                    <RotateCcw className="w-3.5 h-3.5" /> {isAchieved ? 'Reopen' : 'Move back'}
                  </button>
                )}
                <button onClick={() => onEdit(goal)} className={actionBtn} style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' }}>
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
                <button onClick={() => onDelete(goal)} className={actionBtn} style={{ background: 'var(--surface-2)', color: 'var(--negative)', border: '1px solid var(--border-default)' }}>
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Drag-and-drop ─────────────────────────────────────────────────────────────

/** A goal card with a grip handle; dragging is off while the card is expanded. */
function SortableTile(props: CardProps) {
  const { goal, expanded } = props;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: goal.id, disabled: expanded });
  return (
    <div
      ref={setNodeRef}
      className={`relative h-full ${expanded ? 'sm:col-span-2 xl:col-span-3' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.55 : 1, zIndex: isDragging ? 20 : undefined }}
      data-goal-id={goal.id}
    >
      <GoalTile {...props} />
      {!expanded && (
        <button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          className="absolute top-[13px] right-2.5 p-1 rounded-md cursor-grab active:cursor-grabbing touch-none opacity-40 hover:opacity-100 focus:opacity-100 transition-opacity"
          style={{ color: 'var(--text-tertiary)' }}
          aria-label="Drag to reorder"
          title="Drag to reorder"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

/** One sortable grid of cards (the live grid or the backlog of a section). */
function SortableGroup({ list, category, gridProps, onMove }: { list: Goal[]; category: Category; gridProps: GoalGridProps; onMove: (category: Category, activeId: string, overId: string) => void }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id) onMove(category, String(e.active.id), String(e.over.id));
  };
  const anyExpanded = list.some((g) => g.id === gridProps.expandedId);
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={list.map((g) => g.id)} strategy={rectSortingStrategy}>
        <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 ${anyExpanded ? '' : 'auto-rows-fr'}`}>
          {list.map((g) => (
            <SortableTile key={g.id} {...gridProps} goal={g} expanded={gridProps.expandedId === g.id} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

// ── Grid ──────────────────────────────────────────────────────────────────────

export default function GoalGrid(props: GoalGridProps) {
  const { goals, filter, onFilterChange, searchQuery, onSearchChange, hideDone, onHideDoneChange, expandedId, onAdd } = props;
  const categories = filter === 'all' ? CATEGORY_ORDER : [filter];
  const visible = (list: Goal[]) =>
    orderForGrid(list.filter((g) => matchesSearch(g, searchQuery) && (!hideDone || g.phase !== 'achieved' || g.id === expandedId)));
  const totalOpen = CATEGORY_ORDER.reduce((n, c) => n + goals[c].filter((g) => g.phase !== 'achieved').length, 0);

  // Backlog open/closed per category (derived, not synced: a search or a deep link
  // to a backlog goal shows that section without a click).
  const [backlogOpen, setBacklogOpen] = useState<Set<Category>>(new Set());
  const toggleBacklog = (cat: Category) =>
    setBacklogOpen((s) => {
      const n = new Set(s);
      if (n.has(cat)) n.delete(cat);
      else n.add(cat);
      return n;
    });
  // A search reveals backlog matches without needing a click.
  const searching = searchQuery.trim().length > 0;

  // Drop = move the dragged goal to the target's slot in the category's full saved
  // order, so goals in other groups (backlog / done) keep their relative places.
  const moveGoal = (category: Category, activeId: string, overId: string) => {
    const full = sortGoals(goals[category]).map((g) => g.id);
    const from = full.indexOf(activeId);
    const to = full.indexOf(overId);
    if (from === -1 || to === -1 || from === to) return;
    props.onReorder(category, arrayMove(full, from, to));
  };

  return (
    <div>
      {/* Controls */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div className="flex items-center gap-1 p-0.5 rounded-lg flex-wrap" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
          {FILTERS.map((f) => {
            const active = filter === f.id;
            const count = f.id === 'all' ? totalOpen : goals[f.id].filter((g) => g.phase !== 'achieved').length;
            return (
              <button
                key={f.id}
                onClick={() => onFilterChange(f.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors"
                style={{ background: active ? 'var(--surface-hover)' : 'transparent', color: active ? 'var(--text-primary)' : 'var(--text-secondary)', boxShadow: active ? 'inset 0 0 0 1px var(--border-strong)' : undefined }}
              >
                {f.label}
                <span className="text-[10px] tabular-nums px-1 rounded" style={{ background: active ? 'var(--accent-dim)' : 'var(--surface-3)', color: active ? 'var(--accent-light)' : 'var(--text-tertiary)' }}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 flex-1 sm:flex-none min-w-[200px] sm:min-w-0">
          <div className="relative flex-1 sm:w-56">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: 'var(--text-tertiary)' }} />
            <input
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search goals…"
              className="w-full pl-8 pr-7 py-1.5 rounded-lg text-xs focus:outline-none placeholder:text-[var(--text-tertiary)]"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
            />
            {searchQuery && (
              <button onClick={() => onSearchChange('')} className="absolute right-2 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-tertiary)' }}>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            onClick={() => onHideDoneChange(!hideDone)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: hideDone ? 'var(--accent-light)' : 'var(--text-secondary)' }}
            title={hideDone ? 'Show completed goals' : 'Hide completed goals'}
          >
            {hideDone ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{hideDone ? 'Done hidden' : 'Showing done'}</span>
          </button>
        </div>
      </div>

      {/* Sections */}
      <div className="space-y-8">
        {categories.map((cat) => {
          const list = visible(goals[cat]);
          const live = list.filter((g) => !isBacklog(g));
          const backlog = list.filter(isBacklog);
          const showBacklog = searching || backlogOpen.has(cat) || backlog.some((g) => g.id === expandedId);
          const stats = getProgressStats(goals[cat]);
          return (
            <section key={cat}>
              <div className="flex items-end justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {categoryLabels[cat]}
                    </h3>
                    <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      {stats.achieved}/{stats.total} done
                    </span>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    {categoryDescriptions[cat]}
                  </p>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  {stats.total > 0 && (
                    <div className="hidden sm:block w-28">
                      <ProgressBar pct={stats.percentage} color="var(--positive)" height={3} />
                    </div>
                  )}
                  <button onClick={() => onAdd(cat)} className="inline-flex items-center gap-1 text-xs font-medium transition-colors" style={{ color: 'var(--text-secondary)' }} title={`Add ${categoryLabels[cat].toLowerCase()} goal`}>
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              </div>

              {list.length === 0 ? (
                <button
                  onClick={() => onAdd(cat)}
                  className="w-full rounded-xl py-8 text-sm transition-colors"
                  style={{ border: '1px dashed var(--border-strong)', color: 'var(--text-tertiary)', background: 'var(--surface-1)' }}
                >
                  {searchQuery || (hideDone && goals[cat].length > 0) ? 'Nothing matches here' : `No ${categoryLabels[cat].toLowerCase()} goals yet — add one`}
                </button>
              ) : live.length === 0 ? (
                <p className="rounded-xl py-5 text-sm text-center" style={{ border: '1px dashed var(--border-subtle)', color: 'var(--text-tertiary)' }}>
                  Nothing in progress — pick something from the backlog and press Start.
                </p>
              ) : (
                <SortableGroup list={live} category={cat} gridProps={props} onMove={moveGoal} />
              )}

              {backlog.length > 0 && (
                <div className="mt-3" data-backlog={cat}>
                  <button
                    onClick={() => toggleBacklog(cat)}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
                    aria-expanded={showBacklog}
                  >
                    <Inbox className="w-3.5 h-3.5" style={{ color: 'var(--text-tertiary)' }} />
                    Backlog
                    <span className="text-[10px] tabular-nums px-1 rounded" style={{ background: 'var(--surface-3)', color: 'var(--text-tertiary)' }}>
                      {backlog.length}
                    </span>
                    <span className="flex-1 text-left font-normal" style={{ color: 'var(--text-tertiary)' }}>
                      not started yet
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 transition-transform duration-200" style={{ transform: showBacklog ? 'rotate(180deg)' : 'none' }} />
                  </button>
                  {showBacklog && (
                    <div className="mt-3">
                      <SortableGroup list={backlog} category={cat} gridProps={props} onMove={moveGoal} />
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
