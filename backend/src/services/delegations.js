import { ObjectId } from 'mongodb';
import { AppError } from '../errors.js';
import { APPROVER_ROLES, actorOf } from './users.js';

const DAY_MS = 86_400_000;
const MAX_DAYS = 90;

const personRef = (user) => ({ id: String(user._id), name: user.name, role: user.role });

export const publicDelegation = (d, now = new Date()) => ({
  id: String(d._id), from: d.from, to: d.to, reason: d.reason, startsAt: d.startsAt, endsAt: d.endsAt, revokedAt: d.revokedAt,
  status: d.revokedAt ? 'revoked' : d.endsAt <= now ? 'ended' : d.startsAt > now ? 'scheduled' : 'active',
});

export class Delegations {
  constructor({ db, users, audit }) {
    this.collection = db.main.collection('delegations');
    this.users = users;
    this.audit = audit;
  }

  /** People `user` may currently stand in for. One level only: delegations are never followed further. */
  async principalsFor(user) {
    const now = new Date();
    const active = await this.collection
      .find({ toId: user._id, revokedAt: null, startsAt: { $lte: now }, endsAt: { $gt: now } }).toArray();
    return active.length ? this.users.list({ _id: { $in: active.map((d) => d.fromId) }, active: true }) : [];
  }

  listFor(user) {
    const filter = user.role === 'admin' ? {} : { $or: [{ fromId: user._id }, { toId: user._id }] };
    return this.collection.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
  }

  async create(from, { toId, startsAt, endsAt, reason }, ip) {
    const bad = (message) => new AppError(400, 'invalid_delegation', message);
    const to = await this.users.byId(toId);
    if (!to?.active || !APPROVER_ROLES.includes(to.role)) throw bad('Choose an active manager, finance approver or director.');
    if (to._id.equals(from._id)) throw bad('You cannot delegate to yourself.');
    if (endsAt <= new Date() || endsAt <= startsAt) throw bad('The end must be in the future and after the start.');
    if (endsAt - startsAt > MAX_DAYS * DAY_MS) throw bad(`A delegation can last at most ${MAX_DAYS} days.`);
    const doc = {
      _id: new ObjectId(), fromId: from._id, toId: to._id, from: personRef(from), to: personRef(to),
      startsAt, endsAt, reason, createdAt: new Date(), revokedAt: null,
    };
    await this.collection.insertOne(doc);
    await this.audit.append({
      actor: actorOf(from), action: 'delegation.created', target: String(doc._id), ip,
      details: { to: doc.to, startsAt, endsAt, reason },
    });
    return doc;
  }

  async revoke(id, user, ip) {
    const mine = user.role === 'admin' ? {} : { fromId: user._id };
    const doc = await this.collection.findOneAndUpdate(
      { _id: new ObjectId(id), revokedAt: null, ...mine }, { $set: { revokedAt: new Date() } }, { returnDocument: 'after' },
    );
    if (!doc) throw new AppError(404, 'not_found', 'Delegation not found.');
    await this.audit.append({ actor: actorOf(user), action: 'delegation.revoked', target: id, details: { from: doc.from, to: doc.to }, ip });
  }
}
