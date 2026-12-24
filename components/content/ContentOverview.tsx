'use client';

import { BarChart3, MousePointerClick, Eye, Users, ArrowUpRight, ExternalLink, Feather } from 'lucide-react';
import { CONTENT_PLATFORMS, PLATFORM_BY_ID, type ContentPlatform, type ContentPlatformId } from '@/lib/content/platforms';
import { MetricTile, Panel, Placeholder, PlatformIcon, StatusPill, WireframeBadge } from './wireframe';
import { formatCompact, pctChange, rankInstagramMedia } from '@/lib/content/instagram-metrics';
import { pageTitle, rankMjswritesPages } from '@/lib/content/mjswrites-metrics';
import { rankThreadsMedia, threadTitle } from '@/lib/content/threads-metrics';
import { rankTikTokVideos, tiktokTitle } from '@/lib/content/tiktok-metrics';
import { rankSubstackItems, substackItemTitle } from '@/lib/content/substack-metrics';
import type { InstagramMetricsPayload } from './use-instagram';
import type { MjswritesMetricsPayload } from './use-mjswrites';
import type { ThreadsMetricsPayload } from './use-threads';
import type { TikTokMetricsPayload } from './use-tiktok';
import type { SubstackMetricsPayload } from './use-substack';
import type { UsePosting } from './use-posting';
import PostingTracker from './PostingTracker';
import InstagramReachChart, { InstagramChartLegend } from './InstagramReachChart';
import { ChartLegend, DailyAreaChart, PlatformStripHeader, SummaryTile } from './live';
import { overviewDelta, summarizeOverview } from '@/lib/content/overview-summary';
import { MJSWRITES_SERIES, mjswritesRows } from './MjswritesOverview';
import { THREADS_EMPTY_NOTE, THREADS_SERIES, threadsRows } from './ThreadsOverview';
import { TIKTOK_EMPTY_NOTE, TIKTOK_SERIES, VideoCover, tiktokRows } from './TikTokOverview';
import { SUBSTACK_EMPTY_NOTE, SUBSTACK_SERIES, substackRows } from './SubstackOverview';

/**
 * Overview — reach at a glance, scoped to one platform or all of them.
 * The "All" headline strip totals *comparable* measures (followers with
 * followers, clicks with clicks) and shows each platform's share inside the
 * tile; everything below it stays one context per platform. Platforms
 * with live data (Instagram once connected, MJSWrites via the Analytics
 * pipeline) render real tiles, charts and top content; the rest stay
 * wireframe until their integration lands.
 */
export default function ContentOverview({
  scope,
  instagram,
  mjswrites,
  threads,
  tiktok,
  substack,
  posting,
}: {
  scope: ContentPlatformId | 'all';
  instagram?: InstagramMetricsPayload | null;
  mjswrites?: MjswritesMetricsPayload | null;
  threads?: ThreadsMetricsPayload | null;
  tiktok?: TikTokMetricsPayload | null;
  substack?: SubstackMetricsPayload | null;
  posting?: UsePosting;
}) {
  const ig = instagram?.connected && instagram.summary ? instagram.summary : null;
  const th = threads?.connected && threads.summary ? threads.summary : null;
  const tt = tiktok?.connected && tiktok.summary ? tiktok.summary : null;
  const ss = substack?.connected && substack.summary ? substack.summary : null;
  const mw = mjswrites?.tracked ? mjswrites.summary : null;
  const platforms: ContentPlatform[] =
    scope === 'all' ? CONTENT_PLATFORMS.filter((p) => p.status !== 'deferred') : CONTENT_PLATFORMS.filter((p) => p.id === scope);
  const single = platforms.length === 1 ? platforms[0] : null;
  const liveCount = (ig ? 1 : 0) + (th ? 1 : 0) + (tt ? 1 : 0) + (ss ? 1 : 0) + (mw ? 1 : 0);
  const showLive = !single && liveCount > 0;

  const summary = showLive ? summarizeOverview({ ig, th, mw, tt, ss }) : [];

  const igDelta = ig ? pctChange(ig.views7d, ig.views7dPrev) : null;
  const thDelta = th ? pctChange(th.views7d, th.views7dPrev) : null;
  const ttDelta = tt && tt.views7d !== null && tt.views7dPrev !== null ? pctChange(tt.views7d, tt.views7dPrev) : null;
  const mwDelta = mw ? pctChange(mw.views7d, mw.views7dPrev) : null;

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Posting tracker: today's posts per platform, feeding the Habits card. */}
      {scope === 'all' && posting && <PostingTracker posting={posting} />}

      {/* Headline tiles: in the All scope, four cross-platform totals over
          comparable measures, each spelling out its per-platform split. The
          per-platform detail lives in the chart, top content and table below. */}
      {showLive ? (
        <div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            {summary.map((m) => (
              <SummaryTile
                key={m.key}
                label={m.label}
                value={formatCompact(m.value)}
                delta={overviewDelta(m)}
                deltaLabel={m.absolute ? '7d' : 'vs prior 7d'}
                absolute={m.absolute}
                parts={m.parts}
              />
            ))}
          </div>
          <p className="mt-2 text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
            Totals across {liveCount} live platform{liveCount === 1 ? '' : 's'}. {summary.map((m) => `${m.label.replace(' · 7d', '')}: ${m.note}`).join('; ')}.
          </p>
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
              {tt && (
                <div>
                  <PlatformStripHeader id="tiktok" note="views gained · interactions gained" />
                  <DailyAreaChart rows={tiktokRows(tiktok ?? null)} series={TIKTOK_SERIES} gradientPrefix="tt-all" height={liveCount > 1 ? 170 : 240} emptyNote={TIKTOK_EMPTY_NOTE} />
                  <ChartLegend series={TIKTOK_SERIES} windowFrom={tt.window.from} windowTo={tt.window.to} />
                </div>
              )}
              {ss && (
                <div>
                  <PlatformStripHeader id="substack" note="engagement · published" />
                  <DailyAreaChart rows={substackRows(substack ?? null)} series={SUBSTACK_SERIES} gradientPrefix="ss-all" height={liveCount > 1 ? 170 : 240} emptyNote={SUBSTACK_EMPTY_NOTE} />
                  <ChartLegend series={SUBSTACK_SERIES} />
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
              {tt && (
                <div>
                  <PlatformStripHeader id="tiktok" />
                  {(tiktok?.videos.length ?? 0) === 0 ? (
                    <p className="text-[11px] py-3 text-center" style={{ color: 'var(--text-tertiary)' }}>No public videos synced yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {rankTikTokVideos(tiktok?.videos ?? [], liveCount > 1 ? 3 : 5).map((v) => (
                        <li key={v.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                          <VideoCover video={v} />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{tiktokTitle(v)}</p>
                            <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                              {formatCompact(v.viewCount)} views · {formatCompact(v.likeCount)} likes · {formatCompact(v.commentCount)} comments
                            </p>
                          </div>
                          <a href={v.shareUrl} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on TikTok">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {ss && (
                <div>
                  <PlatformStripHeader id="substack" />
                  {(substack?.items.length ?? 0) === 0 ? (
                    <p className="text-[11px] py-3 text-center" style={{ color: 'var(--text-tertiary)' }}>Nothing read yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {rankSubstackItems(substack?.items ?? [], liveCount > 1 ? 3 : 5).map((p) => (
                        <li key={p.id} className="flex items-center gap-3 p-2.5 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                          <div className="w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${PLATFORM_BY_ID.substack.color}1f`, color: PLATFORM_BY_ID.substack.color }}>
                            <PlatformIcon id="substack" className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>{substackItemTitle(p)}</p>
                            <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                              {formatCompact(p.reactions ?? 0)} likes · {formatCompact(p.comments ?? 0)} comments · {formatCompact(p.restacks ?? 0)} restacks
                            </p>
                          </div>
                          <a href={p.link} target="_blank" rel="noopener noreferrer" className="p-1 rounded" style={{ color: 'var(--text-tertiary)' }} aria-label="Open on Substack">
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
                      : p.id === 'tiktok' && tt
                        ? { status: 'Connected', audience: tt.followers, views: tt.views7d, clicks: null, delta: ttDelta, audienceHint: 'followers' }
                        : p.id === 'substack' && ss
                          ? { status: 'Linked · live', audience: ss.subscribers, views: null, clicks: null, delta: null, audienceHint: 'subscribers' }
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
        </p>
      </Panel>
    </div>
  );
}
