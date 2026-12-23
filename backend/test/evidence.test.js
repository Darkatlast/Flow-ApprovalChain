import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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
