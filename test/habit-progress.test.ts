import { describe, it, expect } from 'vitest';
import {
  type HabitDef, type HistoryDays, type DayHabit,
  buildTimeline, rangeWindow, scoreHabit, summarize, heatmap, insights, dateSpan, isWeekdayOnlyHabit,
} from '../lib/habit-progress';

const daily: HabitDef = { id: 'read', name: 'Read', icon: '📚', frequency: 'daily' };
const weekdays: HabitDef = { id: 'trade', name: 'Trade', icon: '📈', frequency: 'weekdays', category: 'trading' };
const threeX: HabitDef = { id: 'gym', name: 'Gym', icon: '💪', frequency: '3x' };

function h(id: string, over: Partial<DayHabit> = {}): DayHabit {
  return { id, completed: false, skipped: false, paused: false, ...over };
}

/** Build history where `fill(date)` returns that day's record (or null = no record). */
function history(from: string, to: string, fill: (date: string) => DayHabit[] | null): HistoryDays {
  const out: HistoryDays = {};
  for (const d of dateSpan(from, to)) {
    const r = fill(d);
    if (r) out[d] = r;
  }
  return out;
}

// 2026-09-07 is a Monday.
const MON = '2026-09-07';
const SUN = '2026-09-13';

describe('buildTimeline', () => {
  it('rolls a missing day forward as nodata and leaves pre-history days uncovered', () => {
    const days: HistoryDays = {
      '2026-09-08': [h('read', { completed: true })],
      '2026-09-10': [h('read', { completed: true })],
    };
    const t = buildTimeline(days, [daily], MON, '2026-09-10');
    expect(t.byDate.has(MON)).toBe(false); // before first record
    expect(t.byDate.get('2026-09-08')!.get('read')).toBe('done');
    expect(t.byDate.get('2026-09-09')!.get('read')).toBe('nodata');
    expect(t.recorded.has('2026-09-09')).toBe(false);
    expect(t.firstDate).toBe('2026-09-08');
  });

  it('marks paused, absent, skipped, weekend-off states', () => {
    const days = history(MON, SUN, (d) => [
      h('read', { skipped: d === MON, paused: d === '2026-09-08' }),
      h('trade'),
    ]);
    const t = buildTimeline(days, [daily, weekdays, threeX], MON, SUN);
    expect(t.byDate.get(MON)!.get('read')).toBe('skipped');
    expect(t.byDate.get('2026-09-08')!.get('read')).toBe('paused');
    expect(t.byDate.get('2026-09-09')!.get('read')).toBe('missed');
    expect(t.byDate.get('2026-09-12')!.get('trade')).toBe('off'); // Saturday
    expect(t.byDate.get(MON)!.get('gym')).toBe('absent'); // not in the record
  });
});

describe('scoreHabit', () => {
  it('scores daily habits per due day; skips and no-record days count as misses', () => {
    // Mon done, Tue skipped, Wed no record, Thu–Sun done.
    const days = history(MON, SUN, (d) => (d === '2026-09-09' ? null : [h('read', { completed: d !== '2026-09-08', skipped: d === '2026-09-08' })]));
    const t = buildTimeline(days, [daily], MON, SUN);
    const s = scoreHabit(t, daily, MON, SUN, '2026-09-14');
    expect(s.due).toBe(7);
    expect(s.done).toBe(5);
    expect(s.pct).toBe(71);
    expect(s.skips).toBe(2);
    expect(s.noDataSkips).toBe(1);
    expect(s.forgot).toBe(0);
    expect(s.longestStreak).toBe(4);
    expect(s.currentStreak).toBe(4); // Thu–Sun, today (Mon 14th) not recorded → nothing to add
  });

  it("doesn't count weekends against weekday-only habits", () => {
    const days = history(MON, SUN, (d) => [h('trade', { completed: d <= '2026-09-11' })]);
    const t = buildTimeline(days, [weekdays], MON, SUN);
    const s = scoreHabit(t, weekdays, MON, SUN, '2026-09-14');
    expect(s.due).toBe(5);
    expect(s.pct).toBe(100);
  });

  it('scores goal-per-period habits by period, capped at the goal', () => {
    // Week 1: 4 sessions (goal 3 → capped), week 2: 1 session.
    const done = new Set(['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-16']);
    const days = history(MON, '2026-09-20', (d) => [h('gym', { completed: done.has(d) })]);
    const t = buildTimeline(days, [threeX], MON, '2026-09-20');
    const s = scoreHabit(t, threeX, MON, '2026-09-20', '2026-09-21');
    expect(s.periodsTotal).toBe(2);
    expect(s.periodsHit).toBe(1);
    expect(s.due).toBe(6);
    expect(s.done).toBe(4);
    expect(s.pct).toBe(67);
    expect(s.weekly).toEqual([100, 33]);
  });

  it('ignores a period the habit was paused in, or that predates it', () => {
    const days = history(MON, '2026-09-20', (d) => (d < '2026-09-09' ? [] : [h('gym', { paused: d === '2026-09-15' })]));
    const t = buildTimeline(days, [threeX], MON, '2026-09-20');
    const s = scoreHabit(t, threeX, MON, '2026-09-20', '2026-09-21');
    expect(s.periodsTotal).toBe(0);
    expect(s.pct).toBeNull();
  });
});

describe('heatmap', () => {
  it('flags no-record and all-skipped days; goal habits only count when done', () => {
    const days = history(MON, '2026-09-09', (d) =>
      d === '2026-09-08' ? null : [h('read', { skipped: d === '2026-09-09', completed: d === MON }), h('gym', { completed: d === MON })]);
    const t = buildTimeline(days, [daily, threeX], MON, '2026-09-09');
    const [mon, tue, wed] = heatmap(t, MON, '2026-09-09');
    expect(mon).toMatchObject({ due: 2, done: 2, ratio: 1 });
    expect(tue).toMatchObject({ noData: true, ratio: 0 });
    expect(wed).toMatchObject({ allSkipped: true, due: 1 });
  });
});

describe('summarize + insights', () => {
  it('rolls habits into overall %, perfect days, weekdays, and callouts', () => {
    const days = history('2026-08-03', '2026-09-27', (d) => {
      const dow = new Date(d + 'T00:00:00Z').getUTCDay();
      return [
        h('read', { completed: dow !== 0 }), // misses every Sunday
        h('trade', { completed: false, skipped: dow >= 1 && dow <= 5 && dow % 2 === 1 }),
      ];
    });
    const t = buildTimeline(days, [daily, weekdays], '2026-08-03', '2026-09-27');
    const cur = summarize(t, '2026-08-31', '2026-09-27', '2026-09-28');
    const prev = summarize(t, '2026-08-03', '2026-08-30', '2026-09-28');
    expect(cur.scores.find((s) => s.habit.id === 'read')!.pct).toBe(86);
    expect(cur.scores.find((s) => s.habit.id === 'trade')!.pct).toBe(0);
    expect(cur.perfectDays).toBe(4); // only Saturdays: Read done, Trade off
    expect(cur.weekdays.find((d) => d.label === 'Sun')!.pct).toBe(0);
    const ins = insights(cur, prev);
    expect(ins.improve[0].habitId).toBe('trade');
    expect(ins.improve.some((i) => i.text.includes('skipped'))).toBe(true);
    expect(ins.wins.some((i) => i.habitId === 'read')).toBe(true);
  });
});

describe('insights wording', () => {
  it('calls only the lowest habit "weakest"', () => {
    const write: HabitDef = { id: 'write', name: 'Write', icon: '📝', frequency: 'daily' };
    const days = history('2026-09-01', '2026-09-28', (d) => {
      const n = Number(d.slice(8));
      return [h('read', { completed: n % 5 === 0 }), h('write', { completed: n % 3 === 0 })];
    });
    const t = buildTimeline(days, [daily, write], '2026-09-01', '2026-09-28');
    const ins = insights(summarize(t, '2026-09-01', '2026-09-28', '2026-09-29'), null);
    expect(ins.improve.filter((i) => i.text.includes('weakest habit'))).toHaveLength(1);
    expect(ins.improve[0].habitId).toBe('read');
    expect(ins.improve[1].text).toContain('also lagging');
  });
});

describe('rangeWindow', () => {
  it('ends yesterday with an equal-length comparison window', () => {
    expect(rangeWindow('1m', '2026-10-04')).toEqual({ from: '2026-09-04', to: '2026-10-03', prevFrom: '2026-08-05', prevTo: '2026-09-03' });
  });
  it('YTD runs Jan 1 → yesterday against the same span last year', () => {
    expect(rangeWindow('ytd', '2026-10-04')).toEqual({ from: '2026-01-01', to: '2026-10-03', prevFrom: '2025-01-01', prevTo: '2025-10-03' });
  });
});

describe('1W range', () => {
  it('runs Monday → yesterday against the same days last week', () => {
    // 2026-10-22 is a Thursday.
    expect(rangeWindow('1w', '2026-10-22')).toEqual({ from: '2026-10-19', to: '2026-10-21', prevFrom: '2026-10-12', prevTo: '2026-10-14' });
  });
  it('falls back to last full week on a Monday', () => {
    expect(rangeWindow('1w', '2026-10-19')).toEqual({ from: '2026-10-12', to: '2026-10-18', prevFrom: '2026-10-05', prevTo: '2026-10-11' });
  });

  it('scores a goal habit on the week in progress when openPeriods is set', () => {
    // Mon + Tue done, through Wednesday.
    const days = history(MON, '2026-09-09', (d) => [h('gym', { completed: d !== '2026-09-09' })]);
    const t = buildTimeline(days, [threeX], MON, '2026-09-09');
    const closed = scoreHabit(t, threeX, MON, '2026-09-09', '2026-09-10');
    expect(closed.due).toBe(0); // no week has ended yet
    const open = scoreHabit(t, threeX, MON, '2026-09-09', '2026-09-10', { openPeriods: true });
    expect(open).toMatchObject({ due: 3, done: 2, pct: 67, periodsTotal: 1, periodsHit: 0 });
    // And the habit shows up in the summary instead of being filtered out.
    const sum = summarize(t, MON, '2026-09-09', '2026-09-10', { openPeriods: true });
    expect(sum.scores.map((s) => s.habit.id)).toContain('gym');
  });

  it('reports a monthly habit month-to-date', () => {
    const monthly: HabitDef = { id: 'vol', name: 'Volunteer', icon: '🤝', frequency: 'monthly' };
    const days = history('2026-09-01', '2026-09-09', (d) => [h('vol', { completed: d === '2026-09-02' })]);
    const t = buildTimeline(days, [monthly], '2026-09-01', '2026-09-09');
    const s = scoreHabit(t, monthly, MON, '2026-09-09', '2026-09-10', { openPeriods: true });
    expect(s).toMatchObject({ due: 1, done: 1, pct: 100, streakUnit: 'month' });
  });

  it('uses the comparison label and a lower due threshold in insights', () => {
    // This week (Mon–Wed): Read missed Wednesday (67%); last week same days: all done.
    const days = history('2026-08-31', '2026-09-09', (d) => [h('read', { completed: d !== '2026-09-09' })]);
    const t = buildTimeline(days, [daily], '2026-08-31', '2026-09-09');
    const cur = summarize(t, MON, '2026-09-09', '2026-09-10');
    const prev = summarize(t, '2026-08-31', '2026-09-02', '2026-09-10');
    const ins = insights(cur, prev, { prevLabel: 'the same days last week', minDue: 1, weekdayPattern: false });
    expect(ins.improve.some((i) => i.text.includes('vs the same days last week'))).toBe(true);
    // With only two days in, the default threshold (3 due) stays quiet.
    const twoDays = summarize(t, MON, '2026-09-08', '2026-09-09');
    expect(insights(twoDays, prev).improve).toHaveLength(0);
    expect(insights(twoDays, prev, { minDue: 1 }).wins.some((i) => i.text.includes('100%'))).toBe(true);
  });
});

describe('1W insights for goal habits', () => {
  it('nudges toward the goal instead of judging an unfinished week', () => {
    const days = history(MON, '2026-09-09', (d) => [h('gym', { completed: d === MON })]);
    const t = buildTimeline(days, [threeX], MON, '2026-09-09');
    const cur = summarize(t, MON, '2026-09-09', '2026-09-10', { openPeriods: true });
    const ins = insights(cur, null, { minDue: 1, openPeriods: true });
    expect(ins.improve[0].text).toContain('1/3 for the week so far — 2 more');
  });
});

describe('isWeekdayOnlyHabit', () => {
  it('treats Trade, Trade Journal and Follow Rules as trading-day habits', () => {
    expect(isWeekdayOnlyHabit({ id: 'habit_1', name: 'Trade' })).toBe(true);
    expect(isWeekdayOnlyHabit({ id: 'habit_2', name: 'Trade Journal' })).toBe(true);
    expect(isWeekdayOnlyHabit({ id: 'habit_3', name: 'Follow Rules' })).toBe(true);
    expect(isWeekdayOnlyHabit({ id: 'habit_4', name: ' Follow the trading rules 📏 ' })).toBe(true);
    expect(isWeekdayOnlyHabit({ id: 'follow-rules', name: 'Anything' })).toBe(true);
  });

  it('leaves everyday habits alone', () => {
    expect(isWeekdayOnlyHabit({ id: 'habit_5', name: 'Read' })).toBe(false);
    expect(isWeekdayOnlyHabit({ id: 'habit_6', name: 'Follow up on emails' })).toBe(false);
    expect(isWeekdayOnlyHabit({ id: 'habit_7', name: 'House rules' })).toBe(false);
  });
});
