'use client';

import { BarChart3, MousePointerClick, Eye, Users, ArrowUpRight } from 'lucide-react';
import { CONTENT_PLATFORMS, type ContentPlatform, type ContentPlatformId } from '@/lib/content/platforms';
import { MetricTile, Panel, Placeholder, PlatformIcon, StatusPill, WireframeBadge } from './wireframe';
import { formatCompact, pctChange } from '@/lib/content/instagram-metrics';
import type { InstagramMetricsPayload } from './use-instagram';

/**
 * Overview — reach at a glance, scoped to one platform or all of them.
 * Every platform keeps its own numbers; "All" only stacks them side by side,
 * it never sums followers from different networks into one figure.
 */
export default function ContentOverview({ scope, instagram }: { scope: ContentPlatformId | 'all'; instagram?: InstagramMetricsPayload | null }) {
  const ig = instagram?.connected && instagram.summary ? instagram.summary : null;
  const platforms: ContentPlatform[] =
    scope === 'all' ? CONTENT_PLATFORMS.filter((p) => p.status !== 'deferred') : CONTENT_PLATFORMS.filter((p) => p.id === scope);
  const single = platforms.length === 1 ? platforms[0] : null;

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Headline tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <MetricTile label={single ? single.metrics[0] : 'Audience'} hint={single ? `${single.label} total` : 'Per platform, never summed'} />
        <MetricTile label="Views · 7d" hint="Rolling week, platform-local" />
        <MetricTile label="Clicks · 7d" hint="Link + profile clicks" />
        <MetricTile label="Traffic to site" hint="Referrals into mjswrites.com" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Trend chart */}
        <Panel
          title={single ? `${single.label} · reach over time` : 'Reach over time'}
          icon={<BarChart3 className="w-4 h-4" />}
          action={<WireframeBadge>Chart</WireframeBadge>}
          className="xl:col-span-2"
        >
          <Placeholder
            label={single ? `Daily ${single.metrics[1]?.toLowerCase() ?? 'views'} for ${single.label} — one line per metric` : 'One line per platform, each on its own axis scale'}
            height={240}
          />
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
        <Panel title="Top content · 30d" icon={<Eye className="w-4 h-4" />} action={<WireframeBadge>List</WireframeBadge>}>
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
