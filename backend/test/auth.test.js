import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { totp } from '../src/services/mfa.js';
import { PASSWORD, createWorld } from './world.js';

let w;
beforeAll(async () => { w = await createWorld(); });
afterAll(() => w.close());

test('TOTP matches the RFC 6238 vectors (SHA-1, last six digits)', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  const at = (seconds) => totp(secret, Math.floor(seconds / 30));
  expect([at(59), at(1111111109), at(1234567890), at(20000000000)]).toEqual(['287082', '081804', '005924', '353130']);
});

describe('sign-in', () => {
  test('a correct password opens a session with a hardened cookie', async () => {
    const c = w.anonymous();
    const response = await c.post('/api/auth/login', { email: 'SARA@example.test', password: PASSWORD });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/i);
    const me = await c.get('/api/auth/me');
    expect(me.body).toMatchObject({ name: 'Sara Ahmed', role: 'employee' });
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|secretEnc|privEnc/);
  });

  test('wrong password and unknown email look the same', async () => {
    const a = await w.anonymous().post('/api/auth/login', { email: 'nadia@example.test', password: 'nope' });
    const b = await w.anonymous().post('/api/auth/login', { email: 'nobody@example.test', password: 'nope' });
    expect([a.status, a.body]).toEqual([401, b.body]);
  });

  test('five failures lock the account, even for the right password', async () => {
    const c = w.anonymous();
    for (let i = 0; i < 5; i++) await c.post('/api/auth/login', { email: 'zoya@example.test', password: 'nope' });
    expect((await c.post('/api/auth/login', { email: 'zoya@example.test', password: PASSWORD })).status).toBe(429);
  });

  test('query operators in place of strings are refused', async () => {
    expect((await w.anonymous().post('/api/auth/login', { email: { $ne: null }, password: { $ne: null } })).status).toBe(400);
  });

  test('sign-out ends the session on the server', async () => {
    const c = await w.as('sara');
    const cookies = new Map(c.cookies);
    await c.post('/api/auth/logout');
    c.cookies = cookies;
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });

  test('a change without the anti-CSRF header is refused', async () => {
    const c = await w.as('sara');
    expect((await c.call('POST', '/api/auth/logout', {}, { 'x-approvalchain': '' })).status).toBe(403);
  });
});

describe('roles', () => {
  test('admin areas refuse everyone else', async () => {
    const c = await w.as('nadia');
    for (const path of ['/api/users', '/api/security/overview', '/api/audit']) expect((await c.get(path)).status, path).toBe(403);
    expect((await c.post('/api/policies', {})).status).toBe(403);
    expect((await w.anonymous().get('/api/requests')).status).toBe(401);
  });
});

describe('user administration', () => {
  const person = { name: 'New Person', email: 'new@example.test', role: 'finance', department: 'Finance', title: 'Analyst' };

  test('a new person gets a one-time password they must replace', async () => {
    const admin = await w.as('admin');
    const created = await admin.post('/api/users', person);
    expect(created.status).toBe(201);
    const c = w.anonymous();
    await c.post('/api/auth/login', { email: person.email, password: created.body.temporaryPassword });
    expect((await c.get('/api/requests')).body.error.code).toBe('password_change_required');
    expect((await c.post('/api/account/password', { current: created.body.temporaryPassword, next: 'short' })).status).toBe(400);
    expect((await c.post('/api/account/password', { current: created.body.temporaryPassword, next: 'A-better-pass-9' })).status).toBe(200);
    expect((await c.get('/api/requests')).status).toBe(200);
  });

  test('deactivation ends open sessions and an admin cannot deactivate themselves', async () => {
    const admin = await w.as('admin');
    const zed = await admin.post('/api/users', { ...person, email: 'zed@example.test' });
    const c = w.anonymous();
    await c.post('/api/auth/login', { email: 'zed@example.test', password: zed.body.temporaryPassword });
    expect((await admin.call('PATCH', `/api/users/${zed.body.user.id}`, { active: false })).status).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(401);
    expect((await admin.call('PATCH', `/api/users/${w.people.admin._id}`, { active: false })).status).toBe(400);
  });

  test('a duplicate email is a clear conflict', async () => {
    const admin = await w.as('admin');
    expect((await admin.post('/api/users', { ...person, email: 'sara@example.test' })).status).toBe(409);
  });
});

describe('authenticator enrolment', () => {
  test('needs the password, then a working code', async () => {
    const admin = await w.as('admin');
    await admin.post(`/api/users/${w.people.hina._id}/reset-mfa`);
    const c = await w.as('hina');
    expect((await c.get('/api/auth/me')).body.mfa).toEqual({ totp: false, passkeys: [] });
    expect((await c.post('/api/account/totp/setup', { password: 'wrong' })).status).toBe(403);
    const setup = await c.post('/api/account/totp/setup', { password: PASSWORD });
    expect(setup.body.uri).toMatch(/^otpauth:\/\/totp\//);
    const code = totp(setup.body.secret, Math.floor(Date.now() / 30_000));
    expect((await c.post('/api/account/totp/confirm', { code: code === '000000' ? '111111' : '000000' })).status).toBe(400);
    expect((await c.post('/api/account/totp/confirm', { code })).status).toBe(200);
    expect((await c.get('/api/auth/me')).body.mfa.totp).toBe(true);
  });

  test('passkey options are tied to this site and need the password', async () => {
    const c = await w.as('omar');
    expect((await c.post('/api/account/passkeys/options', { password: 'wrong' })).status).toBe(403);
    const options = await c.post('/api/account/passkeys/options', { password: PASSWORD });
    expect(options.body.rp.id).toBe('localhost');
    expect(options.body.authenticatorSelection.userVerification).toBe('required');
  });
});

test('guessing codes in parallel does not get round the limit of five', async () => {
  const { mfa, attempts } = w.services;
  const user = await w.services.users.byId(w.people.nadia._id);
  await attempts.clear(`mfa-lock:${user._id}`);
  const results = await Promise.allSettled(Array.from({ length: 30 }, () => mfa.verifyTotp(user, '000000')));
  expect(results.filter((r) => r.reason?.code === 'wrong_code').length).toBeLessThanOrEqual(5);
  expect(results.filter((r) => r.reason?.code === 'mfa_locked').length).toBeGreaterThanOrEqual(25);
});

test('an account an administrator just created counts as recently reset', async () => {
  const admin = await w.as('admin');
  const { body } = await admin.post('/api/users', { name: 'Quick Hire', email: 'quick@example.test', role: 'director', department: 'Executive', title: 'Director' });
  expect((await w.services.users.byId(body.user.id)).credentialResetAt).toBeInstanceOf(Date);
});
