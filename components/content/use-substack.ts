'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SubstackStatus } from '@/app/api/content/substack/status/route';

export interface UseSubstackStatus {
  status: SubstackStatus | null;
  loading: boolean;
  busy: boolean;
  message: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  connect: (url: string) => Promise<boolean>;
  syncNow: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

export function useSubstackStatus(): UseSubstackStatus {
  const [status, setStatus] = useState<SubstackStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/substack/status?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setStatus((await res.json()) as SubstackStatus & { success: boolean });
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const connect = useCallback(async (url: string) => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/content/substack/status', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; postCount?: number; title?: string | null };
      if (json.success) {
        setMessage(`Linked${json.title ? ` “${json.title}”` : ''} · ${json.postCount ?? 0} posts in the feed`);
        return true;
      }
      setError(json.error ?? 'Could not link that publication');
      return false;
    } catch {
      setError('Could not link that publication');
      return false;
    } finally {
      setBusy(false);
      await refresh();
    }
  }, [refresh]);

  const syncNow = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/content/substack/sync', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; postsUpdated?: number; notesUpdated?: number; warning?: string };
      if (json.success) {
        setMessage(`Feed read · ${json.postsUpdated ?? 0} posts · ${json.notesUpdated ?? 0} notes${json.warning ? ` · ${json.warning}` : ''}`);
        return true;
      }
      setError(json.error ?? 'Sync failed');
      return false;
    } catch {
      setError('Sync failed');
      return false;
    } finally {
      setBusy(false);
      await refresh();
    }
  }, [refresh]);

  const disconnect = useCallback(async () => {
    await fetch('/api/content/substack/status', { method: 'DELETE' });
    setMessage(null);
    setError(null);
    await refresh();
  }, [refresh]);

  return { status, loading, busy, message, error, refresh, connect, syncNow, disconnect };
}
