import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { getLiveQuota, LiveQuota } from '../api/streams';

// Shared query key → the quota is fetched once and cached across the Go Live tab,
// the Dashboard Stage, and the Broadcaster. Exported so a stream-end can refresh
// the numbers: queryClient.invalidateQueries({ queryKey: LIVE_QUOTA_QUERY_KEY }).
export const LIVE_QUOTA_QUERY_KEY = ['liveQuota'] as const;

// Fail OPEN while loading / erroring (e.g. a Render cold start): assume a full
// allowance so the UI never wrongly blocks the seller. The createStream server
// gate is the real enforcement — it returns 403 if they are actually over — so a
// missed fetch only means the "X left" numbers and the pre-emptive greying show
// a beat late, never that an over-quota seller slips through.
const FULL_ALLOWANCE: LiveQuota = {
  dailyLimit: 3600,
  monthlyDayLimit: 11,
  usedSecondsToday: 0,
  remainingSecondsToday: 3600,
  daysUsedThisMonth: 0,
  daysRemaining: 11,
  streamedTodayAlready: false,
  canGoLive: true,
  blockReason: null,
  dailyResetAt: '',
  monthlyResetAt: '',
  tz: 'Asia/Kolkata',
};

export interface UseLiveQuota {
  quota: LiveQuota;
  /** True until the first successful fetch — UI can hide "X left" while loading. */
  isLoading: boolean;
  /** Refetch now (e.g. right after a stream ends, to update the counters). */
  refetch: () => void;
}

/**
 * The seller's live-streaming quota (GET /api/streams/quota). Powers the
 * "Lives left" chips on Go Live / Dashboard and the Broadcaster countdown.
 *
 * Refreshes on app foreground (native), window focus (web) and reconnect so the
 * numbers stay current without an app restart; invalidate LIVE_QUOTA_QUERY_KEY
 * after ending a stream to reflect the airtime just spent.
 */
export function useLiveQuota(): UseLiveQuota {
  const { data, refetch } = useQuery({
    queryKey: LIVE_QUOTA_QUERY_KEY,
    queryFn: getLiveQuota,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // While blocked, keep asking: the allowance resets at midnight or on the 1st,
    // and a seller can sit on this screen across either.
    refetchInterval: (query) => (query.state.data?.canGoLive === false ? 60_000 : false),
  });

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refetch();
    });
    return () => sub.remove();
  }, [refetch]);

  // data === undefined only before the first fetch resolves → show the fail-open
  // default and let callers treat it as "still loading".
  return { quota: data ?? FULL_ALLOWANCE, isLoading: data === undefined, refetch };
}
