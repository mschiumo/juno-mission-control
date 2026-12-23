'use client';

import { BarChart3, MousePointerClick, Eye, Users, ArrowUpRight, ExternalLink } from 'lucide-react';
import { CONTENT_PLATFORMS, PLATFORM_BY_ID, type ContentPlatform, type ContentPlatformId } from '@/lib/content/platforms';
import { MetricTile, Panel, Placeholder, PlatformIcon, StatusPill, WireframeBadge } from './wireframe';
import { formatCompact, pctChange, rankInstagramMedia } from '@/lib/content/instagram-metrics';
import type { InstagramMetricsPayload } from './use-instagram';
import InstagramReachChart, { InstagramChartLegend } from './InstagramReachChart';

/**
 * Overview — reach at a glance, scoped to one platform or all of them.
 * Every platform keeps its own numbers; "All" only stacks them side by side,
 * it never sums followers from different networks into one figure.
 */
function fmtPct(d: number | null): string {
  return d === null ? '— · vs prior 7d' : `${d > 0 ? '+' : ''}${d.toFixed(0)}% · vs prior 7d`;
}

export default function ContentOverview({ scope, instagram }: { scope: ContentPlatformId | 'all'; instagram?: InstagramMetricsPayload | null }) {
  const ig = instagram?.connected && instagram.summary ? instagram.summary : null;
  const platforms: ContentPlatform[] =
    scope === 'all' ? CONTENT_PLATFORMS.filter((p) => p.status !== 'deferred') : CONTENT_PLATFORMS.filter((p) => p.id === scope);
  const single = platforms.length === 1 ? platforms[0] : null;

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Headline tiles. With one platform connected, the All view shows that
          platform's numbers, each tile labelled with its source: still one
          context per platform, nothing summed. */}
      {!single && ig ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          {[
            { label: 'Followers', value: formatCompact(ig.followers), delta: ig.followersDelta7d !== null ? `${ig.followersDelta7d > 0 ? '+' : ''}${formatCompact(ig.followersDelta7d)} · 7d` : '— · 7d' },
            { label: 'Views · 7d', value: formatCompact(ig.views7d), delta: fmtPct(pctChange(ig.views7d, ig.views7dPrev)) },
            { label: 'Reach · 7d', value: formatCompact(ig.reach7d), delta: fmtPct(pctChange(ig.reach7d, ig.reach7dPrev)) },
            { label: 'Clicks · 7d', value: formatCompact(ig.clicks7d), delta: fmtPct(pctChange(ig.clicks7d, ig.clicks7dPrev)) },
          ].map((t) => (
            <div key={t.label} className="rounded-xl p-4 flex flex-col gap-1.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}>
              <span className="metric-label flex items-center gap-1.5">
                <span className="w-4 h-4 rounded flex items-center justify-center" style={{ background: `${PLATFORM_BY_ID.instagram.color}22`, color: PLATFORM_BY_ID.instagram.color }}>
                  <PlatformIcon id="instagram" className="w-2.5 h-2.5" />
                </span>
                {t.label}
              </span>
              <span className="metric-value">{t.value}</span>
              <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{t.delta}</span>
            </div>
          ))}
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
        {/* Trend chart */}
        <Panel
          title={single ? `${single.label} · reach over time` : 'Reach over time'}
          icon={<BarChart3 className="w-4 h-4" />}
          action={<WireframeBadge>Chart</WireframeBadge>}
          className="xl:col-span-2"
        >
          {!single && ig ? (
            <>
              <InstagramReachChart daily={instagram?.daily ?? []} height={240} />
              <InstagramChartLegend windowFrom={ig.window.from} windowTo={ig.window.to} />
            </>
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

        {/* Top content */}
        <Panel title="Top content · 30d" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>{!single && ig ? 'Instagram · by views' : 'List'}</WireframeBadge>}>
          <ul className="space-y-2.5">
            {!single && ig && rankInstagramMedia(instagram?.media ?? [], 5).map((m) => (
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
            {!(!single && ig) && [0, 1, 2, 3, 4].map((i) => (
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
              {platforms.map((p) => (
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
                    {p.id === 'instagram' && ig ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium" style={{ color: 'var(--positive)', background: 'var(--positive-dim)' }}>
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
                        Connected
                      </span>
                    ) : (
                      <StatusPill platform={p} />
                    )}
                  </td>
                  {p.id === 'instagram' && ig ? (
                    <>
                      <td className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-primary)' }}>{formatCompact(ig.followers)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-primary)' }}>{formatCompact(ig.views7d)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono" style={{ color: 'var(--text-primary)' }}>{formatCompact(ig.clicks7d)}</td>
                      <td className="py-2.5 text-right">
                        {(() => {
                          const d = pctChange(ig.views7d, ig.views7dPrev);
                          const color = d === null ? 'var(--text-disabled)' : d >= 0 ? 'var(--positive)' : 'var(--negative)';
                          return (
                            <span className="inline-flex items-center gap-0.5 text-xs font-mono" style={{ color }}>
                              <ArrowUpRight className="w-3 h-3" />{d === null ? '—' : `${d > 0 ? '+' : ''}${d.toFixed(0)}%`}
                            </span>
                          );
                        })()}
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
              ))}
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
