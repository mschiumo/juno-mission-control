'use client';

/**
 * Shared wireframe primitives for the Content hub scaffolding.
 *
 * Everything here renders placeholder structure only — dashed boxes, em-dash
 * values, muted chips — so the layout can be judged before any platform is
 * wired up. Once real data arrives these get swapped for live components.
 */

import type { ComponentType, ReactNode } from 'react';
import { Instagram, AtSign, Music, Mail, Feather, ShoppingBag, Link as LinkIcon, Linkedin } from 'lucide-react';
import { type ContentPlatform, type ContentPlatformId, STATUS_LABEL } from '@/lib/content/platforms';

/* ---------------------------------- icons ---------------------------------- */

const ICONS: Record<ContentPlatformId, ComponentType<{ className?: string }>> = {
  instagram: Instagram,
  threads: AtSign,
  tiktok: Music,
  substack: Mail,
  x: XGlyph,
  mjswrites: Feather,
  etsy: ShoppingBag,
  linktree: LinkIcon,
  linkedin: Linkedin,
};

/** Lucide dropped the X logo; a minimal inline glyph keeps the set complete. */
function XGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2H21.5l-7.5 8.57L22.8 22h-6.9l-5.4-7.06L4.3 22H1.04l8.02-9.17L.5 2h7.08l4.88 6.45L18.244 2Zm-1.21 18h1.8L7.05 3.9H5.12L17.03 20Z" />
    </svg>
  );
}

export function PlatformIcon({ id, className = 'w-4 h-4' }: { id: ContentPlatformId; className?: string }) {
  const Icon = ICONS[id];
  return <Icon className={className} />;
}

/* --------------------------------- badges ---------------------------------- */

export function WireframeBadge({ children = 'Wireframe' }: { children?: ReactNode }) {
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider"
      style={{
        color: 'var(--text-tertiary)',
        border: '1px dashed var(--border-strong)',
        background: 'transparent',
      }}
    >
      {children}
    </span>
  );
}

export function StatusPill({ platform }: { platform: ContentPlatform }) {
  const tone =
    platform.status === 'tracked'
      ? { color: 'var(--positive)', bg: 'var(--positive-dim)' }
      : platform.status === 'manual'
        ? { color: 'var(--warning)', bg: 'var(--warning-dim)' }
        : platform.status === 'deferred'
          ? { color: 'var(--text-disabled)', bg: 'rgba(255,255,255,0.03)' }
          : { color: 'var(--text-tertiary)', bg: 'rgba(255,255,255,0.04)' };
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium"
      style={{ color: tone.color, background: tone.bg }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'currentColor' }} />
      {STATUS_LABEL[platform.status]}
    </span>
  );
}

/* --------------------------------- layout ---------------------------------- */

export function Panel({
  title,
  icon,
  action,
  children,
  className = '',
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card !p-0 ${className}`}>
      <div className="card-header">
        {icon && <div className="card-header-icon">{icon}</div>}
        <h3 className="card-title">{title}</h3>
        <div className="ml-auto flex items-center gap-2">{action}</div>
      </div>
      <div className="p-4 md:p-5">{children}</div>
    </section>
  );
}

/** Dashed placeholder block standing in for a chart, image, or list. */
export function Placeholder({
  label,
  height = 180,
  className = '',
}: {
  label: string;
  height?: number | string;
  className?: string;
}) {
  return (
    <div
      className={`flex items-center justify-center rounded-xl text-[11px] font-medium text-center px-4 ${className}`}
      style={{
        height,
        color: 'var(--text-tertiary)',
        border: '1px dashed var(--border-strong)',
        background:
          'repeating-linear-gradient(135deg, rgba(255,255,255,0.015) 0 8px, transparent 8px 16px)',
      }}
    >
      {label}
    </div>
  );
}

export function MetricTile({ label, hint, accent }: { label: string; hint?: string; accent?: string }) {
  return (
    <div
      className="rounded-xl p-4 flex flex-col gap-1.5"
      style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}
    >
      <span className="metric-label">{label}</span>
      <span className="metric-value" style={{ color: 'var(--text-disabled)' }}>
        —
      </span>
      <span className="text-[11px]" style={{ color: accent ?? 'var(--text-tertiary)' }}>
        {hint ?? 'Awaiting connection'}
      </span>
    </div>
  );
}

/** Grey text bar standing in for copy that doesn't exist yet. */
export function TextLine({ width = '100%', className = '' }: { width?: string; className?: string }) {
  return (
    <div
      className={`h-2.5 rounded-full ${className}`}
      style={{ width, background: 'rgba(255,255,255,0.06)' }}
    />
  );
}

export function GhostButton({ children, disabled = true }: { children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
      style={{
        color: disabled ? 'var(--text-tertiary)' : 'var(--text-primary)',
        border: '1px solid var(--border-default)',
        background: 'transparent',
        cursor: disabled ? 'not-allowed' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}
