import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-session';
import { getRedisClient } from '@/lib/redis';
import { getNowInEST, getTodayInEST, isoWeekKey } from '@/lib/date-utils';
import type { Goal, GoalsData, GoalsHistory, PeriodRecord } from '@/lib/goals/types';
import { goalsKey, goalsHistoryKey } from '@/lib/goals/types';
import type { GoalReview } from '@/lib/journal-prompts';

/**
 * Owner-gated insights for the Goals tab, sourced from what the two-layer
 * model actually produces:
 *   - weekly/yearly goals marked achieved (completedAt) per ISO week,
 *   - recurring-goal rollovers from goals_history (the reset cron),
 *   - the Daily Journal's per-goal check-ins (goalReviews on each entry).
 * Kept off the hot main GET so editing goals never pays for chart data.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface WeekBucket {
  periodKey: string;
  label: string;
  /** Monday of the week, YYYY-MM-DD. */
  start: string;
  /** Weekly goals marked achieved this week. */
  weeklyDone: number;
  /** Yearly goals marked achieved this week. */
  yearlyDone: number;
  /** Recurring-goal periods that closed this week as completed / in total. */
  recurringDone: number;
  recurringTotal: number;
  /** Journal check-ins this week. */
  progress: number;
  neutral: number;
  none: number;
  /** Days this week with a goals review in the journal. */
  reviewDays: number;
}

export interface GoalCheckins {
  progress: number;
  neutral: number;
  none: number;
  /** Same three, last 14 days only. */
  recentProgress: number;
  recentNone: number;
  lastDate?: string;
  lastAnswer?: boolean | null;
}

function pad2(n: number) {
  return String(n).padStart(2, '0');
}
function ymd(d: Date) {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return ymd(dt);
}

/** The last `n` ISO weeks (oldest -> newest). */
function lastNWeeks(n: number): WeekBucket[] {
  const [ty, tm, td] = getTodayInEST().split('-').map(Number);
  const monday = new Date(Date.UTC(ty, tm - 1, td));
  const dow = monday.getUTCDay() || 7;
  monday.setUTCDate(monday.getUTCDate() - (dow - 1)); // Monday of the current EST week
  const weeks: WeekBucket[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() - i * 7);
    const m = d.getUTCMonth() + 1;
    weeks.push({
      periodKey: isoWeekKey(d.getUTCFullYear(), m, d.getUTCDate()),
      label: `${MONTHS[m - 1]} ${d.getUTCDate()}`,
      start: ymd(d),
      weeklyDone: 0,
      yearlyDone: 0,
      recurringDone: 0,
      recurringTotal: 0,
      progress: 0,
      neutral: 0,
      none: 0,
      reviewDays: 0,
    });
  }
  return weeks;
}

function dateToIsoWeek(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return isoWeekKey(y, m, d);
}

/** Map a period record (daily/weekly/monthly key) to the ISO week it falls in. */
function recordToIsoWeek(rec: PeriodRecord): string | null {
  const k = rec.periodKey;
  if (/^\d{4}-W\d{2}$/.test(k)) return k;
  if (/^\d{4}-\d{2}-\d{2}$/.test(k)) return dateToIsoWeek(k);
  if (/^\d{4}-\d{2}$/.test(k)) {
    const [y, m] = k.split('-').map(Number);
    return isoWeekKey(y, m, 1);
  }
  return null;
}

export async function GET(request: NextRequest) {
  const { userId, error } = await requireOwner();
  if (error) return error;

  const raw = new URL(request.url).searchParams.get('window');
  const parsed = raw == null ? NaN : Number(raw);
  const window = Number.isFinite(parsed) ? Math.min(26, Math.max(4, parsed)) : 12;

  const weeks = lastNWeeks(window);
  const idxByKey = new Map(weeks.map((w, i) => [w.periodKey, i]));
  const startDate = weeks[0].start;
  const today = getTodayInEST();
  const recentStart = addDays(today, -13);
  const streaksByGoal: Record<string, { current: number; best: number }> = {};
  const checkinsByGoal: Record<string, GoalCheckins> = {};
  let reviewedEntries = 0;

  try {
    const redis = await getRedisClient();
    const [goalsRaw, historyRaw, journalKeys] = await Promise.all([
      redis.get(goalsKey(userId)),
      redis.get(goalsHistoryKey(userId)),
      redis.keys(`personal-journal:${userId}:*`),
    ]);

    // ── Completions from the goals themselves ──
    if (goalsRaw) {
      const goals = JSON.parse(goalsRaw) as Partial<GoalsData>;
      const weekly: Goal[] = [...(goals.weekly ?? []), ...(goals.daily ?? [])];
      const yearly: Goal[] = goals.yearly ?? [];
      for (const g of [...weekly, ...yearly, ...(goals.collaborative ?? [])]) {
        if (g.streak) streaksByGoal[g.id] = { current: g.streak.current, best: g.streak.best };
      }
      const bump = (list: Goal[], field: 'weeklyDone' | 'yearlyDone') => {
        for (const g of list) {
          if (g.phase !== 'achieved' || !g.completedAt) continue;
          const wk = dateToIsoWeek(g.completedAt);
          const idx = wk ? idxByKey.get(wk) : undefined;
          if (idx !== undefined) weeks[idx][field]++;
        }
      };
      bump(weekly, 'weeklyDone');
      bump(yearly, 'yearlyDone');
    }

    // ── Recurring rollovers from the cron's history ──
    if (historyRaw) {
      const history = JSON.parse(historyRaw) as GoalsHistory;
      for (const goalId of Object.keys(history)) {
        for (const rec of history[goalId]) {
          const wk = recordToIsoWeek(rec);
          const idx = wk ? idxByKey.get(wk) : undefined;
          if (idx === undefined) continue;
          weeks[idx].recurringTotal++;
          if (rec.completed) weeks[idx].recurringDone++;
        }
      }
    }

    // ── Journal check-ins (Made progress / Neutral / No progress per goal) ──
    const prefix = `personal-journal:${userId}:`;
    const inRange = journalKeys.filter((k) => k.slice(prefix.length) >= startDate).sort();
    for (const key of inRange) {
      const data = await redis.hGetAll(key);
      if (!data?.date) continue;
      let reviews: GoalReview[] = [];
      try {
        reviews = JSON.parse(data.goalReviews || '[]');
      } catch {
        continue;
      }
      if (!Array.isArray(reviews) || reviews.length === 0) continue;
      reviewedEntries++;
      const date = data.date;
      const wk = dateToIsoWeek(date);
      const idx = wk ? idxByKey.get(wk) : undefined;
      if (idx !== undefined) weeks[idx].reviewDays++;
      const recent = date >= recentStart;
      for (const r of reviews) {
        if (!r?.goalId) continue;
        const kind = r.madeProgress === true ? 'progress' : r.madeProgress === false ? 'none' : 'neutral';
        if (idx !== undefined) weeks[idx][kind]++;
        const c = (checkinsByGoal[r.goalId] ??= { progress: 0, neutral: 0, none: 0, recentProgress: 0, recentNone: 0 });
        c[kind]++;
        if (recent && kind === 'progress') c.recentProgress++;
        if (recent && kind === 'none') c.recentNone++;
        // Keys are sorted by date, so the last write wins as the latest check-in.
        c.lastDate = date;
        c.lastAnswer = r.madeProgress ?? null;
      }
    }
  } catch (err) {
    // Redis unavailable — return empty series so the panel still renders.
    console.error('Goals insights error:', err);
  }

  return NextResponse.json({
    success: true,
    generatedAt: getNowInEST(),
    window,
    weeks,
    checkinsByGoal,
    reviewedEntries,
    streaksByGoal,
  });
}
