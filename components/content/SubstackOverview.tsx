'use client';

import { useMemo, type ReactNode } from 'react';
import { BarChart3, Eye, Users, ExternalLink, MessageCircle, Repeat2, Heart, FileText } from 'lucide-react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { formatCompact, pctChange } from '@/lib/content/instagram-metrics';
import { rankSubstackItems, substackActivityRows, substackEngagement, substackItemTitle } from '@/lib/content/substack-metrics';
import { Panel, PlatformIcon, WireframeBadge } from './wireframe';
import { ChartLegend, DailyAreaChart, LiveTile, type ChartSeries } from './live';
import { relativeTime, shortDate } from './use-instagram';
import type { SubstackMetricsPayload, UseSubstackMetrics } from './use-substack';

const SS = PLATFORM_BY_ID.substack;

export const SUBSTACK_SERIES: ChartSeries[] = [
  { key: 'engagement', label: 'Engagement on that day\u2019s items', color: SS.color, fill: 0.3 },
  { key: 'published', label: 'Published', color: '#8A8F98', fill: 0.2, strokeWidth: 1.5 },
];

export function substackRows(data: SubstackMetricsPayload | null) {
  return substackActivityRows(data?.items ?? [], 30);
}

export const SUBSTACK_EMPTY_NOTE = 'Linked. Nothing published in the last 30 days; the chart fills in with your next post or Note.';

/** Overview, scoped to Substack, on live public data. Falls back to the
 *  wireframe until a publication is linked. */
export default function SubstackOverview({ metrics, fallback }: { metrics: UseSubstackMetrics; fallback: ReactNode }) {
  const { data, loading } = metrics;
  const rows = useMemo(() => substackRows(data), [data]);
  const top = useMemo(() => rankSubstackItems(data?.items ?? [], 5), [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-xs" style={{ color: 'var(--text-tertiary)' }}>
        <span className="w-4 h-4 mr-2 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: 'var(--border-strong)', borderTopColor: 'transparent' }} />
        Reading Substack…
      </div>
    );
  }
  if (!data?.connected || !data.summary) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl p-4 flex flex-wrap items-center gap-3" style={{ background: `${SS.color}10`, border: `1px solid ${SS.color}33` }}>
          <span className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: `${SS.color}22`, color: SS.color }}>
            <PlatformIcon id="substack" className="w-4 h-4" />
          </span>
          <p className="text-sm flex-1 min-w-[200px]" style={{ color: 'var(--text-secondary)' }}>
            Substack isn&apos;t linked yet. Link your publication under <span style={{ color: SS.color }}>Platforms</span> and this view fills with your real reach.
          </p>
        </div>
        {fallback}
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="space-y-5 animate-fade-up">
      {data.lastSyncStatus === 'error' && data.lastSyncError && (
        <div className="rounded-xl p-3 text-sm" style={{ background: 'var(--warning-dim)', color: 'var(--warning)' }}>
          The last read failed ({data.lastSyncError}); numbers below are from the last successful read.
        </div>
      )}
      {data.lastSyncStatus === 'ok' && data.lastSyncError && (
        <div className="rounded-xl p-3 text-sm" style={{ background: 'var(--warning-dim)', color: 'var(--warning)' }}>{data.lastSyncError}</div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <LiveTile label="Subscribers" value={formatCompact(s.subscribers)} delta={s.subscribersDelta7d} deltaLabel="7d" absolute />
        <LiveTile label="Followers" value={formatCompact(s.followers)} delta={s.followersDelta7d} deltaLabel="7d" absolute />
        <LiveTile label="Published · 30d" value={formatCompact(s.posts30d + s.notes30d)} delta={null} deltaLabel={`${s.posts30d} post${s.posts30d === 1 ? '' : 's'} · ${s.notes30d} note${s.notes30d === 1 ? '' : 's'}`} />
        <LiveTile label="Engagement · 7d" value={formatCompact(s.engagement7d)} delta={pctChange(s.engagement7d, s.engagement7dPrev)} deltaLabel="on items published, vs prior 7d" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel title="Substack · publishing and engagement" icon={<BarChart3 className="w-4 h-4" />} action={<WireframeBadge>Daily · 30d</WireframeBadge>} className="xl:col-span-2">
          <DailyAreaChart rows={rows} series={SUBSTACK_SERIES} gradientPrefix="ss" emptyNote={SUBSTACK_EMPTY_NOTE} />
          <ChartLegend series={SUBSTACK_SERIES} />
        </Panel>

        <Panel title="Top posts & Notes" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>By engagement</WireframeBadge>}>
          {top.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--text-tertiary)' }}>Nothing read yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {top.map((p) => (
                <li key={p.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  {p.coverImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.coverImage} alt="" className="w-10 h-10 rounded-md object-cover flex-shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${SS.color}1f`, color: SS.color }}>
                      {p.kind === 'note' ? <MessageCircle className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{substackItemTitle(p)}</p>
                    <p className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      {formatCompact(p.reactions ?? 0)} likes · {formatCompact(p.comments ?? 0)} comments · {formatCompact(p.restacks ?? 0)} restacks · {shortDate(p.publishedAt.slice(0, 10))}
                    </p>
                  </div>
                  <a href={p.link} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on Substack">
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Substack · last 30 days" icon={<Users className="w-4 h-4" />}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { icon: Heart, label: 'Likes', value: s.reactions30d, gained: s.reactionsGained7d },
            { icon: MessageCircle, label: 'Comments', value: s.comments30d, gained: s.commentsGained7d },
            { icon: Repeat2, label: 'Restacks', value: s.restacks30d, gained: s.restacksGained7d },
            { icon: FileText, label: 'Engagement', value: s.engagement30d, gained: null },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <div key={t.label} className="rounded-lg p-3 flex items-center gap-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <span className="w-7 h-7 rounded-md flex items-center justify-center" style={{ background: `${SS.color}1f`, color: SS.color }}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <span className="metric-label">{t.label}</span>
                  <p className="text-sm font-mono" style={{ color: 'var(--text-primary)' }}>
                    {formatCompact(t.value)}
                    {t.gained !== null && <span className="ml-1.5 text-[10.5px] font-sans" style={{ color: 'var(--text-tertiary)' }}>{t.gained >= 0 ? '+' : ''}{formatCompact(t.gained)} this week</span>}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
          Live from Substack&apos;s public endpoints (publication archive, Notes feed, profile), re-read whenever this view opens with data older than ten minutes · last read {relativeTime(data.lastSyncAt)}
          {data.handle ? ` · @${data.handle}` : ''}. Open rates and views are not public. {top.length > 0 && `Most engaged: ${formatCompact(substackEngagement(top[0]))} on \u201c${substackItemTitle(top[0])}\u201d.`}
        </p>
      </Panel>
    </div>
  );
}
