'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PostingCheckResult } from '@/lib/content/posting-sync';
import type { PostingPlatformId } from '@/lib/content/posting';

export interface UsePosting {
  data: PostingCheckResult | null;
  loading: boolean;
  checking: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Re-read every platform, then judge today. */
  checkNow: () => Promise<void>;
  setRequired: (required: PostingPlatformId[]) => Promise<void>;
}

export function usePosting(): UsePosting {
  const [data, setData] = useState<PostingCheckResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(async (res: Response) => {
    const json = (await res.json().catch(() => ({}))) as Partial<PostingCheckResult> & { success?: boolean; error?: string };
    if (!res.ok || !json.success || !json.today) {
      setError(json.error ?? 'Posting check failed');
      return;
    }
    setError(null);
    setData(json as PostingCheckResult);
  }, []);

  const refresh = useCallback(async () => {
    try {
      await apply(await fetch(`/api/content/posting?_t=${Date.now()}`, { cache: 'no-store' }));
    } catch {
      setError('Posting check failed');
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const checkNow = useCallback(async () => {
    setChecking(true);
    try {
      await apply(await fetch('/api/content/posting', { method: 'POST' }));
    } catch {
      setError('Posting check failed');
    } finally {
      setChecking(false);
    }
  }, [apply]);

  const setRequired = useCallback(async (required: PostingPlatformId[]) => {
    try {
      await apply(
        await fetch('/api/content/posting', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ required }),
        }),
      );
    } catch {
      setError('Could not save posting settings');
    }
  }, [apply]);

  return { data, loading, checking, error, refresh, checkNow, setRequired };
}
