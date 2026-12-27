/**
 * api/streams.ts — Frontend streaming endpoints.
 *
 * Owned by the Streaming track (screens/Live/, hooks/).
 */
import apiClient from './client';
import type { ReportReason } from './videos';

// ── Create stream ──────────────────────────────────────────────────────────

export interface CreateStreamRequest {
  title: string;
  storeId?: string;
  category?: string;
  /** Product ids to feature on the stream — surfaced to viewers via getStream(). */
  productIds?: string[];
  /** Cover thumbnail URL — shown on the live / Videos cards buyers browse. */
  thumbnail?: string;
}

export interface CreateStreamResponse {
  /** MongoDB _id of the new Stream document */
  streamId: string;
  /** Mux RTMP(S) ingest URL — broadcaster pushes to `${rtmpUrl}/${streamKey}` (M3). */
  rtmpUrl: string;
  /** Mux stream key (RTMP ingest secret — broadcaster only). */
  streamKey: string;
  /** Mux public playback id + HLS URL for viewers. */
  playbackId: string;
  playbackUrl: string;
  /** Seller's remaining live seconds for today — seeds the Broadcaster countdown
   *  so it needs no extra fetch. Optional: older backends omit it. */
  remainingSecondsToday?: number;
  /** The daily airtime cap in seconds (default 3600), for the countdown display. */
  dailyLimitSeconds?: number;
}

/**
 * POST /api/streams
 * Creates a Mux live stream, saves a Stream doc, returns broadcaster credentials.
 * Called from GoLiveModal when the seller taps "Go Live Now".
 */
export async function createStream(
  payload: CreateStreamRequest,
): Promise<CreateStreamResponse> {
  const res = await apiClient.post('/api/streams', payload);
  // Backend shape is { status, data: {...} } and the axios interceptor returns
  // the FULL response, so the credentials live at res.data.data — NOT res.data
  // (that's the wrapper; returning it left rtmpUrl/streamKey/streamId undefined
  // and the broadcaster could never start). See api-response-shape-wrapper.
  return (res.data?.data ?? res.data) as CreateStreamResponse;
}

// ── End stream ─────────────────────────────────────────────────────────────

/**
 * POST /api/streams/:id/end
 * Marks the stream as ended and emits stream_ended to all viewers.
 * Called from BroadcasterScreen when the seller taps "End Stream".
 */
export async function endStream(streamId: string): Promise<void> {
  await apiClient.post(`/api/streams/${streamId}/end`);
}

/** Why a stream ended (backend streamModel.endReason). */
export type StreamEndReason = 'seller' | 'limit' | 'disconnected' | 'replaced' | 'refused' | 'aborted';

/** What the server says about a broadcast once its RTMP session connects. */
export interface StreamLiveState {
  /** 'ended' means the server closed it — the stream key no longer works. */
  status?: 'idle' | 'live' | 'ended';
  endReason?: StreamEndReason;
  /** Seconds the server will let this broadcast keep running. */
  remainingSecondsToday?: number;
}

/** Broadcaster's RTMP session connected → flip the stream idle → live. */
export async function markStreamLive(streamId: string): Promise<StreamLiveState> {
  const res = await apiClient.post(`/api/streams/${streamId}/live`);
  return (res.data?.data ?? {}) as StreamLiveState;
}

/** Never went live (RTMP failed / backed out) → delete it so it isn't saved. */
export async function abortStream(streamId: string): Promise<void> {
  await apiClient.post(`/api/streams/${streamId}/abort`);
}

/**
 * PATCH /api/streams/:id/products
 * Broadcaster updates the featured product set on a live stream — persists the
 * new set and broadcasts it to viewers (stream_products_updated). Returns the
 * new populated product list. Owner-only.
 */
export async function updateStreamProducts(
  streamId: string,
  productIds: string[],
): Promise<StreamProductLite[]> {
  const res = await apiClient.patch(`/api/streams/${streamId}/products`, { productIds });
  return (res.data?.data?.products ?? res.data?.products ?? []) as StreamProductLite[];
}

// ── Viewer token ───────────────────────────────────────────────────────────

export interface ViewerTokenResponse {
  /** Mux public playback id + HLS URL (no per-viewer token needed). */
  playbackId: string;
  playbackUrl: string;
}

/**
 * POST /api/streams/:id/viewer-token
 * Returns a Daily.co viewer token for an active stream.
 * Called on mount in ViewerScreen before joining the Daily.co call.
 */
export async function getViewerToken(streamId: string): Promise<ViewerTokenResponse> {
  const res = await apiClient.post<ViewerTokenResponse>(`/api/streams/${streamId}/viewer-token`);
  return res.data;
}

// ── Stream detail (store + featured products) ──────────────────────────────

export interface StreamProductLite {
  _id: string;
  name: string;
  price: number;
  mrp?: number;
  imageUrl?: string;
  images?: string[];
  /** Category label — powers the "See all" sheet's filter chips. */
  category?: string;
}

export interface StreamStoreLite {
  _id: string;
  name: string;
  shortName?: string;
  logoUrl?: string;
}

export interface StreamDetail {
  _id: string;
  title: string;
  status: 'idle' | 'live' | 'ended';
  endReason?: StreamEndReason;
  viewerCount: number;
  /** The broadcaster's user id — powers "Block this seller" in the live viewer. */
  ownerId?: string;
  storeId: StreamStoreLite | string;
  products: StreamProductLite[];
  /** The product the broadcaster is currently spotlighting ("Show"), or null. */
  currentProductId?: string | null;
  /** The broadcaster's currently pinned chat message (null/absent when none). */
  pinnedMessage?: {
    text: string;
    userName?: string | null;
    avatarUrl?: string | null;
    isAuthor?: boolean;
  } | null;
  /** Mux public playback id — build the HLS URL `https://stream.mux.com/{id}.m3u8`. */
  muxPlaybackId?: string;
}

/**
 * GET /api/streams/:id
 * Public. Used by ViewerScreen to render the store header (tap → store
 * profile) and the Featured Products bar. Best-effort — a failure just means
 * those two pieces stay hidden; the video/chat/hearts still work.
 */
export async function getStream(streamId: string): Promise<StreamDetail | null> {
  try {
    const res = await apiClient.get(`/api/streams/${streamId}`);
    return res.data?.data?.stream ?? res.data?.stream ?? null;
  } catch {
    return null;
  }
}

// ── Report a live stream ────────────────────────────────────────────────────

/**
 * POST /api/streams/:id/reports
 * Viewer reports a live stream (reason + optional note). Idempotent per
 * (stream, reporter) server-side. Reuses the clip report reasons.
 */
export async function reportStream(streamId: string, reason: ReportReason, note?: string): Promise<void> {
  await apiClient.post(`/api/streams/${streamId}/reports`, { reason, note });
}

// ── My streams (history) ────────────────────────────────────────────────────

export interface StreamSummary {
  _id: string;
  title: string;
  status: 'idle' | 'live' | 'ended';
  /** Live gauge (drifts to ~0 as the audience leaves) — not a "how many watched" figure. */
  viewerCount: number;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
  storeId?: StreamStoreLite | string;
  // ── Past-stream analytics (backend streamModel). Present on ended streams;
  //    older pre-instrumentation streams report 0. ──
  /** Time-weighted average concurrent viewers. */
  avgViewers?: number;
  /** Cumulative tune-ins (re-joins count) — the real "total views". */
  totalViews?: number;
  /** Highest concurrency reached. */
  peakViewers?: number;
  /** Leads generated: distinct buyers who messaged the store during the stream (+grace). */
  usersContacted?: number;
}

/**
 * GET /api/streams/mine
 * Authenticated — the seller's own streams (live + ended), newest first.
 * Powers the Dashboard "Recent Streams" and Go Live "Previous streams".
 * Best-effort — a failure just yields an empty list (the empty state shows).
 */
export async function getMyStreams(limit = 20): Promise<StreamSummary[]> {
  try {
    const res = await apiClient.get('/api/streams/mine', { params: { limit } });
    return res.data?.data?.streams ?? res.data?.streams ?? [];
  } catch {
    return [];
  }
}

/** Compact "21 Aug · 340 watched · 18:42" line for a past stream. */
export function formatStreamMeta(s: StreamSummary): string {
  const parts: string[] = [];
  const when = s.startedAt || s.createdAt;
  if (when) parts.push(new Date(when).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
  if (s.status === 'live') {
    parts.push('LIVE now');
  } else {
    if (typeof s.viewerCount === 'number') parts.push(`${s.viewerCount.toLocaleString('en-IN')} watched`);
    if (s.startedAt && s.endedAt) {
      const secs = Math.max(0, Math.round((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 1000));
      parts.push(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
    }
  }
  return parts.join(' · ');
}

// ── Go-live quota ────────────────────────────────────────────────────────────

/**
 * The seller's live-streaming quota (mirrors the backend computeQuota shape).
 * Drives the "Lives left" UI + the Broadcaster countdown. Seconds are airtime.
 */
export interface LiveQuota {
  /** Daily airtime cap in seconds (default 3600 = 1h). */
  dailyLimit: number;
  /** Distinct live-days allowed per calendar month (default 11). */
  monthlyDayLimit: number;
  usedSecondsToday: number;
  remainingSecondsToday: number;
  daysUsedThisMonth: number;
  daysRemaining: number;
  /** True once they've gone live today — extra streams today draw down the day's
   *  minutes but don't cost another of the monthly days. */
  streamedTodayAlready: boolean;
  canGoLive: boolean;
  blockReason: 'daily' | 'monthly' | null;
  /** ISO — next IST midnight / 1st-of-month, for "resets in …" copy. */
  dailyResetAt: string;
  monthlyResetAt: string;
  tz: string;
}

/**
 * GET /api/streams/quota
 * Authenticated — the caller's quota for today + this month. Throws on failure;
 * useLiveQuota() supplies the fail-open default (the server gate is the real
 * enforcement, so a missed fetch never lets a seller exceed).
 */
export async function getLiveQuota(): Promise<LiveQuota> {
  const res = await apiClient.get('/api/streams/quota');
  return (res.data?.data?.quota ?? res.data?.quota) as LiveQuota;
}
