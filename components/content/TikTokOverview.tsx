'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { BarChart3, Eye, Users, ExternalLink, MessageCircle, Share2, Heart, PlaySquare } from 'lucide-react';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { formatCompact, pctChange } from '@/lib/content/instagram-metrics';
import { rankTikTokVideos, tiktokGrowthRows, tiktokTitle } from '@/lib/content/tiktok-metrics';
import type { TikTokVideoRecord } from '@/lib/db/content-tiktok';
import { Panel, PlatformIcon, WireframeBadge } from './wireframe';
import { ChartLegend, DailyAreaChart, LiveTile, type ChartSeries } from './live';
import { relativeTime, shortDate } from './use-instagram';
import type { TikTokMetricsPayload, UseTikTokMetrics } from './use-tiktok';

const TT = PLATFORM_BY_ID.tiktok;

export const TIKTOK_SERIES: ChartSeries[] = [
  { key: 'views', label: 'Views gained', color: TT.color, fill: 0.3 },
  { key: 'interactions', label: 'Interactions gained', color: '#8A8F98', fill: 0.2, strokeWidth: 1.5 },
];

export function tiktokRows(data: TikTokMetricsPayload | null) {
  return tiktokGrowthRows(data?.daily ?? []);
}

export const TIKTOK_EMPTY_NOTE =
  'Connected. TikTok has no insights API for personal accounts, so growth is the difference between daily snapshots: the chart starts after the second day\u2019s sync.';

/** A video's cover, falling back to the platform mark once the 6-hour CDN URL has expired. */
export function VideoCover({ video, size = 'w-10 h-10' }: { video: Pick<TikTokVideoRecord, 'coverImageUrl'>; size?: string }) {
  const [broken, setBroken] = useState(false);
  if (video.coverImageUrl && !broken) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={video.coverImageUrl} alt="" onError={() => setBroken(true)} className={`${size} rounded-md object-cover flex-shrink-0`} />;
  }
  return (
    <div className={`${size} rounded-md flex items-center justify-center flex-shrink-0`} style={{ background: `${TT.color}1f`, color: TT.color }}>
      <PlatformIcon id="tiktok" className="w-4 h-4" />
    </div>
  );
}

/** Overview, scoped to TikTok, on live data. Falls back to the wireframe
 *  until the account is connected and synced. */
export default function TikTokOverview({ metrics, fallback }: { metrics: UseTikTokMetrics; fallback: ReactNode }) {
  const { data, loading } = metrics;
  const rows = useMemo(() => tiktokRows(data), [data]);
  const top = useMemo(() => rankTikTokVideos(data?.videos ?? [], 5), [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-xs" style={{ color: 'var(--text-tertiary)' }}>
        <span className="w-4 h-4 mr-2 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: 'var(--border-strong)', borderTopColor: 'transparent' }} />
        Loading TikTok…
      </div>
    );
  }
  if (!data?.connected || !data.summary) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl p-4 flex flex-wrap items-center gap-3" style={{ background: `${TT.color}10`, border: `1px solid ${TT.color}33` }}>
          <span className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: `${TT.color}22`, color: TT.color }}>
            <PlatformIcon id="tiktok" className="w-4 h-4" />
          </span>
          <p className="text-sm flex-1 min-w-[200px]" style={{ color: 'var(--text-secondary)' }}>
            TikTok isn&apos;t connected yet. Connect it under <span style={{ color: TT.color }}>Platforms</span> and this view fills with your real reach.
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
          TikTok session expired — numbers below are from the last successful sync. Reconnect under Platforms.
        </div>
      )}
      {!data.needsReconnect && (data.lastSyncWarnings?.length ?? 0) > 0 && (
        <div className="rounded-xl p-3 text-sm space-y-1" style={{ background: 'var(--warning-dim)', color: 'var(--warning)' }}>
          {data.lastSyncWarnings!.map((w) => <p key={w}>{w}</p>)}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <LiveTile label="Followers" value={formatCompact(s.followers)} delta={s.followersDelta7d} deltaLabel="7d" absolute />
        <LiveTile label="Total likes" value={formatCompact(s.likesTotal)} delta={s.likesDelta7d} deltaLabel="7d" absolute />
        <LiveTile label="Videos · 30d" value={formatCompact(s.videosPosted30d)} delta={null} deltaLabel={`${formatCompact(s.videoCount)} all time`} />
        <LiveTile label="Views gained · 7d" value={formatCompact(s.views7d)} delta={pctChange(s.views7d ?? 0, s.views7dPrev ?? 0)} deltaLabel={s.views7d === null ? 'after a week of snapshots' : 'vs prior 7d'} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Panel title="TikTok · growth over time" icon={<BarChart3 className="w-4 h-4" />} action={<WireframeBadge>Daily</WireframeBadge>} className="xl:col-span-2">
          <DailyAreaChart rows={rows} series={TIKTOK_SERIES} gradientPrefix="tt" emptyNote={TIKTOK_EMPTY_NOTE} />
          <ChartLegend series={TIKTOK_SERIES} windowFrom={s.window.from} windowTo={s.window.to} />
        </Panel>

        <Panel title="Top videos" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>By views</WireframeBadge>}>
          {top.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--text-tertiary)' }}>No public videos synced yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {top.map((v) => (
                <li key={v.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                  <VideoCover video={v} />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{tiktokTitle(v)}</p>
                    <p className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      {formatCompact(v.viewCount)} views · {formatCompact(v.likeCount)} likes · {formatCompact(v.commentCount)} comments · {shortDate(v.createdAt.slice(0, 10))}
                    </p>
                  </div>
                  <a href={v.shareUrl} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on TikTok">
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="TikTok · last 7 days" icon={<Users className="w-4 h-4" />}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { icon: PlaySquare, label: 'Views on 30d videos', value: s.views30dPosted },
            { icon: Heart, label: 'Likes gained', value: s.likesGained7d },
            { icon: MessageCircle, label: 'Comments gained', value: s.commentsGained7d },
            { icon: Share2, label: 'Shares gained', value: s.sharesGained7d },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <div key={t.label} className="rounded-lg p-3 flex items-center gap-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <span className="w-7 h-7 rounded-md flex items-center justify-center" style={{ background: `${TT.color}1f`, color: TT.color }}>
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
          Synced once a day at 10:20 UTC and on demand · last sync {relativeTime(data.lastSyncAt)}
          {data.account?.username ? ` · @${data.account.username}` : ''} · TikTok reports lifetime totals only, so &ldquo;gained&rdquo; figures compare daily snapshots ({s.snapshots} so far).
        </p>
      </Panel>
    </div>
  );
}
