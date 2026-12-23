'use client';

import { WandSparkles, Hash, Image as ImageIcon, Send, LayoutTemplate } from 'lucide-react';
import { CONTENT_PLATFORMS, type ContentPlatformId } from '@/lib/content/platforms';
import { GhostButton, Panel, Placeholder, PlatformIcon, TextLine, WireframeBadge } from './wireframe';

const TEMPLATES = ['Quote card', 'Carousel', 'Short script', 'Thread', 'Newsletter blurb'];
const TARGETS: ContentPlatformId[] = ['instagram', 'threads', 'tiktok', 'x', 'substack'];

/**
 * Post generator — type a word or phrase, pick a template and the target
 * platforms, and get back a ready-to-post bundle: visual, caption, hashtags.
 * Wireframe only: the controls are inert and the preview shows shape, not copy.
 */
export default function ContentGenerator({ scope }: { scope: ContentPlatformId | 'all' }) {
  const targets = scope === 'all' ? TARGETS : TARGETS.filter((t) => t === scope);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[400px_1fr] gap-5 animate-fade-up">
      {/* Input column */}
      <Panel title="Prompt" icon={<WandSparkles className="w-4 h-4" />} action={<WireframeBadge>Inert</WireframeBadge>}>
        <div className="space-y-5">
          <div>
            <label className="metric-label block mb-2">Word or phrase</label>
            <div className="rounded-lg px-3 py-2.5 text-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-disabled)' }}>
              e.g. “quiet mornings”
            </div>
          </div>

          <div>
            <label className="metric-label block mb-2">Template</label>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((t, i) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium"
                  style={{
                    color: i === 0 ? 'var(--accent-light)' : 'var(--text-secondary)',
                    background: i === 0 ? 'var(--accent-dim)' : 'var(--surface-2)',
                    border: `1px solid ${i === 0 ? 'rgba(255,107,0,0.35)' : 'var(--border-default)'}`,
                  }}
                >
                  <LayoutTemplate className="w-3 h-3" />{t}
                </span>
              ))}
            </div>
          </div>

          <div>
            <label className="metric-label block mb-2">Post to</label>
            <div className="flex flex-wrap gap-1.5">
              {targets.map((t) => {
                const p = CONTENT_PLATFORMS.find((x) => x.id === t)!;
                return (
                  <span key={t} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium" style={{ color: p.color, background: `${p.color}1a`, border: `1px solid ${p.color}33` }}>
                    <PlatformIcon id={t} className="w-3 h-3" />{p.label}
                  </span>
                );
              })}
            </div>
            <p className="mt-2 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Captions and hashtags are tailored per platform; each gets its own copy.</p>
          </div>

          <div>
            <label className="metric-label block mb-2">Deliver</label>
            <div className="space-y-1.5 text-sm" style={{ color: 'var(--text-secondary)' }}>
              {['Email me the bundle', 'Save as draft in Ideas', 'Schedule on the calendar', 'Post directly (after connection)'].map((o, i) => (
                <label key={o} className="flex items-center gap-2.5">
                  <span className="w-3.5 h-3.5 rounded-sm flex-shrink-0" style={{ border: '1px solid var(--border-strong)', background: i === 0 ? 'var(--accent-dim)' : 'transparent' }} />
                  <span style={{ color: i === 3 ? 'var(--text-disabled)' : undefined }}>{o}</span>
                </label>
              ))}
            </div>
          </div>

          <button type="button" disabled className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'var(--accent-dim)', color: 'var(--accent-light)', border: '1px solid rgba(255,107,0,0.3)', cursor: 'not-allowed', opacity: 0.7 }}>
            <WandSparkles className="w-4 h-4" /> Generate · coming with template setup
          </button>
        </div>
      </Panel>

      {/* Output column */}
      <Panel title="Preview" icon={<Send className="w-4 h-4" />} action={<WireframeBadge>Bundle</WireframeBadge>}>
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5">
          <div className="space-y-3">
            <span className="metric-label flex items-center gap-1.5"><ImageIcon className="w-3 h-3" /> Visual</span>
            <Placeholder label="Rendered template · 1080×1350 for feed, 1080×1920 for Reels/TikTok" height={300} />
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => <Placeholder key={i} label={`Alt ${i + 1}`} height={64} />)}
            </div>
          </div>
          <div className="space-y-5">
            <div>
              <span className="metric-label">Caption</span>
              <div className="mt-2 rounded-lg p-3 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <TextLine /><TextLine width="94%" /><TextLine width="88%" /><TextLine width="40%" />
              </div>
            </div>
            <div>
              <span className="metric-label flex items-center gap-1.5"><Hash className="w-3 h-3" /> Hashtags</span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[52, 64, 48, 72, 56, 44, 60].map((w, i) => (
                  <span key={i} className="h-6 rounded-md" style={{ width: w, background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)' }} />
                ))}
              </div>
            </div>
            <div>
              <span className="metric-label">Per-platform variants</span>
              <ul className="mt-2 space-y-1.5">
                {targets.map((t) => {
                  const p = CONTENT_PLATFORMS.find((x) => x.id === t)!;
                  return (
                    <li key={t} className="flex items-center gap-2.5 p-2 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                      <span className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${p.color}1f`, color: p.color }}>
                        <PlatformIcon id={t} className="w-3.5 h-3.5" />
                      </span>
                      <TextLine width="60%" />
                      <span className="ml-auto text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-disabled)' }}>—/—</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="flex gap-2">
              <GhostButton>Copy all</GhostButton>
              <GhostButton>Email me</GhostButton>
              <GhostButton>Schedule</GhostButton>
            </div>
          </div>
        </div>
      </Panel>
    </div>
  );
}
