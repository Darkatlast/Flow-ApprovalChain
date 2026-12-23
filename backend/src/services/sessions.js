import { randomToken, sha256 } from '../lib/crypto.js';

const LIFETIME_MS = 8 * 60 * 60_000;

/** Opaque server-side sessions. Only a hash is stored, so a database leak does not leak sign-ins. */
export class Sessions {
  constructor({ db, users }) {
    this.collection = db.main.collection('sessions');
    this.users = users;
  }

  async create(user, { ip, userAgent }) {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + LIFETIME_MS);
    await this.collection.insertOne({ _id: sha256(token), userId: user._id, ip, userAgent, createdAt: new Date(), expiresAt });
    return { token, expiresAt };
  }

  /** The signed-in, still active user for a token, or null. */
  async resolve(token) {
    if (!token) return null;
    const session = await this.collection.findOne({ _id: sha256(token), expiresAt: { $gt: new Date() } });
    const user = session && (await this.users.byId(session.userId));
    return user?.active ? user : null;
  }

  end(token) {
    return this.collection.deleteOne({ _id: sha256(token) });
  }

  endAll(user, { exceptToken } = {}) {
    return this.collection.deleteMany({ userId: user._id, ...(exceptToken && { _id: { $ne: sha256(exceptToken) } }) });
  }
}
