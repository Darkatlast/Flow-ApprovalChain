import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createTsa } from '../../tsa/server.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { ensureAdmin, seedDemo } from '../src/seed.js';
import { createServices } from '../src/services/index.js';
import { APP_MONGO_URL, MASTER_KEY, listen, resetDatabases, tempDir } from './helpers.js';

const start = async (env, { keepData = false } = {}) => {
  if (!keepData) await resetDatabases();
  const tsa = await createTsa(tempDir('tsa'));
  const tsaHttp = await listen(tsa.app);
  const services = await createServices(loadConfig({
    MONGO_URL: APP_MONGO_URL, MASTER_KEY: MASTER_KEY.toString('base64'), PUBLIC_URL: 'http://localhost:8088',
    TSA_URL: tsaHttp.url, TSA_CA_FILE: tsa.caFile, LOG_LEVEL: 'silent', ...env,
  }));
  const http = await listen(createApp(services));
  const call = async (path, body) => {
    const response = await fetch(http.url + path, body && {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-approvalchain': '1' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { services, call, close: async () => { await http.close(); await tsaHttp.close(); await services.close(); } };
};

describe('demo mode', () => {
  let s;
  beforeAll(async () => { s = await start({ DEMO_MODE: 'true' }); await ensureAdmin(s.services); await seedDemo(s.services); });
  afterAll(() => s.close());

  test('the published admin login works', async () => {
    const response = await s.call('/api/auth/login', { email: 'admin@gmail.com', password: 'Admin@123' });
    expect(response).toMatchObject({ status: 200, body: { role: 'admin' } });
  });

  test('every sample request and the audit chain verify', async () => {
    const all = await s.services.requests.collection.find().toArray();
    expect(new Set(all.map((r) => r.status))).toEqual(new Set(['approved', 'rejected', 'pending']));
    for (const r of all) expect((await s.services.requests.verify(String(r._id))).ok, r.ref).toBe(true);
    expect((await s.services.audit.verify()).ok).toBe(true);
  });

  test('starting again adds nothing', async () => {
    const count = () => s.services.requests.collection.countDocuments();
    const before = await count();
    await ensureAdmin(s.services);
    await seedDemo(s.services);
    expect(await count()).toBe(before);
  });

  test('the demo authenticator gives a code that works, and never one for the admin', async () => {
    const { people } = (await s.call('/api/demo/authenticator')).body;
    expect(people.map((p) => p.email)).not.toContain('admin@gmail.com');
    const manager = people.find((p) => p.role === 'manager');
    const user = await s.services.users.byEmail(manager.email);
    await expect(s.services.mfa.verifyTotp(user, manager.code)).resolves.not.toThrow();
  });
});

test('a demo database cannot be carried into real use, nor a real one into demo mode', async () => {
  const real = { ADMIN_EMAIL: 'root@example.test', ADMIN_PASSWORD: 'a-long-unique-password' };
  const demo = await start({ DEMO_MODE: 'true' });
  await ensureAdmin(demo.services);
  const reopened = await start(real, { keepData: true });
  await expect(ensureAdmin(reopened.services)).rejects.toThrow(/demo accounts/);
  await demo.close();
  await reopened.close();

  const live = await start(real);
  await ensureAdmin(live.services);
  const mixed = await start({ DEMO_MODE: 'true' }, { keepData: true });
  await expect(ensureAdmin(mixed.services)).rejects.toThrow(/real accounts/);
  await live.close();
  await mixed.close();
});

test('sample data that was interrupted halfway says how to recover', async () => {
  const s = await start({ DEMO_MODE: 'true' });
  await ensureAdmin(s.services);
  await s.services.db.main.collection('meta').insertOne({ _id: 'demo-started' });
  await expect(seedDemo(s.services)).rejects.toThrow(/down -v/);
  await s.close();
});

test('outside demo mode there are no demo routes, accounts or passwords', async () => {
  const s = await start({ ADMIN_EMAIL: 'root@example.test', ADMIN_PASSWORD: 'a-long-unique-password' });
  await ensureAdmin(s.services);
  expect((await s.call('/api/demo/authenticator')).status).toBe(404);
  expect((await s.call('/api/demo/accounts')).status).toBe(404);
  expect((await s.call('/api/auth/login', { email: 'admin@gmail.com', password: 'Admin@123' })).status).toBe(401);
  expect((await s.call('/api/auth/login', { email: 'root@example.test', password: 'a-long-unique-password' })).status).toBe(200);
  await s.close();
});
