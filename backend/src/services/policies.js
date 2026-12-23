import { ObjectId } from 'mongodb';
import { AppError } from '../errors.js';
import { matchPolicy, staffChain } from './policy.js';
import { actorOf } from './users.js';

export const publicPolicy = ({ _id, ...policy }) => ({ id: String(_id), ...policy });

export class Policies {
  constructor({ db, users, audit }) {
    this.collection = db.main.collection('policies');
    this.users = users;
    this.audit = audit;
  }

  list() {
    return this.collection.find().sort({ priority: -1, name: 1 }).toArray();
  }

  async create(policy, actor, ip) {
    const doc = { _id: new ObjectId(), description: '', ...policy, version: 1, updatedAt: new Date() };
    await this.collection.insertOne(doc);
    await this.audit.append({ actor: actorOf(actor), action: 'policy.created', target: String(doc._id), details: policy, ip });
    return doc;
  }

  async update(id, policy, actor, ip) {
    const before = await this.collection.findOne({ _id: new ObjectId(id) });
    const after = before && (await this.collection.findOneAndUpdate(
      { _id: before._id }, { $set: { ...policy, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: 'after' },
    ));
    if (!after) throw new AppError(404, 'not_found', 'Policy not found.');
    const { _id, version, updatedAt, ...old } = before;
    await this.audit.append({
      actor: actorOf(actor), action: 'policy.updated', target: id, ip,
      details: { name: after.name, version: after.version, before: old, after: policy },
    });
    return after;
  }

  async remove(id, actor, ip) {
    const removed = await this.collection.findOneAndDelete({ _id: new ObjectId(id) });
    if (!removed) throw new AppError(404, 'not_found', 'Policy not found.');
    await this.audit.append({ actor: actorOf(actor), action: 'policy.deleted', target: id, details: { name: removed.name }, ip });
  }

  /** The chain a request would get, and who could decide each step. */
  async plan({ submitter, category, amount }) {
    const [policies, people] = await Promise.all([this.list(), this.users.list({ active: true })]);
    const { department } = submitter;
    const policy = matchPolicy(policies, { category, amount, department });
    if (!policy) return { policy: null, steps: [], policies };
    return { policy, policies, steps: staffChain({ steps: policy.steps, people, submitter, department }) };
  }
}
