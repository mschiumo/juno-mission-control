'use client';

import { useCallback, useEffect, useState } from 'react';
import type { InstagramStatus } from '@/app/api/content/instagram/status/route';
import type { InstagramDaily, InstagramMediaRecord } from '@/lib/db/content-instagram';
import type { InstagramSummary } from '@/lib/content/instagram-metrics';

/* ------------------------------- status ---------------------------------- */

export interface UseInstagramStatus {
  status: InstagramStatus | null;
  loading: boolean;
  syncing: boolean;
  syncMessage: string | null;
  refresh: () => Promise<void>;
  syncNow: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

export function useInstagramStatus(): UseInstagramStatus {
  const [status, setStatus] = useState<InstagramStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/instagram/status?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as InstagramStatus & { success: boolean };
      setStatus(json);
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
      const res = await fetch('/api/content/instagram/sync', { method: 'POST' });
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
    await fetch('/api/content/instagram/status', { method: 'DELETE' });
    setSyncMessage(null);
    await refresh();
  }, [refresh]);

  return { status, loading, syncing, syncMessage, refresh, syncNow, disconnect };
}

/* ------------------------------- metrics --------------------------------- */

export interface InstagramMetricsPayload {
  connected: boolean;
  needsReconnect?: boolean;
  account?: { username: string; name: string; profilePictureUrl: string | null };
  lastSyncAt?: string | null;
  lastSyncWarnings?: string[];
  daily: InstagramDaily[];
  media: InstagramMediaRecord[];
  summary: InstagramSummary | null;
}

export interface UseInstagramMetrics {
  data: InstagramMetricsPayload | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useInstagramMetrics(days = 30, enabled = true): UseInstagramMetrics {
  const [data, setData] = useState<InstagramMetricsPayload | null>(null);
  const [loading, setLoading] = useState(enabled);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await fetch(`/api/content/instagram/metrics?days=${days}&_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as InstagramMetricsPayload);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [days, enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, loading, refresh };
}

/** "Dec 21" from a YYYY-MM-DD key, parsed as calendar fields (never through a
 *  timeZone override — see the viewer-east-of-ET bug). */
export function shortDate(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return key;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
