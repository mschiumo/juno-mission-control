'use client';

import { useCallback, useEffect, useState } from 'react';
import type { TikTokStatus } from '@/app/api/content/tiktok/status/route';
import type { TikTokAccount, TikTokDaily, TikTokVideoRecord } from '@/lib/db/content-tiktok';
import type { TikTokSummary } from '@/lib/content/tiktok-metrics';

/* ------------------------------- status ---------------------------------- */

export interface UseTikTokStatus {
  status: TikTokStatus | null;
  loading: boolean;
  syncing: boolean;
  syncMessage: string | null;
  refresh: () => Promise<void>;
  syncNow: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

export function useTikTokStatus(): UseTikTokStatus {
  const [status, setStatus] = useState<TikTokStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/tiktok/status?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setStatus((await res.json()) as TikTokStatus & { success: boolean });
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/content/tiktok/sync', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; videosUpdated?: number };
      if (json.success) {
        setSyncMessage(`Synced · ${json.videosUpdated ?? 0} videos · today's snapshot saved`);
        return true;
      }
      setSyncMessage(json.error ?? 'Sync failed');
      return false;
    } catch {
      setSyncMessage('Sync failed');
      return false;
    } finally {
      setSyncing(false);
      await refresh();
    }
  }, [refresh]);

  const disconnect = useCallback(async () => {
    await fetch('/api/content/tiktok/status', { method: 'DELETE' });
    setSyncMessage(null);
    await refresh();
  }, [refresh]);

  return { status, loading, syncing, syncMessage, refresh, syncNow, disconnect };
}

/* ------------------------------- metrics --------------------------------- */

export interface TikTokMetricsPayload {
  connected: boolean;
  needsReconnect?: boolean;
  account?: TikTokAccount;
  lastSyncAt?: string | null;
  lastSyncWarnings?: string[];
  daily: TikTokDaily[];
  videos: TikTokVideoRecord[];
  summary: TikTokSummary | null;
}

export interface UseTikTokMetrics {
  data: TikTokMetricsPayload | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useTikTokMetrics(days = 30): UseTikTokMetrics {
  const [data, setData] = useState<TikTokMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/tiktok/metrics?days=${days}&_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as TikTokMetricsPayload);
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
