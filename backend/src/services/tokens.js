import { AppError } from '../errors.js';
import { canonicalJson, randomToken } from '../lib/crypto.js';

const LIFETIME_MS = 2 * 60_000;
const invalid = () => new AppError(403, 'invalid_token', 'This approval was not authorised or has expired. Confirm your identity again.');

/**
 * Proof that one person just authenticated for one decision on one version of one request.
 * Signed by the platform, stored by id, and usable once.
 */
export class Tokens {
  constructor({ db, keys }) {
    this.collection = db.main.collection('tokens');
    this.keys = keys;
  }

  async issue(claims) {
    const id = randomToken(16);
    const expiresAt = new Date(Date.now() + LIFETIME_MS);
    const payload = canonicalJson({ ...claims, id, expiresAt });
    await this.collection.insertOne({ _id: id, userId: claims.userId, requestId: claims.requestId, expiresAt, usedAt: null });
    const signature = Buffer.from(this.keys.signAsPlatform(payload), 'base64').toString('base64url');
    return { token: `${Buffer.from(payload).toString('base64url')}.${signature}`, expiresAt };
  }

  /** Check signature, binding and freshness without spending the token. */
  async check(token, expected) {
    const [body = '', signature = ''] = token.split('.');
    const payload = Buffer.from(body, 'base64url').toString();
    if (!this.keys.verifyPlatform(payload, Buffer.from(signature, 'base64url').toString('base64'))) throw invalid();
    const claims = JSON.parse(payload);
    if (Object.entries(expected).some(([key, value]) => claims[key] !== value)) throw invalid();
    if (new Date(claims.expiresAt) <= new Date()) throw invalid();
    if (!(await this.collection.findOne({ _id: claims.id, usedAt: null, expiresAt: { $gt: new Date() } }))) throw invalid();
    return claims;
  }

  /** Spend it. Of two simultaneous callers exactly one succeeds. */
  async consume(claims) {
    const spent = await this.collection.updateOne(
      { _id: claims.id, usedAt: null, expiresAt: { $gt: new Date() } }, { $set: { usedAt: new Date() } },
    );
    if (spent.modifiedCount !== 1) throw invalid();
  }
}
