'use client';

import { useMemo, type ReactNode } from 'react';
import { BarChart3, Eye, Globe, ExternalLink, Feather } from 'lucide-react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { formatCompact, pctChange } from '@/lib/content/instagram-metrics';
import { pageTitle, rankMjswritesPages } from '@/lib/content/mjswrites-metrics';
import { Panel, WireframeBadge } from './wireframe';
import { ChartLegend, DailyAreaChart, LiveTile, type ChartSeries } from './live';
import { relativeTime } from './use-instagram';
import type { MjswritesMetricsPayload, UseMjswritesMetrics } from './use-mjswrites';

const MW = PLATFORM_BY_ID.mjswrites;

export const MJSWRITES_SERIES: ChartSeries[] = [
  { key: 'views', label: 'Page views', color: MW.color, fill: 0.35 },
  { key: 'visitors', label: 'Visitors', color: '#FFC073', fill: 0.2, strokeWidth: 1.5 },
];

export function mjswritesRows(data: MjswritesMetricsPayload | null) {
  return (data?.days ?? []).map((d) => ({ date: d.date, views: d.views, visitors: d.visitors }));
}

/** The blog itself — the Content tab is the only place its numbers are shown. */
export const MJSWRITES_SITE_HREF = 'https://mjswrites.com';

/**
 * Overview, scoped to MJSWrites, on the Analytics tab's data. The blog has
 * no accounts or followers: its audience is unique visitors, and "top
 * content" is the most-viewed pages.
 */
export default function MjswritesOverview({ metrics, fallback }: { metrics: UseMjswritesMetrics; fallback: ReactNode }) {
  const { data, loading } = metrics;
  const rows = useMemo(() => mjswritesRows(data), [data]);
  const top = useMemo(() => rankMjswritesPages(data?.topPages ?? [], 5), [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-xs" style={{ color: 'var(--text-tertiary)' }}>
        <span className="w-4 h-4 mr-2 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: 'var(--border-strong)', borderTopColor: 'transparent' }} />
        Loading MJSWrites…
      </div>
    );
  }
  if (!data?.tracked) return <>{fallback}</>;

  const s = data.summary;

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <LiveTile label="Page views · 7d" value={formatCompact(s.views7d)} delta={pctChange(s.views7d, s.views7dPrev)} deltaLabel="vs prior 7d" />
        <LiveTile label="Visitors · 7d" value={formatCompact(s.visitors7d)} delta={pctChange(s.visitors7d, s.visitors7dPrev)} deltaLabel="vs prior 7d" />
        <LiveTile label="Clicks · 7d" value={formatCompact(s.clicks7d)} delta={pctChange(s.clicks7d, s.clicks7dPrev)} deltaLabel="tracked links" />
        <LiveTile label="Unique visitors · 30d" value={formatCompact(s.rangeVisitors)} delta={null} deltaLabel={`${formatCompact(s.rangeViews)} views`} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel
          title="MJSWrites · traffic over time"
          icon={<BarChart3 className="w-4 h-4" />}
          action={<WireframeBadge>Daily · 30d</WireframeBadge>}
          className="xl:col-span-2"
        >
          <DailyAreaChart rows={rows} series={MJSWRITES_SERIES} gradientPrefix="mw" emptyNote="No blog traffic recorded in this window yet." />
          <ChartLegend series={MJSWRITES_SERIES} windowFrom={s.window.from} windowTo={s.window.to} />
        </Panel>

        <Panel title="Top pages · 30d" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>By views</WireframeBadge>}>
          {top.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--text-tertiary)' }}>No page views in this window.</p>
          ) : (
            <ul className="space-y-2.5">
              {top.map((p) => (
                <li key={p.page} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${MW.color}1f`, color: MW.color }}>
                    <Feather className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{pageTitle(p.page)}</p>
                    <p className="text-[10.5px] truncate font-mono" style={{ color: 'var(--text-tertiary)' }}>{p.page}</p>
                  </div>
                  <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>{formatCompact(p.views)}</span>
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on mjswrites.com">
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="Where readers come from · 30d"
        icon={<Globe className="w-4 h-4" />}
        action={
          <a href={MJSWRITES_SITE_HREF} target="_blank" rel="noreferrer" className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--accent)' }}>
            Open site <ExternalLink className="w-3 h-3" />
          </a>
        }
      >
        {(data.topReferrers?.length ?? 0) === 0 ? (
          <p className="text-xs py-4 text-center" style={{ color: 'var(--text-tertiary)' }}>No referrer data yet.</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            {data.topReferrers.slice(0, 6).map((r) => (
              <div key={r.referrer} className="rounded-lg p-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>{r.referrer}</p>
                <p className="text-sm font-mono mt-1" style={{ color: 'var(--text-primary)' }}>{formatCompact(r.views)}</p>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
          Same pipeline as the Analytics tab, your own visits excluded · last event {relativeTime(data.lastEventAt)}.
        </p>
      </Panel>
    </div>
  );
}
