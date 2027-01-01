/**
 * 2027 list model — MJ's "Floor" (daily non-negotiables) and year goals, shown
 * under Goals → Vision Board → 2027 Goals.
 *
 * Client-safe (no Redis imports). The whole document lives under
 * `year_list_2027:{userId}` and is replaced atomically on every edit: it is a
 * single-owner list of a few dozen rows, so a whole-document PUT keeps the
 * client and server trivially in sync.
 */

export type YearSectionId = 'floor' | 'goals';

export interface YearMilestone {
  id: string;
  text: string;
  done: boolean;
  doneAt?: string; // EST ISO
}

export interface YearGoal {
  id: string;
  text: string;
  done: boolean;
  doneAt?: string; // EST ISO
  milestones: YearMilestone[];
  createdAt: string; // EST ISO
}

export interface YearListData {
  floor: YearGoal[];
  goals: YearGoal[];
  seededAt?: string;
  updatedAt?: string;
}

export const YEAR_TEXT_MAX = 200;
export const YEAR_GOALS_CAP = 100; // per section
export const YEAR_MILESTONES_CAP = 30; // per goal

export const YEAR_SECTIONS: { id: YearSectionId; title: string; blurb: string }[] = [
  { id: 'floor', title: '2027 Floor', blurb: 'Daily non-negotiables' },
  { id: 'goals', title: '2027 Goals', blurb: 'What the year is for' },
];

export const SEED_FLOOR: string[] = [
  'Cardio - 15 mins.',
  'Post Content',
  'Meditate - 15 mins.',
  'Daily Affirmations',
  'Read - 30 mins.',
  'Trade',
  'Journal',
  'Water',
];

export const SEED_GOALS: string[] = [
  'Reach $250k in trading profits',
  'Sell 10,000 books on KDP',
  'Grow to 100k followers across platforms',
  'Monetize Social Media (Substack, TikTok, IG)',
  'Become debt free',
  'Travel to 5 new countries',
  'Confidently find my voice and post it online',
  'Best shape of my life',
  'Let my genius show',
  'Take chances professionally',
  'Incorporate swing trading - $10k/month',
  'Book a major speaking engagement',
  'Learn to dance and have fun again',
  'Train martial arts',
  'Play guitar + sing',
  'Learn a new language to conversation level',
  'Sell custom poetry',
  'Run a marathon',
  'Finish "Eat the Rich"',
];

export function yearListKey(userId: string): string {
  return `year_list_2027:${userId}`;
}

/** Trim and cap free text; undefined when empty or not a string. */
export function cleanText(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().slice(0, YEAR_TEXT_MAX);
  return t.length ? t : undefined;
}

/** Normalise an untrusted goal array. Rows without usable text are dropped; ids are kept when present. */
export function cleanGoals(v: unknown, fallbackId: () => string): YearGoal[] | null {
  if (!Array.isArray(v)) return null;
  const out: YearGoal[] = [];
  const seen = new Set<string>();
  for (const raw of v.slice(0, YEAR_GOALS_CAP)) {
    if (!raw || typeof raw !== 'object') continue;
    const g = raw as Record<string, unknown>;
    const text = cleanText(g.text);
    if (!text) continue;
    let id = typeof g.id === 'string' && g.id.length <= 64 ? g.id : fallbackId();
    if (seen.has(id)) id = fallbackId();
    seen.add(id);
    const milestones: YearMilestone[] = [];
    const mseen = new Set<string>();
    if (Array.isArray(g.milestones)) {
      for (const mr of g.milestones.slice(0, YEAR_MILESTONES_CAP)) {
        if (!mr || typeof mr !== 'object') continue;
        const m = mr as Record<string, unknown>;
        const mtext = cleanText(m.text);
        if (!mtext) continue;
        let mid = typeof m.id === 'string' && m.id.length <= 64 ? m.id : fallbackId();
        if (mseen.has(mid)) mid = fallbackId();
        mseen.add(mid);
        const done = m.done === true;
        milestones.push({ id: mid, text: mtext, done, ...(done && typeof m.doneAt === 'string' ? { doneAt: m.doneAt } : {}) });
      }
    }
    const done = g.done === true;
    out.push({
      id,
      text,
      done,
      ...(done && typeof g.doneAt === 'string' ? { doneAt: g.doneAt } : {}),
      milestones,
      createdAt: typeof g.createdAt === 'string' ? g.createdAt : '',
    });
  }
  return out;
}
