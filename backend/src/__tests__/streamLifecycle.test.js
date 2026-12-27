/**
 * The Go Live quota across a stream's whole life: the controller, the Mux webhook
 * and the timer, run against in-memory Stream/Store models, a fake Mux API (a
 * stubbed fetch, so the real muxVideo.js requests are exercised) and a fake
 * clock. No database, no network.
 */
import crypto from 'crypto';
import { describe, it, expect, beforeEach, afterAll, jest } from '@jest/globals';

// ── In-memory models ─────────────────────────────────────────────────────────
const rows = new Map();
let seq = 0;
const store = {};

const norm = (v) => (v instanceof Date ? v.getTime() : v === undefined || v === null ? v : String(v));
const isOperator = (c) =>
  c !== null && typeof c === 'object' && !(c instanceof Date) && Object.keys(c).some((k) => k.startsWith('$'));
const test = (value, cond) => {
  if (!isOperator(cond)) return norm(value) === norm(cond);
  return Object.entries(cond).every(([op, arg]) => {
    if (op === '$in') return arg.map(norm).includes(norm(value));
    if (op === '$nin') return !arg.map(norm).includes(norm(value));
    if (op === '$ne') return norm(value) !== norm(arg);
    if (op === '$gt') return value !== undefined && value > arg;
    if (op === '$gte') return value !== undefined && value >= arg;
    if (op === '$not') return !test(value, arg);
    throw new Error(`operator not faked: ${op}`);
  });
};
const where = (filter) => [...rows.values()].filter((r) => Object.entries(filter).every(([k, c]) => test(r[k], c)));

const doc = (row) => {
  if (!row) return null;
  const copy = { ...row };
  const before = { ...row };
  copy.save = async () => {
    for (const k of Object.keys(copy)) if (k !== 'save' && copy[k] !== before[k]) row[k] = copy[k];
  };
  return copy;
};
const chain = (result) => ({
  select() { return this; },
  populate() { return this; },
  sort() { return this; },
  limit() { return this; },
  lean: async () => result().map((r) => ({ ...r })),
});

const Stream = {
  create: async (data) => {
    const row = { viewerCount: 0, viewerSeconds: 0, ...data, _id: `s${++seq}`, createdAt: new Date() };
    rows.set(row._id, row);
    return doc(row);
  },
  findById: async (id) => doc(rows.get(String(id))),
  findOne: async (filter) => doc(where(filter)[0]),
  find: (filter) => chain(() => where(filter)),
  findOneAndUpdate: async (filter, update) => {
    const row = where(filter)[0];
    if (!row) return null;
    Object.assign(row, update.$set);
    return doc(row);
  },
  updateOne: async (filter, update) => { const row = where(filter)[0]; if (row) Object.assign(row, update.$set); },
  deleteOne: async (filter) => {
    const row = where(filter)[0];
    if (row) rows.delete(row._id);
    return { deletedCount: row ? 1 : 0 };
  },
  exists: async (filter) => where(filter)[0] || null,
};
const Store = {
  findById: async () => store,
  findByIdAndUpdate: async (_id, update) => Object.assign(store, update),
};

jest.unstable_mockModule('../modules/streams/streamModel.js', () => ({ default: Stream }));
jest.unstable_mockModule('../modules/stores/storeModel.js', () => ({ default: Store }));
jest.unstable_mockModule('../modules/chat/chatModel.js', () => ({ Message: { aggregate: async () => [] } }));

// ── Fake Mux ─────────────────────────────────────────────────────────────────
const mux = { status: {}, calls: [], n: 0, down: false, disableFails: false, onDisable: null };
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const { pathname, searchParams } = new URL(url);
  const method = opts.method || 'GET';
  const reply = (data, ok = true) => ({ ok, json: async () => ({ data }) });
  mux.calls.push(`${method} ${pathname}`);
  const [, , , , id, action] = pathname.split('/'); // /video/v1/live-streams/:id/:action
  if (method === 'POST' && !id) {
    const newId = `mux${++mux.n}`;
    mux.status[newId] = 'idle';
    return reply({ id: newId, stream_key: `key${mux.n}`, playback_ids: [{ id: `pb${mux.n}` }] });
  }
  if (mux.down) return reply(undefined, false);
  if (method === 'PUT' && action === 'disable') {
    if (mux.disableFails) return reply(undefined, false);
    mux.status[id] = 'disabled';
    mux.onDisable?.(id); // something else happening while we wait on Mux
    return reply({});
  }
  if (method === 'GET' && id) return reply({ status: mux.status[id] });
  if (method === 'GET' && searchParams.get('status') === 'active') {
    return reply(Object.entries(mux.status).filter(([, s]) => s === 'active').map(([i, s]) => ({ id: i, status: s })));
  }
  throw new Error(`unexpected Mux call: ${method} ${url}`);
};

const ctl = await import('../modules/streams/streamController.js');
const { onStreamClosed } = await import('../modules/streams/streamLifecycle.js');
const { sweepLiveStreams, sweeperEnabled, CUTOFF_GRACE_MS } = await import('../modules/streams/liveSweeper.js');

// ── Helpers ──────────────────────────────────────────────────────────────────
const SECRET = 'test-only-secret';
const SAVED_ENV = { ...process.env };
const announced = [];
onStreamClosed((stream, reason) => announced.push([stream._id, reason]));

const at = (iso) => jest.setSystemTime(new Date(iso));
const minutes = (n) => jest.setSystemTime(Date.now() + n * 60_000);

async function call(handler, { id, body = {}, headers = {} } = {}) {
  const out = { code: 200, data: null, error: null };
  const res = { status(c) { out.code = c; return this; }, json(j) { out.data = j.data ?? j; return this; } };
  try {
    await handler({ params: { id }, body, headers, query: {}, user: { _id: 'seller1' } }, res);
  } catch (err) {
    out.error = err.message;
  }
  return out;
}
const create = async () => {
  const res = await call(ctl.createStream, { body: { storeId: 'store1', title: 't' } });
  return res.error ? res : { ...res, id: res.data.streamId, row: rows.get(res.data.streamId) };
};
const markLive = (id) => call(ctl.markStreamLive, { id });
const end = (id) => call(ctl.endStream, { id });
const abort = (id) => call(ctl.abortStream, { id });
const quota = async () => (await call(ctl.getQuota)).data.quota;
const usedMinutes = async () => Math.round((await quota()).usedSecondsToday / 60);
/** Create a stream, have Mux receive video, and have the app report it. */
const goLive = async () => {
  const s = await create();
  mux.status[s.row.muxStreamId] = 'active';
  await markLive(s.id);
  return s;
};
const webhook = (type, muxStreamId) => {
  const raw = Buffer.from(JSON.stringify({ type, data: { id: muxStreamId } }));
  const v1 = crypto.createHmac('sha256', SECRET).update(`1.${raw}`).digest('hex');
  return call(ctl.muxLiveWebhook, { body: raw, headers: { 'mux-signature': `t=1,v1=${v1}` } });
};

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-18T12:00:00+05:30') });
  rows.clear();
  Object.assign(store, { _id: 'store1', ownerId: 'seller1', verificationStatus: 'verified', isLive: false });
  Object.assign(mux, { status: {}, calls: [], n: 0, down: false, disableFails: false, onDisable: null });
  announced.length = 0;
  for (const k of Object.keys(process.env)) if (/^LIVE_/.test(k)) delete process.env[k];
  process.env.MUX_WEBHOOK_SECRET = SECRET;
});
afterAll(() => {
  jest.useRealTimers();
  global.fetch = realFetch;
  process.env = SAVED_ENV;
});

// ── Tests ────────────────────────────────────────────────────────────────────
describe('airtime is counted however the server hears about the stream', () => {
  it('records the start and the deadline when the app reports it', async () => {
    const s = await goLive();
    expect(s.row).toMatchObject({ status: 'live', quotaTracked: true });
    expect(s.row.startedAt).toEqual(new Date());
    expect(s.row.quotaCutoffAt).toEqual(new Date(Date.now() + 3600_000));
    expect(store.isLive).toBe(true);
  });

  it('counts a stream announced only by the Mux webhook', async () => {
    const s = await create();
    mux.status[s.row.muxStreamId] = 'active';
    await webhook('video.live_stream.active', s.row.muxStreamId);
    expect(s.row.startedAt).toEqual(new Date());
    minutes(10);
    expect(await usedMinutes()).toBe(10);
  });

  it('counts a stream neither the app nor a webhook reported (the timer finds it)', async () => {
    const s = await create();
    mux.status[s.row.muxStreamId] = 'active';
    await sweepLiveStreams();
    minutes(10);
    expect(s.row.status).toBe('live');
    expect(await usedMinutes()).toBe(10);
  });

  it('counts from creation when End arrives and /live never did', async () => {
    const s = await create();
    minutes(5);
    await end(s.id);
    expect(await usedMinutes()).toBe(5);
  });

  it('ignores streams recorded before the quota existed', async () => {
    for (let day = 1; day <= 11; day += 1) {
      const startedAt = new Date(`2026-12-${String(day).padStart(2, '0')}T10:00:00+05:30`);
      await Stream.create({ ownerId: 'seller1', storeId: 'store1', status: 'ended', startedAt,
        endedAt: new Date(startedAt.getTime() + 3600_000) });
    }
    expect(await quota()).toMatchObject({ canGoLive: true, daysUsedThisMonth: 0 });
  });
});

describe('ending a stream', () => {
  it('switches the key off with a PUT, and on abort deletes the row', async () => {
    const a = await create();
    await abort(a.id);
    expect(rows.has(a.id)).toBe(false);
    expect(mux.calls).toContain(`PUT /video/v1/live-streams/${a.row.muxStreamId}/disable`);

    const b = await goLive();
    await end(b.id);
    expect(mux.status[b.row.muxStreamId]).toBe('disabled');
    expect(b.row).toMatchObject({ status: 'ended', endReason: 'seller' });
    expect(store.isLive).toBe(false);
    expect(announced).toEqual([[b.id, 'seller']]);
  });

  it('keeps an aborted row, out of history, when Mux cannot confirm the key is off', async () => {
    const s = await create();
    mux.disableFails = true;
    await abort(s.id);
    expect(s.row).toMatchObject({ status: 'ended', endReason: 'aborted' });
    expect((await call(ctl.getMyStreams)).data.streams).toEqual([]);

    // Someone broadcasts on it anyway → the timer switches it off.
    mux.disableFails = false;
    mux.status[s.row.muxStreamId] = 'active';
    await sweepLiveStreams();
    expect(mux.status[s.row.muxStreamId]).toBe('disabled');
  });

  it('ends rather than strands a stream that goes live while being aborted', async () => {
    const s = await create();
    mux.onDisable = () => {
      mux.onDisable = null;
      Object.assign(s.row, { status: 'live', startedAt: new Date() });
    };
    await abort(s.id);
    expect(s.row).toMatchObject({ status: 'ended', endReason: 'seller' });
  });

  it('a late End does not bill the time since the stream dropped', async () => {
    const s = await goLive();
    minutes(5);
    mux.status[s.row.muxStreamId] = 'idle';
    minutes(1);
    await sweepLiveStreams();
    expect(s.row.endReason).toBe('disconnected');
    minutes(56);
    await end(s.id);
    expect(await usedMinutes()).toBe(6);
    expect(s.row.endReason).toBe('disconnected');
  });

  it('a crash costs the minutes streamed, not the whole day', async () => {
    const s = await goLive();
    minutes(5);
    mux.status[s.row.muxStreamId] = 'idle';
    await sweepLiveStreams();
    minutes(60);
    expect(await usedMinutes()).toBe(5);
  });
});

describe('the limit holds after Go Live', () => {
  it('two devices cannot stream an hour each', async () => {
    const first = await create();
    const second = await create();
    mux.status[first.row.muxStreamId] = 'active';
    await markLive(first.id);
    minutes(10);
    mux.status[second.row.muxStreamId] = 'active';
    const res = await markLive(second.id);

    expect(first.row).toMatchObject({ status: 'ended', endReason: 'replaced' });
    expect(mux.status[first.row.muxStreamId]).toBe('disabled');
    expect(res.data).toMatchObject({ status: 'live', remainingSecondsToday: 3000 });
    expect(store.isLive).toBe(true);
  });

  it('refuses a stream created earlier once the days are used up', async () => {
    at('2026-12-01T10:00:00+05:30');
    const banked = await create();
    for (let day = 2; day <= 12; day += 1) {
      at(`2026-12-${String(day).padStart(2, '0')}T10:00:00+05:30`);
      const s = await goLive();
      minutes(1);
      await end(s.id);
    }
    at('2026-12-18T10:00:00+05:30');
    mux.status[banked.row.muxStreamId] = 'active';
    const res = await markLive(banked.id);

    expect(res.data).toMatchObject({ status: 'ended', endReason: 'refused' });
    expect(mux.status[banked.row.muxStreamId]).toBe('disabled');
    expect(await quota()).toMatchObject({ canGoLive: false, blockReason: 'monthly' });
  });

  it('the timer ends an over-limit stream and switches its key off', async () => {
    const s = await goLive();
    jest.setSystemTime(s.row.quotaCutoffAt.getTime() + CUTOFF_GRACE_MS);
    await sweepLiveStreams(); // still inside the grace the app gets to end it itself
    expect(s.row.status).toBe('live');

    minutes(1);
    await sweepLiveStreams();
    expect(s.row).toMatchObject({ status: 'ended', endReason: 'limit' });
    expect(mux.status[s.row.muxStreamId]).toBe('disabled');
    expect(announced).toEqual([[s.id, 'limit']]);
  });

  it('uses the limit the stream was created under, not the sweeping server’s', async () => {
    const s = await goLive();
    process.env.LIVE_DAILY_LIMIT_SECONDS = '120';
    minutes(10);
    await sweepLiveStreams();
    expect(s.row.status).toBe('live');
  });
});

describe('the server never guesses', () => {
  it('leaves a stream alone when Mux cannot be asked', async () => {
    const s = await goLive();
    mux.status[s.row.muxStreamId] = 'idle';
    mux.down = true;
    minutes(5);
    await sweepLiveStreams();
    expect(s.row.status).toBe('live');
  });

  it('a late idle webhook cannot end a stream Mux is still receiving', async () => {
    const s = await goLive();
    minutes(5);
    await webhook('video.live_stream.idle', s.row.muxStreamId);
    expect(s.row.status).toBe('live');
  });

  it('a redelivered webhook for an abandoned attempt cannot take over', async () => {
    const abandoned = await create();
    const current = await goLive();
    await webhook('video.live_stream.active', abandoned.row.muxStreamId);
    expect(abandoned.row.status).toBe('idle');
    expect(current.row.status).toBe('live');
  });

  it('leaves Mux streams that are not in this database alone', async () => {
    mux.status.someoneElses = 'active';
    await sweepLiveStreams();
    expect(mux.status.someoneElses).toBe('active');
  });

  it('runs the timer in production only, unless switched', () => {
    const saved = process.env.NODE_ENV;
    const enabled = (env, flag) => {
      if (env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = env;
      if (flag === undefined) delete process.env.LIVE_SWEEPER;
      else process.env.LIVE_SWEEPER = flag;
      return sweeperEnabled();
    };
    expect(enabled('production')).toBe(true);
    expect(enabled('development')).toBe(false);
    expect(enabled(undefined)).toBe(false);
    expect(enabled('development', 'on')).toBe(true);
    expect(enabled('production', 'off')).toBe(false);
    process.env.NODE_ENV = saved;
  });
});
