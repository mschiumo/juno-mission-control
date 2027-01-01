'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Activity, AlertTriangle, BookOpenCheck, CheckCircle2, Flag, Link2, Loader2, Repeat, Target, TrendingUp } from 'lucide-react';
import type { Goal, GoalsData } from '@/lib/goals/types';
import type { WeekBucket, GoalCheckins } from '@/app/api/goals/insights/route';
import { childrenOf, currentWeekMondayEST, milestoneProgress, sortGoals } from './shared';

/**
 * Insights over the two-layer model: what got done each week (weekly goals
 * achieved + recurring rollovers), how the Daily Journal check-ins are going,
 * and a rollup per yearly goal of the milestones and weekly goals feeding it.
 */

const WINDOW = 12;

function StatCard({ icon, label, value, sub, color }: { icon: React.ReactNode; label: string; value: string | number; sub?: string; color: string }) {
  return (
    <div className="rounded-xl p-3.5" style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)' }}>
      <div className="flex items-center gap-1.5 mb-2" style={{ color }}>
        {icon}
        <span className="metric-label" style={{ color: 'var(--text-tertiary)' }}>
          {label}
        </span>
      </div>
      <div className="metric-value-sm" style={{ color: 'var(--text-primary)' }}>
        {value}
        {sub && (
          <span className="text-xs font-normal ml-1.5" style={{ color: 'var(--text-tertiary)' }}>
            {sub}
          </span>
        )}
      </div>
    </div>
  );
}

function Panel({ icon, title, sub, children }: { icon: React.ReactNode; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl p-4" style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)' }}>
      <div className="flex items-center gap-2 mb-3">
        <span style={{ color: 'var(--accent)' }}>{icon}</span>
        <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {title}
        </h3>
        {sub && (
          <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
            {sub}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function Empty({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-[200px] text-center px-6" style={{ color: 'var(--text-tertiary)' }}>
      <span className="mb-2 opacity-30">{icon}</span>
      <p className="text-sm">{title}</p>
      <p className="text-xs mt-1">{hint}</p>
    </div>
  );
}

const tipBox = { background: 'var(--surface-3)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' } as const;

function DoneTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: WeekBucket }> }) {
  if (!active || !payload?.length) return null;
  const b = payload[0].payload;
  return (
    <div className="rounded-xl px-3 py-2 text-xs shadow-xl" style={tipBox}>
      <div className="font-medium mb-0.5">Week of {b.label}</div>
      <div style={{ color: 'var(--text-secondary)' }}>
        {b.weeklyDone} weekly · {b.yearlyDone} yearly
        {b.recurringTotal > 0 && ` · ${b.recurringDone}/${b.recurringTotal} recurring`}
      </div>
    </div>
  );
}

function CheckinTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: WeekBucket }> }) {
  if (!active || !payload?.length) return null;
  const b = payload[0].payload;
  return (
    <div className="rounded-xl px-3 py-2 text-xs shadow-xl" style={tipBox}>
      <div className="font-medium mb-0.5">Week of {b.label}</div>
      <div style={{ color: 'var(--text-secondary)' }}>
        {b.progress} progress · {b.neutral} neutral · {b.none} none · {b.reviewDays} day{b.reviewDays === 1 ? '' : 's'}
      </div>
    </div>
  );
}

const axisTick = { fill: '#4A5568', fontSize: 11 };

function Bars({ data, children, tooltip }: { data: WeekBucket[]; children: React.ReactNode; tooltip: React.ReactElement }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }} barCategoryGap="30%">
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
        <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" />
        <YAxis allowDecimals={false} tick={axisTick} axisLine={false} tickLine={false} width={28} />
        <Tooltip content={tooltip} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
        {children}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Progress rate = made progress / (made progress + no progress); neutral sits out. */
function rate(progress: number, none: number): number | null {
  const n = progress + none;
  return n > 0 ? Math.round((progress / n) * 100) : null;
}

function rateColor(r: number | null): string {
  if (r === null) return 'var(--text-tertiary)';
  return r >= 67 ? 'var(--positive)' : r >= 34 ? 'var(--warning)' : 'var(--negative)';
}

function MiniBar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="h-1.5 rounded-full overflow-hidden w-full" style={{ background: 'var(--surface-3)' }}>
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export default function GoalInsights({ goals, onRevealGoal }: { goals: GoalsData; onRevealGoal?: (goal: Goal) => void }) {
  const [weeks, setWeeks] = useState<WeekBucket[]>([]);
  const [checkins, setCheckins] = useState<Record<string, GoalCheckins>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/goals/insights?window=${WINDOW}`);
        const data = await res.json();
        if (!cancelled && data.success) {
          setWeeks(data.weeks ?? []);
          setCheckins(data.checkinsByGoal ?? {});
        }
      } catch {
        /* leave empty */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const monday = currentWeekMondayEST();
  const weekly = goals.weekly;
  const yearly = goals.yearly;

  // ── KPIs ──
  const doneThisWeek = weekly.filter((g) => g.phase === 'achieved' && g.completedAt && g.completedAt.slice(0, 10) >= monday).length;
  const activeWeekly = weekly.filter((g) => g.phase === 'in-progress').length;
  const milestones = yearly.reduce(
    (acc, g) => {
      const m = milestoneProgress(g);
      if (m) {
        acc.done += m.done;
        acc.total += m.total;
      }
      return acc;
    },
    { done: 0, total: 0 },
  );
  const last4 = weeks.slice(-4);
  const recentProgress = last4.reduce((s, w) => s + w.progress, 0);
  const recentNone = last4.reduce((s, w) => s + w.none, 0);
  const recentNeutral = last4.reduce((s, w) => s + w.neutral, 0);
  const checkinRate = rate(recentProgress, recentNone);
  const reviewDays7 = (() => {
    // Days with a review in the last 7 days ≈ this week's bucket plus the tail of last week; the
    // buckets are weekly, so approximate with the current week and show the exact week label.
    const cur = weeks[weeks.length - 1];
    return cur ? cur.reviewDays : 0;
  })();
  const inProgressYearly = yearly.filter((g) => g.phase === 'in-progress');
  const fedYearly = inProgressYearly.filter((g) => childrenOf(goals, g.id).some((c) => c.phase !== 'achieved')).length;

  // ── Yearly rollup ──
  const rollup = useMemo(() => {
    const rows = sortGoals(yearly)
      .filter((g) => g.phase !== 'achieved')
      .map((g) => {
        const kids = childrenOf(goals, g.id);
        const m = milestoneProgress(g);
        const kidsDone = kids.filter((k) => k.phase === 'achieved').length;
        let p = 0;
        let n = 0;
        let last: string | undefined;
        for (const k of kids) {
          const c = checkins[k.id];
          if (c) {
            p += c.recentProgress;
            n += c.recentNone;
            if (c.lastDate && (!last || c.lastDate > last)) last = c.lastDate;
          }
          if (k.completedAt) {
            const d = k.completedAt.slice(0, 10);
            if (!last || d > last) last = d;
          }
        }
        return { goal: g, kids, kidsDone, m, rate: rate(p, n), last };
      });
    const order = (r: (typeof rows)[number]) => (r.goal.phase === 'in-progress' ? 0 : 1);
    const sorted = rows.sort((a, b) => order(a) - order(b) || (b.kids.length - a.kids.length) || ((b.m?.done ?? 0) - (a.m?.done ?? 0)));
    // Backlog goals with no weekly goal and no step done yet have nothing to report; count them instead.
    const shown = sorted.filter((r) => r.goal.phase === 'in-progress' || r.kids.length > 0 || (r.m?.done ?? 0) > 0);
    return { shown, hidden: sorted.length - shown.length };
  }, [goals, yearly, checkins]);

  // ── Needs attention ──
  const stuck = weekly
    .filter((g) => g.phase === 'in-progress')
    .map((g) => ({ goal: g, c: checkins[g.id] }))
    .filter(({ c }) => c && c.recentNone >= 2 && c.recentProgress === 0)
    .sort((a, b) => (b.c!.recentNone - a.c!.recentNone));
  const unfed = inProgressYearly.filter((g) => !childrenOf(goals, g.id).some((c) => c.phase !== 'achieved'));

  const hasDone = weeks.some((w) => w.weeklyDone + w.yearlyDone + w.recurringTotal > 0);
  const hasCheckins = weeks.some((w) => w.progress + w.neutral + w.none > 0);
  const reveal = (g: Goal) => onRevealGoal?.(g);

  return (
    <div className="space-y-5" style={{ minHeight: 360 }}>
      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <StatCard icon={<CheckCircle2 className="w-4 h-4" />} label="Done this week" value={doneThisWeek} sub={`of ${activeWeekly + doneThisWeek} weekly`} color="var(--positive)" />
        <StatCard
          icon={<Flag className="w-4 h-4" />}
          label="Milestones"
          value={milestones.total > 0 ? `${Math.round((milestones.done / milestones.total) * 100)}%` : '—'}
          sub={milestones.total > 0 ? `${milestones.done}/${milestones.total}` : 'none yet'}
          color="var(--accent)"
        />
        <StatCard
          icon={<TrendingUp className="w-4 h-4" />}
          label="Progress rate"
          value={checkinRate === null ? '—' : `${checkinRate}%`}
          sub={checkinRate === null ? 'no check-ins, 4 wks' : `${recentProgress + recentNone + recentNeutral} check-ins, 4 wks`}
          color={rateColor(checkinRate)}
        />
        <StatCard icon={<BookOpenCheck className="w-4 h-4" />} label="Journal reviews" value={reviewDays7} sub="days this week" color="var(--info)" />
        <StatCard
          icon={<Link2 className="w-4 h-4" />}
          label="Yearly fed"
          value={inProgressYearly.length > 0 ? `${fedYearly}/${inProgressYearly.length}` : '—'}
          sub="have a weekly goal"
          color={unfed.length > 0 ? 'var(--warning)' : 'var(--positive)'}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel icon={<Activity className="w-4 h-4" />} title="Completed per week" sub={`last ${WINDOW} weeks`}>
          {loading ? (
            <div className="flex items-center justify-center h-[200px]" style={{ color: 'var(--text-tertiary)' }}>
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : hasDone ? (
            <>
              <Bars data={weeks} tooltip={<DoneTooltip />}>
                <Bar dataKey="weeklyDone" stackId="d" fill="#FF6B00" radius={[0, 0, 0, 0]} />
                <Bar dataKey="recurringDone" stackId="d" fill="rgba(255,107,0,0.45)" />
                <Bar dataKey="yearlyDone" stackId="d" fill="#22c55e" radius={[3, 3, 0, 0]} />
              </Bars>
              <div className="flex items-center gap-4 mt-2 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: '#FF6B00' }} /> Weekly goals</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: 'rgba(255,107,0,0.45)' }} /> Recurring</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: '#22c55e' }} /> Yearly goals</span>
              </div>
            </>
          ) : (
            <Empty icon={<Activity className="w-8 h-8" />} title="Nothing completed yet" hint="Weekly goals you mark done show up here by the week you finished them." />
          )}
        </Panel>

        <Panel icon={<BookOpenCheck className="w-4 h-4" />} title="Journal check-ins" sub={`last ${WINDOW} weeks`}>
          {loading ? (
            <div className="flex items-center justify-center h-[200px]" style={{ color: 'var(--text-tertiary)' }}>
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : hasCheckins ? (
            <>
              <Bars data={weeks} tooltip={<CheckinTooltip />}>
                <Bar dataKey="progress" stackId="c" fill="#22c55e" />
                <Bar dataKey="neutral" stackId="c" fill="rgba(148,163,184,0.45)" />
                <Bar dataKey="none" stackId="c" fill="#ef4444" radius={[3, 3, 0, 0]} />
              </Bars>
              <div className="flex items-center gap-4 mt-2 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: '#22c55e' }} /> Made progress</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: 'rgba(148,163,184,0.45)' }} /> Neutral</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: '#ef4444' }} /> No progress</span>
              </div>
            </>
          ) : (
            <Empty icon={<BookOpenCheck className="w-8 h-8" />} title="No check-ins yet" hint="Each Daily Journal entry ends with a check-in per weekly goal. They'll chart here." />
          )}
        </Panel>
      </div>

      {/* Yearly rollup */}
      <Panel icon={<Target className="w-4 h-4" />} title="Yearly goals" sub="milestones · weekly goals feeding them · check-ins, last 2 weeks">
        {rollup.shown.length === 0 && rollup.hidden === 0 ? (
          <Empty icon={<Target className="w-8 h-8" />} title="No open yearly goals" hint="Add yearly goals in the Goals view and link weekly goals to them." />
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm" style={{ minWidth: 640 }}>
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-left" style={{ color: 'var(--text-tertiary)' }}>
                  <th className="font-medium px-1 pb-2">Goal</th>
                  <th className="font-medium px-1 pb-2 w-[22%]">Milestones</th>
                  <th className="font-medium px-1 pb-2 w-[14%]">This week</th>
                  <th className="font-medium px-1 pb-2 w-[12%]">Progress</th>
                  <th className="font-medium px-1 pb-2 w-[12%]">Last activity</th>
                </tr>
              </thead>
              <tbody>
                {rollup.shown.map(({ goal, kids, kidsDone, m, rate: r, last }) => {
                  const open = kids.length - kidsDone;
                  const mPct = m ? Math.round((m.done / m.total) * 100) : 0;
                  const backlog = goal.phase === 'not-started';
                  return (
                    <tr key={goal.id} className="border-t" style={{ borderColor: 'var(--border-subtle)', opacity: backlog ? 0.6 : 1 }} data-rollup={goal.id}>
                      <td className="px-1 py-2.5">
                        <button onClick={() => reveal(goal)} className="text-left hover:underline" style={{ color: 'var(--text-primary)' }}>
                          {goal.title}
                        </button>
                        {backlog && (
                          <span className="ml-2 text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
                            backlog
                          </span>
                        )}
                      </td>
                      <td className="px-1 py-2.5">
                        {m ? (
                          <div className="flex items-center gap-2">
                            <MiniBar pct={mPct} color="var(--positive)" />
                            <span className="text-xs tabular-nums whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                              {m.done}/{m.total}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>no steps</span>
                        )}
                      </td>
                      <td className="px-1 py-2.5 text-xs tabular-nums" style={{ color: kids.length ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}>
                        {kids.length ? (
                          <span className="inline-flex items-center gap-1">
                            <Repeat className="w-3 h-3" style={{ color: 'var(--info)' }} /> {open} open · {kidsDone} done
                          </span>
                        ) : (
                          'none'
                        )}
                      </td>
                      <td className="px-1 py-2.5 text-xs font-medium tabular-nums" style={{ color: rateColor(r) }}>
                        {r === null ? '—' : `${r}%`}
                      </td>
                      <td className="px-1 py-2.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                        {last ?? '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rollup.hidden > 0 && (
              <p className="text-xs px-1 pt-3" style={{ color: 'var(--text-tertiary)' }}>
                {rollup.hidden} more in the backlog with no activity yet.
              </p>
            )}
          </div>
        )}
      </Panel>

      {/* Needs attention */}
      {(stuck.length > 0 || unfed.length > 0) && (
        <Panel icon={<AlertTriangle className="w-4 h-4" />} title="Needs attention">
          <ul className="space-y-1.5">
            {stuck.map(({ goal, c }) => (
              <li key={goal.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <button onClick={() => reveal(goal)} className="text-sm text-left truncate hover:underline" style={{ color: 'var(--text-primary)' }}>
                  {goal.title}
                </button>
                <span className="text-xs whitespace-nowrap" style={{ color: 'var(--negative)' }}>
                  {c!.recentNone} × no progress, 2 wks
                </span>
              </li>
            ))}
            {unfed.map((goal) => (
              <li key={goal.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <button onClick={() => reveal(goal)} className="text-sm text-left truncate hover:underline" style={{ color: 'var(--text-primary)' }}>
                  {goal.title}
                </button>
                <span className="text-xs whitespace-nowrap" style={{ color: 'var(--warning)' }}>
                  in progress, no weekly goal feeding it
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
