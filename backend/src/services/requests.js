import { X509Certificate } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { AppError } from '../errors.js';
import { canonicalJson, randomToken, sha256, sign, verifySignature } from '../lib/crypto.js';
import { eventHash } from './audit.js';
import { SEPARATION_CODES, evaluate, holdsAuthority } from './policy.js';
import { isNearThreshold } from './risk.js';
import { actorOf, ownerOf } from './users.js';

const signatureBytes = (step) => Buffer.from(step.signature, 'base64');
const personRef = (user) => user && { id: String(user._id), name: user.name, email: user.email, title: user.title };

/** Everything the submitter asked for, fixed at submission. Any later change gives another hash. */
export const contentText = (r) => canonicalJson({
  ref: r.ref, title: r.title, category: r.category, department: r.department, amount: r.amount, currency: r.currency,
  description: r.description, document: r.document, submittedBy: r.submittedBy, createdAt: r.createdAt, policy: r.policy,
  chain: r.steps.map(({ role, label, sameDepartment }) => ({ role, label, sameDepartment })),
});
export const contentHash = (r) => sha256(contentText(r));

/** The exact text an approver signs. Includes the previous signature, so steps cannot be reordered. */
export const signedPayload = (r, index, step) => canonicalJson({
  format: 'approvalchain/decision/v1', request: r.ref, contentHash: r.contentHash, documentSha256: r.document.sha256,
  step: index + 1, role: step.role, decision: step.decision, comment: step.comment,
  approver: step.decidedBy, onBehalfOf: step.onBehalfOf, authentication: step.mfaMethod, approvalToken: step.tokenId,
  ip: step.ip, userAgent: step.userAgent, decidedAt: step.decidedAt,
  previousSignatureSha256: index ? sha256(signatureBytes(r.steps[index - 1])) : null,
});

export class Requests {
  constructor({ config, db, vault, keys, tsa, audit, users, tokens, policies, delegations, risk }) {
    Object.assign(this, { config, vault, keys, tsa, audit, users, tokens, policies, delegations, risk });
    this.collection = db.main.collection('requests');
    this.documents = db.main.collection('documents');
    this.views = db.main.collection('views');
    this.counters = db.main.collection('counters');
    this.events = db.audit.collection('events');
    this.seals = db.audit.collection('seals');
  }

  // ---- Submitting ----

  async submit({ user, fields, document, ip }) {
    const { data, ...documentInfo } = document;
    const plan = await this.policies.plan({ submitter: user, category: fields.category, amount: fields.amount });
    if (!plan.policy) throw new AppError(422, 'no_policy', 'No approval policy covers this request. Ask an administrator to add one.');
    const gap = plan.steps.find((step) => !step.staffed);
    if (gap) throw new AppError(422, 'no_eligible_approver', `Nobody can decide the step “${gap.label}”, so this request would get stuck. Ask an administrator.`);

    const createdAt = new Date();
    const request = {
      _id: new ObjectId(), ref: await this.#nextRef(createdAt), publicId: randomToken(18), ...fields,
      currency: this.config.currency, department: user.department, submittedBy: personRef(user), createdAt,
      document: { ...documentInfo, sha256: sha256(data) },
      policy: { id: String(plan.policy._id), name: plan.policy.name, version: plan.policy.version },
      steps: plan.policy.steps.map(({ role, label, sameDepartment }, i) => ({
        role, label, sameDepartment, status: i ? 'waiting' : 'pending', activatedAt: i ? null : createdAt,
      })),
      status: 'pending', currentStep: 0, closedAt: null,
    };
    request.contentHash = contentHash(request);
    await this.documents.insertOne({ _id: request._id, data });
    await this.collection.insertOne(request);
    await this.audit.append({
      actor: actorOf(user), action: 'request.submitted', target: String(request._id), ip,
      details: { ref: request.ref, contentHash: request.contentHash, documentSha256: request.document.sha256, policy: request.policy },
    });
    if (isNearThreshold(plan.policies, plan.policy, request)) {
      await this.risk.raiseCode({ user, request, kind: 'submission', code: 'near_threshold' });
    }
    return request;
  }

  async #nextRef(now) {
    const year = now.getUTCFullYear();
    const { value } = await this.counters.findOneAndUpdate(
      { _id: `requests-${year}` }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' },
    );
    return `AC-${year}-${String(value).padStart(4, '0')}`;
  }

  async withdraw({ user, id, ip }) {
    const request = await this.get(id);
    if (request.submittedBy.id !== String(user._id)) throw new AppError(403, 'not_submitter', 'Only the person who submitted a request can withdraw it.');
    const done = await this.collection.updateOne(
      { _id: request._id, status: 'pending' }, { $set: { status: 'withdrawn', closedAt: new Date() } },
    );
    if (!done.modifiedCount) throw new AppError(409, 'closed', 'This request is already closed.');
    await this.audit.append({ actor: actorOf(user), action: 'request.withdrawn', target: id, details: { ref: request.ref }, ip });
  }

  // ---- Reading ----

  async get(id) {
    const request = ObjectId.isValid(id) && (await this.collection.findOne({ _id: new ObjectId(id) }));
    if (!request) throw new AppError(404, 'not_found', 'Request not found.');
    return request;
  }

  #canView(user, principals, request) {
    const own = String(user._id);
    return user.role === 'admin' || request.submittedBy.id === own
      || request.steps.some((step) => step.decidedBy?.id === own || step.onBehalfOf?.id === own
        || [user, ...principals].some((person) => holdsAuthority(person, step, request)));
  }

  /** Load a request `user` may see. To anyone else it does not exist. */
  async getFor(user, id) {
    const [request, principals] = await Promise.all([this.get(id), this.delegations.principalsFor(user)]);
    if (!this.#canView(user, principals, request)) throw new AppError(404, 'not_found', 'Request not found.');
    return { request, permission: evaluate({ user, request, principals }) };
  }

  async listFor(user, { scope, status, q }) {
    const filter = {};
    if (scope === 'inbox') filter.status = 'pending';
    else if (status) filter.status = status;
    if (scope === 'mine') filter['submittedBy.id'] = String(user._id);
    if (q) {
      const pattern = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      filter.$or = [{ ref: pattern }, { title: pattern }, { 'submittedBy.name': pattern }];
    }
    const principals = await this.delegations.principalsFor(user);
    const results = [];
    for await (const request of this.collection.find(filter).sort({ createdAt: -1 })) {
      const permission = evaluate({ user, request, principals });
      const wanted = scope === 'inbox' ? permission.allowed : this.#canView(user, principals, request);
      if (wanted) results.push({ request, permission });
      if (results.length === 200) break;
    }
    return results;
  }

  /** The stored document, only if it is still the one that was submitted. */
  async readDocument({ user, id, ip }) {
    const { request } = await this.getFor(user, id);
    const stored = await this.documents.findOne({ _id: request._id });
    const data = stored?.data.buffer ? Buffer.from(stored.data.buffer) : null;
    const target = String(request._id);
    if (!data || sha256(data) !== request.document.sha256) {
      await this.audit.append({ actor: actorOf(user), action: 'document.tampered', target, details: { ref: request.ref }, ip });
      throw new AppError(409, 'document_tampered', 'The stored document no longer matches the hash taken at submission. It has been changed.');
    }
    const now = new Date();
    const seen = await this.views.updateOne(
      { requestId: request._id, userId: user._id }, { $setOnInsert: { firstAt: now }, $set: { lastAt: now } }, { upsert: true },
    );
    if (seen.upsertedCount) await this.audit.append({ actor: actorOf(user), action: 'document.viewed', target, details: { ref: request.ref }, ip });
    return { ...request.document, data };
  }

  // ---- Deciding ----

  /** Policy check that also records attempts to get around separation of duties. */
  async authorise({ user, request, ip }) {
    const permission = evaluate({ user, request, principals: await this.delegations.principalsFor(user) });
    if (permission.allowed) return permission;
    if (SEPARATION_CODES.includes(permission.code)) {
      await this.audit.append({
        actor: actorOf(user), action: 'request.decision_blocked', target: String(request._id), ip,
        details: { ref: request.ref, rule: permission.code },
      });
      await this.risk.raiseCode({ user, request, kind: 'blocked', code: permission.code });
    }
    throw new AppError(403, permission.code, permission.reason);
  }

  #binding(user, request, decision) {
    return { userId: String(user._id), requestId: String(request._id), step: request.currentStep, decision, contentHash: request.contentHash };
  }

  /** Issue the single-use token. Call only after the approver has just proved who they are. */
  async grant({ user, request, decision, mfaMethod, ip }) {
    const granted = await this.tokens.issue({ ...this.#binding(user, request, decision), mfaMethod });
    await this.audit.append({
      actor: actorOf(user), action: 'approval.identity_confirmed', target: String(request._id), ip,
      details: { ref: request.ref, step: request.currentStep + 1, decision, method: mfaMethod },
    });
    return granted;
  }

  async decide({ user, id, token, decision, comment, ip, userAgent }) {
    if (decision === 'reject' && !comment) throw new AppError(400, 'reason_required', 'Say why you are rejecting this request.');
    const request = await this.get(id);
    const { onBehalfOf } = await this.authorise({ user, request, ip });
    const claims = await this.tokens.check(token, this.#binding(user, request, decision));
    await this.#assertUntouched(request);

    const index = request.currentStep;
    const now = new Date();
    const step = {
      ...request.steps[index], status: decision === 'approve' ? 'approved' : 'rejected', decision, comment,
      decidedBy: personRef(user), onBehalfOf: personRef(onBehalfOf), decidedAt: now,
      mfaMethod: claims.mfaMethod, tokenId: claims.id, ip, userAgent,
    };
    step.payload = signedPayload(request, index, step);
    step.signature = sign(this.vault.open(user.signing.privEnc, ownerOf(user)), step.payload);
    step.certPem = user.signing.certPem;
    // The timestamp comes first: without it nothing below happens and the token stays unspent.
    const stamp = await this.tsa.stamp(sha256(signatureBytes(step)));
    Object.assign(step, { tsToken: stamp.token, tsTime: stamp.time, tsSerial: stamp.serial });
    step.risk = await this.risk.assessDecision({ user, request, ip, now });

    const last = index === request.steps.length - 1;
    const status = decision === 'reject' ? 'rejected' : last ? 'approved' : 'pending';
    const changes = { [`steps.${index}`]: step, status };
    if (status === 'pending') {
      Object.assign(changes, { currentStep: index + 1, [`steps.${index + 1}.status`]: 'pending', [`steps.${index + 1}.activatedAt`]: now });
    } else {
      changes.closedAt = now;
    }
    await this.tokens.consume(claims);
    const saved = await this.collection.updateOne({ _id: request._id, status: 'pending', currentStep: index }, { $set: changes });
    if (!saved.modifiedCount) throw new AppError(409, 'already_decided_by_other', 'Someone else decided this step a moment ago.');

    const details = { ref: request.ref, step: index + 1, role: step.role, onBehalfOf: step.onBehalfOf, method: step.mfaMethod, signatureSha256: sha256(signatureBytes(step)), timestampSerial: step.tsSerial };
    await this.audit.append({ actor: actorOf(user), action: `request.step_${step.status}`, target: id, details, ip });
    if (step.risk.level !== 'low') await this.risk.raise({ user, request, kind: 'decision', assessment: step.risk });
    if (status !== 'pending') {
      await this.audit.append({ action: `request.${status}`, target: id, details: { ref: request.ref } });
      // Best effort: if the timestamp service just went away, the periodic seal in server.js covers this.
      await this.audit.sealHead(`${request.ref} ${status}`).catch(() => {});
    }
    return this.get(id);
  }

  async #assertUntouched(request) {
    const stored = await this.documents.findOne({ _id: request._id });
    if (contentHash(request) !== request.contentHash || !stored || sha256(stored.data.buffer) !== request.document.sha256) {
      throw new AppError(409, 'request_tampered', 'This request no longer matches what was submitted, so it cannot be signed.');
    }
  }

  // ---- Checking ----

  /**
   * Re-check everything from the stored evidence. Nothing here trusts a saved status or "verified" flag,
   * and evidence too damaged to read is a failed check, not a server error.
   */
  async verify(id) {
    const request = await this.get(id);
    const checks = [];
    const add = async (checkId, label, check) => {
      const { ok, detail } = await Promise.resolve().then(check).catch(() => ({ ok: false, detail: 'The stored evidence is not readable' }));
      checks.push({ id: checkId, label, ok: Boolean(ok), detail });
    };
    const events = (await this.events.find({ target: String(request._id) }).sort({ seq: 1 }).toArray()).filter((e) => eventHash(e) === e.hash);
    const logged = (matches) => events.some(matches);

    await add('document', 'Document is unchanged', async () => {
      const stored = await this.documents.findOne({ _id: request._id });
      return { ok: stored && sha256(stored.data.buffer) === request.document.sha256, detail: `SHA-256 ${request.document.sha256}` };
    });
    await add('content', 'Request details are unchanged', () => ({
      ok: contentHash(request) === request.contentHash
        && logged((e) => e.action === 'request.submitted' && e.details.contentHash === request.contentHash),
      detail: `SHA-256 ${request.contentHash}`,
    }));

    const decided = request.steps.filter((step) => step.decidedAt);
    for (const [index, step] of decided.entries()) {
      const name = `Step ${index + 1}`;
      await add(`signature-${index}`, `${name}: signature by ${step.decidedBy?.name ?? 'nobody'}`, () => {
        const cert = new X509Certificate(step.certPem);
        const inValidity = step.decidedAt >= new Date(cert.validFrom) && step.decidedAt <= new Date(cert.validTo);
        const ok = inValidity && cert.checkEmail(step.decidedBy.email) && signedPayload(request, index, step) === step.payload
          && verifySignature(step.certPem, step.payload, step.signature, this.keys.caPem);
        return { ok, detail: `Certificate ${cert.serialNumber}` };
      });
      await add(`timestamp-${index}`, `${name}: trusted timestamp`, async () => {
        const stamp = await this.tsa.verify(sha256(signatureBytes(step)), step.tsToken);
        const close = stamp.ok && stamp.time === step.tsTime && Math.abs(new Date(stamp.time) - step.decidedAt) < 5 * 60_000;
        return { ok: close, detail: stamp.time ?? 'No valid timestamp' };
      });
      await add(`audit-${index}`, `${name}: recorded in the audit chain`, () => {
        const digest = sha256(signatureBytes(step));
        return { ok: logged((e) => e.details.signatureSha256 === digest), detail: `Signature SHA-256 ${digest}` };
      });
    }
    await add('separation', 'Every step was decided by a different person', () => {
      const everyone = [request.submittedBy.id, ...decided.flatMap((s) => [s.decidedBy.id, s.onBehalfOf?.id]).filter(Boolean)];
      return { ok: new Set(everyone).size === everyone.length, detail: `${everyone.length} people involved` };
    });
    await add('outcome', 'The outcome follows from the signed decisions', () => ({
      ok: this.#outcomeHolds(request, decided, logged),
      detail: `${decided.filter((s) => s.decision === 'approve').length} of ${request.steps.length} steps approved`,
    }));

    const lastSeq = events.at(-1)?.seq ?? 0;
    const seal = request.closedAt && (await this.seals.findOne({ seq: { $gte: lastSeq } }, { sort: { seq: 1 } }));
    return {
      ok: checks.every((c) => c.ok), checks, checkedAt: new Date(),
      seal: seal ? { seq: seal.seq, headHash: seal.headHash, time: seal.tsTime } : null,
    };
  }

  /** Work out what the status must be from the signed decisions, and compare it with what is stored. */
  #outcomeHolds(request, decided, logged) {
    const inOrder = decided.every((step, i) => step === request.steps[i] && (step.decision === 'approve' || i === decided.length - 1));
    const shown = request.steps.every((step) =>
      (step.decidedAt ? step.status === (step.decision === 'approve' ? 'approved' : 'rejected') : ['waiting', 'pending'].includes(step.status)));
    const last = decided.at(-1);
    let status = logged((e) => e.action === 'request.withdrawn') ? 'withdrawn' : 'pending';
    if (last?.decision === 'reject') status = 'rejected';
    else if (last && decided.length === request.steps.length) status = 'approved';
    const closedOnTime = !['approved', 'rejected'].includes(status) || request.closedAt?.getTime() === last.decidedAt.getTime();
    return inOrder && shown && closedOnTime && request.status === status;
  }
}
