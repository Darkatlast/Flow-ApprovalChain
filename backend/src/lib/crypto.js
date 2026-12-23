import {
  X509Certificate, createCipheriv, createDecipheriv, createHash, createPrivateKey, createVerify, createSign,
  randomBytes, scrypt as scryptCb, timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);

/** Same value in, same bytes out: keys sorted, dates as ISO strings, undefined dropped. */
export function canonicalJson(value) {
  if (value instanceof Date) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/**
 * AES-256-GCM for secrets at rest. `owner` is authenticated but not stored, so a blob copied
 * onto another user's record will not decrypt.
 */
export function createVault(masterKey) {
  if (masterKey.length !== 32) throw new Error('MASTER_KEY must be 32 bytes');
  return {
    seal(text, owner) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', masterKey, iv).setAAD(Buffer.from(owner));
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
    },
    open(blob, owner) {
      const bytes = Buffer.from(blob, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', masterKey, bytes.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(owner))
        .setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return timingSafeEqual(actual, expected);
}

/** RSASSA-PKCS1-v1_5 with SHA-256, so `openssl dgst -sha256 -verify` can check it. */
export function sign(privateKeyPem, data) {
  return createSign('sha256').update(data).sign(createPrivateKey(privateKeyPem), 'base64');
}

/** True only if the signature matches and the certificate was issued by `caPem`. */
export function verifySignature(certPem, data, signatureB64, caPem) {
  try {
    const cert = new X509Certificate(certPem);
    const ca = new X509Certificate(caPem);
    return cert.checkIssued(ca) && cert.verify(ca.publicKey)
      && createVerify('sha256').update(data).verify(cert.publicKey, signatureB64, 'base64');
  } catch {
    return false;
  }
}
