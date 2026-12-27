import Stream from '../modules/streams/streamModel.js';

// ── Seller go-live quota ─────────────────────────────────────────────────────
// Cost control for live streaming: a seller may go live at most DAILY_LIMIT
// seconds of airtime per day and on at most MONTHLY_DAY_LIMIT distinct days per
// calendar month (≈ the real monthly cost ceiling).
//
// Usage is DERIVED from the seller's own Stream rows — there is no counter to
// drift. A stream contributes its live airtime (endedAt − startedAt, or elapsed
// so far while still live) to the day it STARTED. "Days used" is the count of
// distinct days this month on which the seller went live.
//
// Days/months are bucketed in QUOTA_TZ (India, which has no DST — so the
// date-string bucketing below is stable year-round).
//
// Limits are read LAZILY per call (not as module-load constants) — same reason
// as featureGate.js: these modules load before app.js runs dotenv.config(), so a
// load-time read would freeze to the pre-dotenv value.

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

export const dailyLimitSeconds = () => num(process.env.LIVE_DAILY_LIMIT_SECONDS, 3600); // 1 hour
export const monthlyDayLimit   = () => num(process.env.LIVE_MONTHLY_DAY_LIMIT, 11);
export const quotaTimezone     = () => process.env.LIVE_QUOTA_TZ || 'Asia/Kolkata';

// Mux's floor for max_continuous_duration — if less than this is left today we
// treat the day as used up rather than mint a stream that can't be capped.
export const MIN_START_SECONDS = 60;

// "2026-12-18" in `tz`. en-CA gives ISO-ish YYYY-MM-DD.
const dayKey = (date, tz) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const monthKey = (date, tz) => dayKey(date, tz).slice(0, 7); // "2026-12"

// ms that `tz` is ahead of UTC at `date` (constant +5:30 for India). Display-only
// (reset timestamps); near a DST transition it's off by an hour, which is fine.
function tzOffsetMs(date, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(dtf.formatToParts(date).map((x) => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUTC - date.getTime();
}

function nextMidnight(now, tz) {
  const off = tzOffsetMs(now, tz);
  const w = new Date(now.getTime() + off); // UTC fields now read as tz wall-clock
  return new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + 1, 0, 0, 0, 0) - off);
}

function nextMonthStart(now, tz) {
  const off = tzOffsetMs(now, tz);
  const w = new Date(now.getTime() + off);
  return new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth() + 1, 1, 0, 0, 0, 0) - off);
}

/**
 * Pure: compute the quota snapshot from a seller's streams. No DB — so it is
 * unit-testable without touching Mongo (see liveQuota.test.js).
 *
 * @param streams  array of { startedAt, endedAt?, status } (the seller's own)
 * @param now      the moment to evaluate against (drives "today" + live elapsed)
 * @param opts     { tz, dailyLimit, monthlyDayLimit } — overrides for tests
 */
export function computeQuota(streams = [], now = new Date(), opts = {}) {
  const tz = opts.tz || quotaTimezone();
  const dailyLimit = opts.dailyLimit ?? dailyLimitSeconds();
  const dayLimit = opts.monthlyDayLimit ?? monthlyDayLimit();

  const todayKey = dayKey(now, tz);
  const curMonthKey = monthKey(now, tz);
  const perDay = new Map(); // dayKey -> airtime seconds

  for (const s of streams) {
    if (!s || !s.startedAt) continue;                       // never went live → doesn't count
    if (s.status !== 'live' && s.status !== 'ended') continue;
    const start = new Date(s.startedAt);
    if (Number.isNaN(start.getTime())) continue;
    if (monthKey(start, tz) !== curMonthKey) continue;      // only the current month
    // 'live' rows bill elapsed time up to now; 'ended' rows always carry endedAt
    // (endStream, the Mux idle webhook, and the stale-reconcile each set it with
    // the status). Never bill a non-live row forward to `now`.
    const end = s.endedAt ? new Date(s.endedAt) : s.status === 'live' ? now : start;
    // Bound one stream to a single day's allowance. A legitimate stream can't
    // exceed it (the gate + the Mux cap see to that), and this stops a row whose
    // endedAt was stamped late by the lazy stale-reconcile (getActiveStreams,
    // after a crashed broadcast) from reading as hours and over-charging the day.
    const secs = Math.min(dailyLimit, Math.max(0, (end.getTime() - start.getTime()) / 1000));
    const k = dayKey(start, tz);                            // attribute to the START day
    perDay.set(k, (perDay.get(k) || 0) + secs);
  }

  const usedSecondsToday = Math.round(perDay.get(todayKey) || 0);
  const daysUsedThisMonth = perDay.size;
  const streamedTodayAlready = perDay.has(todayKey);
  const remainingSecondsToday = Math.max(0, dailyLimit - usedSecondsToday);
  const daysRemaining = Math.max(0, dayLimit - daysUsedThisMonth);

  // Daily: no meaningful time left today. Monthly: starting now would need a NEW
  // day but none are left (a day already spent today never re-blocks — extra
  // streams the same day only draw down the daily minutes).
  const dailyExhausted = remainingSecondsToday < MIN_START_SECONDS;
  const monthlyExhausted = !streamedTodayAlready && daysRemaining <= 0;
  const canGoLive = !dailyExhausted && !monthlyExhausted;
  // Monthly wins: with no days left, "resets at midnight" would be wrong.
  const blockReason = canGoLive ? null : daysRemaining <= 0 ? 'monthly' : 'daily';

  return {
    dailyLimit,
    monthlyDayLimit: dayLimit,
    usedSecondsToday,
    remainingSecondsToday,
    daysUsedThisMonth,
    daysRemaining,
    streamedTodayAlready,
    canGoLive,
    blockReason,
    dailyResetAt: nextMidnight(now, tz).toISOString(),
    monthlyResetAt: nextMonthStart(now, tz).toISOString(),
    tz,
  };
}

/**
 * The seller's live quota right now. Queries only their own streams from ~35
 * days back (a safe superset of the current month); computeQuota filters to the
 * exact month + buckets by day.
 */
export async function getLiveQuota(ownerId, now = new Date(), opts) {
  const since = new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000);
  const streams = await Stream.find({
    ownerId,
    status: { $in: ['live', 'ended'] },
    startedAt: { $gte: since },
    // Only streams recorded under the quota, so airtime from before it shipped
    // never counts against anyone.
    quotaTracked: true,
  })
    .select('startedAt endedAt status')
    .lean();
  return computeQuota(streams, now, opts);
}

/** User-facing message for a blocked go-live attempt (shown by the client). */
export function quotaLimitMessage(q) {
  if (q.blockReason === 'monthly') {
    return `You've used all ${q.monthlyDayLimit} of your live days this month. Your live days reset on the 1st.`;
  }
  const mins = Math.round(q.dailyLimit / 60);
  return `You've used your ${mins} minutes of live time for today. It resets at midnight.`;
}
