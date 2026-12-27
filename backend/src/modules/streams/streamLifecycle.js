import Stream from './streamModel.js';
import Store from '../stores/storeModel.js';
import * as mux from '../../services/muxVideo.js';
import { getLiveQuota } from '../../services/liveQuota.js';

// ── Stream lifecycle ─────────────────────────────────────────────────────────
// Every change to a stream's live state goes through here, so the Go Live quota
// and Mux can't drift apart. Callers: the stream controller, the Mux webhook,
// the /active feed cleanup and the timer (liveSweeper.js).
//
// Each change is a conditional update on the current status, so when two of
// those callers race only one of them wins.

// Don't judge a stream dead in its first seconds — Mux may not have registered
// the ingest yet.
const GRACE_MS = 45_000;

let closedListener = () => {};

/** server.js registers the Socket.io broadcast here. */
export const onStreamClosed = (fn) => { closedListener = fn; };

const announceClosed = (stream, reason) => {
  try {
    closedListener(stream, reason);
  } catch (err) {
    console.warn('[streams] could not announce stream end:', err.message);
  }
};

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

/** Stop a stream key working. False when Mux didn't confirm it. */
export async function disableKey(stream) {
  try {
    return await mux.disableLiveStream(stream.muxStreamId);
  } catch (err) {
    console.warn('[streams] could not disable Mux stream:', err.message);
    return false;
  }
}

/** What the broadcaster's app needs to know about a stream right now. */
const stateOf = (stream, now) => {
  if (!stream) return { status: 'ended' };
  if (stream.status === 'live' && stream.quotaCutoffAt) {
    const left = (new Date(stream.quotaCutoffAt).getTime() - now.getTime()) / 1000;
    return { status: 'live', remainingSecondsToday: Math.max(0, Math.round(left)) };
  }
  return { status: stream.status, ...(stream.endReason ? { endReason: stream.endReason } : {}) };
};

/**
 * End a stream. Safe to repeat: the first close wins and its endedAt is kept, so
 * a late End tap can't bill the time since. Always (re)disables the key.
 */
export async function closeStream(stream, { reason, endedAt = new Date() }) {
  const closed = await Stream.findOneAndUpdate(
    { _id: stream._id, status: { $ne: 'ended' } },
    { $set: { status: 'ended', endedAt, endReason: reason } },
    { returnDocument: 'after' },
  );
  await disableKey(stream);
  if (!closed) return null;

  try {
    finalizeStreamMetrics(closed);
    await closed.save();
  } catch (err) {
    // Analytics only — don't leave the store showing as live over it.
    console.warn('[streams] could not save stream metrics:', err.message);
  }

  // The seller may already be live on a newer stream; the store stays live then.
  if (!(await Stream.exists({ storeId: closed.storeId, status: 'live' }))) {
    await Store.findByIdAndUpdate(closed.storeId, { isLive: false });
  }
  announceClosed(closed, reason);
  return closed;
}

/**
 * idle → live: the only way a stream goes live, whether the app, the Mux webhook
 * or the timer noticed it. Re-checks the quota (last checked when the stream was
 * created), records when this broadcast has to stop, and ends the seller's other
 * live stream.
 *
 * Returns { status, endReason?, remainingSecondsToday? }.
 */
export async function activateStream(stream, now = new Date()) {
  if (stream.status !== 'idle') return stateOf(stream, now);

  // Use the limits in force when the stream was created, so every server sharing
  // this database (a laptop with test limits, say) decides the same way.
  const quota = await getLiveQuota(stream.ownerId, now, {
    dailyLimit: stream.quotaDailyLimit,
    monthlyDayLimit: stream.quotaMonthlyDayLimit,
  });

  if (!quota.canGoLive) {
    const refused = await Stream.findOneAndUpdate(
      { _id: stream._id, status: 'idle' },
      { $set: { status: 'ended', endedAt: now, endReason: 'refused' } },
      { returnDocument: 'after' },
    );
    if (!refused) return stateOf(await Stream.findById(stream._id), now);
    // The app ignores errors from POST /:id/live, so cut the broadcast here.
    await disableKey(refused);
    announceClosed(refused, 'refused');
    return { status: 'ended', endReason: 'refused' };
  }

  const live = await Stream.findOneAndUpdate(
    { _id: stream._id, status: 'idle' },
    {
      $set: {
        status: 'live',
        startedAt: now,
        quotaTracked: true,
        quotaCutoffAt: new Date(now.getTime() + quota.remainingSecondsToday * 1000),
      },
    },
    { returnDocument: 'after' },
  );
  if (!live) return stateOf(await Stream.findById(stream._id), now);

  // One live stream per seller: the newest wins. Only older ones are ended here, so
  // two streams activating at once can't end each other.
  const others = await Stream.find({
    ownerId: live.ownerId,
    status: 'live',
    _id: { $ne: live._id },
    startedAt: { $not: { $gt: now } },
  }).lean();
  await Promise.all(others.map((other) => closeStream(other, { reason: 'replaced', endedAt: now })));
  await Store.findByIdAndUpdate(live.storeId, { isLive: true });

  return stateOf(live, now);
}

/**
 * The seller backed out before the stream went live. Delete it, but only once
 * Mux has disabled the key. Otherwise keep it (hidden from history) so the key
 * is still recognised, and shut off, if anyone broadcasts on it.
 */
export async function discardStream(stream) {
  if (!stream.muxStreamId || (await disableKey(stream))) {
    const { deletedCount } = await Stream.deleteOne({ _id: stream._id, status: 'idle' });
    // The webhook or timer put it live while we were asking Mux: end it instead.
    if (!deletedCount) await closeStream(stream, { reason: 'seller' });
    return;
  }
  await Stream.findOneAndUpdate(
    { _id: stream._id, status: 'idle' },
    { $set: { status: 'ended', endedAt: new Date(), endReason: 'aborted' } },
  );
}

/** End a live stream that Mux says has stopped receiving video. Unknown → leave it. */
export async function closeIfStale(stream, now = new Date()) {
  if (!stream.muxStreamId) return false;
  const startedAt = new Date(stream.startedAt || stream.createdAt).getTime();
  if (now.getTime() - startedAt < GRACE_MS) return false;
  const status = await mux.muxLiveStatus(stream.muxStreamId);
  if (!status || status === 'active' || status === 'connected') return false;
  await closeStream(stream, { reason: 'disconnected', endedAt: now });
  return true;
}

/** Settle a seller's dead streams before reading their quota. */
export async function reconcileOwnerStreams(ownerId) {
  const live = await Stream.find({ ownerId, status: 'live' }).lean();
  await Promise.all(live.map((stream) => closeIfStale(stream)));
}
