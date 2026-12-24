'use client';

import { useState } from 'react';
import { Link2, RefreshCw, Unplug, AlertTriangle, CheckCircle2, Loader2, Rss, ExternalLink } from 'lucide-react';
import type { ContentPlatform } from '@/lib/content/platforms';
import { PlatformIcon } from './wireframe';
import { relativeTime } from './use-instagram';
import { useSubstackStatus } from './use-substack';

/**
 * The Substack card on Content → Platforms. No OAuth: the owner types the
 * publication (handle, substack.com host or custom domain) and the public
 * RSS feed is read from then on. Posts feed the posting tracker; subscriber
 * stats are not in the feed and stay manual.
 */
export default function SubstackPlatformCard({ platform, onSynced }: { platform: ContentPlatform; onSynced?: () => void }) {
  const { status, loading, busy, message, error, connect, syncNow, disconnect } = useSubstackStatus();
  const [draft, setDraft] = useState('');
  const connected = !!status?.connected;

  const pill = loading
    ? { label: 'Checking…', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' }
    : connected
      ? { label: 'Linked', color: 'var(--positive)', bg: 'var(--positive-dim)' }
      : { label: 'Not linked', color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' };

  const host = status?.publicationUrl ? status.publicationUrl.replace(/^https?:\/\//, '') : platform.host;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || busy) return;
    const ok = await connect(draft);
    if (ok) {
      setDraft('');
      onSynced?.();
    }
  };

  return (
    <div className="card !p-0 flex flex-col" style={{ borderColor: connected ? `${platform.color}40` : undefined }}>
      <div className="card-header">
        <div className="card-header-icon" style={{ background: `${platform.color}1f`, color: platform.color }}>
          <PlatformIcon id={platform.id} className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h3 className="card-title">{platform.label}</h3>
          <p className="text-[10.5px] truncate" style={{ color: 'var(--text-tertiary)' }}>{host}</p>
        </div>
        <span className="ml-auto inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium" style={{ color: pill.color, background: pill.bg }}>
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
          {pill.label}
        </span>
      </div>

      <div className="p-4 flex-1 flex flex-col gap-3">
        {connected ? (
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: `${platform.color}22`, color: platform.color }}>
              <Rss className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>{status?.title || host}</p>
              <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{status?.notesTracked ? 'Public endpoints · posts, Notes, subscribers' : 'Public feed · posts only (Notes and subscriber counts need a profile link)'}</p>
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

        {!loading && !connected && (
          <form onSubmit={submit} className="flex items-center gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="yourname.substack.com or substack.com/@yourname"
              aria-label="Substack publication"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
            />
            <button
              type="submit"
              disabled={busy || !draft.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
              style={{ color: '#fff', background: platform.color, border: `1px solid ${platform.color}` }}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} Link
            </button>
          </form>
        )}

        {connected && status?.lastSyncStatus === 'error' && status.lastSyncError && (
          <p className="text-[11px] flex items-start gap-2" style={{ color: 'var(--warning)' }}>
            <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
            Last read failed: {status.lastSyncError}
          </p>
        )}

        {error && (
          <p className="text-xs flex items-start gap-2 rounded-lg p-2.5" style={{ color: 'var(--warning)', background: 'var(--warning-dim)' }}>
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            {error}
          </p>
        )}

        {message && (
          <p className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <CheckCircle2 className="w-3 h-3" /> {message}
          </p>
        )}

        {connected && (
          <div className="mt-auto pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void syncNow().then((ok) => ok && onSynced?.())}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
              style={{ color: 'var(--text-secondary)', border: '1px solid var(--border-default)', background: 'transparent' }}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Read feed
            </button>
            <a
              href={status?.publicationUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
              style={{ color: 'var(--text-secondary)', border: '1px solid var(--border-default)', background: 'transparent' }}
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open
            </a>
            <button
              type="button"
              onClick={() => void disconnect()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors"
              style={{ color: 'var(--text-tertiary)' }}
              title="Unlink Substack"
            >
              <Unplug className="w-3.5 h-3.5" /> Unlink
            </button>
            <span className="ml-auto text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>
              Last read {relativeTime(status?.lastSyncAt)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
