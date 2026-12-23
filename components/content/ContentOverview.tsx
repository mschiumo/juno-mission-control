'use client';

import { BarChart3, MousePointerClick, Eye, Users, ArrowUpRight, ExternalLink, Feather } from 'lucide-react';
import { CONTENT_PLATFORMS, PLATFORM_BY_ID, type ContentPlatform, type ContentPlatformId } from '@/lib/content/platforms';
import { MetricTile, Panel, Placeholder, PlatformIcon, StatusPill, WireframeBadge } from './wireframe';
import { formatCompact, pctChange, rankInstagramMedia } from '@/lib/content/instagram-metrics';
import { pageTitle, rankMjswritesPages } from '@/lib/content/mjswrites-metrics';
import { rankThreadsMedia, threadTitle } from '@/lib/content/threads-metrics';
import type { InstagramMetricsPayload } from './use-instagram';
import type { MjswritesMetricsPayload } from './use-mjswrites';
import type { ThreadsMetricsPayload } from './use-threads';
import InstagramReachChart, { InstagramChartLegend } from './InstagramReachChart';
import { ChartLegend, DailyAreaChart, LiveTile, PlatformStripHeader } from './live';
import { ANALYTICS_MJSWRITES_HREF, MJSWRITES_SERIES, mjswritesRows } from './MjswritesOverview';
import { THREADS_EMPTY_NOTE, THREADS_SERIES, threadsRows } from './ThreadsOverview';

/**
 * Overview — reach at a glance, scoped to one platform or all of them.
 * Every platform keeps its own numbers; "All" only stacks them side by side,
 * it never sums followers from different networks into one figure. Platforms
 * with live data (Instagram once connected, MJSWrites via the Analytics
 * pipeline) render real tiles, charts and top content; the rest stay
 * wireframe until their integration lands.
 */
export default function ContentOverview({
  scope,
  instagram,
  mjswrites,
  threads,
}: {
  scope: ContentPlatformId | 'all';
  instagram?: InstagramMetricsPayload | null;
  mjswrites?: MjswritesMetricsPayload | null;
  threads?: ThreadsMetricsPayload | null;
}) {
  const ig = instagram?.connected && instagram.summary ? instagram.summary : null;
  const th = threads?.connected && threads.summary ? threads.summary : null;
  const mw = mjswrites?.tracked ? mjswrites.summary : null;
  const platforms: ContentPlatform[] =
    scope === 'all' ? CONTENT_PLATFORMS.filter((p) => p.status !== 'deferred') : CONTENT_PLATFORMS.filter((p) => p.id === scope);
  const single = platforms.length === 1 ? platforms[0] : null;
  const liveCount = (ig ? 1 : 0) + (th ? 1 : 0) + (mw ? 1 : 0);
  const showLive = !single && liveCount > 0;

  const igDelta = ig ? pctChange(ig.views7d, ig.views7dPrev) : null;
  const thDelta = th ? pctChange(th.views7d, th.views7dPrev) : null;
  const mwDelta = mw ? pctChange(mw.views7d, mw.views7dPrev) : null;

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Headline tiles: one strip per live platform, each tile carrying its
          platform's mark. Still one context per platform, nothing summed. */}
      {showLive ? (
        <div className="space-y-4">
          {ig && (
            <div>
              <PlatformStripHeader id="instagram" note={`@${instagram?.account?.username ?? ''}`} />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
                <LiveTile platform="instagram" label="Followers" value={formatCompact(ig.followers)} delta={ig.followersDelta7d} deltaLabel="7d" absolute />
                <LiveTile platform="instagram" label="Views · 7d" value={formatCompact(ig.views7d)} delta={igDelta} deltaLabel="vs prior 7d" />
                <LiveTile platform="instagram" label="Reach · 7d" value={formatCompact(ig.reach7d)} delta={pctChange(ig.reach7d, ig.reach7dPrev)} deltaLabel="vs prior 7d" />
                <LiveTile platform="instagram" label="Clicks · 7d" value={formatCompact(ig.clicks7d)} delta={pctChange(ig.clicks7d, ig.clicks7dPrev)} deltaLabel="vs prior 7d" />
              </div>
            </div>
          )}
          {th && (
            <div>
              <PlatformStripHeader id="threads" note={`@${threads?.account?.username ?? ''}`} />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
                <LiveTile platform="threads" label="Followers" value={formatCompact(th.followers)} delta={th.followersDelta7d} deltaLabel="7d" absolute />
                <LiveTile platform="threads" label="Profile views · 7d" value={formatCompact(th.views7d)} delta={thDelta} deltaLabel="vs prior 7d" />
                <LiveTile platform="threads" label="Interactions · 7d" value={formatCompact(th.interactions7d)} delta={pctChange(th.interactions7d, th.interactions7dPrev)} deltaLabel="likes + replies + reposts" />
                <LiveTile platform="threads" label="Link clicks · 7d" value={formatCompact(th.clicks7d)} delta={pctChange(th.clicks7d, th.clicks7dPrev)} deltaLabel="vs prior 7d" />
              </div>
            </div>
          )}
          {mw && (
            <div>
              <PlatformStripHeader id="mjswrites" note="mjswrites.com · via Analytics" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
                <LiveTile platform="mjswrites" label="Visitors · 7d" value={formatCompact(mw.visitors7d)} delta={pctChange(mw.visitors7d, mw.visitors7dPrev)} deltaLabel="vs prior 7d" />
                <LiveTile platform="mjswrites" label="Page views · 7d" value={formatCompact(mw.views7d)} delta={mwDelta} deltaLabel="vs prior 7d" />
                <LiveTile platform="mjswrites" label="Clicks · 7d" value={formatCompact(mw.clicks7d)} delta={pctChange(mw.clicks7d, mw.clicks7dPrev)} deltaLabel="tracked links" />
                <LiveTile platform="mjswrites" label="Unique visitors · 30d" value={formatCompact(mw.rangeVisitors)} delta={null} deltaLabel={`${formatCompact(mw.rangeViews)} views`} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          <MetricTile label={single ? single.metrics[0] : 'Audience'} hint={single ? `${single.label} total` : 'Per platform, never summed'} />
          <MetricTile label="Views · 7d" hint="Rolling week, platform-local" />
          <MetricTile label="Clicks · 7d" hint="Link + profile clicks" />
          <MetricTile label="Traffic to site" hint="Referrals into mjswrites.com" />
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Trend chart(s): one chart per live platform, each on its own axis. */}
        <Panel
          title={single ? `${single.label} · reach over time` : 'Reach over time'}
          icon={<BarChart3 className="w-4 h-4" />}
          action={<WireframeBadge>{showLive ? `${liveCount} live` : 'Chart'}</WireframeBadge>}
          className="xl:col-span-2"
        >
          {showLive ? (
            <div className="space-y-5">
              {ig && (
                <div>
                  <PlatformStripHeader id="instagram" note="views · reach" />
                  <InstagramReachChart daily={instagram?.daily ?? []} height={liveCount > 1 ? 170 : 240} />
                  <InstagramChartLegend windowFrom={ig.window.from} windowTo={ig.window.to} />
                </div>
              )}
              {th && (
                <div>
                  <PlatformStripHeader id="threads" note="profile views · interactions" />
                  <DailyAreaChart rows={threadsRows(threads ?? null)} series={THREADS_SERIES} gradientPrefix="th-all" height={liveCount > 1 ? 170 : 240} emptyNote={THREADS_EMPTY_NOTE} />
                  <ChartLegend series={THREADS_SERIES} windowFrom={th.window.from} windowTo={th.window.to} />
                </div>
              )}
              {mw && (
                <div>
                  <PlatformStripHeader id="mjswrites" note="page views · visitors" />
                  <DailyAreaChart rows={mjswritesRows(mjswrites ?? null)} series={MJSWRITES_SERIES} gradientPrefix="mw-all" height={liveCount > 1 ? 170 : 240} emptyNote="No blog traffic recorded in this window yet." />
                  <ChartLegend series={MJSWRITES_SERIES} windowFrom={mw.window.from} windowTo={mw.window.to} />
                </div>
              )}
            </div>
          ) : (
            <Placeholder
              label={single ? `Daily ${single.metrics[1]?.toLowerCase() ?? 'views'} for ${single.label} — one line per metric` : 'One line per platform, each on its own axis scale'}
              height={240}
            />
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {platforms.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px]"
                style={{ color: 'var(--text-secondary)', background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}
              >
                <span className="w-2 h-2 rounded-sm" style={{ background: p.color, opacity: 0.8 }} />
                {p.label}
              </span>
            ))}
          </div>
        </Panel>

        {/* Top content: a group per live platform. */}
        <Panel title="Top content · 30d" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>{showLive ? 'By views' : 'List'}</WireframeBadge>}>
          {showLive ? (
            <div className="space-y-4">
              {ig && (
                <div>
                  <PlatformStripHeader id="instagram" />
                  <ul className="space-y-2">
                    {rankInstagramMedia(instagram?.media ?? [], liveCount > 1 ? 3 : 5).map((m) => (
                      <li key={m.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                        {m.thumbnailUrl ?? (m.mediaType === 'VIDEO' ? null : m.mediaUrl) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={(m.thumbnailUrl ?? m.mediaUrl)!} alt="" className="w-10 h-10 rounded-md object-cover flex-shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${PLATFORM_BY_ID.instagram.color}1f`, color: PLATFORM_BY_ID.instagram.color }}>
                            <PlatformIcon id="instagram" className="w-4 h-4" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{m.caption?.split('\n')[0] || `${m.mediaType === 'VIDEO' ? 'Reel' : m.mediaType === 'CAROUSEL_ALBUM' ? 'Carousel' : 'Post'}`}</p>
                          <p className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
                            {formatCompact(m.insights?.views ?? m.insights?.reach)} {m.insights?.views !== undefined ? 'views' : 'reach'} · {formatCompact(m.likeCount)} likes
                          </p>
                        </div>
                        <a href={m.permalink} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on Instagram">
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {th && (
                <div>
                  <PlatformStripHeader id="threads" />
                  {(threads?.media.length ?? 0) === 0 ? (
                    <p className="text-[11px] py-3 text-center" style={{ color: 'var(--text-tertiary)' }}>No posts synced yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {rankThreadsMedia(threads?.media ?? [], liveCount > 1 ? 3 : 5).map((m) => (
                        <li key={m.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                          <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${PLATFORM_BY_ID.threads.color}1f`, color: PLATFORM_BY_ID.threads.color }}>
                            <PlatformIcon id="threads" className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{threadTitle(m)}</p>
                            <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                              {m.insights?.views !== undefined ? `${formatCompact(m.insights.views)} views · ` : ''}{formatCompact(m.insights?.likes)} likes · {formatCompact(m.insights?.replies)} replies
                            </p>
                          </div>
                          <a href={m.permalink} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on Threads">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {mw && (
                <div>
                  <PlatformStripHeader id="mjswrites" />
                  {(mjswrites?.topPages.length ?? 0) === 0 ? (
                    <p className="text-[11px] py-3 text-center" style={{ color: 'var(--text-tertiary)' }}>No page views in this window.</p>
                  ) : (
                    <ul className="space-y-2">
                      {rankMjswritesPages(mjswrites?.topPages ?? [], liveCount > 1 ? 3 : 5).map((p) => (
                        <li key={p.page} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                          <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${PLATFORM_BY_ID.mjswrites.color}1f`, color: PLATFORM_BY_ID.mjswrites.color }}>
                            <Feather className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{pageTitle(p.page)}</p>
                            <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>{formatCompact(p.views)} views</p>
                          </div>
                          <a href={p.url} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on mjswrites.com">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : (
            <ul className="space-y-2.5">
              {[0, 1, 2, 3, 4].map((i) => (
                <li
                  key={i}
                  className="flex items-center gap-3 p-2.5 rounded-lg"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}
                >
                  <div className="w-10 h-10 rounded-md flex-shrink-0" style={{ background: 'rgba(255,255,255,0.05)', border: '1px dashed var(--border-strong)' }} />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="h-2.5 rounded-full" style={{ width: `${80 - i * 9}%`, background: 'rgba(255,255,255,0.07)' }} />
                    <div className="h-2 rounded-full" style={{ width: '40%', background: 'rgba(255,255,255,0.04)' }} />
                  </div>
                  <span className="text-xs font-mono" style={{ color: 'var(--text-disabled)' }}>—</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Per-platform breakdown */}
      <Panel title="By platform" icon={<Users className="w-4 h-4" />} action={<WireframeBadge>Table</WireframeBadge>}>
        <div className="overflow-x-auto -mx-4 md:-mx-5 px-4 md:px-5">
          <table className="w-full text-sm" style={{ minWidth: 640 }}>
            <thead>
              <tr className="text-left" style={{ color: 'var(--text-tertiary)' }}>
                <th className="metric-label font-semibold pb-2 pr-4">Platform</th>
                <th className="metric-label font-semibold pb-2 pr-4">Status</th>
                <th className="metric-label font-semibold pb-2 pr-4 text-right">Audience</th>
                <th className="metric-label font-semibold pb-2 pr-4 text-right">Views 7d</th>
                <th className="metric-label font-semibold pb-2 pr-4 text-right">Clicks 7d</th>
                <th className="metric-label font-semibold pb-2 text-right">Δ vs prior</th>
              </tr>
            </thead>
            <tbody>
              {platforms.map((p) => {
                const row =
                  p.id === 'instagram' && ig
                    ? { status: 'Connected', audience: ig.followers, views: ig.views7d, clicks: ig.clicks7d, delta: igDelta, audienceHint: 'followers' }
                    : p.id === 'threads' && th
                      ? { status: 'Connected', audience: th.followers, views: th.views7d, clicks: th.clicks7d, delta: thDelta, audienceHint: 'followers' }
                      : p.id === 'mjswrites' && mw
                        ? { status: 'Tracked · live', audience: mw.visitors7d, views: mw.views7d, clicks: mw.clicks7d, delta: mwDelta, audienceHint: 'visitors 7d' }
                        : null;
                return (
                  <tr key={p.id} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                    <td className="py-2.5 pr-4">
                      <span className="inline-flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                        <span className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: `${p.color}1f`, color: p.color }}>
                          <PlatformIcon id={p.id} className="w-3.5 h-3.5" />
                        </span>
                        {p.label}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">
                      {row ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium" style={{ color: 'var(--positive)', background: 'var(--positive-dim)' }}>
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
                          {row.status}
                        </span>
                      ) : (
                        <StatusPill platform={p} />
                      )}
                    </td>
                    {row ? (
                      <>
                        <td className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-primary)' }}>
                          {formatCompact(row.audience)}
                          <span className="ml-1 text-[10px] font-sans" style={{ color: 'var(--text-tertiary)' }}>{row.audienceHint}</span>
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-primary)' }}>{formatCompact(row.views)}</td>
                        <td className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-primary)' }}>{formatCompact(row.clicks)}</td>
                        <td className="py-2.5 text-right">
                          <span
                            className="inline-flex items-center gap-0.5 text-xs font-mono"
                            style={{ color: row.delta === null ? 'var(--text-disabled)' : row.delta >= 0 ? 'var(--positive)' : 'var(--negative)' }}
                          >
                            <ArrowUpRight className="w-3 h-3" />{row.delta === null ? '—' : `${row.delta > 0 ? '+' : ''}${row.delta.toFixed(0)}%`}
                          </span>
                        </td>
                      </>
                    ) : (
                      <>
                        {[0, 1, 2].map((i) => (
                          <td key={i} className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-disabled)' }}>—</td>
                        ))}
                        <td className="py-2.5 text-right">
                          <span className="inline-flex items-center gap-0.5 text-xs font-mono" style={{ color: 'var(--text-disabled)' }}>
                            <ArrowUpRight className="w-3 h-3" />—
                          </span>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-tertiary)' }}>
          <MousePointerClick className="w-3 h-3" />
          Each row is its own context: numbers are never merged across platforms.
          {mw && (
            <a href={ANALYTICS_MJSWRITES_HREF} className="ml-auto inline-flex items-center gap-1" style={{ color: 'var(--accent)' }}>
              MJSWrites in Analytics <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </p>
      </Panel>
    </div>
  );
}
