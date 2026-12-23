import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { canonicalJson, createVault, hashPassword, sha256, sign, verifyPassword, verifySignature } from '../src/lib/crypto.js';
import { Keystore } from '../src/lib/keystore.js';
import { connect } from '../src/db.js';
import { APP_MONGO_URL, MASTER_KEY, resetDatabases } from './helpers.js';

describe('canonical JSON', () => {
  test('gives the same bytes whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 1, x: 2 }], c: null } }))
      .toBe(canonicalJson({ a: { c: null, d: [1, { x: 2, y: 1 }] }, b: 1 }));
  });
  test('writes dates as ISO strings and drops undefined', () => {
    expect(canonicalJson({ at: new Date(0), gone: undefined })).toBe('{"at":"1970-01-01T00:00:00.000Z"}');
  });
  test('sha256 matches the published vector for "abc"', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('secrets at rest', () => {
  const vault = createVault(MASTER_KEY);
  test('round-trips', () => {
    expect(vault.open(vault.seal('secret', 'user:1'), 'user:1')).toBe('secret');
  });
  test('refuses a blob moved to another owner', () => {
    const blob = vault.seal('secret', 'user:1');
    expect(() => vault.open(blob, 'user:2')).toThrow();
  });
  test('refuses a modified blob', () => {
    const bytes = Buffer.from(vault.seal('secret', 'user:1'), 'base64');
    bytes[bytes.length - 1] ^= 1;
    expect(() => vault.open(bytes.toString('base64'), 'user:1')).toThrow();
  });
});

describe('passwords', () => {
  test('verifies the right password only', async () => {
    const hash = await hashPassword('Admin@123');
    expect(hash).not.toContain('Admin@123');
    expect(await verifyPassword('Admin@123', hash)).toBe(true);
    expect(await verifyPassword('admin@123', hash)).toBe(false);
  });
});

describe('database-backed keys', () => {
  let db;
  beforeAll(async () => { await resetDatabases(); db = await connect(APP_MONGO_URL); });
  afterAll(() => db.close());

  test('issues signing certificates that chain to the internal CA', async () => {
    const vault = createVault(MASTER_KEY);
    const keys = await Keystore.load(db.main, vault);
    const issued = await keys.issue('user:42', { commonName: 'Nadia Hussain', email: 'director@example.test' });
    const signature = sign(vault.open(issued.privEnc, 'user:42'), 'payload');
    expect(verifySignature(issued.certPem, 'payload', signature, keys.caPem)).toBe(true);
    expect(verifySignature(issued.certPem, 'payload!', signature, keys.caPem)).toBe(false);

    const otherCa = (await Keystore.create(vault)).caPem;
    expect(verifySignature(issued.certPem, 'payload', signature, otherCa)).toBe(false);
  });

  test('loads the same CA on the next start', async () => {
    const vault = createVault(MASTER_KEY);
    const first = await Keystore.load(db.main, vault);
    const second = await Keystore.load(db.main, vault);
    expect(second.caPem).toBe(first.caPem);
  });

  test('the app account cannot change or delete audit records', async () => {
    await db.audit.collection('events').insertOne({ seq: -1 });
    await expect(db.audit.collection('events').updateOne({ seq: -1 }, { $set: { x: 1 } })).rejects.toThrow(/not authorized/i);
    await expect(db.audit.collection('events').deleteOne({ seq: -1 })).rejects.toThrow(/not authorized/i);
    await expect(db.audit.dropDatabase()).rejects.toThrow(/not authorized/i);
  });
});
