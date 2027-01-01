#!/usr/bin/env node
/**
 * Seed MJ's 2027 goals into Goals → Yearly (with milestones + targets) and a
 * starter set of Weekly goals linked to them. Idempotent: goals whose title
 * already exists are skipped. Also folds legacy Daily goals into Weekly and
 * carries over any milestones/done states from the retired 2027 checklist
 * (`year_list_2027:{user}`) before optionally deleting that key.
 *
 *   node scripts/seed-2027-goals.mjs --user <userId> [--url redis://…] [--apply] [--drop-year-list]
 *
 * Without --apply it is a dry run that prints what would change.
 */
import { createClient } from 'redis';
import { randomUUID } from 'crypto';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const USER = opt('user');
const URL = opt('url', process.env.REDIS_URL || 'redis://localhost:6379');
const APPLY = flag('apply');
const DROP_YEAR_LIST = flag('drop-year-list');
if (!USER) {
  console.error('--user <userId> is required');
  process.exit(1);
}

// ── The plan (reviewed with MJ on 2027-01-01) ─────────────────────────────────
// weekly: the recurring behavior that earns the goal; `active` = created now,
// the rest are recorded in the yearly goal's notes for when it is promoted.
const PLAN = [
  { title: 'Reach $250k in trading profits', target: { target: 250000, unit: '$' }, milestones: ['$50k', '$100k', '$150k', '$200k'],
    weekly: { title: 'Trading · Rules followed 5 of 5 sessions', target: { target: 5, unit: 'sessions' }, recurrence: 'weekly' }, active: true },
  { title: 'Sell 10,000 books on KDP', target: { target: 10000, unit: 'books' }, milestones: ['Next title live', 'First ad campaign running', '1,000 sold', '5,000 sold'],
    weekly: { title: 'Writing · Write 5,000 words', target: { target: 5000, unit: 'words' }, recurrence: 'weekly' }, active: true },
  { title: 'Finish "Eat the Rich"', target: { target: 4, unit: 'stages' }, milestones: ['First draft complete', 'Revision pass done', 'Beta readers finished', 'Final manuscript'],
    weekly: { title: 'Writing · Write 5,000 words', shared: true } },
  { title: 'Grow to 100k followers across platforms', target: { target: 100000, unit: 'followers' }, milestones: ['10k', '25k', '50k'],
    weekly: { title: 'Social · Publish 5 posts', target: { target: 5, unit: 'posts' }, recurrence: 'weekly' }, active: true },
  { title: 'Monetize Social Media (Substack, TikTok, IG)', target: { target: 1000, unit: '$ / month' }, milestones: ['Substack paid tier on', 'TikTok creator program accepted', 'First brand deal', 'First $1k month'],
    weekly: { title: 'Social · 1 Substack post', target: { target: 1, unit: 'post' }, recurrence: 'weekly' } },
  { title: 'Become debt free', target: { target: 1, unit: 'balance cleared' }, milestones: ['Each card paid off (add one milestone per card from Finances)'],
    weekly: { title: 'Debt · Extra payment made', target: { target: 1, unit: 'payment' }, recurrence: 'monthly' }, active: true },
  { title: 'Incorporate swing trading - $10k/month', target: { target: 10000, unit: '$ / month' }, milestones: ['Written swing playbook', '10 swings journaled', 'First $5k month'],
    weekly: { title: 'Swing · Watchlist reviewed + 1 setup journaled', target: { target: 1, unit: 'setup' }, recurrence: 'weekly' } },
  { title: 'Best shape of my life', milestones: ['Baseline photos + measurements', '12-week block complete', 'Re-test'],
    weekly: { title: 'Fitness · 6 training sessions', target: { target: 6, unit: 'sessions' }, recurrence: 'weekly' } },
  { title: 'Run a marathon', target: { target: 26.2, unit: 'mi race' }, milestones: ['Register for a race', '10 mi long run', '15 mi long run', '20 mi long run'],
    weekly: { title: 'Running · 3 runs', target: { target: 3, unit: 'runs' }, recurrence: 'weekly' }, active: true },
  { title: 'Confidently find my voice and post it online', target: { target: 25, unit: 'videos' }, milestones: ['First talking-head video', '10 videos', 'First live'],
    weekly: { title: 'Voice · 2 face-to-camera videos', target: { target: 2, unit: 'videos' }, recurrence: 'weekly' } },
  { title: 'Let my genius show', target: { target: 12, unit: 'pieces' }, milestones: ['One public piece per month'],
    weekly: { title: 'Genius · 1 long-form piece published', target: { target: 1, unit: 'piece' }, recurrence: 'weekly' } },
  { title: 'Take chances professionally', target: { target: 10, unit: 'pitches' }, milestones: ['First pitch sent', 'First yes'],
    weekly: { title: 'Chances · 1 pitch or application sent', target: { target: 1, unit: 'pitch' }, recurrence: 'weekly' } },
  { title: 'Book a major speaking engagement', target: { target: 1, unit: 'booking' }, milestones: ['Speaker one-pager', '10 pitches sent', 'First paid talk'],
    weekly: { title: 'Speaking · 2 event pitches', target: { target: 2, unit: 'pitches' }, recurrence: 'weekly' } },
  { title: 'Travel to 5 new countries', target: { target: 5, unit: 'countries' }, milestones: ['Trip 1 booked', 'Trip 2 booked', 'Trip 3 booked', 'Trip 4 booked', 'Trip 5 booked'],
    weekly: { title: 'Travel · Plan or book the next trip', target: { target: 1, unit: 'step' }, recurrence: 'monthly' } },
  { title: 'Learn to dance and have fun again', target: { target: 20, unit: 'classes' }, milestones: ['Sign up for a class', '10 classes', 'First social dance night'],
    weekly: { title: 'Dance · 1 class', target: { target: 1, unit: 'class' }, recurrence: 'weekly' } },
  { title: 'Train martial arts', target: { target: 50, unit: 'sessions' }, milestones: ['Join a gym', 'First stripe', 'First sparring'],
    weekly: { title: 'Martial arts · 2 sessions', target: { target: 2, unit: 'sessions' }, recurrence: 'weekly' } },
  { title: 'Play guitar + sing', target: { target: 5, unit: 'songs' }, milestones: ['Learn 3 songs', 'Record one', 'Perform for someone'],
    weekly: { title: 'Music · 3 practice sessions', target: { target: 3, unit: 'sessions' }, recurrence: 'weekly' } },
  { title: 'Learn a new language to conversation level', milestones: ['Pick language + tutor', 'A1', 'First 30-minute conversation', 'A2'],
    weekly: { title: 'Language · 3 lessons', target: { target: 3, unit: 'lessons' }, recurrence: 'weekly' } },
  { title: 'Sell custom poetry', target: { target: 10, unit: 'sales' }, milestones: ['Store page live', 'First sale'],
    weekly: { title: 'Poetry · 1 listing or piece shipped', target: { target: 1, unit: 'piece' }, recurrence: 'weekly' } },
];

// ── Helpers ───────────────────────────────────────────────────────────────────
function nowEST() {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'shortOffset' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const off = /GMT([+-]\d+)/.exec(parts.timeZoneName)?.[1] ?? '-5';
  const offset = `${off.startsWith('-') ? '-' : '+'}${String(Math.abs(Number(off))).padStart(2, '0')}:00`;
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}:${parts.second}${offset}`;
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9$]+/g, ' ').trim();

// ── Main ──────────────────────────────────────────────────────────────────────
const redis = createClient({ url: URL, socket: { reconnectStrategy: false } });
redis.on('error', (e) => console.error('redis:', e.message));
await redis.connect();

const goalsKey = `goals_data:${USER}`;
const yearListKey = `year_list_2027:${USER}`;
const raw = await redis.get(goalsKey);
const goals = raw ? JSON.parse(raw) : { yearly: [], weekly: [], daily: [], collaborative: [] };
for (const k of ['yearly', 'weekly', 'daily', 'collaborative']) goals[k] ??= [];
const yearListRaw = await redis.get(yearListKey);
const yearList = yearListRaw ? JSON.parse(yearListRaw) : null;

console.log(`Redis: ${URL.replace(/\/\/.*@/, '//***@')}  user: ${USER}  mode: ${APPLY ? 'APPLY' : 'dry run'}`);
console.log(`Existing — yearly ${goals.yearly.length}, weekly ${goals.weekly.length}, daily ${goals.daily.length}, collaborative ${goals.collaborative.length}`);
if (goals.yearly.length) console.log('  yearly:', goals.yearly.map((g) => g.title).join(' | '));
if (goals.weekly.length) console.log('  weekly:', goals.weekly.map((g) => g.title).join(' | '));
if (goals.daily.length) console.log('  daily :', goals.daily.map((g) => g.title).join(' | '));
console.log(yearList ? `2027 checklist found: ${yearList.goals?.length ?? 0} goals, ${yearList.floor?.length ?? 0} floor rows` : '2027 checklist: none');

const ts = nowEST();
const report = { yearlyAdded: [], yearlySkipped: [], weeklyAdded: [], weeklySkipped: [], carried: [], folded: [] };

// 1. Fold legacy daily → weekly (the Daily bucket is retired).
for (const g of goals.daily) {
  g.category = 'weekly';
  goals.weekly.push(g);
  report.folded.push(g.title);
}
goals.daily = [];

// 2. Yearly goals. When the 2027 checklist exists it is the source of truth for
//    WHICH goals exist and their milestones (MJ edited it by hand); the PLAN
//    contributes targets, notes and starter weekly goals for matching titles and
//    fills in milestones only where the checklist row has none. Without a
//    checklist the PLAN alone is seeded.
const yearlyByTitle = new Map(goals.yearly.map((g) => [norm(g.title), g]));
const planByTitle = new Map(PLAN.map((p) => [norm(p.title), p]));
const sourceRows = yearList?.goals?.length
  ? yearList.goals.map((row) => ({ title: row.text, row, plan: planByTitle.get(norm(row.text)) }))
  : PLAN.map((plan) => ({ title: plan.title, row: undefined, plan }));
for (const { title, row, plan } of sourceRows) {
  if (yearlyByTitle.has(norm(title))) {
    report.yearlySkipped.push(title);
    continue;
  }
  const own = (row?.milestones ?? []).filter((m) => m.text);
  const texts = own.length ? own : (plan?.milestones ?? []).map((text) => ({ text, done: false }));
  const items = texts.map((m) => ({ id: randomUUID(), text: m.text, status: m.done ? 'completed' : 'pending', createdAt: ts }));
  if (row) report.carried.push(`${title} (${own.length} own milestone${own.length === 1 ? '' : 's'}${own.length ? '' : plan ? ', using drafted' : ''}${row.done ? ', done' : ''})`);
  const notes = plan?.weekly
    ? plan.weekly.shared
      ? `Weekly behavior: shares "${plan.weekly.title}" with the KDP goal.`
      : `Weekly behavior when active: ${plan.weekly.title}${plan.weekly.target ? ` (${plan.weekly.target.target} ${plan.weekly.target.unit}${plan.weekly.recurrence === 'monthly' ? ' / month' : ' / week'})` : ''}.`
    : undefined;
  const goal = {
    id: randomUUID(),
    title,
    phase: row?.done ? 'achieved' : 'not-started',
    category: 'yearly',
    source: 'mj',
    notes,
    actionItems: items,
    target: plan?.target ? { current: 0, ...plan.target } : undefined,
    createdAt: ts,
    ...(row?.done ? { completedAt: row.doneAt || ts } : {}),
  };
  goals.yearly.push(goal);
  yearlyByTitle.set(norm(title), goal);
  report.yearlyAdded.push(title + (plan ? '' : ' (from checklist only)'));
}

// 3. Starter weekly goals (active five), linked to their yearly parent.
const weeklyByTitle = new Map(goals.weekly.map((g) => [norm(g.title), g]));
for (const p of PLAN) {
  if (!p.active || !p.weekly || p.weekly.shared) continue;
  if (weeklyByTitle.has(norm(p.weekly.title))) {
    report.weeklySkipped.push(p.weekly.title);
    continue;
  }
  const parent = yearlyByTitle.get(norm(p.title));
  if (!parent) {
    report.weeklySkipped.push(`${p.weekly.title} (no yearly goal "${p.title}")`);
    continue;
  }
  const goal = {
    id: randomUUID(),
    title: p.weekly.title,
    phase: 'in-progress',
    category: 'weekly',
    source: 'mj',
    parentId: parent.id,
    target: p.weekly.target ? { current: 0, ...p.weekly.target } : undefined,
    recurrence: p.weekly.recurrence,
    recurrenceAnchor: ts,
    streak: { current: 0, best: 0 },
    createdAt: ts,
  };
  goals.weekly.push(goal);
  weeklyByTitle.set(norm(goal.title), goal);
  report.weeklyAdded.push(`${goal.title} → ${p.title}`);
}

// ── Report / write ────────────────────────────────────────────────────────────
const show = (label, arr) => console.log(`${label} (${arr.length})${arr.length ? ':\n  - ' + arr.join('\n  - ') : ''}`);
show('Daily folded into Weekly', report.folded);
show('Yearly to add', report.yearlyAdded);
show('Yearly already present (skipped)', report.yearlySkipped);
show('Carried over from 2027 checklist', report.carried);
show('Weekly to add', report.weeklyAdded);
show('Weekly already present (skipped)', report.weeklySkipped);

if (APPLY) {
  await redis.set(goalsKey, JSON.stringify(goals));
  console.log(`Wrote ${goalsKey}: yearly ${goals.yearly.length}, weekly ${goals.weekly.length}`);
  if (DROP_YEAR_LIST && yearListRaw) {
    await redis.del(yearListKey);
    console.log(`Deleted ${yearListKey}`);
  }
} else {
  console.log('Dry run — nothing written. Re-run with --apply (and --drop-year-list to remove the old checklist key).');
}
await redis.quit();
