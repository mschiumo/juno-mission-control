import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireOwner } from '@/lib/auth-session';
import { getRedisClient } from '@/lib/redis';
import { getNowInEST } from '@/lib/date-utils';
import { type YearGoal, type YearListData, SEED_FLOOR, SEED_GOALS, cleanGoals, yearListKey } from '@/lib/goals/year-list';

type RedisClient = Awaited<ReturnType<typeof getRedisClient>>;

function seedRows(texts: string[], now: string): YearGoal[] {
  return texts.map((text) => ({ id: randomUUID(), text, done: false, milestones: [], createdAt: now }));
}

async function readList(redis: RedisClient, userId: string): Promise<YearListData> {
  const raw = await redis.get(yearListKey(userId));
  if (raw) {
    const parsed = JSON.parse(raw) as Partial<YearListData>;
    return {
      floor: Array.isArray(parsed.floor) ? parsed.floor : [],
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      seededAt: parsed.seededAt,
      updatedAt: parsed.updatedAt,
    };
  }
  // First visit: materialise the handwritten list so every row can be edited like any other.
  const now = getNowInEST();
  const seeded: YearListData = { floor: seedRows(SEED_FLOOR, now), goals: seedRows(SEED_GOALS, now), seededAt: now, updatedAt: now };
  await redis.set(yearListKey(userId), JSON.stringify(seeded));
  return seeded;
}

// GET — the whole list (seeds on first read).
export async function GET() {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const redis = await getRedisClient();
    const data = await readList(redis, auth.userId);
    return NextResponse.json({ success: true, data });
  } catch (e) {
    console.error('year-list GET failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to load 2027 list' }, { status: 500 });
  }
}

// PUT — replace both sections: { floor: YearGoal[], goals: YearGoal[] }.
// Rows are normalised server-side (text trimmed/capped, ids de-duplicated, empty rows dropped).
export async function PUT(request: NextRequest) {
  const auth = await requireOwner();
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const floor = cleanGoals(body.floor, randomUUID);
    const goals = cleanGoals(body.goals, randomUUID);
    if (!floor || !goals) {
      return NextResponse.json({ success: false, error: 'floor and goals arrays required' }, { status: 400 });
    }
    const redis = await getRedisClient();
    const current = await readList(redis, auth.userId);
    const now = getNowInEST();
    // Fill in createdAt for brand-new rows the client could not stamp.
    for (const g of [...floor, ...goals]) if (!g.createdAt) g.createdAt = now;
    const next: YearListData = { floor, goals, seededAt: current.seededAt, updatedAt: now };
    await redis.set(yearListKey(auth.userId), JSON.stringify(next));
    return NextResponse.json({ success: true, data: next });
  } catch (e) {
    console.error('year-list PUT failed:', e);
    return NextResponse.json({ success: false, error: 'Failed to save 2027 list' }, { status: 500 });
  }
}
