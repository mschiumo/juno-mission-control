/**
 * Content hub — the platforms whose reach is tracked, each in its own context.
 *
 * Pure module (no Redis, no server imports) so the client view and future
 * sync code share one registry. Nothing here talks to a platform yet; this is
 * the scaffolding the per-platform integrations will plug into one at a time.
 */

export type ContentPlatformId =
  | 'instagram'
  | 'threads'
  | 'tiktok'
  | 'substack'
  | 'x'
  | 'mjswrites'
  | 'etsy'
  | 'linktree'
  | 'linkedin';

export type PlatformStatus =
  /** Nothing wired yet; a Connect flow will land here. */
  | 'planned'
  /** Numbers already flow in from elsewhere in the app (mjswrites via Analytics). */
  | 'tracked'
  /** No public API — RSS plus manual entry is the plan. */
  | 'manual'
  /** Parked; not in the near-term build order. */
  | 'deferred';

export interface ContentPlatform {
  id: ContentPlatformId;
  label: string;
  /** Host shown under the label. */
  host: string;
  /** Brand-ish accent used for chips and tiles; kept muted on the dark theme. */
  color: string;
  status: PlatformStatus;
  /** The metrics the platform's section will report once connected. */
  metrics: string[];
  /** One line on how the numbers will arrive. */
  source: string;
}

export const CONTENT_PLATFORMS: readonly ContentPlatform[] = [
  {
    id: 'instagram',
    label: 'Instagram',
    host: 'instagram.com',
    color: '#E1306C',
    status: 'planned',
    metrics: ['Followers', 'Reach', 'Views', 'Profile views', 'Link clicks'],
    source: 'Instagram API with Unified Login · insights + publishing + DM bot',
  },
  {
    id: 'threads',
    label: 'Threads',
    host: 'threads.net',
    color: '#C9C9C9',
    status: 'planned',
    metrics: ['Followers', 'Views', 'Likes', 'Replies', 'Reposts', 'Link clicks'],
    source: 'Threads API · same Meta app as Instagram, its own app id + token',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    host: 'tiktok.com',
    color: '#69C9D0',
    status: 'planned',
    metrics: ['Followers', 'Video views', 'Likes', 'Comments', 'Shares'],
    source: 'TikTok Display API · Login Kit',
  },
  {
    id: 'substack',
    label: 'Substack',
    host: 'substack.com',
    color: '#FF6719',
    status: 'manual',
    metrics: ['Subscribers', 'Open rate', 'Post views', 'Posts'],
    source: 'Public RSS for posts · manual entry or CSV import for stats',
  },
  {
    id: 'x',
    label: 'X',
    host: 'x.com',
    color: '#E7E9EA',
    status: 'planned',
    metrics: ['Followers', 'Impressions', 'Likes', 'Reposts', 'Profile clicks'],
    source: 'X API v2 · metrics need the Basic tier',
  },
  {
    id: 'mjswrites',
    label: 'MJSWrites',
    host: 'mjswrites.com',
    color: '#FF8C38',
    status: 'tracked',
    metrics: ['Page views', 'Unique visitors', 'Top posts', 'Referrers'],
    source: 'Already tracked · shares the Analytics tab pipeline',
  },
  {
    id: 'etsy',
    label: 'Etsy',
    host: 'etsy.com',
    color: '#F1641E',
    status: 'planned',
    metrics: ['Listing views', 'Favorites', 'Orders', 'Revenue'],
    source: 'Etsy Open API v3 · personal access, own shop only',
  },
  {
    id: 'linktree',
    label: 'Link in bio',
    host: 'linktr.ee',
    color: '#43E660',
    status: 'planned',
    metrics: ['Link clicks', 'Top links', 'Click-through'],
    source: 'No public API · own link page on mjswrites.com or manual',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    host: 'linkedin.com',
    color: '#0A66C2',
    status: 'deferred',
    metrics: ['Posts'],
    source: 'Personal analytics not exposed by the API · posting only, later',
  },
];

export const PLATFORM_BY_ID: Record<ContentPlatformId, ContentPlatform> = Object.fromEntries(
  CONTENT_PLATFORMS.map((p) => [p.id, p]),
) as Record<ContentPlatformId, ContentPlatform>;

export const STATUS_LABEL: Record<PlatformStatus, string> = {
  planned: 'Not connected',
  tracked: 'Tracked',
  manual: 'Manual entry',
  deferred: 'Deferred',
};

/** Coerce a query value to a platform id; anything else means "all platforms". */
export function parsePlatformScope(value: unknown): ContentPlatformId | 'all' {
  return CONTENT_PLATFORMS.some((p) => p.id === value) ? (value as ContentPlatformId) : 'all';
}
