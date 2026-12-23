import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTsa } from '../../tsa/server.js';
import { connect } from '../src/db.js';
import { createVault } from '../src/lib/crypto.js';
import { Keystore } from '../src/lib/keystore.js';
import { TsaClient } from '../src/lib/tsa.js';
import { Audit, eventHash, GENESIS } from '../src/services/audit.js';
import { APP_MONGO_URL, MASTER_KEY, listen, resetDatabases, rootClient, tempDir } from './helpers.js';

let db, root, audit, http, keys, tsaClient;
beforeAll(async () => {
  const tsa = await createTsa(tempDir('tsa'));
  http = await listen(tsa.app);
  tsaClient = new TsaClient({ url: http.url, caFile: tsa.caFile });
  root = await rootClient();
});
beforeEach(async () => {
  await db?.close();
  await resetDatabases();
  db = await connect(APP_MONGO_URL);
  keys = await Keystore.load(db.main, createVault(MASTER_KEY));
  audit = new Audit({ db, keys, tsa: tsaClient });
});
afterAll(async () => { await db.close(); await root.close(); await http.close(); });

const add = (n) => audit.append({ actor: { id: 'u1', name: 'Sara' }, action: 'test.event', target: `t${n}`, details: { n } });
const events = () => root.db('approvalchain_audit').collection('events');

test('concurrent writers produce one unbroken chain', async () => {
  const second = new Audit({ db, keys, tsa: tsaClient }); // a second API process
  await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? add(i) : second.append({ action: 'other', target: String(i) }))));
  const result = await audit.verify();
  expect(result).toMatchObject({ ok: true, events: 50, brokenAt: null });
});

test('an edited event is located', async () => {
  for (let i = 1; i <= 5; i++) await add(i);
  await events().updateOne({ seq: 3 }, { $set: { 'details.n': 999 } });
  expect(await audit.verify()).toMatchObject({ ok: false, brokenAt: 3 });
});

test('a deleted event is located', async () => {
  for (let i = 1; i <= 5; i++) await add(i);
  await events().deleteOne({ seq: 3 });
  expect(await audit.verify()).toMatchObject({ ok: false, brokenAt: 3 });
});

test('removing the newest events is caught by the seal', async () => {
  for (let i = 1; i <= 5; i++) await add(i);
  await audit.sealHead('test');
  await events().deleteMany({ seq: { $gt: 3 } });
  expect(await audit.verify()).toMatchObject({ ok: false, brokenAt: 4 });
});

test('rebuilding every hash after an edit is caught by the seal', async () => {
  for (let i = 1; i <= 5; i++) await add(i);
  await audit.sealHead('test');
  let prevHash = GENESIS;
  for (const event of await events().find().sort({ seq: 1 }).toArray()) {
    if (event.seq === 2) event.details = { n: 'forged' };
    event.prevHash = prevHash;
    event.hash = eventHash(event);
    prevHash = event.hash;
    await events().replaceOne({ _id: event._id }, event);
  }
  const result = await audit.verify();
  expect(result.ok).toBe(false);
  expect(result.reason).toMatch(/seal/i);
});

test('a forged seal is rejected', async () => {
  await add(1);
  await audit.sealHead('test');
  await root.db('approvalchain_audit').collection('seals').updateOne({}, { $set: { signature: 'AAAA' } });
  expect((await audit.verify()).ok).toBe(false);
});
