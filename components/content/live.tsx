'use client';

/**
 * Shared building blocks for the *live* parts of the Content tab (as opposed
 * to the wireframe pieces in ./wireframe.tsx): a metric tile with a delta,
 * and a daily area chart. Every platform renders its own instance of these:
 * the chart never mixes series from two networks.
 */

import { useMemo, type ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';
import { PLATFORM_BY_ID, type ContentPlatformId } from '@/lib/content/platforms';
import { formatCompact } from '@/lib/content/instagram-metrics';
import { PlatformIcon } from './wireframe';
import { shortDate } from './use-instagram';

export function LiveTile({
  label,
  value,
  delta,
  deltaLabel,
  absolute = false,
  platform,
}: {
  label: string;
  value: string;
  delta: number | null;
  deltaLabel: string;
  /** Show the delta as a signed count instead of a percentage. */
  absolute?: boolean;
  /** When set, the tile carries that platform's mark so a mixed row stays legible. */
  platform?: ContentPlatformId;
}) {
  const up = delta !== null && delta > 0;
  const down = delta !== null && delta < 0;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  const color = up ? 'var(--positive)' : down ? 'var(--negative)' : 'var(--text-tertiary)';
  const p = platform ? PLATFORM_BY_ID[platform] : null;
  return (
    <div className="rounded-xl p-4 flex flex-col gap-1.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}>
      <span className="metric-label flex items-center gap-1.5">
        {p && (
          <span className="w-4 h-4 rounded flex items-center justify-center" style={{ background: `${p.color}22`, color: p.color }}>
            <PlatformIcon id={p.id} className="w-2.5 h-2.5" />
          </span>
        )}
        {label}
      </span>
      <span className="metric-value">{value}</span>
      <span className="text-[11px] inline-flex items-center gap-1" style={{ color }}>
        <Icon className="w-3 h-3" />
        {delta === null ? '—' : absolute ? `${delta > 0 ? '+' : ''}${formatCompact(delta)}` : `${delta > 0 ? '+' : ''}${delta.toFixed(0)}%`}
        <span style={{ color: 'var(--text-tertiary)' }}>· {deltaLabel}</span>
      </span>
    </div>
  );
}

/** A small header above a platform's block in the all-platforms views. */
export function PlatformStripHeader({ id, note, action }: { id: ContentPlatformId; note?: string; action?: ReactNode }) {
  const p = PLATFORM_BY_ID[id];
  return (
    <div className="flex items-center gap-2 mb-2">
      <span className="w-5 h-5 rounded-md flex items-center justify-center" style={{ background: `${p.color}1f`, color: p.color }}>
        <PlatformIcon id={p.id} className="w-3 h-3" />
      </span>
      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{p.label}</span>
      {note && <span className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>{note}</span>}
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  /** Fill opacity at the top of the gradient. */
  fill?: number;
  strokeWidth?: number;
}

export interface DailyRow {
  date: string;
  [key: string]: number | string;
}

export function DailyAreaChart({
  rows,
  series,
  height = 260,
  emptyNote = 'No daily data yet.',
  gradientPrefix,
}: {
  rows: DailyRow[];
  series: ChartSeries[];
  height?: number;
  emptyNote?: string;
  /** Unique per chart instance so two charts on one page don't share SVG gradient ids. */
  gradientPrefix: string;
}) {
  const data = useMemo(() => [...rows].sort((a, b) => a.date.localeCompare(b.date)).map((r) => ({ ...r, label: shortDate(r.date) })), [rows]);
  const labelFor = (key: string) => series.find((s) => s.key === key)?.label ?? key;

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center rounded-xl text-[11px] text-center px-4" style={{ height, color: 'var(--text-tertiary)', border: '1px dashed var(--border-strong)' }}>
        {emptyNote}
      </div>
    );
  }

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`${gradientPrefix}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={s.fill ?? 0.3} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: '#4A5568', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis tick={{ fill: '#4A5568', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => formatCompact(Number(v))} allowDecimals={false} />
          <Tooltip
            contentStyle={{ background: '#0f1520', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10, fontSize: 12 }}
            labelStyle={{ color: '#7E8CA0' }}
            formatter={(value, name) => [formatCompact(Number(value)), labelFor(String(name))]}
          />
          {series.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={s.strokeWidth ?? 2} fill={`url(#${gradientPrefix}-${s.key})`} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ChartLegend({ series, windowFrom, windowTo }: { series: ChartSeries[]; windowFrom?: string | null; windowTo?: string | null }) {
  return (
    <div className="mt-3 flex items-center gap-4 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
      {series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: s.color }} /> {s.label}</span>
      ))}
      {windowFrom && windowTo && <span className="ml-auto" style={{ color: 'var(--text-tertiary)' }}>7d window {shortDate(windowFrom)} – {shortDate(windowTo)}</span>}
    </div>
  );
}

/**
 * A headline tile for the all-platforms Overview: one total over comparable
 * measures, with the per-platform split spelled out underneath so no number
 * loses its context.
 */
export function SummaryTile({
  label,
  value,
  delta,
  deltaLabel,
  absolute = false,
  parts,
}: {
  label: string;
  value: string;
  delta: number | null;
  deltaLabel: string;
  absolute?: boolean;
  parts: { id: ContentPlatformId; value: number; measure: string }[];
}) {
  const up = delta !== null && delta > 0;
  const down = delta !== null && delta < 0;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  const color = up ? 'var(--positive)' : down ? 'var(--negative)' : 'var(--text-tertiary)';
  return (
    <div className="rounded-xl p-4 flex flex-col gap-1.5" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)' }}>
      <span className="metric-label">{label}</span>
      <span className="metric-value">{value}</span>
      <span className="text-[11px] inline-flex items-center gap-1" style={{ color }}>
        <Icon className="w-3 h-3" />
        {delta === null ? '—' : absolute ? `${delta > 0 ? '+' : ''}${formatCompact(delta)}` : `${delta > 0 ? '+' : ''}${delta.toFixed(0)}%`}
        <span style={{ color: 'var(--text-tertiary)' }}>· {deltaLabel}</span>
      </span>
      <div className="mt-1.5 pt-2 flex flex-wrap gap-x-3 gap-y-1" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        {parts.map((part) => {
          const p = PLATFORM_BY_ID[part.id];
          return (
            <span key={part.id} className="inline-flex items-center gap-1 text-[10.5px]" title={`${p.label} ${part.measure}`} style={{ color: 'var(--text-secondary)' }}>
              <span className="w-3.5 h-3.5 rounded flex items-center justify-center" style={{ background: `${p.color}22`, color: p.color }}>
                <PlatformIcon id={p.id} className="w-2 h-2" />
              </span>
              <span className="font-mono">{formatCompact(part.value)}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
