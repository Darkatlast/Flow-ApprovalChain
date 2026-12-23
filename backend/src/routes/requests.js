import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { checkId, requireUser, text } from '../http.js';
import { inspectUpload, receiveDocument } from '../lib/upload.js';
import { SEPARATION_CODES } from '../services/policy.js';
import { actorOf } from '../services/users.js';

export const CATEGORIES = ['purchase', 'expense', 'contract', 'hr', 'other'];
const NEEDS_AMOUNT = ['purchase', 'expense'];

/** A form sends text; an empty box means "no amount", not zero. */
export const amount = z.preprocess(
  (value) => (value === '' || value === undefined ? null : typeof value === 'string' ? Number(value) : value),
  z.number('must be a number').min(0).max(1e12).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4, 'can have at most two decimals').nullable(),
);

const NewRequest = z.object({ title: text(120), category: z.enum(CATEGORIES), amount, description: text(5000) })
  .refine((r) => r.amount !== null || !NEEDS_AMOUNT.includes(r.category), { path: ['amount'], message: 'is needed for this category' });
const decision = z.enum(['approve', 'reject']);
const List = z.object({
  scope: z.enum(['all', 'mine', 'inbox']).default('all'),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  q: z.string().trim().max(100).optional(),
});

const summary = ({ request: r, permission }) => ({
  id: String(r._id), ref: r.ref, title: r.title, category: r.category, department: r.department, amount: r.amount, currency: r.currency,
  status: r.status, submittedBy: r.submittedBy, createdAt: r.createdAt, closedAt: r.closedAt, currentStep: r.currentStep,
  steps: r.steps.map(({ role, label, status, decidedBy }) => ({ role, label, status, decidedBy })),
  canDecide: permission.allowed,
});

function detail({ request: r, permission }, user) {
  const admin = user.role === 'admin';
  return {
    ...summary({ request: r, permission }),
    description: r.description, document: r.document, contentHash: r.contentHash, policy: r.policy, publicId: r.publicId,
    permission: {
      allowed: permission.allowed, code: permission.code, reason: permission.reason, onBehalfOf: permission.onBehalfOf?.name ?? null,
      separation: SEPARATION_CODES.includes(permission.code),
    },
    steps: r.steps.map((s) => ({
      role: s.role, label: s.label, sameDepartment: s.sameDepartment, status: s.status, activatedAt: s.activatedAt,
      decidedBy: s.decidedBy, onBehalfOf: s.onBehalfOf, comment: s.comment, decidedAt: s.decidedAt, mfaMethod: s.mfaMethod,
      timestamp: s.tsTime && { time: s.tsTime, serial: s.tsSerial },
      // Where someone sat and how risky they looked is for administrators, not colleagues.
      ...(admin && { ip: s.ip, risk: s.risk }),
    })),
  };
}

export function requestRoutes(services) {
  const { requests, mfa, audit, evidence } = services;
  const router = Router();
  router.use(requireUser(services));
  router.param('id', checkId);

  router.get('/', async (req, res) => {
    res.json({ requests: (await requests.listFor(req.user, List.parse(req.query))).map(summary) });
  });

  router.post('/', receiveDocument, async (req, res) => {
    if (req.user.role === 'admin') throw new AppError(403, 'forbidden', 'Administrators cannot submit requests.');
    const fields = NewRequest.parse(req.body);
    const request = await requests.submit({ user: req.user, fields, document: inspectUpload(req.file), ip: req.ip });
    res.status(201).json({ id: String(request._id), ref: request.ref });
  });

  router.get('/:id', async (req, res) => res.json(detail(await requests.getFor(req.user, req.params.id), req.user)));

  router.get('/:id/document', async (req, res) => {
    const file = await requests.readDocument({ user: req.user, id: req.params.id, ip: req.ip });
    const isPdf = file.mime === 'application/pdf';
    res.set({
      'content-type': file.mime === 'text/plain' ? 'text/plain; charset=utf-8' : file.mime,
      'content-disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${file.filename}"`,
      // Uploaded content never gets to act as part of our site. Browser PDF viewers refuse to load when sandboxed.
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'${isPdf ? '' : '; sandbox'}`,
      'x-frame-options': 'SAMEORIGIN',
      'cache-control': 'private, no-store',
    }).send(file.data);
  });

  router.get('/:id/verify', async (req, res) => {
    await requests.getFor(req.user, req.params.id);
    res.json(await requests.verify(req.params.id));
  });

  router.get('/:id/activity', async (req, res) => {
    await requests.getFor(req.user, req.params.id);
    const events = await requests.events.find({ target: req.params.id }).sort({ seq: 1 }).limit(500).toArray();
    res.json({ events: events.map(({ seq, ts, actor, action, hash }) => ({ seq, ts, actor: actor?.name ?? null, action, hash })) });
  });

  router.get('/:id/evidence', async (req, res) => {
    const { request } = await requests.getFor(req.user, req.params.id);
    const pack = await evidence.build(request);
    await audit.append({ actor: actorOf(req.user), action: 'evidence.exported', target: req.params.id, details: { ref: request.ref }, ip: req.ip });
    res.set({ 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${request.ref}-evidence.zip"` }).send(pack);
  });

  router.post('/:id/withdraw', async (req, res) => {
    await requests.withdraw({ user: req.user, id: req.params.id, ip: req.ip });
    res.json({ ok: true });
  });

  // ---- Step-up: prove who you are for this one decision ----

  async function prepare(req, extra = {}) {
    const body = z.object({ decision, ...extra }).parse(req.body);
    const request = await requests.get(req.params.id);
    await requests.authorise({ user: req.user, request, ip: req.ip });
    return { request, body, binding: { requestId: req.params.id, step: request.currentStep, decision: body.decision } };
  }

  async function confirm(req, res, { request, body }, mfaMethod, check) {
    try {
      await check();
    } catch (error) {
      await audit.append({ actor: actorOf(req.user), action: 'approval.identity_check_failed', target: req.params.id, details: { ref: request.ref, method: mfaMethod, reason: error.code }, ip: req.ip });
      throw error;
    }
    res.json(await requests.grant({ user: req.user, request, decision: body.decision, mfaMethod, ip: req.ip }));
  }

  router.post('/:id/stepup/totp', async (req, res) => {
    const step = await prepare(req, { code: z.string().regex(/^\d{6}$/, 'must be six digits') });
    await confirm(req, res, step, 'authenticator app', () => mfa.verifyTotp(req.user, step.body.code));
  });

  router.post('/:id/stepup/passkey/options', async (req, res) => {
    const { binding } = await prepare(req);
    res.json(await mfa.passkeyOptions(req.user, binding));
  });

  router.post('/:id/stepup/passkey', async (req, res) => {
    const step = await prepare(req, { response: z.looseObject({ id: z.string().max(2000), response: z.looseObject({ clientDataJSON: z.string().max(10_000) }) }) });
    await confirm(req, res, step, 'passkey', () => mfa.verifyPasskey(req.user, step.body.response, step.binding));
  });

  router.post('/:id/decision', async (req, res) => {
    const body = z.object({ token: z.string().max(4000), decision, comment: z.string().trim().max(1000).default('') }).parse(req.body);
    const request = await requests.decide({ user: req.user, id: req.params.id, ...body, ip: req.ip, userAgent: (req.get('user-agent') ?? '').slice(0, 300) });
    res.json({ status: request.status, currentStep: request.currentStep });
  });

  return router;
}
