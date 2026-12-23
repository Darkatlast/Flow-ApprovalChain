import { canonicalJson, sha256 } from '../lib/crypto.js';

export const GENESIS = '0'.repeat(64);

export const eventHash = ({ seq, ts, actor, action, target, details, ip, prevHash }) =>
  sha256(canonicalJson({ seq, ts, actor, action, target, details, ip, prevHash }));

/** The exact text the platform signs. */
export const sealPayload = ({ seq, headHash, reason, ts }) => canonicalJson({ seq, headHash, reason, ts });

const sealDigest = (seal) => sha256(Buffer.from(seal.signature, 'base64'));

/**
 * Hash-chained, append-only audit trail. Every event carries the hash of the one before it.
 * A seal signs and timestamps the newest hash, which pins everything before it: someone who
 * can rewrite the database still cannot rebuild the chain to match an existing seal.
 */
export class Audit {
  #db;
  #keys;
  #tsa;
  #onEvent;
  #queue = Promise.resolve();

  constructor({ db, keys, tsa, onEvent = () => {} }) {
    this.#db = db.audit;
    this.#keys = keys;
    this.#tsa = tsa;
    this.#onEvent = onEvent;
  }

  append(entry) {
    const job = this.#queue.then(() => this.#insert(entry));
    this.#queue = job.catch(() => {});
    return job;
  }

  async #insert({ actor = null, action, target = null, details = {}, ip = null }) {
    const events = this.#db.collection('events');
    const cleanDetails = JSON.parse(canonicalJson(details));
    for (;;) {
      const head = await this.head();
      const event = {
        seq: (head?.seq ?? 0) + 1, ts: new Date(), actor, action, target, details: cleanDetails, ip,
        prevHash: head?.hash ?? GENESIS,
      };
      event.hash = eventHash(event);
      try {
        await events.insertOne(event);
        this.#onEvent(event);
        return event;
      } catch (error) {
        // Another process took this sequence number: read the new head and try again.
        if (error.code !== 11000) throw error;
      }
    }
  }

  head() {
    return this.#db.collection('events').findOne({}, { sort: { seq: -1 } });
  }

  async sealHead(reason) {
    await this.#queue;
    const head = await this.head();
    if (!head) return null;
    const seal = { seq: head.seq, headHash: head.hash, reason, ts: new Date() };
    seal.signature = this.#keys.signAsPlatform(sealPayload(seal));
    const stamp = await this.#tsa.stamp(sealDigest(seal));
    Object.assign(seal, { tsToken: stamp.token, tsTime: stamp.time });
    await this.#db.collection('seals').insertOne(seal);
    return seal;
  }

  /** Seal whatever was added since the last seal. Runs on a timer, so quiet periods are covered too. */
  async sealIfNeeded() {
    const [head, seal] = await Promise.all([this.head(), this.#db.collection('seals').findOne({}, { sort: { seq: -1 } })]);
    return head && head.seq > (seal?.seq ?? 0) ? this.sealHead('periodic') : null;
  }

  /** Recompute everything. `brokenAt` is the first sequence number that cannot be trusted. */
  async verify() {
    const seals = await this.#db.collection('seals').find().sort({ seq: 1 }).toArray();
    const sealedHashes = new Map(seals.map((s) => [s.seq, s.headHash]));
    const result = { ok: true, events: 0, seals: seals.length, brokenAt: null, reason: null, checkedAt: new Date() };
    const fail = (brokenAt, reason) => Object.assign(result, { ok: false, brokenAt, reason });

    let expectedSeq = 1;
    let prevHash = GENESIS;
    for await (const event of this.#db.collection('events').find().sort({ seq: 1 })) {
      if (event.seq !== expectedSeq) return fail(expectedSeq, `Event ${expectedSeq} is missing`);
      if (event.prevHash !== prevHash) return fail(event.seq, `Event ${event.seq} does not link to the event before it`);
      if (eventHash(event) !== event.hash) return fail(event.seq, `Event ${event.seq} was changed after it was written`);
      if (sealedHashes.has(event.seq) && sealedHashes.get(event.seq) !== event.hash) {
        return fail(event.seq, `The chain was rebuilt: event ${event.seq} does not match its signed seal`);
      }
      prevHash = event.hash;
      expectedSeq += 1;
      result.events += 1;
    }

    for (const seal of seals) {
      if (seal.seq >= expectedSeq) return fail(expectedSeq, `Events after ${expectedSeq - 1} were removed; a signed seal covers event ${seal.seq}`);
      const signed = this.#keys.verifyPlatform(sealPayload(seal), seal.signature);
      const stamped = signed && (await this.#tsa.verify(sealDigest(seal), seal.tsToken)).ok;
      if (!stamped) return fail(seal.seq, `The seal over event ${seal.seq} is not genuine`);
    }
    return result;
  }
}
