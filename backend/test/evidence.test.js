import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { contentHash } from '../src/services/requests.js';
import { tempDir } from './helpers.js';
import { PDF, createWorld } from './world.js';

const run = promisify(execFile);
let w, sara, id, publicId;
beforeAll(async () => {
  w = await createWorld();
  sara = await w.as('sara');
  id = (await sara.submit({ title: 'Secret project', description: 'Very private', amount: '1234.56' })).body.id;
  publicId = (await sara.get(`/api/requests/${id}`)).body.publicId;
});
afterAll(() => w.close());

const approve = async () => { for (const key of ['omar', 'bilal']) await (await w.as(key)).decide(id, 'approve', 'Internal comment'); };
async function unpack() {
  const dir = tempDir('pack');
  const pack = await sara.get(`/api/requests/${id}/evidence`);
  expect(pack.status).toBe(200);
  writeFileSync(path.join(dir, 'pack.zip'), pack.body);
  await run('unzip', ['-q', 'pack.zip'], { cwd: dir });
  return dir;
}
const verify = (dir) => run('bash', ['verify.sh'], { cwd: dir }).then(({ stdout }) => ({ code: 0, stdout }), (e) => ({ code: e.code, stdout: e.stdout }));

test('there is no evidence pack before the request is finished', async () => {
  expect((await sara.get(`/api/requests/${id}/evidence`)).status).toBe(409);
});

describe('evidence pack', () => {
  beforeAll(approve);

  test('verifies with nothing but OpenSSL', async () => {
    const dir = await unpack();
    expect(readFileSync(path.join(dir, 'document/invoice.pdf')).equals(PDF)).toBe(true);
    expect(readFileSync(path.join(dir, 'certificate.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
    const result = await verify(dir);
    expect(result.stdout).toContain('Omar Siddiqui');
    expect(result.code, result.stdout).toBe(0);
  });

  test.each([
    ['document/invoice.pdf'], ['decisions/step-1/payload.json'], ['decisions/step-2/signature.sig'], ['decisions/step-1/timestamp.tsr'], ['request.json'],
  ])('fails if %s changes, even with a rebuilt manifest', async (file) => {
    const dir = await unpack();
    const target = path.join(dir, file);
    if (file.endsWith('.tsr')) writeFileSync(target, readFileSync(path.join(dir, 'decisions/step-2/timestamp.tsr')));
    else appendFileSync(target, 'x');
    await run('bash', ['-c', 'cut -c67- MANIFEST.sha256 | xargs -d "\\n" sha256sum > m && mv m MANIFEST.sha256'], { cwd: dir });
    expect((await verify(dir)).code).not.toBe(0);
  });
});

describe('an incomplete or misleading pack', () => {
  test('states the outcome', async () => {
    expect((await verify(await unpack())).stdout).toContain('OUTCOME: approved, 2 of 2 steps');
  });

  test('fails when a decision was left out', async () => {
    const dir = await unpack();
    await run('bash', ['-c', 'rm -r decisions/step-2 && sed -i /step-2/d MANIFEST.sha256'], { cwd: dir });
    const result = await verify(dir);
    expect(result.code).not.toBe(0);
    expect(result.stdout).toContain('incomplete');
  });

  test('fails when one decision is passed off as another step', async () => {
    const dir = await unpack();
    await run('bash', ['-c', 'rm -r decisions/step-2 && cp -r decisions/step-1 decisions/step-2 && find . -type f ! -name MANIFEST.sha256 ! -name pack.zip -printf "%P\\0" | xargs -0 sha256sum > m && mv m MANIFEST.sha256'], { cwd: dir });
    expect((await verify(dir)).code).not.toBe(0);
  });
});

describe('a stored record that was changed in the database', () => {
  const stored = () => w.root.db('approvalchain').collection('requests');
  const publicCheck = async (link) => (await w.anonymous().get(`/api/verify/${link}`));

  /** Change the record, look at the public page, then put the record back. */
  async function whenChanged(_id, change) {
    const before = await stored().findOne({ _id });
    await stored().updateOne({ _id }, change);
    const result = await publicCheck(before.publicId);
    await stored().replaceOne({ _id }, before);
    expect((await publicCheck(before.publicId)).body.verification.ok).toBe(true);
    return result;
  }

  test('an approval nobody signed is not genuine', async () => {
    const pending = w.id((await sara.submit()).body.id);
    const { body } = await whenChanged(pending, { $set: { status: 'approved', closedAt: new Date() } });
    expect(body.verification.ok).toBe(false);
    expect(body.verification.checks.find((c) => c.id === 'outcome').ok).toBe(false);
  });

  test('neither is one whose chain was emptied and hashed again', async () => {
    const _id = w.id((await sara.submit()).body.id);
    const request = await stored().findOne({ _id });
    const { body } = await whenChanged(_id, { $set: { steps: [], status: 'approved', closedAt: new Date(), contentHash: contentHash({ ...request, steps: [] }) } });
    expect(body.verification.ok).toBe(false);
  });

  test.each([
    ['a rejection shown as an approval', { 'steps.1.status': 'rejected' }],
    ['another approver', { 'steps.0.decidedBy.name': 'Somebody Else' }],
    ['an unreadable certificate', { 'steps.0.certPem': 'garbage' }],
    ['a missing approver', { 'steps.0.decidedBy': null }],
    ['an unreadable timestamp', { 'steps.0.tsToken': null }],
    ['another closing time', { closedAt: new Date(0) }],
  ])('%s is reported, not crashed on', async (_name, fields) => {
    const { status, body } = await whenChanged(w.id(id), { $set: fields });
    expect(status).toBe(200);
    expect(body.verification.ok).toBe(false);
  });

  test('a withdrawn request is still a genuine record', async () => {
    const { id: other } = (await sara.submit()).body;
    await sara.post(`/api/requests/${other}/withdraw`);
    expect((await sara.get(`/api/requests/${other}/verify`)).body.ok).toBe(true);
  });
});

describe('public verification', () => {
  test('shows who and when, with live checks, to anyone holding the link', async () => {
    const { status, body } = await w.anonymous().get(`/api/verify/${publicId}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'approved', verification: { ok: true } });
    expect(body.steps.map((s) => s.name)).toEqual(['Omar Siddiqui', 'Bilal Khan']);
    expect(body.trust.signingCa).toMatch(/^[0-9A-F:]{95}$/);
  });

  test('reveals nothing confidential', async () => {
    const text = JSON.stringify((await w.anonymous().get(`/api/verify/${publicId}`)).body);
    for (const secret of ['Secret project', 'Very private', '1234.56', 'Internal comment', '@example.test', '127.0.0.1', 'invoice.pdf', id]) expect(text).not.toContain(secret);
  });

  test('an unknown link is simply not found', async () => {
    expect((await w.anonymous().get('/api/verify/nope')).status).toBe(404);
  });
});
