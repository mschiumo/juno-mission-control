'use client';

import { CalendarCheck, CheckCircle2, Circle, ExternalLink, Flame, Loader2, RefreshCw, AlertTriangle, MinusCircle } from 'lucide-react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { POSTING_PLATFORMS, type PlatformPosting, type PostingDay, type PostingPlatformId } from '@/lib/content/posting';
import { Panel, PlatformIcon } from './wireframe';
import { relativeTime } from './use-instagram';
import type { UsePosting } from './use-posting';

/**
 * "Posted today" — the posting tracker on Content → Overview. One row per
 * platform with today's posts (ET), a Required toggle per platform, the
 * streak of complete days, and the last two weeks as dots. The nightly check
 * at 11 PM ET credits one habit on the Dashboard, "Post Content", once every
 * required platform has a post. The per-platform ticks live only here.
 */
export default function PostingTracker({ posting }: { posting: UsePosting }) {
  const { data, loading, checking, error, checkNow, setRequired } = posting;
  const today = data?.today ?? null;
  const connected = today?.platforms.filter((p) => p.connected && !p.informational) ?? [];

  const toggleRequired = (id: PostingPlatformId) => {
    if (!data) return;
    const next = data.settings.required.includes(id) ? data.settings.required.filter((p) => p !== id) : [...data.settings.required, id];
    void setRequired(next);
  };

  const headline = !today
    ? null
    : today.requiredCount === 0
      ? { label: 'Nothing required', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' }
      : today.complete
        ? { label: 'Posted everywhere', color: 'var(--positive)', bg: 'var(--positive-dim)' }
        : { label: `${today.postedCount} of ${today.requiredCount} platforms`, color: 'var(--warning)', bg: 'var(--warning-dim)' };

  return (
    <Panel
      title="Posted today"
      icon={<CalendarCheck className="w-4 h-4" />}
      action={
        <>
          {data && data.streak > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: 'var(--accent)' }} title="Consecutive days with every required platform posted">
              <Flame className="w-3.5 h-3.5" /> {data.streak}d
            </span>
          )}
          {headline && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium" style={{ color: headline.color, background: headline.bg }}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
              {headline.label}
            </span>
          )}
          <button
            type="button"
            onClick={() => void checkNow()}
            disabled={checking || loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors disabled:opacity-50"
            style={{ color: 'var(--text-secondary)', border: '1px solid var(--border-default)', background: 'transparent' }}
            title="Re-read every platform and judge today"
          >
            {checking ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Check now
          </button>
        </>
      }
    >
      {loading ? (
        <p className="text-xs py-4 text-center" style={{ color: 'var(--text-tertiary)' }}>Checking today&apos;s posts…</p>
      ) : !today ? (
        <p className="text-xs py-4 text-center flex items-center justify-center gap-2" style={{ color: 'var(--warning)' }}>
          <AlertTriangle className="w-3.5 h-3.5" /> {error ?? 'Posting status unavailable.'}
        </p>
      ) : connected.length === 0 ? (
        <p className="text-xs py-4 text-center" style={{ color: 'var(--text-tertiary)' }}>
          Connect Instagram, Threads or Substack under Platforms and today&apos;s posts will show up here.
        </p>
      ) : (
        <div className="space-y-4">
          <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {POSTING_PLATFORMS.map((id) => {
              const row = today.platforms.find((p) => p.id === id);
              if (!row) return null;
              return <PlatformRow key={id} row={row} required={data!.settings.required.includes(id)} onToggleRequired={() => toggleRequired(id)} />;
            })}
          </ul>

          <History days={data!.history} today={today.date} />

          {error && (
            <p className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--warning)' }}>
              <AlertTriangle className="w-3 h-3" /> {error}
            </p>
          )}
          {data!.warnings.length > 0 && (
            <ul className="space-y-1">
              {data!.warnings.map((w) => (
                <li key={w} className="text-[11px] flex items-start gap-1.5" style={{ color: 'var(--warning)' }}>
                  <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" /> {w}
                </li>
              ))}
            </ul>
          )}

          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
            Days run midnight to midnight ET. Checked nightly at 11 PM ET and whenever this tab opens; last check {relativeTime(today.checkedAt)}.
            The <span style={{ color: 'var(--text-secondary)' }}>Post Content</span> habit on the Dashboard completes once every required platform has a post.
            Threads reposts and posts shared from Instagram are not counted as Threads posts. Substack counts newsletter posts and Notes.
            MJSWrites posts are listed for reference and never required.
          </p>
        </div>
      )}
    </Panel>
  );
}

function PlatformRow({ row, required, onToggleRequired }: { row: PlatformPosting; required: boolean; onToggleRequired: () => void }) {
  const p = PLATFORM_BY_ID[row.id];
  const posted = row.count > 0;
  const StatusIcon = !row.connected ? MinusCircle : posted ? CheckCircle2 : Circle;
  const statusColor = !row.connected ? 'var(--text-disabled)' : posted ? 'var(--positive)' : required && !row.informational ? 'var(--warning)' : 'var(--text-tertiary)';
  return (
    <li className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-3" style={{ opacity: row.connected ? 1 : 0.55 }}>
      <StatusIcon className="w-4.5 h-4.5 mt-0.5 flex-shrink-0" style={{ color: statusColor, width: 18, height: 18 }} />
      <span className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${p.color}22`, color: p.color }}>
        <PlatformIcon id={p.id} className="w-3.5 h-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{p.label}</span>
          <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            {!row.connected ? 'not connected' : posted ? `${row.count} post${row.count === 1 ? '' : 's'}` : 'nothing yet today'}
            {row.excluded > 0 && ` · ${row.excluded} ${row.excluded === 1 ? 'repost or Instagram share' : 'reposts or Instagram shares'} ignored`}
          </span>
        </div>
        {row.posts.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {row.posts.slice(0, 3).map((post) => (
              <li key={post.id} className="text-[11.5px] truncate">
                <a href={post.permalink || undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 max-w-full" style={{ color: 'var(--text-secondary)' }}>
                  <span className="truncate">{post.title}</span>
                  {post.permalink && <ExternalLink className="w-2.5 h-2.5 flex-shrink-0" />}
                </a>
              </li>
            ))}
            {row.posts.length > 3 && (
              <li className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>+{row.posts.length - 3} more</li>
            )}
          </ul>
        )}
      </div>
      {row.informational ? (
        <span className="text-[10.5px] flex-shrink-0 self-center" style={{ color: 'var(--text-tertiary)' }} title="Shown for reference; never counts toward the Post Content habit">
          Not required
        </span>
      ) : (
        <label className="flex items-center gap-1.5 text-[10.5px] cursor-pointer select-none flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} title="Count this platform toward a complete day">
          <input type="checkbox" className="accent-[var(--accent)]" checked={required} onChange={onToggleRequired} disabled={!row.connected} />
          Required
        </label>
      )}
    </li>
  );
}

function History({ days, today }: { days: PostingDay[]; today: string }) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const dates: string[] = [];
  const cursor = new Date(`${today}T00:00:00Z`);
  for (let i = 13; i >= 0; i--) {
    const d = new Date(cursor);
    d.setUTCDate(d.getUTCDate() - i);
    dates.push(d.toISOString().slice(0, 10));
  }
  return (
    <div className="flex items-center gap-2">
      <span className="metric-label">Last 14 days</span>
      <div className="flex items-center gap-1">
        {dates.map((date) => {
          const day = byDate.get(date);
          const isToday = date === today;
          const color = !day ? 'var(--surface-2)' : day.complete ? 'var(--positive)' : day.postedCount > 0 ? 'var(--warning)' : 'var(--negative)';
          const label = !day ? `${date}: not checked` : `${date}: ${day.postedCount}/${day.requiredCount} platforms`;
          return (
            <span
              key={date}
              title={label}
              className="w-3 h-3 rounded-sm"
              style={{ background: color, border: `1px solid ${isToday ? 'var(--accent)' : 'var(--border-default)'}`, opacity: !day ? 0.7 : 1 }}
            />
          );
        })}
      </div>
    </div>
  );
}
