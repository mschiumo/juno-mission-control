'use client';

import { useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PLATFORM_BY_ID } from '@/lib/content/platforms';
import { formatCompact } from '@/lib/content/instagram-metrics';
import type { InstagramDaily } from '@/lib/db/content-instagram';
import { shortDate } from './use-instagram';

const IG = PLATFORM_BY_ID.instagram;
const REACH_COLOR = '#FF8C38';

/**
 * Daily views + reach for Instagram. Shared by the Instagram-scoped overview
 * and the all-platforms overview, so both read the same series the same way.
 */
export default function InstagramReachChart({ daily, height = 260, emptyNote }: { daily: InstagramDaily[]; height?: number; emptyNote?: string }) {
  const data = useMemo(
    () =>
      daily
        .filter((r) => typeof r.views === 'number' || typeof r.reach === 'number')
        .map((r) => ({ date: r.date, label: shortDate(r.date), views: r.views ?? 0, reach: r.reach ?? 0 })),
    [daily],
  );

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center rounded-xl text-[11px] text-center px-4" style={{ height, color: 'var(--text-tertiary)', border: '1px dashed var(--border-strong)' }}>
        {emptyNote ?? 'Daily insights appear after the first full day of data (Meta reports a day up to 48h late).'}
      </div>
    );
  }

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="igViews" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={IG.color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={IG.color} stopOpacity={0} />
            </linearGradient>
            <linearGradient id="igReach" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={REACH_COLOR} stopOpacity={0.25} />
              <stop offset="100%" stopColor={REACH_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: '#4A5568', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis tick={{ fill: '#4A5568', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => formatCompact(Number(v))} />
          <Tooltip
            contentStyle={{ background: '#0f1520', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10, fontSize: 12 }}
            labelStyle={{ color: '#7E8CA0' }}
            formatter={(value, name) => [formatCompact(Number(value)), name === 'views' ? 'Views' : 'Reach']}
          />
          <Area type="monotone" dataKey="views" stroke={IG.color} strokeWidth={2} fill="url(#igViews)" />
          <Area type="monotone" dataKey="reach" stroke={REACH_COLOR} strokeWidth={1.5} fill="url(#igReach)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function InstagramChartLegend({ windowFrom, windowTo }: { windowFrom?: string | null; windowTo?: string | null }) {
  return (
    <div className="mt-3 flex items-center gap-4 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
      <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: IG.color }} /> Views</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: REACH_COLOR }} /> Reach</span>
      {windowFrom && windowTo && <span className="ml-auto" style={{ color: 'var(--text-tertiary)' }}>7d window {shortDate(windowFrom)} – {shortDate(windowTo)}</span>}
    </div>
  );
}
