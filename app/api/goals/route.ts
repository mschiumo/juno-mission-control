import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { getRedisClient } from '@/lib/redis';
import { getNowInEST, getPeriodKey, type PeriodRecurrence } from '@/lib/date-utils';
import {
  Goal,
  GoalsData,
  Category,
  Phase,
  Recurrence,
  ActivityKind,
  CATEGORIES,
  goalsKey,
  goalsHistoryKey,
  isValidCategory,
  applyPhase,
} from '@/lib/goals/types';
import { appendActivity } from '@/lib/goals/activity';

const PHASE_LABEL: Record<Phase, string> = {
  'not-started': 'To Do',
  'in-progress': 'In Progress',
  achieved: 'Done',
};

// Default goals structure — seeds a brand-new owner account.
const DEFAULT_GOALS: GoalsData = {
  yearly: [
    { id: 'y1', title: 'Generate steady self-generated income', phase: 'in-progress', category: 'yearly', source: 'mj' },
    { id: 'y2', title: 'Master physical health & fitness', phase: 'in-progress', category: 'yearly', source: 'mj' },
    { id: 'y3', title: 'Launch KeepLiving brand', phase: 'not-started', category: 'yearly', source: 'mj' },
    { id: 'y4', title: 'Move overseas successfully', phase: 'not-started', category: 'yearly', source: 'mj' },
  ],
  weekly: [
    { id: 'w1', title: 'Lift 4x this week', phase: 'in-progress', category: 'weekly', source: 'mj' },
    { id: 'w2', title: 'Run 5x this week', phase: 'in-progress', category: 'weekly', source: 'mj' },
    { id: 'w3', title: 'Trade daily with discipline', phase: 'in-progress', category: 'weekly', source: 'mj' },
    { id: 'w4', title: 'Publish 1 blog post', phase: 'not-started', category: 'weekly', source: 'mj' },
  ],
  daily: [], // retired category — day-sized items are Habits
  collaborative: [],
};

type RedisClient = Awaited<ReturnType<typeof getRedisClient>>;

/** `{ current, target, unit? }` with finite numbers, or null to clear; undefined when absent/invalid. */
function cleanTarget(v: unknown): Goal['target'] | null | undefined {
  if (v === null || v === '') return null;
  if (!v || typeof v !== 'object') return undefined;
  const t = v as Record<string, unknown>;
  const current = Number(t.current);
  const target = Number(t.target);
  if (!Number.isFinite(current) || !Number.isFinite(target) || target <= 0) return undefined;
  const unit = typeof t.unit === 'string' && t.unit.trim() ? t.unit.trim().slice(0, 24) : undefined;
  return { current, target, ...(unit ? { unit } : {}) };
}

/** Resolve a requested parent link: a yearly goal id, or null to clear. Returns undefined when invalid. */
function resolveParent(goals: GoalsData, v: unknown): string | null | undefined {
  if (v === null || v === '') return null;
  if (typeof v !== 'string') return undefined;
  return goals.yearly.some((g) => g.id === v) ? v : undefined;
}

/** A weekly goal made from a milestone finishes with it: achieved <-> completed. */
function syncMilestoneFromGoal(goals: GoalsData, goal: Goal) {
  if (goal.category !== 'weekly' || !goal.parentId || !goal.milestoneId) return;
  const parent = goals.yearly.find((g) => g.id === goal.parentId);
  const item = parent?.actionItems?.find((i) => i.id === goal.milestoneId);
  if (!item) return;
  if (goal.phase === 'achieved') item.status = 'completed';
  else if (item.status === 'completed') item.status = 'in-progress';
}

/** After a yearly goal's steps change, bring its milestone-linked weekly goals along. */
function syncGoalsFromMilestones(goals: GoalsData, yearly: Goal) {
  const items = new Map((yearly.actionItems ?? []).map((i) => [i.id, i]));
  for (const child of goals.weekly) {
    if (child.parentId !== yearly.id || !child.milestoneId) continue;
    const item = items.get(child.milestoneId);
    if (!item) {
      delete child.milestoneId; // step removed: the goal stays, just unlinked
      continue;
    }
    if (item.status === 'completed' && child.phase !== 'achieved') applyPhase(child, 'achieved');
    else if (item.status !== 'completed' && child.phase === 'achieved') applyPhase(child, 'in-progress');
  }
}

/**
 * Coerce stored JSON into a complete GoalsData and lazily fill bookkeeping.
 * Missing categories backfill to [] (NOT DEFAULT_GOALS — that would resurrect
 * deleted seed goals). Legacy 'daily' goals fold into weekly (the Daily bucket is
 * retired — day-sized items are Habits). Recurring goals without a lastPeriodKey
 * are pinned to the current period so the reset cron's first encounter sees no
 * rollover. Pure read-time normalization — the GET handler never writes this back.
 */
function normalizeGoals(raw: Partial<GoalsData> | null | undefined): GoalsData {
  const legacyDaily = (raw?.daily ?? []).map((g) => ({ ...g, category: 'weekly' as Category }));
  const goals: GoalsData = {
    yearly: raw?.yearly ?? [],
    weekly: [...(raw?.weekly ?? []), ...legacyDaily],
    daily: [],
    collaborative: raw?.collaborative ?? [],
  };
  // Drop dangling parent / milestone links (parent or its step deleted).
  const yearlyById = new Map(goals.yearly.map((g) => [g.id, g]));
  for (const g of goals.weekly) {
    if (g.parentId && !yearlyById.has(g.parentId)) delete g.parentId;
    if (g.milestoneId && !(g.parentId && yearlyById.get(g.parentId)?.actionItems?.some((i) => i.id === g.milestoneId))) delete g.milestoneId;
  }
  for (const cat of CATEGORIES) {
    for (const g of goals[cat]) {
      if (g.recurrence && g.recurrence !== 'none' && !g.lastPeriodKey) {
        g.lastPeriodKey = getPeriodKey(g.recurrence as PeriodRecurrence);
      }
    }
  }
  return goals;
}

async function readGoals(redis: RedisClient, userId: string): Promise<GoalsData> {
  const stored = await redis.get(goalsKey(userId));
  if (stored) return normalizeGoals(JSON.parse(stored));
  return normalizeGoals(JSON.parse(JSON.stringify(DEFAULT_GOALS)));
}

export async function GET() {
  const { userId, error } = await requireOwner();
  if (error) return error;

  try {
    const redis = await getRedisClient();
    const goals = await readGoals(redis, userId);
    return NextResponse.json({ success: true, data: goals, timestamp: getNowInEST() });
  } catch (err) {
    // Redis unavailable — fall back to defaults so the UI still renders.
    console.error('Goals fetch error:', err);
    return NextResponse.json({ success: true, data: DEFAULT_GOALS, timestamp: getNowInEST() });
  }
}

// Update an existing goal (phase / notes / fields).
export async function POST(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  try {
    const body = await request.json();
    const { goalId, newPhase, category, notes, aiAssisted, actionItems, title, dueDate, priority, target, recurrence, assignee, agentStatus, helpAnswer, parentId } = body;

    if (!goalId || !category) {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }
    if (!isValidCategory(category)) {
      return NextResponse.json({ success: false, error: 'Invalid category' }, { status: 400 });
    }

    const redis = await getRedisClient();
    const goals = await readGoals(redis, userId);

    const cat = category as Category;
    const goalIndex = goals[cat].findIndex((g) => g.id === goalId);
    if (goalIndex === -1) {
      return NextResponse.json({ success: false, error: 'Goal not found' }, { status: 404 });
    }
    const goal = goals[cat][goalIndex];

    if (newPhase) applyPhase(goal, newPhase as Phase);
    if (notes !== undefined) goal.notes = notes;
    if (aiAssisted !== undefined) goal.aiAssisted = aiAssisted;
    if (actionItems !== undefined) goal.actionItems = actionItems;
    if (title !== undefined) goal.title = title;
    if (dueDate !== undefined) goal.dueDate = dueDate || undefined;
    if (priority !== undefined) goal.priority = priority || undefined;
    if (target !== undefined) {
      const t = cleanTarget(target);
      if (t === undefined) return NextResponse.json({ success: false, error: 'target needs numeric current and target > 0' }, { status: 400 });
      goal.target = t ?? undefined;
    }
    if (parentId !== undefined) {
      if (cat !== 'weekly') return NextResponse.json({ success: false, error: 'Only weekly goals link to a yearly goal' }, { status: 400 });
      const pid = resolveParent(goals, parentId);
      if (pid === undefined) return NextResponse.json({ success: false, error: 'parentId must be a yearly goal' }, { status: 400 });
      if (pid) goal.parentId = pid;
      else delete goal.parentId;
      if (!goal.parentId) delete goal.milestoneId;
    }
    if (newPhase) syncMilestoneFromGoal(goals, goal);
    if (actionItems !== undefined && cat === 'yearly') syncGoalsFromMilestones(goals, goal);

    if (recurrence !== undefined) {
      const prev: Recurrence = goal.recurrence ?? 'none';
      const next: Recurrence = recurrence || 'none';
      goal.recurrence = next === 'none' ? undefined : next;
      if (next !== 'none' && next !== prev) {
        // Newly enabled (or cadence changed): pin to current period, reset streak
        // run but preserve best, stamp the anchor.
        goal.lastPeriodKey = getPeriodKey(next as PeriodRecurrence);
        goal.recurrenceAnchor = getNowInEST();
        goal.streak = { current: 0, best: goal.streak?.best ?? 0 };
      } else if (next === 'none') {
        delete goal.lastPeriodKey;
      }
    }

    // Collaborative agent handoff / recall.
    if (assignee !== undefined) {
      goal.assignee = assignee || undefined;
      if (assignee === 'agent') {
        if (!goal.assignedAt) goal.assignedAt = getNowInEST();
        if (!goal.agentStatus) goal.agentStatus = 'queued';
      } else {
        delete goal.agentStatus;
      }
    }
    if (agentStatus !== undefined) goal.agentStatus = agentStatus || undefined;

    // Answer Claude's open help request → resolve it and unblock the agent.
    if (typeof helpAnswer === 'string' && helpAnswer.trim() && goal.helpRequest) {
      goal.helpRequest.answer = helpAnswer.trim();
      goal.helpRequest.answeredAt = getNowInEST();
      if (goal.agentStatus === 'blocked') goal.agentStatus = 'working';
    }

    await redis.set(goalsKey(userId), JSON.stringify(goals));

    // Collaborative activity feed (owner-side actions).
    if (cat === 'collaborative') {
      const t = goal.title;
      let ev: { kind: ActivityKind; message: string } | null = null;
      if (typeof helpAnswer === 'string' && helpAnswer.trim()) ev = { kind: 'help_answer', message: `Answered Claude on “${t}”` };
      else if (assignee !== undefined) ev = assignee === 'agent' ? { kind: 'handoff', message: `Handed “${t}” to Claude` } : { kind: 'recall', message: `Recalled “${t}” from Claude` };
      else if (newPhase === 'achieved') ev = { kind: 'completed', message: `Completed “${t}”` };
      else if (newPhase) ev = { kind: newPhase === 'not-started' ? 'reopened' : 'updated', message: `Moved “${t}” to ${PHASE_LABEL[newPhase as Phase]}` };
      else if (title !== undefined || notes !== undefined || priority !== undefined || dueDate !== undefined || target !== undefined || recurrence !== undefined)
        ev = { kind: 'updated', message: `Updated “${t}”` };
      if (ev) await appendActivity(redis, userId, { actor: 'mj', goalId, goalTitle: t, ...ev });
    }

    return NextResponse.json({ success: true, data: goals, timestamp: getNowInEST() });
  } catch (err) {
    console.error('Goal update error:', err);
    return NextResponse.json({ success: false, error: 'Failed to update goal' }, { status: 500 });
  }
}

// Create a new goal.
export async function PUT(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  try {
    const body = await request.json();
    const { title, category, notes, phase, aiAssisted, actionItems, source, dueDate, priority, target, recurrence, parentId, milestoneId } = body;

    if (!title || !category) {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }
    if (!isValidCategory(category)) {
      return NextResponse.json({ success: false, error: 'Invalid category' }, { status: 400 });
    }

    const redis = await getRedisClient();
    const goals = await readGoals(redis, userId);

    // MJ-created goals stay in their category; AI/subagent goals are collaborative.
    const goalSource: Goal['source'] = source || 'mj';
    const finalCategory: Category = goalSource !== 'mj' ? 'collaborative' : (category as Category);

    const recur: Recurrence = recurrence && recurrence !== 'none' ? recurrence : 'none';
    const nowEST = getNowInEST();
    const cleanedTarget = target === undefined ? undefined : cleanTarget(target);
    if (cleanedTarget === undefined && target !== undefined) {
      return NextResponse.json({ success: false, error: 'target needs numeric current and target > 0' }, { status: 400 });
    }
    let parent: string | undefined;
    if (parentId !== undefined && parentId !== null && parentId !== '') {
      if (finalCategory !== 'weekly') return NextResponse.json({ success: false, error: 'Only weekly goals link to a yearly goal' }, { status: 400 });
      const pid = resolveParent(goals, parentId);
      if (!pid) return NextResponse.json({ success: false, error: 'parentId must be a yearly goal' }, { status: 400 });
      parent = pid;
    }
    let milestone: string | undefined;
    if (milestoneId !== undefined && milestoneId !== null && milestoneId !== '') {
      const parentGoal = parent ? goals.yearly.find((g) => g.id === parent) : undefined;
      const item = parentGoal?.actionItems?.find((i) => i.id === milestoneId);
      if (!parentGoal || !item) return NextResponse.json({ success: false, error: 'milestoneId must be a step of the linked yearly goal' }, { status: 400 });
      if (goals.weekly.some((g) => g.milestoneId === milestoneId && g.parentId === parent)) {
        return NextResponse.json({ success: false, error: 'That step already has a weekly goal' }, { status: 409 });
      }
      milestone = item.id;
      // Promoting a step means you're on it.
      if (item.status === 'pending') item.status = 'in-progress';
    }

    const newGoal: Goal = {
      id: randomUUID(),
      title,
      phase: phase || 'not-started',
      category: finalCategory,
      notes: notes || undefined,
      aiAssisted: aiAssisted || goalSource !== 'mj',
      actionItems: actionItems || undefined,
      source: goalSource,
      dueDate: dueDate || undefined,
      priority: priority || undefined,
      target: cleanedTarget ?? undefined,
      recurrence: recur === 'none' ? undefined : recur,
      parentId: parent,
      milestoneId: milestone,
      createdAt: nowEST,
    };
    if (recur !== 'none') {
      newGoal.lastPeriodKey = getPeriodKey(recur as PeriodRecurrence);
      newGoal.recurrenceAnchor = nowEST;
      newGoal.streak = { current: 0, best: 0 };
    }
    if (newGoal.phase === 'achieved') newGoal.completedAt = nowEST;
    if (milestone) syncMilestoneFromGoal(goals, newGoal);

    goals[finalCategory].push(newGoal);
    await redis.set(goalsKey(userId), JSON.stringify(goals));

    if (finalCategory === 'collaborative') {
      await appendActivity(redis, userId, {
        actor: 'mj',
        kind: 'created',
        goalId: newGoal.id,
        goalTitle: newGoal.title,
        message: `Created “${newGoal.title}”`,
      });
    }

    return NextResponse.json({ success: true, data: goals, timestamp: getNowInEST() });
  } catch (err) {
    console.error('Goal create error:', err);
    return NextResponse.json({ success: false, error: 'Failed to create goal' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  try {
    const { searchParams } = new URL(request.url);
    const goalId = searchParams.get('goalId');
    const category = searchParams.get('category');

    if (!goalId || !category) {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }
    if (!isValidCategory(category)) {
      return NextResponse.json({ success: false, error: 'Invalid category' }, { status: 400 });
    }

    const redis = await getRedisClient();
    const goals = await readGoals(redis, userId);

    goals[category as Category] = goals[category as Category].filter((g) => g.id !== goalId);
    // A deleted yearly goal releases its weekly goals (they stay, just unlinked).
    if (category === 'yearly') {
      for (const g of goals.weekly) {
        if (g.parentId !== goalId) continue;
        delete g.parentId;
        delete g.milestoneId;
      }
    }
    await redis.set(goalsKey(userId), JSON.stringify(goals));

    // Drop any recurrence history for the deleted goal so it can't be orphaned.
    try {
      const historyRaw = await redis.get(goalsHistoryKey(userId));
      if (historyRaw) {
        const history = JSON.parse(historyRaw) as Record<string, unknown>;
        if (goalId in history) {
          delete history[goalId];
          await redis.set(goalsHistoryKey(userId), JSON.stringify(history));
        }
      }
    } catch (e) {
      console.error('Failed to clean goal history:', e);
    }

    return NextResponse.json({ success: true, data: goals, timestamp: getNowInEST() });
  } catch (err) {
    console.error('Goal delete error:', err);
    return NextResponse.json({ success: false, error: 'Failed to delete goal' }, { status: 500 });
  }
}

// Move a goal between categories, or reorder within a category.
export async function PATCH(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  try {
    const body = await request.json();
    const { goalId, fromCategory, toCategory, reorder, category, orderedIds } = body;

    const redis = await getRedisClient();
    const goals = await readGoals(redis, userId);

    // Reorder within a category.
    if (reorder && category && Array.isArray(orderedIds)) {
      if (!isValidCategory(category)) {
        return NextResponse.json({ success: false, error: 'Invalid category' }, { status: 400 });
      }
      const cat = category as Category;
      goals[cat] = goals[cat].map((goal) => {
        const newIndex = orderedIds.indexOf(goal.id);
        return newIndex !== -1 ? { ...goal, order: newIndex } : goal;
      });
      goals[cat].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      await redis.set(goalsKey(userId), JSON.stringify(goals));
      return NextResponse.json({ success: true, data: goals, timestamp: getNowInEST() });
    }

    // Move between categories.
    if (!goalId || !fromCategory || !toCategory) {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }
    if (!isValidCategory(fromCategory) || !isValidCategory(toCategory)) {
      return NextResponse.json({ success: false, error: 'Invalid category' }, { status: 400 });
    }

    const from = fromCategory as Category;
    const to = toCategory as Category;
    const goalIndex = goals[from].findIndex((g) => g.id === goalId);
    if (goalIndex === -1) {
      return NextResponse.json({ success: false, error: 'Goal not found in source category' }, { status: 404 });
    }
    const [goal] = goals[from].splice(goalIndex, 1);
    goal.category = to;
    if (to !== 'weekly') {
      delete goal.parentId;
      delete goal.milestoneId;
    }
    goals[to].push(goal);
    await redis.set(goalsKey(userId), JSON.stringify(goals));
    return NextResponse.json({ success: true, data: goals, timestamp: getNowInEST() });
  } catch (err) {
    console.error('Goal move/reorder error:', err);
    return NextResponse.json({ success: false, error: 'Failed to update goals' }, { status: 500 });
  }
}
