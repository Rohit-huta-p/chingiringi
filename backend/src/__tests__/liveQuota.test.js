import { describe, it, expect, afterEach } from '@jest/globals';
import {
  computeQuota,
  quotaLimitMessage,
  dailyLimitSeconds,
  monthlyDayLimit,
} from '../services/liveQuota.js';

// computeQuota is PURE (no DB) — so, like featureGate.test.js, these tests never
// touch the prod-shared Mongo. We pin `now`, the timezone, and the limits so the
// day/month bucketing is deterministic regardless of where the suite runs.

const TZ = 'Asia/Kolkata';
const LIM = { tz: TZ, dailyLimit: 3600, monthlyDayLimit: 11 };

// Noon IST on 2026-12-18 (= 06:30Z). "Today" in IST is 2026-12-18.
const NOW = new Date('2026-12-18T12:00:00+05:30');

// Build a stream row the way getLiveQuota's .lean() query would hand it over.
const s = (startISO, endISO, status = 'ended') => ({
  startedAt: new Date(startISO),
  endedAt: endISO ? new Date(endISO) : undefined,
  status,
});

describe('computeQuota — empty / fresh seller', () => {
  it('nothing streamed → full allowance, can go live', () => {
    const q = computeQuota([], NOW, LIM);
    expect(q.usedSecondsToday).toBe(0);
    expect(q.remainingSecondsToday).toBe(3600);
    expect(q.daysUsedThisMonth).toBe(0);
    expect(q.daysRemaining).toBe(11);
    expect(q.canGoLive).toBe(true);
    expect(q.blockReason).toBeNull();
  });
});

describe('computeQuota — daily airtime is cumulative', () => {
  it('sums every stream started today (not per-stream)', () => {
    const q = computeQuota(
      [
        s('2026-12-18T09:00:00+05:30', '2026-12-18T09:20:00+05:30'), // 20 min
        s('2026-12-18T10:00:00+05:30', '2026-12-18T10:15:00+05:30'), // 15 min
      ],
      NOW,
      LIM,
    );
    expect(q.usedSecondsToday).toBe(35 * 60); // 2100s
    expect(q.remainingSecondsToday).toBe(3600 - 2100);
    expect(q.daysUsedThisMonth).toBe(1);
    expect(q.streamedTodayAlready).toBe(true);
    expect(q.canGoLive).toBe(true);
  });

  it('an in-progress stream (no endedAt) counts elapsed time up to now', () => {
    const started = new Date(NOW.getTime() - 10 * 60 * 1000); // 10 min ago
    const q = computeQuota([{ startedAt: started, status: 'live' }], NOW, LIM);
    expect(q.usedSecondsToday).toBe(600);
    expect(q.remainingSecondsToday).toBe(3000);
    expect(q.canGoLive).toBe(true);
  });

  it('blocks when under a minute of airtime is left today', () => {
    const q = computeQuota(
      [s('2026-12-18T06:30:00+05:30', '2026-12-18T07:30:00+05:30')], // exactly 60 min
      NOW,
      LIM,
    );
    expect(q.remainingSecondsToday).toBe(0);
    expect(q.canGoLive).toBe(false);
    expect(q.blockReason).toBe('daily');
  });
});

describe('computeQuota — distinct live-days per month', () => {
  // Short ended streams on N distinct December days before the 18th.
  const priorDays = (n) =>
    Array.from({ length: n }, (_, i) => {
      const d = String(i + 1).padStart(2, '0'); // Dec 01..0N
      return s(`2026-12-${d}T12:00:00+05:30`, `2026-12-${d}T12:05:00+05:30`);
    });

  it('counts distinct days and blocks a NEW day once the monthly limit is hit', () => {
    const q = computeQuota(priorDays(11), NOW, LIM); // 11 distinct days, none today
    expect(q.daysUsedThisMonth).toBe(11);
    expect(q.daysRemaining).toBe(0);
    expect(q.streamedTodayAlready).toBe(false);
    expect(q.canGoLive).toBe(false);
    expect(q.blockReason).toBe('monthly');
    // Daily time is untouched — it's purely the day-count that blocks.
    expect(q.remainingSecondsToday).toBe(3600);
  });

  it('at the monthly limit but already live today → can still restream today', () => {
    // 10 prior days + a stream today = today is the 11th (final) live day.
    const q = computeQuota(
      [...priorDays(10), s('2026-12-18T09:00:00+05:30', '2026-12-18T09:10:00+05:30')],
      NOW,
      LIM,
    );
    expect(q.daysUsedThisMonth).toBe(11);
    expect(q.daysRemaining).toBe(0);
    expect(q.streamedTodayAlready).toBe(true);
    expect(q.canGoLive).toBe(true); // continuing a day already spent is fine
    expect(q.blockReason).toBeNull();
  });

  it('full hour used on the last live day → blocked until the 1st, not until midnight', () => {
    const q = computeQuota(
      [...priorDays(10), s('2026-12-18T09:00:00+05:30', '2026-12-18T10:00:00+05:30')],
      NOW,
      LIM,
    );
    expect(q.canGoLive).toBe(false);
    expect(q.blockReason).toBe('monthly');
  });
});

describe('computeQuota — scoping', () => {
  it('ignores streams from a previous month', () => {
    const q = computeQuota([s('2026-11-30T12:00:00+05:30', '2026-11-30T13:00:00+05:30')], NOW, LIM);
    expect(q.daysUsedThisMonth).toBe(0);
    expect(q.usedSecondsToday).toBe(0);
  });

  it('ignores idle / never-started attempts', () => {
    const q = computeQuota(
      [
        { status: 'idle' }, // never went live
        { status: 'live', startedAt: undefined }, // aborted before RTMP connected
      ],
      NOW,
      LIM,
    );
    expect(q.daysUsedThisMonth).toBe(0);
    expect(q.canGoLive).toBe(true);
  });

  it('buckets by IST day, not UTC — a late-evening-UTC stream is "today" in IST', () => {
    // 2026-12-17T20:00Z is 2026-12-18T01:30 IST → counts as today (the 18th).
    // A naive UTC implementation would file it under the 17th and miss it.
    const q = computeQuota([s('2026-12-17T20:00:00Z', '2026-12-17T20:10:00Z')], NOW, LIM);
    expect(q.usedSecondsToday).toBe(600);
    expect(q.streamedTodayAlready).toBe(true);
    expect(q.daysUsedThisMonth).toBe(1);
  });
});

describe('computeQuota — robustness against bad data', () => {
  it('caps a single stream at one day, so a late-stamped endedAt cannot read as hours', () => {
    // getActiveStreams lazily stamps endedAt=now on stale 'live' rows; after a
    // crash that can be hours past the true end. A 4h row → capped at the 1h cap.
    const q = computeQuota(
      [s('2026-12-18T09:00:00+05:30', '2026-12-18T13:00:00+05:30')], // 4 hours
      NOW,
      LIM,
    );
    expect(q.usedSecondsToday).toBe(3600); // capped, not 14400
    expect(q.canGoLive).toBe(false);
    expect(q.blockReason).toBe('daily');
  });

  it("never bills a non-'live' row forward to now (ended row missing endedAt → 0)", () => {
    const started = new Date(NOW.getTime() - 2 * 60 * 60 * 1000); // 2h ago
    const q = computeQuota([{ startedAt: started, status: 'ended' }], NOW, LIM);
    expect(q.usedSecondsToday).toBe(0);
    expect(q.daysUsedThisMonth).toBe(1); // still a day they went live
    expect(q.canGoLive).toBe(true);
  });
});

describe('quotaLimitMessage', () => {
  it('phrases the daily vs monthly block distinctly', () => {
    expect(quotaLimitMessage({ blockReason: 'daily', dailyLimit: 3600 })).toMatch(/60 minutes of live time for today/);
    expect(quotaLimitMessage({ blockReason: 'monthly', monthlyDayLimit: 11 })).toMatch(/all 11 of your live days this month/);
  });
});

describe('limit getters', () => {
  const SAVED = { ...process.env };
  afterEach(() => {
    for (const k of ['LIVE_DAILY_LIMIT_SECONDS', 'LIVE_MONTHLY_DAY_LIMIT']) {
      if (SAVED[k] === undefined) delete process.env[k];
      else process.env[k] = SAVED[k];
    }
  });

  it('default to 1 hour / 11 days, and honor env overrides', () => {
    delete process.env.LIVE_DAILY_LIMIT_SECONDS;
    delete process.env.LIVE_MONTHLY_DAY_LIMIT;
    expect(dailyLimitSeconds()).toBe(3600);
    expect(monthlyDayLimit()).toBe(11);

    process.env.LIVE_DAILY_LIMIT_SECONDS = '1800';
    process.env.LIVE_MONTHLY_DAY_LIMIT = '20';
    expect(dailyLimitSeconds()).toBe(1800);
    expect(monthlyDayLimit()).toBe(20);
  });
});
