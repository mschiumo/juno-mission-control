'use client';

import { useMemo } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus } from 'lucide-react';
import { CONTENT_PLATFORMS, type ContentPlatformId } from '@/lib/content/platforms';
import { GhostButton, Panel, PlatformIcon, WireframeBadge } from './wireframe';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Fixed sample slots so the grid shows what a scheduled month will look like. */
const SAMPLE_SLOTS: { day: number; platform: ContentPlatformId; kind: string }[] = [
  { day: 2, platform: 'instagram', kind: 'Quote card' },
  { day: 4, platform: 'substack', kind: 'Essay' },
  { day: 6, platform: 'tiktok', kind: 'Reading' },
  { day: 9, platform: 'threads', kind: 'Thread' },
  { day: 11, platform: 'x', kind: 'Line' },
  { day: 13, platform: 'instagram', kind: 'Carousel' },
  { day: 16, platform: 'mjswrites', kind: 'Post' },
  { day: 18, platform: 'etsy', kind: 'Listing' },
  { day: 20, platform: 'instagram', kind: 'Reel' },
  { day: 23, platform: 'substack', kind: 'Essay' },
  { day: 25, platform: 'threads', kind: 'Thread' },
  { day: 27, platform: 'tiktok', kind: 'Reading' },
];

/**
 * Calendar — one month of planned posts, colour-coded by platform. The grid
 * is laid out from the real current month so the wireframe reads naturally;
 * the slots on it are samples, not stored data.
 */
export default function ContentCalendar({ scope }: { scope: ContentPlatformId | 'all' }) {
  const { label, cells } = useMemo(() => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    // Monday-first offset
    const lead = (first.getDay() + 6) % 7;
    const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    return { label: first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), cells, today: now.getDate() };
  }, []);
  const today = new Date().getDate();

  const slots = SAMPLE_SLOTS.filter((s) => scope === 'all' || s.platform === scope);

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel
          title={label}
          icon={<CalendarDays className="w-4 h-4" />}
          className="xl:col-span-2"
          action={
            <>
              <WireframeBadge>Sample slots</WireframeBadge>
              <div className="flex items-center gap-1">
                <GhostButton><ChevronLeft className="w-3.5 h-3.5" /></GhostButton>
                <GhostButton><ChevronRight className="w-3.5 h-3.5" /></GhostButton>
              </div>
            </>
          }
        >
          <div className="grid grid-cols-7 gap-1 mb-1">
            {WEEKDAYS.map((d) => (
              <div key={d} className="metric-label text-center py-1">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((day, i) => {
              const daySlots = day ? slots.filter((s) => s.day === day) : [];
              const isToday = day === today;
              return (
                <div
                  key={i}
                  className="min-h-[72px] md:min-h-[88px] rounded-lg p-1.5 flex flex-col gap-1"
                  style={{
                    background: day ? 'var(--surface-2)' : 'transparent',
                    border: `1px solid ${isToday ? 'var(--accent)' : day ? 'var(--border-subtle)' : 'transparent'}`,
                  }}
                >
                  {day && (
                    <span className="text-[11px] font-mono" style={{ color: isToday ? 'var(--accent)' : 'var(--text-tertiary)' }}>
                      {day}
                    </span>
                  )}
                  {daySlots.map((s, j) => {
                    const p = CONTENT_PLATFORMS.find((x) => x.id === s.platform)!;
                    return (
                      <span
                        key={j}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium truncate"
                        style={{ background: `${p.color}22`, color: p.color }}
                        title={`${p.label} · ${s.kind}`}
                      >
                        <PlatformIcon id={p.id} className="w-2.5 h-2.5 flex-shrink-0" />
                        <span className="truncate hidden sm:inline">{s.kind}</span>
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel title="Upcoming" icon={<Clock3 className="w-4 h-4" />} action={<GhostButton><Plus className="w-3.5 h-3.5" /> Schedule</GhostButton>}>
          <ul className="space-y-2">
            {slots.filter((s) => s.day >= today).slice(0, 6).map((s, i) => {
              const p = CONTENT_PLATFORMS.find((x) => x.id === s.platform)!;
              return (
                <li key={i} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  <span className="w-8 h-8 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${p.color}1f`, color: p.color }}>
                    <PlatformIcon id={p.id} className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm truncate" style={{ color: 'var(--text-primary)' }}>{s.kind} · {p.label}</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{label.split(' ')[0]} {s.day} · time TBD</p>
                  </div>
                  <span className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-tertiary)' }}>Draft</span>
                </li>
              );
            })}
            {slots.filter((s) => s.day >= today).length === 0 && (
              <li className="text-sm text-center py-6" style={{ color: 'var(--text-tertiary)' }}>Nothing scheduled for the rest of the month.</li>
            )}
          </ul>
          <p className="mt-4 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            Scheduling, drag-to-reschedule and an optional Google Calendar push come with the first integration.
          </p>
        </Panel>
      </div>
    </div>
  );
}
