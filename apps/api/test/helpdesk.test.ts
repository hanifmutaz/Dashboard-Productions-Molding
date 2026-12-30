import request from 'supertest';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/http/app.js';
import { downConmas, memoryRepos } from './memory.js';

const ORIGIN = 'http://localhost:5173';
let ctx: Awaited<ReturnType<typeof memoryRepos>>;
const make = () => createApp({ repos: ctx.repos, conmas: downConmas, log: pino({ level: 'silent' }), publicOrigin: ORIGIN, cookieSecure: false, idleMinutes: 60, absoluteHours: 12, trustProxy: false, tzOffsetMinutes: 420, version: 't', helpdesk: { url: 'http://pd.local', key: 'pdk_test' } });

beforeEach(async () => { ctx = await memoryRepos(); });
afterEach(() => vi.unstubAllGlobals());

async function login() {
  const agent = request.agent(make());
  await agent.post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@example.com', password: 'correct-horse-battery' }).expect(204);
  const me = await agent.get('/api/auth/me').expect(200);
  return { agent, csrf: (me.body as { csrfToken: string }).csrfToken };
}

describe('helpdesk', () => {
  it('requires a signed-in user', async () => {
    await request(make()).get('/api/helpdesk/tickets').expect(401);
  });
  it('takes the reporter from the session, not from the body', async () => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(JSON.stringify({ ticket: {} }), { status: 201 })));
    vi.stubGlobal('fetch', fetchMock);
    const { agent, csrf } = await login();
    await agent.post('/api/helpdesk/tickets').set('Origin', ORIGIN).set('X-CSRF-Token', csrf)
      .send({ title: 'a', description: 'b', user: { id: 'orang-lain' } }).expect(200);
    const sent = JSON.parse(fetchMock.mock.calls[0]![1].body as string) as { user: { id: string } };
    expect(sent.user.id).not.toBe('orang-lain');
  });
  it('turns an upstream 401 into 502', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 401 }))));
    const { agent } = await login();
    await agent.get('/api/helpdesk/tickets').expect(502);
  });
});
