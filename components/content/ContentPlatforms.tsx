'use client';

import { Plug, ExternalLink, MessageSquareMore, ShieldCheck } from 'lucide-react';
import { CONTENT_PLATFORMS, type ContentPlatformId } from '@/lib/content/platforms';
import { GhostButton, Panel, PlatformIcon, StatusPill, WireframeBadge } from './wireframe';
import InstagramPlatformCard from './InstagramPlatformCard';
import MjswritesPlatformCard from './MjswritesPlatformCard';
import ThreadsPlatformCard from './ThreadsPlatformCard';
import SubstackPlatformCard from './SubstackPlatformCard';
import TikTokPlatformCard from './TikTokPlatformCard';
import type { MjswritesMetricsPayload } from './use-mjswrites';

/**
 * Platforms — one card per network with its connection state, the metrics it
 * will report and how. Connect buttons are placeholders until each
 * integration lands; they'll be wired up one platform at a time.
 */
export default function ContentPlatforms({
  scope,
  onInstagramSynced,
  onThreadsSynced,
  onSubstackSynced,
  onTikTokSynced,
  mjswrites,
}: {
  scope: ContentPlatformId | 'all';
  onInstagramSynced?: () => void;
  onThreadsSynced?: () => void;
  onSubstackSynced?: () => void;
  onTikTokSynced?: () => void;
  mjswrites?: MjswritesMetricsPayload | null;
}) {
  const platforms = scope === 'all' ? CONTENT_PLATFORMS : CONTENT_PLATFORMS.filter((p) => p.id === scope);

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {platforms.map((p) => p.id === 'instagram' ? (
          <InstagramPlatformCard key={p.id} platform={p} onSynced={onInstagramSynced} />
        ) : p.id === 'mjswrites' ? (
          <MjswritesPlatformCard key={p.id} platform={p} metrics={mjswrites ?? null} />
        ) : p.id === 'threads' ? (
          <ThreadsPlatformCard key={p.id} platform={p} onSynced={onThreadsSynced} />
        ) : p.id === 'substack' ? (
          <SubstackPlatformCard key={p.id} platform={p} onSynced={onSubstackSynced} />
        ) : p.id === 'tiktok' ? (
          <TikTokPlatformCard key={p.id} platform={p} onSynced={onTikTokSynced} />
        ) : (
          <div key={p.id} className="card !p-0 flex flex-col" style={{ opacity: p.status === 'deferred' ? 0.6 : 1 }}>
            <div className="card-header">
              <div className="card-header-icon" style={{ background: `${p.color}1f`, color: p.color }}>
                <PlatformIcon id={p.id} className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="card-title">{p.label}</h3>
                <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>{p.host}</p>
              </div>
              <div className="ml-auto"><StatusPill platform={p} /></div>
            </div>
            <div className="p-4 flex-1 flex flex-col gap-3">
              <div>
                <span className="metric-label">Will track</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {p.metrics.map((m) => (
                    <span key={m} className="px-2 py-0.5 rounded-md text-[11px]" style={{ color: 'var(--text-secondary)', background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>{m}</span>
                  ))}
                </div>
              </div>
              <div>
                <span className="metric-label">Source</span>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{p.source}</p>
              </div>
              <div className="mt-auto pt-1 flex items-center gap-2">
                {p.status === 'tracked' ? (
                  <GhostButton disabled={false}><ExternalLink className="w-3.5 h-3.5" /> Open in Analytics</GhostButton>
                ) : p.status === 'manual' ? (
                  <GhostButton>Enter numbers</GhostButton>
                ) : (
                  <GhostButton><Plug className="w-3.5 h-3.5" /> Connect</GhostButton>
                )}
                <span className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>Last sync —</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {(scope === 'all' || scope === 'instagram') && (
        <Panel title="Instagram DM bot" icon={<MessageSquareMore className="w-4 h-4" />} action={<WireframeBadge>Planned</WireframeBadge>}>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-sm">
            {[
              { step: '1 · Trigger', body: 'Someone comments a keyword on a post, or sends a DM.' },
              { step: '2 · Reply', body: 'A templated private reply goes out with the link they asked for.' },
              { step: '3 · Track', body: 'The click lands on the link page and shows up here as traffic.' },
            ].map((s) => (
              <div key={s.step} className="rounded-xl p-4" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <span className="metric-label">{s.step}</span>
                <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{s.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-tertiary)' }}>
            <ShieldCheck className="w-3 h-3" /> Meta only allows replies to people who messaged or commented first, inside a 24-hour window.
          </p>
        </Panel>
      )}
    </div>
  );
}
