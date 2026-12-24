'use client';

/**
 * Content — the owner-only creator hub: reach metrics per platform, a
 * publishing calendar, an idea/storyboard pipeline, a post generator, and the
 * platform connections that feed it all.
 *
 * Scaffolding pass: every section renders its intended layout with
 * placeholder data and inert controls. No API routes, no storage, no
 * third-party calls. Integrations come one platform at a time on top of this.
 *
 * URL state, so views survive reloads and can be bookmarked:
 *   ?tab=content&view=calendar&platform=instagram
 */

import { useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BarChart3, CalendarDays, Lightbulb, WandSparkles, Plug, Layers } from 'lucide-react';
import { CONTENT_PLATFORMS, parsePlatformScope, type ContentPlatformId } from '@/lib/content/platforms';
import { PlatformIcon, WireframeBadge } from './wireframe';
import ContentOverview from './ContentOverview';
import ContentCalendar from './ContentCalendar';
import ContentIdeas from './ContentIdeas';
import ContentGenerator from './ContentGenerator';
import ContentPlatforms from './ContentPlatforms';
import InstagramOverview from './InstagramOverview';
import MjswritesOverview from './MjswritesOverview';
import ThreadsOverview from './ThreadsOverview';
import TikTokOverview from './TikTokOverview';
import SubstackOverview from './SubstackOverview';
import { useInstagramMetrics } from './use-instagram';
import { useMjswritesMetrics } from './use-mjswrites';
import { useThreadsMetrics } from './use-threads';
import { useTikTokMetrics } from './use-tiktok';
import { useSubstackMetrics } from './use-substack';
import { usePosting } from './use-posting';

type ContentSubView = 'overview' | 'calendar' | 'ideas' | 'generator' | 'platforms';

const VIEWS: { id: ContentSubView; label: string; icon: React.ElementType }[] = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'ideas', label: 'Ideas', icon: Lightbulb },
  { id: 'generator', label: 'Generator', icon: WandSparkles },
  { id: 'platforms', label: 'Platforms', icon: Plug },
];

function parseView(value: string | null): ContentSubView {
  return VIEWS.some((v) => v.id === value) ? (value as ContentSubView) : 'overview';
}

export default function ContentView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = parseView(searchParams.get('view'));
  const scope = parsePlatformScope(searchParams.get('platform'));
  // One fetch for the whole tab: feeds the Instagram-scoped overview and the
  // Instagram row of the all-platforms table.
  const instagram = useInstagramMetrics(30);
  // The blog's traffic, straight from the Analytics pipeline (nothing to connect).
  const mjswrites = useMjswritesMetrics(30);
  const threads = useThreadsMetrics(30);
  const tiktok = useTikTokMetrics(30);
  // Public endpoints, re-read on open when stale: live without a login.
  const substack = useSubstackMetrics(30);
  // Did a post go out on each platform today? Judged from the cached post
  // lists on load; the Platforms cards re-run it after a sync.
  const posting = usePosting();
  const liveLabels = [
    instagram.data?.connected ? 'Instagram' : null,
    threads.data?.connected ? 'Threads' : null,
    tiktok.data?.connected ? 'TikTok' : null,
    substack.data?.connected ? 'Substack' : null,
    mjswrites.data?.tracked ? 'MJSWrites' : null,
  ].filter(Boolean) as string[];

  const update = useCallback(
    (patch: { view?: ContentSubView; platform?: ContentPlatformId | 'all' }) => {
      const params = new URLSearchParams(searchParams);
      if (patch.view !== undefined) {
        if (patch.view === 'overview') params.delete('view');
        else params.set('view', patch.view);
      }
      if (patch.platform !== undefined) {
        if (patch.platform === 'all') params.delete('platform');
        else params.set('platform', patch.platform);
      }
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [router, pathname, searchParams],
  );

  return (
    <div className="space-y-5">
      {/* Title row */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>Content</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Reach, schedule, ideas and a post generator — one context per platform.
          </p>
        </div>
        <WireframeBadge>{liveLabels.length > 0 ? `${liveLabels.join(' + ')} live · other platforms wireframe` : 'Wireframe · connect Instagram under Platforms'}</WireframeBadge>
      </div>

      {/* Sub-navigation */}
      <div className="flex tab-underline-nav">
        {VIEWS.map((v) => {
          const Icon = v.icon;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => update({ view: v.id })}
              className={`tab-underline flex items-center gap-2 ${view === v.id ? 'active' : ''}`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{v.label}</span>
            </button>
          );
        })}
      </div>

      {/* Platform scope */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }} role="tablist" aria-label="Platform">
        <ScopeChip active={scope === 'all'} onClick={() => update({ platform: 'all' })} color="var(--accent)">
          <Layers className="w-3 h-3" /> All
        </ScopeChip>
        {CONTENT_PLATFORMS.filter((p) => p.status !== 'deferred').map((p) => (
          <ScopeChip key={p.id} active={scope === p.id} onClick={() => update({ platform: p.id })} color={p.color}>
            <PlatformIcon id={p.id} className="w-3 h-3" /> {p.label}
          </ScopeChip>
        ))}
      </div>

      {view === 'overview' && scope === 'instagram' && (
        <InstagramOverview metrics={instagram} fallback={<ContentOverview scope="instagram" />} />
      )}
      {view === 'overview' && scope === 'mjswrites' && (
        <MjswritesOverview metrics={mjswrites} fallback={<ContentOverview scope="mjswrites" />} />
      )}
      {view === 'overview' && scope === 'threads' && (
        <ThreadsOverview metrics={threads} fallback={<ContentOverview scope="threads" />} />
      )}
      {view === 'overview' && scope === 'tiktok' && (
        <TikTokOverview metrics={tiktok} fallback={<ContentOverview scope="tiktok" />} />
      )}
      {view === 'overview' && scope === 'substack' && (
        <SubstackOverview metrics={substack} fallback={<ContentOverview scope="substack" />} />
      )}
      {view === 'overview' && scope !== 'instagram' && scope !== 'mjswrites' && scope !== 'threads' && scope !== 'tiktok' && scope !== 'substack' && (
        <ContentOverview scope={scope} instagram={instagram.data} mjswrites={mjswrites.data} threads={threads.data} tiktok={tiktok.data} substack={substack.data} posting={posting} />
      )}
      {view === 'calendar' && <ContentCalendar scope={scope} />}
      {view === 'ideas' && <ContentIdeas scope={scope} />}
      {view === 'generator' && <ContentGenerator scope={scope} />}
      {view === 'platforms' && (
        <ContentPlatforms
          scope={scope}
          onInstagramSynced={() => { void instagram.refresh(); void posting.refresh(); }}
          onThreadsSynced={() => { void threads.refresh(); void posting.refresh(); }}
          onSubstackSynced={() => { void substack.refresh(); void posting.refresh(); }}
          onTikTokSynced={() => { void tiktok.refresh(); void posting.refresh(); }}
          mjswrites={mjswrites.data}
        />
      )}
    </div>
  );
}

function ScopeChip({ active, onClick, color, children }: { active: boolean; onClick: () => void; color: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium whitespace-nowrap transition-colors flex-shrink-0"
      style={{
        color: active ? color : 'var(--text-secondary)',
        background: active ? `${color}1f` : 'var(--surface-1)',
        border: `1px solid ${active ? `${color}55` : 'var(--border-default)'}`,
      }}
    >
      {children}
    </button>
  );
}
