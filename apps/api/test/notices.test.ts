import request from 'supertest';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { PERMISSIONS, isStatusNotice, type Notice } from '@mpd/contracts';
import { createApp } from '../src/http/app.js';
import type { ConmasSource } from '../src/modules/conmas/source.js';
import { memoryRepos } from './memory.js';
import { scrubEnvelopeNotices, scrubNoticesMiddleware } from '../src/modules/metrics/notices.js';

const body = { state: 'current', freshness: 'stale', data: { x: 1 }, notices: [
  { code: 'STALE', message: 'terlambat' }, { code: 'CONMAS_SCHEMA_DRIFT', message: 'skema' }, { code: 'PERSISTENT_SNAPSHOT', message: 'snapshot' },
  { code: 'DUPLICATE_ROWS', message: '1 duplikat' }, { code: 'MISSING_OUTPUT', message: 'kosong' }, { code: 'CALENDAR_MISSING', message: 'kalender' },
] };
const codes = (b: unknown) => (b as { notices: { code: string }[] }).notices.map((n) => n.code);

describe('scrubEnvelopeNotices', () => {
  it('without the permission: data-quality notes removed, every source/freshness notice kept, data untouched', () => {
    const out = scrubEnvelopeNotices(body, false);
    expect(codes(out)).toEqual(['STALE', 'CONMAS_SCHEMA_DRIFT', 'PERSISTENT_SNAPSHOT']);
    expect((out as typeof body).data).toEqual({ x: 1 });
    expect(codes(body)).toHaveLength(6); // input not mutated
  });
  it('with the permission: nothing removed', () => { expect(scrubEnvelopeNotices(body, true)).toBe(body); });
  it('leaves non-envelope payloads alone', () => {
    for (const v of [null, undefined, 'x', 5, { users: [] }, { notices: 'no' }]) expect(scrubEnvelopeNotices(v, false)).toBe(v);
  });
});

describe('scrubNoticesMiddleware (mounted on every /v1 route)', () => {
  const run = (principal: unknown) => {
    const sent = vi.fn();
    const res = { json: sent } as unknown as Response;
    scrubNoticesMiddleware({ principal } as Request, res, () => undefined);
    res.json(body);
    return codes(sent.mock.calls[0]![0]);
  };
  it('a user without the permission gets no data-quality notes', () => { expect(run({ kind: 'user', permissions: [PERMISSIONS.viewProduction] })).toEqual(['STALE', 'CONMAS_SCHEMA_DRIFT', 'PERSISTENT_SNAPSHOT']); });
  it('a user with the permission gets all notes', () => { expect(run({ kind: 'user', permissions: [PERMISSIONS.viewDataQualityNotice] })).toHaveLength(6); });
  it('a kiosk device and an unauthenticated caller get no notes', () => {
    expect(run({ kind: 'kiosk' })).toHaveLength(3);
    expect(run(undefined)).toHaveLength(3);
  });
  it('the freshness permission alone does not unlock data-quality notes', () => { expect(run({ kind: 'user', permissions: [PERMISSIONS.viewFreshnessNotice] })).toHaveLength(3); });
});

describe('end to end: the middleware is really mounted on the metrics routes', () => {
  const ORIGIN = 'http://localhost:5173';
  // ConMas answers, but with rows it had to drop: the production envelope then carries data-quality notes.
  const noisy: ConmasSource = {
    records: () => Promise.resolve({ records: [], invalidRows: 3, duplicatesDropped: 2 }),
    adjacentDates: () => Promise.resolve({ prev: null, next: null }),
    machines: () => Promise.resolve([]),
    health: () => Promise.resolve({ ok: true }),
    invalidate: () => undefined,
  };
  const noticesFor = async (username: string) => {
    const ctx = await memoryRepos();
    const app = createApp({ repos: ctx.repos, conmas: noisy, log: pino({ level: 'silent' }), publicOrigin: ORIGIN, cookieSecure: false, idleMinutes: 60, absoluteHours: 12, trustProxy: false, tzOffsetMinutes: 420, version: 't' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('Origin', ORIGIN).send({ email: `${username}@example.com`, password: 'correct-horse-battery' }).expect(204);
    const r = await agent.get('/api/v1/monitoring/production?from=2026-11-01&to=2026-11-03').expect(200);
    return (r.body as { notices: Notice[] }).notices;
  };
  it('Admin (has the permission) receives data-quality notes', async () => {
    expect((await noticesFor('admin1')).some((n) => !isStatusNotice(n))).toBe(true);
  });
  it('User (no permission) receives none of them', async () => {
    expect((await noticesFor('viewer')).filter((n) => !isStatusNotice(n))).toEqual([]);
  });
});
