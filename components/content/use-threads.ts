'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ThreadsStatus } from '@/app/api/content/threads/status/route';
import type { ThreadsDaily, ThreadsMediaRecord } from '@/lib/db/content-threads';
import type { ThreadsSummary } from '@/lib/content/threads-metrics';

/* ------------------------------- status ---------------------------------- */

export interface UseThreadsStatus {
  status: ThreadsStatus | null;
  loading: boolean;
  syncing: boolean;
  syncMessage: string | null;
  refresh: () => Promise<void>;
  syncNow: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

export function useThreadsStatus(): UseThreadsStatus {
  const [status, setStatus] = useState<ThreadsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/threads/status?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setStatus((await res.json()) as ThreadsStatus & { success: boolean });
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
      const res = await fetch('/api/content/threads/sync', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; mediaUpdated?: number; daysUpdated?: string[] };
      if (json.success) {
        setSyncMessage(`Synced ${json.daysUpdated?.length ?? 0} day${json.daysUpdated?.length === 1 ? '' : 's'} · ${json.mediaUpdated ?? 0} posts`);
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
    await fetch('/api/content/threads/status', { method: 'DELETE' });
    setSyncMessage(null);
    await refresh();
  }, [refresh]);

  return { status, loading, syncing, syncMessage, refresh, syncNow, disconnect };
}

/* ------------------------------- metrics --------------------------------- */

export interface ThreadsMetricsPayload {
  connected: boolean;
  needsReconnect?: boolean;
  account?: { username: string; name: string; profilePictureUrl: string | null };
  lastSyncAt?: string | null;
  lastSyncWarnings?: string[];
  daily: ThreadsDaily[];
  media: ThreadsMediaRecord[];
  summary: ThreadsSummary | null;
}

export interface UseThreadsMetrics {
  data: ThreadsMetricsPayload | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useThreadsMetrics(days = 30): UseThreadsMetrics {
  const [data, setData] = useState<ThreadsMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/threads/metrics?days=${days}&_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as ThreadsMetricsPayload);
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
