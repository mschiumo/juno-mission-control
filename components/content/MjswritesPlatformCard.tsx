'use client';

import { ExternalLink, Activity } from 'lucide-react';
import type { ContentPlatform } from '@/lib/content/platforms';
import { formatCompact } from '@/lib/content/instagram-metrics';
import { PlatformIcon } from './wireframe';
import { relativeTime } from './use-instagram';
import { MJSWRITES_SITE_HREF } from './MjswritesOverview';
import type { MjswritesMetricsPayload } from './use-mjswrites';

/**
 * The MJSWrites card on Content → Platforms. There is nothing to connect:
 * the blog's own tracker already writes to the Analytics pipeline, so this
 * card reports what is flowing; the full numbers are on Content → Overview.
 */
export default function MjswritesPlatformCard({ platform, metrics }: { platform: ContentPlatform; metrics: MjswritesMetricsPayload | null }) {
  const live = !!metrics?.tracked;
  const s = metrics?.summary;
  const pill = live
    ? { label: 'Tracked · live', color: 'var(--positive)', bg: 'var(--positive-dim)' }
    : { label: 'Tracked', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' };

  return (
    <div className="card !p-0 flex flex-col">
      <div className="card-header">
        <div className="card-header-icon" style={{ background: `${platform.color}1f`, color: platform.color }}>
          <PlatformIcon id={platform.id} className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h3 className="card-title">{platform.label}</h3>
          <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>{platform.host}</p>
        </div>
        <div className="ml-auto">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium" style={{ color: pill.color, background: pill.bg }}>
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
            {pill.label}
          </span>
        </div>
      </div>
      <div className="p-4 flex-1 flex flex-col gap-3">
        {live && s ? (
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'Views · 7d', value: formatCompact(s.views7d) },
              { label: 'Visitors · 7d', value: formatCompact(s.visitors7d) },
              { label: 'Clicks · 7d', value: formatCompact(s.clicks7d) },
            ].map((t) => (
              <div key={t.label} className="rounded-lg p-2.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <span className="metric-label">{t.label}</span>
                <p className="text-sm font-mono mt-0.5" style={{ color: 'var(--text-primary)' }}>{t.value}</p>
              </div>
            ))}
          </div>
        ) : (
          <div>
            <span className="metric-label">Tracks</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {platform.metrics.map((m) => (
                <span key={m} className="px-2 py-0.5 rounded-md text-[11px]" style={{ color: 'var(--text-secondary)', background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>{m}</span>
              ))}
            </div>
          </div>
        )}
        <div>
          <span className="metric-label">Source</span>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            The blog&apos;s own tracker posts page views and clicks to this app; the Analytics tab and this card read the same keys. Your own visits are excluded.
          </p>
        </div>
        <div className="mt-auto pt-1 flex flex-wrap items-center gap-2">
          <a
            href={MJSWRITES_SITE_HREF}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
            style={{ color: 'var(--text-secondary)', border: '1px solid var(--border-default)', background: 'transparent' }}
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open site
          </a>
          <span className="ml-auto text-[10.5px] inline-flex items-center gap-1" style={{ color: 'var(--text-tertiary)' }}>
            <Activity className="w-3 h-3" /> {live ? `last event ${relativeTime(metrics?.lastEventAt)}` : 'no data'}
          </span>
        </div>
      </div>
    </div>
  );
}
