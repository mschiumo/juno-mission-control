'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Plug, RefreshCw, Unplug, AlertTriangle, CheckCircle2, Loader2, BadgeCheck } from 'lucide-react';
import type { ContentPlatform } from '@/lib/content/platforms';
import { PlatformIcon } from './wireframe';
import { relativeTime } from './use-instagram';
import { useTikTokStatus } from './use-tiktok';

/**
 * The TikTok card on Content → Platforms. States mirror Threads':
 * not configured → connect → connected (Sync now / Reconnect / Disconnect)
 * → needs reconnect. After the Login Kit bounce (?tiktok=connected) it runs
 * the first sync itself.
 */
const BOUNCE_NOTES: Record<string, string> = {
  denied: 'Login was cancelled before TikTok granted access.',
  error:
    'TikTok rejected the connection. Check that this site\u2019s callback URL is listed under Login Kit → Redirect URI on developers.tiktok.com, that TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET match the app\u2019s Client key and Client secret, and that your TikTok account is a target user of the app\u2019s sandbox (or the app is approved).',
};

export default function TikTokPlatformCard({ platform, onSynced }: { platform: ContentPlatform; onSynced?: () => void }) {
  const { status, loading, syncing, syncMessage, syncNow, disconnect } = useTikTokStatus();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const outcome = searchParams.get('tiktok');
  const kicked = useRef(false);
  const [bounceNote] = useState<string | null>(() => BOUNCE_NOTES[outcome ?? ''] ?? null);

  useEffect(() => {
    if (!outcome || kicked.current) return;
    kicked.current = true;
    const params = new URLSearchParams(searchParams);
    params.delete('tiktok');
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    if (outcome === 'connected') {
      void syncNow().then((ok) => ok && onSynced?.());
    }
  }, [outcome, pathname, router, searchParams, syncNow, onSynced]);

  const connected = !!status?.connected;
  const needsReconnect = !!status?.needsReconnect;
  const configured = status?.configured ?? false;

  const pill = loading
    ? { label: 'Checking…', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' }
    : needsReconnect
      ? { label: 'Reconnect needed', color: 'var(--warning)', bg: 'var(--warning-dim)' }
      : connected
        ? { label: 'Connected', color: 'var(--positive)', bg: 'var(--positive-dim)' }
        : configured
          ? { label: 'Not connected', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' }
          : { label: 'Not configured', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' };

  const sessionDays = status?.sessionExpiresInDays ?? null;
  const warnings = status?.lastSyncWarnings ?? [];
  const handle = status?.account?.username ? `@${status.account.username}` : status?.account?.displayName;

  return (
    <div className="card !p-0 flex flex-col" style={{ borderColor: connected ? `${platform.color}40` : undefined }}>
      <div className="card-header">
        <div className="card-header-icon" style={{ background: `${platform.color}1f`, color: platform.color }}>
          <PlatformIcon id={platform.id} className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h3 className="card-title">{platform.label}</h3>
          <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>
            {connected && handle ? handle : platform.host}
          </p>
        </div>
        <span className="ml-auto inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium" style={{ color: pill.color, background: pill.bg }}>
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
          {pill.label}
        </span>
      </div>

      <div className="p-4 flex-1 flex flex-col gap-3">
        {connected && status?.account ? (
          <div className="flex items-center gap-3">
            {status.account.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={status.account.avatarUrl} alt="" className="w-10 h-10 rounded-full object-cover" style={{ border: `1px solid ${platform.color}55` }} />
            ) : (
              <div className="w-10 h-10 rounded-full" style={{ background: `${platform.color}22` }} />
            )}
            <div className="min-w-0">
              <p className="text-sm font-medium truncate inline-flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                {status.account.displayName || status.account.username}
                {status.account.isVerified && <BadgeCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                TikTok account{sessionDays !== null && ` · session ${sessionDays}d, renews on every sync`}
              </p>
            </div>
          </div>
        ) : (
          <div>
            <span className="metric-label">Will track</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {platform.metrics.map((m) => (
                <span key={m} className="px-2 py-0.5 rounded-md text-[11px]" style={{ color: 'var(--text-secondary)', background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>{m}</span>
              ))}
            </div>
          </div>
        )}

        {!loading && !configured && !connected && (
          <p className="text-xs leading-relaxed rounded-lg p-2.5" style={{ color: 'var(--text-secondary)', background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
            Set <code className="font-mono text-[11px]">TIKTOK_CLIENT_KEY</code> and <code className="font-mono text-[11px]">TIKTOK_CLIENT_SECRET</code> in Vercel (the app&apos;s Client key / Client secret on developers.tiktok.com), then redeploy. See docs/TIKTOK_INTEGRATION.md.
          </p>
        )}

        {bounceNote && (
          <p className="text-xs flex items-start gap-2 rounded-lg p-2.5" style={{ color: 'var(--warning)', background: 'var(--warning-dim)' }}>
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            {bounceNote}
          </p>
        )}

        {needsReconnect && (
          <p className="text-xs flex items-start gap-2 rounded-lg p-2.5" style={{ color: 'var(--warning)', background: 'var(--warning-dim)' }}>
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            TikTok ended the session (token expired or access revoked). Reconnect to resume syncing.
          </p>
        )}

        {connected && status?.lastSyncStatus === 'error' && !needsReconnect && status.lastSyncError && (
          <p className="text-[11px] flex items-start gap-2" style={{ color: 'var(--warning)' }}>
            <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
            Last sync failed: {status.lastSyncError}
          </p>
        )}

        {connected && !needsReconnect && warnings.length > 0 && (
          <ul className="space-y-1.5">
            {warnings.map((w) => (
              <li key={w} className="text-xs leading-relaxed flex items-start gap-2 rounded-lg p-2.5" style={{ color: 'var(--warning)', background: 'var(--warning-dim)' }}>
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}

        {syncMessage && (
          <p className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <CheckCircle2 className="w-3 h-3" /> {syncMessage}
          </p>
        )}

        <div className="mt-auto pt-1 flex flex-wrap items-center gap-2">
          {!connected || needsReconnect ? (
            <a
              href={configured ? '/api/content/tiktok/auth' : undefined}
              aria-disabled={!configured}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
              style={{
                color: configured ? '#0b0b0b' : 'var(--text-tertiary)',
                background: configured ? platform.color : 'transparent',
                border: `1px solid ${configured ? platform.color : 'var(--border-default)'}`,
                pointerEvents: configured ? 'auto' : 'none',
              }}
            >
              <Plug className="w-3.5 h-3.5" /> {needsReconnect ? 'Reconnect' : 'Connect TikTok'}
            </a>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void syncNow().then((ok) => ok && onSynced?.())}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
                style={{ color: 'var(--text-primary)', border: '1px solid var(--border-default)', background: 'transparent', opacity: syncing ? 0.7 : 1 }}
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {syncing ? 'Syncing…' : 'Sync now'}
              </button>
              <a
                href={configured ? '/api/content/tiktok/auth' : undefined}
                aria-disabled={!configured}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
                style={{ color: 'var(--text-secondary)', border: '1px solid var(--border-default)', background: 'transparent', pointerEvents: configured ? 'auto' : 'none' }}
                title="Run the TikTok login again to pick up new permissions"
              >
                <Plug className="w-3.5 h-3.5" /> Reconnect
              </a>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Disconnect TikTok? Cached metrics for this account are removed; reconnecting fetches them again.')) void disconnect();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
                style={{ color: 'var(--text-tertiary)', border: '1px solid var(--border-subtle)', background: 'transparent' }}
              >
                <Unplug className="w-3.5 h-3.5" /> Disconnect
              </button>
            </>
          )}
          <span className="text-[10.5px] ml-auto" style={{ color: 'var(--text-tertiary)' }}>
            {connected ? `Last sync ${relativeTime(status?.lastSyncAt)}` : 'Last sync —'}
          </span>
        </div>
      </div>
    </div>
  );
}
