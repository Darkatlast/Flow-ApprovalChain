import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTsa } from '../../tsa/server.js';
import { TsaClient, TsaUnavailable } from '../src/lib/tsa.js';
import { sha256 } from '../src/lib/crypto.js';
import { listen, tempDir } from './helpers.js';

let tsa, http, client;
beforeAll(async () => {
  tsa = await createTsa(tempDir('tsa'));
  http = await listen(tsa.app);
  client = new TsaClient({ url: http.url, caFile: tsa.caFile });
});
afterAll(() => http.close());

test('a stamped digest verifies and carries the current time', async () => {
  const stamp = await client.stamp(sha256('hello'));
  expect(Math.abs(new Date(stamp.time) - Date.now())).toBeLessThan(5000);
  expect(await client.verify(sha256('hello'), stamp.token)).toEqual({ ok: true, time: stamp.time });
});

test('a token does not verify for another digest', async () => {
  const stamp = await client.stamp(sha256('hello'));
  expect((await client.verify(sha256('hello2'), stamp.token)).ok).toBe(false);
});

test('a token from another authority does not verify', async () => {
  const other = await createTsa(tempDir('tsa-other'));
  const otherHttp = await listen(other.app);
  const { token } = await new TsaClient({ url: otherHttp.url, caFile: other.caFile }).stamp(sha256('hello'));
  await otherHttp.close();
  expect((await client.verify(sha256('hello'), token)).ok).toBe(false);
});

test('ten stamps at once all succeed with different serials', async () => {
  const stamps = await Promise.all(Array.from({ length: 10 }, (_, i) => client.stamp(sha256(String(i)))));
  expect(new Set(stamps.map((s) => s.serial)).size).toBe(10);
});

test('an unreachable service throws TsaUnavailable', async () => {
  const dead = new TsaClient({ url: 'http://127.0.0.1:1', caFile: tsa.caFile });
  await expect(dead.stamp(sha256('x'))).rejects.toBeInstanceOf(TsaUnavailable);
});
