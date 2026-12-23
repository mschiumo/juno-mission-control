'use client';

import { useCallback, useEffect, useState } from 'react';
import type { UsageDay } from '@/lib/db/usage-analytics';
import type { MjswritesSummary } from '@/lib/content/mjswrites-metrics';

export interface MjswritesMetricsPayload {
  tracked: boolean;
  generatedAt: string;
  lastEventAt: string | null;
  days: UsageDay[];
  topPages: { page: string; views: number }[];
  topReferrers: { referrer: string; views: number }[];
  summary: MjswritesSummary;
}

export interface UseMjswritesMetrics {
  data: MjswritesMetricsPayload | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** The blog's traffic, as the Analytics tab counts it (owner excluded). */
export function useMjswritesMetrics(days = 30): UseMjswritesMetrics {
  const [data, setData] = useState<MjswritesMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/mjswrites/metrics?days=${days}&_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as MjswritesMetricsPayload);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, loading, refresh };
}
