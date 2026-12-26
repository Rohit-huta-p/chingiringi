import Stream from './streamModel.js';
import Store from '../stores/storeModel.js';
import Product from '../products/productModel.js';
import { Message } from '../chat/chatModel.js';
import * as mux from '../../services/muxVideo.js';
import StreamReport from './streamReportModel.js';
import VideoBlock from '../videos/videoBlockModel.js';
import { liveDisabled, liveGateMessage } from '../../services/featureGate.js';
import { getLiveQuota, quotaLimitMessage } from '../../services/liveQuota.js';

// Live video is Mux (RTMP ingest → HLS playback). The Mux helpers live in
// services/muxVideo.js and reuse the same Basic-auth token as the VOD provider.

// ── Past-stream analytics helpers ─────────────────────────────────────────────

// A buyer messaging the store within this window of a stream's end counts as a
// lead that stream generated (buyers often message right after it wraps).
const LEAD_GRACE_MS = 15 * 60 * 1000;

// Freeze the audience analytics when a stream ends: flush the final concurrency
// segment into viewerSeconds, then derive the time-weighted average + peak.
// Mutates the (non-lean) stream doc in place; caller saves.
const finalizeStreamMetrics = (stream) => {
  const endedAt = stream.endedAt || new Date();
  const startedAt = stream.startedAt || stream.createdAt || endedAt;
  const lastChange = stream.lastViewerChangeAt || startedAt;

  const segmentSecs = Math.max(0, (endedAt.getTime() - new Date(lastChange).getTime()) / 1000);
  stream.viewerSeconds = (stream.viewerSeconds || 0) + (stream.viewerCount || 0) * segmentSecs;

  const durationSecs = Math.max(1, (endedAt.getTime() - new Date(startedAt).getTime()) / 1000);
  stream.avgViewers = Math.round(stream.viewerSeconds / durationSecs);
  stream.peakViewers = Math.max(stream.peakViewers || 0, stream.viewerCount || 0);
  // NB: viewerCount (the live gauge) is left as-is, not zeroed — the shared
  // formatStreamMeta still reads it for older rows, and totalViews/avgViewers
  // are the authoritative post-stream figures now.
  stream.lastViewerChangeAt = endedAt;
};

// Enrich each (lean) stream with usersContacted = "leads generated": the count
// of DISTINCT buyers who messaged the store during that stream's live window
// [startedAt, endedAt + grace]. Messages carry no streamId, so we bucket buyer
// messages by window in JS after ONE aggregation for the whole page (a seller's
// streams rarely overlap in time, so each message lands in at most one window).
const attachLeadsGenerated = async (streams) => {
  for (const s of streams) s.usersContacted = 0; // default so the field is always present
  if (!streams.length) return;

  const storeIds = [
    ...new Map(
      streams.map((s) => {
        const id = s.storeId?._id || s.storeId;
        return [String(id), id];
      })
    ).values(),
  ];
  const minStart = new Date(Math.min(...streams.map((s) => new Date(s.startedAt || s.createdAt).getTime())));

  let rows = [];
  try {
    rows = await Message.aggregate([
      { $match: { senderRole: 'buyer', createdAt: { $gte: minStart } } },
      { $lookup: { from: 'conversations', localField: 'conversationId', foreignField: '_id', as: 'c' } },
      { $unwind: '$c' },
      { $match: { 'c.storeId': { $in: storeIds } } },
      { $project: { _id: 0, buyerId: '$c.buyerId', storeId: '$c.storeId', createdAt: 1 } },
    ]);
  } catch (err) {
    console.warn('[getMyStreams] leads aggregation failed:', err.message);
    return; // leave usersContacted at 0 rather than failing the whole list
  }

  for (const s of streams) {
    const storeId = String(s.storeId?._id || s.storeId);
    const start = new Date(s.startedAt || s.createdAt).getTime();
    const end = (s.endedAt ? new Date(s.endedAt).getTime() : Date.now()) + LEAD_GRACE_MS;
    const buyers = new Set();
    for (const r of rows) {
      if (String(r.storeId) !== storeId) continue;
      const t = new Date(r.createdAt).getTime();
      if (t >= start && t <= end) buyers.add(String(r.buyerId));
    }
    s.usersContacted = buyers.size;
  }
};

// ── Controllers ──────────────────────────────────────────────────────────────

/**
 * POST /api/streams
 * Broadcaster creates a new live stream room.
 * Requires: auth, store must be owned by user and verified.
 */
export const createStream = async (req, res) => {
  // Kill-switch: when the Mux plan lapses, refuse up front — before any store
  // lookup or the Mux createLiveStream call — so the seller sees the "upgrade
  // the Mux plan" message rather than a verification/provider error.
  if (liveDisabled()) { res.status(503); throw new Error(liveGateMessage()); }

  const { storeId, title = '', productIds, category, thumbnail } = req.body;

  if (!storeId) {
    res.status(400);
    throw new Error('storeId is required');
  }

  const store = await Store.findById(storeId);
  if (!store) {
    res.status(404);
    throw new Error('Store not found');
  }

  if (store.ownerId?.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('You do not own this store');
  }

  if (store.verificationStatus !== 'verified') {
    res.status(403);
    throw new Error(
      `Store must be verified before going live (current status: ${store.verificationStatus})`
    );
  }

  // Daily / monthly go-live quota (cost control). Derived from the seller's own
  // past streams (services/liveQuota.js) and checked before the billable Mux
  // createLiveStream call, so an over-quota seller never mints a live stream.
  const quota = await getLiveQuota(req.user._id);
  if (!quota.canGoLive) {
    res.status(403);
    throw new Error(quotaLimitMessage(quota));
  }

  // Create a Mux live stream (RTMP ingest + HLS playback). max_continuous_duration
  // caps this single ingest session at the seller's remaining daily seconds — a
  // best-effort provider-side backstop (it resets if the encoder reconnects; the
  // real enforcement is this gate on the next start + the client countdown).
  const live = await mux.createLiveStream({
    passthrough: String(store._id),
    // +60s grace so Mux's hard cut lands AFTER the client's own countdown ends the
    // stream cleanly — Mux is the backstop, not the primary cutoff. (Its cap also
    // resets on reconnect, so it stays best-effort regardless; see muxVideo.js.)
    maxContinuousDuration: quota.remainingSecondsToday + 60,
  });

  // Persist the stream doc
  // productIds (from GoLiveModal's "Feature Products" picker) — cap matches
  // the picker's own fetch limit (30) so a malformed payload can't grow this
  // unbounded.
  const stream = await Stream.create({
    storeId,
    ownerId:       req.user._id,
    muxStreamId:   live.id,
    muxPlaybackId: live.playbackId,
    muxStreamKey:  live.streamKey,
    title:         title.slice(0, 120),
    category:      (category || '').slice(0, 40),
    thumbnail:     thumbnail || '',
    status:        'idle', // flips to 'live' only when RTMP actually connects (markStreamLive)
    products:      Array.isArray(productIds) ? productIds.slice(0, 30) : [],
  });

  // NOTE: stream.status + store.isLive flip to live in markStreamLive, once the
  // broadcaster's RTMP session connects — so a failed/aborted attempt never
  // appears in the live feed or the seller's past streams.

  res.status(201).json({
    status: 'success',
    data: {
      streamId:    stream._id,
      // Go-live quota snapshot — seeds the Broadcaster countdown + any
      // "time left today" UI without a second round-trip.
      remainingSecondsToday: quota.remainingSecondsToday,
      dailyLimitSeconds:     quota.dailyLimit,
      // Broadcaster RTMP credentials — consumed by the native publisher (M3).
      rtmpUrl:     live.rtmpsUrl,
      streamKey:   live.streamKey,
      // Viewer playback.
      playbackId:  live.playbackId,
      playbackUrl: mux.livePlaybackUrl(live.playbackId),
    },
  });
};

/**
 * POST /api/streams/:id/viewer-token
 * Returns HLS playback info for an active stream. Mux public playback needs no
 * per-viewer token — kept at this path for the existing client call.
 */
export const viewerToken = async (req, res) => {
  const stream = await Stream.findById(req.params.id).lean();
  if (!stream) {
    res.status(404);
    throw new Error('Stream not found');
  }
  if (stream.status !== 'live') {
    res.status(400);
    throw new Error('Stream is not live');
  }

  res.status(200).json({
    status: 'success',
    data: {
      playbackId:  stream.muxPlaybackId,
      playbackUrl: mux.livePlaybackUrl(stream.muxPlaybackId),
    },
  });
};

/**
 * POST /api/streams/:id/end
 * Broadcaster ends the stream.
 */
export const endStream = async (req, res) => {
  const stream = await Stream.findById(req.params.id);
  if (!stream) {
    res.status(404);
    throw new Error('Stream not found');
  }

  if (stream.ownerId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('You do not own this stream');
  }

  stream.status  = 'ended';
  stream.endedAt = new Date();
  finalizeStreamMetrics(stream); // freeze avg/peak from the concurrency curve
  await stream.save();

  // Mark store offline
  await Store.findByIdAndUpdate(stream.storeId, { isLive: false });

  // Tell Mux the broadcast finished (finalizes the VOD recording). Best-effort.
  mux.completeLiveStream(stream.muxStreamId).catch(() => {});

  // Notify all viewers via Socket.io
  // Import `io` lazily to avoid circular dep at module load time
  try {
    const { io } = await import('../../server.js');
    io.of('/stream')
      .to(`stream:${stream._id}`)
      .emit('stream_ended', {
        streamId: stream._id.toString(),
        storeId:  stream.storeId.toString(),
      });
  } catch (err) {
    console.warn('[endStream] Could not emit stream_ended:', err.message);
  }

  res.status(200).json({ status: 'success', data: { ok: true } });
};

// @desc    Broadcaster updates the featured product set on their live stream —
//          the "Feature products" picker. Persists the new set and pushes it to
//          every viewer via Socket.io so their live shelves update in real time.
// @route   PATCH /api/streams/:id/products
// @access  Private (owner)
export const updateStreamProducts = async (req, res) => {
  const { productIds } = req.body;
  if (!Array.isArray(productIds)) {
    res.status(400);
    throw new Error('productIds must be an array');
  }

  const stream = await Stream.findById(req.params.id);
  if (!stream) {
    res.status(404);
    throw new Error('Stream not found');
  }
  if (stream.ownerId.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('You do not own this stream');
  }

  // Accept only products that belong to this stream's store (guards against a
  // client featuring foreign ids), preserving the seller's chosen order. Cap
  // matches createStream.
  const capped = productIds.slice(0, 30).map(String);
  const owned = new Set(
    (await Product.find({ _id: { $in: capped }, storeId: stream.storeId }).select('_id').lean())
      .map((p) => p._id.toString()),
  );
  stream.products = capped.filter((id) => owned.has(id));
  await stream.save();

  // Re-read populated (same projection as getStream) for the response + socket.
  const populated = await Stream.findById(stream._id)
    .populate('products', 'name price mrp imageUrl images category')
    .lean();
  const products = populated?.products ?? [];

  // Push the new featured set to every viewer in the room.
  try {
    const { io } = await import('../../server.js');
    io.of('/stream')
      .to(`stream:${stream._id}`)
      .emit('stream_products_updated', {
        streamId: stream._id.toString(),
        products,
      });
  } catch (err) {
    console.warn('[updateStreamProducts] Could not emit stream_products_updated:', err.message);
  }

  res.status(200).json({ status: 'success', data: { products } });
};

// @desc    Broadcaster confirms the RTMP session connected → flip idle → live.
//          Called from the app on onConnectionSuccess. Idempotent.
// @route   POST /api/streams/:id/live
// @access  Private (owner)
export const markStreamLive = async (req, res) => {
  const stream = await Stream.findById(req.params.id);
  if (!stream) { res.status(404); throw new Error('Stream not found'); }
  if (stream.ownerId.toString() !== req.user._id.toString()) {
    res.status(403); throw new Error('You do not own this stream');
  }
  if (stream.status === 'idle') {
    stream.status = 'live';
    stream.startedAt = new Date();
    await stream.save();
    await Store.findByIdAndUpdate(stream.storeId, { isLive: true });
  }
  res.status(200).json({ status: 'success', data: { ok: true } });
};

// @desc    Abort a stream that never went live (RTMP failed / seller backed out)
//          → delete it so it never lingers as a phantom or a past stream.
// @route   POST /api/streams/:id/abort
// @access  Private (owner)
export const abortStream = async (req, res) => {
  const stream = await Stream.findById(req.params.id);
  if (!stream) { res.status(200).json({ status: 'success', data: { ok: true } }); return; }
  if (stream.ownerId.toString() !== req.user._id.toString()) {
    res.status(403); throw new Error('You do not own this stream');
  }
  // Only a never-live stream is safe to delete; a live/ended one uses endStream.
  if (stream.status === 'idle') {
    mux.completeLiveStream(stream.muxStreamId).catch(() => {});
    await Stream.deleteOne({ _id: stream._id });
  }
  res.status(200).json({ status: 'success', data: { ok: true } });
};

// @desc    Mux live-stream webhook — confirms/cleans up stream status from the
//          real ingest lifecycle (active → live; idle → auto-end if the
//          broadcaster crashed / closed without pressing End). Complements the
//          app's markStreamLive; keeps DB state honest even if the app dies.
// @route   POST /api/webhooks/mux-live   (raw body — mounted before express.json)
// @access  Public (Mux; HMAC-verified)
export const muxLiveWebhook = async (req, res) => {
  if (!mux.verifyWebhook(req.body, req.headers)) {
    res.status(400);
    throw new Error('Invalid Mux webhook signature');
  }
  let payload = null;
  try { payload = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body)); } catch { /* ignore */ }
  const evt = mux.parseLiveWebhook(payload);
  if (!evt) { res.status(200).json({ received: true }); return; }

  const stream = await Stream.findOne({ muxStreamId: evt.muxStreamId });
  if (!stream) { res.status(200).json({ received: true }); return; }

  if (evt.state === 'live' && stream.status === 'idle') {
    // Ingest actually started — promote to live.
    stream.status = 'live';
    await stream.save();
    await Store.findByIdAndUpdate(stream.storeId, { isLive: true });
  } else if (evt.state === 'ended' && stream.status === 'live') {
    // Reconnect window elapsed with no ingest — the broadcaster is gone.
    stream.status = 'ended';
    stream.endedAt = new Date();
    finalizeStreamMetrics(stream); // freeze avg/peak even on an abrupt end
    await stream.save();
    await Store.findByIdAndUpdate(stream.storeId, { isLive: false });
    mux.completeLiveStream(stream.muxStreamId).catch(() => {});
    try {
      const { io } = await import('../../server.js');
      io.of('/stream').to(`stream:${stream._id}`).emit('stream_ended', {
        streamId: stream._id.toString(),
        storeId:  stream.storeId.toString(),
      });
    } catch { /* socket layer optional */ }
  }

  res.status(200).json({ received: true });
};

// Strip Mux secrets from any stream leaving a PUBLIC endpoint. `muxStreamKey`
// is the RTMP publish key — anyone holding it can hijack the broadcast — and
// `muxStreamId` is an internal Mux resource id; viewers only need
// `muxPlaybackId`. `ownerId` is kept (powers "Block seller" in the live viewer).
// Owner-only reads (getMyStreams) and the broadcaster's own createStream
// response are untouched — the broadcaster is entitled to their own key.
const publicStream = ({ muxStreamKey, muxStreamId, ...safe }) => safe;

/**
 * GET /api/streams/active
 * Public — returns live streams sorted by viewer count desc.
 */
export const getActiveStreams = async (req, res) => {
  // Signed-in viewers don't see streams from broadcasters they've blocked — the
  // same user→user VideoBlock as the clip feed, so blocking a seller in the live
  // viewer removes their future lives here too. Guests (no auth) → no filter.
  const filter = { status: 'live' };
  if (req.user?._id) {
    const blocks = await VideoBlock.find({ user: req.user._id }).select('blockedUser').lean();
    if (blocks.length) filter.ownerId = { $nin: blocks.map((b) => b.blockedUser) };
  }

  let streams = await Stream.find(filter)
    .populate('storeId', 'name shortName logoUrl category city')
    .sort({ viewerCount: -1 })
    .lean();

  // Reconcile against Mux — a stream is only truly live while Mux is receiving
  // ingest. End any whose ingest has stopped (broadcaster dropped or closed the
  // app without tapping End) so buyers don't see phantom lives. A short grace
  // window avoids ending a stream in the seconds before Mux registers ingest.
  const GRACE_MS = 45_000;
  const now = Date.now();
  const staleIds = [];
  await Promise.all(streams.map(async (s) => {
    if (!s.muxStreamId) return;
    const startedMs = new Date(s.startedAt || s.createdAt).getTime();
    if (now - startedMs < GRACE_MS) return; // too fresh — trust the DB
    const st = await mux.muxLiveStatus(s.muxStreamId);
    if (st && st !== 'active' && st !== 'connected') staleIds.push(s._id);
  }));
  if (staleIds.length) {
    const staleSet = new Set(staleIds.map(String));
    await Stream.updateMany({ _id: { $in: staleIds } }, { $set: { status: 'ended', endedAt: new Date() } });
    const staleStoreIds = streams
      .filter((s) => staleSet.has(String(s._id)))
      .map((s) => s.storeId?._id || s.storeId)
      .filter(Boolean);
    if (staleStoreIds.length) await Store.updateMany({ _id: { $in: staleStoreIds } }, { $set: { isLive: false } });
    streams = streams.filter((s) => !staleSet.has(String(s._id)));
  }

  res.status(200).json({ status: 'success', data: { streams: streams.map(publicStream) } });
};

/**
 * GET /api/streams/:id
 * Public — single stream with store + featured products populated.
 * Used by ViewerScreen for the store header (tap → store profile) and the
 * Featured Products bar.
 */
export const getStream = async (req, res) => {
  const stream = await Stream.findById(req.params.id)
    .populate('storeId', 'name shortName logoUrl')
    .populate('products', 'name price mrp imageUrl images category')
    .lean();

  if (!stream) {
    res.status(404);
    throw new Error('Stream not found');
  }

  res.status(200).json({ status: 'success', data: { stream: publicStream(stream) } });
};

/**
 * GET /api/streams/mine
 * Authenticated — the caller's own streams (live + ended), newest first.
 * Powers the seller Dashboard "Recent Streams" and Go Live "Previous streams".
 */
export const getMyStreams = async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);

  const streams = await Stream.find({ ownerId: req.user._id, status: { $ne: 'idle' } })
    .populate('storeId', 'name shortName logoUrl')
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  // Derive "leads generated" per stream (buyers who messaged during its window).
  await attachLeadsGenerated(streams);

  res.status(200).json({ status: 'success', data: { streams } });
};

/**
 * GET /api/streams/quota
 * Authenticated — the caller's live-streaming quota for today + this month.
 * Powers the "Lives left" UI (Go Live tab, Dashboard) and the Broadcaster
 * countdown. Single source of truth; createStream enforces the same numbers.
 */
export const getQuota = async (req, res) => {
  const quota = await getLiveQuota(req.user._id);
  res.status(200).json({ status: 'success', data: { quota } });
};

// ── Report a live stream ───────────────────────────────────────────────────
const STREAM_REPORT_REASONS = ['spam', 'inappropriate', 'violence', 'hate', 'misleading', 'copyright', 'other'];

/**
 * POST /api/streams/:id/reports
 * Authenticated viewer reports a live stream. Idempotent per (stream, reporter)
 * — the unique index swallows re-reports. `reportedUser` snapshots the
 * broadcaster so moderation can act on the person. Mirrors videoController's
 * reportVideo (same reasons + 11000 handling).
 */
export const reportStream = async (req, res) => {
  const reason = String(req.body?.reason || '');
  if (!STREAM_REPORT_REASONS.includes(reason)) { res.status(400); throw new Error('Pick a valid reason'); }
  const note = String(req.body?.note || '').trim().slice(0, 300);
  const stream = await Stream.findById(req.params.id).select('_id ownerId').lean();
  if (!stream) { res.status(404); throw new Error('Stream not found'); }
  try {
    await StreamReport.create({ stream: stream._id, reportedUser: stream.ownerId, reporter: req.user._id, reason, note });
  } catch (e) {
    if (e.code !== 11000) throw e; // 11000 = already reported by this user → fine
  }
  res.status(200).json({ status: 'success', data: { reported: true } });
};
