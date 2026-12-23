import { ObjectId } from 'mongodb';
import { AppError } from '../errors.js';
import { hashPassword, randomToken, verifyPassword } from '../lib/crypto.js';

export const ROLES = ['employee', 'manager', 'finance', 'director', 'admin'];
export const APPROVER_ROLES = ['manager', 'finance', 'director'];

export const ownerOf = (user) => `user:${user._id}`;

/** Who did it, as written into the audit trail. */
export const actorOf = (user) => ({ id: String(user._id), name: user.name, email: user.email, role: user.role });

/** What the API may return about an account. Everything secret is left out by construction. */
export const publicUser = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
  title: user.title,
  department: user.department,
  active: user.active,
  mustChangePassword: user.mustChangePassword,
  createdAt: user.createdAt,
  mfa: {
    totp: Boolean(user.totp?.confirmedAt),
    passkeys: user.passkeys.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
  },
});

export class Users {
  #dummyHash = hashPassword(randomToken());

  constructor({ db, keys, sessions }) {
    this.collection = db.main.collection('users');
    this.keys = keys;
    this.sessions = sessions;
  }

  byId(id) {
    return ObjectId.isValid(id) ? this.collection.findOne({ _id: new ObjectId(String(id)) }) : null;
  }

  byEmail(email) {
    return this.collection.findOne({ email: email.toLowerCase() });
  }

  list(filter = {}) {
    return this.collection.find(filter).sort({ name: 1 }).toArray();
  }

  async create({ name, email, role, department, title, password, mustChangePassword = false, credentialResetAt = null }) {
    const _id = new ObjectId();
    const user = {
      _id, name, email: email.toLowerCase(), role, department, title, active: true,
      passwordHash: await hashPassword(password), mustChangePassword,
      totp: null, passkeys: [], credentialResetAt, createdAt: new Date(),
    };
    user.signing = await this.keys.issue(ownerOf(user), { commonName: name, email: user.email });
    try {
      await this.collection.insertOne(user);
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, 'email_taken', 'An account with this email already exists.');
      throw error;
    }
    return user;
  }

  async update(id, changes) {
    const user = await this.collection.findOneAndUpdate(
      { _id: new ObjectId(String(id)) }, { $set: changes }, { returnDocument: 'after' },
    );
    if (!user) throw new AppError(404, 'not_found', 'Account not found.');
    return user;
  }

  /** Takes the same time whether or not the account exists. */
  async checkPassword(user, password) {
    const matches = await verifyPassword(password, user?.passwordHash ?? (await this.#dummyHash));
    return Boolean(user) && matches;
  }

  async setPassword(user, password, { mustChange = false } = {}) {
    await this.update(user._id, { passwordHash: await hashPassword(password), mustChangePassword: mustChange });
  }
}
