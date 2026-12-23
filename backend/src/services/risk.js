import { ObjectId } from 'mongodb';
import { AppError } from '../errors.js';
import { actorOf } from './users.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const SIGNALS = {
  off_hours: [20, 'Decided outside office hours'],
  document_not_opened: [30, 'Decided without opening the document'],
  rapid_decision: [25, 'Decided within 10 seconds of opening the document'],
  new_location: [15, 'First decision from this network address'],
  burst: [20, 'More than five decisions in ten minutes'],
  unusual_amount: [20, 'Amount is over three times this approver’s average'],
  recent_credential_reset: [35, 'An administrator set or reset their sign-in in the last 24 hours'],
  mfa_failures: [30, 'Several failed identity checks just before'],
  near_threshold: [25, 'Amount is just under the limit for a stricter policy'],
  self_approval: [40, 'Tried to approve their own request'],
  already_decided: [40, 'Tried to decide two steps of one request'],
  delegate_of_submitter: [40, 'Tried to approve on behalf of the submitter'],
  principal_already_decided: [40, 'Tried to act for someone already involved'],
  admin_cannot_approve: [60, 'Administrator tried to approve a request'],
};

export const levelFor = (score) => (score >= 60 ? 'high' : score >= 25 ? 'medium' : 'low');

function assess(codes) {
  const signals = codes.map((code) => ({ code, weight: SIGNALS[code][0], label: SIGNALS[code][1] }));
  const score = Math.min(100, signals.reduce((sum, s) => sum + s.weight, 0));
  return { score, level: levelFor(score), signals };
}

function isOffHours(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return ['Sat', 'Sun'].includes(get('weekday')) || Number(get('hour')) < 7 || Number(get('hour')) >= 20;
}

/** How unusual is this decision? Pure: the caller supplies the context. */
export function scoreDecision(c) {
  const average = c.pastAmounts.reduce((sum, n) => sum + n, 0) / c.pastAmounts.length;
  return assess(Object.entries({
    off_hours: isOffHours(c.now, c.timezone),
    document_not_opened: !c.viewedAt,
    rapid_decision: c.viewedAt && c.now - c.viewedAt < 10_000,
    new_location: c.knownIps.length > 0 && !c.knownIps.includes(c.ip),
    burst: c.recentDecisions > 5,
    unusual_amount: c.pastAmounts.length >= 5 && c.amount > 3 * average,
    recent_credential_reset: c.credentialResetAt && c.now - c.credentialResetAt < DAY,
    mfa_failures: c.recentMfaFailures >= 3,
  }).filter(([, hit]) => hit).map(([code]) => code));
}

/** Just under the entry amount of a policy that would otherwise have applied. */
export function isNearThreshold(policies, applied, { category, amount, department }) {
  return Boolean(amount) && policies.some(({ _id, active, steps, conditions: c }) =>
    active && !_id.equals(applied._id) && steps.length > applied.steps.length
    && (!c.categories.length || c.categories.includes(category))
    && (!c.departments.length || c.departments.includes(department))
    && c.minAmount !== null && amount < c.minAmount && amount >= c.minAmount * 0.95);
}

export const publicAlert = ({ _id, ...alert }) => ({ id: String(_id), ...alert });

export class Risk {
  constructor({ config, db, users, mfa, audit }) {
    Object.assign(this, { config, users, mfa, audit });
    this.alerts = db.main.collection('alerts');
    this.requests = db.main.collection('requests');
    this.views = db.main.collection('views');
  }

  async assessDecision({ user, request, ip, now }) {
    const mine = { 'steps.decidedBy.id': String(user._id) };
    const [view, past, recentMfaFailures] = await Promise.all([
      this.views.findOne({ requestId: request._id, userId: user._id }),
      this.requests.find({ ...mine, _id: { $ne: request._id } }).sort({ _id: -1 }).limit(200).project({ amount: 1, steps: 1 }).toArray(),
      this.mfa.recentFailures(user),
    ]);
    const decisions = past.flatMap((r) => r.steps.filter((s) => s.decidedBy?.id === String(user._id)));
    return scoreDecision({
      now, ip, timezone: this.config.timezone, amount: request.amount ?? 0, recentMfaFailures,
      viewedAt: view?.firstAt ?? null, credentialResetAt: user.credentialResetAt,
      knownIps: [...new Set(decisions.map((s) => s.ip))],
      recentDecisions: 1 + decisions.filter((s) => now - s.decidedAt < 10 * MINUTE).length,
      pastAmounts: past.map((r) => r.amount).filter((n) => n !== null),
    });
  }

  /** Raise an alert. Repeats of the same thing on the same request add up in one alert. */
  async raise({ user, request, kind, assessment }) {
    const code = assessment.signals.map((s) => s.code).join('+');
    await this.alerts.updateOne(
      { 'user.id': String(user._id), requestId: String(request._id), kind, code, status: 'open' },
      {
        $setOnInsert: { user: actorOf(user), requestRef: request.ref, requestTitle: request.title, ...assessment, createdAt: new Date() },
        $set: { lastAt: new Date() }, $inc: { occurrences: 1 },
      },
      { upsert: true },
    );
  }

  raiseCode({ user, request, kind, code }) {
    return this.raise({ user, request, kind, assessment: assess([code]) });
  }

  async review(id, { outcome, note }, admin, ip) {
    const _id = new ObjectId(id);
    const alert = await this.alerts.findOneAndUpdate(
      { _id, status: 'open' },
      { $set: { status: outcome, note, reviewedBy: actorOf(admin), reviewedAt: new Date() } }, { returnDocument: 'after' },
    );
    if (!alert) {
      if (await this.alerts.findOne({ _id })) throw new AppError(409, 'already_reviewed', 'This alert was already reviewed.');
      throw new AppError(404, 'not_found', 'Alert not found.');
    }
    await this.audit.append({ actor: actorOf(admin), action: 'alert.reviewed', target: id, details: { outcome, note, about: alert.user, ref: alert.requestRef }, ip });
    return alert;
  }

  async overview() {
    const since = new Date(Date.now() - 30 * DAY);
    const [alerts, scored, people, statuses, decisions] = await Promise.all([
      this.alerts.find().sort({ status: -1, createdAt: -1 }).limit(100).toArray(),
      this.alerts.find({ createdAt: { $gt: since }, status: { $ne: 'cleared' } }).toArray(),
      this.users.list({ role: { $ne: 'admin' }, active: true }),
      this.requests.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).toArray(),
      this.requests.aggregate([
        { $unwind: '$steps' },
        { $match: { 'steps.decidedAt': { $gt: new Date(Date.now() - 14 * DAY) } } },
        { $group: {
          _id: { day: { $dateToString: { date: '$steps.decidedAt', format: '%Y-%m-%d', timezone: this.config.timezone } }, status: '$steps.status' },
          count: { $sum: 1 },
        } },
      ]).toArray(),
    ]);
    const count = (status) => statuses.find((s) => s._id === status)?.count ?? 0;
    const dayName = new Intl.DateTimeFormat('en-CA', { timeZone: this.config.timezone });
    return {
      totals: {
        pending: count('pending'), approved: count('approved'), rejected: count('rejected'),
        openAlerts: await this.alerts.countDocuments({ status: 'open' }),
      },
      alerts: alerts.map(publicAlert),
      people: people.map((person) => {
        const own = scored.filter((a) => a.user.id === String(person._id));
        const score = Math.min(100, own.reduce((sum, a) => sum + a.score, 0));
        return { ...actorOf(person), department: person.department, score, level: levelFor(score), alerts: own.length };
      }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)),
      activity: Array.from({ length: 14 }, (_, i) => {
        const day = dayName.format(new Date(Date.now() - (13 - i) * DAY));
        const of = (status) => decisions.find((d) => d._id.day === day && d._id.status === status)?.count ?? 0;
        return { day, approved: of('approved'), rejected: of('rejected') };
      }),
    };
  }
}
