'use client';

import { useMemo, type ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Eye, Users, ArrowUpRight, ArrowDownRight, Minus, ExternalLink, Image as ImageIcon, Film, Layers, Plug } from 'lucide-react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { formatCompact, pctChange, rankInstagramMedia } from '@/lib/content/instagram-metrics';
import { Panel, WireframeBadge } from './wireframe';
import { shortDate, relativeTime, type UseInstagramMetrics } from './use-instagram';

const IG = PLATFORM_BY_ID.instagram;

/**
 * Overview, scoped to Instagram, on live data. Falls back to the wireframe
 * (passed in by ContentView) until the account is connected and synced.
 */
export default function InstagramOverview({ metrics, fallback }: { metrics: UseInstagramMetrics; fallback: ReactNode }) {
  const { data, loading } = metrics;

  const chart = useMemo(
    () =>
      (data?.daily ?? [])
        .filter((r) => typeof r.views === 'number' || typeof r.reach === 'number')
        .map((r) => ({ date: r.date, label: shortDate(r.date), views: r.views ?? 0, reach: r.reach ?? 0 })),
    [data],
  );
  const top = useMemo(() => rankInstagramMedia(data?.media ?? [], 5), [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: 'var(--border-default)', borderTopColor: IG.color }} aria-label="Loading Instagram metrics" />
      </div>
    );
  }

  if (!data?.connected || !data.summary) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl p-4 flex flex-wrap items-center gap-3" style={{ background: `${IG.color}12`, border: `1px solid ${IG.color}40` }}>
          <Plug className="w-4 h-4" style={{ color: IG.color }} />
          <p className="text-sm flex-1 min-w-[200px]" style={{ color: 'var(--text-primary)' }}>
            Instagram isn&apos;t connected yet. Connect it under <span style={{ color: IG.color }}>Platforms</span> and this view fills with your real reach.
          </p>
        </div>
        {fallback}
      </div>
    );
  }

  const s = data.summary;
  const hasInsights = chart.length > 0;

  return (
    <div className="space-y-5 animate-fade-up">
      {data.needsReconnect && (
        <div className="rounded-xl p-3 text-sm" style={{ background: 'var(--warning-dim)', color: 'var(--warning)' }}>
          Instagram session expired — numbers below are from the last successful sync. Reconnect under Platforms.
        </div>
      )}

      {/* Headline tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <LiveTile label="Followers" value={formatCompact(s.followers)} delta={s.followersDelta7d} deltaLabel="7d" absolute />
        <LiveTile label="Views · 7d" value={formatCompact(s.views7d)} delta={pctChange(s.views7d, s.views7dPrev)} deltaLabel="vs prior 7d" />
        <LiveTile label="Reach · 7d" value={formatCompact(s.reach7d)} delta={pctChange(s.reach7d, s.reach7dPrev)} deltaLabel="vs prior 7d" />
        <LiveTile label="Clicks · 7d" value={formatCompact(s.clicks7d)} delta={pctChange(s.clicks7d, s.clicks7dPrev)} deltaLabel="site + profile links" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel
          title="Instagram · views and reach"
          icon={<BarChart3 className="w-4 h-4" />}
          className="xl:col-span-2"
          action={<span className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>Synced {relativeTime(data.lastSyncAt)}</span>}
        >
          {hasInsights ? (
            <div style={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chart} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="igViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={IG.color} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={IG.color} stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="igReach" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FF8C38" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="#FF8C38" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#4A5568', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
                  <YAxis tick={{ fill: '#4A5568', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => formatCompact(Number(v))} />
                  <Tooltip
                    contentStyle={{ background: '#0f1520', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10, fontSize: 12 }}
                    labelStyle={{ color: '#7E8CA0' }}
                    formatter={(value, name) => [formatCompact(Number(value)), name === 'views' ? 'Views' : 'Reach']}
                  />
                  <Area type="monotone" dataKey="views" stroke={IG.color} strokeWidth={2} fill="url(#igViews)" />
                  <Area type="monotone" dataKey="reach" stroke="#FF8C38" strokeWidth={1.5} fill="url(#igReach)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex items-center justify-center rounded-xl text-[11px] text-center px-4" style={{ height: 260, color: 'var(--text-tertiary)', border: '1px dashed var(--border-strong)' }}>
              Connected. Daily insights appear after the first full day of data (Meta reports a day up to 48h late).
            </div>
          )}
          <div className="mt-3 flex items-center gap-4 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: IG.color }} /> Views</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: '#FF8C38' }} /> Reach</span>
            {s.window.from && s.window.to && <span className="ml-auto" style={{ color: 'var(--text-tertiary)' }}>7d window {shortDate(s.window.from)} – {shortDate(s.window.to)}</span>}
          </div>
        </Panel>

        <Panel title="Top content" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>By views</WireframeBadge>}>
          {top.length === 0 ? (
            <p className="text-sm text-center py-8" style={{ color: 'var(--text-tertiary)' }}>No posts synced yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {top.map((m) => {
                const thumb = m.thumbnailUrl ?? (m.mediaType === 'VIDEO' ? null : m.mediaUrl);
                const Kind = m.mediaType === 'VIDEO' ? Film : m.mediaType === 'CAROUSEL_ALBUM' ? Layers : ImageIcon;
                return (
                  <li key={m.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumb} alt="" className="w-10 h-10 rounded-md object-cover flex-shrink-0" />
                    ) : (
                      <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${IG.color}1f`, color: IG.color }}>
                        <Kind className="w-4 h-4" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{m.caption?.split('\n')[0] || `${m.mediaType === 'VIDEO' ? 'Reel' : m.mediaType === 'CAROUSEL_ALBUM' ? 'Carousel' : 'Post'} · ${shortDate(m.timestamp.slice(0, 10))}`}</p>
                      <p className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                        {formatCompact(m.insights?.views ?? m.insights?.reach)} {m.insights?.views !== undefined ? 'views' : 'reach'} · {formatCompact(m.likeCount)} likes · {formatCompact(m.commentsCount)} comments
                      </p>
                    </div>
                    <a href={m.permalink} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on Instagram">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Instagram · last 7 days" icon={<Users className="w-4 h-4" />}>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {[
            ['Profile views', s.profileViews7d],
            ['Interactions', s.interactions7d],
            ['Reach', s.reach7d],
            ['Views', s.views7d],
            ['Link clicks', s.clicks7d],
            ['Posts cached', data.media.length],
          ].map(([label, v]) => (
            <div key={String(label)} className="rounded-lg p-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
              <span className="metric-label">{label}</span>
              <p className="metric-value-sm mt-1">{formatCompact(Number(v))}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
          Instagram numbers stay in their own context; nothing here is combined with other platforms.
        </p>
      </Panel>
    </div>
  );
}

function LiveTile({ label, value, delta, deltaLabel, absolute = false }: { label: string; value: string; delta: number | null; deltaLabel: string; absolute?: boolean }) {
  const up = delta !== null && delta > 0;
  const down = delta !== null && delta < 0;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  const color = up ? 'var(--positive)' : down ? 'var(--negative)' : 'var(--text-tertiary)';
  return (
    <div className="rounded-xl p-4 flex flex-col gap-1.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}>
      <span className="metric-label">{label}</span>
      <span className="metric-value">{value}</span>
      <span className="text-[11px] inline-flex items-center gap-1" style={{ color }}>
        <Icon className="w-3 h-3" />
        {delta === null ? '—' : absolute ? `${delta > 0 ? '+' : ''}${formatCompact(delta)}` : `${delta > 0 ? '+' : ''}${delta.toFixed(0)}%`}
        <span style={{ color: 'var(--text-tertiary)' }}>· {deltaLabel}</span>
      </span>
    </div>
  );
}
