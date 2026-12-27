import Stream from './streamModel.js';
import * as mux from '../../services/muxVideo.js';
import { activateStream, closeStream, closeIfStale, disableKey } from './streamLifecycle.js';

// ── Live stream timer ────────────────────────────────────────────────────────
// The server's half of the Go Live quota. It covers what the app can't be relied
// on for: a crash, an End tapped offline, an older build with no countdown, or an
// encoder that never calls POST /:id/live.
//
// It only ever acts on streams recorded in this database, uses the deadline
// stored on each one, and does nothing when Mux's answer is unknown.

export const SWEEP_MS = 30_000;
// Past the deadline, give the app's own countdown time to end the stream cleanly.
export const CUTOFF_GRACE_MS = 30_000;

// One bad row must not stop the rest of the pass.
const safely = async (label, fn) => {
  try {
    await fn();
  } catch (err) {
    console.warn(`[liveSweeper] ${label}: ${err.message}`);
  }
};

export async function sweepLiveStreams(now = new Date()) {
  const broadcasting = await mux.listActiveLiveStreams(); // null = couldn't tell
  const unaccounted = new Set(broadcasting || []);
  const live = await Stream.find({ status: 'live' }).lean();

  // Newest first, so a seller's second live stream ends the older one.
  const startedAt = (s) => new Date(s.startedAt || s.createdAt).getTime();
  live.sort((a, b) => startedAt(b) - startedAt(a));

  const sellers = new Set();
  for (const stream of live) {
    unaccounted.delete(stream.muxStreamId);
    await safely(`stream ${stream._id}`, async () => {
      const cutoff = stream.quotaCutoffAt
        ? new Date(stream.quotaCutoffAt).getTime() + CUTOFF_GRACE_MS
        : Infinity;
      const seller = String(stream.ownerId);

      if (now.getTime() > cutoff) {
        await closeStream(stream, { reason: 'limit', endedAt: new Date(cutoff) });
      } else if (sellers.has(seller)) {
        await closeStream(stream, { reason: 'replaced', endedAt: now });
      } else {
        // Listed as broadcasting → fine. Not listed → ask about this one stream.
        // A dead one doesn't count as the seller's newest.
        const dead = !broadcasting?.includes(stream.muxStreamId) && (await closeIfStale(stream, now));
        if (!dead) sellers.add(seller);
      }
    });
  }

  // Broadcasting on Mux but not live here.
  for (const muxStreamId of unaccounted) {
    await safely(`mux stream ${muxStreamId}`, async () => {
      const stream = await Stream.findOne({ muxStreamId });
      if (!stream) return; // not one of ours
      if (stream.status === 'idle') await activateStream(stream, now);
      else if (stream.status === 'ended') await disableKey(stream);
    });
  }
}

/**
 * On in production only: a laptop often points at the production database, and
 * shouldn't be ending anyone's stream. LIVE_SWEEPER=on|off overrides.
 */
export const sweeperEnabled = () => {
  const flag = process.env.LIVE_SWEEPER;
  if (flag === 'on') return true;
  return flag !== 'off' && process.env.NODE_ENV === 'production';
};

/** Started by server.js. */
export function startLiveSweeper() {
  const enabled = sweeperEnabled();
  console.log(`[liveSweeper] ${enabled ? 'on' : 'off'}`);
  if (!enabled) return null;

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    await safely('sweep', () => sweepLiveStreams());
    running = false;
  }, SWEEP_MS);
  timer.unref();
  return timer;
}
