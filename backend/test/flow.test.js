import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sha256 } from '../src/lib/crypto.js';
import { PDF, createWorld } from './world.js';

let w, admin, sara, omar, hina, bilal, nadia;
beforeAll(async () => {
  w = await createWorld();
  [admin, sara, omar, hina, bilal, nadia] = await Promise.all(['admin', 'sara', 'omar', 'hina', 'bilal', 'nadia'].map(w.as));
});
afterAll(() => w.close());

const submit = async (client, fields) => {
  const response = await client.submit(fields);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.id;
};
const load = async (client, id) => (await client.get(`/api/requests/${id}`)).body;
const raw = (name) => w.root.db('approvalchain').collection(name);

describe('a request that goes all the way', () => {
  let id;
  test('is hashed on submission and gets the chain for its amount', async () => {
    id = await submit(sara, { amount: '9000' });
    const request = await load(sara, id);
    expect(request).toMatchObject({ status: 'pending', department: 'Operations', policy: { name: 'Large purchase' }, currentStep: 0 });
    expect(request.document.sha256).toBe(sha256(PDF));
    expect(request.steps.map((s) => s.role)).toEqual(['manager', 'finance', 'director']);
  });

  test('is signed, timestamped and sealed at each step', async () => {
    for (const client of [omar, bilal, nadia]) {
      await client.get(`/api/requests/${id}/document`);
      const response = await client.decide(id);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
    const request = await load(sara, id);
    expect(request.status).toBe('approved');
    expect(request.steps.map((s) => s.decidedBy.name)).toEqual(['Omar Siddiqui', 'Bilal Khan', 'Nadia Hussain']);
    const verified = (await sara.get(`/api/requests/${id}/verify`)).body;
    expect(verified.ok, JSON.stringify(verified.checks.filter((c) => !c.ok))).toBe(true);
    expect((await admin.post('/api/audit/verify')).body.ok).toBe(true);
  });

  test('fails verification if a stored decision or document is altered', async () => {
    const _id = w.id(id);
    const original = await raw('requests').findOne({ _id });
    await raw('requests').updateOne({ _id }, { $set: { 'steps.1.decidedBy.name': 'Someone Else' } });
    expect((await sara.get(`/api/requests/${id}/verify`)).body.ok).toBe(false);
    await raw('requests').updateOne({ _id }, { $set: { steps: original.steps, amount: 1 } });
    expect((await sara.get(`/api/requests/${id}/verify`)).body.ok).toBe(false);
    await raw('requests').replaceOne({ _id }, original);
    const document = await raw('documents').findOne({ _id });
    await raw('documents').updateOne({ _id }, { $set: { data: Buffer.from('%PDF-forged') } });
    expect((await sara.get(`/api/requests/${id}/verify`)).body.ok).toBe(false);
    expect((await sara.get(`/api/requests/${id}/document`)).status).toBe(409);
    await raw('documents').replaceOne({ _id }, document);
    expect((await sara.get(`/api/requests/${id}/verify`)).body.ok).toBe(true);
  });
});

test('a rejection needs a reason and stops the chain', async () => {
  const id = await submit(sara);
  expect((await omar.decide(id, 'reject', '')).status).toBe(400);
  expect((await omar.decide(id, 'reject', 'Wrong supplier')).status).toBe(200);
  expect(await load(sara, id)).toMatchObject({ status: 'rejected' });
  expect((await bilal.decide(id)).status).toBe(403);
});

test('self-approval is blocked and raises an alert', async () => {
  const id = await submit(omar);
  const response = await omar.decide(id);
  expect(response.status).toBe(403);
  expect(response.body.error.code).toBe('self_approval');
  const { alerts } = (await admin.get('/api/security/overview')).body;
  expect(alerts.find((a) => a.requestId === id)).toMatchObject({ user: { name: 'Omar Siddiqui' }, signals: [{ code: 'self_approval' }] });
  expect((await hina.decide(id)).status).toBe(200);
});

test('an admin cannot approve', async () => {
  const id = await submit(sara);
  const response = await admin.post(`/api/requests/${id}/stepup/totp`, { decision: 'approve', code: '123456' });
  expect(response.body.error.code).toBe('admin_cannot_approve');
});

test('someone unconnected cannot see a request', async () => {
  const id = await submit(omar);
  expect((await sara.get(`/api/requests/${id}`)).status).toBe(404);
  expect((await sara.get(`/api/requests/${id}/document`)).status).toBe(404);
});

describe('approval tokens', () => {
  test('work once, for one decision, by one person', async () => {
    const id = await submit(sara);
    const { token } = (await omar.stepUp(id, 'approve')).body;
    const use = (client, decision) => client.post(`/api/requests/${id}/decision`, { token, decision, comment: 'x' });
    expect((await use(omar, 'reject')).body.error.code).toBe('invalid_token');
    expect((await use(hina, 'approve')).body.error.code).toBe('invalid_token');
    expect((await use(omar, 'approve')).status).toBe(200);
    expect((await use(omar, 'approve')).status).not.toBe(200);
  });

  test('do not work on another request, after expiry, or when altered', async () => {
    const [a, b] = [await submit(sara), await submit(sara)];
    const { token } = (await omar.stepUp(a)).body;
    const use = (id, t) => omar.post(`/api/requests/${id}/decision`, { token: t, decision: 'approve', comment: '' });
    expect((await use(b, token)).body.error.code).toBe('invalid_token');
    expect((await use(a, `${token.slice(0, -4)}AAAA`)).body.error.code).toBe('invalid_token');
    await raw('tokens').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await use(a, token)).body.error.code).toBe('invalid_token');
  });

  test('need a fresh authenticator code each time', async () => {
    const [a, b] = [await submit(sara), await submit(sara)];
    const code = await omar.code();
    expect((await omar.post(`/api/requests/${a}/stepup/totp`, { decision: 'approve', code })).status).toBe(200);
    expect((await omar.post(`/api/requests/${b}/stepup/totp`, { decision: 'approve', code })).body.error.code).toBe('wrong_code');
  });
});

test('two managers deciding at once leave exactly one decision', async () => {
  const id = await submit(sara);
  const [a, b] = [(await omar.stepUp(id)).body.token, (await hina.stepUp(id)).body.token];
  const post = (client, token) => client.post(`/api/requests/${id}/decision`, { token, decision: 'approve', comment: '' });
  const statuses = (await Promise.all([post(omar, a), post(omar, a), post(hina, b)])).map((r) => r.status);
  expect(statuses.filter((s) => s === 200)).toHaveLength(1);
  const events = await w.root.db('approvalchain_audit').collection('events').countDocuments({ action: 'request.step_approved', target: id });
  expect(events).toBe(1);
  expect((await load(sara, id)).currentStep).toBe(1);
});

test('without the timestamp service nothing is recorded and the step stays open', async () => {
  const id = await submit(sara);
  const { token } = (await omar.stepUp(id)).body;
  const decide = () => omar.post(`/api/requests/${id}/decision`, { token, decision: 'approve', comment: '' });
  const { tsa } = w.services;
  const url = tsa.url;
  tsa.url = 'http://127.0.0.1:1';
  expect((await decide()).status).toBe(503);
  expect((await load(sara, id)).currentStep).toBe(0);
  tsa.url = url;
  expect((await decide()).status).toBe(200);
});

test('editing a policy does not change a request already in progress', async () => {
  const id = await submit(sara);
  const { policies } = (await admin.get('/api/policies')).body;
  const { id: policyId, version, updatedAt, ...small } = policies.find((p) => p.name === 'Small purchase');
  const edited = await admin.call('PUT', `/api/policies/${policyId}`, { ...small, steps: [small.steps[1]] });
  expect(edited.body.version).toBe(version + 1);
  expect((await load(sara, id)).steps).toHaveLength(2);
  expect((await load(sara, await submit(sara))).steps).toHaveLength(1);
  await admin.call('PUT', `/api/policies/${policyId}`, small);
});

test('submission is refused when nobody could approve a step', async () => {
  const zoya = await w.as('zoya'); // the only manager in Marketing
  const response = await zoya.submit();
  expect(response.status).toBe(422);
  expect(response.body.error.code).toBe('no_eligible_approver');
});

describe('uploads', () => {
  const file = (bytes, name, type) => ({ bytes: Buffer.from(bytes), name, type });
  test.each([
    ['no file', null, 400],
    ['an empty file', file('', 'a.pdf', 'application/pdf'), 400],
    ['HTML named .pdf', file('<html><script>alert(1)</script>', 'a.pdf', 'application/pdf'), 415],
    ['an unsupported type', file('MZ', 'a.exe', 'application/octet-stream'), 415],
    ['a file over 10 MB', { bytes: Buffer.alloc(10 * 1024 * 1024 + 1, 65), name: 'a.txt', type: 'text/plain' }, 413],
  ])('%s is refused', async (_name, upload, status) => {
    const response = await sara.submit({}, upload);
    expect(response.status).toBe(status);
    expect(response.body.error.message).toBeTruthy();
  });
  test('the file name cannot carry a path or markup', async () => {
    const response = await sara.submit({}, { bytes: PDF, name: '../../etc/<b>x".pdf', type: 'application/pdf' });
    expect((await load(sara, response.body.id)).document.filename).toMatch(/^[\w .()-]+\.pdf$/);
  });
  test.each([['-5'], ['abc'], ['1e400']])('amount %s is refused', async (amount) => {
    expect((await sara.submit({ amount })).status).toBe(400);
  });
});

describe('delegation', () => {
  const day = 86_400_000;
  const window = (from, to) => ({ startsAt: new Date(Date.now() + from).toISOString(), endsAt: new Date(Date.now() + to).toISOString(), reason: 'Leave' });

  test('lets a colleague decide, on the record, until it is revoked', async () => {
    const given = await nadia.post('/api/delegations', { toId: String(w.people.zoya._id), ...window(-1000, day) });
    expect(given.status).toBe(201);
    const zoya = await w.as('zoya');
    const id = await submit(sara, { amount: '9000' });
    await omar.decide(id);
    await bilal.decide(id);
    expect((await zoya.get('/api/requests?scope=inbox')).body.requests.map((r) => r.id)).toContain(id);
    expect((await zoya.decide(id)).status).toBe(200);
    expect((await load(sara, id)).steps[2]).toMatchObject({ decidedBy: { name: 'Zoya Malik' }, onBehalfOf: { name: 'Nadia Hussain' } });

    await nadia.call('DELETE', `/api/delegations/${given.body.id}`);
    const next = await submit(sara, { amount: '9000' });
    await omar.decide(next);
    await bilal.decide(next);
    expect((await zoya.decide(next)).status).toBe(403);
  });

  test('refuses employees, admins, oneself, and windows that are over or too long', async () => {
    const give = (toId, dates = window(0, day)) => nadia.post('/api/delegations', { toId: String(toId), ...dates });
    expect((await give(w.people.sara._id)).status).toBe(400);
    expect((await give(w.people.admin._id)).status).toBe(400);
    expect((await give(w.people.nadia._id)).status).toBe(400);
    expect((await give(w.people.bilal._id, window(-2 * day, -day))).status).toBe(400);
    expect((await give(w.people.bilal._id, window(0, 400 * day))).status).toBe(400);
    expect((await sara.post('/api/delegations', { toId: String(w.people.bilal._id), ...window(0, day) })).status).toBe(403);
  });
});

test('amounts just under a stricter policy are flagged', async () => {
  const id = await submit(sara, { amount: '4900' });
  const { alerts } = (await admin.get('/api/security/overview')).body;
  expect(alerts.find((a) => a.requestId === id).signals[0].code).toBe('near_threshold');
});

test('an admin can close an alert once, with a note', async () => {
  const [alert] = (await admin.get('/api/security/overview')).body.alerts.filter((a) => a.status === 'open');
  const review = (body) => admin.post(`/api/security/alerts/${alert.id}/review`, body);
  expect((await review({ outcome: 'cleared', note: '' })).status).toBe(400);
  expect((await review({ outcome: 'cleared', note: 'Checked with Omar' })).status).toBe(200);
  expect((await review({ outcome: 'confirmed', note: 'again' })).status).toBe(409);
});

test('only the submitter can withdraw, and only while pending', async () => {
  const id = await submit(sara);
  expect((await omar.post(`/api/requests/${id}/withdraw`)).status).toBe(403);
  expect((await sara.post(`/api/requests/${id}/withdraw`)).status).toBe(200);
  expect((await sara.post(`/api/requests/${id}/withdraw`)).status).toBe(409);
});
