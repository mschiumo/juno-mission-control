'use client';

import { useMemo, type ReactNode } from 'react';
import { BarChart3, Eye, Users, ExternalLink, MessageCircle, Repeat2, Heart, Quote } from 'lucide-react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { formatCompact, pctChange } from '@/lib/content/instagram-metrics';
import { rankThreadsMedia, threadTitle } from '@/lib/content/threads-metrics';
import { Panel, PlatformIcon, WireframeBadge } from './wireframe';
import { ChartLegend, DailyAreaChart, LiveTile, type ChartSeries } from './live';
import { relativeTime, shortDate } from './use-instagram';
import type { ThreadsMetricsPayload, UseThreadsMetrics } from './use-threads';

const TH = PLATFORM_BY_ID.threads;

export const THREADS_SERIES: ChartSeries[] = [
  { key: 'views', label: 'Profile views', color: TH.color, fill: 0.3 },
  { key: 'interactions', label: 'Interactions', color: '#8A8F98', fill: 0.2, strokeWidth: 1.5 },
];

export function threadsRows(data: ThreadsMetricsPayload | null) {
  return (data?.daily ?? [])
    .filter((r) => typeof r.views === 'number' || typeof r.likes === 'number')
    .map((r) => ({ date: r.date, views: r.views ?? 0, interactions: (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0) + (r.quotes ?? 0) }));
}

export const THREADS_EMPTY_NOTE = 'Connected. Daily insights appear after the first full day of data (Threads reports a day with a short lag).';

/** Overview, scoped to Threads, on live data. Falls back to the wireframe
 *  until the profile is connected and synced. */
export default function ThreadsOverview({ metrics, fallback }: { metrics: UseThreadsMetrics; fallback: ReactNode }) {
  const { data, loading } = metrics;
  const rows = useMemo(() => threadsRows(data), [data]);
  const top = useMemo(() => rankThreadsMedia(data?.media ?? [], 5), [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-xs" style={{ color: 'var(--text-tertiary)' }}>
        <span className="w-4 h-4 mr-2 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: 'var(--border-strong)', borderTopColor: 'transparent' }} />
        Loading Threads…
      </div>
    );
  }
  if (!data?.connected || !data.summary) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl p-4 flex flex-wrap items-center gap-3" style={{ background: `${TH.color}10`, border: `1px solid ${TH.color}33` }}>
          <span className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: `${TH.color}22`, color: TH.color }}>
            <PlatformIcon id="threads" className="w-4 h-4" />
          </span>
          <p className="text-sm flex-1 min-w-[200px]" style={{ color: 'var(--text-secondary)' }}>
            Threads isn&apos;t connected yet. Connect it under <span style={{ color: TH.color }}>Platforms</span> and this view fills with your real reach.
          </p>

        </div>
        {fallback}
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="space-y-5 animate-fade-up">
      {data.needsReconnect && (
        <div className="rounded-xl p-3 text-sm" style={{ background: 'var(--warning-dim)', color: 'var(--warning)' }}>
          Threads session expired — numbers below are from the last successful sync. Reconnect under Platforms.
        </div>
      )}
      {!data.needsReconnect && (data.lastSyncWarnings?.length ?? 0) > 0 && (
        <div className="rounded-xl p-3 text-sm space-y-1" style={{ background: 'var(--warning-dim)', color: 'var(--warning)' }}>
          {data.lastSyncWarnings!.map((w) => <p key={w}>{w}</p>)}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <LiveTile label="Followers" value={formatCompact(s.followers)} delta={s.followersDelta7d} deltaLabel="7d" absolute />
        <LiveTile label="Profile views · 7d" value={formatCompact(s.views7d)} delta={pctChange(s.views7d, s.views7dPrev)} deltaLabel="vs prior 7d" />
        <LiveTile label="Interactions · 7d" value={formatCompact(s.interactions7d)} delta={pctChange(s.interactions7d, s.interactions7dPrev)} deltaLabel="likes + replies + reposts + quotes" />
        <LiveTile label="Link clicks · 7d" value={formatCompact(s.clicks7d)} delta={pctChange(s.clicks7d, s.clicks7dPrev)} deltaLabel="vs prior 7d" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel title="Threads · views over time" icon={<BarChart3 className="w-4 h-4" />} action={<WireframeBadge>Daily</WireframeBadge>} className="xl:col-span-2">
          <DailyAreaChart rows={rows} series={THREADS_SERIES} gradientPrefix="th" emptyNote={THREADS_EMPTY_NOTE} />
          <ChartLegend series={THREADS_SERIES} windowFrom={s.window.from} windowTo={s.window.to} />
        </Panel>

        <Panel title="Top posts" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>By views</WireframeBadge>}>
          {top.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--text-tertiary)' }}>No posts synced yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {top.map((m) => (
                <li key={m.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  {m.thumbnailUrl ?? (m.mediaType === 'IMAGE' ? m.mediaUrl : null) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={(m.thumbnailUrl ?? m.mediaUrl)!} alt="" className="w-10 h-10 rounded-md object-cover flex-shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${TH.color}1f`, color: TH.color }}>
                      <PlatformIcon id="threads" className="w-4 h-4" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{threadTitle(m)}</p>
                    <p className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      {m.insights?.views !== undefined ? `${formatCompact(m.insights.views)} views · ` : ''}
                      {formatCompact(m.insights?.likes)} likes · {formatCompact(m.insights?.replies)} replies · {shortDate(m.timestamp.slice(0, 10))}
                    </p>
                  </div>
                  <a href={m.permalink} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on Threads">
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Threads · last 7 days" icon={<Users className="w-4 h-4" />}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { icon: Heart, label: 'Likes', value: s.likes7d },
            { icon: MessageCircle, label: 'Replies', value: s.replies7d },
            { icon: Repeat2, label: 'Reposts', value: s.reposts7d },
            { icon: Quote, label: 'Quotes', value: s.quotes7d },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <div key={t.label} className="rounded-lg p-3 flex items-center gap-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <span className="w-7 h-7 rounded-md flex items-center justify-center" style={{ background: `${TH.color}1f`, color: TH.color }}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <div>
                  <span className="metric-label">{t.label}</span>
                  <p className="text-sm font-mono" style={{ color: 'var(--text-primary)' }}>{formatCompact(t.value)}</p>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
          Synced once a day at 10:10 UTC and on demand · last sync {relativeTime(data.lastSyncAt)} · @{data.account?.username}
        </p>
      </Panel>
    </div>
  );
}
