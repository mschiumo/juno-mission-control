'use client';

import { Lightbulb, Plus, GripVertical, Film } from 'lucide-react';
import { CONTENT_PLATFORMS, type ContentPlatformId } from '@/lib/content/platforms';
import { GhostButton, Panel, Placeholder, PlatformIcon, TextLine, WireframeBadge } from './wireframe';

const COLUMNS: { id: string; label: string; count: number; hint: string }[] = [
  { id: 'idea', label: 'Ideas', count: 4, hint: 'A line, a title, a feeling' },
  { id: 'storyboard', label: 'Storyboard', count: 2, hint: 'Beats, shots, captions' },
  { id: 'draft', label: 'Drafted', count: 2, hint: 'Generated, awaiting review' },
  { id: 'scheduled', label: 'Scheduled', count: 1, hint: 'On the calendar' },
  { id: 'posted', label: 'Posted', count: 3, hint: 'Live, metrics attached' },
];

const SAMPLE_TAGS: ContentPlatformId[][] = [
  ['instagram', 'threads'],
  ['substack'],
  ['tiktok'],
  ['x'],
  ['instagram'],
  ['mjswrites', 'substack'],
];

/**
 * Ideas — a kanban from spark to posted, plus a storyboard pane for the card
 * that's open. Cards carry platform tags so the same idea can fan out to
 * several networks while each stays tracked separately.
 */
export default function ContentIdeas({ scope }: { scope: ContentPlatformId | 'all' }) {
  return (
    <div className="space-y-5 animate-fade-up">
      <Panel
        title="Pipeline"
        icon={<Lightbulb className="w-4 h-4" />}
        action={
          <>
            <WireframeBadge>Kanban</WireframeBadge>
            <GhostButton><Plus className="w-3.5 h-3.5" /> New idea</GhostButton>
          </>
        }
      >
        <div className="overflow-x-auto -mx-4 md:-mx-5 px-4 md:px-5 pb-1">
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${COLUMNS.length}, minmax(200px, 1fr))`, minWidth: 1000 }}>
            {COLUMNS.map((col, ci) => (
              <div key={col.id} className="rounded-xl p-2.5 flex flex-col gap-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{col.label}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded" style={{ color: 'var(--text-tertiary)', background: 'rgba(255,255,255,0.04)' }}>{col.count}</span>
                </div>
                <p className="px-1 text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>{col.hint}</p>
                {Array.from({ length: col.count }).map((_, i) => {
                  const tags = SAMPLE_TAGS[(ci * 2 + i) % SAMPLE_TAGS.length].filter((t) => scope === 'all' || t === scope);
                  if (scope !== 'all' && tags.length === 0) return null;
                  return (
                    <div key={i} className="rounded-lg p-2.5 flex gap-2" style={{ background: 'var(--surface-3)', border: '1px solid var(--border-default)' }}>
                      <GripVertical className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" style={{ color: 'var(--text-disabled)' }} />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <TextLine width={`${90 - i * 12}%`} />
                        <TextLine width="55%" className="!h-2 opacity-60" />
                        <div className="flex items-center gap-1 pt-0.5">
                          {tags.map((t) => {
                            const p = CONTENT_PLATFORMS.find((x) => x.id === t)!;
                            return (
                              <span key={t} className="w-4 h-4 rounded flex items-center justify-center" style={{ background: `${p.color}22`, color: p.color }} title={p.label}>
                                <PlatformIcon id={t} className="w-2.5 h-2.5" />
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Panel>

      <Panel title="Storyboard · selected idea" icon={<Film className="w-4 h-4" />} action={<WireframeBadge>Beats</WireframeBadge>}>
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {['Hook', 'Build', 'Turn', 'Close'].map((beat, i) => (
              <div key={beat} className="space-y-2">
                <Placeholder label={`${i + 1} · ${beat}`} height={110} />
                <TextLine width="85%" />
                <TextLine width="60%" className="!h-2 opacity-60" />
              </div>
            ))}
          </div>
          <div className="space-y-3">
            <div>
              <span className="metric-label">Working title</span>
              <TextLine width="80%" className="mt-2 !h-3" />
            </div>
            <div>
              <span className="metric-label">Platforms</span>
              <div className="flex gap-1.5 mt-2">
                {(['instagram', 'threads', 'tiktok'] as ContentPlatformId[]).map((t) => {
                  const p = CONTENT_PLATFORMS.find((x) => x.id === t)!;
                  return (
                    <span key={t} className="w-7 h-7 rounded-md flex items-center justify-center" style={{ background: `${p.color}1f`, color: p.color }}>
                      <PlatformIcon id={t} className="w-3.5 h-3.5" />
                    </span>
                  );
                })}
              </div>
            </div>
            <div>
              <span className="metric-label">Notes</span>
              <div className="mt-2 space-y-1.5">
                <TextLine /><TextLine width="92%" /><TextLine width="70%" />
              </div>
            </div>
            <GhostButton>Send to generator</GhostButton>
          </div>
        </div>
      </Panel>
    </div>
  );
}
