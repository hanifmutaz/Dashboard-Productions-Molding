import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { createApp } from '../src/http/app.js';
import { PERMISSIONS } from '@mpd/contracts';
import { downConmas, memoryRepos } from './memory.js';

const ORIGIN = 'http://localhost:5173';
let ctx: Awaited<ReturnType<typeof memoryRepos>>;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  ctx = await memoryRepos();
  app = createApp({ repos: ctx.repos, conmas: downConmas, log: pino({ level: 'silent' }), publicOrigin: ORIGIN, cookieSecure: false, idleMinutes: 60, absoluteHours: 12, trustProxy: false, tzOffsetMinutes: 420, version: 't' });
});

async function login(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').set('Origin', ORIGIN).send({ email: `${username}@example.com`, password: 'correct-horse-battery' }).expect(204);
  const me = await agent.get('/api/auth/me').expect(200);
  return { agent, csrf: (me.body as { csrfToken: string }).csrfToken };
}

describe('authentication', () => {
  it('rejects anonymous access with 401 (deny by default)', async () => {
    await request(app).get('/api/v1/monitoring/production?from=2026-11-01&to=2026-11-07').expect(401);
    await request(app).get('/api/settings').expect(401);
  });
  it('wrong password -> 401 without revealing which part was wrong, audited', async () => {
    const r = await request(app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@example.com', password: 'nope' }).expect(401);
    expect((r.body as { error: { message: string } }).error.message).toBe('Email atau password salah.');
    expect(ctx.audit).toContainEqual({ action: 'auth.login', result: 'failure' });
  });
  it('throttles after 5 failures', async () => {
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@example.com', password: 'x' });
    await request(app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@example.com', password: 'correct-horse-battery' }).expect(429);
  });
  it('sets an HttpOnly SameSite=Strict session cookie', async () => {
    const r = await request(app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@example.com', password: 'correct-horse-battery' }).expect(204);
    const c = String(r.headers['set-cookie']);
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/SameSite=Strict/);
  });
  it('logout revokes the server-side session', async () => {
    const { agent, csrf } = await login('viewer');
    await agent.post('/api/auth/logout').set('Origin', ORIGIN).set('X-CSRF-Token', csrf).expect(204);
    await agent.get('/api/auth/me').expect(401);
  });
});

describe('CSRF', () => {
  it('blocks mutation without token or from a foreign origin', async () => {
    const { agent, csrf } = await login('root');
    await agent.put('/api/settings').set('Origin', ORIGIN).send({}).expect(403);
    await agent.put('/api/settings').set('Origin', 'http://evil.example').set('X-CSRF-Token', csrf).send({}).expect(403);
  });
});

describe('authorization (API enforced)', () => {
  it('user cannot see Sales/Scrap, admin can', async () => {
    const v = await login('viewer');
    await v.agent.get('/api/v1/monitoring/sales').expect(403);
    const a = await login('admin1');
    await v.agent.get('/api/v1/monitoring/scrap').expect(403);
    const sales = await a.agent.get('/api/v1/monitoring/sales?from=2026-11-01&to=2026-11-03').expect(200);
    expect(typeof (sales.body as { state: string }).state).toBe('string');
    const scrap = await a.agent.get('/api/v1/monitoring/scrap?from=2026-11-01&to=2026-11-03').expect(200);
    expect((scrap.body as { state: string; data: unknown }).data).toBeNull(); // ConMas down -> no numbers, never zeros
  });
  it('only super admin edits settings; stale version -> 409', async () => {
    const a = await login('admin1');
    await a.agent.put('/api/settings').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send({}).expect(403);
    const s = await login('root');
    const cur = (await s.agent.get('/api/settings')).body as Record<string, unknown> & { version: number };
    const { version, updatedAt: _u, updatedBy: _b, ...settings } = cur;
    await s.agent.put('/api/settings').set('Origin', ORIGIN).set('X-CSRF-Token', s.csrf).send({ version, settings }).expect(200);
    await s.agent.put('/api/settings').set('Origin', ORIGIN).set('X-CSRF-Token', s.csrf).send({ version, settings }).expect(409);
  });
  it('admin cannot create a role or assign super admin (no privilege escalation)', async () => {
    const a = await login('admin1');
    await a.agent.post('/api/admin/roles').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send({ name: 'x', description: null, permissions: [], version: null }).expect(403);
    const superRole = ctx.roles.find((r) => r.systemKey === 'superAdmin')!;
    await a.agent.post('/api/admin/users').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf)
      .send({ username: 'evil', email: 'evil@example.com', displayName: 'E', department: null, roleId: superRole.id, password: 'long-enough-password' }).expect(403);
  });
  it('audit log is super admin only; others may read their own activity', async () => {
    const a = await login('admin1');
    await a.agent.get('/api/admin/audit').expect(403);
    await a.agent.get('/api/admin/audit?mine=true').expect(200);
  });
});

describe('source failure is not shown as zero', () => {
  it('returns unavailable envelope with null data', async () => {
    const v = await login('viewer');
    const r = await v.agent.get('/api/v1/monitoring/production?from=2026-11-01&to=2026-11-07').expect(200);
    expect(r.body).toMatchObject({ state: 'unavailable', data: null });
  });
  it('error responses do not leak internals', async () => {
    const r = await request(app).get('/api/nope').expect(404);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|node_modules|SELECT/i);
  });
});

describe('stop categories & details editing (dedicated permission)', () => {
  const body = (o: Record<string, unknown> = {}) => ({
    id: null, short: 'Cek visual', name: 'Cek visual', group: 'quality', oeeBucket: 'A', infoOnly: false, color: 's-paint-c026d3',
    aliases: ['Cek visual'], details: ['Waiting QC', 'waiting qc', 'Cek 100%'], notes: null, version: null, ...o,
  });
  const put = (a: Awaited<ReturnType<typeof login>>, b: unknown) => a.agent.put('/api/master-data/stop-categories').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send(b as object);

  it('is denied by default for admin and user, allowed for super admin', async () => {
    await put(await login('viewer'), body()).expect(403);
    await put(await login('admin1'), body()).expect(403);
    await put(await login('root'), body()).expect(200);
  });
  it('can be granted to a specific role', async () => {
    ctx.roles[1]!.permissions.push('masterdata.stopcategories.edit');
    await put(await login('admin1'), body()).expect(200);
  });
  it('creates with a generated id, trims duplicate details and appends to the list', async () => {
    const r = await put(await login('root'), body()).expect(200);
    const list = r.body as { id: string; details: string[] }[];
    const c = list.find((x) => x.id === 'cek-visual')!;
    expect(c.details).toEqual(['Waiting QC', 'Cek 100%']);
    expect(ctx.audit).toContainEqual({ action: 'masterdata.stop-category.create', result: 'success' });
  });
  it('updates details with the version check and rejects a stale version with 409', async () => {
    const a = await login('root');
    await put(a, body({ id: 'pm', version: 0, short: 'PM loss', name: 'PM loss', aliases: ['PM loss'], details: ['PM Injection', 'PM Mold'] })).expect(200);
    const stale = await put(a, body({ id: 'pm', version: 0, short: 'PM loss', name: 'PM loss', aliases: ['PM loss'], details: ['x'] })).expect(409);
    expect((stale.body as { error: { code: string } }).error.code).toBe('CONFLICT');
  });
  it('rejects a name/alias already owned by another category', async () => {
    const r = await put(await login('root'), body({ aliases: ['pm  LOSS'] })).expect(409);
    expect((r.body as { error: { code: string } }).error.code).toBe('CATEGORY_NAME_CONFLICT');
  });
  it('rejects an invalid colour/group and deletes with the version', async () => {
    const a = await login('root');
    await put(a, body({ color: 'red' })).expect(400);
    await put(a, body({ group: 'unmapped' })).expect(400);
    await a.agent.delete('/api/master-data/stop-categories/pm?version=0').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).expect(200);
    await a.agent.delete('/api/master-data/stop-categories/pm?version=0').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).expect(404);
  });
});

describe('release readiness', () => {
  it('keeps liveness up and gates app traffic when the required schema is unavailable', async () => {
    ctx.repos.schemaReady = () => Promise.resolve(false);
    const pending = createApp({ repos: ctx.repos, conmas: downConmas, log: pino({ level: 'silent' }), publicOrigin: ORIGIN, cookieSecure: false, idleMinutes: 60, absoluteHours: 12, trustProxy: false, tzOffsetMinutes: 420, version: 't', requiredMigrations: ['004_auth_attempt_window.sql'] });
    await request(pending).get('/api/health').expect(200);
    const readiness = await request(pending).get('/api/health/ready').expect(503);
    expect(readiness.body).toMatchObject({ status: 'not-ready', schema: 'not-ready' });
    const settings = await request(pending).get('/api/settings').expect(503);
    expect(settings.body).toMatchObject({ error: { code: 'SCHEMA_NOT_READY' } });
  });
});

describe('role boundaries do not leak', () => {
  type Sess = Awaited<ReturnType<typeof login>>;
  const post = (a: Sess, url: string, body: object) => a.agent.post(url).set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send(body);
  const put = (a: Sess, url: string, body: object) => a.agent.put(url).set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send(body);

  async function userWithRoleAboveAdmin() {
    const root = await login('root');
    const role = await post(root, '/api/admin/roles', { name: 'Auditor', description: null, permissions: [PERMISSIONS.viewProduction, PERMISSIONS.viewAudit], version: null });
    expect(role.status).toBeLessThan(300);
    const user = await post(root, '/api/admin/users', { username: 'aud', email: 'aud@example.com', displayName: 'Aud', department: null, roleId: (role.body as { id: string }).id, password: 'long-enough-password' }).expect(201);
    return { root, id: (user.body as { id: string }).id, roleId: (role.body as { id: string }).id };
  }

  it('an Admin cannot reset the password of a user whose role exceeds the Admin (account takeover)', async () => {
    const { root, id } = await userWithRoleAboveAdmin();
    const a = await login('admin1');
    const r = await post(a, `/api/admin/users/${id}/password`, { password: 'another-long-password' }).expect(403);
    expect((r.body as { error: { code: string } }).error.code).toBe('PRIVILEGE_ESCALATION');
    await post(root, `/api/admin/users/${id}/password`, { password: 'another-long-password' }).expect(204); // super admin still can
  });
  it('an Admin cannot edit, deactivate or re-role a user above the Admin, but can manage a User-level account', async () => {
    const { id, roleId } = await userWithRoleAboveAdmin();
    const a = await login('admin1');
    const userRole = ctx.roles.find((r) => r.systemKey === 'user')!;
    // keep role / deactivate, and demote to a lower role + deactivate: all must be refused
    await put(a, `/api/admin/users/${id}`, { email: 'aud@example.com', displayName: 'Aud', department: null, roleId, active: false, version: 0 }).expect(403);
    await put(a, `/api/admin/users/${id}`, { email: 'aud@example.com', displayName: 'Aud', department: null, roleId: userRole.id, active: false, version: 0 }).expect(403);
    expect(ctx.users.find((u) => u.id === id)!.active).toBe(true);
    const viewer = ctx.users.find((u) => u.username === 'viewer')!;
    await post(a, `/api/admin/users/${viewer.id}/password`, { password: 'another-long-password' }).expect(204);
  });
  it('role save rejects a permission without its prerequisite (e.g. Export Sales without Lihat Sales)', async () => {
    const root = await login('root');
    await post(root, '/api/admin/roles', { name: 'Bad', description: null, permissions: [PERMISSIONS.exportSales], version: null }).expect(400);
    await post(root, '/api/admin/roles', { name: 'Sales viewer', description: null, permissions: [PERMISSIONS.viewSales], version: null }).expect(201);
  });
  it('a role row edited directly in the database is cut down at request time (edit without view grants nothing)', async () => {
    const tampered = { id: randomUUID(), name: 'Tampered', description: null, isSystem: false, systemKey: null, permissions: [PERMISSIONS.editMasterData, PERMISSIONS.exportSales, PERMISSIONS.viewProduction], userCount: 0, version: 0 };
    ctx.roles.push(tampered);
    await ctx.repos.users.create({ username: 'tamper', email: 'tamper@example.com', displayName: 'T', department: null, roleId: tampered.id, passwordHash: 'x' });
    const t = await login('tamper');
    const me = await t.agent.get('/api/auth/me').expect(200);
    expect((me.body as { user: { permissions: string[] } }).user.permissions).toEqual([PERMISSIONS.viewProduction]);
    await put(t, '/api/master-data/part-prices', { prices: [] }).expect(403);
  });
  it('Scrap-only and Sales-only roles do not reach each other\'s endpoints', async () => {
    const root = await login('root');
    const mk = async (name: string, permissions: string[], username: string) => {
      const role = await post(root, '/api/admin/roles', { name, description: null, permissions, version: null });
      await post(root, '/api/admin/users', { username, email: `${username}@example.com`, displayName: username, department: null, roleId: (role.body as { id: string }).id, password: 'long-enough-password' }).expect(201);
    };
    await mk('Scrap only', [PERMISSIONS.viewScrap], 'scrapper');
    await mk('Sales only', [PERMISSIONS.viewSales], 'seller');
    const sc = await login('scrapper'), se = await login('seller');
    await sc.agent.get('/api/v1/monitoring/sales?from=2026-11-01&to=2026-11-03').expect(403);
    await sc.agent.get('/api/v1/monitoring/scrap?from=2026-11-01&to=2026-11-03').expect(200);
    await se.agent.get('/api/v1/monitoring/scrap?from=2026-11-01&to=2026-11-03').expect(403);
    await se.agent.get('/api/v1/monitoring/sales?from=2026-11-01&to=2026-11-03').expect(200);
    await se.agent.get('/api/master-data').expect(403);
    await se.agent.get('/api/v1/monitoring/production?from=2026-11-01&to=2026-11-03').expect(403);
  });
});

describe('password policy: minimum 10 characters on every path', () => {
  const body9 = 'a1b2c3d4e'; const body10 = 'a1b2c3d4e5';
  it('self-registration: 9 is refused, 10 is accepted', async () => {
    const reg = (password: string, email: string) => request(app).post('/api/auth/register').set('Origin', ORIGIN).send({ email, displayName: 'Budi Santoso', department: 'Molding', purpose: 'Butuh lihat Production harian', password });
    await reg(body9, 'nine@example.com').expect(400);
    await reg(body10, 'ten@example.com').expect(202);
  });
  it('admin creating a user and resetting a password: 9 is refused, 10 is accepted', async () => {
    const a = await login('admin1');
    const roleId = ctx.roles.find((r) => r.systemKey === 'user')!.id;
    const user = (password: string, n: string) => a.agent.post('/api/admin/users').set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send({ username: n, email: `${n}@example.com`, displayName: n, department: null, roleId, password });
    await user(body9, 'nine').expect(400);
    const ok = await user(body10, 'tenchar').expect(201);
    const reset = (password: string) => a.agent.post(`/api/admin/users/${(ok.body as { id: string }).id}/password`).set('Origin', ORIGIN).set('X-CSRF-Token', a.csrf).send({ password });
    await reset(body9).expect(400);
    await reset('z9y8x7w6v5').expect(204);
  });
  it('changing your own password: 9 is refused, 10 works and can log in afterwards', async () => {
    const v = await login('viewer');
    const change = (newPassword: string) => v.agent.post('/api/auth/password').set('Origin', ORIGIN).set('X-CSRF-Token', v.csrf).send({ currentPassword: 'correct-horse-battery', newPassword });
    await change(body9).expect(400);
    await change(body10).expect(204);
    await request(app).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@example.com', password: body10 }).expect(204);
  });
});
